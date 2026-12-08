# Architecture — Personal Receipt-to-Sheet Tracker

## 1. High-Level Architecture

The system has two lightweight parts and zero intermediary servers:
1. **Static Browser App:** Vanilla HTML/CSS/ES Modules running locally on the user's device, using HTML5 `<canvas>` and Tesseract.js v5 (Web Worker + WASM).
2. **Google Apps Script Web App (`gas/Code.gs`):** Bound to the user's Google Sheet; validates requests, prevents duplicates, formats cells cleanly, and appends rows via `SpreadsheetApp`.

```text
[Laptop Browser / Receipt Image]
          │
          ▼
[Canvas Preprocessor (src/preprocess.js)]
  • Auto-orient (createImageBitmap)
  • Downscale <= 1500px max side
  • Grayscale + contrast stretch (toggleable)
          │
          ▼
[Tesseract.js Web Worker (src/ocr.js)]
  • Local WASM + eng.traineddata (~4 MB)
  • Emits progress (0..100%) + raw text
          │
          ▼
[Indonesian Receipt Parser (src/parser.js)]
  • Pure function: rawText -> { date, time, merchant, amount, receiptId, notes, items[] }
          │
          ▼
[Verification Form (index.html + src/app.js)]
  • User reviews receipt date/time and editable item lines; their sum refreshes the total
  • Client validation + UUID submissionId
          │
          │  HTTPS POST (Content-Type: text/plain;charset=utf-8)
          ▼
[Google Apps Script Web App (gas/Code.gs)]
  • Verify payload.token === ScriptProperties.API_TOKEN
  • LockService -> reconcile one contiguous item-row group by Submission ID
  • Parse receipt Date/Time + integer amounts + sanitize strings
  • Write grouped receipt metadata and item rows in the single Expenses tab
          │
          ▼
     { ok: true, row: 48, duplicate: false }
```

## 2. Proposed Repository Structure

```text
.
├── AGENTS.md                   # Coding agent rules & scope guardrails
├── .gitignore                  # Ignore local env/scratch/OS files
├── index.html                  # Single-screen mobile-first UI + settings drawer
├── styles.css                  # Minimal responsive styles (no CSS framework)
├── src/
│   ├── app.js                  # UI orchestration, form state, localStorage config
│   ├── preprocess.js           # Canvas auto-orient, resize, grayscale/contrast
│   ├── ocr.js                  # Tesseract.js worker wrapper + cancel/progress
│   ├── parser.js               # Pure Indonesian/standard receipt regex parser
│   └── sheets.js               # fetch() client for GAS Web App + error mapping
├── gas/
│   └── Code.gs                 # Google Apps Script backend (copied to script.google.com)
├── tests/
│   └── parser.test.mjs         # Node built-in unit tests for parser.js
└── docs/
    ├── product-requirements.md
    ├── architecture.md
    ├── implementation-plan.md
    ├── testing-strategy.md
    └── progress.md
```

## 3. Image Preprocessing & Local OCR Pipeline
- **Why downscale before OCR:** Smartphone cameras produce 12–48 MP images that make Tesseract.js slow (10–25s) and memory-heavy on mobile browsers. Scaling to max `1500px` along the longest edge preserves receipt text legibility while cutting OCR latency dramatically.
- **Preprocessing steps (`src/preprocess.js`):**
  1. Decode via `createImageBitmap(file, { imageOrientation: 'from-image' })` (fallback to `<img>` + `URL.createObjectURL` if unsupported).
  2. Draw resized image onto an offscreen/hidden `<canvas>`.
  3. If "High-Contrast B&W" mode is enabled (default `true`): convert RGB to luminance grayscale (`0.299R + 0.587G + 0.114B`) and apply a simple contrast stretch / adaptive or percentile threshold so faint thermal ink stands out from paper background.
  4. Export canvas (or `ImageData` / blob) to Tesseract.js and revoke object URLs to free mobile memory.
- **OCR Worker (`src/ocr.js`):**
  - Load Tesseract.js v5 from a pinned CDN script/module URL (e.g. `jsDelivr` pinned `5.x`) using `eng` fast trained data.
  - Reuse a single initialized worker across multiple scans in the same session; support canceling/terminating a stuck worker and resetting cleanly.

## 4. Indonesian Receipt Heuristic Parser (`src/parser.js`)
Designed as a **pure, side-effect-free ES module** so it can be unit-tested in Node (`tests/parser.test.mjs`) and run identically in the browser.

- **Amount Extraction (IDR whole numbers):**
  1. Normalize OCR lookalikes near currency tokens (e.g., `Rp`, `IDR`, `RP`) and strip `.` / `,` thousand separators while handling optional trailing `,00` or `.00` cents (`Rp 42.500,00` → `42500`).
  2. Score candidate lines by keyword priority:
     - Highest priority: `GRAND TOTAL`, `TOTAL BAYAR`, `TOTAL BELANJA`, `TOTAL TAGIHAN`, `JUMLAH BAYAR`, `TOTAL` (excluding `SUBTOTAL` / `SUB TOTAL`).
     - Medium priority: `QRIS`, `DEBIT`, `KREDIT`, `TRANSFER`, `E-WALLET` (often equal to exact amount paid).
     - Negative / deprioritized lines: `TUNAI`, `CASH`, `BAYAR` (when `KEMBALI` exists nearby), `KEMBALI`, `CHANGE`, `SUBTOTAL`, `PPN`, `TAX`, `DISKON`, `HEMAT`.
  3. Reject implausible numbers (phone numbers, timestamps, >9-digit barcodes/reference numbers).
- **Date Extraction (`YYYY-MM-DD`):**
  - Match `DD/MM/YYYY`, `DD-MM-YYYY`, `DD/MM/YY`, `DD-MM-YY`, `YYYY-MM-DD`, and Indonesian/English month names (`07 Des 2026`, `7 Desember 26`, `07 Dec 2026`).
  - Prefer Indonesian `DD/MM` ordering when day/month is ambiguous (e.g. `07/12/2026` → `2026-12-07`), and validate calendar bounds (`month 1..12`, `day 1..31`). Return an empty date when none is found so the user verifies it instead of silently using today's date.
- **Time Extraction:** Extract valid 24-hour `HH:mm` receipt times when printed; return empty when unavailable. The UI leaves time optional and editable.
- **Merchant Extraction:**
  - Inspect top 1–5 non-empty lines, skipping pure symbols/noise, dates, phone numbers, and generic greetings (`SELAMAT DATANG`, `TERIMA KASIH`, `JL.`, `NPWP`). Prefer recognizable store/PT/CV lines or cleanest header line.
- **Receipt / Transaction ID Extraction:**
  - Look for labels: `INV`, `TRX`, `NO.`, `NO:`, `STRUK`, `REF`, `BON`, `RECEIPT`, `ORDER`, `TRANSAKSI` followed by an alphanumeric token (`>= 4` chars).
- **Item Extraction:** Suggest item names and their line prices from item-like OCR rows. The user reviews, edits, adds, or removes lines before submission.
- **Notes Suggestion:** Keep a short comma-separated item-name summary in the existing optional notes field; full reviewed item details are written separately.

## 5. Webhook Payload Contract & GAS CORS Design

### Why `Content-Type: text/plain;charset=utf-8`?
Sending `Content-Type: application/json` in browser `fetch()` triggers a CORS `OPTIONS` preflight request. Google Apps Script Web Apps do not route `OPTIONS` to `doPost(e)`, causing preflight failures. Sending stringified JSON with `Content-Type: text/plain;charset=utf-8` qualifies as a CORS simple request:
1. Browser sends `POST` directly without `OPTIONS`.
2. GAS executes `doPost(e)`, parses `JSON.parse(e.postData.contents)`, and returns `ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON)`.
3. GAS issues a `302` redirect to `script.googleusercontent.com` with `Access-Control-Allow-Origin: *`, which `fetch()` follows automatically so the frontend reads `{ ok: true, row: ... }`.

### Request Payload
```json
{
  "token": "user-chosen-secret-token",
  "submissionId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "date": "2026-12-07",
  "time": "18:45",
  "merchant": "Indomaret Sudirman",
  "amount": 42500,
  "receiptId": "INV-20261207-019",
  "notes": "Kopi, roti tawar",
  "items": [
    { "name": "Kopi", "amount": 18000 },
    { "name": "Roti tawar", "amount": 24500 }
  ]
}
```

### Response Contract
- **Success:** `{ "ok": true, "row": 48, "duplicate": false }`
- **Duplicate `submissionId`:** `{ "ok": true, "row": 48, "duplicate": true }` (the row is the first row of the receipt group)
- **Validation / Auth Error:** `{ "ok": false, "error": "Human-readable reason" }`

## 6. Google Apps Script Sheet Quality & Safeguards (`gas/Code.gs`)
- **Configuration via Script Properties:**
  - `API_TOKEN` (required): shared secret checked on every `doPost`.
  - `SHEET_NAME` (optional, default `Expenses`): target tab name.
- **Auto-Header Setup:** Initialize the 10-column `Expenses` schema. Upgrade the previous seven-column schema by inserting `Receipt Time` after `Receipt Date`; upgrade the previous eight-column schema by adding item columns. If the former app-created `Receipt Items` tab exists, validate and migrate its rows before deleting it. Invalid or orphaned item data causes an explicit error and leaves the old tab in place.
- **Concurrency & Idempotency:** Wrap receipt reconciliation in `LockService.getScriptLock().waitLock(10000)`. Column H contains the group `Submission ID` and is merged with receipt metadata; retries locate the group through its merged range, adjust its row count when item lines change, and refresh `Submitted At` with the current server time.
- **Grouped Layout:** Write one row per item (at least one row per receipt), merge receipt-level columns A–H vertically across multi-item groups, and leave item columns I–J unmerged. Native sorting/filtering is less reliable with merged cells; this is an intentional user-approved presentation choice.
- **Data Normalization & Formatting:**
  - Parse `date` (`YYYY-MM-DD`) into a real Sheet date in spreadsheet timezone and format column B as `yyyy-mm-dd`.
  - Parse optional `time` (`HH:mm`) with the receipt date and spreadsheet timezone; write it as a time-formatted value in column C (`HH:mm`). Keep `Submitted At` as a separate server-generated timestamp.
  - Validate receipt/item amounts as positive whole numbers, write numeric values, and format `Expenses` columns E and J as `"Rp"#,##0`.
  - Format column A (`Submitted At`) as `yyyy-mm-dd hh:mm:ss`.
  - Trim strings, collapse newlines to spaces, force empty string `""` for missing optional fields, and prefix any string starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` to prevent formula injection.

## 7. Security & Privacy Summary
- **No secrets in repo:** Source files never store the GAS URL, Spreadsheet ID, or `API_TOKEN`; configure the frontend only through browser `localStorage` and Apps Script Properties.
- **Setup UX:** Users can paste URL + token in the Settings UI (stored in `localStorage`) OR open a personal bookmark using a URL fragment (`https://<site>/#url=...&token=...`). Browser URL fragments (`#...`) are never sent to web servers in HTTP requests; `app.js` imports them into `localStorage` and immediately strips the hash via `history.replaceState`.
- **GAS Deployment Scope:** Deploy as *Execute as: Me*, *Who has access: Anyone*. Only the `Code.gs` endpoint is exposed, gated by `API_TOKEN` and strict schema validation.
