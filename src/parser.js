const MONTH_MAP = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, nop: 11, november: 11, nopember: 11,
  des: 12, desember: 12, dec: 12, december: 12
};

function buildValidIsoDate(year, month, day) {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function expandTwoDigitYear(yy) {
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

/**
 * Extracts a YYYY-MM-DD date from receipt lines (Indonesian DD/MM and month names prioritized).
 *
 * @param {string[]} lines
 * @param {string} [fallbackDate]
 * @returns {string}
 */
export function extractDate(lines, fallbackDate = '') {
  const monthNamesPattern = Object.keys(MONTH_MAP).join('|');
  const namedMonthRegex = new RegExp(
    `\\b(\\d{1,2})[\\s\\-./]+(${monthNamesPattern})[\\s\\-.,/]+(\\d{2,4})\\b`,
    'i'
  );
  const isoRegex = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/;
  const dmyRegex = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/;

  for (const line of lines) {
    const namedMatch = namedMonthRegex.exec(line);
    if (namedMatch) {
      const day = Number(namedMatch[1]);
      const month = MONTH_MAP[namedMatch[2].toLowerCase()];
      const rawYear = Number(namedMatch[3]);
      const year = namedMatch[3].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
      const iso = buildValidIsoDate(year, month, day);
      if (iso) return iso;
    }

    const isoMatch = isoRegex.exec(line);
    if (isoMatch) {
      const iso = buildValidIsoDate(
        Number(isoMatch[1]),
        Number(isoMatch[2]),
        Number(isoMatch[3])
      );
      if (iso) return iso;
    }

    const dmyMatch = dmyRegex.exec(line);
    if (dmyMatch) {
      let part1 = Number(dmyMatch[1]);
      let part2 = Number(dmyMatch[2]);
      const rawYear = Number(dmyMatch[3]);
      const year = dmyMatch[3].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;

      // Default DD/MM; swap only when part2 > 12 and part1 <= 12 (US MM/DD fallback)
      if (part2 > 12 && part1 <= 12) {
        [part1, part2] = [part2, part1];
      }
      const iso = buildValidIsoDate(year, part2, part1);
      if (iso) return iso;
    }
  }

  return fallbackDate;
}

/**
 * Extracts a valid 24-hour receipt time, if present.
 *
 * @param {string[]} lines
 * @returns {string}
 */
export function extractTime(lines) {
  for (const line of lines) {
    const match = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/.exec(line);
    if (match) {
      return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
    }
  }
  return '';
}

/**
 * Parses an Indonesian/standard IDR amount token (e.g. "Rp 42.500", "25.000,00", "150,000").
 *
 * @param {string} rawToken
 * @returns {number | null}
 */
export function parseIdrToken(rawToken) {
  if (typeof rawToken !== 'string') {
    return null;
  }
  let cleaned = rawToken
    .replace(/^(?:rp|kp|8p|idr)\.?\s*/i, '')
    .replace(/[^\d.,]/g, '')
    .replace(/^[.,]+|[.,]+$/g, '');

  if (!cleaned) {
    return null;
  }

  // Strip trailing decimals like ",00" or ".00" when unambiguous
  if (/^\d{1,3}(?:\.\d{3})*,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.split(',')[0];
  } else if (/^\d+(?:,\d{3})*\.\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.split('.')[0];
  } else if (/^\d+[.,]\d{2}$/.test(cleaned) && cleaned.length >= 4) {
    // e.g. "89500,00" or "89500.00"
    cleaned = cleaned.slice(0, -3);
  }

  // Remaining separators must look like valid thousands groups or pure digits
  if (/[.,]/.test(cleaned)) {
    const isDotThousands = /^\d{1,3}(?:\.\d{3})+$/.test(cleaned);
    const isCommaThousands = /^\d{1,3}(?:,\d{3})+$/.test(cleaned);
    if (!isDotThousands && !isCommaThousands) {
      return null;
    }
    cleaned = cleaned.replace(/[.,]/g, '');
  }

  if (!/^\d+$/.test(cleaned)) {
    return null;
  }

  const num = Number(cleaned);
  if (!Number.isSafeInteger(num) || num < 100 || num >= 100000000) {
    return null;
  }

  return num;
}

function isLikelyMetadataLine(line) {
  return /\b(?:telp|tlp|phone|hp|wa|fax|npwp|nik|rek|rekening|kasir|cashier)\b/i.test(line);
}

function extractAmountsFromLine(line) {
  // Strip dates and times so 07/12/2026 or 18:45:00 are never parsed as money
  const scrubbed = line
    .replace(/\b20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*%/g, ' ');

  const matches = scrubbed.match(/(?:(?:rp|kp|8p|idr)\.?\s*)?\d[\d.,]*/gi) || [];
  const results = [];
  for (const m of matches) {
    const hasCurrencyPrefix = /^(?:rp|kp|8p|idr)/i.test(m.trim());
    const val = parseIdrToken(m);
    if (val !== null) {
      results.push({ value: val, hasCurrencyPrefix, raw: m.trim() });
    }
  }
  return results;
}

/**
 * Extracts the transaction total (IDR whole number), prioritizing TOTAL/GRAND TOTAL
 * and avoiding SUBTOTAL, TUNAI/CASH tendered, and KEMBALI/CHANGE lines.
 *
 * @param {string[]} lines
 * @returns {number | null}
 */
export function extractAmount(lines) {
  const hasChangeLine = lines.some((l) => /\b(?:kembali|kembalian|change)\b/i.test(l));
  const candidates = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (isLikelyMetadataLine(line)) {
      continue;
    }

    const amounts = extractAmountsFromLine(line);
    if (amounts.length === 0) {
      continue;
    }

    let score = 0;
    const isSubtotal = /\bsub[\s\-]?t[o0]ta[l1i]\b/i.test(line);
    const isQtyTotal = /\bt[o0]ta[l1i]\s+(?:item|qty|pcs|barang|unit)\b/i.test(line);
    const isChange = /\b(?:kembali|kembalian|change)\b/i.test(line);
    const isCashTendered = /\b(?:tunai|cash|uang\s*tunai)\b/i.test(line);
    const isTaxOrDiscount = /\b(?:ppn|pb1|tax|pajak|diskon|disc|hemat|potongan|voucher)\b/i.test(line);

    if (isChange || isCashTendered || isSubtotal || isQtyTotal || isTaxOrDiscount) {
      score -= 100;
    } else if (
      /\b(?:grand\s*t[o0]ta[l1i]|t[o0]ta[l1i]\s*bayar|t[o0]ta[l1i]\s*belanja|t[o0]ta[l1i]\s*tagihan|t[o0]ta[l1i]\s*transaksi|jumlah\s*bayar|t[o0]ta[l1i]\s*harga|amount\s*due|net\s*t[o0]ta[l1i])\b/i.test(line)
    ) {
      score += 120;
    } else if (/\bt[o0]ta[l1i]\b/i.test(line)) {
      score += 100;
    } else if (/\b(?:harga\s*jual|nominal)\b/i.test(line)) {
      score += 75;
    } else if (
      /\b(?:qris|debit|kredit|credit|transfer|e-wallet|gopay|ovo|dana|shopeepay|tagihan)\b/i.test(line)
    ) {
      score += 55;
    } else if (/\bbayar\b/i.test(line)) {
      score += hasChangeLine ? -50 : 25;
    }

    // Take the rightmost plausible number on the line (e.g., "TOTAL 3 ITEM   42.500")
    const picked = amounts[amounts.length - 1];
    if (picked.hasCurrencyPrefix) {
      score += 15;
    }
    if (picked.value >= 1000) {
      score += 5;
    }
    // Slight preference for lower half of receipt on ties
    score += Math.floor((idx / Math.max(1, lines.length)) * 5);

    candidates.push({
      value: picked.value,
      score,
      index: idx,
      hasFormattedSeparator: /[.,]\d{3}\b/.test(picked.raw) || picked.hasCurrencyPrefix
    });
  }

  const strong = candidates.filter((c) => c.score >= 20);
  if (strong.length > 0) {
    strong.sort((a, b) => b.score - a.score || b.index - a.index);
    return strong[0].value;
  }

  // Fallback: formatted currency/thousands number >= 1000 from non-penalized lines
  const neutral = candidates.filter(
    (c) => c.score >= 0 && (c.hasFormattedSeparator || c.value >= 1000)
  );
  if (neutral.length > 0) {
    neutral.sort((a, b) => b.score - a.score || b.index - a.index);
    return neutral[0].value;
  }

  return null;
}

const MERCHANT_SKIP_RE =
  /^(?:selamat\s+datang|welcome|terima\s+kasih|thank\s+you|struk|receipt|nota|bon|kasir|cashier|operator|npwp|jl\.?|jalan|ruko|gedung|mall|plaza|lantai|lt\.?|kec\.?|kab\.?|telp|tlp|hp|wa|fax|ig\b|www\.|http)/i;

/**
 * Extracts likely merchant/store name from the top lines, skipping stylized noise and address lines.
 *
 * @param {string[]} lines
 * @returns {string}
 */
export function extractMerchant(lines) {
  const topLines = lines.slice(0, 7);

  for (const rawLine of topLines) {
    const line = rawLine.replace(/\s{2,}/g, ' ').trim();
    if (line.length < 3 || line.length > 80) {
      continue;
    }
    if (!/[A-Za-z]{2,}/.test(line)) {
      continue;
    }
    if (MERCHANT_SKIP_RE.test(line)) {
      continue;
    }
    if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(line) || /^20\d{2}[-/.]\d{2}[-/.]\d{2}/.test(line)) {
      continue;
    }

    // Require reasonable ratio of alphanumeric characters to ignore mangled logo symbols
    const alnumCount = (line.match(/[A-Za-z0-9]/g) || []).length;
    if (alnumCount / line.length < 0.5) {
      continue;
    }

    // Clean leading/trailing non-alphanumeric stray OCR artifacts
    const cleaned = line.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.)]+$/g, '').trim();
    if (cleaned.length >= 3) {
      return cleaned;
    }
  }

  return '';
}

/**
 * Extracts receipt/invoice/transaction ID if present.
 *
 * @param {string[]} lines
 * @returns {string}
 */
export function extractReceiptId(lines) {
  const idPatterns = [
    /\b((?:inv(?:oice)?|trx|ref|ord|bon|struk)[-/][A-Z0-9][A-Z0-9\-_/]{2,31})/i,
    /\b(?:inv(?:oice)?|trx|transaksi|struk|receipt|ref(?:erence)?|order|bill|bon)\s*(?:no\.?|id|#)?\s*[:#.\s]+\s*([A-Z0-9][A-Z0-9\-_/]{3,31})/i,
    /\bno\.?\s*(?:struk|nota|bon|trx|inv|ref|transaksi|order)\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-_/]{3,31})/i,
    /\bno\s*[:#.]\s*([A-Z0-9][A-Z0-9\-_/]{4,31})/i
  ];

  for (const line of lines) {
    if (/\b(?:telp|tlp|hp|wa|fax|npwp)\b/i.test(line)) {
      continue;
    }
    for (const pattern of idPatterns) {
      const match = pattern.exec(line);
      if (!match) {
        continue;
      }
      const token = match[1].replace(/^[.\-_:]+|[.\-_:]+$/g, '');
      // Must contain at least one digit and not be a plain date or mobile phone number
      if (!/\d/.test(token)) {
        continue;
      }
      if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(token) || /^20\d{2}[-/.]\d{2}[-/.]\d{2}$/.test(token)) {
        continue;
      }
      if (/^(?:08\d{7,}|628\d{7,})$/.test(token.replace(/\D/g, ''))) {
        continue;
      }
      return token;
    }
  }

  return '';
}

/**
 * Suggests up to 3 short item descriptions from itemized receipt lines.
 *
 * @param {string[]} lines
 * @returns {string}
 */
export function extractNotes(lines) {
  const joined = extractItems(lines)
    .slice(0, 3)
    .map((item) => item.name)
    .join(', ');
  return joined.length > 100 ? joined.slice(0, 97).trim() + '...' : joined;
}

/**
 * Extracts item names and their line prices from receipt rows.
 *
 * @param {string[]} lines
 * @returns {{ name: string, amount: number }[]}
 */
export function extractItems(lines) {
  const stopLineRe =
    /\b(?:grand\s*t[o0]ta[l1i]|sub[\s\-]?t[o0]ta[l1i]|t[o0]ta[l1i]|harga\s*jual|nominal|tunai|cash|bayar|kembali|change|ppn|pb1|tax|diskon|disc|qris|debit|kredit|terima\s+kasih|thank\s+you)\b/i;

  const items = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (stopLineRe.test(line) || isLikelyMetadataLine(line) || MERCHANT_SKIP_RE.test(line)) {
      continue;
    }

    const itemMatch =
      /^(?:\d+\s*[xX*]\s*)?([A-Za-z][A-Za-z0-9\s/&+.-]{1,45}?)\s+(?:rp\.?\s*)?(\d[\d.,]*)\s*$/i.exec(line);
    if (!itemMatch) {
      continue;
    }

    const name = itemMatch[1].replace(/\s{2,}/g, ' ').trim();
    const amount = parseIdrToken(itemMatch[2]);
    if (name.length >= 3 && amount !== null && !items.some((item) => item.name === name)) {
      items.push({ name, amount });
    }
  }

  return items;
}

/**
 * Pure heuristic Indonesian/standard receipt parser.
 *
 * @param {string} rawText
 * @param {{ fallbackDate?: string }} [options]
 * @returns {{ date: string, time: string, merchant: string, amount: number | null, receiptId: string, notes: string, items: { name: string, amount: number }[] }}
 */
export function parseReceiptText(rawText, options = {}) {
  const fallbackDate = options.fallbackDate || '';
  const normalizedText = typeof rawText === 'string' ? rawText : '';
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      date: fallbackDate,
      time: '',
      merchant: '',
      amount: null,
      receiptId: '',
      notes: '',
      items: []
    };
  }

  return {
    date: extractDate(lines, fallbackDate),
    time: extractTime(lines),
    merchant: extractMerchant(lines),
    amount: extractAmount(lines),
    receiptId: extractReceiptId(lines),
    notes: extractNotes(lines),
    items: extractItems(lines)
  };
}
