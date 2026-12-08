import test from 'node:test';
import assert from 'node:assert/strict';
import { createOcrClient, formatOcrStatus } from '../src/ocr.js';

test('formatOcrStatus maps Tesseract status messages to readable labels', () => {
  assert.equal(formatOcrStatus('loading tesseract core'), 'Loading OCR engine...');
  assert.equal(formatOcrStatus('loading language traineddata'), 'Loading OCR language data...');
  assert.equal(formatOcrStatus('recognizing text'), 'Reading receipt text...');
});

test('createOcrClient streams progress, returns OCR text, and reuses worker across scans', async () => {
  let createWorkerCalls = 0;
  let terminateCalls = 0;
  let capturedLogger = null;

  const ocr = createOcrClient({
    loadTesseract: async () => ({
      async createWorker(lang, oem, opts) {
        createWorkerCalls++;
        assert.equal(lang, 'eng');
        capturedLogger = opts.logger;
        return {
          async recognize(input) {
            capturedLogger({ status: 'recognizing text', progress: 0.5 });
            return {
              data: {
                text: `RECEIPT FOR ${input}`,
                confidence: 88
              }
            };
          },
          async terminate() {
            terminateCalls++;
          }
        };
      }
    })
  });

  const progressEvents = [];
  const first = await ocr.recognize('img-1', (p) => progressEvents.push(p));
  assert.equal(first.cancelled, false);
  assert.equal(first.text, 'RECEIPT FOR img-1');
  assert.equal(first.confidence, 88);
  assert.equal(progressEvents[0].progress, 0);
  assert.ok(progressEvents.some((e) => e.progress === 50 && e.status === 'Reading receipt text...'));
  assert.equal(progressEvents[progressEvents.length - 1].progress, 100);

  const second = await ocr.recognize('img-2');
  assert.equal(second.text, 'RECEIPT FOR img-2');
  assert.equal(createWorkerCalls, 1);
  assert.equal(terminateCalls, 0);

  await ocr.dispose();
  assert.equal(terminateCalls, 1);
});

test('createOcrClient cancels active run by terminating worker cleanly', async () => {
  let terminateCalls = 0;
  let resolveRecognize;
  let markStarted;
  const recognizeStarted = new Promise((resolve) => {
    markStarted = resolve;
  });

  const ocr = createOcrClient({
    loadTesseract: async () => ({
      async createWorker() {
        return {
          recognize() {
            return new Promise((resolve) => {
              resolveRecognize = resolve;
              markStarted();
            });
          },
          async terminate() {
            terminateCalls++;
          }
        };
      }
    })
  });

  const runPromise = ocr.recognize('slow-img');
  await recognizeStarted;
  assert.equal(ocr.isRunning(), true);

  await ocr.cancel();
  assert.equal(terminateCalls, 1);
  assert.equal(ocr.isRunning(), false);

  resolveRecognize({ data: { text: 'STALE', confidence: 50 } });
  const result = await runPromise;
  assert.equal(result.cancelled, true);
  assert.equal(result.text, '');
});

test('createOcrClient surfaces CDN/network failures without keeping broken worker state', async () => {
  let attempt = 0;
  const ocr = createOcrClient({
    loadTesseract: async () => {
      attempt++;
      if (attempt === 1) {
        throw new Error('Network offline');
      }
      return {
        async createWorker() {
          return {
            async recognize() {
              return { data: { text: 'RECOVERED', confidence: 90 } };
            },
            async terminate() {}
          };
        }
      };
    }
  });

  await assert.rejects(() => ocr.recognize('img-1'), /Network offline/);
  assert.equal(ocr.isRunning(), false);

  const recovered = await ocr.recognize('img-2');
  assert.equal(recovered.text, 'RECOVERED');
});
