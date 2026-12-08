export const TESSERACT_CDN_URL =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
export const TESSERACT_WORKER_URL =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js';
export const TESSERACT_CORE_PATH =
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0';
export const TESSERACT_LANG_PATH =
  'https://tessdata.projectnaptha.com/4.0.0_fast';

let scriptLoadPromise = null;

/**
 * Dynamically loads the pinned Tesseract.js v5 browser bundle once on demand.
 *
 * @returns {Promise<any>}
 */
export function loadTesseractFromCdn() {
  if (globalThis.Tesseract && typeof globalThis.Tesseract.createWorker === 'function') {
    return Promise.resolve(globalThis.Tesseract);
  }
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Tesseract CDN loader requires a browser document.'));
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-tesseract-cdn="true"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(globalThis.Tesseract));
      existing.addEventListener('error', () => {
        scriptLoadPromise = null;
        reject(new Error('Failed to load OCR engine from CDN. Check your internet connection or enter fields manually.'));
      });
      return;
    }

    const script = document.createElement('script');
    script.src = TESSERACT_CDN_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.tesseractCdn = 'true';
    script.onload = () => {
      if (globalThis.Tesseract && typeof globalThis.Tesseract.createWorker === 'function') {
        resolve(globalThis.Tesseract);
      } else {
        scriptLoadPromise = null;
        reject(new Error('OCR engine loaded but Tesseract.createWorker is unavailable.'));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      script.remove();
      reject(new Error('Failed to load OCR engine from CDN. Check your internet connection or enter fields manually.'));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

/**
 * Maps internal Tesseract logger status strings to concise user-facing labels.
 *
 * @param {string} status
 * @returns {string}
 */
export function formatOcrStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('loading tesseract core')) return 'Loading OCR engine...';
  if (s.includes('loading language')) return 'Loading OCR language data...';
  if (s.includes('initializing')) return 'Initializing OCR worker...';
  if (s.includes('recognizing text')) return 'Reading receipt text...';
  return 'Processing receipt...';
}

/**
 * Creates a reusable, cancellable OCR controller backed by a single Tesseract.js Web Worker.
 *
 * @param {{ loadTesseract?: () => Promise<any>, loggerOptions?: Object }} [deps]
 */
export function createOcrClient(deps = {}) {
  const getTesseract = deps.loadTesseract || loadTesseractFromCdn;

  let worker = null;
  let currentRunId = 0;
  let isBusy = false;
  let activeProgressCallback = null;

  async function terminateWorker() {
    const existing = worker;
    worker = null;
    if (existing && typeof existing.terminate === 'function') {
      try {
        await existing.terminate();
      } catch {
        // Ignore termination errors on already-disposed workers
      }
    }
  }

  async function ensureWorker() {
    if (worker) {
      return worker;
    }
    const Tesseract = await getTesseract();
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: TESSERACT_WORKER_URL,
      corePath: TESSERACT_CORE_PATH,
      langPath: TESSERACT_LANG_PATH,
      logger: (msg) => {
        if (typeof activeProgressCallback !== 'function' || !msg) {
          return;
        }
        const pct =
          typeof msg.progress === 'number' && Number.isFinite(msg.progress)
            ? Math.max(0, Math.min(100, Math.round(msg.progress * 100)))
            : null;
        activeProgressCallback({
          status: formatOcrStatus(msg.status),
          rawStatus: msg.status || '',
          progress: pct
        });
      }
    });
    return worker;
  }

  /**
   * Cancels any active OCR run and terminates the underlying worker so no stale work continues.
   */
  async function cancel() {
    currentRunId++;
    activeProgressCallback = null;
    if (isBusy) {
      isBusy = false;
      await terminateWorker();
    }
  }

  /**
   * Runs local OCR on a canvas/blob/image input. Cancels any prior in-flight run first.
   *
   * @param {HTMLCanvasElement | Blob | string} imageInput
   * @param {(info: { status: string, rawStatus: string, progress: number | null }) => void} [onProgress]
   * @returns {Promise<{ cancelled: boolean, text: string, confidence: number | null, durationMs: number }>}
   */
  async function recognize(imageInput, onProgress) {
    if (isBusy) {
      await cancel();
    }

    const runId = ++currentRunId;
    isBusy = true;
    activeProgressCallback = onProgress || null;
    const startedAt = Date.now();

    try {
      if (onProgress) {
        onProgress({ status: 'Starting local OCR...', rawStatus: 'starting', progress: 0 });
      }

      const activeWorker = await ensureWorker();
      if (runId !== currentRunId) {
        await terminateWorker();
        return { cancelled: true, text: '', confidence: null, durationMs: Date.now() - startedAt };
      }

      const result = await activeWorker.recognize(imageInput);
      if (runId !== currentRunId) {
        return { cancelled: true, text: '', confidence: null, durationMs: Date.now() - startedAt };
      }

      const text = typeof result?.data?.text === 'string' ? result.data.text : '';
      const confidence =
        typeof result?.data?.confidence === 'number' ? result.data.confidence : null;

      if (onProgress) {
        onProgress({ status: 'OCR complete', rawStatus: 'done', progress: 100 });
      }

      return {
        cancelled: false,
        text,
        confidence,
        durationMs: Date.now() - startedAt
      };
    } catch (err) {
      if (runId !== currentRunId) {
        return { cancelled: true, text: '', confidence: null, durationMs: Date.now() - startedAt };
      }
      await terminateWorker();
      throw err;
    } finally {
      if (runId === currentRunId) {
        isBusy = false;
        activeProgressCallback = null;
      }
    }
  }

  return {
    recognize,
    cancel,
    isRunning: () => isBusy,
    dispose: async () => {
      currentRunId++;
      isBusy = false;
      activeProgressCallback = null;
      await terminateWorker();
    }
  };
}
