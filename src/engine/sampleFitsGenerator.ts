import {encodeFits} from './fitsCodec';
import type {FitsHeaderEntry} from './types';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates a real, standards-compliant 16-bit linear RGB FITS file
 * simulating an unstretched deep-sky emission nebula exposure with sky gradient & Gaussian stars.
 */
export function generateLinearNebulaFits(width = 480, height = 360): ArrayBuffer {
  const rgba = new Float32Array(width * height * 4);
  const rand = seededRand(4219);

  // Linear signal stays low (0.015 .. 0.22) so Auto-STF & Arcsinh shine
  for (let y = 0; y < height; y++) {
    const ny = (y / height) * 2 - 1;
    for (let x = 0; x < width; x++) {
      const nx = (x / width) * 2 - 1;
      const r2 = nx * nx * 1.1 + ny * ny * 1.4;

      // Subtle diagonal light pollution sky gradient
      const skyGrad = 0.018 + 0.012 * ((x / width) * 0.7 + (1 - y / height) * 0.5);
      const noise = (rand() - 0.5) * 0.004;

      // Emission nebula lobes (Ha crimson + OIII core)
      const lobe1 = Math.exp(-r2 * 4.2) * 0.14;
      const lobe2 = Math.exp(-((nx - 0.22) ** 2 * 9 + (ny + 0.14) ** 2 * 11)) * 0.11;
      const dustLane = Math.exp(-((nx + ny * 0.5 - 0.05) ** 2 * 48)) * 0.55;
      const filament = 0.75 + 0.25 * Math.sin(nx * 14 + Math.cos(ny * 10) * 2.2);

      const nebR = Math.max(0, (lobe1 * 1.15 + lobe2 * 0.45) * filament * (1 - dustLane * 0.65));
      const nebG = Math.max(0, (lobe1 * 0.42 + lobe2 * 0.85) * filament * (1 - dustLane * 0.5));
      const nebB = Math.max(0, (lobe1 * 0.52 + lobe2 * 0.98) * filament * (1 - dustLane * 0.45));

      const idx = (y * width + x) * 4;
      rgba[idx] = Math.min(1, Math.max(0, skyGrad * 1.08 + nebR + noise));
      rgba[idx + 1] = Math.min(1, Math.max(0, skyGrad * 1.03 + nebG + noise));
      rgba[idx + 2] = Math.min(1, Math.max(0, skyGrad * 0.96 + nebB + noise));
      rgba[idx + 3] = 1;
    }
  }

  // Add 140 pinpoint Gaussian PSF stars
  for (let s = 0; s < 140; s++) {
    const sx = rand() * width;
    const sy = rand() * height;
    const mag = Math.pow(rand(), 3.2) * 0.75 + 0.06;
    const sigma = 0.85 + rand() * 1.15;
    const temp = rand();
    const cR = temp < 0.35 ? 1.0 : temp < 0.7 ? 0.95 : 0.72;
    const cG = temp < 0.35 ? 0.78 : temp < 0.7 ? 0.96 : 0.86;
    const cB = temp < 0.35 ? 0.55 : temp < 0.7 ? 1.0 : 1.0;

    const rad = Math.ceil(sigma * 3.5);
    const x0 = Math.max(0, Math.floor(sx - rad));
    const x1 = Math.min(width - 1, Math.ceil(sx + rad));
    const y0 = Math.max(0, Math.floor(sy - rad));
    const y1 = Math.min(height - 1, Math.ceil(sy + rad));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - sx) ** 2 + (y - sy) ** 2;
        const psf = mag * Math.exp(-d2 / (2 * sigma * sigma));
        const idx = (y * width + x) * 4;
        rgba[idx] = Math.min(1, rgba[idx] + psf * cR);
        rgba[idx + 1] = Math.min(1, rgba[idx + 1] + psf * cG);
        rgba[idx + 2] = Math.min(1, rgba[idx + 2] + psf * cB);
      }
    }
  }

  const headers: FitsHeaderEntry[] = [
    {key: 'OBJECT', value: 'M42 Synthetic Linear', comment: 'Target object designation'},
    {key: 'TELESCOP', value: 'APO 102mm f/5.5', comment: 'Optical tube assembly'},
    {key: 'INSTRUME', value: 'IMX571 Cooled CMOS', comment: 'Imaging sensor'},
    {key: 'FILTER', value: 'Ha/OIII DualBand', comment: 'Optical filter'},
    {key: 'EXPTIME', value: '300.0', comment: 'Total exposure in seconds'},
    {key: 'CCD-TEMP', value: '-10.0', comment: 'Sensor temperature (C)'},
    {key: 'GAIN', value: '100', comment: 'Sensor gain setting'},
    {key: 'DATE-OBS', value: '2026-11-18T03:42:10', comment: 'UTC observation timestamp'},
  ];

  const encoded = encodeFits(width, height, rgba, 16, headers);
  return encoded.buffer as ArrayBuffer;
}
