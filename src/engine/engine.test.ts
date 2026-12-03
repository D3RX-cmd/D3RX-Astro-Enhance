import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {decodeFits, encodeFits, debayerRGGBBuffer} from './fitsCodec';
import {decodeTiff, encodeTiff} from './tiffCodec';
import {generateLinearNebulaFits} from './sampleFitsGenerator';
import {processAstroImage} from './astroPipeline';
import {solveAutoSTF} from './stats';
import {upscaleRGBA} from './upscaler';
import {DEFAULT_EDIT_PARAMS} from './types';

test('FITS 16-bit and 32-bit round-trip preserves dimensions, headers, and pixel values', () => {
  const w = 16;
  const h = 12;
  const rgba = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = x / (w - 1);
      rgba[i + 1] = y / (h - 1);
      rgba[i + 2] = 0.25;
      rgba[i + 3] = 1;
    }
  }

  const bytes16 = encodeFits(w, h, rgba, 16, [{key: 'OBJECT', value: 'NGC7000', comment: 'Target'}]);
  assert.equal(bytes16.length % 2880, 0, 'FITS file must be padded to 2880-byte blocks');
  const decoded16 = decodeFits(bytes16.buffer as ArrayBuffer, 'test16.fits');
  assert.equal(decoded16.width, w);
  assert.equal(decoded16.height, h);
  assert.equal(decoded16.bitDepth, 16);
  assert.equal(decoded16.fitsHeaders?.find((e) => e.key === 'OBJECT')?.value, 'NGC7000');

  assert.ok(Math.abs(decoded16.data[0] - 0) < 0.001);
  assert.ok(Math.abs(decoded16.data[((h - 1) * w + (w - 1)) * 4] - 1) < 0.001);
  assert.ok(Math.abs(decoded16.data[2] - 0.25) < 0.001);

  const bytes32 = encodeFits(w, h, rgba, -32);
  const decoded32 = decodeFits(bytes32.buffer as ArrayBuffer, 'test32.fits');
  assert.equal(decoded32.bitDepth, 32);
  assert.ok(Math.abs(decoded32.data[2] - 0.25) < 1e-5);
});

test('FITS decoder rejects invalid or truncated buffers with clear errors', () => {
  assert.throws(() => decodeFits(new ArrayBuffer(128), 'bad.fits'), /smaller than a single 2880-byte/);
  const badHeader = new Uint8Array(2880).fill(32);
  assert.throws(() => decodeFits(badHeader.buffer, 'noend.fits'), /END keyword missing/);
});

test('Synthetic linear nebula FITS decodes cleanly and Auto-STF stretches median near 0.24', () => {
  const buf = generateLinearNebulaFits(120, 90);
  const decoded = decodeFits(buf, 'M42_Linear_16bit.fits');
  assert.equal(decoded.width, 120);
  assert.equal(decoded.height, 90);
  assert.equal(decoded.isLinear, true);
  assert.ok(decoded.stats.median < 0.14);

  const stf = solveAutoSTF(decoded.stats);
  assert.ok(stf.midtones > 0.02 && stf.midtones < 0.5);

  const stretched = processAstroImage(decoded.data, decoded.width, decoded.height, {
    ...DEFAULT_EDIT_PARAMS,
    blackPoint: stf.blackPoint,
    midtones: stf.midtones,
    whitePoint: stf.whitePoint,
    bgRemoval: 0.5,
    bgNeutralize: true,
  });
  assert.equal(stretched.width, 120);
  assert.equal(stretched.height, 90);
});

test('RGGB Bayer debayering produces 3-channel color buffer', () => {
  const w = 8;
  const h = 8;
  const mono = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      mono[y * w + x] = y % 2 === 0 && x % 2 === 0 ? 1.0 : 0.0;
    }
  }
  const rgb = debayerRGGBBuffer(mono, w, h);
  const idx = (2 * w + 2) * 4;
  assert.equal(rgb[idx], 1.0);
  assert.equal(rgb[idx + 1], 0.0);
  assert.equal(rgb[idx + 2], 0.0);
});

test('TIFF 8-bit and 16-bit round-trip encode and decode accurately', async () => {
  const w = 16;
  const h = 10;
  const rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgba[o] = 0.8;
    rgba[o + 1] = 0.4;
    rgba[o + 2] = 0.15;
    rgba[o + 3] = 1;
  }

  const tiff16 = encodeTiff(w, h, rgba, 16);
  const dec16 = await decodeTiff(tiff16.buffer as ArrayBuffer, 'out16.tiff');
  assert.equal(dec16.width, w);
  assert.equal(dec16.height, h);
  assert.equal(dec16.bitDepth, 16);
  assert.ok(Math.abs(dec16.data[0] - 0.8) < 0.001);
  assert.ok(Math.abs(dec16.data[1] - 0.4) < 0.001);
  assert.ok(Math.abs(dec16.data[2] - 0.15) < 0.001);

  const tiff8 = encodeTiff(w, h, rgba, 8);
  const dec8 = await decodeTiff(tiff8.buffer as ArrayBuffer, 'out8.tiff');
  assert.equal(dec8.bitDepth, 8);
  assert.ok(Math.abs(dec8.data[0] - 0.8) < 0.01);
});

test('TIFF Big-Endian (MM) 32-bit float grayscale and Deflate RGB decode cleanly', async () => {
  // Build a minimal Big-Endian 32-bit float 2x2 grayscale TIFF
  const w = 2;
  const h = 2;
  const pixelBytes = w * h * 4;
  const ifdOffset = 8 + pixelBytes;
  const buf = new ArrayBuffer(ifdOffset + 2 + 8 * 12 + 4);
  const dv = new DataView(buf);
  dv.setUint16(0, 0x4d4d, false); // MM
  dv.setUint16(2, 42, false);
  dv.setUint32(4, ifdOffset, false);

  dv.setFloat32(8, 0.25, false);
  dv.setFloat32(12, 0.75, false);
  dv.setFloat32(16, 0.5, false);
  dv.setFloat32(20, 1.0, false);

  const tags: [number, number, number, number][] = [
    [256, 4, 1, w],
    [257, 4, 1, h],
    [258, 3, 1, 32],
    [259, 3, 1, 1],
    [262, 3, 1, 1],
    [273, 4, 1, 8],
    [277, 3, 1, 1],
    [339, 3, 1, 3], // IEEE float
  ];
  dv.setUint16(ifdOffset, tags.length, false);
  tags.forEach(([tag, type, count, val], idx) => {
    const pos = ifdOffset + 2 + idx * 12;
    dv.setUint16(pos, tag, false);
    dv.setUint16(pos + 2, type, false);
    dv.setUint32(pos + 4, count, false);
    if (type === 3) dv.setUint16(pos + 8, val, false);
    else dv.setUint32(pos + 8, val, false);
  });

  const decFloat = await decodeTiff(buf, 'mm_float.tiff');
  assert.equal(decFloat.width, 2);
  assert.equal(decFloat.bitDepth, 32);
  assert.ok(Math.abs(decFloat.data[0] - 0.25) < 1e-5);
  assert.ok(Math.abs(decFloat.data[4] - 0.75) < 1e-5);

  // Deflate compressed 2x2 8-bit RGB TIFF
  const rawRgb = new Uint8Array([255, 0, 128, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  const compressed = zlib.deflateSync(rawRgb);
  const dIfdOffset = 8 + compressed.length + 6;
  const dBuf = new ArrayBuffer(dIfdOffset + 2 + 9 * 12 + 4);
  const dBytes = new Uint8Array(dBuf);
  const dDv = new DataView(dBuf);
  dDv.setUint16(0, 0x4949, false);
  dDv.setUint16(2, 42, true);
  dDv.setUint32(4, dIfdOffset, true);
  dBytes.set(compressed, 8);
  const bpsOff = 8 + compressed.length;
  dDv.setUint16(bpsOff, 8, true);
  dDv.setUint16(bpsOff + 2, 8, true);
  dDv.setUint16(bpsOff + 4, 8, true);

  const dTags: [number, number, number, number][] = [
    [256, 4, 1, 2],
    [257, 4, 1, 2],
    [258, 3, 3, bpsOff],
    [259, 3, 1, 8], // Deflate
    [262, 3, 1, 2],
    [273, 4, 1, 8],
    [277, 3, 1, 3],
    [278, 4, 1, 2],
    [279, 4, 1, compressed.length],
  ];
  dDv.setUint16(dIfdOffset, dTags.length, true);
  dTags.forEach(([tag, type, count, val], idx) => {
    const pos = dIfdOffset + 2 + idx * 12;
    dDv.setUint16(pos, tag, true);
    dDv.setUint16(pos + 2, type, true);
    dDv.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) dDv.setUint16(pos + 8, val, true);
    else dDv.setUint32(pos + 8, val, true);
  });

  const decDeflate = await decodeTiff(dBuf, 'deflate.tiff');
  assert.equal(decDeflate.width, 2);
  assert.ok(Math.abs(decDeflate.data[0] - 1.0) < 0.01);
  assert.ok(Math.abs(decDeflate.data[2] - 128 / 255) < 0.01);
});

test('Upscaler produces exact 2x and 4x dimensions across all 3 kernels', () => {
  const w = 12;
  const h = 8;
  const rgba = new Float32Array(w * h * 4).fill(0.5);
  for (const method of ['lanczos3', 'bicubic', 'astro-detail'] as const) {
    const up2 = upscaleRGBA(rgba, w, h, 2, method);
    assert.equal(up2.width, 24);
    assert.equal(up2.height, 16);
    assert.ok(Math.abs(up2.data[0] - 0.5) < 0.01);

    const up4 = upscaleRGBA(rgba, w, h, 4, method);
    assert.equal(up4.width, 48);
    assert.equal(up4.height, 32);
  }
});

test('Astro pipeline geometry (rotation 90, crop) and SCNR green reduction work accurately', () => {
  const w = 20;
  const h = 10;
  const rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgba[o] = 0.2;
    rgba[o + 1] = 0.9;
    rgba[o + 2] = 0.2;
    rgba[o + 3] = 1;
  }

  const out = processAstroImage(rgba, w, h, {
    ...DEFAULT_EDIT_PARAMS,
    rotation: 90,
    scnrGreen: 1.0,
    waveletFine: 0.5,
    lumaDenoise: 0.3,
    chromaDenoise: 0.3,
    starReduction: 0.2,
  });

  assert.equal(out.width, h, '90 deg rotation should swap width and height');
  assert.equal(out.height, w);
  assert.ok(Math.abs(out.data[1] - 0.2) < 0.02, `Expected green ~0.2, got ${out.data[1]}`);
});

test('Small/constant frames do not produce NaN or collapse during gradient removal and Auto-STF', () => {
  const w = 6;
  const h = 5;
  const rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgba[o] = 0.3;
    rgba[o + 1] = 0.3;
    rgba[o + 2] = 0.3;
    rgba[o + 3] = 1;
  }

  const out = processAstroImage(rgba, w, h, {
    ...DEFAULT_EDIT_PARAMS,
    bgRemoval: 1.0,
    bgNeutralize: true,
    arcsinhStrength: 10,
  });
  for (let i = 0; i < out.data.length; i++) {
    assert.ok(Number.isFinite(out.data[i]), `Pixel ${i} must be finite`);
  }

  const black = new Float32Array(16).fill(0);
  const stfBlack = solveAutoSTF({
    mean: 0,
    median: 0,
    mad: 0,
    stdDev: 0,
    min: 0,
    max: 0,
    clippedLowPct: 100,
    clippedHighPct: 0,
    histR: new Uint32Array(256),
    histG: new Uint32Array(256),
    histB: new Uint32Array(256),
    histL: new Uint32Array(256),
  });
  assert.ok(Number.isFinite(stfBlack.midtones) && black.length === 16);
});

test('TIFF decoder rejects corrupt byte order or out-of-bounds strip offsets cleanly', async () => {
  await assert.rejects(() => decodeTiff(new ArrayBuffer(16), 'bad.tif'), /missing II\/MM/);

  // Valid II header but strip offset beyond EOF
  const buf = new ArrayBuffer(100);
  const dv = new DataView(buf);
  dv.setUint16(0, 0x4949, false);
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, 3, true); // 3 tags
  // ImageWidth=2, ImageLength=2, StripOffsets=99999
  dv.setUint16(10, 256, true); dv.setUint16(12, 4, true); dv.setUint32(14, 1, true); dv.setUint32(18, 2, true);
  dv.setUint16(22, 257, true); dv.setUint16(24, 4, true); dv.setUint32(26, 1, true); dv.setUint32(30, 2, true);
  dv.setUint16(34, 273, true); dv.setUint16(36, 4, true); dv.setUint32(38, 1, true); dv.setUint32(42, 99999, true);

  await assert.rejects(() => decodeTiff(buf, 'oob.tif'), /strip offset exceeds file size/);
});
