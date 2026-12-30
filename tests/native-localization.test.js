import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hostSourceFiles } from './helpers/native-sources.js';

const host = fileURLToPath(new URL('../release/host/', import.meta.url));

test('shipped Japanese text calls the list 除外サイト and never ホワイトリスト', () => {
  for (const file of ['release/host/ja.lproj/Localizable.strings', 'release/keyboard/host-locales/ja.strings',
    'experimental/hme/locales/ja.lproj/ExperimentalHme.strings', 'extension/_locales/ja/messages.json']) {
    const text = fs.readFileSync(path.join(host, '../..', file), 'utf8');
    assert.doesNotMatch(text, /ホワイトリスト/, file);
    assert.match(text, /除外サイト/, file);
  }
});

test('the official policy and support links are labelled in both languages', () => {
  for (const [language, policy, support] of [['en', 'Privacy Policy', 'Support'], ['ja', 'プライバシーポリシー', 'サポート']]) {
    const text = fs.readFileSync(path.join(host, `${language}.lproj/Localizable.strings`), 'utf8');
    assert.ok(text.includes(`\n"privacy-policy" = "${policy}";\n`), `${language} privacy-policy`);
    assert.ok(text.includes(`\n"support-site" = "${support}";\n`), `${language} support-site`);
  }
});

test('native English and Japanese resources provide usable application labels',{ skip: process.platform !== 'darwin' }, () => {
  for (const language of ['en', 'ja']) {
    assert.ok(fs.existsSync(path.join(host, `${language}.lproj/Localizable.strings`)), `${language} native resources are missing`);
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-localization-'));
  try {
    const bundle = path.join(directory, 'Host.bundle');
    fs.mkdirSync(bundle);
    fs.writeFileSync(path.join(bundle, 'Info.plist'), '<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.ifakerx.localization</string><key>CFBundleDevelopmentRegion</key><string>en</string><key>CFBundleLocalizations</key><array><string>en</string><string>ja</string></array></dict></plist>');
    for (const language of ['en', 'ja']) {
      fs.cpSync(path.join(host, `${language}.lproj`), path.join(bundle, `${language}.lproj`), { recursive: true });
    }
    const fixture = path.join(directory, 'main.swift');
    fs.writeFileSync(fixture, `import Foundation
let root = Bundle(path: CommandLine.arguments[1])!
let expected = ["en": ["home": "Home", "settings": "Settings", "excluded-sites": "Excluded sites", "site-behavior": "Site behavior", "home-autofill": "iFakerX", "home-on": "Enabled", "home-off": "Disabled", "home-check-settings": "Check Safari settings"], "ja": ["home": "ホーム", "settings": "設定", "excluded-sites": "除外サイト", "site-behavior": "動作設定", "home-autofill": "iFakerX", "home-on": "有効", "home-off": "無効", "home-check-settings": "Safariの設定を確認"]]
for (language, labels) in expected {
    let localized = Bundle(path: root.path(forResource: language, ofType: "lproj")!)!
    for (key, value) in labels {
        precondition(localized.localizedString(forKey: key, value: nil, table: nil) == value, "Missing translated label: \\(language) \\(key)")
        precondition(HostStrings.text(key, bundle: root, preferredLanguages: [language]) == value, "App lookup must use the requested language")
    }
}
for (language, value) in ["en": "Check website access", "ja": "サイトの許可も確認"] {
    precondition(HostStrings.text("home-subtitle-enabled", bundle: root, preferredLanguages: [language]) == value, "An enabled extension must not claim website access")
}
precondition(Bundle.preferredLocalizations(from: root.localizations, forPreferences: ["fr-FR"]).first == "en")
precondition(HostStrings.text("settings", bundle: root, preferredLanguages: ["fr-FR"]) == "Settings", "Unsupported language must fall back to English")
precondition(HostAppearance.system.rawValue == "システム" && HostAppearance.light.rawValue == "ライト" && HostAppearance.dark.rawValue == "ダーク", "Stored appearance values must survive localization")
print("Native localizations passed")
`);
    const binary = path.join(directory, 'check-localization');
    const compile = spawnSync('xcrun', ['swiftc', path.join(host, 'App/HostModels.swift'), fixture, '-o', binary], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const result = spawnSync(binary, [bundle], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /Native localizations passed/);
    const dictionaries = ['en', 'ja'].map(language => {
      const result = spawnSync('plutil', ['-convert', 'json', '-o', '-', path.join(host, `${language}.lproj/Localizable.strings`)], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    });
    assert.deepEqual(Object.keys(dictionaries[0]).sort(), Object.keys(dictionaries[1]).sort(), 'Native translation keys must match');
    for (const key of Object.keys(dictionaries[0])) {
      assert.ok(dictionaries[0][key].trim(), `Empty English translation: ${key}`);
      assert.ok(dictionaries[1][key].trim(), `Empty Japanese translation: ${key}`);
      const placeholders = value => value.match(/%(?:\d+\$)?(?:@|d|ld|s)/g) ?? [];
      assert.deepEqual(placeholders(dictionaries[0][key]), placeholders(dictionaries[1][key]), `Placeholder mismatch: ${key}`);
    }
    const [english, japanese] = dictionaries.map(entries => Object.values(entries).join('\n'));
    assert.doesNotMatch(japanese, /ホワイトリスト/, 'The app calls the list 除外サイト everywhere');
    assert.doesNotMatch(english, /privacy is protected/i, 'An enabled extension does not prove protection');
    assert.doesNotMatch(japanese, /保護されています/, 'An enabled extension does not prove protection');
    for (const file of hostSourceFiles('app').concat(hostSourceFiles('settings'))) {
      const source = fs.readFileSync(file, 'utf8');
      for (const [, key] of source.matchAll(/HostStrings\.text\("([^"]+)"\)/g)) {
        assert.ok(Object.hasOwn(dictionaries[0], key), `Native UI has no translation for ${key}`);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
