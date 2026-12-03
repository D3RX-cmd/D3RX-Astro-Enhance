export type AstroFormat = 'FITS' | 'TIFF' | 'JPEG' | 'PNG';

export interface FitsHeaderEntry {
  key: string;
  value: string;
  comment: string;
}

export interface ImageStats {
  mean: number;
  median: number;
  mad: number;
  stdDev: number;
  min: number;
  max: number;
  clippedLowPct: number;
  clippedHighPct: number;
  histR: Uint32Array;
  histG: Uint32Array;
  histB: Uint32Array;
  histL: Uint32Array;
}

export interface DecodedAstroImage {
  width: number;
  height: number;
  channels: number;
  bitDepth: number;
  format: AstroFormat;
  fileName: string;
  fileSize: number;
  /** Normalized RGBA Float32Array in [0, 1] range (4 floats per pixel) */
  data: Float32Array;
  isLinear: boolean;
  bayerPattern?: string;
  fitsHeaders?: FitsHeaderEntry[];
  /** Preserves original monochrome buffer for optional RGGB debayering */
  rawMono?: Float32Array;
  stats: ImageStats;
}

export type UpscaleFactor = 1 | 2 | 4;
export type UpscaleMethod = 'lanczos3' | 'bicubic' | 'astro-detail';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AstroEditParams {
  // Stretch & Tone
  blackPoint: number; // 0 .. 0.45
  midtones: number; // 0.02 .. 0.98 (0.5 = neutral)
  whitePoint: number; // 0.55 .. 1.0
  arcsinhStrength: number; // 0 .. 80
  exposure: number; // -2.0 .. +2.0 EV

  // Color & Background
  bgRemoval: number; // 0 .. 1
  bgNeutralize: boolean;
  scnrGreen: number; // 0 .. 1
  temperature: number; // -100 .. +100
  tint: number; // -100 .. +100
  saturation: number; // -100 .. +100
  vibrance: number; // -100 .. +100

  // Detail & Stars
  waveletFine: number; // 0 .. 2
  waveletMedium: number; // 0 .. 2
  sharpen: number; // 0 .. 2
  lumaDenoise: number; // 0 .. 1
  chromaDenoise: number; // 0 .. 1
  starReduction: number; // 0 .. 1
  localContrast: number; // 0 .. 1

  // Scale & Geometry
  upscaleFactor: UpscaleFactor;
  upscaleMethod: UpscaleMethod;
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  crop: CropRect;
  debayerRGGB: boolean;
}

export const DEFAULT_EDIT_PARAMS: AstroEditParams = {
  blackPoint: 0,
  midtones: 0.5,
  whitePoint: 1.0,
  arcsinhStrength: 0,
  exposure: 0,

  bgRemoval: 0,
  bgNeutralize: false,
  scnrGreen: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,

  waveletFine: 0,
  waveletMedium: 0,
  sharpen: 0,
  lumaDenoise: 0,
  chromaDenoise: 0,
  starReduction: 0,
  localContrast: 0,

  upscaleFactor: 1,
  upscaleMethod: 'astro-detail',
  rotation: 0,
  flipH: false,
  flipV: false,
  crop: {x: 0, y: 0, w: 1, h: 1},
  debayerRGGB: false,
};
