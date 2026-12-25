import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assembleHostSource } from '../scripts/release/release.mjs';
import { readHostFile, readHostGroup, hostSourceFiles } from './helpers/native-sources.js';

const app = () => readHostGroup('app');
const settings = () => readHostGroup('settings');

test('guide text begins with a small shared top inset', () => {
  const source = readHostFile('App/HostGuideView.swift');
  const content = source.slice(source.indexOf('private func guideContent('), source.indexOf('@ViewBuilder private func guideCopy('));
  assert.match(content, /ZStack\(alignment: \.topLeading\)[\s\S]*?\.frame\(maxWidth: \.infinity, alignment: \.leading\)\s*\.padding\(\.top, 8\)\s*guideCopy/);
});

test('settings explanations are section footers rather than list rows', () => {
  const source = settings();
  const defaults = readHostFile('Settings/NativeDefaultsEditor.swift').slice(readHostFile('Settings/NativeDefaultsEditor.swift').indexOf('struct NativeDefaultsEditor:'));
  const footer = defaults.indexOf('} footer: {');
  assert.ok(footer > 0);
  assert.doesNotMatch(defaults.slice(0, footer), /Text\(HostStrings\.text\("phone-warning"\)/);
  assert.match(defaults.slice(footer), /accessibilityIdentifier\("defaults-phone-note"\)/);
  const root = readHostFile('App/HostRootView.swift');
  const sections = root.slice(root.indexOf('@ViewBuilder private func settingsSections('), root.indexOf('private var appearancePicker:'));
  assert.match(sections, /} footer: \{\s*Text\(HostStrings\.text\("site-defaults"\)\)/);
  assert.doesNotMatch(source, /Section \{ Text\(HostStrings\.text\("all-profiles"\)/);
  for (const match of source.matchAll(/Text\(HostStrings\.text\("origin-help"\)\)/g)) {
    assert.match(source.slice(Math.max(0, match.index - 48), match.index), /} footer: \{\s*$/);
  }
});

test('actual containing app implements persistent native navigation and honest Safari state', { skip: process.platform !== 'darwin', timeout: 150000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-host-'));
  try {
    fs.copyFileSync(fileURLToPath(new URL('../scripts/test-native-host.swift', import.meta.url)), path.join(directory, 'main.swift'));
    const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
    const config = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
    const assembled = path.join(directory, 'Host.swift');
    fs.writeFileSync(assembled, await assembleHostSource({ repositoryRoot, config, target: 'app' }));
    const compile = spawnSync('xcrun', ['swiftc', assembled, path.join(directory, 'main.swift'), '-o', path.join(directory, 'test-host')], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const separate = spawnSync('xcrun', ['swiftc', ...hostSourceFiles('app'), path.join(directory, 'main.swift'), '-o', path.join(directory, 'test-host-files')], { encoding: 'utf8', timeout: 90000 });
    assert.equal(separate.status, 0, `per-file compile: ${separate.stdout}\n${separate.stderr}`);
    const result = spawnSync(path.join(directory, 'test-host'), [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /Native host navigation passed/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('About explains the privacy concept with readable localized copy', () => {
  const aboutSource = readHostFile('App/HostAboutView.swift');
  const about = aboutSource.slice(aboutSource.indexOf('struct HostAboutView:'), aboutSource.indexOf('private struct HostPrivacyView:'));
  assert.match(about, /HostStrings\.text\("about-description"\)/);
  assert.match(about, /accessibilityIdentifier\("about-description"\)/);
  assert.match(about, /frame\(maxWidth: 480/);
  const japanese = fs.readFileSync(new URL('../release/host/ja.lproj/Localizable.strings', import.meta.url), 'utf8');
  const english = fs.readFileSync(new URL('../release/host/en.lproj/Localizable.strings', import.meta.url), 'utf8');
  assert.match(japanese, /"about-tagline" = "不必要な個人情報は、提供しない。"/);
  assert.match(japanese, /"about-description" = ".*ランダムなダミー情報.*前提を変えることを目指します。"/);
  assert.match(english, /"about-description" = ".*randomly generated dummy information.*aims to challenge/);
});

test('release launch controller hosts native screens instead of the static guide', () => {
  const source = app();
  assert.match(source, /UIHostingController/);
  assert.match(source, /SFSafariExtensionManager\.getStateOfExtension/);
  assert.match(source, /SFSafariSettings\.openExtensionsSettings/);
  assert.match(source, /#available\(iOS 26\.2/);
  assert.match(source, /Image\(systemName:/);
  assert.doesNotMatch(source, /loadFileURL|App-prefs:|prefs:|入力を試す|許可を試す|demo\.example/);
});

test('privacy manifest declares the host-only preference storage reason', () => {
  const manifest = fs.readFileSync(new URL('../release/PrivacyInfo.xcprivacy', import.meta.url), 'utf8');
  assert.match(manifest, /NSPrivacyAccessedAPICategoryUserDefaults/);
  assert.match(manifest, /CA92\.1/);
});

test('embedded host applies appearance to its UIKit presentation boundary', () => {
  const source = app();
  assert.match(source, /overrideUserInterfaceStyle/);
  assert.match(source, /onChange\(of: appearance\)/);
});

test('native modal presentations honor the selected app appearance', () => {
  for (const filename of ['App/HostRootView.swift', 'App/HostGuideView.swift', 'App/HostComponents.swift']) {
    const source = readHostFile(filename);
    assert.match(source, /@AppStorage\("hostAppearance"\)/, filename);
    assert.match(source, /\.preferredColorScheme\(HostAppearance\(rawValue: appearance\)\?\.colorScheme\)/, filename);
  }
  const components = readHostFile('App/HostComponents.swift');
  assert.match(components, /case \.system: return nil/);
  assert.match(components, /case \.light: return \.light/);
  assert.match(components, /case \.dark: return \.dark/);
});

test('first-run guide uses a non-dismissible cover and completed guide reopens as a sheet', () => {
  const source = app();
  assert.match(source, /\.fullScreenCover\(isPresented: initialGuidePresented\)/);
  assert.match(source, /\.sheet\(isPresented: replayGuidePresented\)/);
  assert.match(source, /\.interactiveDismissDisabled\(!navigation\.completed\)/);
  assert.match(source, /Button\(role: \.close\)/);
  assert.match(source, /NavigationStack\(path: guidePath\)/);
  assert.doesNotMatch(source, /accessibilityIdentifier\("guide-back"\)/);
  assert.match(source, /struct HostGuideView: View/);
  const rootView = readHostFile('App/HostRootView.swift');
  assert.match(rootView, /TabView\(selection: \$navigation\.tab\)/);
  assert.doesNotMatch(rootView, /if let step = navigation\.step/);
  const guideView = readHostFile('App/HostGuideView.swift');
  assert.match(guideView, /\.sheet\(isPresented: \$safari\.showSettingsHelp\)/);
  assert.doesNotMatch(guideView, /showActivation|NativeActivationView|review-scope/);
});

test('guide shares observed Safari state and pins one footer outside fitting content', () => {
  const source = app();
  const guideView = readHostFile('App/HostGuideView.swift');
  const rootView = readHostFile('App/HostRootView.swift');
  assert.match(rootView, /horizontalSizeClass == \.regular && verticalSizeClass == \.regular/);
  assert.equal((rootView.match(/HostGuideView\(navigation: \$navigation, usesCenteredLayout: usesRegularLayout, safari: safari\)/g) || []).length, 2);
  assert.match(guideView, /let usesCenteredLayout: Bool/);
  assert.match(guideView, /@ObservedObject var safari: HostSafariState/);
  assert.doesNotMatch(guideView, /@StateObject private var safari/);
  assert.match(guideView, /\.safeAreaInset\(edge: \.bottom\)/);
  assert.equal((guideView.match(/guideButton\(step\)/g) || []).length, 1);
  assert.match(guideView, /\.disabled\(!canAdvance/);
  assert.match(guideView, /navigation\.advance\(allowed: canAdvance/);
  assert.match(guideView, /guide-manual-enabled/);
  assert.match(guideView, /guide-check-again/);
  assert.match(rootView, /\.sheet\(isPresented: rootSettingsHelpPresented\)/);
  assert.match(source, /@Environment\(\\\.isEnabled\) private var isEnabled/);
  assert.match(source, /\.opacity\(isEnabled \? 1 : 0\.4\)/);
  assert.match(guideView, /ViewThatFits\(in: \.vertical\)/);
  assert.match(guideView, /GeometryReader \{ geometry in/);
  assert.match(guideView, /let compact = geometry\.size\.height < 620/);
  assert.doesNotMatch(guideView, /if !compact \|\| step == \.intro/);
  assert.match(guideView, /ZStack\(alignment: \.topLeading\)/);
  assert.doesNotMatch(guideView, /UIDevice|UIScreen|horizontalSizeClass|verticalSizeClass/);
  assert.doesNotMatch(guideView, /step == \.intro \? 320/);
  assert.match(guideView, /frame\(maxWidth: usesCenteredLayout \? 320 : 480\)/);
});

test('guide offers a fallback in page content without adding a second footer action', () => {
  const guideView = readHostFile('App/HostGuideView.swift');
  const copy = guideView.slice(guideView.indexOf('@ViewBuilder private func guideCopy('));
  assert.match(copy, /canSkipFallback\(extensionStatus: safari\.status, canCheckState: HostSafariState\.canCheckState\)[\s\S]*?navigation\.skipGuideFallback\(allowed: true\)[\s\S]*?accessibilityIdentifier\("guide-skip-fallback"\)[\s\S]*?accessibilityIdentifier\("guide-last-text"\)/);
  assert.equal((guideView.match(/guide-skip-fallback"\)/g) || []).length, 2, 'one localized title and one identifier');
  assert.equal((guideView.match(/guideButton\(step\)/g) || []).length, 1);
  const models = readHostFile('App/HostModels.swift');
  assert.match(models, /func canSkipFallback\(/);
  assert.match(models, /mutating func skipGuideFallback\(allowed: Bool\)/);
});

test('setup copy treats website access as a separate Safari setting', () => {
  const read = language => fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
  const value = (strings, key) => new RegExp(`^"${key}" = "(.+)";$`, 'm').exec(strings)?.[1];
  const [english, japanese] = ['en', 'ja'].map(read);
  assert.equal(value(english, 'extension-enabled'), 'Extension is on');
  assert.equal(value(japanese, 'extension-enabled'), '機能拡張はオン');
  assert.match(value(english, 'all-sites-description'), /separate Safari setting.*Allow All Websites/);
  assert.match(value(japanese, 'all-sites-description'), /Safariの別の設定.*「すべてのWebサイト」を許可/);
  assert.doesNotMatch(value(english, 'all-sites-title'), /enabled/i);
  assert.doesNotMatch(value(japanese, 'all-sites-title'), /有効/);
  assert.equal(value(english, 'guide-skip-fallback'), 'Set up later');
  assert.equal(value(japanese, 'guide-skip-fallback'), 'あとで設定');
});

test('deleting a site asks first, names it and uses the revision the row was shown with', () => {
  for (const [file, prefix, call] of [
    ['Settings/NativeExcludedSitesView.swift', 'excluded', 'model.removeExcluded('],
    ['Settings/NativeSiteBehaviorsView.swift', 'site', 'model.removeSite('],
  ]) {
    const source = readHostFile(file);
    const alert = source.split(`.alert(HostStrings.text("${prefix}-delete-title"), isPresented: $deletion.isPresent(), presenting: deletion) { item in`)[1]?.split('\n    }\n')[0];
    assert.ok(alert, file);
    assert.match(alert, /"cancel"\), role: \.cancel\)/);
    assert.ok(alert.includes(`role: .destructive) { ${call}item.origin, expectedRevision: item.revision) }`), file);
    assert.ok(alert.includes(`.accessibilityIdentifier("${prefix}-delete-confirm")`), file);
    assert.match(alert, /message: \{ item in Text\(item\.origin\) \}/);
    assert.equal(source.split(call).length, 2, `${call} runs only from its confirmation`);
    assert.match(source, /deletion = NativeSiteDeletion\(origin: \w+(?:\.origin)?, revision: snapshot\.revision\)/);
  }
});

test('automatic filling consent names the site and is passed to the save', () => {
  const editor = readHostFile('Settings/NativeSiteBehaviorsView.swift').split('private struct NativeSiteEditor: View')[1];
  assert.match(editor, /\[request\.origin, HostStrings\.text\("auto-warning"\)\]/);
  assert.match(editor, /approvedOrigin = request\.origin \?\? ""/);
  assert.match(editor, /model\.saveSite\(saved, [^\n]*approvedOrigin: approvedOrigin\)/);
  assert.match(editor, /inputErrorCode == NativeSettingsModel\.approvalNeededCode[\s\S]*?requestConsent\(savesOnApproval: true\)/);
  assert.equal(editor.split('autoApproved = true').length, 2, 'only the alert approves');
  const code = /approvalNeededCode = "([^"]+)"/.exec(readHostFile('Settings/NativeSettingsModel.swift'))[1];
  for (const language of ['en', 'ja']) {
    const strings = fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
    assert.ok(strings.includes(`"error-${code}" = `), language);
  }
});

test('settings uses a native two-column split only in regular width and regular height', () => {
  const source = app();
  const foundation = readHostFile('App/HostModels.swift').split('#if canImport(UIKit)')[0];
  assert.match(foundation, /enum HostSettingsDestination: String, CaseIterable, Hashable/);
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /@Environment\(\\\.horizontalSizeClass\)/);
  assert.match(root, /@Environment\(\\\.verticalSizeClass\)/);
  assert.match(root, /horizontalSizeClass == \.regular && verticalSizeClass == \.regular/);
  assert.match(root, /@State private var settingsDestination: HostSettingsDestination\? = \.siteBehavior/);
  assert.match(root, /HostSettingsLayout\.usesColumns\(availableWidth: Double\(geometry\.size\.width\), regular: usesRegularLayout\)/);
  assert.match(root, /HStack\(spacing: 0\)/);
  assert.match(root, /\.listStyle\(\.sidebar\)/);
  assert.match(root, /\.frame\(width: HostSettingsLayout\.sidebarWidth\)/);
  assert.doesNotMatch(root, /NavigationSplitView|settingsColumns/);
  assert.match(root, /Divider\(\)\s*NavigationStack \{ settingsDetail \}\.id\(settingsDestination\)/, 'detail links push with a system Back button and reset when sidebar selection changes');
  assert.match(root, /List\(selection: \$settingsDestination\)/);
  assert.match(root, /NavigationStack \{[\s\S]*?settingsSections\(split: false\)/);
  for (const id of ['site-behavior-link', 'about-link', 'appearance-picker', 'native-reset']) assert.match(root, new RegExp(`accessibilityIdentifier\\("${id}"\\)`));
  assert.doesNotMatch(root, /settings-activate|settings-detail-activate|scope-first|review-scope/);
  assert.doesNotMatch(source, /ContentUnavailableView|NavigationView\s*\{/);
});

test('iPad Home is centered in one column without moving its bottom actions', () => {
  const source = app();
  const header = source.slice(source.indexOf('private var padHomeHeader'), source.indexOf('private var padHomeIndicator'));
  assert.ok(header.length > 0);
  assert.match(header, /VStack/);
  assert.doesNotMatch(header, /HStack|landscape/);
  assert.match(header, /multilineTextAlignment\(\.center\)/);
  assert.match(source, /padding\(\.bottom, max\(56, bottomInset \+ 22\)\)/);
  assert.match(source, /accessibilityIdentifier\("home-status-indicator"\)/);
});

test('Home claims only the observed extension state and asks for attention when settings are unreadable', () => {
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /HostHomeState\(extensionStatus: safari\.status, settingsReady: model\.canEdit\)/);
  assert.equal(root.split('homeState.title').length, 3, 'phone and iPad');
  assert.equal(root.split('if homeState.isEnabled {').length, 3, 'phone and iPad');
  assert.doesNotMatch(root, /safari\.status\.(?:isEnabled|homeTitle|homeSymbol)|home-privacy/);
  for (const [language, copy] of [['en', 'Extension is enabled. Allow website access in Safari settings.'], ['ja', '機能拡張はオンです。Webサイトの許可はSafari設定で確認できます。']]) {
    const strings = fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
    assert.ok(strings.includes(`"home-extension-enabled" = "${copy}";`), language);
  }
});

test('the reload reminder is a dismissible overlay and store errors stay inline', () => {
  const [notice, toast] = readHostFile('Settings/NativePolicyNotice.swift').split('struct NativePolicyNotice: View')[1].split('struct NativeReloadToast: View');
  assert.doesNotMatch(notice, /reloadNeeded|reload-needed/);
  assert.match(notice, /accessibilityIdentifier\("native-reload"\)/);
  assert.match(notice, /accessibilityIdentifier\("native-error"\)/);
  assert.doesNotMatch(toast, /Section/);
  assert.match(toast, /accessibilityIdentifier\("reload-needed"\)/);
  assert.match(toast, /model\.dismissReloadNotice\(\)[\s\S]*?accessibilityIdentifier\("native-reload-dismiss"\)/);
  const root = readHostFile('App/HostRootView.swift');
  assert.equal(root.split('.overlay(alignment: .bottom) { NativeReloadToast(model: model)').length, 4, 'phone Home, excluded sites and settings');
  assert.equal(root.split('.overlay(alignment: .top) { padHomeToast }').length, 3, 'both iPad Home layouts');
});

test('native screens expose no operating-scope confirmation or hidden setup prerequisite', () => {
  const source = app() + settings();
  assert.doesNotMatch(source, /showActivation|NativeActivationView|review-scope|scope-first|review-in-app|model\.isActive/);
  assert.match(source, /NativeExcludedSitesView\(model: model\)/);
  assert.doesNotMatch(source, /HostSiteHelp|showSiteHelp|site-access-guide/);
  assert.match(source, /"all-sites-title"/);
});

test('native whitelist has a centered readable list, section footer and toolbar Add', () => {
  const source = readHostFile('Settings/NativeExcludedSitesView.swift');
  const whitelist = source.slice(source.indexOf('struct NativeExcludedSitesView: View'), source.indexOf('private struct NativeExcludedEditor: View'));
  assert.match(whitelist, /footer:\s*\{\s*Text\(HostStrings\.text\("excluded-description"\)\)\.accessibilityIdentifier\("excluded-footer"\)/);
  assert.match(whitelist, /accessibilityIdentifier\("excluded-list"\)/);
  assert.match(whitelist, /\.frame\(maxWidth: 640\)\s*\.frame\(maxWidth: \.infinity\)/);
  assert.match(whitelist, /ToolbarItem\(placement: \.primaryAction\)/);
  assert.match(whitelist, /HostStrings\.text\("add"\)/);
  assert.doesNotMatch(whitelist, /isActive|activate|scope/);
});

test('native default editor is a pushed autosaving Form with explicit automatic-fill consent', () => {
  const behaviors = readHostFile('Settings/NativeSiteBehaviorsView.swift');
  const list = behaviors.slice(behaviors.indexOf('struct NativeSiteBehaviorsView: View'), behaviors.indexOf('private struct SiteEditorSelection'));
  const link = list.indexOf('NavigationLink');
  assert.ok(link > 0 && link < list.indexOf('siteOverrides.isEmpty'), 'defaults link precedes the site overrides section');
  assert.match(list, /NativeDefaultsEditor\(model: model\)/);
  assert.match(list, /accessibilityIdentifier\("defaults-link"\)/);
  assert.doesNotMatch(list, /HostStrings\.text\("site-defaults"\)/, 'stale focus-based default description is gone');
  assert.match(list, /NativeSiteOverride\(origin: ""\)|model\.newSiteOverride\(origin: ""\)/);
  assert.match(list, /model\.newSiteOverride\(origin: ""\)/, 'new overrides seed the effective defaults');
  const editor = readHostFile('Settings/NativeDefaultsEditor.swift').split('struct NativeDefaultsEditor: View')[1];
  assert.match(editor, /Form \{/);
  assert.doesNotMatch(editor, /NavigationStack|\.sheet\(/, 'the editor is pushed, not presented');
  assert.doesNotMatch(editor, /defaults-save|dismiss\(|@State private var revision|@State private var behavior|\.onChange/, 'no draft, stale revision, save button or autosave loop');
  assert.match(editor, /model\.updateDefaults/);
  assert.match(editor, /model\.snapshot\?\.policy\.effectiveDefaultBehavior/);
  for (const id of ['defaults-trigger', 'defaults-mode', 'defaults-name', 'defaults-password', 'defaults-phone']) {
    assert.match(editor, new RegExp(`accessibilityIdentifier\\("${id}"\\)`), id);
  }
  assert.match(editor, /alert\(HostStrings\.text\("defaults-auto-title"\)/);
  assert.match(editor, /HostStrings\.text\("defaults-auto-warning"\)/);
  assert.match(editor, /autoApproved = true/);
  assert.match(editor, /NativeSettingsModel\.selectableTriggers/);
  assert.doesNotMatch(editor, /trigger-manual|"manual"/);
  for (const [language, pattern] of [['en', /"defaults-scope" = ".*[Ee]xcluded sites.*"/], ['ja', /"defaults-scope" = ".*ホワイトリスト.*"/]]) {
    const strings = fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
    for (const key of ['default-behavior', 'defaults-description', 'defaults-scope', 'defaults-auto-title', 'defaults-auto-warning']) {
      assert.match(strings, new RegExp(`^"${key}" = ".+";$`, 'm'), `${language} ${key}`);
    }
    assert.match(strings, pattern);
    assert.doesNotMatch(strings, /^"site-defaults" = ".*(touch|触れ)/m, `${language} stale default description`);
  }
});

test('native model exposes saveDefaults through the existing CAS save and seeds new overrides', () => {
  const source = readHostFile('Settings/NativeSettingsModel.swift');
  assert.match(source, /func saveDefaults\(_ behavior: NativeBehavior, expectedRevision: String\?\) -> Bool/);
  const method = source.slice(source.indexOf('func saveDefaults('), source.indexOf('func removeSite('));
  assert.match(method, /selectableTriggers\.contains\(behavior\.trigger\)/);
  assert.match(method, /policy\.defaultBehavior = behavior/);
  assert.match(method, /return save\(policy, expectedRevision: expectedRevision\)/);
  assert.doesNotMatch(method, /siteOverrides/, 'saving defaults never touches overrides');
  assert.match(source, /func newSiteOverride\(origin: String\) -> NativeSiteOverride/);
  assert.match(source, /effectiveDefaultBehavior/);
});
