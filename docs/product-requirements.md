# Product Requirements — Personal Receipt-to-Sheet Tracker

## 1. Product Vision & Scope
A single-screen personal web utility for uploading a shopping receipt, extracting text locally in the browser (no external AI APIs), verifying receipt details and editable line items, and writing clean, properly formatted receipt and item rows into one Google Sheets tab.

## 2. Confirmed Decisions & Assumptions
- **Currency (`[Confirmed]`):** IDR whole numbers only (e.g., `42500`, displayed/formatted in Sheets as `Rp42,500` / `Rp 42.500`).
- **Row granularity (`[Confirmed]`):** One row per reviewed item in `Expenses`; receipt-level cells are vertically merged across that receipt's item rows. Receipts without item lines use one row.
- **Sheet schema (`[Confirmed]`):** One 10-column `Expenses` tab for receipt metadata and item lines, defined in Section 6 below.
- **Webhook protection (`[Confirmed]`):** User-defined shared secret token stored in Apps Script `PropertiesService` and entered once into browser `localStorage` (with optional `#url=...&token=...` hash bookmark import).
- **OCR model (`[Confirmed]`):** Default to Tesseract.js `eng` fast trained data (~4 MB) for mobile speed and Latin/number accuracy, validated against real Indonesian receipts in `TASK-07`.
- **Target Sheet (`[Assumed]`):** Appends to a dedicated tab (default name `Expenses`, configurable in `Code.gs`) inside the user's Google Sheet.

## 3. Strict Non-Goals (Out of Scope)
- Dashboards, charts, monthly summaries, or spending analytics (handled directly inside Google Sheets).
- Expense history viewer, search, or edit/delete of previously submitted rows from the web app.
- Multi-user accounts, OAuth login screens, or external databases/backend servers.
- Uploading or storing receipt photos in Google Drive or cloud storage.
- Automated category classification rules or multi-currency conversion.

## 4. Core User Journey
1. **One-Time Setup:** Open Settings (gear icon / collapsible section), paste the Google Apps Script Web App URL and personal `API_TOKEN` (or open a personal `#url=...&token=...` bookmark). Saved in `localStorage`.
2. **Capture / Upload:** Tap **Take Photo** (mobile rear camera) or **Upload Image**. App downscales and enhances contrast on a local `<canvas>`, then runs Tesseract.js OCR with live progress.
3. **Verify & Edit:** Review the pre-filled form (`Receipt Date`, optional `Receipt Time`, `Merchant`, total `Amount`, `Receipt / Trx ID`, and `Notes / Items`). The total automatically follows the sum of item prices when OCR populates or the user edits the item list; the total remains manually editable. Review items in an editable dialog, available for OCR-detected lines and manual entry. Expand **Raw OCR Text** if needed.
4. **Save:** Select **Save to Google Sheet**. The app writes the receipt into one contiguous group in `Expenses`, prevents duplicate submissions, and offers **Scan Another Receipt** or **Retry Save**.

## 5. Functional & Non-Functional Requirements

### Functional Requirements
- **FR-1 Image Capture:** Accept image files and mobile camera capture via `<input type="file" accept="image/*" capture="environment">`.
- **FR-2 Local Preprocessing:** Auto-orient, downscale large images (max 1500px longest side), and apply optional grayscale + contrast enhancement on `<canvas>` before OCR.
- **FR-3 Client-Side OCR:** Run Tesseract.js locally in a Web Worker with progress percentage, cancel control, and error fallback to manual entry.
- **FR-4 Indonesian Receipt Parsing:** Heuristically extract `date`, `time`, `merchant`, `amount`, `receiptId`, suggested `notes`, and item names with line prices from raw OCR text. Do not invent a receipt date or time when OCR cannot find one.
- **FR-5 Verification & Validation:** Allow editing all extracted fields and line items; require a valid date (`YYYY-MM-DD`), non-empty merchant, and integer receipt total `> 0`. Receipt time is optional but must be a valid 24-hour time when supplied; each included item needs a name and positive whole-number line price.
- **FR-6 Google Sheets Append:** `POST` validated JSON payload to GAS Web App and display row number confirmation or actionable error message.
- **FR-7 Sheet Quality & Formatting:** Apps Script must enforce the single-tab receipt/item schema, proper cell data types and number formats, trimmed strings, formula-injection escaping, and idempotent receipt/item writes keyed by `submissionId`.
- **FR-8 Local Config Management:** Save/load/clear GAS URL and `API_TOKEN` in `localStorage` without hardcoding secrets in source files.

### Non-Functional Requirements
- **NFR-1 Zero Cost & Zero Build:** Runs strictly as static files (`GitHub Pages` / local HTTP server) + free Google Apps Script.
- **NFR-2 Mobile-First Ergonomics:** Single-column responsive layout, `>=44px` tap targets, numeric keypad (`inputmode="numeric"`) for amount, clear status banners.
- **NFR-3 Privacy:** Receipt images are processed in browser memory only and never transmitted over the network.
- **NFR-4 Graceful Degradation:** OCR errors or slow connections never discard user-entered form data.

## 6. Google Sheets Schema & Formatting Standard

Single tab: `Expenses`. Existing seven-column and eight-column `Expenses` schemas are upgraded without losing existing rows. If the previous app-created `Receipt Items` tab exists, its item rows are validated, moved into their matching receipt groups in `Expenses`, and only then is the old tab removed. Back up the spreadsheet before deploying the migration.

| Col | Header | Type / Format | Example | Notes |
| :-: | :--- | :--- | :--- | :--- |
| A | `Submitted At` | Timestamp (`yyyy-mm-dd hh:mm:ss`) | `2026-12-07 19:05:12` | Captured server-side for each save; displayed in spreadsheet timezone; merged |
| B | `Receipt Date` | Date (`yyyy-mm-dd`) | `2026-12-07` | Real Sheet Date; merged |
| C | `Receipt Time` | Time (`HH:mm`) | `18:45` | Optional and never submission time; merged |
| D | `Merchant` | Plain Text | `Indomaret Sudirman` | Trimmed, single-line, formula-escaped; merged |
| E | `Amount (IDR)` | Number (`"Rp"#,##0`) | `42500` | Receipt total remains numeric; merged |
| F | `Receipt / Trx ID` | Plain Text | `INV-20261207-019` | Optional; merged |
| G | `Notes / Items` | Plain Text | `Kopi, roti tawar` | Optional; merged |
| H | `Submission ID` | Plain Text | `9b1deb4d-...` | Client UUID; merged with receipt-level cells |
| I | `Item Name` | Plain Text | `Kopi` | One reviewed item per row; formula-escaped |
| J | `Item Price (IDR)` | Number (`"Rp"#,##0`) | `18000` | Numeric whole-number item price |

### Sheet Presentation Rules (So the Sheet Looks Decent)
- Row 1 frozen (`setFrozenRows(1)`), bold header text, subtle light fill, clean borders or padding.
- Vertically merge columns A–H for receipts with multiple item rows; item columns I–J remain unmerged.
- Explicit `setNumberFormat` applied on every row so pasted or previous formatting quirks never turn dates into strings or amounts into plain decimals.
- Merged receipt-level cells improve visual grouping but make native sorting/filtering less reliable; preserve this as an intentional layout choice.
