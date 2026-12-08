# Personal Receipt-to-Sheet Tracker

Ultra-lightweight, zero-cost, single-purpose personal web app that extracts text from a receipt image **locally in your laptop browser** (via `<canvas>` + Tesseract.js v5), lets you verify receipt date/time and total, review editable item lines, and writes a formatted grouped receipt block to one Google Sheets tab via Google Apps Script.

## Features & Boundaries
- **100% client-side OCR:** Receipt photos never leave your device.
- **Zero build step:** Pure static HTML, CSS, and Vanilla ES Modules (`index.html`, `styles.css`, `src/*.js`).
- **Clean Google Sheets output:** Separate submission timestamp and receipt date/time, numeric IDR totals, one row per item in `Expenses` with vertically merged receipt details, formula-escaped text, and duplicate protection (`submissionId` + `LockService`).
- **Automatic receipt total:** The Amount field follows the item-price sum when the item list is populated or edited; it remains manually editable afterward.
- **Strictly single-purpose:** No dashboards, charts, multi-user accounts, or backend servers.

---

## 1. Google Sheet & Apps Script Setup

1. Create or open your target Google Sheet.
2. Open **Extensions → Apps Script**.
3. Replace the starter code with the entire contents of [`gas/Code.gs`](gas/Code.gs) and save.
4. Go to **Project Settings (gear icon) → Script Properties → Add script property**:
   - `API_TOKEN` = choose a new strong random secret string (required); do not reuse any token previously embedded in source or shared in chat.
   - `SHEET_NAME` = `Expenses` (optional; defaults to `Expenses`)
5. Save the updated code. For an existing deployment, open **Deploy → Manage deployments**, edit the web app deployment to use the new version, and deploy. For a first deployment, use **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
6. Authorize permissions when prompted and copy the generated `/exec` Web App URL.

---

Before deploying the updated script, make a backup copy of the spreadsheet. The script upgrades the old seven- or eight-column `Expenses` schema while preserving existing rows. If the previous app-created `Receipt Items` tab exists, the script validates and migrates its rows into `Expenses`, then removes that tab only after successful migration. Unexpected headers, invalid item rows, or orphaned items produce an error and leave the old tab in place. Receipt-level columns A–H are vertically merged across an item group's rows; merged cells make native sorting/filtering less reliable.

`Submitted At` is captured by Apps Script each time a save request is handled (including a retry) and displayed in the spreadsheet's timezone. If the displayed clock is offset from your local time, set the spreadsheet timezone under **File → Settings**.

## 2. Run Locally on Your Laptop
Serve the repository root with any static HTTP server:
```powershell
python -m http.server 8080
```
Open `http://localhost:8080` in your browser.

The website UI and receipt-photo OCR run in the laptop browser; receipt images are not sent to GAS. **Saving to Google Sheets still requires an internet connection and your deployed Apps Script Web App.** The pinned Tesseract.js assets also load from a CDN on first use. Public hosting and phone setup are not required for this laptop-only phase.

Open **Settings** in the local app and enter the GAS Web App URL and the new `API_TOKEN`. These are stored in that browser's `localStorage`, not in the project files.

---

## 3. Run Automated Tests

Requires Node.js (uses built-in `node:test`, zero npm dependencies):
```powershell
node --test tests/code-gs.test.mjs tests/config.test.mjs tests/preprocess.test.mjs tests/ocr.test.mjs tests/parser.test.mjs tests/sheets.test.mjs
```
