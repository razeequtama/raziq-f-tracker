var DEFAULT_SHEET_NAME = 'Expenses';
var ITEMS_SHEET_NAME = 'Receipt Items';
var LOCK_TIMEOUT_MS = 10000;
var LEGACY_HEADERS = [
  'Submitted At',
  'Receipt Date',
  'Merchant',
  'Amount (IDR)',
  'Receipt / Trx ID',
  'Notes / Items',
  'Submission ID'
];
var LEGACY_TIME_HEADERS = [
  'Submitted At',
  'Receipt Date',
  'Receipt Time',
  'Merchant',
  'Amount (IDR)',
  'Receipt / Trx ID',
  'Notes / Items',
  'Submission ID'
];
var HEADERS = [
  'Submitted At',
  'Receipt Date',
  'Receipt Time',
  'Merchant',
  'Amount (IDR)',
  'Receipt / Trx ID',
  'Notes / Items',
  'Submission ID',
  'Item Name',
  'Item Price (IDR)'
];
var COLUMN_WIDTHS = [160, 115, 90, 200, 130, 170, 260, 150, 260, 150];
var COLUMN_FORMATS = [
  'yyyy-mm-dd hh:mm:ss',
  'yyyy-mm-dd',
  'HH:mm',
  '@',
  '"Rp"#,##0',
  '@',
  '@',
  '@',
  '@',
  '"Rp"#,##0'
];
var ITEM_HEADERS = ['Submission ID', 'Item #', 'Item Name', 'Item Price (IDR)'];

/**
 * Lightweight health endpoint so visiting the Web App URL confirms deployment.
 * Does not expose spreadsheet data or configuration secrets.
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'receipt-tracker-gas',
    status: 'ready'
  });
}

/**
 * Accepts CORS simple-request POST bodies (Content-Type: text/plain;charset=utf-8)
 * containing JSON receipt fields, validates auth and schema, and appends one grouped receipt block.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string' || !e.postData.contents.trim()) {
    return jsonError_('Empty request body');
  }

  var payload;
  try {
    payload = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonError_('Invalid JSON payload');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonError_('JSON payload must be an object');
  }

  var props = PropertiesService.getScriptProperties();
  var expectedToken = props.getProperty('API_TOKEN');
  if (!expectedToken) {
    return jsonError_('Server API_TOKEN is not configured in Script Properties');
  }

  var providedToken = typeof payload.token === 'string' ? payload.token : '';
  if (!constantTimeEquals_(providedToken, expectedToken)) {
    return jsonError_('Invalid token');
  }

  var validated = validatePayload_(payload);
  if (!validated.ok) {
    return jsonError_(validated.error);
  }

  var sheetName = (props.getProperty('SHEET_NAME') || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
  var lock = LockService.getScriptLock();

  try {
    lock.waitLock(LOCK_TIMEOUT_MS);
  } catch (lockErr) {
    return jsonError_('Server busy, please retry');
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return jsonError_('Script must be bound to a Google Spreadsheet');
    }

    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    ensureSheetInitialized_(sheet);

    migrateLegacyItems_(ss, sheet);
    var tz = ss.getSpreadsheetTimeZone();
    var receiptDateObj = parseDateInTimeZone_(validated.data.date, tz);
    var receiptTimeObj = validated.data.time
      ? parseReceiptTimeInTimeZone_(validated.data.date, validated.data.time, tz)
      : '';
    var existingRows = findSubmissionRows_(sheet, validated.data.submissionId);
    var submittedAtObj = new Date();
    var targetRow = reconcileReceiptRows_(sheet, {
      submittedAt: submittedAtObj,
      receiptDateObj,
      receiptTimeObj,
      merchant: validated.data.merchant,
      amount: validated.data.amount,
      receiptId: validated.data.receiptId,
      notes: validated.data.notes,
      submissionId: validated.data.submissionId,
      items: validated.data.items
    });

    return jsonResponse_({
      ok: true,
      row: targetRow,
      duplicate: existingRows.length > 0
    });
  } catch (err) {
    return jsonError_('Failed to write row: ' + (err && err.message ? err.message : String(err)));
  } finally {
    lock.releaseLock();
  }
}

/**
 * Validates and normalizes incoming receipt fields.
 *
 * @param {Object} payload
 * @returns {{ok: boolean, error?: string, data?: Object}}
 */
function validatePayload_(payload) {
  var submissionId = normalizeSingleLine_(payload.submissionId, 128);
  if (!submissionId) {
    return { ok: false, error: 'Missing submissionId' };
  }

  var dateStr = typeof payload.date === 'string' ? payload.date.trim() : '';
  if (!isValidIsoDate_(dateStr)) {
    return { ok: false, error: 'Invalid date; expected YYYY-MM-DD' };
  }

  var timeStr = typeof payload.time === 'string' ? payload.time.trim() : '';
  if (timeStr && !isValidTime_(timeStr)) {
    return { ok: false, error: 'Invalid time; expected HH:mm' };
  }

  var merchantRaw = normalizeSingleLine_(payload.merchant, 200);
  if (!merchantRaw) {
    return { ok: false, error: 'Merchant is required' };
  }

  var amountNum = parsePositiveWholeAmount_(payload.amount);
  if (amountNum === null) {
    return { ok: false, error: 'Amount must be a positive whole number (IDR)' };
  }

  var receiptId = sanitizeCellText_(payload.receiptId, 100);
  var notes = sanitizeCellText_(payload.notes, 500);
  if (payload.items !== undefined && !Array.isArray(payload.items)) {
    return { ok: false, error: 'Items must be an array' };
  }

  var rawItems = payload.items || [];
  if (rawItems.length > 200) {
    return { ok: false, error: 'Too many receipt items' };
  }
  var items = [];
  for (var itemIndex = 0; itemIndex < rawItems.length; itemIndex++) {
    var item = rawItems[itemIndex];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Invalid item at position ' + (itemIndex + 1) };
    }
    var itemName = normalizeSingleLine_(item.name, 200);
    var itemAmount = parsePositiveWholeAmount_(item.amount);
    if (!itemName || itemAmount === null) {
      return { ok: false, error: 'Each item needs a name and positive whole-number price' };
    }
    items.push({
      name: sanitizeCellText_(itemName, 200),
      amount: itemAmount
    });
  }

  return {
    ok: true,
    data: {
      submissionId: sanitizeCellText_(submissionId, 128),
      date: dateStr,
      time: timeStr,
      merchant: sanitizeCellText_(merchantRaw, 200),
      amount: amountNum,
      receiptId: receiptId,
      notes: notes,
      items: items
    }
  };
}

/**
 * Initializes header row, freeze, styling, and column widths when sheet is empty.
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function ensureSheetInitialized_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
    headerRange.setValues([HEADERS]);
    styleHeader_(sheet, headerRange, COLUMN_WIDTHS);
    return;
  }

  var existingHeaders = sheet.getRange(1, 1, 1, LEGACY_HEADERS.length).getValues()[0];
  var existingTimeHeaders = sheet.getRange(1, 1, 1, LEGACY_TIME_HEADERS.length).getValues()[0];
  var currentHeaders = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  if (sameHeaders_(existingHeaders, LEGACY_HEADERS)) {
    sheet.insertColumnAfter(2);
  } else if (!sameHeaders_(existingTimeHeaders, LEGACY_TIME_HEADERS) &&
             !sameHeaders_(currentHeaders, HEADERS)) {
    throw new Error('Expenses sheet headers do not match the supported receipt schema');
  }
  var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
  headerRange.setValues([HEADERS]);
  styleHeader_(sheet, headerRange, COLUMN_WIDTHS);
}

function sameHeaders_(actual, expected) {
  if (!actual || actual.length !== expected.length) {
    return false;
  }
  for (var i = 0; i < expected.length; i++) {
    if (String(actual[i] || '') !== expected[i]) {
      return false;
    }
  }
  return true;
}

function styleHeader_(sheet, headerRange, widths) {
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#F1F5F9');
  headerRange.setFontColor('#0F172A');
  headerRange.setVerticalAlignment('middle');
  if (typeof headerRange.setBorder === 'function' && typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.BorderStyle) {
    headerRange.setBorder(false, false, true, false, false, false, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
  }

  if (typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(1);
  }
  if (typeof sheet.setRowHeight === 'function') {
    sheet.setRowHeight(1, 32);
  }
  if (typeof sheet.setColumnWidth === 'function') {
    for (var i = 0; i < widths.length; i++) {
      sheet.setColumnWidth(i + 1, widths[i]);
    }
  }
}

function reconcileReceiptRows_(sheet, data) {
  var existingRows = findSubmissionRows_(sheet, data.submissionId);
  var oldCount = existingRows.length;
  for (var i = 1; i < existingRows.length; i++) {
    if (existingRows[i] !== existingRows[0] + i) {
      throw new Error('Receipt rows for this Submission ID are not contiguous');
    }
  }

  var rowCount = Math.max(data.items.length, 1);
  var startRow = oldCount ? existingRows[0] : Math.max(sheet.getLastRow() + 1, 2);
  if (oldCount) {
    sheet.getRange(startRow, 1, oldCount, 8).breakApart();
    if (rowCount > oldCount) {
      sheet.insertRowsAfter(startRow + oldCount - 1, rowCount - oldCount);
    } else if (rowCount < oldCount) {
      sheet.deleteRows(startRow + rowCount, oldCount - rowCount);
    }
  }

  var rows = [];
  for (var rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    var item = data.items[rowIndex];
    rows.push([
      rowIndex === 0 ? data.submittedAt : '',
      rowIndex === 0 ? data.receiptDateObj : '',
      rowIndex === 0 ? data.receiptTimeObj : '',
      rowIndex === 0 ? data.merchant : '',
      rowIndex === 0 ? data.amount : '',
      rowIndex === 0 ? data.receiptId : '',
      rowIndex === 0 ? data.notes : '',
      data.submissionId,
      item ? item.name : '',
      item ? item.amount : ''
    ]);
  }

  formatDataRows_(sheet, startRow, rowCount);
  sheet.getRange(startRow, 1, rowCount, HEADERS.length).setValues(rows);
  if (rowCount > 1) {
    for (var column = 1; column <= 8; column++) {
      sheet.getRange(startRow, column, rowCount, 1).mergeVertically();
    }
  }
  return startRow;
}

function migrateLegacyItems_(spreadsheet, expensesSheet) {
  var itemsSheet = spreadsheet.getSheetByName(ITEMS_SHEET_NAME);
  if (!itemsSheet) {
    return;
  }
  if (itemsSheet.getLastRow() < 1 ||
      !sameHeaders_(itemsSheet.getRange(1, 1, 1, ITEM_HEADERS.length).getValues()[0], ITEM_HEADERS)) {
    throw new Error('Receipt Items sheet headers do not match the supported item schema; it was left unchanged');
  }

  var receiptsById = Object.create(null);
  var expensesLastRow = expensesSheet.getLastRow();
  if (expensesLastRow >= 2) {
    var receiptRows = expensesSheet.getRange(2, 1, expensesLastRow - 1, HEADERS.length).getValues();
    for (var receiptIndex = 0; receiptIndex < receiptRows.length; receiptIndex++) {
      var receiptRow = receiptRows[receiptIndex];
      var receiptSubmissionId = String(receiptRow[7] || '');
      if (!receiptSubmissionId || receiptsById[receiptSubmissionId]) {
        continue;
      }
      receiptsById[receiptSubmissionId] = {
        submittedAt: receiptRow[0],
        receiptDateObj: receiptRow[1],
        receiptTimeObj: receiptRow[2],
        merchant: receiptRow[3],
        amount: receiptRow[4],
        receiptId: receiptRow[5],
        notes: receiptRow[6],
        submissionId: receiptSubmissionId,
        items: []
      };
    }
  }

  var itemsById = Object.create(null);
  var itemsLastRow = itemsSheet.getLastRow();
  if (itemsLastRow >= 2) {
    var itemRows = itemsSheet.getRange(2, 1, itemsLastRow - 1, ITEM_HEADERS.length).getValues();
    for (var itemRowIndex = 0; itemRowIndex < itemRows.length; itemRowIndex++) {
      var itemRow = itemRows[itemRowIndex];
      var itemSubmissionId = String(itemRow[0] || '');
      var itemNumber = Number(itemRow[1]);
      var itemName = normalizeSingleLine_(itemRow[2], 200);
      var itemAmount = parsePositiveWholeAmount_(itemRow[3]);
      if (!itemSubmissionId || !receiptsById[itemSubmissionId]) {
        throw new Error('Receipt Items contains an item with no matching Expenses receipt; old tab was left unchanged');
      }
      if (!isFinite(itemNumber) || itemNumber < 1 || Math.floor(itemNumber) !== itemNumber ||
          !itemName || itemAmount === null) {
        throw new Error('Receipt Items contains an invalid item row; old tab was left unchanged');
      }
      if (!itemsById[itemSubmissionId]) {
        itemsById[itemSubmissionId] = Object.create(null);
      }
      if (itemsById[itemSubmissionId][itemNumber]) {
        throw new Error('Receipt Items contains duplicate item numbers; old tab was left unchanged');
      }
      itemsById[itemSubmissionId][itemNumber] = {
        name: sanitizeCellText_(itemName, 200),
        amount: itemAmount
      };
    }
  }

  for (var submissionId in itemsById) {
    var numberedItems = itemsById[submissionId];
    var itemNumbers = Object.keys(numberedItems).map(Number).sort(function(a, b) { return a - b; });
    for (var numberIndex = 0; numberIndex < itemNumbers.length; numberIndex++) {
      receiptsById[submissionId].items.push(numberedItems[itemNumbers[numberIndex]]);
    }
    reconcileReceiptRows_(expensesSheet, receiptsById[submissionId]);
  }

  spreadsheet.deleteSheet(itemsSheet);
}

/**
 * Applies explicit number formats and neutral text styling to a receipt row block,
 * preventing inheritance of header bold/fill or automatic string-to-date coercion.
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} rowNum
 */
function formatDataRows_(sheet, startRow, numRows) {
  var rowRange = sheet.getRange(startRow, 1, numRows, HEADERS.length);
  rowRange.setFontWeight('normal');
  rowRange.setBackground(null);
  rowRange.setFontColor('#0F172A');
  rowRange.setVerticalAlignment('middle');

  for (var col = 1; col <= COLUMN_FORMATS.length; col++) {
    sheet.getRange(startRow, col, numRows, 1).setNumberFormat(COLUMN_FORMATS[col - 1]);
  }
}

/**
 * Finds every row of a receipt block by its Submission ID and merged range in column H.
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {string} submissionId
 * @returns {number[]} 1-based row numbers
 */
function findSubmissionRows_(sheet, submissionId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }

  var submissionIdRange = sheet.getRange(2, 8, lastRow - 1, 1);
  var values = submissionIdRange.getValues();
  var mergedRanges = submissionIdRange.getMergedRanges();
  var mergedRowsByStart = Object.create(null);
  var rowsByNumber = Object.create(null);

  for (var rangeIndex = 0; rangeIndex < mergedRanges.length; rangeIndex++) {
    var mergedRange = mergedRanges[rangeIndex];
    if (mergedRange.getColumn() === 8 && mergedRange.getNumColumns() === 1) {
      mergedRowsByStart[mergedRange.getRow()] = mergedRange.getNumRows();
    }
  }

  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '') === submissionId) {
      var rowNumber = i + 2;
      rowsByNumber[rowNumber] = true;
      var mergedRowCount = mergedRowsByStart[rowNumber] || 1;
      for (var rowOffset = 1; rowOffset < mergedRowCount; rowOffset++) {
        var mergedRow = rowNumber + rowOffset;
        rowsByNumber[mergedRow] = true;
      }
    }
  }

  return Object.keys(rowsByNumber).map(Number).sort(function(a, b) { return a - b; });
}

/**
 * Checks YYYY-MM-DD format and calendar validity (e.g. rejects 2026-02-30).
 *
 * @param {string} dateStr
 * @returns {boolean}
 */
function isValidIsoDate_(dateStr) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    return false;
  }

  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  var check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Parses a validated YYYY-MM-DD string into a Date in the spreadsheet's timezone.
 *
 * @param {string} dateStr
 * @param {string} timeZone
 * @returns {Date}
 */
function parseDateInTimeZone_(dateStr, timeZone) {
  if (typeof Utilities !== 'undefined' && typeof Utilities.parseDate === 'function') {
    return Utilities.parseDate(dateStr, timeZone || 'UTC', 'yyyy-MM-dd');
  }
  var parts = dateStr.split('-');
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function parseReceiptTimeInTimeZone_(dateStr, timeStr, timeZone) {
  return Utilities.parseDate(dateStr + ' ' + timeStr, timeZone || 'UTC', 'yyyy-MM-dd HH:mm');
}

function isValidTime_(timeStr) {
  var match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr);
  return Boolean(match);
}

/**
 * Parses a positive whole-number IDR amount; rejects booleans, blanks, decimals, and <= 0.
 *
 * @param {*} value
 * @returns {number|null}
 */
function parsePositiveWholeAmount_(value) {
  if (typeof value === 'boolean' || value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    var trimmed = value.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) {
      return null;
    }
    value = Number(trimmed);
  }
  if (typeof value !== 'number' || !isFinite(value) || Math.floor(value) !== value) {
    return null;
  }
  if (value <= 0 || value > 9007199254740991) {
    return null;
  }
  return value;
}

/**
 * Collapses control whitespace to single spaces, trims, and truncates to maxLen.
 * Returns "" for null/undefined/non-string/non-number values.
 *
 * @param {*} value
 * @param {number} maxLen
 * @returns {string}
 */
function normalizeSingleLine_(value, maxLen) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '';
  }
  var str = String(value).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (maxLen && str.length > maxLen) {
    str = str.slice(0, maxLen).trim();
  }
  return str;
}

/**
 * Normalizes text and prefixes spreadsheet formula triggers (=, +, -, @, tab, cr)
 * with a leading apostrophe so Google Sheets stores them strictly as literal text.
 *
 * @param {*} value
 * @param {number} maxLen
 * @returns {string}
 */
function sanitizeCellText_(value, maxLen) {
  var raw = value === null || value === undefined ? '' : (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  var startsWithControlFormula = /^[\t\r]/.test(raw);
  var cleaned = normalizeSingleLine_(raw, maxLen);
  if (!cleaned) {
    return '';
  }
  if (startsWithControlFormula || /^[=+\-@]/.test(cleaned)) {
    return "'" + cleaned;
  }
  return cleaned;
}

/**
 * Constant-time string comparison for shared token verification.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function constantTimeEquals_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  var lenA = a.length;
  var lenB = b.length;
  var maxLen = Math.max(lenA, lenB);
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < lenA ? a.charCodeAt(i) : 0;
    var cb = i < lenB ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0 && lenA > 0;
}

/**
 * Serializes a JSON error payload.
 *
 * @param {string} message
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function jsonError_(message) {
  return jsonResponse_({
    ok: false,
    error: String(message || 'Unknown error')
  });
}

/**
 * Serializes an arbitrary object into a GAS JSON TextOutput.
 *
 * @param {Object} obj
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
