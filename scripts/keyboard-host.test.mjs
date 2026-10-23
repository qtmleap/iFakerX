import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseStrings } from './release/host-assembly.mjs';

const root = new URL('../', import.meta.url);
const read = name => fs.readFile(new URL(name, root), 'utf8');

test('keyboard setup supports split selection and compact native navigation', async () => {
  const source = await read('release/keyboard/HostKeyboardSettingsView.swift');
  assert.match(source, /struct HostKeyboardSettingsLink: View/);
  assert.match(source, /let split: Bool/);
  assert.match(source, /tag\(HostSettingsDestination\.keyboard\)/);
  assert.match(source, /NavigationLink \{ HostKeyboardSettingsView\(\) \}/);
  assert.match(source, /systemImage: "keyboard"/);
  assert.match(source, /accessibilityIdentifier\("keyboard-settings-link"\)/);
  assert.doesNotMatch(source, /TextField|TextEditor|List\s*\{/);
});

test('keyboard setup uses standard app settings and bounded native buttons', async () => {
  const source = await read('release/keyboard/HostKeyboardSettingsView.swift');
  assert.match(source, /UIApplication\.openSettingsURLString/);
  assert.match(source, /buttonStyle\(HostPrimaryButton\(\)\)/);
  assert.match(source, /frame\(maxWidth: 320\)/);
  assert.match(source, /frame\(maxWidth: 480/);
  assert.match(source, /navigationBarTitleDisplayMode\(\.inline\)/);
  assert.doesNotMatch(source, /App-prefs|prefs:|LSApplication|isEnabled\s*=\s*true/);
});

test('all host keyboard strings have Japanese and English values', async () => {
  const source = await read('release/keyboard/HostKeyboardSettingsView.swift');
  const keys = [...new Set([...source.matchAll(/HmeStrings\.text\("(keyboard-[^"]+)"\)/g)].map(match => match[1]))].sort();
  assert.ok(keys.length >= 8);
  const dictionaries = await Promise.all(['en', 'ja'].map(language => read(`release/keyboard/host-locales/${language}.strings`).then(parseStrings)));
  for (const dictionary of dictionaries) {
    assert.deepEqual(Object.keys(dictionary).sort(), keys);
    assert.ok(Object.values(dictionary).every(value => value.trim().length > 0));
  }
  assert.match(dictionaries[0]['keyboard-limitations'], /secure|password/i);
  assert.match(dictionaries[1]['keyboard-whitelist-note'], /ホワイトリスト/);
});
