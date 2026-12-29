import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { activeSource, hostSourceFiles, readHostFile } from './helpers/native-sources.js';

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const value = (language, key) => new RegExp(`^"${key}" = "(.+)";$`, 'm').exec(read(`release/host/${language}.lproj/Localizable.strings`))?.[1];
const behaviors = () => readHostFile('Settings/NativeSiteBehaviorsView.swift');
const excluded = () => readHostFile('Settings/NativeExcludedSitesView.swift');
const root = () => readHostFile('App/HostRootView.swift');

test('an open editor moves to the latest revision after a reload', () => {
  const observed = /\.onChange\(of: model\.canEdit \? model\.snapshot\?\.revision : nil\)/;
  assert.match(excluded(), observed);
  assert.match(excluded(), /if let revision \{ expectedRevision = revision \}/);
  const editor = behaviors().split('private struct NativeSiteEditor: View')[1];
  assert.match(editor, observed);
  assert.match(editor, /model\.saveSite\(saved, originalOrigin: originalOrigin, expectedRevision: expectedRevision, /);
  assert.doesNotMatch(editor, /expectedRevision: selection\.revision/);
  for (const key of ['site-removed-elsewhere', 'site-changed-elsewhere']) {
    assert.ok(editor.includes(`conflictKey = "${key}"`), key);
    for (const language of ['en', 'ja']) assert.ok(value(language, key), `${language} ${key}`);
  }
});

const fixture = `import Foundation

func require(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\\n").utf8))
        exit(1)
    }
}

@MainActor
func run() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = NativePolicyStore(directory: directory)
    // Both run store jobs on the caller, so every outcome is known as soon as a call returns.
    let editor = NativeSettingsModel(store: store, worker: .immediate())
    let other = NativeSettingsModel(store: store, worker: .immediate())
    editor.reload()
    let origin = "https://shop.example.com"
    var draft = editor.newSiteOverride(origin: origin)
    draft.mode = "auto"
    draft.autoApproved = true
    require(editor.saveSite(draft, originalOrigin: nil, expectedRevision: editor.snapshot?.revision, approvedOrigin: origin), "seed")
    let opened = editor.snapshot!.revision
    var latest = NativeSiteRebase(policy: editor.snapshot!.policy, originalOrigin: origin)
    require(!latest.removed && !latest.revokesApproval && latest.stored == draft, "an untouched rule keeps its approval")

    other.reload()
    require(other.removeSite(origin, expectedRevision: other.snapshot?.revision), "concurrent removal")
    require(!editor.saveSite(draft, originalOrigin: origin, expectedRevision: opened) && editor.errorCode == "stale-settings", "conflict")
    editor.reload()
    latest = NativeSiteRebase(policy: editor.snapshot!.policy, originalOrigin: origin)
    require(latest.removed && latest.revokesApproval && latest.stored == nil, "removal is reported")
    let revision = editor.snapshot!.revision
    require(!editor.saveSite(draft, originalOrigin: nil, expectedRevision: revision, approvedOrigin: ""), "no silent re-approval")
    require(editor.inputErrorCode == NativeSettingsModel.approvalNeededCode, "approval is asked again")
    require(editor.saveSite(draft, originalOrigin: nil, expectedRevision: revision, approvedOrigin: origin), "saved after approval")

    other.reload()
    var confirm = draft
    confirm.mode = "confirm"
    confirm.autoApproved = false
    require(other.saveSite(confirm, originalOrigin: origin, expectedRevision: other.snapshot?.revision), "concurrent change")
    editor.reload()
    latest = NativeSiteRebase(policy: editor.snapshot!.policy, originalOrigin: origin)
    require(!latest.removed && latest.revokesApproval && latest.stored?.mode == "confirm", "revoked approval is reported")

    require(NativeSiteRebase(policy: editor.snapshot!.policy, originalOrigin: nil).revokesApproval, "confirming defaults approve nothing")
    require(editor.updateDefaults { $0.mode = "auto"; $0.autoApproved = true }, "automatic defaults")
    let added = NativeSiteRebase(policy: editor.snapshot!.policy, originalOrigin: nil)
    require(!added.removed && !added.revokesApproval, "approved defaults still cover a new rule")
    print("Editor rebase passed")
}

try MainActor.assumeIsolated { try run() }
`;

test('rebasing a site draft never restores a removed approval silently', { skip: process.platform !== 'darwin', timeout: 120000 }, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-rebase-'));
  try {
    const main = path.join(directory, 'main.swift'), binary = path.join(directory, 'rebase');
    fs.writeFileSync(main, fixture);
    const sources = [...hostSourceFiles('policy'), ...['App/HostModels.swift', 'Settings/NativeSettingsModel.swift', 'Settings/NativeSiteBehaviorsView.swift']
      .map(name => path.join(hostSourceFiles('policy')[0], '../..', name)), main];
    const compile = spawnSync('xcrun', ['swiftc', ...sources, '-o', binary], { encoding: 'utf8', timeout: 90000 });
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const result = spawnSync(binary, [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /Editor rebase passed/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('resetting goes through one hook and says what it removes', () => {
  const reset = conditions => /private func resetAppSettings\(\) \{\n([\s\S]*?)\n    \}\n/.exec(activeSource(root(), conditions))[1].replace(/\s+/g, ' ').trim();
  assert.equal(reset([]), 'model.reset()', 'the standard app has nothing else to reset');
  for (const conditions of [['IFAKERX_HME_PUBLIC'], ['DEBUG', 'IFAKERX_HME_EXPERIMENT']]) {
    assert.match(reset(conditions), /^\/\/ HME first: [^.]+\. Task \{ if await hmeModel\.confirmed\(\{ hmeModel\.reset\(\) \}\) \{ model\.reset\(\) \} \}$/);
  }
  assert.match(root(), /role: \.destructive\) \{ resetAppSettings\(\) \}/);
  assert.match(value('en', 'reset-warning'), /Hide My Email.*stay active in iCloud/);
  assert.match(value('ja', 'reset-warning'), /「メールを非公開」.*iCloudで無効になりません/);
});

test('search appears only for a list with sites or an active search', () => {
  assert.match(excluded(), /if hasSites \|\| !text\.isEmpty \{ content\.searchable\(text: \$text\) \}\s*else \{ content \}/);
  for (const source of [excluded(), behaviors()]) assert.match(source, /\.modifier\(NativeSiteSearchable\(text: \$searchText, /);
  assert.equal((excluded() + behaviors()).split('.searchable(').length, 2);
});

test('every site field accepts a bare domain and waits for confirmed writes', () => {
  assert.match(read('experimental/hme/native/HmeSiteRulesView.swift'), /let normalized = NativeOrigin\.addingDefaultScheme\(origin\)[\s\S]*await model\.confirmed\(\{ model\.addExcludedOrigin\(normalized\) \}\)/);
  assert.match(excluded(), /await model\.confirmed\(\{ model\.addExcluded\(candidate, expectedRevision: expectedRevision\) \}\)/);
  assert.match(behaviors(), /await model\.confirmed\(\{\s*model\.saveSite\(saved, originalOrigin: originalOrigin, expectedRevision: expectedRevision, approvedOrigin: approvedOrigin\)/);
});

test('an editor cannot change or resubmit while its save is pending', () => {
  const editors = [behaviors().split('private struct NativeSiteEditor: View')[1], excluded().split('private struct NativeExcludedEditor: View')[1],
    read('experimental/hme/native/HmeSiteRulesView.swift').split('struct HmeSiteRuleAddSheet: View')[1]];
  for (const editor of editors) {
    assert.match(editor, /private func save\(\) \{\s*(?:\/\/[^\n]*\s*)?guard !saving else \{ return \}\s*saving = true/);
    assert.match(editor, /Task \{\s*defer \{ saving = false \}/);
    assert.match(editor, /\n {12}\}\n {12}\.disabled\(saving\)\n/, 'the form inputs are disabled');
    assert.match(editor, /\.disabled\(saving \|\| [^\n]+\)\s*\.accessibilityIdentifier\("[a-z-]+-save"\)/);
  }
});

test('Home opens the default editor itself and lists the guide once', () => {
  assert.match(root(), /\.navigationDestination\(isPresented: \$showsDefaults\) \{ NativeDefaultsEditor\(model: model\) \}/);
  assert.match(root(), /if model\.canEdit \{ showsDefaults = true \}\s*else \{ openSiteBehavior\(\) \}/);
  assert.match(root(), /!HostSafariState\.canCheckState && homeState == \.safari\(\.unknown\)/);
  assert.match(root(), /if !statusCardShowsSetupSteps \{\s*overviewRow\("setup-guide"/);
});

test('the reload reminder is announced and waits for VoiceOver users', () => {
  const toast = readHostFile('Settings/NativePolicyNotice.swift').split('struct NativeReloadToast: View')[1];
  assert.match(toast, /announce\(\)[\s\S]*?guard !UIAccessibility\.isVoiceOverRunning else \{ return \}[\s\S]*?do \{ try await Task\.sleep/);
  assert.match(toast, /UIAccessibility\.post\(notification: \.announcement, argument: /);
});

test('About credits the data sources and states the phone data expiry that ships', () => {
  const about = readHostFile('App/HostAboutView.swift');
  const { expiresAt } = JSON.parse(read('data/phones/metadata.json'));
  const lastDayInJapan = new Date(Date.parse(expiresAt) - 1 + 9 * 3600000).toISOString().slice(0, 10);
  assert.ok(about.includes(`phoneDataExpiry = "${lastDayInJapan}"`), lastDayInJapan);
  for (const key of ['data-sources', 'source-postal', 'source-postal-detail', 'source-phone', 'source-phone-detail', 'phone-data-expiry']) {
    assert.ok(about.includes(`"${key}"`), key);
    for (const language of ['en', 'ja']) assert.ok(value(language, key), `${language} ${key}`);
  }
});
