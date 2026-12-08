export const DEFAULT_TIMEOUT_MS = 20000;

/**
 * Generates a UUID v4 submission ID for idempotent Google Sheets appends.
 *
 * @returns {string}
 */
export function createSubmissionId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Checks whether a string is a valid calendar YYYY-MM-DD date.
 *
 * @param {string} dateStr
 * @returns {boolean}
 */
export function isValidIsoDate(dateStr) {
  if (typeof dateStr !== 'string') {
    return false;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Checks a 24-hour HH:mm receipt time.
 *
 * @param {string} timeStr
 * @returns {boolean}
 */
export function isValidIsoTime(timeStr) {
  return typeof timeStr === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeStr.trim());
}

/**
 * Parses a user-entered IDR whole-number amount (accepts "42500" or "42.500" / "42,500").
 * Rejects negatives, decimals like "12.5", zero, and non-numeric strings.
 *
 * @param {string|number} rawValue
 * @returns {number|null}
 */
export function parseWholeIdrAmount(rawValue) {
  if (typeof rawValue === 'number') {
    return Number.isSafeInteger(rawValue) && rawValue > 0 ? rawValue : null;
  }
  if (typeof rawValue !== 'string') {
    return null;
  }
  const trimmed = rawValue.trim().replace(/^(?:rp|idr)\.?\s*/i, '');
  if (!trimmed) {
    return null;
  }

  let digits = trimmed;
  if (/^\d{1,3}(?:\.\d{3})+$/.test(trimmed) || /^\d{1,3}(?:,\d{3})+$/.test(trimmed)) {
    digits = trimmed.replace(/[.,]/g, '');
  } else if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const num = Number(digits);
  if (!Number.isSafeInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

/**
 * Validates and normalizes receipt details and any reviewed item rows.
 *
 * @param {{ date?: string, time?: string, merchant?: string, amount?: string|number, receiptId?: string, notes?: string, items?: { name?: string, amount?: string|number }[] }} draft
 * @returns {{ ok: boolean, error?: string, field?: string, data?: { date: string, time: string, merchant: string, amount: number, receiptId: string, notes: string, items: { name: string, amount: number }[] } }}
 */
export function validateExpenseDraft(draft) {
  const date = typeof draft?.date === 'string' ? draft.date.trim() : '';
  if (!isValidIsoDate(date)) {
    return { ok: false, field: 'date', error: 'Please enter a valid receipt date (YYYY-MM-DD).' };
  }

  const time = typeof draft?.time === 'string' ? draft.time.trim() : '';
  if (time && !isValidIsoTime(time)) {
    return { ok: false, field: 'time', error: 'Please enter a valid receipt time (HH:mm).' };
  }

  const merchant = typeof draft?.merchant === 'string'
    ? draft.merchant.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
    : '';
  if (!merchant) {
    return { ok: false, field: 'merchant', error: 'Please enter the merchant or source name.' };
  }

  const amount = parseWholeIdrAmount(draft?.amount ?? '');
  if (amount === null) {
    return { ok: false, field: 'amount', error: 'Please enter a positive whole-number IDR amount.' };
  }

  if (draft?.items !== undefined && !Array.isArray(draft.items)) {
    return { ok: false, field: 'items', error: 'Receipt items must be a list.' };
  }
  const items = [];
  for (const [index, item] of (draft?.items || []).entries()) {
    const name = typeof item?.name === 'string'
      ? item.name.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
      : '';
    const rawItemAmount = item?.amount ?? '';
    const hasAmount = String(rawItemAmount).trim() !== '';
    if (!name && !hasAmount) {
      continue;
    }
    if (!name) {
      return { ok: false, field: 'items', error: `Enter a name for item ${index + 1}.` };
    }
    const itemAmount = parseWholeIdrAmount(rawItemAmount);
    if (itemAmount === null) {
      return { ok: false, field: 'items', error: `Enter a positive whole-number price for "${name}".` };
    }
    items.push({ name: name.slice(0, 200), amount: itemAmount });
  }

  const receiptId = typeof draft?.receiptId === 'string'
    ? draft.receiptId.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100)
    : '';
  const notes = typeof draft?.notes === 'string'
    ? draft.notes.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500)
    : '';

  return {
    ok: true,
    data: {
      date,
      time,
      merchant: merchant.slice(0, 200),
      amount,
      receiptId,
      notes,
      items
    }
  };
}

/**
 * Sends a CORS simple-request POST (text/plain;charset=utf-8 JSON) to the GAS Web App.
 *
 * @param {{
 *   config: { url: string, token: string },
 *   submissionId: string,
 *   payload: { date: string, time?: string, merchant: string, amount: number, receiptId: string, notes: string, items?: { name: string, amount: number }[] },
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number
 * }} params
 * @returns {Promise<{ ok: true, row: number, duplicate: boolean }>}
 */
export async function submitExpenseToSheets({
  config,
  submissionId,
  payload,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
}) {
  if (!config?.url || !config?.token) {
    throw new Error('Google Apps Script URL and API Token are required.');
  }
  if (!submissionId) {
    throw new Error('Missing submissionId.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        token: config.token,
        submissionId,
        date: payload.date,
        time: payload.time || '',
        merchant: payload.merchant,
        amount: payload.amount,
        receiptId: payload.receiptId || '',
        notes: payload.notes || '',
        items: payload.items || []
      }),
      redirect: 'follow',
      signal: controller?.signal
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Unexpected response from Apps Script (HTTP ${response.status}).`);
    }

    if (!response.ok) {
      throw new Error(data?.error || `Apps Script returned HTTP ${response.status}.`);
    }
    if (!data || data.ok !== true) {
      throw new Error(data?.error || 'Google Apps Script rejected the submission.');
    }

    return {
      ok: true,
      row: data.row,
      duplicate: Boolean(data.duplicate)
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Request timed out while waiting for Google Sheets. Tap Retry Save to try again.');
    }
    if (err instanceof TypeError) {
      throw new Error('Network or CORS error reaching Apps Script. Check your URL/connection and tap Retry Save.');
    }
    throw err;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Lightweight GET check against the deployed Apps Script Web App health endpoint.
 *
 * @param {{ url: string, fetchImpl?: typeof fetch, timeoutMs?: number }} params
 */
export async function pingSheetsEndpoint({ url, fetchImpl = globalThis.fetch, timeoutMs = 12000 }) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: controller?.signal });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Endpoint returned HTTP ${res.status}.`);
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Health check timed out. Verify your Apps Script Web App URL.');
    }
    throw err;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}
