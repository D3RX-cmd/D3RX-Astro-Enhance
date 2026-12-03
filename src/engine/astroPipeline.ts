import type {AstroEditParams} from './types';
import {mtf} from './stats';
import {upscaleRGBA} from './upscaler';

/** Fast box blur on a single-channel Float32Array (separable horizontal + vertical) */
function boxBlurChannel(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const r = Math.max(1, Math.round(radius));

  // Horizontal
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / count;
      const addX = x + r + 1;
      const remX = x - r;
      if (addX < width) {
        sum += src[row + addX];
        count++;
      }
      if (remX >= 0) {
        sum -= src[row + remX];
        count--;
      }
    }
  }

  // Vertical
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(r, height - 1); y++) {
      sum += tmp[y * width + x];
      count++;
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / count;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < height) {
        sum += tmp[addY * width + x];
        count++;
      }
      if (remY >= 0) {
        sum -= tmp[remY * width + x];
        count--;
      }
    }
  }

  return dst;
}

/** Resize RGBA buffer cleanly with bilinear area downsampling for preview acceleration */
export function downsampleForPreview(
  src: Float32Array,
  srcW: number,
  srcH: number,
  maxDim: number
): {data: Float32Array; width: number; height: number} {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) {
    return {data: new Float32Array(src), width: srcW, height: srcH};
  }
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const dst = new Float32Array(dstW * dstH * 4);

  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, y * yRatio);
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, x * xRatio);
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const dIdx = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        dst[dIdx + c] = top * (1 - fy) + bot * fy;
      }
    }
  }

  return {data: dst, width: dstW, height: dstH};
}

/** Apply 90-degree step rotation, flip, and normalized crop */
export function applyGeometry(
  src: Float32Array,
  srcW: number,
  srcH: number,
  params: AstroEditParams
): {data: Float32Array; width: number; height: number} {
  const cx = Math.min(0.95, Math.max(0, params.crop.x));
  const cy = Math.min(0.95, Math.max(0, params.crop.y));
  const cw = Math.min(1 - cx, Math.max(0.05, params.crop.w));
  const ch = Math.min(1 - cy, Math.max(0.05, params.crop.h));

  const hasCrop = cx !== 0 || cy !== 0 || cw !== 1 || ch !== 1;
  const hasOrient = params.rotation !== 0 || params.flipH || params.flipV;

  if (!hasCrop && !hasOrient) {
    return {data: new Float32Array(src), width: srcW, height: srcH};
  }

  // Step 1: Rotate & flip into oriented frame
  const rotW = params.rotation === 90 || params.rotation === 270 ? srcH : srcW;
  const rotH = params.rotation === 90 || params.rotation === 270 ? srcW : srcH;
  let oriented: Float32Array;

  if (!hasOrient) {
    oriented = src;
  } else {
    oriented = new Float32Array(rotW * rotH * 4);
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < srcW; x++) {
        const fx = params.flipH ? srcW - 1 - x : x;
        const fy = params.flipV ? srcH - 1 - y : y;

        let dx = fx;
        let dy = fy;
        if (params.rotation === 90) {
          dx = srcH - 1 - fy;
          dy = fx;
        } else if (params.rotation === 180) {
          dx = srcW - 1 - fx;
          dy = srcH - 1 - fy;
        } else if (params.rotation === 270) {
          dx = fy;
          dy = srcW - 1 - fx;
        }

        const sIdx = (y * srcW + x) * 4;
        const dIdx = (dy * rotW + dx) * 4;
        oriented[dIdx] = src[sIdx];
        oriented[dIdx + 1] = src[sIdx + 1];
        oriented[dIdx + 2] = src[sIdx + 2];
        oriented[dIdx + 3] = src[sIdx + 3];
      }
    }
  }

  if (!hasCrop) {
    return {
      data: oriented === src ? new Float32Array(src) : oriented,
      width: rotW,
      height: rotH,
    };
  }

  // Step 2: Crop in oriented coordinates
  const startX = Math.floor(cx * rotW);
  const startY = Math.floor(cy * rotH);
  const cropW = Math.max(1, Math.min(rotW - startX, Math.round(cw * rotW)));
  const cropH = Math.max(1, Math.min(rotH - startY, Math.round(ch * rotH)));
  const out = new Float32Array(cropW * cropH * 4);

  for (let y = 0; y < cropH; y++) {
    const srcStart = ((startY + y) * rotW + startX) * 4;
    const dstStart = y * cropW * 4;
    out.set(oriented.subarray(srcStart, srcStart + cropW * 4), dstStart);
  }

  return {data: out, width: cropW, height: cropH};
}

/** 2D coarse-grid sky background extraction to remove light pollution gradients & vignetting */
function removeBackgroundGradient(data: Float32Array, width: number, height: number, strength: number) {
  if (strength <= 0.001 || width < 4 || height < 4) return;
  const gridX = Math.min(10, width);
  const gridY = Math.min(10, height);
  const cellW = Math.max(1, Math.floor(width / gridX));
  const cellH = Math.max(1, Math.floor(height / gridY));

  const gridR = new Float32Array(gridX * gridY);
  const gridG = new Float32Array(gridX * gridY);
  const gridB = new Float32Array(gridX * gridY);

  let minBgR = Infinity;
  let minBgG = Infinity;
  let minBgB = Infinity;

  for (let gy = 0; gy < gridY; gy++) {
    const y0 = gy * cellH;
    const y1 = gy === gridY - 1 ? height : Math.min(height, y0 + cellH);
    for (let gx = 0; gx < gridX; gx++) {
      const x0 = gx * cellW;
      const x1 = gx === gridX - 1 ? width : Math.min(width, x0 + cellW);

      const samplesR: number[] = [];
      const samplesG: number[] = [];
      const samplesB: number[] = [];
      const stepY = Math.max(1, Math.floor((y1 - y0) / 10));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 10));

      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const i = (y * width + x) * 4;
          samplesR.push(data[i]);
          samplesG.push(data[i + 1]);
          samplesB.push(data[i + 2]);
        }
      }

      samplesR.sort((a, b) => a - b);
      samplesG.sort((a, b) => a - b);
      samplesB.sort((a, b) => a - b);

      const qIdx = Math.floor(samplesR.length * 0.22);
      const rBg = samplesR[qIdx] ?? 0;
      const gBg = samplesG[qIdx] ?? 0;
      const bBg = samplesB[qIdx] ?? 0;

      const cellIdx = gy * gridX + gx;
      gridR[cellIdx] = rBg;
      gridG[cellIdx] = gBg;
      gridB[cellIdx] = bBg;

      if (rBg < minBgR) minBgR = rBg;
      if (gBg < minBgG) minBgG = gBg;
      if (bBg < minBgB) minBgB = bBg;
    }
  }

  // Bilinearly interpolate coarse sky gradient and subtract excess above darkest sky anchor
  for (let y = 0; y < height; y++) {
    const fy = ((y + 0.5) / height) * (gridY - 1);
    const gy0 = Math.min(gridY - 2, Math.max(0, Math.floor(fy)));
    const gy1 = gy0 + 1;
    const wy = fy - gy0;

    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) / width) * (gridX - 1);
      const gx0 = Math.min(gridX - 2, Math.max(0, Math.floor(fx)));
      const gx1 = gx0 + 1;
      const wx = fx - gx0;

      const i00 = gy0 * gridX + gx0;
      const i10 = gy0 * gridX + gx1;
      const i01 = gy1 * gridX + gx0;
      const i11 = gy1 * gridX + gx1;

      const bgR =
        (gridR[i00] * (1 - wx) + gridR[i10] * wx) * (1 - wy) +
        (gridR[i01] * (1 - wx) + gridR[i11] * wx) * wy;
      const bgG =
        (gridG[i00] * (1 - wx) + gridG[i10] * wx) * (1 - wy) +
        (gridG[i01] * (1 - wx) + gridG[i11] * wx) * wy;
      const bgB =
        (gridB[i00] * (1 - wx) + gridB[i10] * wx) * (1 - wy) +
        (gridB[i01] * (1 - wx) + gridB[i11] * wx) * wy;

      const p = (y * width + x) * 4;
      data[p] = Math.max(0, data[p] - (bgR - minBgR * 0.9) * strength);
      data[p + 1] = Math.max(0, data[p + 1] - (bgG - minBgG * 0.9) * strength);
      data[p + 2] = Math.max(0, data[p + 2] - (bgB - minBgB * 0.9) * strength);
    }
  }
}

/** Neutralize color cast in the lower-quartile sky background */
function neutralizeBackground(data: Float32Array, width: number, height: number) {
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / 25000));
  const rVals: number[] = [];
  const gVals: number[] = [];
  const bVals: number[] = [];

  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    rVals.push(data[o]);
    gVals.push(data[o + 1]);
    bVals.push(data[o + 2]);
  }
  rVals.sort((a, b) => a - b);
  gVals.sort((a, b) => a - b);
  bVals.sort((a, b) => a - b);

  const idx = Math.floor(rVals.length * 0.25);
  const bgR = rVals[idx] ?? 0;
  const bgG = gVals[idx] ?? 0;
  const bgB = bVals[idx] ?? 0;
  const target = (bgR + bgG + bgB) / 3;

  const dR = target - bgR;
  const dG = target - bgG;
  const dB = target - bgB;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    // Fade neutralization gently on bright highlights to preserve star/nebula colors
    const lum = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
    const weight = Math.max(0.15, 1 - lum * 0.85);
    data[o] = Math.min(1, Math.max(0, data[o] + dR * weight));
    data[o + 1] = Math.min(1, Math.max(0, data[o + 1] + dG * weight));
    data[o + 2] = Math.min(1, Math.max(0, data[o + 2] + dB * weight));
  }
}

/** Edge-preserving luminance & chroma denoising */
function applyDenoise(
  data: Float32Array,
  width: number,
  height: number,
  lumaStrength: number,
  chromaStrength: number
) {
  if (lumaStrength <= 0.001 && chromaStrength <= 0.001) return;
  const n = width * height;
  const Y = new Float32Array(n);
  const Cb = new Float32Array(n);
  const Cr = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    Y[i] = y;
    Cb[i] = b - y;
    Cr[i] = r - y;
  }

  const smoothY = lumaStrength > 0.001 ? boxBlurChannel(Y, width, height, 1 + lumaStrength * 2) : Y;
  const smoothCb = chromaStrength > 0.001 ? boxBlurChannel(Cb, width, height, 2 + chromaStrength * 4) : Cb;
  const smoothCr = chromaStrength > 0.001 ? boxBlurChannel(Cr, width, height, 2 + chromaStrength * 4) : Cr;

  const edgeThreshold = 0.055;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let yOut = Y[i];
    if (lumaStrength > 0.001) {
      const diff = Math.abs(Y[i] - smoothY[i]);
      const edgeKeep = Math.exp(-(diff * diff) / (2 * edgeThreshold * edgeThreshold));
      const blend = lumaStrength * edgeKeep * 0.85;
      yOut = Y[i] * (1 - blend) + smoothY[i] * blend;
    }

    const cbOut = chromaStrength > 0.001 ? Cb[i] * (1 - chromaStrength * 0.9) + smoothCb[i] * (chromaStrength * 0.9) : Cb[i];
    const crOut = chromaStrength > 0.001 ? Cr[i] * (1 - chromaStrength * 0.9) + smoothCr[i] * (chromaStrength * 0.9) : Cr[i];

    const r = yOut + crOut;
    const b = yOut + cbOut;
    const g = (yOut - 0.299 * r - 0.114 * b) / 0.587;

    data[o] = r < 0 ? 0 : r > 1 ? 1 : r;
    data[o + 1] = g < 0 ? 0 : g > 1 ? 1 : g;
    data[o + 2] = b < 0 ? 0 : b > 1 ? 1 : b;
  }
}

/** Morphological star halo reduction */
function applyStarReduction(data: Float32Array, width: number, height: number, strength: number) {
  if (strength <= 0.001) return;
  const copy = new Float32Array(data);
  const blend = strength * 0.78;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const cIdx = (y * width + x) * 4;
      const lum = 0.2126 * copy[cIdx] + 0.7152 * copy[cIdx + 1] + 0.0722 * copy[cIdx + 2];
      if (lum < 0.22) continue;

      // 3x3 minimum neighbor per channel
      for (let ch = 0; ch < 3; ch++) {
        let minVal = copy[cIdx + ch];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nVal = copy[((y + dy) * width + (x + dx)) * 4 + ch];
            if (nVal < minVal) minVal = nVal;
          }
        }
        // Only erode steep star halos (high local contrast)
        const delta = copy[cIdx + ch] - minVal;
        if (delta > 0.04) {
          const starMask = Math.min(1, (lum - 0.22) * 2.2);
          data[cIdx + ch] = copy[cIdx + ch] * (1 - blend * starMask) + minVal * (blend * starMask);
        }
      }
    }
  }
}

/** 3-scale wavelet detail enhancement + unsharp sharpen + local HDR contrast */
function applyDetailAndContrast(
  data: Float32Array,
  width: number,
  height: number,
  waveletFine: number,
  waveletMedium: number,
  sharpen: number,
  localContrast: number
) {
  if (
    waveletFine <= 0.001 &&
    waveletMedium <= 0.001 &&
    sharpen <= 0.001 &&
    localContrast <= 0.001
  ) {
    return;
  }

  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
  }

  const blur1 = waveletFine > 0.001 || sharpen > 0.001 ? boxBlurChannel(lum, width, height, 1.2) : lum;
  const blur2 = waveletMedium > 0.001 ? boxBlurChannel(lum, width, height, 3.2) : lum;
  const blurLarge = localContrast > 0.001 ? boxBlurChannel(lum, width, height, 14) : lum;

  for (let i = 0; i < n; i++) {
    const l = lum[i];
    if (l < 1e-5) continue;

    // Protect dark sky background from noise amplification
    const signalMask = Math.min(1, Math.max(0, (l - 0.015) * 10));
    let deltaL = 0;

    if (waveletFine > 0.001) {
      deltaL += (l - blur1[i]) * waveletFine * 0.9 * signalMask;
    }
    if (waveletMedium > 0.001) {
      deltaL += (blur1[i] - blur2[i]) * waveletMedium * 0.85 * signalMask;
    }
    if (sharpen > 0.001) {
      deltaL += (l - blur1[i]) * sharpen * 0.7 * signalMask;
    }
    if (localContrast > 0.001) {
      deltaL += (l - blurLarge[i]) * localContrast * 0.55 * signalMask;
    }

    const newL = Math.min(1, Math.max(0, l + deltaL));
    const ratio = newL / l;
    const o = i * 4;
    data[o] = Math.min(1, Math.max(0, data[o] * ratio));
    data[o + 1] = Math.min(1, Math.max(0, data[o + 1] * ratio));
    data[o + 2] = Math.min(1, Math.max(0, data[o + 2] * ratio));
  }
}

export function processAstroImage(
  src: Float32Array,
  srcW: number,
  srcH: number,
  params: AstroEditParams,
  options?: {maxPreviewDim?: number; skipUpscale?: boolean}
): {data: Float32Array; width: number; height: number} {
  // 1. Geometry (crop, rotate, flip)
  let stage = applyGeometry(src, srcW, srcH, params);

  // 2. Preview downsampling for real-time interactive responsiveness on Windows 11 & Android 17
  if (options?.maxPreviewDim) {
    stage = downsampleForPreview(stage.data, stage.width, stage.height, options.maxPreviewDim);
  }

  const {data, width, height} = stage;
  const totalPixels = width * height;

  // 3. Background Gradient Removal & Neutralization
  removeBackgroundGradient(data, width, height, params.bgRemoval);
  if (params.bgNeutralize) {
    neutralizeBackground(data, width, height);
  }

  // 4. Tone Stretch (Exposure + Black/White/MTF + Arcsinh) + Color (Temp/Tint/SCNR/Sat/Vibrance)
  const expMult = Math.pow(2, params.exposure);
  const bp = Math.min(0.95, Math.max(0, params.blackPoint));
  const wp = Math.max(bp + 0.02, Math.min(1.0, params.whitePoint));
  const invSpan = 1 / (wp - bp);
  const m = Math.min(0.98, Math.max(0.02, params.midtones));

  const useAsinh = params.arcsinhStrength > 0.05;
  const asinhBeta = 1 + params.arcsinhStrength * 0.75;
  const asinhNorm = useAsinh ? Math.asinh(asinhBeta) : 1;

  const tempR = 1 + (params.temperature / 100) * 0.28;
  const tempB = 1 - (params.temperature / 100) * 0.28;
  const tintG = 1 - (params.tint / 100) * 0.22;

  const satFactor = 1 + params.saturation / 100;
  const vibFactor = params.vibrance / 100;

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    let r = data[o] * expMult;
    let g = data[o + 1] * expMult;
    let b = data[o + 2] * expMult;

    // Rescale black/white + MTF
    r = mtf(m, Math.min(1, Math.max(0, (r - bp) * invSpan)));
    g = mtf(m, Math.min(1, Math.max(0, (g - bp) * invSpan)));
    b = mtf(m, Math.min(1, Math.max(0, (b - bp) * invSpan)));

    // Color-preserving Arcsinh stretch
    if (useAsinh) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (l > 1e-6) {
        const stretchedL = Math.asinh(asinhBeta * l) / asinhNorm;
        const scale = stretchedL / l;
        r = Math.min(1, r * scale);
        g = Math.min(1, g * scale);
        b = Math.min(1, b * scale);
      }
    }

    // Temperature & Tint
    r *= tempR;
    g *= tintG;
    b *= tempB;

    // SCNR Average-Neutral Green Noise Reduction
    if (params.scnrGreen > 0.001) {
      const avgRB = 0.5 * (r + b);
      if (g > avgRB) {
        g = g * (1 - params.scnrGreen) + avgRB * params.scnrGreen;
      }
    }

    // Saturation & Vibrance
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const curSat = maxC > 1e-5 ? (maxC - minC) / maxC : 0;
    const vibBoost = vibFactor >= 0 ? vibFactor * (1 - curSat) * 0.85 : vibFactor * 0.6;
    const totalSat = Math.max(0, satFactor + vibBoost);

    r = lum + (r - lum) * totalSat;
    g = lum + (g - lum) * totalSat;
    b = lum + (b - lum) * totalSat;

    data[o] = r < 0 ? 0 : r > 1 ? 1 : r;
    data[o + 1] = g < 0 ? 0 : g > 1 ? 1 : g;
    data[o + 2] = b < 0 ? 0 : b > 1 ? 1 : b;
  }

  // 5. Denoise
  applyDenoise(data, width, height, params.lumaDenoise, params.chromaDenoise);

  // 6. Star Halo Reduction
  applyStarReduction(data, width, height, params.starReduction);

  // 7. Multiscale Wavelets, Sharpen & Local HDR Contrast
  applyDetailAndContrast(
    data,
    width,
    height,
    params.waveletFine,
    params.waveletMedium,
    params.sharpen,
    params.localContrast
  );

  // 8. Upscaling (applied at full fidelity on export or when upscale preview is enabled)
  if (!options?.skipUpscale && params.upscaleFactor > 1) {
    return upscaleRGBA(data, width, height, params.upscaleFactor, params.upscaleMethod);
  }

  return {data, width, height};
}

export function floatToImageData(data: Float32Array, width: number, height: number): ImageData {
  const clamped = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    clamped[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
  }
  return new ImageData(clamped, width, height);
}
