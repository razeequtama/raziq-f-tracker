import { createOcrClient } from './ocr.js';
import { parseReceiptText } from './parser.js';
import { loadResizedReceiptCanvas, renderPreprocessedVariant } from './preprocess.js';
import {
  createSubmissionId,
  parseWholeIdrAmount,
  pingSheetsEndpoint,
  submitExpenseToSheets,
  validateExpenseDraft
} from './sheets.js';

export const CONFIG_STORAGE_KEY = 'receiptTracker.config.v1';

/**
 * Validates that a candidate URL uses http(s) and returns normalized string or null.
 *
 * @param {string} rawUrl
 * @returns {string|null}
 */
export function normalizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates user-supplied GAS Web App URL and shared API token.
 *
 * @param {{ url?: string, token?: string }} rawConfig
 * @returns {{ ok: boolean, error?: string, config?: { url: string, token: string } }}
 */
export function validateConfig(rawConfig) {
  const url = normalizeHttpUrl(rawConfig?.url ?? '');
  if (!url) {
    return { ok: false, error: 'Please enter a valid https:// Apps Script Web App URL.' };
  }
  const token = typeof rawConfig?.token === 'string' ? rawConfig.token.trim() : '';
  if (!token) {
    return { ok: false, error: 'Please enter your API Token.' };
  }
  return { ok: true, config: { url, token } };
}

/**
 * Parses one-time #url=...&token=... bookmark fragments safely without throwing.
 *
 * @param {string} hashStr
 * @returns {{ hasParams: boolean, ok: boolean, error?: string, config?: { url: string, token: string } }}
 */
export function parseConfigFromHash(hashStr) {
  if (typeof hashStr !== 'string') {
    return { hasParams: false, ok: false };
  }
  const cleaned = hashStr.replace(/^#+\??/, '').trim();
  if (!cleaned) {
    return { hasParams: false, ok: false };
  }

  let params;
  try {
    params = new URLSearchParams(cleaned);
  } catch {
    return { hasParams: true, ok: false, error: 'Malformed setup link parameters.' };
  }

  if (!params.has('url') && !params.has('token')) {
    return { hasParams: false, ok: false };
  }

  const validated = validateConfig({
    url: params.get('url') ?? '',
    token: params.get('token') ?? ''
  });

  if (!validated.ok) {
    return { hasParams: true, ok: false, error: validated.error };
  }

  return { hasParams: true, ok: true, config: validated.config };
}

/**
 * Reads saved configuration from a Storage-compatible object (defaults to localStorage).
 *
 * @param {Storage} [storage]
 * @returns {{ url: string, token: string } | null}
 */
export function loadConfig(storage = globalThis.localStorage) {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    const validated = validateConfig(parsed);
    return validated.ok ? validated.config : null;
  } catch {
    return null;
  }
}

/**
 * Persists validated configuration to localStorage.
 *
 * @param {{ url: string, token: string }} config
 * @param {Storage} [storage]
 */
export function saveConfig(config, storage = globalThis.localStorage) {
  const validated = validateConfig(config);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  storage?.setItem(CONFIG_STORAGE_KEY, JSON.stringify(validated.config));
  return validated.config;
}

/**
 * Removes saved configuration from localStorage.
 *
 * @param {Storage} [storage]
 */
export function clearConfig(storage = globalThis.localStorage) {
  storage?.removeItem(CONFIG_STORAGE_KEY);
}

/**
 * Formats an integer IDR amount for display next to the amount input.
 *
 * @param {string|number} rawValue
 * @returns {string}
 */
export function formatIdrPreview(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) {
    return 'Rp 0';
  }
  const parsed = parseWholeIdrAmount(trimmed);
  if (parsed === null) {
    return 'Invalid amount';
  }
  return 'Rp ' + parsed.toLocaleString('id-ID');
}

function initApp() {
  const els = {
    settingsToggle: document.getElementById('settings-toggle'),
    settingsPanel: document.getElementById('settings-panel'),
    settingsForm: document.getElementById('settings-form'),
    configUrl: document.getElementById('config-url'),
    configToken: document.getElementById('config-token'),
    checkConfigBtn: document.getElementById('check-config-btn'),
    clearConfigBtn: document.getElementById('clear-config-btn'),
    configBadge: document.getElementById('config-badge'),
    statusBanner: document.getElementById('status-banner'),
    cameraInput: document.getElementById('camera-input'),
    receiptInput: document.getElementById('receipt-input'),
    preprocessContrast: document.getElementById('preprocess-contrast'),
    fieldDate: document.getElementById('field-date'),
    fieldTime: document.getElementById('field-time'),
    fieldMerchant: document.getElementById('field-merchant'),
    fieldAmount: document.getElementById('field-amount'),
    amountPreview: document.getElementById('amount-preview'),
    fieldReceiptId: document.getElementById('field-receipt-id'),
    fieldNotes: document.getElementById('field-notes'),
    expenseForm: document.getElementById('expense-form'),
    saveBtn: document.getElementById('save-btn'),
    resetBtn: document.getElementById('reset-btn'),
    rawOcrText: document.getElementById('raw-ocr-text'),
    previewContainer: document.getElementById('preview-container'),
    previewImage: document.getElementById('preview-image'),
    previewMeta: document.getElementById('preview-meta'),
    ocrStatus: document.getElementById('ocr-status'),
    ocrStatusText: document.getElementById('ocr-status-text'),
    ocrProgress: document.getElementById('ocr-progress'),
    ocrCancelBtn: document.getElementById('ocr-cancel-btn'),
    reviewItemsBtn: document.getElementById('review-items-btn'),
    itemsSummary: document.getElementById('items-summary'),
    itemsDialog: document.getElementById('items-dialog'),
    itemsTableBody: document.getElementById('items-table-body'),
    itemsTotal: document.getElementById('items-total'),
    addItemBtn: document.getElementById('add-item-btn'),
    confirmItemsBtn: document.getElementById('confirm-items-btn')
  };

  const ocrClient = createOcrClient();
  const dirtyFields = new Set();
  let activeItems = [];
  let activeReceiptSource = null;
  let activePreviewUrl = null;
  let activePreprocessed = null;
  let imageLoadSeq = 0;
  let activeSubmissionId = createSubmissionId();
  let isSubmitting = false;
  let isDraftSaved = false;
  let hasSubmissionAttempt = false;

  function revokeActivePreviewUrl() {
    if (activePreviewUrl) {
      URL.revokeObjectURL(activePreviewUrl);
      activePreviewUrl = null;
    }
  }

  function clearPreview() {
    revokeActivePreviewUrl();
    activeReceiptSource = null;
    activePreprocessed = null;
    els.previewImage.removeAttribute('src');
    els.previewMeta.textContent = '';
    els.previewContainer.hidden = true;
  }

  function showBanner(message, type = 'info') {
    els.statusBanner.textContent = message;
    els.statusBanner.className = `banner banner-${type}`;
    els.statusBanner.hidden = false;
  }

  function hideBanner() {
    els.statusBanner.hidden = true;
    els.statusBanner.textContent = '';
  }

  function setSettingsOpen(open) {
    els.settingsPanel.hidden = !open;
    els.settingsToggle.setAttribute('aria-expanded', String(open));
  }

  function syncConfigUI(config) {
    if (config) {
      els.configUrl.value = config.url;
      els.configToken.value = config.token;
      els.configBadge.textContent = 'Configured';
      els.configBadge.className = 'badge badge-ok';
    } else {
      els.configUrl.value = '';
      els.configToken.value = '';
      els.configBadge.textContent = 'Setup needed';
      els.configBadge.className = 'badge badge-warn';
    }
  }

  function setSubmitState(mode) {
    if (mode === 'submitting') {
      els.saveBtn.disabled = true;
      els.saveBtn.textContent = 'Saving...';
      els.resetBtn.disabled = true;
    } else if (mode === 'retry') {
      els.saveBtn.disabled = false;
      els.saveBtn.textContent = 'Retry Save';
      els.resetBtn.disabled = false;
      els.resetBtn.textContent = 'Reset';
    } else if (mode === 'saved') {
      els.saveBtn.disabled = true;
      els.saveBtn.textContent = 'Saved';
      els.resetBtn.disabled = false;
      els.resetBtn.textContent = 'Scan Another Receipt';
    } else {
      els.saveBtn.disabled = false;
      els.saveBtn.textContent = 'Save to Google Sheet';
      els.resetBtn.disabled = false;
      els.resetBtn.textContent = 'Reset';
    }
  }

  function setReceiptEditingDisabled(disabled) {
    [
      els.fieldDate,
      els.fieldTime,
      els.fieldMerchant,
      els.fieldAmount,
      els.fieldReceiptId,
      els.fieldNotes,
      els.reviewItemsBtn,
      els.addItemBtn,
      els.confirmItemsBtn
    ].forEach((control) => {
      control.disabled = disabled;
    });
    els.itemsTableBody.querySelectorAll('input, button').forEach((control) => {
      control.disabled = disabled;
    });
  }

  function resetExpenseForm() {
    imageLoadSeq++;
    dirtyFields.clear();
    activeSubmissionId = createSubmissionId();
    isDraftSaved = false;
    hasSubmissionAttempt = false;
    void ocrClient.cancel();
    els.expenseForm.reset();
    activeItems = [];
    renderItems();
    els.amountPreview.textContent = 'Rp 0';
    els.rawOcrText.textContent = 'No receipt scanned yet.';
    clearPreview();
    els.ocrStatus.hidden = true;
    els.receiptInput.value = '';
    els.cameraInput.value = '';
    setSubmitState('idle');
  }

  function getItemTotal() {
    return activeItems
      .map((item) => parseWholeIdrAmount(item.amount))
      .filter((amount) => amount !== null)
      .reduce((sum, amount) => sum + amount, 0);
  }

  function renderItemsSummary() {
    const total = getItemTotal();
    els.itemsTotal.textContent = `Sum of item prices: Rp ${total.toLocaleString('id-ID')}`;
    els.itemsSummary.textContent = activeItems.length
      ? `${activeItems.length} item${activeItems.length === 1 ? '' : 's'} · Rp ${total.toLocaleString('id-ID')}`
      : 'No item prices detected.';
  }

  function syncAmountFromItems() {
    els.fieldAmount.value = String(getItemTotal());
    els.amountPreview.textContent = formatIdrPreview(els.fieldAmount.value);
  }

  function renderItems() {
    els.itemsTableBody.replaceChildren();

    activeItems.forEach((item, index) => {
      const row = document.createElement('tr');
      const nameCell = document.createElement('td');
      const amountCell = document.createElement('td');
      const removeCell = document.createElement('td');
      const nameInput = document.createElement('input');
      const amountInput = document.createElement('input');
      const removeButton = document.createElement('button');

      nameInput.type = 'text';
      nameInput.maxLength = 200;
      nameInput.autocomplete = 'off';
      nameInput.placeholder = 'Item name';
      nameInput.setAttribute('aria-label', `Item ${index + 1} name`);
      nameInput.dataset.itemIndex = String(index);
      nameInput.dataset.itemField = 'name';
      nameInput.value = item.name || '';

      amountInput.type = 'text';
      amountInput.inputMode = 'numeric';
      amountInput.autocomplete = 'off';
      amountInput.placeholder = 'e.g. 18500';
      amountInput.setAttribute('aria-label', `Item ${index + 1} price in IDR`);
      amountInput.dataset.itemIndex = String(index);
      amountInput.dataset.itemField = 'amount';
      amountInput.value = item.amount === undefined || item.amount === null ? '' : String(item.amount);

      removeButton.type = 'button';
      removeButton.className = 'btn btn-danger-outline item-remove-btn';
      removeButton.textContent = 'Remove';
      removeButton.dataset.removeIndex = String(index);
      removeButton.setAttribute('aria-label', `Remove item ${index + 1}`);

      nameCell.append(nameInput);
      amountCell.append(amountInput);
      removeCell.append(removeButton);
      row.append(nameCell, amountCell, removeCell);
      els.itemsTableBody.append(row);
    });

    renderItemsSummary();
  }

  function openItemsDialog() {
    renderItems();
    if (!els.itemsDialog.open) {
      els.itemsDialog.showModal();
    }
  }

  // Import #url=...&token=... bookmark setup link if present and strip hash immediately
  const hashResult = parseConfigFromHash(window.location.hash);
  if (hashResult.hasParams) {
    const cleanUrl = window.location.pathname + window.location.search;
    history.replaceState(null, '', cleanUrl);
    if (hashResult.ok) {
      try {
        saveConfig(hashResult.config);
        syncConfigUI(hashResult.config);
        setSettingsOpen(false);
        showBanner('Settings imported from link and saved to this browser.', 'ok');
      } catch {
        syncConfigUI(hashResult.config);
        setSettingsOpen(true);
        showBanner('Could not access localStorage in this browser.', 'error');
      }
    } else {
      syncConfigUI(loadConfig());
      setSettingsOpen(true);
      showBanner(hashResult.error || 'Invalid setup link.', 'error');
    }
  } else {
    syncConfigUI(loadConfig());
  }

  els.settingsToggle.addEventListener('click', () => {
    setSettingsOpen(els.settingsPanel.hidden);
  });

  els.settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const validated = validateConfig({
      url: els.configUrl.value,
      token: els.configToken.value
    });
    if (!validated.ok) {
      showBanner(validated.error, 'error');
      return;
    }
    try {
      const saved = saveConfig(validated.config);
      syncConfigUI(saved);
      setSettingsOpen(false);
      showBanner('Settings saved in localStorage.', 'ok');
    } catch {
      showBanner('Could not save settings to localStorage.', 'error');
    }
  });

  els.checkConfigBtn.addEventListener('click', async () => {
    const validated = validateConfig({
      url: els.configUrl.value,
      token: els.configToken.value
    });
    if (!validated.ok) {
      showBanner(validated.error, 'error');
      return;
    }
    els.checkConfigBtn.disabled = true;
    showBanner('Checking Apps Script Web App endpoint...', 'info');
    try {
      const health = await pingSheetsEndpoint({ url: validated.config.url });
      showBanner(`Endpoint reachable (status: ${health.status || 'ready'}).`, 'ok');
    } catch (err) {
      showBanner(`Could not verify endpoint: ${err?.message || 'Request failed.'}`, 'error');
    } finally {
      els.checkConfigBtn.disabled = false;
    }
  });

  els.clearConfigBtn.addEventListener('click', () => {
    clearConfig();
    syncConfigUI(null);
    showBanner('Saved settings cleared from localStorage.', 'info');
  });

  function onFieldUserEdit(fieldKey) {
    dirtyFields.add(fieldKey);
    if (isDraftSaved) {
      isDraftSaved = false;
      hasSubmissionAttempt = false;
      activeSubmissionId = createSubmissionId();
      setSubmitState('idle');
    }
  }

  els.fieldDate.addEventListener('input', () => onFieldUserEdit('date'));
  els.fieldTime.addEventListener('input', () => onFieldUserEdit('time'));
  els.fieldMerchant.addEventListener('input', () => onFieldUserEdit('merchant'));
  els.fieldAmount.addEventListener('input', () => {
    onFieldUserEdit('amount');
    els.amountPreview.textContent = formatIdrPreview(els.fieldAmount.value);
  });
  els.fieldReceiptId.addEventListener('input', () => onFieldUserEdit('receiptId'));
  els.fieldNotes.addEventListener('input', () => onFieldUserEdit('notes'));
  els.reviewItemsBtn.addEventListener('click', openItemsDialog);
  els.addItemBtn.addEventListener('click', () => {
    activeItems.push({ name: '', amount: '' });
    onFieldUserEdit('items');
    renderItems();
    syncAmountFromItems();
  });
  els.confirmItemsBtn.addEventListener('click', () => els.itemsDialog.close());
  els.itemsTableBody.addEventListener('input', (event) => {
    const input = event.target;
    const index = Number(input.dataset.itemIndex);
    const field = input.dataset.itemField;
    if (!Number.isInteger(index) || !activeItems[index] || !['name', 'amount'].includes(field)) {
      return;
    }
    activeItems[index][field] = input.value;
    onFieldUserEdit('items');
    renderItemsSummary();
    syncAmountFromItems();
  });
  els.itemsTableBody.addEventListener('click', (event) => {
    const index = Number(event.target.dataset.removeIndex);
    if (!Number.isInteger(index) || !activeItems[index]) {
      return;
    }
    activeItems.splice(index, 1);
    onFieldUserEdit('items');
    renderItems();
    syncAmountFromItems();
  });

  function applyParsedFields(parsed) {
    if (!dirtyFields.has('date') && parsed.date) {
      els.fieldDate.value = parsed.date;
    }
    if (!dirtyFields.has('time') && parsed.time) {
      els.fieldTime.value = parsed.time;
    }
    if (!dirtyFields.has('merchant') || !els.fieldMerchant.value.trim()) {
      els.fieldMerchant.value = parsed.merchant || '';
    }
    if (!dirtyFields.has('amount') || !els.fieldAmount.value.trim()) {
      els.fieldAmount.value = parsed.amount !== null ? String(parsed.amount) : '';
      els.amountPreview.textContent = formatIdrPreview(els.fieldAmount.value);
    }
    if (!dirtyFields.has('receiptId') || !els.fieldReceiptId.value.trim()) {
      els.fieldReceiptId.value = parsed.receiptId || '';
    }
    if (!dirtyFields.has('notes') || !els.fieldNotes.value.trim()) {
      els.fieldNotes.value = parsed.notes || '';
    }
    if (!dirtyFields.has('items')) {
      activeItems = parsed.items.map((item) => ({ name: item.name, amount: item.amount }));
      renderItems();
      if (activeItems.length && !dirtyFields.has('amount')) {
        syncAmountFromItems();
      }
      if (activeItems.length > 1) {
        openItemsDialog();
      }
    }
  }

  async function runOcrOnPreprocessed(rendered, seq) {
    els.ocrStatus.hidden = false;
    els.ocrStatusText.textContent = 'Starting local OCR...';
    els.ocrProgress.value = 0;

    try {
      const result = await ocrClient.recognize(rendered.canvas, ({ status, progress }) => {
        if (seq !== imageLoadSeq) {
          return;
        }
        els.ocrStatusText.textContent =
          progress !== null ? `${status} (${progress}%)` : status;
        if (progress !== null) {
          els.ocrProgress.value = progress;
        }
      });

      if (seq !== imageLoadSeq || result.cancelled) {
        return;
      }

      els.ocrStatus.hidden = true;
      const trimmedText = result.text.trim();
      els.rawOcrText.textContent =
        trimmedText || '(No readable text detected. You can enter the details manually.)';

      if (trimmedText) {
        const parsed = parseReceiptText(trimmedText);
        applyParsedFields(parsed);
        showBanner(
          `OCR finished in ${(result.durationMs / 1000).toFixed(1)}s. Please verify the pre-filled fields before saving.`,
          'ok'
        );
      } else {
        showBanner('OCR finished, but no text was detected. Please enter details manually.', 'info');
      }
    } catch (err) {
      if (seq !== imageLoadSeq) {
        return;
      }
      els.ocrStatus.hidden = true;
      showBanner(
        `${err?.message || 'OCR failed.'} You can still fill in the form manually.`,
        'error'
      );
    }
  }

  async function updatePreviewFromSource(seq = imageLoadSeq) {
    if (!activeReceiptSource) {
      return;
    }
    await ocrClient.cancel();
    const highContrast = Boolean(els.preprocessContrast.checked);
    const rendered = await renderPreprocessedVariant(activeReceiptSource, { highContrast });
    if (seq !== imageLoadSeq) {
      return;
    }
    activePreprocessed = rendered;

    revokeActivePreviewUrl();
    activePreviewUrl = URL.createObjectURL(rendered.blob);
    els.previewImage.src = activePreviewUrl;

    const modeLabel = highContrast ? 'High-contrast B&W' : 'Original resized';
    const dimLabel =
      rendered.originalWidth !== rendered.width || rendered.originalHeight !== rendered.height
        ? `${rendered.originalWidth}×${rendered.originalHeight} → ${rendered.width}×${rendered.height} px`
        : `${rendered.width}×${rendered.height} px`;
    els.previewMeta.textContent = `${dimLabel} · ${modeLabel}`;
    els.previewContainer.hidden = false;

    await runOcrOnPreprocessed(rendered, seq);
  }

  els.ocrCancelBtn.addEventListener('click', async () => {
    imageLoadSeq++;
    await ocrClient.cancel();
    els.ocrStatus.hidden = true;
    showBanner('OCR cancelled. You can edit or enter receipt details manually.', 'info');
  });

  async function handleSelectedReceiptFile(inputEl) {
    const file = inputEl.files?.[0];
    if (!file) {
      return;
    }
    const seq = ++imageLoadSeq;
    const replacingReceipt = isDraftSaved || hasSubmissionAttempt || Boolean(activeReceiptSource);
    if (replacingReceipt) {
      dirtyFields.clear();
      els.expenseForm.reset();
      activeItems = [];
      renderItems();
      els.amountPreview.textContent = 'Rp 0';
      hasSubmissionAttempt = false;
    }
    activeSubmissionId = createSubmissionId();
    isDraftSaved = false;
    setSubmitState('idle');
    await ocrClient.cancel();
    showBanner('Preparing receipt image...', 'info');
    try {
      const source = await loadResizedReceiptCanvas(file);
      if (seq !== imageLoadSeq) {
        return;
      }
      activeReceiptSource = source;
      await updatePreviewFromSource(seq);
    } catch (err) {
      if (seq !== imageLoadSeq) {
        return;
      }
      clearPreview();
      els.ocrStatus.hidden = true;
      inputEl.value = '';
      showBanner(err?.message || 'Could not process this image file.', 'error');
    }
  }

  els.cameraInput.addEventListener('change', () => handleSelectedReceiptFile(els.cameraInput));
  els.receiptInput.addEventListener('change', () => handleSelectedReceiptFile(els.receiptInput));

  els.preprocessContrast.addEventListener('change', async () => {
    if (!activeReceiptSource) {
      return;
    }
    try {
      await updatePreviewFromSource(imageLoadSeq);
    } catch (err) {
      showBanner(err?.message || 'Could not update preview mode.', 'error');
    }
  });

  els.expenseForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const config = loadConfig();
    if (!config) {
      setSettingsOpen(true);
      els.configUrl.focus();
      showBanner('Please save your Apps Script Web App URL and API Token in Settings first.', 'error');
      return;
    }

    const validated = validateExpenseDraft({
      date: els.fieldDate.value,
      time: els.fieldTime.value,
      merchant: els.fieldMerchant.value,
      amount: els.fieldAmount.value,
      receiptId: els.fieldReceiptId.value,
      notes: els.fieldNotes.value,
      items: activeItems
    });

    if (!validated.ok) {
      const targetInput = {
        date: els.fieldDate,
        time: els.fieldTime,
        merchant: els.fieldMerchant,
        amount: els.fieldAmount,
        items: els.reviewItemsBtn
      }[validated.field];
      targetInput?.focus();
      showBanner(validated.error, 'error');
      return;
    }

    isSubmitting = true;
    hasSubmissionAttempt = true;
    setSubmitState('submitting');
    setReceiptEditingDisabled(true);
    showBanner('Saving receipt to Google Sheets...', 'info');

    try {
      const result = await submitExpenseToSheets({
        config,
        submissionId: activeSubmissionId,
        payload: validated.data
      });
      isDraftSaved = true;
      setSubmitState('saved');
      const msg = result.duplicate
        ? `Already saved to row #${result.row} (duplicate prevented).`
        : `Saved to row #${result.row}!`;
      showBanner(msg, 'ok');
    } catch (err) {
      setSubmitState('retry');
      showBanner(err?.message || 'Failed to save to Google Sheets. Tap Retry Save.', 'error');
    } finally {
      isSubmitting = false;
      setReceiptEditingDisabled(false);
    }
  });

  els.resetBtn.addEventListener('click', () => {
    resetExpenseForm();
    hideBanner();
  });
}

if (typeof document !== 'undefined') {
  initApp();
}
