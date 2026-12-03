import type {DecodedAstroImage} from './types';
import {computeStatsAndHistogram} from './stats';

const TAG_IMAGE_WIDTH = 256;
const TAG_IMAGE_LENGTH = 257;
const TAG_BITS_PER_SAMPLE = 258;
const TAG_COMPRESSION = 259;
const TAG_PHOTOMETRIC = 262;
const TAG_STRIP_OFFSETS = 273;
const TAG_SAMPLES_PER_PIXEL = 277;
const TAG_ROWS_PER_STRIP = 278;
const TAG_STRIP_BYTE_COUNTS = 279;
const TAG_PLANAR_CONFIG = 284;
const TAG_PREDICTOR = 317;
const TAG_TILE_WIDTH = 322;
const TAG_TILE_LENGTH = 323;
const TAG_TILE_OFFSETS = 324;
const TAG_TILE_BYTE_COUNTS = 325;
const TAG_SAMPLE_FORMAT = 339;

const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

function readTagValues(view: DataView, littleEndian: boolean, type: number, count: number, valueOffset: number): number[] {
  const elemSize = TYPE_SIZES[type] ?? 1;
  const totalBytes = elemSize * count;
  const startOffset = totalBytes <= 4 ? valueOffset : view.getUint32(valueOffset, littleEndian);
  const values: number[] = [];

  for (let i = 0; i < count; i++) {
    const pos = startOffset + i * elemSize;
    if (pos + elemSize > view.byteLength) break;
    switch (type) {
      case 1:
      case 7:
        values.push(view.getUint8(pos));
        break;
      case 3:
        values.push(view.getUint16(pos, littleEndian));
        break;
      case 4:
        values.push(view.getUint32(pos, littleEndian));
        break;
      case 6:
        values.push(view.getInt8(pos));
        break;
      case 8:
        values.push(view.getInt16(pos, littleEndian));
        break;
      case 9:
        values.push(view.getInt32(pos, littleEndian));
        break;
      case 11:
        values.push(view.getFloat32(pos, littleEndian));
        break;
      case 12:
        values.push(view.getFloat64(pos, littleEndian));
        break;
      default:
        values.push(view.getUint32(pos, littleEndian));
    }
  }
  return values;
}

function decodePackBits(input: Uint8Array, expectedSize: number): Uint8Array {
  const out = new Uint8Array(expectedSize);
  let src = 0;
  let dst = 0;
  while (src < input.length && dst < expectedSize) {
    const n = (input[src] << 24) >> 24; // signed int8
    src++;
    if (n >= 0) {
      const count = n + 1;
      for (let i = 0; i < count && src < input.length && dst < expectedSize; i++) {
        out[dst++] = input[src++];
      }
    } else if (n !== -128) {
      const count = 1 - n;
      const val = src < input.length ? input[src++] : 0;
      for (let i = 0; i < count && dst < expectedSize; i++) {
        out[dst++] = val;
      }
    }
  }
  return out;
}

function decodeLZW(input: Uint8Array, expectedSize: number): Uint8Array {
  const out = new Uint8Array(expectedSize);
  let outPos = 0;
  let bitPos = 0;

  const readCode = (bitLen: number): number => {
    let code = 0;
    for (let i = 0; i < bitLen; i++) {
      const byteIdx = bitPos >> 3;
      if (byteIdx >= input.length) return 257;
      const bitIdx = 7 - (bitPos & 7);
      code = (code << 1) | ((input[byteIdx] >> bitIdx) & 1);
      bitPos++;
    }
    return code;
  };

  let codeSize = 9;
  let table: Uint8Array[] = [];
  const resetTable = () => {
    table = [];
    for (let i = 0; i < 256; i++) {
      table[i] = new Uint8Array([i]);
    }
    table[256] = new Uint8Array(0); // Clear
    table[257] = new Uint8Array(0); // EOI
    codeSize = 9;
  };

  resetTable();
  let oldCode = -1;

  while (outPos < expectedSize) {
    const code = readCode(codeSize);
    if (code === 257) break; // EOI
    if (code === 256) {
      resetTable();
      oldCode = -1;
      continue;
    }

    let entry: Uint8Array;
    if (code < table.length && table[code]) {
      entry = table[code];
      if (oldCode !== -1 && table[oldCode]) {
        const prev = table[oldCode];
        const nextEntry = new Uint8Array(prev.length + 1);
        nextEntry.set(prev);
        nextEntry[prev.length] = entry[0];
        table.push(nextEntry);
      }
    } else if (code === table.length && oldCode !== -1 && table[oldCode]) {
      const prev = table[oldCode];
      entry = new Uint8Array(prev.length + 1);
      entry.set(prev);
      entry[prev.length] = prev[0];
      table.push(entry);
    } else {
      break;
    }

    const writeLen = Math.min(entry.length, expectedSize - outPos);
    out.set(entry.subarray(0, writeLen), outPos);
    outPos += writeLen;
    oldCode = code;

    if (table.length === 511) codeSize = 10;
    else if (table.length === 1023) codeSize = 11;
    else if (table.length === 2047) codeSize = 12;
  }

  return out;
}

async function decodeDeflate(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Deflate-compressed TIFF requires browser DecompressionStream support.');
  }
  const tryFormat = async (fmt: 'deflate' | 'deflate-raw') => {
    const ds = new DecompressionStream(fmt);
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(input));
    await writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  };
  try {
    return await tryFormat('deflate');
  } catch {
    try {
      return await tryFormat('deflate-raw');
    } catch {
      throw new Error('Failed to decompress Deflate-encoded TIFF strip/tile.');
    }
  }
}

function undoHorizontalPredictor(
  buf: Uint8Array,
  width: number,
  rows: number,
  samplesPerPixel: number,
  bitsPerSample: number,
  littleEndian: boolean
) {
  if (bitsPerSample === 8) {
    const stride = width * samplesPerPixel;
    for (let y = 0; y < rows; y++) {
      const rowStart = y * stride;
      for (let x = samplesPerPixel; x < stride; x++) {
        buf[rowStart + x] = (buf[rowStart + x] + buf[rowStart + x - samplesPerPixel]) & 0xff;
      }
    }
  } else if (bitsPerSample === 16) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const stride = width * samplesPerPixel;
    for (let y = 0; y < rows; y++) {
      const rowBase = y * stride;
      for (let x = samplesPerPixel; x < stride; x++) {
        const cur = view.getUint16((rowBase + x) * 2, littleEndian);
        const prev = view.getUint16((rowBase + x - samplesPerPixel) * 2, littleEndian);
        view.setUint16((rowBase + x) * 2, (cur + prev) & 0xffff, littleEndian);
      }
    }
  }
}

export async function decodeTiff(buffer: ArrayBuffer, fileName: string): Promise<DecodedAstroImage> {
  if (buffer.byteLength < 8) {
    throw new Error('Invalid TIFF file: buffer too small.');
  }

  const view = new DataView(buffer);
  const byteOrder = view.getUint16(0, false);
  let littleEndian: boolean;
  if (byteOrder === 0x4949) littleEndian = true;
  else if (byteOrder === 0x4d4d) littleEndian = false;
  else throw new Error('Invalid TIFF file: missing II/MM byte order marker.');

  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new Error(`Unsupported TIFF variant (magic ${magic}; BigTIFF not supported).`);
  }

  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > buffer.byteLength) {
    throw new Error('Invalid TIFF IFD offset.');
  }

  const entryCount = view.getUint16(ifdOffset, littleEndian);
  const tags = new Map<number, number[]>();

  for (let i = 0; i < entryCount; i++) {
    const entryPos = ifdOffset + 2 + i * 12;
    if (entryPos + 12 > buffer.byteLength) break;
    const tagId = view.getUint16(entryPos, littleEndian);
    const type = view.getUint16(entryPos + 2, littleEndian);
    const count = view.getUint32(entryPos + 4, littleEndian);
    const vals = readTagValues(view, littleEndian, type, count, entryPos + 8);
    tags.set(tagId, vals);
  }

  const width = tags.get(TAG_IMAGE_WIDTH)?.[0] ?? 0;
  const height = tags.get(TAG_IMAGE_LENGTH)?.[0] ?? 0;
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid TIFF dimensions: ${width}x${height}.`);
  }

  const bitsArr = tags.get(TAG_BITS_PER_SAMPLE) ?? [8];
  const bitsPerSample = bitsArr[0] ?? 8;
  const compression = tags.get(TAG_COMPRESSION)?.[0] ?? 1;
  const photometric = tags.get(TAG_PHOTOMETRIC)?.[0] ?? 2;
  const samplesPerPixel = tags.get(TAG_SAMPLES_PER_PIXEL)?.[0] ?? (photometric <= 1 ? 1 : 3);
  const planarConfig = tags.get(TAG_PLANAR_CONFIG)?.[0] ?? 1;
  const predictor = tags.get(TAG_PREDICTOR)?.[0] ?? 1;
  const sampleFormat = tags.get(TAG_SAMPLE_FORMAT)?.[0] ?? 1;

  if (![8, 16, 32].includes(bitsPerSample)) {
    throw new Error(`Unsupported TIFF bit depth: ${bitsPerSample}-bit.`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const rawBytes = new Uint8Array(buffer);
  const rgba = new Float32Array(width * height * 4);

  const readNormalizedSample = (dv: DataView, bytePos: number): number => {
    if (bytePos + bytesPerSample > dv.byteLength) return 0;
    if (sampleFormat === 3 && bitsPerSample === 32) {
      const f = dv.getFloat32(bytePos, littleEndian);
      return Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 0;
    }
    if (sampleFormat === 2) {
      if (bitsPerSample === 32) {
        return Math.min(1, Math.max(0, dv.getInt32(bytePos, littleEndian) / 2147483647));
      }
      if (bitsPerSample === 16) {
        return Math.min(1, Math.max(0, dv.getInt16(bytePos, littleEndian) / 32767));
      }
      return Math.min(1, Math.max(0, dv.getInt8(bytePos) / 127));
    }
    if (bitsPerSample === 32) {
      return Math.min(1, Math.max(0, dv.getUint32(bytePos, littleEndian) / 4294967295));
    }
    if (bitsPerSample === 16) {
      return dv.getUint16(bytePos, littleEndian) / 65535;
    }
    return dv.getUint8(bytePos) / 255;
  };

  const decompressBlock = async (compressed: Uint8Array, expectedBytes: number): Promise<Uint8Array> => {
    if (compression === 1) {
      if (compressed.byteLength < expectedBytes) {
        const padded = new Uint8Array(expectedBytes);
        padded.set(compressed);
        return padded;
      }
      return compressed.subarray(0, expectedBytes);
    }
    if (compression === 32773) return decodePackBits(compressed, expectedBytes);
    if (compression === 5) return decodeLZW(compressed, expectedBytes);
    if (compression === 8 || compression === 32946) return decodeDeflate(compressed);
    throw new Error(`Unsupported TIFF compression scheme (${compression}).`);
  };

  const tileOffsets = tags.get(TAG_TILE_OFFSETS);
  const tileByteCounts = tags.get(TAG_TILE_BYTE_COUNTS);

  if (tileOffsets && tileByteCounts) {
    const tileW = tags.get(TAG_TILE_WIDTH)?.[0] ?? width;
    const tileH = tags.get(TAG_TILE_LENGTH)?.[0] ?? height;
    const tilesAcross = Math.ceil(width / tileW);
    const sppInBlock = planarConfig === 2 ? 1 : samplesPerPixel;
    const expectedTileBytes = tileW * tileH * sppInBlock * bytesPerSample;

    for (let t = 0; t < tileOffsets.length; t++) {
      const slice = rawBytes.subarray(tileOffsets[t], tileOffsets[t] + tileByteCounts[t]);
      const block = await decompressBlock(slice, expectedTileBytes);
      if (predictor === 2) {
        undoHorizontalPredictor(block, tileW, tileH, sppInBlock, bitsPerSample, littleEndian);
      }
      const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
      const planeIndex = planarConfig === 2 ? Math.floor(t / (tilesAcross * Math.ceil(height / tileH))) : 0;
      const tileIdxInPlane = planarConfig === 2 ? t % (tilesAcross * Math.ceil(height / tileH)) : t;
      const tx = (tileIdxInPlane % tilesAcross) * tileW;
      const ty = Math.floor(tileIdxInPlane / tilesAcross) * tileH;

      for (let ly = 0; ly < tileH && ty + ly < height; ly++) {
        for (let lx = 0; lx < tileW && tx + lx < width; lx++) {
          const dstIdx = ((ty + ly) * width + (tx + lx)) * 4;
          if (planarConfig === 2) {
            const v = readNormalizedSample(dv, (ly * tileW + lx) * bytesPerSample);
            if (planeIndex < 4) rgba[dstIdx + planeIndex] = v;
            if (planeIndex === 0 && samplesPerPixel === 1) {
              rgba[dstIdx + 1] = v;
              rgba[dstIdx + 2] = v;
              rgba[dstIdx + 3] = 1;
            }
          } else {
            const pBase = (ly * tileW + lx) * samplesPerPixel * bytesPerSample;
            if (samplesPerPixel === 1) {
              let v = readNormalizedSample(dv, pBase);
              if (photometric === 0) v = 1 - v;
              rgba[dstIdx] = v;
              rgba[dstIdx + 1] = v;
              rgba[dstIdx + 2] = v;
              rgba[dstIdx + 3] = 1;
            } else {
              rgba[dstIdx] = readNormalizedSample(dv, pBase);
              rgba[dstIdx + 1] = readNormalizedSample(dv, pBase + bytesPerSample);
              rgba[dstIdx + 2] = readNormalizedSample(dv, pBase + 2 * bytesPerSample);
              rgba[dstIdx + 3] = samplesPerPixel >= 4 ? readNormalizedSample(dv, pBase + 3 * bytesPerSample) : 1;
            }
          }
        }
      }
    }
  } else {
    const stripOffsets = tags.get(TAG_STRIP_OFFSETS) ?? [];
    if (stripOffsets.length === 0) {
      throw new Error('Invalid TIFF image: missing strip and tile offsets.');
    }
    const stripByteCounts = tags.get(TAG_STRIP_BYTE_COUNTS) ?? [];
    const rowsPerStrip = tags.get(TAG_ROWS_PER_STRIP)?.[0] ?? height;
    const stripsPerPlane = Math.ceil(height / rowsPerStrip);
    const sppInStrip = planarConfig === 2 ? 1 : samplesPerPixel;

    for (let s = 0; s < stripOffsets.length; s++) {
      const planeIndex = planarConfig === 2 ? Math.floor(s / stripsPerPlane) : 0;
      const stripInPlane = planarConfig === 2 ? s % stripsPerPlane : s;
      const startRow = stripInPlane * rowsPerStrip;
      if (startRow >= height) continue;
      const rowsHere = Math.min(rowsPerStrip, height - startRow);
      const expectedStripBytes = width * rowsHere * sppInStrip * bytesPerSample;
      const byteLen = stripByteCounts[s] ?? expectedStripBytes;
      if (stripOffsets[s] >= rawBytes.byteLength) {
        throw new Error('Corrupt TIFF file: strip offset exceeds file size.');
      }
      const sliceEnd = Math.min(rawBytes.byteLength, stripOffsets[s] + byteLen);
      const slice = rawBytes.subarray(stripOffsets[s], sliceEnd);
      const block = await decompressBlock(slice, expectedStripBytes);
      if (predictor === 2) {
        undoHorizontalPredictor(block, width, rowsHere, sppInStrip, bitsPerSample, littleEndian);
      }
      const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);

      for (let ly = 0; ly < rowsHere; ly++) {
        const y = startRow + ly;
        for (let x = 0; x < width; x++) {
          const dstIdx = (y * width + x) * 4;
          if (planarConfig === 2) {
            const v = readNormalizedSample(dv, (ly * width + x) * bytesPerSample);
            if (planeIndex < 4) rgba[dstIdx + planeIndex] = v;
            if (planeIndex === 0 && samplesPerPixel === 1) {
              rgba[dstIdx + 1] = v;
              rgba[dstIdx + 2] = v;
              rgba[dstIdx + 3] = 1;
            } else if (samplesPerPixel === 3) {
              rgba[dstIdx + 3] = 1;
            }
          } else {
            const pBase = (ly * width + x) * samplesPerPixel * bytesPerSample;
            if (samplesPerPixel === 1) {
              let v = readNormalizedSample(dv, pBase);
              if (photometric === 0) v = 1 - v;
              rgba[dstIdx] = v;
              rgba[dstIdx + 1] = v;
              rgba[dstIdx + 2] = v;
              rgba[dstIdx + 3] = 1;
            } else {
              rgba[dstIdx] = readNormalizedSample(dv, pBase);
              rgba[dstIdx + 1] = readNormalizedSample(dv, pBase + bytesPerSample);
              rgba[dstIdx + 2] = readNormalizedSample(dv, pBase + 2 * bytesPerSample);
              rgba[dstIdx + 3] = samplesPerPixel >= 4 ? readNormalizedSample(dv, pBase + 3 * bytesPerSample) : 1;
            }
          }
        }
      }
    }
  }

  const stats = computeStatsAndHistogram(rgba, width, height);
  const isLinear = bitsPerSample >= 16 && stats.median < 0.14;

  return {
    width,
    height,
    channels: samplesPerPixel,
    bitDepth: bitsPerSample,
    format: 'TIFF',
    fileName,
    fileSize: buffer.byteLength,
    data: rgba,
    isLinear,
    stats,
  };
}

/** Encode RGBA Float32Array into an uncompressed Little-Endian 8-bit or 16-bit RGB TIFF */
export function encodeTiff(width: number, height: number, rgbaData: Float32Array, bitDepth: 8 | 16 = 16): Uint8Array {
  const samplesPerPixel = 3;
  const bytesPerSample = bitDepth / 8;
  const pixelByteSize = width * height * samplesPerPixel * bytesPerSample;

  const headerSize = 8;
  const pixelOffset = headerSize;
  const bpsOffset = pixelOffset + pixelByteSize;
  const bpsBytes = 6; // 3 x SHORT (2 bytes)
  const ifdOffset = bpsOffset + bpsBytes;

  const numTags = 10;
  const ifdSize = 2 + numTags * 12 + 4;
  const totalSize = ifdOffset + ifdSize;

  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);

  // Header: II (0x4949), 42, IFD offset
  dv.setUint16(0, 0x4949, false);
  dv.setUint16(2, 42, true);
  dv.setUint32(4, ifdOffset, true);

  // Pixel data
  let pPos = pixelOffset;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, Math.max(0, rgbaData[o + c]));
      if (bitDepth === 16) {
        dv.setUint16(pPos, Math.round(v * 65535), true);
        pPos += 2;
      } else {
        out[pPos++] = Math.round(v * 255);
      }
    }
  }

  // BitsPerSample array [bitDepth, bitDepth, bitDepth]
  dv.setUint16(bpsOffset, bitDepth, true);
  dv.setUint16(bpsOffset + 2, bitDepth, true);
  dv.setUint16(bpsOffset + 4, bitDepth, true);

  // Write sorted IFD entries
  dv.setUint16(ifdOffset, numTags, true);
  let cursor = ifdOffset + 2;

  const writeTag = (tag: number, type: number, count: number, valueOrOffset: number) => {
    dv.setUint16(cursor, tag, true);
    dv.setUint16(cursor + 2, type, true);
    dv.setUint32(cursor + 4, count, true);
    if (type === 3 && count === 1) {
      dv.setUint16(cursor + 8, valueOrOffset, true);
      dv.setUint16(cursor + 10, 0, true);
    } else {
      dv.setUint32(cursor + 8, valueOrOffset, true);
    }
    cursor += 12;
  };

  writeTag(TAG_IMAGE_WIDTH, 4, 1, width);
  writeTag(TAG_IMAGE_LENGTH, 4, 1, height);
  writeTag(TAG_BITS_PER_SAMPLE, 3, 3, bpsOffset);
  writeTag(TAG_COMPRESSION, 3, 1, 1);
  writeTag(TAG_PHOTOMETRIC, 3, 1, 2); // RGB
  writeTag(TAG_STRIP_OFFSETS, 4, 1, pixelOffset);
  writeTag(TAG_SAMPLES_PER_PIXEL, 3, 1, 3);
  writeTag(TAG_ROWS_PER_STRIP, 4, 1, height);
  writeTag(TAG_STRIP_BYTE_COUNTS, 4, 1, pixelByteSize);
  writeTag(TAG_PLANAR_CONFIG, 3, 1, 1);

  // Next IFD = 0
  dv.setUint32(cursor, 0, true);

  return out;
}
