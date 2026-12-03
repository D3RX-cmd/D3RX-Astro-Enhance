import {decodeFits, encodeFits} from './fitsCodec';
import {computeStatsAndHistogram} from './stats';
import {decodeTiff, encodeTiff} from './tiffCodec';
import type {AstroFormat, DecodedAstroImage, FitsHeaderEntry} from './types';

function detectFormatFromNameOrBytes(fileName: string, buf: ArrayBuffer): AstroFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.fits') || lower.endsWith('.fit') || lower.endsWith('.fts')) return 'FITS';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'TIFF';
  if (lower.endsWith('.png')) return 'PNG';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'JPEG';

  // Magic byte fallback
  if (buf.byteLength >= 6) {
    const bytes = new Uint8Array(buf, 0, Math.min(16, buf.byteLength));
    const ascii6 = String.fromCharCode(...bytes.subarray(0, 6));
    if (ascii6 === 'SIMPLE') return 'FITS';
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42 && bytes[3] === 0) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 42)
    ) {
      return 'TIFF';
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'PNG';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'JPEG';
  }
  return null;
}

async function decodeRasterViaCanvas(
  blob: Blob,
  fileName: string,
  fileSize: number,
  format: 'PNG' | 'JPEG'
): Promise<DecodedAstroImage> {
  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width;
  const height = bitmap.height;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not initialize 2D canvas context for raster decoding.');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const floatData = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    floatData[i] = src[i] / 255;
  }

  const stats = computeStatsAndHistogram(floatData, width, height);

  return {
    width,
    height,
    channels: 4,
    bitDepth: 8,
    format,
    fileName,
    fileSize,
    data: floatData,
    isLinear: false,
    stats,
  };
}

export async function decodeAstroFile(file: File, debayer = false): Promise<DecodedAstroImage> {
  const buffer = await file.arrayBuffer();
  const format = detectFormatFromNameOrBytes(file.name, buffer);

  if (!format) {
    throw new Error(`Unsupported file format for "${file.name}". Supported formats: FITS, TIFF, JPEG, PNG.`);
  }

  if (format === 'FITS') {
    return decodeFits(buffer, file.name, debayer);
  }
  if (format === 'TIFF') {
    return decodeTiff(buffer, file.name);
  }

  const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
  return decodeRasterViaCanvas(new Blob([buffer], {type: mime}), file.name, file.size, format);
}

export async function decodeAstroBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  debayer = false
): Promise<DecodedAstroImage> {
  const format = detectFormatFromNameOrBytes(fileName, buffer);
  if (!format) {
    throw new Error(`Unsupported file format for "${fileName}".`);
  }
  if (format === 'FITS') return decodeFits(buffer, fileName, debayer);
  if (format === 'TIFF') return decodeTiff(buffer, fileName);
  const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
  return decodeRasterViaCanvas(new Blob([buffer], {type: mime}), fileName, buffer.byteLength, format);
}

export async function decodeImageFromUrl(url: string, fileName: string): Promise<DecodedAstroImage> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load sample image "${fileName}" (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  const format: 'PNG' | 'JPEG' = fileName.toLowerCase().endsWith('.png') ? 'PNG' : 'JPEG';
  return decodeRasterViaCanvas(blob, fileName, blob.size, format);
}

export interface ExportOptions {
  format: AstroFormat;
  fileName: string;
  jpegQuality?: number; // 0.5 .. 1.0
  tiffBitDepth?: 8 | 16;
  fitsBitpix?: 16 | -32;
  fitsHeaders?: FitsHeaderEntry[];
}

export async function encodeAstroOutput(
  data: Float32Array,
  width: number,
  height: number,
  options: ExportOptions
): Promise<{blob: Blob; downloadName: string}> {
  const baseName = options.fileName.replace(/\.[^/.]+$/, '');

  if (options.format === 'FITS') {
    const bytes = encodeFits(width, height, data, options.fitsBitpix ?? 16, options.fitsHeaders);
    return {
      blob: new Blob([bytes.buffer as ArrayBuffer], {type: 'application/fits'}),
      downloadName: `${baseName}_enhanced.fits`,
    };
  }

  if (options.format === 'TIFF') {
    const bytes = encodeTiff(width, height, data, options.tiffBitDepth ?? 16);
    return {
      blob: new Blob([bytes.buffer as ArrayBuffer], {type: 'image/tiff'}),
      downloadName: `${baseName}_enhanced.tiff`,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create canvas context for export.');
  }

  const clamped = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    clamped[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
  }
  ctx.putImageData(new ImageData(clamped, width, height), 0, 0);

  const mime = options.format === 'PNG' ? 'image/png' : 'image/jpeg';
  const ext = options.format === 'PNG' ? 'png' : 'jpg';
  const quality = options.format === 'JPEG' ? (options.jpegQuality ?? 0.94) : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error(`Browser failed to encode ${options.format}.`));
      },
      mime,
      quality
    );
  });

  return {
    blob,
    downloadName: `${baseName}_enhanced.${ext}`,
  };
}
