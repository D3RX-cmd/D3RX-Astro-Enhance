import type {DecodedAstroImage, FitsHeaderEntry} from './types';
import {computeStatsAndHistogram} from './stats';

const BLOCK_SIZE = 2880;
const CARD_SIZE = 80;

function parseHeaderCard(card: string): FitsHeaderEntry | null {
  const key = card.slice(0, 8).trim();
  if (!key || key === 'COMMENT' || key === 'HISTORY') {
    if (key === 'COMMENT' || key === 'HISTORY') {
      return {key, value: card.slice(8).trim(), comment: ''};
    }
    return null;
  }
  if (key === 'END') {
    return {key: 'END', value: '', comment: ''};
  }
  if (card[8] !== '=' || card[9] !== ' ') {
    return {key, value: card.slice(8).trim(), comment: ''};
  }

  const rest = card.slice(10);
  let value = '';
  let comment = '';

  const trimmed = rest.trimStart();
  if (trimmed.startsWith("'")) {
    // String literal with possible doubled quotes ''
    let i = 1;
    let parsed = '';
    while (i < trimmed.length) {
      if (trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          parsed += "'";
          i += 2;
          continue;
        }
        i += 1;
        break;
      }
      parsed += trimmed[i];
      i += 1;
    }
    value = parsed.trim();
    const after = trimmed.slice(i);
    const slashIdx = after.indexOf('/');
    if (slashIdx !== -1) {
      comment = after.slice(slashIdx + 1).trim();
    }
  } else {
    const slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) {
      value = rest.slice(0, slashIdx).trim();
      comment = rest.slice(slashIdx + 1).trim();
    } else {
      value = rest.trim();
    }
  }

  return {key, value, comment};
}

/** Bilinear RGGB Bayer demosaicing on a normalized monochrome plane */
export function debayerRGGBBuffer(mono: Float32Array, width: number, height: number): Float32Array {
  const rgba = new Float32Array(width * height * 4);

  const sample = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x >= width ? width - 1 : x;
    const cy = y < 0 ? 0 : y >= height ? height - 1 : y;
    return mono[cy * width + cx];
  };

  for (let y = 0; y < height; y++) {
    const yEven = (y & 1) === 0;
    for (let x = 0; x < width; x++) {
      const xEven = (x & 1) === 0;
      const idx = (y * width + x) * 4;
      const c = mono[y * width + x];

      let r = 0;
      let g = 0;
      let b = 0;

      if (yEven && xEven) {
        // R site
        r = c;
        g = 0.25 * (sample(x - 1, y) + sample(x + 1, y) + sample(x, y - 1) + sample(x, y + 1));
        b = 0.25 * (sample(x - 1, y - 1) + sample(x + 1, y - 1) + sample(x - 1, y + 1) + sample(x + 1, y + 1));
      } else if (yEven && !xEven) {
        // G on R row
        r = 0.5 * (sample(x - 1, y) + sample(x + 1, y));
        g = c;
        b = 0.5 * (sample(x, y - 1) + sample(x, y + 1));
      } else if (!yEven && xEven) {
        // G on B row
        r = 0.5 * (sample(x, y - 1) + sample(x, y + 1));
        g = c;
        b = 0.5 * (sample(x - 1, y) + sample(x + 1, y));
      } else {
        // B site
        r = 0.25 * (sample(x - 1, y - 1) + sample(x + 1, y - 1) + sample(x - 1, y + 1) + sample(x + 1, y + 1));
        g = 0.25 * (sample(x - 1, y) + sample(x + 1, y) + sample(x, y - 1) + sample(x, y + 1));
        b = c;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 1.0;
    }
  }

  return rgba;
}

export function decodeFits(buffer: ArrayBuffer, fileName: string, debayer = false): DecodedAstroImage {
  if (buffer.byteLength < BLOCK_SIZE) {
    throw new Error('Invalid FITS file: file is smaller than a single 2880-byte FITS block.');
  }

  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('ascii');
  const headers: FitsHeaderEntry[] = [];
  let headerBytes = 0;
  let foundEnd = false;

  for (let offset = 0; offset + BLOCK_SIZE <= bytes.length; offset += BLOCK_SIZE) {
    const blockStr = decoder.decode(bytes.subarray(offset, offset + BLOCK_SIZE));
    for (let c = 0; c < BLOCK_SIZE; c += CARD_SIZE) {
      const card = blockStr.slice(c, c + CARD_SIZE);
      const parsed = parseHeaderCard(card);
      if (!parsed) continue;
      if (parsed.key === 'END') {
        foundEnd = true;
        break;
      }
      headers.push(parsed);
    }
    headerBytes = offset + BLOCK_SIZE;
    if (foundEnd) break;
  }

  if (!foundEnd) {
    throw new Error('Invalid FITS header: END keyword missing.');
  }

  const getHeader = (key: string): string | undefined => headers.find((h) => h.key === key)?.value;
  const getNumber = (key: string, fallback: number): number => {
    const v = getHeader(key);
    if (v === undefined) return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  const simple = getHeader('SIMPLE');
  if (simple !== 'T') {
    throw new Error('Unsupported FITS structure: primary HDU must declare SIMPLE = T.');
  }

  const bitpix = getNumber('BITPIX', 16);
  const naxis = getNumber('NAXIS', 0);
  if (naxis < 2) {
    throw new Error(`FITS primary HDU has NAXIS=${naxis}; expected at least a 2D image.`);
  }

  const width = getNumber('NAXIS1', 0);
  const height = getNumber('NAXIS2', 0);
  const depth = naxis >= 3 ? Math.max(1, getNumber('NAXIS3', 1)) : 1;

  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid FITS dimensions: ${width}x${height}.`);
  }

  const bscale = getNumber('BSCALE', 1);
  const bzero = getNumber('BZERO', 0);
  const bayerPattern = getHeader('BAYERPAT');

  const bytesPerSample = Math.abs(bitpix) / 8;
  const planePixels = width * height;
  const channels = depth >= 3 ? 3 : 1;
  const expectedDataBytes = planePixels * channels * bytesPerSample;

  if (headerBytes + expectedDataBytes > buffer.byteLength) {
    throw new Error(
      `Truncated FITS data: expected ${expectedDataBytes} pixel bytes after header, got ${buffer.byteLength - headerBytes}.`
    );
  }

  const view = new DataView(buffer, headerBytes, expectedDataBytes);
  const readSample = (sampleIndex: number): number => {
    const byteOffset = sampleIndex * bytesPerSample;
    let raw = 0;
    switch (bitpix) {
      case 8:
        raw = view.getUint8(byteOffset);
        break;
      case 16:
        raw = view.getInt16(byteOffset, false);
        break;
      case -16:
        raw = view.getUint16(byteOffset, false);
        break;
      case 32:
        raw = view.getInt32(byteOffset, false);
        break;
      case -32:
        raw = view.getFloat32(byteOffset, false);
        break;
      case -64:
        raw = view.getFloat64(byteOffset, false);
        break;
      default:
        throw new Error(`Unsupported FITS BITPIX=${bitpix}.`);
    }
    const physical = bzero + bscale * raw;
    return Number.isFinite(physical) ? physical : 0;
  };

  const totalSamples = planePixels * channels;
  const physicalBuf = new Float32Array(totalSamples);
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let i = 0; i < totalSamples; i++) {
    const v = readSample(i);
    physicalBuf[i] = v;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  // Normalize to [0, 1] while preserving linear scale
  let offset = 0;
  let scale = 1;
  if (bitpix === 8 && minVal >= 0 && maxVal <= 255) {
    offset = 0;
    scale = 1 / 255;
  } else if ((bitpix === 16 || bitpix === -16) && minVal >= 0 && maxVal <= 65535) {
    offset = 0;
    scale = 1 / 65535;
  } else if ((bitpix === -32 || bitpix === -64) && minVal >= -0.05 && maxVal <= 1.05) {
    offset = 0;
    scale = 1;
  } else {
    const span = maxVal - minVal;
    offset = minVal;
    scale = span > 1e-12 ? 1 / span : 1;
  }

  for (let i = 0; i < totalSamples; i++) {
    const norm = (physicalBuf[i] - offset) * scale;
    physicalBuf[i] = norm < 0 ? 0 : norm > 1 ? 1 : norm;
  }

  let rgba: Float32Array;
  let rawMono: Float32Array | undefined;

  if (channels === 1) {
    rawMono = physicalBuf;
    if (debayer || (bayerPattern && bayerPattern.toUpperCase().includes('RGGB'))) {
      rgba = debayerRGGBBuffer(rawMono, width, height);
    } else {
      rgba = new Float32Array(planePixels * 4);
      for (let i = 0; i < planePixels; i++) {
        const v = rawMono[i];
        const o = i * 4;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 1.0;
      }
    }
  } else {
    rgba = new Float32Array(planePixels * 4);
    for (let i = 0; i < planePixels; i++) {
      const o = i * 4;
      rgba[o] = physicalBuf[i];
      rgba[o + 1] = physicalBuf[planePixels + i];
      rgba[o + 2] = physicalBuf[planePixels * 2 + i];
      rgba[o + 3] = 1.0;
    }
  }

  // Flip Y because FITS origin (0,0) is bottom-left in FITS convention, whereas display canvas is top-left
  const flipped = new Float32Array(rgba.length);
  const rowStride = width * 4;
  for (let y = 0; y < height; y++) {
    const srcStart = (height - 1 - y) * rowStride;
    const dstStart = y * rowStride;
    flipped.set(rgba.subarray(srcStart, srcStart + rowStride), dstStart);
  }

  let flippedMono: Float32Array | undefined;
  if (rawMono) {
    flippedMono = new Float32Array(rawMono.length);
    for (let y = 0; y < height; y++) {
      const srcStart = (height - 1 - y) * width;
      const dstStart = y * width;
      flippedMono.set(rawMono.subarray(srcStart, srcStart + width), dstStart);
    }
  }

  const stats = computeStatsAndHistogram(flipped, width, height);
  // Treat FITS as linear when median luminance is low (< 0.14) and bit depth > 8
  const isLinear = Math.abs(bitpix) >= 16 && stats.median < 0.14;

  return {
    width,
    height,
    channels,
    bitDepth: Math.abs(bitpix),
    format: 'FITS',
    fileName,
    fileSize: buffer.byteLength,
    data: flipped,
    rawMono: flippedMono,
    isLinear,
    bayerPattern,
    fitsHeaders: headers,
    stats,
  };
}

function formatFitsCard(key: string, value: string | number | boolean, comment?: string): string {
  const k = key.padEnd(8, ' ').slice(0, 8);
  let valStr: string;
  if (typeof value === 'boolean') {
    valStr = (value ? 'T' : 'F').padStart(20, ' ');
  } else if (typeof value === 'number') {
    valStr = Number.isInteger(value)
      ? String(value).padStart(20, ' ')
      : value.toExponential(6).padStart(20, ' ');
  } else {
    const escaped = value.replace(/'/g, "''");
    valStr = `'${escaped.padEnd(8, ' ')}'`;
  }
  let card = `${k}= ${valStr}`;
  if (comment) {
    card += ` / ${comment}`;
  }
  return card.padEnd(CARD_SIZE, ' ').slice(0, CARD_SIZE);
}

export function encodeFits(
  width: number,
  height: number,
  rgbaData: Float32Array,
  bitpix: 16 | -32 = 16,
  extraHeaders?: FitsHeaderEntry[]
): Uint8Array {
  const cards: string[] = [
    formatFitsCard('SIMPLE', true, 'Standard FITS format'),
    formatFitsCard('BITPIX', bitpix, bitpix === 16 ? '16-bit unsigned via BZERO' : '32-bit IEEE float'),
    formatFitsCard('NAXIS', 3, '3D RGB image cube'),
    formatFitsCard('NAXIS1', width, 'Image width in pixels'),
    formatFitsCard('NAXIS2', height, 'Image height in pixels'),
    formatFitsCard('NAXIS3', 3, 'RGB color planes'),
    formatFitsCard('BSCALE', 1, 'Linear scaling factor'),
    formatFitsCard('BZERO', bitpix === 16 ? 32768 : 0, bitpix === 16 ? 'Unsigned 16-bit offset' : 'Zero offset'),
    formatFitsCard('CREATOR', 'D3RX Astro Enhance', 'Exported by D3RX Astro Enhance'),
  ];

  const reserved = new Set(['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'NAXIS3', 'BSCALE', 'BZERO', 'CREATOR', 'END']);
  if (extraHeaders) {
    for (const entry of extraHeaders) {
      if (reserved.has(entry.key) || !entry.key || entry.key === 'COMMENT' || entry.key === 'HISTORY') continue;
      const num = Number(entry.value);
      if (entry.value === 'T' || entry.value === 'F') {
        cards.push(formatFitsCard(entry.key, entry.value === 'T', entry.comment));
      } else if (entry.value !== '' && Number.isFinite(num)) {
        cards.push(formatFitsCard(entry.key, num, entry.comment));
      } else {
        cards.push(formatFitsCard(entry.key, entry.value, entry.comment));
      }
    }
  }

  cards.push('END'.padEnd(CARD_SIZE, ' '));

  const rawHeaderStr = cards.join('');
  const headerBlocks = Math.ceil(rawHeaderStr.length / BLOCK_SIZE);
  const headerByteLength = headerBlocks * BLOCK_SIZE;

  const planePixels = width * height;
  const bytesPerSample = Math.abs(bitpix) / 8;
  const rawDataByteLength = planePixels * 3 * bytesPerSample;
  const dataBlocks = Math.ceil(rawDataByteLength / BLOCK_SIZE);
  const paddedDataByteLength = dataBlocks * BLOCK_SIZE;

  const out = new Uint8Array(headerByteLength + paddedDataByteLength);
  out.fill(32, 0, headerByteLength); // space-padded ASCII header
  const encoder = new TextEncoder();
  out.set(encoder.encode(rawHeaderStr), 0);

  const view = new DataView(out.buffer, headerByteLength, rawDataByteLength);
  for (let y = 0; y < height; y++) {
    // Flip back to FITS bottom-left origin
    const srcY = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const srcIdx = (srcY * width + x) * 4;
      const dstPixel = y * width + x;
      for (let ch = 0; ch < 3; ch++) {
        const val = Math.min(1, Math.max(0, rgbaData[srcIdx + ch]));
        const sampleIdx = ch * planePixels + dstPixel;
        if (bitpix === 16) {
          const u16 = Math.round(val * 65535);
          view.setInt16(sampleIdx * 2, u16 - 32768, false);
        } else {
          view.setFloat32(sampleIdx * 4, val, false);
        }
      }
    }
  }

  return out;
}
