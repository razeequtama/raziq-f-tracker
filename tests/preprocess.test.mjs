import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_DIMENSION,
  applyGrayscaleContrast,
  computeScaledDimensions,
  isLikelyImageFile
} from '../src/preprocess.js';

test('isLikelyImageFile validates image MIME types and fallback extensions', () => {
  assert.equal(isLikelyImageFile({ type: 'image/jpeg', name: 'receipt.jpg' }), true);
  assert.equal(isLikelyImageFile({ type: 'image/png', name: 'scan.png' }), true);
  assert.equal(isLikelyImageFile({ type: '', name: 'IMG_2026.HEIC' }), true);

  assert.equal(isLikelyImageFile({ type: 'application/pdf', name: 'invoice.pdf' }), false);
  assert.equal(isLikelyImageFile({ type: 'text/plain', name: 'notes.txt' }), false);
  assert.equal(isLikelyImageFile({ type: '', name: 'readme.txt' }), false);
  assert.equal(isLikelyImageFile(null), false);
});

test('computeScaledDimensions downscales large portrait and landscape images preserving aspect ratio', () => {
  assert.equal(DEFAULT_MAX_DIMENSION, 1500);

  assert.deepEqual(computeScaledDimensions(4000, 3000), {
    width: 1500,
    height: 1125,
    scale: 1500 / 4000
  });

  assert.deepEqual(computeScaledDimensions(3000, 4000), {
    width: 1125,
    height: 1500,
    scale: 1500 / 4000
  });

  assert.deepEqual(computeScaledDimensions(800, 600), {
    width: 800,
    height: 600,
    scale: 1
  });

  assert.throws(() => computeScaledDimensions(0, 500));
  assert.throws(() => computeScaledDimensions(-100, 500));
});

test('applyGrayscaleContrast converts RGB to grayscale and stretches low-contrast thermal range', () => {
  // 100 pixels: 50 faint dark ink (80, 90, 100) + 50 paper background (180, 190, 200)
  const pixelCount = 100;
  const data = new Uint8ClampedArray(pixelCount * 4);
  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    if (p < 50) {
      data[i] = 80;
      data[i + 1] = 90;
      data[i + 2] = 100;
      data[i + 3] = 200;
    } else {
      data[i] = 180;
      data[i + 1] = 190;
      data[i + 2] = 200;
      data[i + 3] = 255;
    }
  }

  applyGrayscaleContrast({ data, width: 10, height: 10 });

  // Ink pixels stretched down to 0 grayscale, alpha normalized to 255
  assert.equal(data[0], 0);
  assert.equal(data[1], 0);
  assert.equal(data[2], 0);
  assert.equal(data[3], 255);

  // Paper pixels stretched up to 255 grayscale
  const paperIdx = 50 * 4;
  assert.equal(data[paperIdx], 255);
  assert.equal(data[paperIdx + 1], 255);
  assert.equal(data[paperIdx + 2], 255);
  assert.equal(data[paperIdx + 3], 255);
});

test('applyGrayscaleContrast avoids amplifying uniform flat images', () => {
  const data = new Uint8ClampedArray([120, 120, 120, 255, 125, 125, 125, 255]);
  applyGrayscaleContrast({ data, width: 2, height: 1 });
  assert.deepEqual(Array.from(data), [120, 120, 120, 255, 125, 125, 125, 255]);
});
