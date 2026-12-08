import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { types } from 'node:util';
import vm from 'node:vm';

const CODE_GS_PATH = path.resolve('gas/Code.gs');
const codeSource = fs.readFileSync(CODE_GS_PATH, 'utf8');

function createMockGasEnv({ apiToken = 'secret-token-123', sheetName = 'Expenses', preExistingSheets = {} } = {}) {
  const sheets = new Map();

  function makeSheet(name, initialRows = []) {
    const grid = initialRows.map((row) => [...row]);
    const formats = {};
    const formatAppliedBeforeSetValues = {};
    const styles = {};
    const merges = [];
    let frozenRows = 0;
    const colWidths = {};
    const rowHeights = {};

    function ensureCell(rowIndex, colIndex) {
      while (grid.length <= rowIndex) grid.push([]);
      while (grid[rowIndex].length <= colIndex) grid[rowIndex].push('');
    }

    return {
      name,
      getLastRow() {
        return grid.length;
      },
      insertColumnAfter(column) {
        for (const row of grid) row.splice(column, 0, '');
      },
      insertRowsAfter(rowNum, howMany) {
        grid.splice(rowNum, 0, ...Array.from({ length: howMany }, () => []));
        for (const merge of merges) {
          if (merge.startRow > rowNum) merge.startRow += howMany;
        }
      },
      deleteRow(rowNum) {
        grid.splice(rowNum - 1, 1);
      },
      deleteRows(startRow, howMany) {
        grid.splice(startRow - 1, howMany);
        for (let i = merges.length - 1; i >= 0; i--) {
          const merge = merges[i];
          const endRow = merge.startRow + merge.numRows - 1;
          if (merge.startRow >= startRow && endRow < startRow + howMany) {
            merges.splice(i, 1);
          } else if (merge.startRow >= startRow + howMany) {
            merge.startRow -= howMany;
          }
        }
      },
      setFrozenRows(count) {
        frozenRows = count;
      },
      setRowHeight(row, height) {
        rowHeights[row] = height;
      },
      setColumnWidth(col, width) {
        colWidths[col] = width;
      },
      getRange(startRow, startCol, numRows = 1, numCols = 1) {
        return {
          setValues(values) {
            for (let r = 0; r < numRows; r++) {
              for (let c = 0; c < numCols; c++) {
                const key = `${startRow + r}:${startCol + c}`;
                formatAppliedBeforeSetValues[key] = formats[key] || null;
                ensureCell(startRow - 1 + r, startCol - 1 + c);
                grid[startRow - 1 + r][startCol - 1 + c] = values[r][c];
              }
            }
          },
          getValues() {
            return Array.from({ length: numRows }, (_unused, r) =>
              Array.from({ length: numCols }, (_unusedCell, c) => {
                const row = grid[startRow - 1 + r] || [];
                return row[startCol - 1 + c] ?? '';
              })
            );
          },
          setNumberFormat(format) {
            for (let r = 0; r < numRows; r++) {
              for (let c = 0; c < numCols; c++) {
                formats[`${startRow + r}:${startCol + c}`] = format;
              }
            }
          },
          setFontWeight(value) {
            styles[`weight:${startRow}:${numRows}`] = value;
          },
          setBackground(value) {
            styles[`bg:${startRow}:${numRows}`] = value;
          },
          setFontColor(value) {
            styles[`color:${startRow}:${numRows}`] = value;
          },
          setVerticalAlignment(value) {
            styles[`valign:${startRow}:${numRows}`] = value;
          },
          setBorder(top, left, bottom, right, vertical, horizontal, color, style) {
            styles[`border:${startRow}:${numRows}`] = { top, left, bottom, right, color, style };
          },
          mergeVertically() {
            for (let rowOffset = 1; rowOffset < numRows; rowOffset++) {
              ensureCell(startRow - 1 + rowOffset, startCol - 1);
              grid[startRow - 1 + rowOffset][startCol - 1] = '';
            }
            merges.push({ startRow, startCol, numRows, numCols: 1 });
          },
          getMergedRanges() {
            return merges
              .filter((merge) => merge.startRow <= startRow + numRows - 1 &&
                merge.startRow + merge.numRows - 1 >= startRow &&
                merge.startCol >= startCol && merge.startCol + merge.numCols - 1 < startCol + numCols)
              .map((merge) => ({
                getRow: () => merge.startRow,
                getNumRows: () => merge.numRows,
                getColumn: () => merge.startCol,
                getNumColumns: () => merge.numCols
              }));
          },
          breakApart() {
            for (let i = merges.length - 1; i >= 0; i--) {
              const merge = merges[i];
              const rowOverlap = merge.startRow <= startRow + numRows - 1 &&
                merge.startRow + merge.numRows - 1 >= startRow;
              const colOverlap = merge.startCol >= startCol && merge.startCol < startCol + numCols;
              if (rowOverlap && colOverlap) merges.splice(i, 1);
            }
          }
        };
      },
      _inspect() {
        return { grid, formats, formatAppliedBeforeSetValues, styles, merges, frozenRows, colWidths, rowHeights };
      }
    };
  }

  for (const [name, rows] of Object.entries(preExistingSheets)) {
    sheets.set(name, makeSheet(name, rows));
  }

  const properties = new Map();
  if (apiToken !== null) properties.set('API_TOKEN', apiToken);
  if (sheetName !== null) properties.set('SHEET_NAME', sheetName);
  let lockAcquiredCount = 0;
  let lockReleasedCount = 0;

  const sandbox = {
    PropertiesService: {
      getScriptProperties() {
        return { getProperty: (key) => (properties.has(key) ? properties.get(key) : null) };
      }
    },
    LockService: {
      getScriptLock() {
        return {
          waitLock() {
            lockAcquiredCount++;
          },
          releaseLock() {
            lockReleasedCount++;
          }
        };
      }
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet() {
        return {
          getSpreadsheetTimeZone: () => 'Asia/Jakarta',
          getSheetByName: (name) => sheets.get(name) || null,
          insertSheet(name) {
            const sheet = makeSheet(name);
            sheets.set(name, sheet);
            return sheet;
          },
          deleteSheet(sheet) {
            sheets.delete(sheet.name);
          }
        };
      }
    },
    Utilities: {
      parseDate(value, _timeZone, format) {
        const parts = value.match(/\d+/g).map(Number);
        const [year, month, day] = parts;
        const hour = format.includes('HH') ? parts[3] : 0;
        const minute = format.includes('HH') ? parts[4] : 0;
        return new Date(Date.UTC(year, month - 1, day, hour, minute));
      }
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput(text) {
        return {
          setMimeType() {
            return this;
          },
          getContent: () => text,
          getMimeType: () => 'JSON'
        };
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(codeSource, sandbox);

  return {
    doGet() {
      return JSON.parse(sandbox.doGet().getContent());
    },
    doPostRaw(contents) {
      const output = sandbox.doPost({ postData: { contents } });
      assert.equal(output.getMimeType(), 'JSON');
      return JSON.parse(output.getContent());
    },
    doPostJson(payload) {
      return this.doPostRaw(JSON.stringify(payload));
    },
    getSheet(name = 'Expenses') {
      return sheets.get(name);
    },
    getLockStats() {
      return { lockAcquiredCount, lockReleasedCount };
    }
  };
}

test('doGet returns ready status without exposing secrets', () => {
  assert.deepEqual(createMockGasEnv().doGet(), {
    ok: true,
    service: 'receipt-tracker-gas',
    status: 'ready'
  });
});

test('doPost writes receipt date, time, and item rows in one merged receipt block', () => {
  const env = createMockGasEnv();
  const response = env.doPostJson({
    token: 'secret-token-123',
    submissionId: 'uuid-1',
    date: '2026-12-07',
    time: '18:45',
    merchant: '  Indomaret   Sudirman\nJakarta  ',
    amount: 42500,
    receiptId: 'INV-20261207-019',
    notes: 'Kopi,\nroti tawar',
    items: [
      { name: 'Kopi Kenangan', amount: 18000 },
      { name: 'Roti Tawar', amount: 24500 }
    ]
  });

  assert.deepEqual(response, { ok: true, row: 2, duplicate: false });
  const expenses = env.getSheet()._inspect();
  assert.equal(expenses.frozenRows, 1);
  assert.deepEqual(expenses.grid[0], [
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
  ]);
  const row = expenses.grid[1];
  assert.ok(types.isDate(row[0]));
  assert.equal(row[1].toISOString().slice(0, 10), '2026-12-07');
  assert.equal(row[2].toISOString(), '2026-12-07T18:45:00.000Z');
  assert.equal(row[3], 'Indomaret Sudirman Jakarta');
  assert.equal(row[4], 42500);
  assert.equal(row[5], 'INV-20261207-019');
  assert.equal(row[6], 'Kopi, roti tawar');
  assert.equal(row[7], 'uuid-1');
  assert.equal(row[8], 'Kopi Kenangan');
  assert.equal(row[9], 18000);
  assert.deepEqual(expenses.grid[2], ['', '', '', '', '', '', '', '', 'Roti Tawar', 24500]);
  assert.deepEqual(
    ['yyyy-mm-dd hh:mm:ss', 'yyyy-mm-dd', 'HH:mm', '@', '"Rp"#,##0', '@', '@', '@', '@', '"Rp"#,##0'],
    Array.from({ length: 10 }, (_unused, i) => expenses.formats[`2:${i + 1}`])
  );
  assert.equal(expenses.formatAppliedBeforeSetValues['2:5'], '"Rp"#,##0');
  assert.equal(env.getSheet('Receipt Items'), undefined);
  assert.deepEqual(expenses.merges, Array.from({ length: 8 }, (_unused, index) => ({
    startRow: 2,
    startCol: index + 1,
    numRows: 2,
    numCols: 1
  })));
  assert.deepEqual(env.getLockStats(), { lockAcquiredCount: 1, lockReleasedCount: 1 });
});

test('retries refresh Submitted At and reconcile rows without duplicating the receipt', async () => {
  const env = createMockGasEnv();
  const payload = {
    token: 'secret-token-123',
    submissionId: 'uuid-items',
    date: '2026-12-07',
    merchant: 'Toko',
    amount: 30000,
    items: [
      { name: 'Kopi', amount: 18000 },
      { name: 'Roti', amount: 12000 }
    ]
  };
  assert.deepEqual(env.doPostJson(payload), { ok: true, row: 2, duplicate: false });

  const firstSubmittedAt = env.getSheet()._inspect().grid[1][0];
  await new Promise((resolve) => setTimeout(resolve, 20));
  payload.merchant = 'Toko updated';
  payload.amount = 31000;
  payload.items = [{ name: 'Kopi edited', amount: 19000 }];
  assert.deepEqual(env.doPostJson(payload), { ok: true, row: 2, duplicate: true });
  const sheet = env.getSheet()._inspect();
  assert.equal(sheet.grid.length, 2);
  assert.ok(sheet.grid[1][0].getTime() > firstSubmittedAt.getTime());
  assert.equal(sheet.grid[1][3], 'Toko updated');
  assert.equal(sheet.grid[1][4], 31000);
  assert.equal(sheet.grid[1][8], 'Kopi edited');
  assert.equal(sheet.grid[1][9], 19000);
  assert.equal(sheet.merges.length, 0);
});

test('retry grows the existing receipt block when additional items are added', () => {
  const env = createMockGasEnv();
  const payload = {
    token: 'secret-token-123',
    submissionId: 'uuid-grow',
    date: '2026-12-07',
    merchant: 'Toko',
    amount: 6000,
    items: [{ name: 'Tea', amount: 6000 }]
  };
  assert.deepEqual(env.doPostJson(payload), { ok: true, row: 2, duplicate: false });

  payload.items = [
    { name: 'Tea', amount: 3000 },
    { name: 'Cake', amount: 2000 },
    { name: 'Water', amount: 1000 }
  ];
  assert.deepEqual(env.doPostJson(payload), { ok: true, row: 2, duplicate: true });

  const sheet = env.getSheet()._inspect();
  assert.equal(sheet.grid.length, 4);
  assert.deepEqual(sheet.grid.slice(1).map((row) => [row[7], row[8], row[9]]), [
    ['uuid-grow', 'Tea', 3000],
    ['', 'Cake', 2000],
    ['', 'Water', 1000]
  ]);
  assert.equal(sheet.merges.length, 8);
  assert.ok(sheet.merges.every((merge) => merge.startRow === 2 && merge.numRows === 3));
});

test('migrates the existing seven-column Expenses schema without losing data', () => {
  const oldHeaders = [
    'Submitted At',
    'Receipt Date',
    'Merchant',
    'Amount (IDR)',
    'Receipt / Trx ID',
    'Notes / Items',
    'Submission ID'
  ];
  const env = createMockGasEnv({
    preExistingSheets: {
      Expenses: [
        oldHeaders,
        [new Date(), new Date(Date.UTC(2026, 11, 6)), 'Old Store', 5000, '', '', 'old-id']
      ]
    }
  });

  assert.deepEqual(
    env.doPostJson({
      token: 'secret-token-123',
      submissionId: 'new-id',
      date: '2026-12-07',
      merchant: 'New Store',
      amount: 7000
    }),
    { ok: true, row: 3, duplicate: false }
  );
  const rows = env.getSheet()._inspect().grid;
  assert.equal(rows[0][2], 'Receipt Time');
  assert.deepEqual(rows[1].slice(0, 8), [
    rows[1][0],
    rows[1][1],
    '',
    'Old Store',
    5000,
    '',
    '',
    'old-id'
  ]);
  assert.equal(rows[1][8] ?? '', '');
  assert.equal(rows[1][9] ?? '', '');
});

test('escapes formula-triggering text and uses empty strings for missing optional fields', () => {
  const env = createMockGasEnv();
  assert.deepEqual(
    env.doPostJson({
      token: 'secret-token-123',
      submissionId: 'uuid-formula',
      date: '2026-12-07',
      merchant: '=1+1',
      amount: 10000,
      notes: '@SUM(A1:A2)',
      items: [{ name: '=2+2', amount: 10000 }]
    }),
    { ok: true, row: 2, duplicate: false }
  );
  const row = env.getSheet()._inspect().grid[1];
  assert.equal(row[3], "'=1+1");
  assert.equal(row[2], '');
  assert.equal(row[5], '');
  assert.equal(row[6], "'@SUM(A1:A2)");
  assert.equal(row[8], "'=2+2");
});

test('migrates existing Receipt Items into Expenses before deleting the old tab', () => {
  const headers = [
    'Submitted At',
    'Receipt Date',
    'Receipt Time',
    'Merchant',
    'Amount (IDR)',
    'Receipt / Trx ID',
    'Notes / Items',
    'Submission ID'
  ];
  const submittedAt = new Date();
  const receiptDate = new Date(Date.UTC(2026, 11, 6));
  const env = createMockGasEnv({
    preExistingSheets: {
      Expenses: [
        headers,
        [submittedAt, receiptDate, '', 'Legacy Store', 12000, '', '', 'legacy-id']
      ],
      'Receipt Items': [
        ['Submission ID', 'Item #', 'Item Name', 'Item Price (IDR)'],
        ['legacy-id', 1, 'Coffee', 5000],
        ['legacy-id', 2, 'Bread', 7000]
      ]
    }
  });

  assert.deepEqual(
    env.doPostJson({
      token: 'secret-token-123',
      submissionId: 'new-id',
      date: '2026-12-07',
      merchant: 'New Store',
      amount: 9000
    }),
    { ok: true, row: 4, duplicate: false }
  );
  const rows = env.getSheet()._inspect().grid;
  assert.deepEqual(rows[1], [submittedAt, receiptDate, '', 'Legacy Store', 12000, '', '', 'legacy-id', 'Coffee', 5000]);
  assert.deepEqual(rows[2], ['', '', '', '', '', '', '', '', 'Bread', 7000]);
  assert.equal(rows[3][7], 'new-id');
  assert.equal(env.getSheet('Receipt Items'), undefined);
});

test('keeps the legacy item tab when it contains an orphaned item', () => {
  const env = createMockGasEnv({
    preExistingSheets: {
      'Receipt Items': [
        ['Submission ID', 'Item #', 'Item Name', 'Item Price (IDR)'],
        ['missing-receipt', 1, 'Orphan', 1000]
      ]
    }
  });
  const response = env.doPostJson({
    token: 'secret-token-123',
    submissionId: 'new-id',
    date: '2026-12-07',
    merchant: 'New Store',
    amount: 1000
  });
  assert.equal(response.ok, false);
  assert.match(response.error, /no matching Expenses receipt/);
  assert.ok(env.getSheet('Receipt Items'));
});

test('rejects invalid credentials, dates, times, amounts, and item rows', () => {
  const env = createMockGasEnv();
  const valid = {
    token: 'secret-token-123',
    submissionId: '1',
    date: '2026-12-07',
    merchant: 'Toko',
    amount: 1000
  };
  assert.deepEqual(env.doPostRaw(''), { ok: false, error: 'Empty request body' });
  assert.deepEqual(env.doPostRaw('{bad json'), { ok: false, error: 'Invalid JSON payload' });
  assert.deepEqual(env.doPostJson({ ...valid, token: 'wrong' }), { ok: false, error: 'Invalid token' });
  assert.deepEqual(
    env.doPostJson({ ...valid, date: '2026-02-30' }),
    { ok: false, error: 'Invalid date; expected YYYY-MM-DD' }
  );
  assert.deepEqual(
    env.doPostJson({ ...valid, time: '25:30' }),
    { ok: false, error: 'Invalid time; expected HH:mm' }
  );
  assert.deepEqual(
    env.doPostJson({ ...valid, amount: 12.5 }),
    { ok: false, error: 'Amount must be a positive whole number (IDR)' }
  );
  assert.deepEqual(
    env.doPostJson({ ...valid, items: [{ name: 'Kopi', amount: -1 }] }),
    { ok: false, error: 'Each item needs a name and positive whole-number price' }
  );
  assert.equal(env.getSheet(), undefined);
});

test('fails closed when the API_TOKEN script property is missing', () => {
  const env = createMockGasEnv({ apiToken: null });
  assert.deepEqual(
    env.doPostJson({
      token: 'anything',
      submissionId: '1',
      date: '2026-12-07',
      merchant: 'Toko',
      amount: 5000
    }),
    { ok: false, error: 'Server API_TOKEN is not configured in Script Properties' }
  );
});
