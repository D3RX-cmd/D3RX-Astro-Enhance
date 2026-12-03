import type {ImageStats} from './types';

export function computeStatsAndHistogram(data: Float32Array, width: number, height: number): ImageStats {
  const totalPixels = width * height;
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histL = new Uint32Array(256);

  // Sample up to ~200k pixels for fast exact-enough median/MAD on huge frames
  const stride = Math.max(1, Math.floor(totalPixels / 200000));
  const sampleCount = Math.ceil(totalPixels / stride);
  const lumSamples = new Float32Array(sampleCount);

  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let clippedLow = 0;
  let clippedHigh = 0;
  let sIdx = 0;

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    const r = Math.min(1, Math.max(0, data[o]));
    const g = Math.min(1, Math.max(0, data[o + 1]));
    const b = Math.min(1, Math.max(0, data[o + 2]));
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    const rBin = Math.min(255, (r * 255) | 0);
    const gBin = Math.min(255, (g * 255) | 0);
    const bBin = Math.min(255, (b * 255) | 0);
    const lBin = Math.min(255, (lum * 255) | 0);

    histR[rBin]++;
    histG[gBin]++;
    histB[bBin]++;
    histL[lBin]++;

    sum += lum;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
    if (lum <= 0.002) clippedLow++;
    if (lum >= 0.998) clippedHigh++;

    if (i % stride === 0 && sIdx < sampleCount) {
      lumSamples[sIdx++] = lum;
    }
  }

  const usedSamples = lumSamples.subarray(0, sIdx);
  usedSamples.sort();
  const median = usedSamples.length > 0 ? usedSamples[Math.floor(usedSamples.length / 2)] : 0;

  const absDevs = new Float32Array(usedSamples.length);
  for (let i = 0; i < usedSamples.length; i++) {
    absDevs[i] = Math.abs(usedSamples[i] - median);
  }
  absDevs.sort();
  const rawMad = absDevs.length > 0 ? absDevs[Math.floor(absDevs.length / 2)] : 0;
  const mad = rawMad * 1.4826;

  const mean = totalPixels > 0 ? sum / totalPixels : 0;
  let varSum = 0;
  for (let i = 0; i < usedSamples.length; i++) {
    const d = usedSamples[i] - mean;
    varSum += d * d;
  }
  const stdDev = usedSamples.length > 1 ? Math.sqrt(varSum / usedSamples.length) : 0;

  return {
    mean,
    median,
    mad,
    stdDev,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 1,
    clippedLowPct: totalPixels > 0 ? (clippedLow / totalPixels) * 100 : 0,
    clippedHighPct: totalPixels > 0 ? (clippedHigh / totalPixels) * 100 : 0,
    histR,
    histG,
    histB,
    histL,
  };
}

/** Midtones Transfer Function matching PixInsight's MTF(m, x) */
export function mtf(m: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (Math.abs(m - 0.5) < 1e-6) return x;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}

/** Inverse MTF to solve m given x and target y = mtf(m, x) */
function solveMtfForMidtone(x: number, targetY: number): number {
  if (x <= 0) return 0.5;
  if (x >= 1) return 0.5;
  const num = x * (targetY - 1);
  const den = x * (2 * targetY - 1) - targetY;
  if (Math.abs(den) < 1e-8) return 0.5;
  const m = num / den;
  return Math.min(0.95, Math.max(0.02, m));
}

/** Compute automatic Screen Transfer Function parameters using median + MAD */
export function solveAutoSTF(stats: ImageStats): {
  blackPoint: number;
  midtones: number;
  whitePoint: number;
} {
  const mad = Math.max(stats.mad, 0.0008);
  const blackPoint = Math.min(0.42, Math.max(0, stats.median - 2.8 * mad));
  const whitePoint = 1.0;
  const span = Math.max(1e-5, whitePoint - blackPoint);
  const normMedian = Math.min(0.95, Math.max(0.0005, (stats.median - blackPoint) / span));
  const targetBg = 0.24;
  const midtones = normMedian >= targetBg ? 0.5 : solveMtfForMidtone(normMedian, targetBg);

  return {
    blackPoint: Number(blackPoint.toFixed(4)),
    midtones: Number(midtones.toFixed(4)),
    whitePoint,
  };
}
