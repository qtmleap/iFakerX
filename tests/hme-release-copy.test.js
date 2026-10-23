import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('release privacy explains local selected-address storage without promising no storage', async () => {
  const root = new URL('../', import.meta.url);
  const japanese = await fs.readFile(new URL('release/host/ja.lproj/Localizable.strings', root), 'utf8');
  const english = await fs.readFile(new URL('release/host/en.lproj/Localizable.strings', root), 'utf8');
  assert.match(japanese, /匿名メールアドレス.*端末内に保存/);
  assert.match(english, /selected anonymous email address.*stored on your device/);
  assert.doesNotMatch(japanese, /保管しない。/);
  assert.doesNotMatch(english, /No storage\./);
  for (const language of ['ja', 'en']) {
    const copy = await fs.readFile(new URL(`experimental/hme/locales/${language}.lproj/ExperimentalHme.strings`, root), 'utf8');
    assert.doesNotMatch(copy, /実験機能|Experimental feature/);
  }
});
