# Implementation Plan

Tasks are ordered strictly by dependency so each stage can be verified independently before moving on.

---

## TASK-01: Google Sheet & Apps Script Backend Setup
- **Objective & Expected Outcome:** Create `gas/Code.gs`, deploy it as a Google Apps Script Web App connected to your target Google Sheet, and verify clean, properly formatted row appends + CORS `POST` behavior.
- **Prerequisites & Dependencies:** None (first task). Requires a Google account and an existing or newly created Google Sheet.
- **Scope:**
  - Write `gas/Code.gs` implementing `doPost(e)` (and minimal `doGet()` health/usage notice), `API_TOKEN` verification via `PropertiesService`, `LockService` concurrency guard, idempotent grouped receipt/item writes in one `Expenses` tab, receipt date/time and amount formatting, and formula-injection escaping.
  - Upgrade prior seven- and eight-column `Expenses` layouts without losing existing rows. Safely move item lines from the former app-created `Receipt Items` tab before removing it.
  - Document step-by-step manual setup instructions (Script Properties, *Execute as: Me*, *Who has access: Anyone*) inside comments at the top of `gas/Code.gs`.
- **Out of Scope:** Frontend UI, OCR, or committing personal Spreadsheet IDs / Web App URLs / tokens.
- **Relevant Files:** `gas/Code.gs`
- **Acceptance Criteria & Verification Steps:**
  1. Sending a `POST` with valid `token`, receipt date/time, and item array writes one contiguous block in `Expenses`, with one row per item and merged receipt-level cells.
  2. Re-sending the same `submissionId` does not duplicate the receipt and reconciles its group when item count changes.
  3. Sending an invalid `token`, missing `merchant`, invalid `date`, or `amount <= 0` returns `{ ok: false, error: "..." }` without touching the Sheet.
  4. Text starting with `=1+1` is stored safely as literal text `'=1+1`, not evaluated as a formula.
  5. Verified via browser `fetch()` test or PowerShell `Invoke-RestMethod` against the deployed Web App URL (without `mode: 'no-cors'`).
- **Key Edge Cases & Risks:** GAS `302` redirect on `POST`; `application/json` triggering failed `OPTIONS` preflight; spreadsheet locale differences in `"Rp"#,##0` display; `LockService` timeout under burst retries.
- **Docs & Completion Evidence:** Update `docs/progress.md` with observed test payload outputs (masking secret URL/token).

---

## TASK-02: Minimal Repo Scaffold, Mobile-First UI & Local Config
- **Objective & Expected Outcome:** Establish the static frontend skeleton (`index.html`, `styles.css`, `.gitignore`, `src/app.js`) with a clean mobile-first single-screen layout and `localStorage` configuration management.
- **Prerequisites & Dependencies:** None (can be built alongside `TASK-01`, tested against `TASK-01` URL later).
- **Scope:**
  - Create `.gitignore` (OS/editor/local config files).
  - Build `index.html` and `styles.css`: header with Settings toggle, setup drawer, image upload and OCR status, receipt form including date/time, editable line-item dialog, collapsible raw OCR drawer, and status banner.
  - Implement `localStorage` read/write and one-time `#url=...&token=...` URL fragment import + `history.replaceState` hash cleanup in `src/app.js`.
- **Out of Scope:** Actual canvas image processing, Tesseract.js integration, regex parsing, or `fetch()` submission logic.
- **Relevant Files:** `.gitignore`, `index.html`, `styles.css`, `src/app.js`
- **Acceptance Criteria & Verification Steps:**
  1. Opening `index.html` via a local static server (`python -m http.server`) renders cleanly at `375px` mobile viewport with zero horizontal overflow and `>=44px` interactive controls.
  2. Saving GAS URL and token in Settings persists across page reload via `localStorage`; clicking Clear removes them.
  3. Opening `/#url=https%3A%2F%2Fexample.com&token=abc` populates `localStorage` and immediately removes `#...` from the address bar.
  4. Zero console errors and zero hardcoded personal URLs/tokens in source files.
- **Key Edge Cases & Risks:** Mobile Safari/Chrome zoom-on-focus if input font-size `< 16px` (keep inputs `>= 16px`); malformed `#hash` query strings.
- **Docs & Completion Evidence:** Update `docs/progress.md` with local server render verification and mobile viewport check.

---

## TASK-03: Image Capture & Canvas Preprocessing Pipeline
- **Objective & Expected Outcome:** Implement `src/preprocess.js` to decode mobile/desktop receipt photos, auto-orient, downscale, and optionally apply grayscale + high-contrast enhancement on `<canvas>`.
- **Prerequisites & Dependencies:** `TASK-02`
- **Scope:**
  - Handle `<input type="file" accept="image/*" capture="environment">` change events.
  - Decode image respecting EXIF orientation (`createImageBitmap` with safe fallback).
  - Downscale to max `1500px` longest edge while preserving aspect ratio.
  - Provide grayscale + contrast stretch processing (enabled by default, with a UI toggle to re-run/preview original resized image if needed).
  - Display lightweight preview thumbnail and release object URLs properly.
- **Out of Scope:** Tesseract.js OCR execution and receipt text parsing.
- **Relevant Files:** `src/preprocess.js`, `src/app.js`, `index.html`
- **Acceptance Criteria & Verification Steps:**
  1. Selecting a large (`>3000px`) portrait or landscape photo produces a preview canvas/blob with longest edge `<=1500px` and correct upright orientation.
  2. Toggling "High-Contrast B&W" switches between grayscale-enhanced and natural resized output without reloading the file.
  3. Selecting a non-image or corrupt file shows a friendly error banner without crashing.
- **Key Edge Cases & Risks:** High memory usage on 48MP mobile photos; EXIF rotation upside-down on older browsers; HEIC handling differences across mobile OSes.
- **Docs & Completion Evidence:** Update `docs/progress.md` with tested image dimensions/orientation results.

---

## TASK-04: Client-Side OCR Integration (Tesseract.js)
- **Objective & Expected Outcome:** Implement `src/ocr.js` using Tesseract.js v5 in a Web Worker with `eng` fast trained data, live progress reporting, cancel support, and graceful manual fallback.
- **Prerequisites & Dependencies:** `TASK-03`
- **Scope:**
  - Load Tesseract.js v5 from a pinned CDN URL and initialize a reusable Web Worker (`eng` model).
  - Stream progress status/percentage (`0%–100%`) to the UI while OCR runs.
  - Allow canceling an in-progress OCR run or replacing the image mid-run without orphaned worker state.
  - Populate the collapsible **Raw OCR Text** drawer with extracted text.
- **Out of Scope:** Parsing the raw text into structured fields (handled in `TASK-05`).
- **Relevant Files:** `src/ocr.js`, `src/app.js`, `index.html`
- **Acceptance Criteria & Verification Steps:**
  1. Uploading a sample receipt triggers progress updates (`0%` → `100%`) and populates the Raw OCR Text drawer without freezing the UI thread.
  2. Clicking Cancel stops/discards the active OCR update and leaves the form usable for manual entry.
  3. Scanning a second image reuses or cleanly resets the worker without console errors or memory leaks.
  4. If CDN/network fails on first load, UI displays an informative error and keeps manual entry functional.
- **Key Edge Cases & Risks:** Weak cellular signal delaying ~4 MB traineddata fetch; user uploading a new photo while previous OCR is still running; offline CDN failure before browser caches assets.
- **Docs & Completion Evidence:** Update `docs/progress.md` with observed cold/warm OCR timing on desktop and mobile.

---

## TASK-05: Indonesian Receipt Heuristic Parser & Unit Tests
- **Objective & Expected Outcome:** Implement `src/parser.js` as a pure ES module extracting `date`, `time`, `merchant`, `amount`, `receiptId`, `notes`, and item name/price suggestions from raw OCR text, backed by Node unit tests.
- **Prerequisites & Dependencies:** None strictly for pure logic/tests (integrates into UI after `TASK-04`).
- **Scope:**
  - Implement Indonesian/standard parsing rules for IDR totals, Indonesian dates, printed `HH:mm` times, merchant and receipt ID, and item names with line prices. A missing date must remain empty for user verification rather than defaulting to today.
  - Create `tests/parser.test.mjs` using Node's built-in `node:test` and `node:assert/strict` covering standard, Indonesian, noisy OCR, and edge-case fixtures.
  - Wire parser output into the verification form when OCR completes (only overwriting empty or auto-filled fields, or clearly resetting per new receipt).
- **Out of Scope:** Making network calls or modifying Google Sheets.
- **Relevant Files:** `src/parser.js`, `tests/parser.test.mjs`, `src/app.js`
- **Acceptance Criteria & Verification Steps:**
  1. `node --test tests/parser.test.mjs` passes 100% of test cases (including `TUNAI 100.000` vs `TOTAL 42.500`, `Rp25.000,00`, `07 Des 2026`, missing `receiptId`, and noisy OCR input).
  2. Uploading a receipt in the browser auto-fills the 5 verification fields while leaving all fields immediately editable.
- **Key Edge Cases & Risks:** `TUNAI`/`BAYAR` cash tendered larger than `TOTAL`; phone numbers/barcodes mistaken for amounts; stylized logo OCR garbage on line 1; US `MM/DD` vs ID `DD/MM` ambiguity.
- **Docs & Completion Evidence:** Update `docs/progress.md` with `node --test` output and fixture count.

---

## TASK-06: Verification Form, Validation & Google Sheets POST Integration
- **Objective & Expected Outcome:** Implement `src/sheets.js` and complete form validation, IDR preview, `submissionId` idempotency, `POST` submission to `Code.gs`, and retryable error handling.
- **Prerequisites & Dependencies:** `TASK-01`, `TASK-02`, `TASK-05`
- **Scope:**
  - Implement client-side validation (`date` valid `YYYY-MM-DD`, optional time valid `HH:mm`, merchant non-empty, receipt/item amounts positive integers) and editable item review.
  - Recalculate the receipt Amount from line prices when OCR populates items or the user edits/adds/removes a line; allow a manual total override until the next item-list edit.
  - Generate a UUID `submissionId` per receipt draft (preserved across retries for the same receipt, regenerated only on **Scan Another Receipt** / new image).
  - Send `POST` (`Content-Type: text/plain;charset=utf-8`) via `src/sheets.js` with timeout handling (`AbortController`), disabled Submit button while in-flight, and clear banners for success (row number), missing config, auth failure, or network failure (with Retry).
- **Out of Scope:** Offline background sync queue or editing past rows.
- **Relevant Files:** `src/sheets.js`, `src/app.js`, `index.html`, `styles.css`
- **Acceptance Criteria & Verification Steps:**
  1. Submitting valid fields appends one grouped receipt block to the single `Expenses` tab.
  2. Receipt date and optional time appear in their own correctly formatted columns; `Submitted At` remains the current server timestamp.
  3. Clicking Retry after a simulated network drop reuses the same `submissionId` and does not duplicate or leave stale item rows.
  4. OCR-populated/editable item lines update Amount to their sum; editing Amount directly is allowed until another item edit recalculates it.
  5. Attempting to submit with empty merchant, `0` amount, or missing GAS config shows clear inline validation without calling `fetch()`.
  6. Invalid `API_TOKEN` surfaces `"Invalid token"` error from GAS clearly to the user.
- **Key Edge Cases & Risks:** Double-tap submit on mobile; request timeout when GAS cold-starts (allow ~15–20s timeout); browser CORS/redirect behavior on mobile Chrome/Safari.
- **Docs & Completion Evidence:** Update `docs/progress.md` with end-to-end save + duplicate retry verification evidence.

---

## TASK-07: Local Laptop Verification & Optional Deployment
- **Objective & Expected Outcome:** Test end-to-end against representative Indonesian receipts in a laptop browser, tune parsing issues discovered, and defer public/mobile deployment until explicitly requested.
- **Prerequisites & Dependencies:** `TASK-01` through `TASK-06`
- **Scope:**
  - Test receipt images locally in a laptop browser. Receipt photos stay in browser memory and are not uploaded.
  - Refine `src/preprocess.js` contrast thresholds or `src/parser.js` regex rules based on observed failure modes (adding regression fixtures to `tests/parser.test.mjs`).
  - Keep the local site on `http://localhost:8080`; do not publish or test on a phone in this phase.
- **Out of Scope:** Adding new features, charts, or backend components.
- **Relevant Files:** `src/preprocess.js`, `src/parser.js`, `tests/parser.test.mjs`, `docs/progress.md`
- **Acceptance Criteria & Verification Steps:**
  1. All unit tests (`node --test tests/parser.test.mjs`) pass after any parser refinements.
  2. Laptop browser can upload a receipt image, run local OCR, and save a clean row into Google Sheets (requires internet for Tesseract CDN assets and GAS).
  3. Inspecting the resulting Google Sheet confirms clean headers, real date sorting, `Rp` number formatting (`SUM()` works on `Amount (IDR)`), and zero `"undefined"` or broken cells.
- **Key Edge Cases & Risks:** Mobile camera permission requires HTTPS outside `localhost`; crumpled/glare thermal receipts requiring raw-image fallback toggle.
- **Docs & Completion Evidence:** Record final real-receipt test results, Sheet screenshot/verification check, and deployment URL status in `docs/progress.md`.
