# Project Progress

## Current Status
- **Stage:** Live Google Apps Script & Google Sheet connection verified by user (`TASK-01` & `TASK-06` completed); full local test suite passes (`37/37`). Real-receipt OCR benchmarking and optional mobile/GitHub Pages HTTPS deployment remain deferred.
- **Approved Direction:** Static browser app with local `<canvas>`/Tesseract OCR and Indonesian receipt parsing. All data goes into one `Expenses` tab, with one row per item, receipt-level cells A–H merged vertically, and a manually editable total that recalculates when items are edited. Receipt date/time remain separate from server-generated `Submitted At`.

## Task Tracker

| Task ID | Title | Status | Dependencies | Evidence / Notes |
| :--- | :--- | :--- | :--- | :--- |
| `TASK-01` | Google Sheet & Apps Script Backend Setup | Completed | — | `gas/Code.gs` + `tests/code-gs.test.mjs` (10/10 local mock tests passed) + live Google Sheet & Apps Script Web App connection verified by user (2026-12-08). |
| `TASK-02` | Minimal Repo Scaffold, Mobile-First UI & Local Config | Partially Completed | — | `.gitignore`, `index.html`, `styles.css`, `src/app.js`, `tests/config.test.mjs` (6/6 tests passed; static HTTP 200 verified). Live Chrome `375px` DOM check blocked by missing `DevToolsActivePort`. |
| `TASK-03` | Image Capture & Canvas Preprocessing Pipeline | Partially Completed | `TASK-02` | `src/preprocess.js`, `src/app.js`, `index.html`, `styles.css`, `tests/preprocess.test.mjs` (4/4 new unit tests passed; 16/16 total). Live browser EXIF/`<canvas>` test not executed. |
| `TASK-04` | Client-Side OCR Integration (Tesseract.js) | Partially Completed | `TASK-03` | `src/ocr.js`, `src/app.js`, `tests/ocr.test.mjs` (4/4 mocked worker tests passed; pinned CDN URLs verified HTTP `200`). Live browser WASM OCR run not executed. |
| `TASK-05` | Indonesian Receipt Heuristic Parser & Unit Tests | Completed (Unit-Tested) | `TASK-04` (UI wire) | `src/parser.js`, `tests/parser.test.mjs` (8/8 tests) parse optional time and item names/prices; missing date remains blank. |
| `TASK-06` | Verification Form, Validation & Google Sheets POST Integration | Completed | `TASK-01`, `TASK-02`, `TASK-05` | `src/sheets.js`, `src/app.js`, `tests/sheets.test.mjs` (5/5 tests) + live Google Sheet `POST` connection verified by user (2026-12-08). |
| `TASK-07` | Local Laptop Verification & Optional Deployment | Partially Completed | `TASK-01`..`TASK-06` | Laptop browser, real receipt OCR, and live Sheet checks remain pending. Public/mobile deployment is deferred. |

## Approved Decisions Log
- **2026-12-07:** Approved scope update: add editable receipt time and line items. Initially selected a linked `Receipt Items` tab; superseded by the latest single-tab layout below. Keep `Submitted At` separate, leave unrecognized receipt dates blank, and use IDR whole-number amounts.
- **Latest grouped-sheet update:** One `Expenses` tab only; one row per item; merge columns A–H vertically across each receipt group; item name/price in I–J. The amount field follows the item-price sum when the item list is populated or edited, but remains manually editable until the next item edit.

## Verification Evidence Log
- **2026-12-07 (`TASK-01`):**
  - Implemented [gas/Code.gs](file:///d:/Projects/simple-finance-tracker-by-receipt/gas/Code.gs) and [tests/code-gs.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/code-gs.test.mjs).
  - Ran `node --test tests/code-gs.test.mjs` → **6/6 passed** (mocked `SpreadsheetApp`, `PropertiesService`, `LockService`, `Utilities`, `ContentService`): verified `doGet`, header auto-init/freeze/styling, pre-write `@` / `"Rp"#,##0` / `yyyy-mm-dd` formatting, duplicate `submissionId` idempotency, formula injection escaping (`'=1+1`, `'@SUM(...)`), and token/input rejection.
  - **Not executed:** Live deployment to `script.google.com` and live `POST` verification against an actual Google Sheet (requires user Google account & Sheet).
- **2026-12-07 (`TASK-02`):**
  - Created [.gitignore](file:///d:/Projects/simple-finance-tracker-by-receipt/.gitignore), [index.html](file:///d:/Projects/simple-finance-tracker-by-receipt/index.html), [styles.css](file:///d:/Projects/simple-finance-tracker-by-receipt/styles.css), [src/app.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/app.js), and [tests/config.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/config.test.mjs).
  - Ran `node --test tests/code-gs.test.mjs tests/config.test.mjs` → **12/12 passed** (6 `Code.gs` mock tests + 6 `app.js` config/`#hash`/`localStorage`/IDR preview tests).
  - Verified `python -m http.server 8765 --bind 127.0.0.1` served `/`, `/styles.css`, and `/src/app.js` with HTTP `200`.
  - **Not executed:** Live browser `375px` viewport / `localStorage` reload / `#hash` address-bar check (Chrome DevTools MCP failed to connect: `DevToolsActivePort` not found).
- **2026-12-07 (`TASK-03`):**
  - Created [src/preprocess.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/preprocess.js) and [tests/preprocess.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/preprocess.test.mjs); wired image preview, contrast toggle re-render, and object URL cleanup in [src/app.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/app.js), [index.html](file:///d:/Projects/simple-finance-tracker-by-receipt/index.html), and [styles.css](file:///d:/Projects/simple-finance-tracker-by-receipt/styles.css).
  - Ran `node --test tests/code-gs.test.mjs tests/config.test.mjs tests/preprocess.test.mjs` → **16/16 passed** (4 new tests covering `isLikelyImageFile`, `computeScaledDimensions`, and `applyGrayscaleContrast`).
  - Verified `src/preprocess.js` serves over local HTTP (`200`, `7622 bytes`).
  - **Not executed:** Live browser `<canvas>` / `createImageBitmap` EXIF orientation / file input preview toggle check (no live Chrome remote debugging session available).
- **2026-12-07 (`TASK-04`):**
  - Created [src/ocr.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/ocr.js) and [tests/ocr.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/ocr.test.mjs); wired live OCR progress bar, Cancel button, and Raw OCR drawer in [src/app.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/app.js).
  - Verified pinned Tesseract.js v5 CDN URLs (`tesseract.min.js`, `worker.min.js`, `tesseract-core.wasm.js`, `4.0.0_fast/eng.traineddata.gz`) via `HEAD` requests (all HTTP `200`).
  - Ran `tests/ocr.test.mjs` → **4/4 passed** (progress streaming, worker reuse, cancel/terminate, CDN failure recovery with mocked worker).
  - **Not executed:** Live browser WASM OCR run on desktop/mobile.
- **2026-12-07 (`TASK-05`):**
  - Created [src/parser.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/parser.js) and [tests/parser.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/parser.test.mjs); wired auto-fill with manual-edit preservation (`dirtyFields`) in [src/app.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/app.js).
  - Ran `tests/parser.test.mjs` → **7/7 passed** (Indonesian minimarket `TOTAL` vs `TUNAI`/`KEMBALI`, `Rp25.000,00`, `GRAND TOTAL` vs `SUBTOTAL`, Indonesian months, noisy logo/metadata skip, QRIS `NOMINAL`, `T0TAL`/`8p` OCR glitches).
- **2026-12-07 (`TASK-06`):**
  - Created [src/sheets.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/sheets.js) and [tests/sheets.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/sheets.test.mjs); wired draft validation, `submissionId` preservation across retries, `AbortController` 20s timeout, endpoint health check, and Saved/Retry/Scan Another Receipt button states in [src/app.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/app.js).
  - Ran `tests/sheets.test.mjs` → **5/5 passed** (`createSubmissionId`, `parseWholeIdrAmount`, `validateExpenseDraft`, `text/plain` `POST`, auth/timeout/network error mapping with mocked `fetch`).
  - **Not executed:** End-to-end `POST` against a live deployed `Code.gs` Web App.
- **2026-12-07 (`TASK-07`):**
  - Added QRIS/OCR-glitch parser hardening + regression test in [src/parser.js](file:///d:/Projects/simple-finance-tracker-by-receipt/src/parser.js) and [tests/parser.test.mjs](file:///d:/Projects/simple-finance-tracker-by-receipt/tests/parser.test.mjs), and created [README.md](file:///d:/Projects/simple-finance-tracker-by-receipt/README.md) with GAS setup, GitHub Pages HTTPS deployment, and local test instructions.
  - **Not executed:** Real laptop OCR of physical receipts and live Google Sheet inspection.
- **2026-12-07 (receipt time and item review update):**
  - Updated `index.html`, `styles.css`, `src/app.js`, `src/parser.js`, `src/sheets.js`, and `gas/Code.gs` for optional receipt time, blank date when OCR cannot find one, editable multi-item review, and a linked `Receipt Items` tab. The GAS handler migrates the existing seven-column `Expenses` sheet without losing prior rows.
  - Updated [AGENTS.md](../AGENTS.md), [README.md](../README.md), product requirements, architecture, implementation plan, and testing strategy for the approved scope and laptop-only testing phase.
  - Ran `node --test tests/code-gs.test.mjs tests/config.test.mjs tests/preprocess.test.mjs tests/ocr.test.mjs tests/parser.test.mjs tests/sheets.test.mjs` → **34/34 passed**.
  - Verified local static serving returned HTTP 200; opened the app in the integrated browser, opened the item dialog, added/edited an item, and confirmed its formatted subtotal and dialog close behavior.
  - **Not executed:** Live Tesseract OCR on a receipt image or live Apps Script/Google Sheets verification; the latter requires the user's Google account and deployment.
- **Latest grouped-sheet and automatic-total update:**
  - Reworked [gas/Code.gs](../gas/Code.gs) and [tests/code-gs.test.mjs](../tests/code-gs.test.mjs) for one `Expenses` tab, vertical merges in columns A–H, retry resizing, and guarded migration from the old `Receipt Items` tab. Invalid/orphaned legacy item data returns an error and keeps the old tab.
  - Updated [src/app.js](../src/app.js) and [index.html](../index.html) so OCR-populated or edited item prices recalculate Amount, while direct edits to Amount remain possible.
  - Ran the full project suite: `node --test tests/code-gs.test.mjs tests/config.test.mjs tests/preprocess.test.mjs tests/ocr.test.mjs tests/parser.test.mjs tests/sheets.test.mjs` → **37/37 passed**. `node --check` passed for `src/app.js`, `src/parser.js`, and `src/sheets.js`.
  - Local browser smoke test verified Amount recalculates on item edits (including to `0` when the last line is removed), a manual override to `20,000` is allowed, and a later item edit recalculates it to `22,000`.
  - **Not executed:** Live Apps Script deployment, migration against the user's actual workbook, real sheet inspection, or OCR from a physical receipt.
- **Submitted At timestamp correction:**
  - Updated [gas/Code.gs](../gas/Code.gs) to create a fresh server-side `Date` for every save request, including an idempotent retry, instead of reusing the original row's timestamp.
  - Added a regression test confirming `Submitted At` advances on retry without duplicating the receipt; `node --test tests/code-gs.test.mjs` passed **10/10**, and the full project suite passed **37/37**. JavaScript syntax checks passed.
  - The timestamp remains a native date-time value displayed using the Google Sheet's timezone.
- **2026-12-08 (Live Google Sheet & Apps Script verification):**
  - User confirmed live Google Apps Script deployment and Google Sheet connection/writes work end-to-end (`TASK-01` & `TASK-06` marked `Completed`).
  - Re-ran full unit test suite: `node --test tests/code-gs.test.mjs tests/config.test.mjs tests/preprocess.test.mjs tests/ocr.test.mjs tests/parser.test.mjs tests/sheets.test.mjs` → **37/37 passed** (`279.20ms`).
