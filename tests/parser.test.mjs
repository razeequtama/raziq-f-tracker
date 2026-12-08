import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReceiptText } from '../src/parser.js';

const FALLBACK_DATE = '2026-12-07';

test('parses standard Indonesian minimarket receipt and avoids TUNAI/KEMBALI trap', () => {
  const raw = `
    INDOMARET SUDIRMAN
    JL. JEND. SUDIRMAN NO. 12
    07/12/2026 18:45
    NO. STRUK: INV-20261207-019
    KOPI KENANGAN       18.000
    ROTI TAWAR          24.500
    TOTAL               42.500
    TUNAI              100.000
    KEMBALI             57.500
    TERIMA KASIH
  `;

  const parsed = parseReceiptText(raw, { fallbackDate: FALLBACK_DATE });
  assert.equal(parsed.merchant, 'INDOMARET SUDIRMAN');
  assert.equal(parsed.date, '2026-12-07');
  assert.equal(parsed.time, '18:45');
  assert.equal(parsed.amount, 42500);
  assert.equal(parsed.receiptId, 'INV-20261207-019');
  assert.equal(parsed.notes, 'KOPI KENANGAN, ROTI TAWAR');
  assert.deepEqual(parsed.items, [
    { name: 'KOPI KENANGAN', amount: 18000 },
    { name: 'ROTI TAWAR', amount: 24500 }
  ]);
});

test('handles Rp25.000,00 decimals, IDR comma format, and TOTAL BELANJA', () => {
  const raw1 = `
    WARUNG KOPI NUSANTARA
    Tgl: 2026-11-30
    TRX-998811
    TOTAL BELANJA  Rp25.000,00
  `;
  const p1 = parseReceiptText(raw1, { fallbackDate: FALLBACK_DATE });
  assert.equal(p1.amount, 25000);
  assert.equal(p1.date, '2026-11-30');
  assert.equal(p1.receiptId, 'TRX-998811');

  const raw2 = `
    COFFEE SHOP
    IDR 150,000
    TOTAL 150,000.00
  `;
  const p2 = parseReceiptText(raw2, { fallbackDate: FALLBACK_DATE });
  assert.equal(p2.amount, 150000);
  assert.equal(p2.time, '');
});

test('prioritizes GRAND TOTAL over SUBTOTAL and PPN', () => {
  const raw = `
    BAKMI GM PLAZA
    05-12-2026
    SUBTOTAL       50.000
    PPN 11%         5.500
    GRAND TOTAL    55.500
    QRIS           55.500
  `;

  const parsed = parseReceiptText(raw, { fallbackDate: FALLBACK_DATE });
  assert.equal(parsed.merchant, 'BAKMI GM PLAZA');
  assert.equal(parsed.date, '2026-12-05');
  assert.equal(parsed.amount, 55500);
});

test('parses Indonesian month names (Des, Agu, Mei, Okt)', () => {
  assert.equal(
    parseReceiptText('TOKO BUKU\n7 Des 2026\nTOTAL 89500', { fallbackDate: FALLBACK_DATE }).date,
    '2026-12-07'
  );
  assert.equal(
    parseReceiptText('TOKO BUKU\n07 Agu 26\nTOTAL Rp 12.000', { fallbackDate: FALLBACK_DATE }).date,
    '2026-08-07'
  );
  assert.equal(
    parseReceiptText('TOKO BUKU\n1 Mei 2026\nTOTAL 5000', { fallbackDate: FALLBACK_DATE }).date,
    '2026-05-01'
  );
});

test('skips stylized logo OCR garbage and metadata lines to pick readable merchant and trx ID', () => {
  const raw = `
    * ~ ^ =
    SELAMAT DATANG
    PT ALFAMART JAYA
    NPWP: 01.234.567.8-901.000
    TELP: 081234567890
    STRUK: ALF-2026-8821
    2x AIR MINERAL 10.000
    TOTAL 10.000
  `;

  const parsed = parseReceiptText(raw, { fallbackDate: FALLBACK_DATE });
  assert.equal(parsed.merchant, 'PT ALFAMART JAYA');
  assert.equal(parsed.receiptId, 'ALF-2026-8821');
  assert.equal(parsed.amount, 10000);
  assert.equal(parsed.notes, 'AIR MINERAL');
});

test('handles noisy or empty OCR input gracefully without crashing', () => {
  assert.deepEqual(parseReceiptText('', { fallbackDate: FALLBACK_DATE }), {
    date: FALLBACK_DATE,
    time: '',
    merchant: '',
    amount: null,
    receiptId: '',
    notes: '',
    items: []
  });

  const noisy = parseReceiptText('--- ===\nNO TELP 0215551234\nTOTAL 3 ITEM', {
    fallbackDate: FALLBACK_DATE
  });
  assert.equal(noisy.date, FALLBACK_DATE);
  assert.equal(noisy.amount, null);
  assert.equal(noisy.receiptId, '');
});

test('does not invent a receipt date when OCR cannot find one and parses valid receipt time', () => {
  const parsed = parseReceiptText('TOKO MAKMUR\n25:61\n09:07:45\nTOTAL 12.000');
  assert.equal(parsed.date, '');
  assert.equal(parsed.time, '09:07');
});

test('handles QRIS NOMINAL, HARGA JUAL, and OCR T0TAL/8p glitches', () => {
  const qris = `
    KOPI KENANGAN
    07 Des 2026
    REF: QR20261207001
    NOMINAL   8p 75.000
  `;
  const pQris = parseReceiptText(qris, { fallbackDate: FALLBACK_DATE });
  assert.equal(pQris.merchant, 'KOPI KENANGAN');
  assert.equal(pQris.amount, 75000);
  assert.equal(pQris.receiptId, 'QR20261207001');

  const ocrGlitch = `
    ALFAMART KEMANG
    ROTICROISSANT 18.500
    SUSU UHT      20.000
    T0TAL         38.500
    TUNAI         50.000
    KEMBALI       11.500
  `;
  const pGlitch = parseReceiptText(ocrGlitch, { fallbackDate: FALLBACK_DATE });
  assert.equal(pGlitch.amount, 38500);
  assert.equal(pGlitch.notes, 'ROTICROISSANT, SUSU UHT');
});
