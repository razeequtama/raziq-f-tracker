import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSubmissionId,
  parseWholeIdrAmount,
  submitExpenseToSheets,
  validateExpenseDraft
} from '../src/sheets.js';

test('createSubmissionId generates unique UUID-shaped strings', () => {
  const a = createSubmissionId();
  const b = createSubmissionId();
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f-]{36}$/i);
});

test('parseWholeIdrAmount accepts positive integers and Indonesian thousands formatting, rejects invalid', () => {
  assert.equal(parseWholeIdrAmount('42500'), 42500);
  assert.equal(parseWholeIdrAmount('42.500'), 42500);
  assert.equal(parseWholeIdrAmount('Rp 150.000'), 150000);
  assert.equal(parseWholeIdrAmount('0'), null);
  assert.equal(parseWholeIdrAmount('-500'), null);
  assert.equal(parseWholeIdrAmount('12.5'), null);
  assert.equal(parseWholeIdrAmount('abc'), null);
});

test('validateExpenseDraft checks date, merchant, and amount cleanly', () => {
  assert.deepEqual(
    validateExpenseDraft({ date: '2026-02-30', merchant: 'Toko', amount: '10000' }),
    { ok: false, field: 'date', error: 'Please enter a valid receipt date (YYYY-MM-DD).' }
  );
  assert.deepEqual(
    validateExpenseDraft({ date: '2026-12-07', merchant: '   ', amount: '10000' }),
    { ok: false, field: 'merchant', error: 'Please enter the merchant or source name.' }
  );
  assert.deepEqual(
    validateExpenseDraft({ date: '2026-12-07', merchant: 'Indomaret', amount: '0' }),
    { ok: false, field: 'amount', error: 'Please enter a positive whole-number IDR amount.' }
  );

  const valid = validateExpenseDraft({
    date: '2026-12-07',
    merchant: '  Indomaret\nSudirman ',
    amount: '42500',
    receiptId: ' INV-1 ',
    notes: ' Kopi '
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.data, {
    date: '2026-12-07',
    time: '',
    merchant: 'Indomaret Sudirman',
    amount: 42500,
    receiptId: 'INV-1',
    notes: 'Kopi',
    items: []
  });

  const withItems = validateExpenseDraft({
    date: '2026-12-07',
    time: '18:45',
    merchant: 'Indomaret',
    amount: '42500',
    items: [
      { name: 'Kopi', amount: '18.000' },
      { name: 'Roti', amount: '24500' }
    ]
  });
  assert.equal(withItems.ok, true);
  assert.deepEqual(withItems.data.items, [
    { name: 'Kopi', amount: 18000 },
    { name: 'Roti', amount: 24500 }
  ]);
  assert.equal(withItems.data.time, '18:45');
  assert.equal(
    validateExpenseDraft({
      date: '2026-12-07',
      time: '25:30',
      merchant: 'Indomaret',
      amount: '42500'
    }).field,
    'time'
  );
  assert.equal(
    validateExpenseDraft({
      date: '2026-12-07',
      merchant: 'Indomaret',
      amount: '42500',
      items: [{ name: 'Kopi', amount: '' }]
    }).field,
    'items'
  );
});

test('submitExpenseToSheets sends text/plain POST without no-cors and returns row confirmation', async () => {
  let capturedUrl = null;
  let capturedOptions = null;

  const res = await submitExpenseToSheets({
    config: { url: 'https://script.google.com/macros/s/test/exec', token: 'tok-123' },
    submissionId: 'sub-uuid-1',
    payload: {
      date: '2026-12-07',
      time: '08:30',
      merchant: 'Alfamart',
      amount: 15000,
      receiptId: '',
      notes: '',
      items: [{ name: 'Kopi', amount: 15000 }]
    },
    fetchImpl: async (url, options) => {
      capturedUrl = url;
      capturedOptions = options;
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, row: 48, duplicate: false };
        }
      };
    }
  });

  assert.equal(capturedUrl, 'https://script.google.com/macros/s/test/exec');
  assert.equal(capturedOptions.method, 'POST');
  assert.equal(capturedOptions.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.equal(capturedOptions.mode, undefined);
  assert.deepEqual(JSON.parse(capturedOptions.body), {
    token: 'tok-123',
    submissionId: 'sub-uuid-1',
    date: '2026-12-07',
    time: '08:30',
    merchant: 'Alfamart',
    amount: 15000,
    receiptId: '',
    notes: '',
    items: [{ name: 'Kopi', amount: 15000 }]
  });
  assert.deepEqual(res, { ok: true, row: 48, duplicate: false });
});

test('submitExpenseToSheets surfaces Invalid token and handles timeout/network errors cleanly', async () => {
  await assert.rejects(
    () =>
      submitExpenseToSheets({
        config: { url: 'https://script.google.com/macros/s/test/exec', token: 'bad' },
        submissionId: 'sub-1',
        payload: { date: '2026-12-07', merchant: 'Alfamart', amount: 15000, receiptId: '', notes: '' },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async json() {
            return { ok: false, error: 'Invalid token' };
          }
        })
      }),
    /Invalid token/
  );

  await assert.rejects(
    () =>
      submitExpenseToSheets({
        config: { url: 'https://script.google.com/macros/s/test/exec', token: 'ok' },
        submissionId: 'sub-1',
        payload: { date: '2026-12-07', merchant: 'Alfamart', amount: 15000, receiptId: '', notes: '' },
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        }
      }),
    /Network or CORS error/
  );

  await assert.rejects(
    () =>
      submitExpenseToSheets({
        config: { url: 'https://script.google.com/macros/s/test/exec', token: 'ok' },
        submissionId: 'sub-1',
        payload: { date: '2026-12-07', merchant: 'Alfamart', amount: 15000, receiptId: '', notes: '' },
        timeoutMs: 10,
        fetchImpl: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          })
      }),
    /timed out/
  );
});
