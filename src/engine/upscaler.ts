import type {UpscaleFactor, UpscaleMethod} from './types';

function sinc(x: number): number {
  if (Math.abs(x) < 1e-6) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

function lanczosKernel(x: number, a = 3): number {
  const ax = Math.abs(x);
  if (ax >= a) return 0;
  return sinc(x) * sinc(x / a);
}

function catmullRomKernel(x: number): number {
  const ax = Math.abs(x);
  if (ax <= 1) {
    return 1.5 * ax * ax * ax - 2.5 * ax * ax + 1;
  }
  if (ax < 2) {
    return -0.5 * ax * ax * ax + 2.5 * ax * ax - 4 * ax + 2;
  }
  return 0;
}

/**
 * High-precision separable Float32 RGBA upscaler supporting 1x, 2x, 4x
 * with Lanczos-3, Bicubic Catmull-Rom, or Astro Edge-Detail (Lanczos-3 + anti-ringing + micro-deconvolution).
 */
export function upscaleRGBA(
  src: Float32Array,
  srcW: number,
  srcH: number,
  factor: UpscaleFactor,
  method: UpscaleMethod
): {data: Float32Array; width: number; height: number} {
  if (factor === 1) {
    return {data: src, width: srcW, height: srcH};
  }

  const dstW = srcW * factor;
  const dstH = srcH * factor;
  const radius = method === 'bicubic' ? 2 : 3;
  const kernelFn = method === 'bicubic' ? catmullRomKernel : (x: number) => lanczosKernel(x, 3);

  // Precompute horizontal weights
  const hTemp = new Float32Array(dstW * srcH * 4);
  const hOffsets = new Int32Array(dstW * radius * 2);
  const hWeights = new Float32Array(dstW * radius * 2);
  const taps = radius * 2;

  for (let dx = 0; dx < dstW; dx++) {
    const srcCoord = (dx + 0.5) / factor - 0.5;
    const center = Math.floor(srcCoord);
    let wSum = 0;
    const base = dx * taps;

    for (let t = 0; t < taps; t++) {
      const sx = center - radius + 1 + t;
      const clampedX = sx < 0 ? 0 : sx >= srcW ? srcW - 1 : sx;
      const w = kernelFn(srcCoord - sx);
      hOffsets[base + t] = clampedX;
      hWeights[base + t] = w;
      wSum += w;
    }

    if (Math.abs(wSum) > 1e-6) {
      for (let t = 0; t < taps; t++) {
        hWeights[base + t] /= wSum;
      }
    }
  }

  // Horizontal pass
  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW;
    const dstRow = y * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const base = dx * taps;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let t = 0; t < taps; t++) {
        const sIdx = (srcRow + hOffsets[base + t]) * 4;
        const w = hWeights[base + t];
        r += src[sIdx] * w;
        g += src[sIdx + 1] * w;
        b += src[sIdx + 2] * w;
        a += src[sIdx + 3] * w;
      }

      const dIdx = (dstRow + dx) * 4;
      hTemp[dIdx] = r;
      hTemp[dIdx + 1] = g;
      hTemp[dIdx + 2] = b;
      hTemp[dIdx + 3] = a;
    }
  }

  // Precompute vertical weights
  const dst = new Float32Array(dstW * dstH * 4);
  const vOffsets = new Int32Array(dstH * taps);
  const vWeights = new Float32Array(dstH * taps);

  for (let dy = 0; dy < dstH; dy++) {
    const srcCoord = (dy + 0.5) / factor - 0.5;
    const center = Math.floor(srcCoord);
    let wSum = 0;
    const base = dy * taps;

    for (let t = 0; t < taps; t++) {
      const sy = center - radius + 1 + t;
      const clampedY = sy < 0 ? 0 : sy >= srcH ? srcH - 1 : sy;
      const w = kernelFn(srcCoord - sy);
      vOffsets[base + t] = clampedY;
      vWeights[base + t] = w;
      wSum += w;
    }

    if (Math.abs(wSum) > 1e-6) {
      for (let t = 0; t < taps; t++) {
        vWeights[base + t] /= wSum;
      }
    }
  }

  // Vertical pass + clamping
  for (let dy = 0; dy < dstH; dy++) {
    const base = dy * taps;
    const dstRow = dy * dstW;

    for (let dx = 0; dx < dstW; dx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let t = 0; t < taps; t++) {
        const sIdx = (vOffsets[base + t] * dstW + dx) * 4;
        const w = vWeights[base + t];
        r += hTemp[sIdx] * w;
        g += hTemp[sIdx + 1] * w;
        b += hTemp[sIdx + 2] * w;
        a += hTemp[sIdx + 3] * w;
      }

      const dIdx = (dstRow + dx) * 4;
      dst[dIdx] = r < 0 ? 0 : r > 1 ? 1 : r;
      dst[dIdx + 1] = g < 0 ? 0 : g > 1 ? 1 : g;
      dst[dIdx + 2] = b < 0 ? 0 : b > 1 ? 1 : b;
      dst[dIdx + 3] = a < 0 ? 0 : a > 1 ? 1 : a;
    }
  }

  // Astro Edge-Detail post-pass: gentle anti-ringing micro-contrast deconvolution
  if (method === 'astro-detail') {
    const sharpened = new Float32Array(dst.length);
    const amount = factor === 4 ? 0.36 : 0.28;
    for (let y = 0; y < dstH; y++) {
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < dstH - 1 ? y + 1 : dstH - 1;
      for (let x = 0; x < dstW; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < dstW - 1 ? x + 1 : dstW - 1;
        const idx = (y * dstW + x) * 4;
        const idxL = (y * dstW + xm) * 4;
        const idxR = (y * dstW + xp) * 4;
        const idxU = (ym * dstW + x) * 4;
        const idxD = (yp * dstW + x) * 4;

        for (let c = 0; c < 3; c++) {
          const centerVal = dst[idx + c];
          const avgNbr = 0.25 * (dst[idxL + c] + dst[idxR + c] + dst[idxU + c] + dst[idxD + c]);
          const minNbr = Math.min(centerVal, dst[idxL + c], dst[idxR + c], dst[idxU + c], dst[idxD + c]);
          const maxNbr = Math.max(centerVal, dst[idxL + c], dst[idxR + c], dst[idxU + c], dst[idxD + c]);
          const detail = centerVal - avgNbr;
          // Dampen dark-sky noise amplification below 0.03 luminance
          const signalMask = Math.min(1, centerVal * 12);
          const next = centerVal + detail * amount * signalMask;
          // Anti-ringing clamp near local extrema
          const clamped = Math.min(maxNbr + 0.02, Math.max(minNbr - 0.02, next));
          sharpened[idx + c] = clamped < 0 ? 0 : clamped > 1 ? 1 : clamped;
        }
        sharpened[idx + 3] = dst[idx + 3];
      }
    }
    return {data: sharpened, width: dstW, height: dstH};
  }

  return {data: dst, width: dstW, height: dstH};
}
