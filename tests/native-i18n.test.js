import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const i18n = await import('../extension/src/i18n.ts').catch(() => ({}));
const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const readJson = file => JSON.parse(read(file));
const exists = file => fs.existsSync(new URL('../' + file, import.meta.url));
const loadLocale = code => exists(`extension/_locales/${code}/messages.json`) ? readJson(`extension/_locales/${code}/messages.json`) : null;
const placeholders = text => [...String(text).matchAll(/\$[A-Za-z0-9_]+\$/g)].map(m => m[0]).sort();
const REASON_CODES = ['origin-not-allowed', 'site-not-allowed', 'site-excluded', 'settings-unavailable', 'stale-document',
  'tab-changed', 'not-top-frame', 'ambiguous-forms', 'login-form', 'no-signup-form', 'nothing-to-fill', 'stale', 'no-scan', 'bad-action',
  'native-timeout', 'native-unavailable', 'native-invalid-settings', 'native-settings-absent', 'policy-changed'];
const key = code => 'reason_' + code.replaceAll('-', '_');

test('en and ja catalogs exist with identical keys and matching placeholders', () => {
  const en = loadLocale('en');
  const ja = loadLocale('ja');
  assert.ok(en && ja, 'extension/_locales/{en,ja}/messages.json');
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  for (const name of Object.keys(en)) {
    assert.equal(typeof en[name].message, 'string', name);
    assert.ok(en[name].message && ja[name].message, name);
    assert.deepEqual(placeholders(ja[name].message), placeholders(en[name].message), name);
    assert.deepEqual(Object.keys(ja[name].placeholders ?? {}).sort(), Object.keys(en[name].placeholders ?? {}).sort(), name);
  }
  assert.notEqual(en.extension_description?.message, ja.extension_description?.message);
  assert.match(en.extension_description.message, /^[\x20-\x7e]+$/, 'English description is not Japanese');
});

test('Japanese setting errors describe the problem without internal identifiers', () => {
  const ja = loadLocale('ja');
  for (const name of ['err_background', 'err_background_response']) {
    assert.doesNotMatch(ja[name].message, /background/i, name);
    assert.match(ja[name].message, /バックグラウンド処理/, name);
  }
  for (const name of ['err_duplicate_override', 'err_duplicate_exclusion']) {
    assert.doesNotMatch(ja[name].message, /origin/i, name);
    assert.match(ja[name].message, /同じサイト/, name);
  }
});

test('every reason label, role, skip reason and data-i18n key is translated in both languages', () => {
  const en = loadLocale('en') ?? {};
  const ja = loadLocale('ja') ?? {};
  for (const code of REASON_CODES) for (const catalog of [en, ja]) assert.ok(catalog[key(code)], key(code));
  for (const role of ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'newPassword', 'confirmPassword', 'postal', 'prefecture', 'city', 'town', 'tel'])
    for (const catalog of [en, ja]) assert.ok(catalog['role_' + role], 'role_' + role);
  for (const skip of ['nonempty', 'hidden', 'disabled', 'readonly', 'inert', 'ambiguous', 'duplicate', 'redundant', 'incomplete', 'unsupported', 'no-value', 'no-option', 'incompatible'])
    for (const catalog of [en, ja]) assert.ok(catalog['skip_' + skip.replaceAll('-', '_')], 'skip_' + skip);
  for (const file of ['extension/popup.html', 'extension/options.html']) {
    const dom = new JSDOM(read(file));
    const names = [...dom.window.document.querySelectorAll('[data-i18n]')].map(e => e.dataset.i18n);
    if (file === 'extension/options.html') assert.ok(names.length > 5, file + ' uses data-i18n');
    else assert.equal(names.length, 0, 'information-only popup uses language-neutral app name and version');
    for (const name of names) for (const catalog of [en, ja]) assert.ok(catalog[name], `${file}: ${name}`);
    for (const attribute of ['data-i18n-aria-label', 'data-i18n-placeholder', 'data-i18n-title']) {
      for (const element of dom.window.document.querySelectorAll(`[${attribute}]`)) for (const catalog of [en, ja]) assert.ok(catalog[element.getAttribute(attribute)], element.getAttribute(attribute));
    }
    dom.window.close();
  }
});

test('i18n translator honors explicit language, interpolation, and falls back to en', () => {
  assert.equal(typeof i18n.createTranslator, 'function');
  const en = loadLocale('en');
  const ja = loadLocale('ja');
  const catalogs = { en, ja: { ...ja } };
  const interpolated = Object.keys(en).find(name => placeholders(en[name].message).length);
  assert.ok(interpolated, 'at least one interpolated message exists');
  const argument = '<img src=x onerror=alert(1)>';
  const tEn = i18n.createTranslator({ language: 'en-US', catalogs });
  const tJa = i18n.createTranslator({ language: 'ja-JP', catalogs });
  assert.equal(tEn('extension_description'), en.extension_description.message);
  assert.equal(tJa('extension_description'), ja.extension_description.message);
  assert.ok(tEn(interpolated, [argument]).includes(argument), 'substitution is literal text');
  assert.ok(!/\$[A-Za-z0-9_]+\$/.test(tJa(interpolated, [argument])), 'placeholders are replaced');
  assert.equal(i18n.createTranslator({ language: 'fr-FR', catalogs })('extension_description'), en.extension_description.message);
  const partial = { en, ja: { ...ja } };
  delete partial.ja.extension_description;
  assert.equal(i18n.createTranslator({ language: 'ja', catalogs: partial })('extension_description'), en.extension_description.message);
  assert.equal(i18n.createTranslator({ language: 'ja', catalogs })('definitely_missing_key'), 'definitely_missing_key');
});

test('applying translations uses textContent and never parses untrusted labels as HTML', () => {
  assert.equal(typeof i18n.applyTranslations, 'function');
  const dom = new JSDOM('<p data-i18n="extension_description"></p><input data-i18n-placeholder="extension_description">');
  const t = () => '<b id="x">bold</b>';
  i18n.applyTranslations(dom.window.document, t);
  assert.equal(dom.window.document.querySelector('p').textContent, '<b id="x">bold</b>');
  assert.equal(dom.window.document.getElementById('x'), null);
  dom.window.close();
  // The authored modules, and the generated pages that ship them.
  for (const file of ['extension/src/popup.ts', 'extension/src/options.ts', 'extension/src/i18n.ts', 'extension/popup.js', 'extension/options.js'])
    assert.doesNotMatch(read(file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, file);
});

test('manifests default to en, localize name/description and release adds exactly nativeMessaging', () => {
  for (const file of ['extension/manifest.json', 'release/manifest.json']) {
    const manifest = readJson(file);
    assert.equal(manifest.default_locale, 'en', file);
    assert.match(manifest.description, /^__MSG_[A-Za-z0-9_]+__$/, file);
    assert.match(manifest.name, /^__MSG_[A-Za-z0-9_]+__$|^iFakerX/, file);
    const catalog = loadLocale('en') ?? {};
    assert.ok(catalog[manifest.description.slice(6, -2)], file + ' description key exists');
  }
  const release = readJson('release/manifest.json');
  assert.deepEqual([...release.permissions].sort(), ['nativeMessaging', 'scripting', 'storage']);
  assert.equal(release.host_permissions.length, 1);
  assert.equal(release.optional_host_permissions, undefined);
});
