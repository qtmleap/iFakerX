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
const strings = language => fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
const value = (language, key) => new RegExp(`^"${key}" = "(.+)";$`, 'm').exec(strings(language))?.[1];

test('onboarding is a two-page swipeable carousel drawn in the brand tint', () => {
  const guide = readHostFile('App/HostGuideView.swift');
  assert.match(readHostFile('App/HostModels.swift'), /enum HostGuideStep: Int, CaseIterable \{\s*case welcome, setup\s/);
  assert.match(guide, /TabView\(selection: \$page\) \{\s*ForEach\(HostGuideStep\.allCases, id: \\\.self\) \{ step in\s*guidePage\(step\)\.tag\(step\)/);
  assert.match(guide, /\.tabViewStyle\(\.page\(indexDisplayMode: \.never\)\)/);
  assert.match(guide, /\.tint\(HostTheme\.accent\)/);
  assert.match(guide, /\.onChange\(of: page\) \{ navigation\.selectStep\(\$0\) \}/, 'a swipe updates the model without completing the guide');
  assert.match(guide, /withAnimation\(reduceMotion \? nil : /);
  assert.match(guide, /accessibilityIdentifier\("guide-page-\\\(step\.rawValue \+ 1\)"\)/);
  for (const illustration of ['GuideAutofillIllustration', 'GuideSafariSetupIllustration']) {
    assert.match(guide, new RegExp(`${illustration}\\(`));
    assert.match(readHostFile('App/HostGuideIllustrations.swift'), new RegExp(`struct ${illustration}: View`));
  }
  assert.match(readHostFile('App/HostTheme.swift'), /static let accent = Color\.adaptive\(light: RGBAColor\([^)]+\), dark: RGBAColor\(/);
  const source = app() + settings();
  assert.doesNotMatch(source, /Color\.(?:blue|accentColor)|\.tint\(\.blue\)|\.systemBlue/, 'no untinted system blue');
  const root = readHostFile('App/HostRootView.swift');
  assert.equal(root.split('HostGuideView(navigation: $navigation, safari: safari).tint(HostTheme.accent)').length, 3, 'cover and sheet');
  assert.match(root, /\.tag\(HostTab\.settings\)\s*\}\s*\.tint\(HostTheme\.accent\)/);
  assert.match(readHostFile('App/ViewController.swift'), /view\.tintColor = UIColor\(HostTheme\.accent\)/);
});

test('UI test launch hooks exist only inside plain DEBUG blocks', () => {
  const source = ['policy', 'settings', 'app', 'extension'].map(readHostGroup).join('\n'), block = /^ *#if DEBUG\n([\s\S]*?)^ *#endif$/gm;
  const debug = text => [...text.matchAll(block)].map(match => match[1]).join('');
  assert.doesNotMatch(debug(source), /^ *#/m, 'a nested or #else branch could reach Release');
  for (const [file, hook] of [['App/ViewController.swift', '"-IFakerXDebugExtensionStatus"'], ['App/HostRootView.swift', 'NativeSettingsModel.failsFirstLoad'], ['Settings/NativeSettingsModel.swift', '"-IFakerXDebugInitialStoreError"']]) assert.ok(source.includes(readHostFile(file)) && debug(readHostFile(file)).includes(hook), file);
  assert.doesNotMatch(source.replace(block, ''), /IFakerXDebug|failsFirstLoad|debug(?:Status|Background)/);
  assert.match(readHostFile('App/HostRootView.swift'), /var homeState: HostHomeState \{\s*HostHomeState\(extensionStatus: safari\.status, settingsState: model\.settingsState\)\s*\}/, 'Home shows the real Safari state');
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
    const assembled = path.join(directory, 'Host.swift');
    fs.writeFileSync(assembled, await assembleHostSource({ repositoryRoot, target: 'app' }));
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

test('About shows the version, tagline and privacy route, and the privacy copy states its limits', () => {
  const source = readHostFile('App/HostAboutView.swift');
  const [about, privacy] = source.split('private struct HostPrivacyView:');
  assert.match(about, /accessibilityIdentifier\("app-version"\)/);
  assert.match(about, /HostStrings\.text\("about-tagline"\)/);
  assert.match(about, /NavigationLink \{ HostPrivacyView\(\) \}[\s\S]*?accessibilityIdentifier\("privacy-link"\)/);
  for (const key of ['privacy-no-storage', 'privacy-generated', 'privacy-settings', 'privacy-address', 'phone-warning', 'privacy-uses']) {
    assert.ok(privacy.includes(`HostStrings.text("${key}")`), key);
  }
  assert.equal(value('ja', 'about-tagline'), '不必要な個人情報は、提供しない。');
  assert.match(value('ja', 'privacy-generated'), /開発者に送信せず保存もしません。入力先のサイトは値を読み取れます。/);
  assert.match(value('en', 'privacy-generated'), /not stored or sent to the developer\. The website can read filled values\./);
  assert.match(value('ja', 'privacy-uses'), /登録ボタンは自動で押しません/);
});

test('About links to the official privacy policy and support pages registered in App Store Connect', () => {
  const about = readHostFile('App/HostAboutView.swift').split('private struct HostPrivacyView:')[0];
  for (const [property, url, key, symbol, identifier] of [
    ['privacyPolicyURL', 'https://qleap.jp/term/privacy_policy', 'privacy-policy', 'doc.text', 'privacy-policy-link'],
    ['supportURL', 'https://qleap.jp/support', 'support-site', 'questionmark.circle', 'support-link'],
  ]) {
    assert.ok(about.includes(`private static let ${property} = URL(string: "${url}")\n`), url);
    assert.ok(about.includes(`externalLink(Self.${property}, title: HostStrings.text("${key}"), symbol: "${symbol}")\n                    .accessibilityIdentifier("${identifier}")`), identifier);
  }
  assert.deepEqual(about.match(/https?:\/\/[^"]+/g), ['https://qleap.jp/term/privacy_policy', 'https://qleap.jp/support']);
  assert.match(about, /if let url \{\s*Link\(destination: url\) \{[\s\S]*?HostRowLabel\(title: title, symbol: symbol\)[\s\S]*?"arrow\.up\.right"[\s\S]*?\.accessibilityHidden\(true\)/);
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
  assert.match(components, /case \.system: nil/);
  assert.match(components, /case \.light: \.light/);
  assert.match(components, /case \.dark: \.dark/);
});

test('first run is a cover that can always be deferred, and a replay is a closable sheet', () => {
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /\.fullScreenCover\(isPresented: initialGuidePresented\)/);
  assert.match(root, /\.sheet\(isPresented: replayGuidePresented\)/);
  assert.match(root, /TabView\(selection: \$navigation\.tab\)/);
  const guide = readHostFile('App/HostGuideView.swift');
  assert.match(guide, /\.interactiveDismissDisabled\(!navigation\.completed\)/);
  assert.match(guide, /if !isReplay \{\s*Button\(HostStrings\.text\("guide-later"\)\) \{ safari\.showSettingsHelp = false; navigation\.deferSetup\(\) \}\s*\.accessibilityIdentifier\("guide-later"\)/,
    'deferring depends on no Safari state and never claims activation');
  assert.match(guide, /Button\(role: \.close\) \{ safari\.showSettingsHelp = false; navigation\.closeGuide\(\) \}/);
  assert.match(guide, /ToolbarItem\(placement: \.navigationBarTrailing\) \{ dismissButton \}/);
  assert.match(guide, /\.sheet\(isPresented: \$safari\.showSettingsHelp\)/);
  assert.doesNotMatch(guide, /showActivation|NativeActivationView|review-scope|manual-enabled|skipGuideFallback/);
});

test('guide shares observed Safari state and pins one primary action outside the pages', () => {
  const guide = readHostFile('App/HostGuideView.swift');
  assert.match(guide, /@ObservedObject var safari: HostSafariState/);
  assert.doesNotMatch(guide, /@StateObject private var safari/);
  assert.match(guide, /\.tabViewStyle\([^\n]+\)\s*footer\s*\}/);
  assert.equal(guide.split('accessibilityIdentifier("guide-next")').length, 2);
  assert.match(guide, /page\.action\(extensionStatus: safari\.status, canCheckState: HostSafariState\.canCheckState\)/);
  assert.match(guide, /case \.openSettings, \.viewSteps: safari\.openSettings\(\)\s*case \.next, \.finish, \.confirmManually: navigation\.advance\(\)/);
  assert.match(guide, /accessibilityIdentifier\("guide-next"\)\s*if !HostSafariState\.canCheckState \{ manualConfirmation \}/, 'the manual confirmation sits below the primary action');
  const manual = guide.split('private var manualConfirmation: some View')[1].split('private func pageDot(')[0];
  assert.match(manual, /Button \{ navigation\.finish\(\) \}[\s\S]*?HostStrings\.text\("guide-done"\)/);
  assert.match(manual, /\.opacity\(offered \? 1 : 0\)\s*\.allowsHitTesting\(offered\)\s*\.accessibilityHidden\(!offered\)/, 'its space is reserved, so the primary action never moves');
  assert.doesNotMatch(guide, /\.disabled\(/, 'no guide button is ever disabled');
  assert.match(guide, /ScrollView \{[\s\S]*?\.scrollBounceBehavior\(\.basedOnSize\)/, 'large text stays reachable');
  assert.doesNotMatch(guide, /UIDevice|UIScreen|horizontalSizeClass|verticalSizeClass/);
  const illustrations = readHostFile('App/HostGuideIllustrations.swift');
  assert.match(illustrations, /if HostSafariState\.canCheckState \{\s*Divider\(\)\s*statusRow/, 'no status claim where Safari cannot report one');
  assert.match(illustrations, /Text\(status\.title\)[\s\S]*?accessibilityIdentifier\("guide-extension-status"\)/);
  assert.match(illustrations, /accessibilityIdentifier\("guide-check-again"\)/);
  assert.match(illustrations, /spokenDescription: String \{\s*settingsPath\.replacingOccurrences[^\n]+HostStrings\.text\("illustration-setup-label"\)/, 'VoiceOver hears where to go');
  assert.match(illustrations, /\.accessibilityLabel\(Self\.spokenDescription\)/);
  assert.match(readHostFile('App/HostTheme.swift'), /static let supportingText = Color\.primary\.opacity\(0\.72\)/);
  assert.doesNotMatch(guide + illustrations, /foregroundStyle\(\.secondary\)/, 'guide text keeps a 4.5:1 contrast');
  assert.match(readHostFile('App/HostRootView.swift'), /\.sheet\(isPresented: rootSettingsHelpPresented\)/);
});

test('setup copy treats website access as separate from the extension switch', () => {
  assert.equal(value('en', 'extension-enabled'), 'Extension is on');
  assert.equal(value('ja', 'extension-enabled'), '機能拡張はオン');
  assert.match(value('en', 'home-subtitle-enabled'), /website access/i);
  assert.match(value('ja', 'home-subtitle-enabled'), /サイトの許可/);
  assert.match(value('en', 'extension-help-footer'), /All Websites/);
  assert.match(value('ja', 'extension-help-footer'), /すべてのWebサイト/);
  assert.equal(value('en', 'guide-later'), 'Later');
  assert.equal(value('ja', 'guide-later'), 'あとで');
  assert.match(readHostFile('App/HostGuideIllustrations.swift'), /HostStrings\.text\("illustration-all-sites"\)/);
  assert.match(readHostFile('App/HostComponents.swift'), /HostStrings\.text\("extension-help-footer"\)/);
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
    assert.match(source, /\.swipeActions\(edge: \.trailing, allowsFullSwipe: false\) \{ deleteButton\(/, 'a full swipe cannot delete');
    assert.match(source, /\.contextMenu \{ deleteButton\(/);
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

test('the site editor collapses the password policy and never fails on hidden classes', () => {
  const editor = readHostFile('Settings/NativeSiteBehaviorsView.swift').split('private struct NativeSiteEditor: View')[1];
  assert.match(editor, /if site\.fillPassword \{\s*NativePasswordPolicySection\(policy: \$passwordPolicy, prefix: "site"\)\s*\}/);
  assert.match(editor, /\(!site\.fillPassword \|\| passwordPolicy\.hasClass\)/);
  assert.match(editor, /saved\.passwordPolicy = passwordPolicy\.hasClass \? passwordPolicy : initialPasswordPolicy/);
});

test('Home and Settings use one name for the default behavior', () => {
  for (const [language, name] of [['en', 'Default behavior'], ['ja', '既定の動作']]) {
    assert.equal(value(language, 'overview-default'), name);
    assert.equal(value(language, 'default-behavior'), name);
    assert.ok(value(language, 'site-defaults').toLowerCase().includes(name.toLowerCase()), language);
  }
});

test('a rejected entry is reported inline in the footer of its field', () => {
  for (const file of ['Settings/NativeExcludedSitesView.swift', 'Settings/NativeSiteBehaviorsView.swift']) {
    assert.match(readHostFile(file), /\} footer: \{\s*Text\(HostStrings\.text\("origin-help"\)\)[^\n]*\s*\.modifier\(NativeInputFooter\(model: model\)\)/, file);
  }
  const notice = readHostFile('Settings/NativePolicyNotice.swift').split('struct NativePolicyNotice: View')[0];
  assert.match(notice, /if let code = model\.inputErrorCode \{[\s\S]*?accessibilityIdentifier\("native-input-error"\)/);
  assert.match(notice, /struct NativeInputFooter: ViewModifier \{[\s\S]*?content\s*NativeInputNotice\(model: model\)/);
  assert.doesNotMatch(notice, /\.alert\(|Section/, 'a rejected entry adds no dialog or row');
});

test('discarding an import candidate asks first with a destructive button', () => {
  const notice = readHostFile('Settings/NativePolicyNotice.swift');
  assert.match(notice, /Button\(HostStrings\.text\("discard-import"\), role: \.destructive\) \{ discarding = candidate \}/);
  const alert = notice.split('.alert(HostStrings.text("discard-import"), isPresented: $discarding.isPresent(), presenting: discarding) { item in')[1];
  assert.ok(alert);
  assert.match(alert, /"cancel"\), role: \.cancel\) \{\}/);
  assert.match(alert, /role: \.destructive\) \{ model\.discard\(item\) \}\s*\.accessibilityIdentifier\("discard-import-confirm"\)/);
  assert.equal((app() + settings()).split('model.discard(').length, 2, 'discard runs only from its confirmation');
});

test('settings uses a native split view in regular width and one stack otherwise', () => {
  const foundation = readHostFile('App/HostModels.swift').split('#if canImport(UIKit)')[0];
  assert.match(foundation, /enum HostSettingsDestination: String, CaseIterable, Hashable/);
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /@State private var settingsDestination: HostSettingsDestination\? = \.siteBehavior/);
  assert.match(root, /if horizontalSizeClass == \.regular \{\s*NavigationSplitView\(columnVisibility: \$settingsColumns\)/);
  assert.match(root, /List\(selection: \$settingsDestination\)/);
  assert.match(root, /\.listStyle\(\.sidebar\)/);
  assert.match(root, /\.navigationSplitViewColumnWidth\(HostSettingsLayout\.sidebarWidth\)/);
  assert.match(root, /NavigationStack \{ settingsDetail \}\.id\(settingsDestination\)/, 'changing the selection resets the detail stack');
  assert.match(root, /NavigationStack \{\s*List \{\s*settingsSections\(split: false\)/);
  for (const id of ['site-behavior-link', 'about-link', 'appearance-picker', 'native-reset', 'show-guide']) assert.match(root, new RegExp(`accessibilityIdentifier\\("${id}"\\)`));
  assert.doesNotMatch(root, /settings-activate|settings-detail-activate|scope-first|review-scope/);
  assert.doesNotMatch(app(), /NavigationView\s*\{/);
});

test('Home is an informative dashboard with one title and no invented values', () => {
  const root = readHostFile('App/HostRootView.swift');
  const home = root.slice(root.indexOf('struct HostHomeView: View'));
  assert.match(home, /\.navigationTitle\("iFakerX"\)/);
  assert.equal(home.split('"iFakerX"').length, 2, 'the title is not repeated in the content');
  assert.doesNotMatch(home, /home-title/);
  for (const [key, destination] of [['overview-default', 'openDefaults'], ['excluded-sites', '\\{ navigation\\.tab = \\.whitelist \\}'],
    ['site-overrides', 'openSiteBehavior'], ['setup-guide', '\\{ navigation\\.showGuide\\(\\) \\}']]) {
    assert.match(home, new RegExp(`overviewRow\\("${key}", symbol: "[^"]+", action: ${destination}`), key);
  }
  assert.match(home, /\.accessibilityIdentifier\("home-" \+ key\)/);
  assert.match(home, /policy\.map [^\n]+\?\? "—"/);
  assert.match(home, /count\.map [^\n]+\?\? "—"/, 'unreadable settings are not reported as zero sites');
  assert.match(home, /NativePolicyNotice\(model: model, showReloadButton: false\)/, 'Home keeps one reload action, in its status card');
  assert.match(home, /accessibilityIdentifier\("home-reload-settings"\)/);
  assert.equal((root + settings()).split('showReloadButton: false').length, 2, 'every other screen keeps the reload button beside its error');
  assert.match(readHostFile('Settings/NativeSettingsModel.swift'), /var canEdit: Bool \{ snapshot != nil && errorCode == nil \}/, 'any store error puts Home into the state that offers reload');
});

test('Home claims only the observed extension state and asks for attention when settings are unreadable', () => {
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /HostHomeState\(extensionStatus: safari\.status, settingsState: model\.settingsState\)/);
  assert.match(root, /Text\(homeState\.title\)\.accessibilityIdentifier\("extension-status"\)/);
  assert.match(root, /Text\(homeState\.subtitle\)[\s\S]*?accessibilityIdentifier\("home-status-detail"\)/);
  assert.match(root, /if homeState\.isEnabled \{ return \.green \}/);
  assert.equal(root.split('.green').length, 2, 'only an observed enabled state is green');
  assert.doesNotMatch(root, /safari\.status\.(?:isEnabled|homeTitle|homeSymbol)/);
  assert.match(root, /homeState\.needsReload \{\s*Button[^\n]+model\.reload\(\)[\s\S]*?HostPrimaryButton[\s\S]*?else if homeState\.isWarning[\s\S]*?HostPrimaryButton[\s\S]*?\} else \{[\s\S]*?HostSecondaryButton/);
  assert.match(root, /return homeState\.isWarning \? \.orange : \.secondary/, 'a state Safari cannot report is not a warning');
  assert.match(root, /let policy = model\.settingsState == \.ready \? model\.snapshot\?\.policy : nil/, 'possibly outdated values are hidden until a reload succeeds');
  for (const language of ['en', 'ja']) {
    for (const key of ['home-settings-reload', 'home-subtitle-reload', 'error-native-unavailable', 'error-native-busy', 'error-stale-settings']) {
      assert.doesNotMatch(value(language, key), /stopped|停止/, `${language} ${key} must not claim that filling stopped`);
    }
  }
});

test('the reload reminder is a self-dismissing overlay and store errors stay inline', () => {
  const [notice, toast] = readHostFile('Settings/NativePolicyNotice.swift').split('struct NativePolicyNotice: View')[1].split('struct NativeReloadToast: View');
  assert.doesNotMatch(notice, /reloadNeeded|reload-needed/);
  assert.match(notice, /accessibilityIdentifier\("native-reload"\)/);
  assert.match(notice, /\} footer: \{\s*Label\(HostStrings\.text\("error-" \+ code\)[\s\S]*?accessibilityIdentifier\("native-error"\)/);
  assert.doesNotMatch(toast, /Section/);
  assert.match(toast, /accessibilityIdentifier\("reload-needed"\)/);
  assert.match(toast, /model\.dismissReloadNotice\(\)[\s\S]*?accessibilityIdentifier\("native-reload-dismiss"\)/);
  assert.match(toast, /\.task\(id: model\.showsReloadNotice\) \{\s*guard model\.showsReloadNotice else \{ return \}[\s\S]*?do \{ try await Task\.sleep\(nanoseconds: 5_000_000_000\) \} catch \{ return \}\s*model\.dismissReloadNotice\(\)/,
    'a cancelled wait keeps the reminder pending');
  const root = readHostFile('App/HostRootView.swift');
  assert.equal(root.split('.overlay(alignment: .bottom) { NativeReloadToast(model: model)').length, 4, 'Home, excluded sites and settings');
});

test('native screens expose no operating-scope confirmation or hidden setup prerequisite', () => {
  const source = app() + settings();
  assert.doesNotMatch(source, /showActivation|NativeActivationView|review-scope|scope-first|review-in-app|model\.isActive/);
  assert.match(source, /NativeExcludedSitesView\(model: model\)/);
  assert.doesNotMatch(source, /HostSiteHelp|showSiteHelp|site-access-guide/);
  assert.match(source, /"illustration-all-sites"/);
});

test('native excluded sites use a searchable system list, section footer and toolbar Add', () => {
  const source = readHostFile('Settings/NativeExcludedSitesView.swift');
  const list = source.slice(source.indexOf('struct NativeExcludedSitesView: View'), source.indexOf('private struct NativeExcludedEditor: View'));
  assert.match(list, /footer:\s*\{\s*Text\(HostStrings\.text\("excluded-description"\)\)\.accessibilityIdentifier\("excluded-footer"\)/);
  assert.match(list, /accessibilityIdentifier\("excluded-list"\)\s*\.modifier\(NativeSiteSearchable\(text: \$searchText, hasSites: /);
  assert.match(list, /ToolbarItem\(placement: \.primaryAction\)[\s\S]*?HostStrings\.text\("add"\)/);
  assert.match(list, /ContentUnavailableView \{[\s\S]*?excluded-empty/);
  assert.doesNotMatch(list, /isActive|activate|scope/);
  assert.equal(value('ja', 'excluded-sites'), '除外サイト');
  assert.doesNotMatch(strings('ja'), /ホワイトリスト/);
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
  assert.match(editor, /if behavior\.fillPassword \{\s*NativePasswordPolicySection\(policy: passwordPolicy, prefix: "defaults", protectLastClass: true\)/,
    'the password policy is collapsed while password filling is off');
  assert.equal(editor.split('NativePasswordPolicySection(').length, 2);
  for (const [language, pattern] of [['en', /[Ee]xcluded sites/], ['ja', /除外サイト/]]) {
    for (const key of ['default-behavior', 'defaults-description', 'defaults-scope', 'defaults-auto-title', 'defaults-auto-warning']) {
      assert.ok(value(language, key), `${language} ${key}`);
    }
    assert.match(value(language, 'defaults-scope'), pattern);
    assert.doesNotMatch(value(language, 'site-defaults'), /touch|触れ/, `${language} stale default description`);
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
