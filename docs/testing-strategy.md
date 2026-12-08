# Testing Strategy

Proportional, lightweight verification strategy—no heavy test frameworks or browser automation suites required.

## 1. Automated Unit Tests (`src/parser.js`)
- **Runner:** Built-in Node.js test runner (`node --test tests/parser.test.mjs`)—zero npm dependencies.
- **Required Test Cases:**
  1. **Indonesian standard receipt:** `Rp 42.500`, `TOTAL`, `TUNAI 100.000`, `KEMBALI 57.500`, `07/12/2026` → picks `42500` (not `100000`) and `2026-12-07`.
  2. **Decimals & formatting variants:** `Rp25.000,00`, `IDR 150,000`, `TOTAL BELANJA 89500`.
  3. **Subtotal vs Grand Total:** `SUBTOTAL 50.000`, `PPN 5.500`, `GRAND TOTAL 55.500` → picks `55500`.
  4. **Indonesian month names:** `7 Des 2026`, `07 Agu 26` → `2026-12-07`, `2026-08-07`.
  5. **Receipt time and items:** Extracts a valid `HH:mm` time and separate item names/line prices from a multi-item receipt.
  6. **Merchant & ID extraction:** Skips greeting/address noise; extracts `INV-...`, `TRX...`, `NO. STRUK`.
  7. **Noisy/partial OCR:** Missing date/time remain blank for user verification; missing receipt ID returns `""`; no crashes on empty or garbage text.

## 2. Google Apps Script Endpoint Verification (`gas/Code.gs`)
Test the deployed Web App URL directly (PowerShell `Invoke-RestMethod` or browser DevTools `fetch`) before integrating UI:
1. **Valid append:** `POST` with `Content-Type: text/plain;charset=utf-8` and valid `token` returns `{ ok: true, row: N, duplicate: false }`.
2. **Sheet formatting audit:** Open the Google Sheet and confirm:
   - Row 1 has frozen, bold headers.
   - `Receipt Date` and optional `Receipt Time` are real Sheet values formatted `yyyy-mm-dd` and `HH:mm`; `Submitted At` remains a separate server timestamp.
   - Receipt and item amounts are numeric and formatted as `"Rp"#,##0`; receipt totals work inside `=SUM(E2:E100)`.
   - `Expenses` contains one row per reviewed item, item name and numeric price in columns I–J, with merged receipt metadata and ID in columns A–H.
   - Blank optional fields are truly empty (`""`), never `"null"` or `"undefined"`.
3. **Idempotency check:** Re-send the same `submissionId` → returns `{ ok: true, duplicate: true }` and row count does not increase.
   - Confirm `Submitted At` updates to the current save time on retry, while the receipt row group is not duplicated.
   - Retry with fewer and more items and confirm the same contiguous group is resized without duplicate or stale rows.
   - Confirm existing `Receipt Items` rows migrate into `Expenses`; the old tab is removed only after successful migration.
4. **Auth & validation:** Wrong `token`, `amount: -5`, or empty `merchant` returns `{ ok: false, error: "..." }`.
5. **Formula injection:** `merchant: "=1+1"` is stored as literal text `'=1+1`, not `2`.

## 3. Laptop Browser Preprocessing & OCR Checks
- **Preprocessing:** Verify a large laptop-selected image downscales to `<=1500px` longest edge, remains upright (EXIF orientation respected), and allows toggling High-Contrast B&W on/off.
- **OCR Worker:** Verify progress updates (`0%–100%`), Cancel button stops cleanly, and Raw OCR Text drawer shows output.
- **Item review:** Upload OCR fixture text/image with multiple item lines; ensure the dialog opens, items can be edited/added/removed, the receipt amount follows the item-price sum, and prices validate before save. Then manually edit the total and confirm it remains editable until the next item-list edit.
- **Real Receipt Benchmark (5–10 receipts):** Test on laptop-selected Indonesian receipts to validate local OCR/parser accuracy and timing.

## 4. Local Laptop End-to-End Checklist
- Serve the app with `python -m http.server 8080` and open `http://localhost:8080` on the laptop.
- Test:
  - Config imported via `#url=...&token=...` saves to `localStorage` and clears URL hash.
  - Receipt photos remain local; OCR may need internet to fetch the pinned CDN assets on first run.
  - Saving to Google Sheets requires internet and the user's deployed GAS Web App; public hosting and phone testing are deferred.
  - Simulated network failure preserves the form and **Retry Save** does not duplicate receipt or item rows.
