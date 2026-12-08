import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFIG_STORAGE_KEY,
  clearConfig,
  formatIdrPreview,
  loadConfig,
  normalizeHttpUrl,
  parseConfigFromHash,
  saveConfig,
  validateConfig
} from '../src/app.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('normalizeHttpUrl accepts http/https and rejects javascript/invalid URLs', () => {
  assert.equal(
    normalizeHttpUrl('  https://script.google.com/macros/s/abc/exec  '),
    'https://script.google.com/macros/s/abc/exec'
  );
  assert.equal(normalizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(normalizeHttpUrl('not a url'), null);
  assert.equal(normalizeHttpUrl(''), null);
});

test('parseConfigFromHash imports valid #url=...&token=... fragment', () => {
  const res = parseConfigFromHash('#url=https%3A%2F%2Fexample.com%2Fexec&token=abc123');
  assert.equal(res.hasParams, true);
  assert.equal(res.ok, true);
  assert.deepEqual(res.config, {
    url: 'https://example.com/exec',
    token: 'abc123'
  });
});

test('parseConfigFromHash handles empty, unrelated, and malformed hashes gracefully', () => {
  assert.deepEqual(parseConfigFromHash(''), { hasParams: false, ok: false });
  assert.deepEqual(parseConfigFromHash('#section-1'), { hasParams: false, ok: false });

  const badUrl = parseConfigFromHash('#url=ftp://example.com&token=abc');
  assert.equal(badUrl.hasParams, true);
  assert.equal(badUrl.ok, false);

  const missingToken = parseConfigFromHash('#url=https://example.com&token=');
  assert.equal(missingToken.hasParams, true);
  assert.equal(missingToken.ok, false);
});

test('saveConfig, loadConfig, and clearConfig persist and clear config cleanly', () => {
  const storage = createMemoryStorage();
  assert.equal(loadConfig(storage), null);

  saveConfig({ url: 'https://example.com/exec', token: 'tok-999' }, storage);
  assert.ok(storage.getItem(CONFIG_STORAGE_KEY));
  assert.deepEqual(loadConfig(storage), {
    url: 'https://example.com/exec',
    token: 'tok-999'
  });

  clearConfig(storage);
  assert.equal(loadConfig(storage), null);
});

test('validateConfig rejects missing URL or token', () => {
  assert.equal(validateConfig({ url: '', token: 'abc' }).ok, false);
  assert.equal(validateConfig({ url: 'https://example.com', token: '  ' }).ok, false);
  assert.equal(validateConfig({ url: 'https://example.com', token: 'abc' }).ok, true);
});

test('formatIdrPreview formats digits cleanly', () => {
  assert.equal(formatIdrPreview(''), 'Rp 0');
  assert.equal(formatIdrPreview('42500'), 'Rp 42.500');
});
