# AGENTS.md

Persistent instructions for coding agents working in this repository.

## Project Identity
- **Purpose:** Ultra-lightweight, single-purpose personal web app that extracts text from a shopping receipt photo locally in the browser, lets the user verify receipt details and item lines, and writes receipt/item rows to one Google Sheets tab via a Google Apps Script (GAS) Web App.
- **Core Loop:** Photo upload → local canvas preprocessing → local Tesseract.js OCR → heuristic Indonesian receipt parsing → human verification of receipt date/time and editable item lines (which recalculate the manually editable total) → `POST` to Google Apps Script → formatted, grouped receipt rows.

## Strict Scope Guardrails (Do Not Violate)
- **No feature creep:** Do NOT add dashboards, charts, expense lists, budgets, categories engines, multi-user accounts, or OAuth flows. Keep all receipt and item data in the single `Expenses` tab; each item uses one row, with receipt-level cells vertically merged across its rows.
- **Zero-cost / Zero-AI:** Do NOT integrate paid APIs, external LLM/OCR APIs, or paid hosting. Receipt images must never leave the user's browser.
- **Zero build bloat:** Use static HTML, CSS, and Vanilla ES Modules (`index.html`, `styles.css`, `src/*.js`) plus a single Google Apps Script file (`gas/Code.gs`). Do NOT introduce React, Vue, Vite, Webpack, TypeScript, Tailwind, or backend servers without explicit user approval.

## Engineering & Security Standards
1. **Never commit secrets:** Personal Google Apps Script Web App URLs, Spreadsheet IDs, and shared API tokens (`API_TOKEN`) must NEVER be committed to Git. Frontend config lives only in browser `localStorage` (optionally imported via URL `#hash` fragment).
2. **Google Sheets output quality:** Every appended row must be clean and spreadsheet-ready:
   - `Receipt Date` stored as a real date or `YYYY-MM-DD` formatted as `yyyy-mm-dd`.
   - `Receipt Time` stored as a real time or blank, formatted as `HH:mm`; never substitute submission time.
   - `Amount (IDR)` stored as a plain numeric integer formatted as `"Rp"#,##0` (never as text like `"Rp 42.500"`).
   - Each reviewed item is one row in `Expenses`, linked to its parent by `Submission ID`, with a numeric `Item Price (IDR)`.
   - Text fields trimmed, single-line, empty-string when blank (never `"undefined"` or `"null"`), and guarded against spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`).
   - Idempotent appends via `submissionId` and `LockService` to prevent duplicate rows on double-tap or network retry.
3. **GAS CORS compatibility:** Frontend `fetch()` MUST send `POST` requests with `Content-Type: text/plain;charset=utf-8` (stringified JSON body) and NOT `application/json`, avoiding CORS `OPTIONS` preflight failures in Google Apps Script. Do NOT use `mode: 'no-cors'` unless unavoidable, because opaque responses hide backend errors.
4. **Resilient UX:** If OCR fails or produces noise, the verification form must remain editable so the user can enter/fix values manually without losing state.
5. **Documentation integrity:** Follow the task sequence in [docs/implementation-plan.md](docs/implementation-plan.md). Update [docs/progress.md](docs/progress.md) with real verification evidence after completing any task. Never claim tests or deployments passed unless actually executed and observed.

## Key Documentation
- [docs/product-requirements.md](docs/product-requirements.md) — Scope, non-goals, user flow, and Google Sheet schema.
- [docs/architecture.md](docs/architecture.md) — Stack, repo layout, OCR/Regex pipeline, GAS contract, and security model.
- [docs/implementation-plan.md](docs/implementation-plan.md) — Ordered task backlog (`TASK-01` to `TASK-07`) with acceptance criteria.
- [docs/testing-strategy.md](docs/testing-strategy.md) — Automated parser tests, GAS webhook tests, and local browser checks.
- [docs/progress.md](docs/progress.md) — Current status and verified task evidence.
