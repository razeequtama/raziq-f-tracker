export const DEFAULT_MAX_DIMENSION = 1500;

const SUPPORTED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;

/**
 * Checks whether a File/Blob looks like an image before attempting decode.
 * Allows empty MIME types when the filename has a known image extension.
 *
 * @param {{ type?: string, name?: string } | null | undefined} file
 * @returns {boolean}
 */
export function isLikelyImageFile(file) {
  if (!file || typeof file !== 'object') {
    return false;
  }
  const type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (type) {
    return type.startsWith('image/');
  }
  const name = typeof file.name === 'string' ? file.name.trim() : '';
  return SUPPORTED_IMAGE_EXTENSIONS.test(name);
}

/**
 * Computes aspect-preserving target dimensions capped at maxDimension on the longest edge.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} [maxDimension]
 * @returns {{ width: number, height: number, scale: number }}
 */
export function computeScaledDimensions(width, height, maxDimension = DEFAULT_MAX_DIMENSION) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions.');
  }
  if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
    throw new Error('Invalid maxDimension.');
  }

  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return {
      width: Math.round(width),
      height: Math.round(height),
      scale: 1
    };
  }

  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale
  };
}

/**
 * Converts RGBA ImageData in-place to grayscale and applies percentile contrast stretching
 * so faint thermal receipt print stands out cleanly from paper background.
 *
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} imageData
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 */
export function applyGrayscaleContrast(imageData) {
  const data = imageData?.data;
  if (!data || data.length === 0) {
    return imageData;
  }

  const pixelCount = Math.floor(data.length / 4);
  const luminances = new Uint8Array(pixelCount);
  const histogram = new Uint32Array(256);

  for (let i = 0, p = 0; p < pixelCount; i += 4, p++) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    luminances[p] = lum;
    histogram[lum]++;
  }

  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.ceil(pixelCount * 0.98) - 1;

  let low = 0;
  let cumulative = 0;
  for (let val = 0; val < 256; val++) {
    cumulative += histogram[val];
    if (cumulative > lowTarget) {
      low = val;
      break;
    }
  }

  let high = 255;
  cumulative = 0;
  for (let val = 0; val < 256; val++) {
    cumulative += histogram[val];
    if (cumulative > highTarget) {
      high = val;
      break;
    }
  }

  const span = high - low;
  const shouldStretch = span >= 16;

  for (let i = 0, p = 0; p < pixelCount; i += 4, p++) {
    let val = luminances[p];
    if (shouldStretch) {
      val = Math.round(((val - low) / span) * 255);
      if (val < 0) val = 0;
      else if (val > 255) val = 255;
    }
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
    data[i + 3] = 255;
  }

  return imageData;
}

/**
 * Decodes an image file respecting EXIF orientation when supported, falling back to <img>.
 *
 * @param {File|Blob} file
 * @returns {Promise<{ drawable: ImageBitmap | HTMLImageElement, width: number, height: number, cleanup: () => void }>}
 */
async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        drawable: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === 'function') {
            bitmap.close();
          }
        }
      };
    } catch {
      // Fallback below for browsers lacking imageOrientation option or specific codecs
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode this file as an image.'));
      el.src = objectUrl;
    });
    return {
      drawable: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Decodes and downscales an image file once into an upright base canvas.
 *
 * @param {File|Blob} file
 * @param {number} [maxDimension]
 * @returns {Promise<{ baseCanvas: HTMLCanvasElement, originalWidth: number, originalHeight: number, width: number, height: number }>}
 */
export async function loadResizedReceiptCanvas(file, maxDimension = DEFAULT_MAX_DIMENSION) {
  if (!isLikelyImageFile(file)) {
    throw new Error('Selected file is not a supported image. Please choose a JPG, PNG, or WebP photo.');
  }

  const decoded = await decodeImageSource(file);
  try {
    const { width, height } = computeScaledDimensions(decoded.width, decoded.height, maxDimension);
    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = width;
    baseCanvas.height = height;

    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Browser canvas 2D context is unavailable.');
    }

    ctx.drawImage(decoded.drawable, 0, 0, width, height);
    return {
      baseCanvas,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      width,
      height
    };
  } finally {
    decoded.cleanup();
  }
}

function canvasToBlob(canvas, mimeType = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to export preprocessed receipt image.'));
        return;
      }
      resolve(blob);
    }, mimeType, 0.92);
  });
}

/**
 * Renders either a high-contrast B&W copy or the natural resized canvas from an already-loaded base canvas.
 *
 * @param {{ baseCanvas: HTMLCanvasElement, originalWidth: number, originalHeight: number, width: number, height: number }} source
 * @param {{ highContrast?: boolean }} [options]
 * @returns {Promise<{ canvas: HTMLCanvasElement, blob: Blob, width: number, height: number, originalWidth: number, originalHeight: number, highContrast: boolean }>}
 */
export async function renderPreprocessedVariant(source, { highContrast = true } = {}) {
  const { baseCanvas, originalWidth, originalHeight, width, height } = source;
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = width;
  outputCanvas.height = height;

  const outCtx = outputCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    throw new Error('Browser canvas 2D context is unavailable.');
  }

  outCtx.drawImage(baseCanvas, 0, 0);

  if (highContrast) {
    const imageData = outCtx.getImageData(0, 0, width, height);
    applyGrayscaleContrast(imageData);
    outCtx.putImageData(imageData, 0, 0);
  }

  const blob = await canvasToBlob(outputCanvas, highContrast ? 'image/png' : 'image/jpeg');
  return {
    canvas: outputCanvas,
    blob,
    width,
    height,
    originalWidth,
    originalHeight,
    highContrast
  };
}
