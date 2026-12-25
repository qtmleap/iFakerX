import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const read = (path) => fs.readFile(new URL(path, import.meta.url), 'utf8');

test('native settings shows one read-only address and an Apple setup action', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  assert.match(source, /Toggle\(HmeStrings\.text\("hme-switch"\)/);
  assert.match(source, /accessibilityIdentifier\("hme-selected-address"\)/);
  assert.match(source, /\.sheet\(/);
  assert.match(source, /NavigationStack/);
  assert.match(source, /ToolbarItem\(placement: \.cancellationAction\)/);
  assert.match(source, /ToolbarItem\(placement: \.confirmationAction\)/);
  assert.match(source, /textContentType = \.emailAddress/);
  assert.match(source, /keyboardType = \.emailAddress/);
  assert.match(source, /"hme-apple-receiver"/);
  assert.match(source, /scenePhase/);
  assert.match(source, /model\.addAndSelect/);
  assert.match(source, /store\.replaceSelectedAddress\(address, expectedRevision: pinned\.catalog, expectedPreferencesRevision: pinned\.preferences\)/);
  assert.doesNotMatch(source, /System email input probe|systemEmail/);
  const mainView = source.split('struct HmeSettingsView: View')[1].split('struct HmeAppleSetupSheet: View')[0];
  assert.doesNotMatch(mainView, /TextField|ForEach|onDelete|model\.(select|remove)\(/);
  assert.match(mainView, /Text\(address\)/);
  assert.match(mainView, /"hme-setup" : "hme-change"/);
  assert.doesNotMatch(source, /\bTextField\(/);
  assert.doesNotMatch(source, /onChange\(of: scenePhase\) \{ _,/);
});

test('native store and bridge expose only the strict selected-address contract', async () => {
  const store = await read('../experimental/hme/native/HmeStore.swift');
  const bridge = await read('../experimental/hme/native/HmeBridge.swift');
  assert.match(store, /hme-catalog\.v1\.json/);
  assert.match(store, /FileProtectionComplete|\.complete/);
  assert.ok(store.indexOf('FileProtectionType.complete') < store.indexOf('var offset = 0'), 'Protect the temporary file before writing any address bytes');
  assert.match(store, /catalog-full/);
  assert.match(store, /invalid-address/);
  assert.match(bridge, /"get-selected"/);
  assert.match(bridge, /settings-changed/);
  assert.doesNotMatch(bridge, /"(add|select|remove)-address"/);
  assert.doesNotMatch(bridge, /"(?:begin|claim|record-candidate|mark-uncertain|mark-confirmed|read-operation)"/);
});

test('address addition follows the iCloud+ toggle in the view and open sheet', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  const mainView = source.split('struct HmeSettingsView: View')[1].split('struct HmeAppleSetupSheet: View')[0];
  const addSheet = source.split('struct HmeAppleSetupSheet: View')[1].split('struct HmeSettingsLink: View')[0];
  assert.match(source, /var canAddAddress: Bool \{ enabled && canEdit && catalogRevision != nil \}/);
  assert.match(mainView, /\.disabled\(!model\.canAddAddress\)/);
  assert.match(mainView, /\.onChange\(of: model\.canAddAddress\) \{ canAdd in if !canAdd \{ adding = false \} \}/);
  assert.match(addSheet, /HmeAppleAddressReceiver\(active: model\.canAddAddress/);
  assert.match(addSheet, /model\.addAndSelect\(candidate, expectedRevision: expectedRevision\)/);
  assert.match(addSheet, /State\(initialValue: HmeSetupState\(revision: model\.setupRevision\)\)/);
  assert.match(addSheet, /Button\(HmeStrings\.text\("hme-use"\)\)[\s\S]*?\.disabled\(!setup\.canUse\(canAdd: model\.canAddAddress\)\)/);
});

test('Apple receiver requests OS suggestions without a manual form or paste/drop workflow', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  assert.match(source, /final class HmeAppleReceiverField: UITextField/);
  assert.match(source, /override func didMoveToWindow/);
  assert.match(source, /becomeFirstResponder\(\)/);
  assert.match(source, /override func paste\(_ sender: Any\?\) \{\}/);
  assert.match(source, /textDropDelegate = context\.coordinator/);
  assert.match(source, /UITextDropProposal\(operation: \.cancel\)/);
  assert.match(source, /textDragInteraction\?\.isEnabled = false/);
  assert.doesNotMatch(source, /isHidden = true|inputView =|shouldChangeCharactersIn|ASAuthorizationAppleIDProvider|privaterelay/);
  assert.match(source, /Text\(candidate\)/);
  assert.match(source, /hmeNormalizeAddress\(field\.text \?\? ""\)/);
  assert.doesNotMatch(source, /enabled = false; canEdit = false; revision = nil; errorCode = nil/);
});

test('catalog strings exist in en and ja', async () => {
  for (const lang of ['en', 'ja']) {
    const strings = await read(`../experimental/hme/locales/${lang}.lproj/ExperimentalHme.strings`);
    for (const key of ['hme-selected', 'hme-setup', 'hme-change', 'hme-cancel', 'hme-use', 'hme-guidance', 'hme-open-keyboard', 'hme-no-suggestion', 'hme-catalog-error', 'hme-invalid-address', 'hme-no-addresses']) {
      assert.match(strings, new RegExp(`"${key}" = `), `${lang} ${key}`);
    }
    assert.doesNotMatch(strings, /paste an existing|作成済みの匿名アドレスを使います|一覧から削除/);
  }
});

test('setup sheet warns, allows choosing again and confirms before saving an address', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  const sheet = source.split('struct HmeAppleSetupSheet: View')[1].split('final class HmeAppleReceiverField')[0];
  const [chosen, waiting] = sheet.split('if let candidate {')[1].split('} else {');
  assert.match(chosen, /Text\(candidate\)/);
  assert.match(chosen, /accessibilityIdentifier\("hme-candidate-warning"\)/);
  assert.match(chosen, /Button\(HmeStrings\.text\("hme-choose-again"\)\) \{ restart\(\) \}/);
  assert.match(waiting, /"hme-avoid-personal-email"/);
  assert.match(sheet, /private func restart\(\) \{ setup\.restart\(revision: model\.setupRevision\) \}/);
  assert.match(sheet, /Button\(HmeStrings\.text\("hme-use"\)\) \{ setup\.requestUse\(canAdd: model\.canAddAddress\) \}/);
  const alert = sheet.split('.alert(HmeStrings.text("hme-confirm-title"), isPresented: confirmingUse)')[1].split('.onChange')[0];
  assert.match(alert, /"hme-cancel"\), role: \.cancel/);
  assert.match(alert, /Button\(HmeStrings\.text\("hme-confirm-use"\)\) \{ useCandidate\(\) \}/);
  assert.match(alert, /\[candidate, HmeStrings\.text\("hme-confirm-message"\)\]/);
  assert.equal(sheet.split('useCandidate()').length, 3, 'Only the alert may save the candidate');
  assert.equal(sheet.split('model.addAndSelect(').length, 2);
  assert.match(sheet, /\.onChange\(of: model\.canAddAddress\) \{ canAdd in setup\.availabilityChanged\(canAdd: canAdd\) \}/);
});

test('a refused save refreshes the expected revision before another attempt', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  assert.match(source, /let saved = model\.addAndSelect\(candidate, expectedRevision: expectedRevision\)\s*setup\.finishSave\(saved: saved, canAdd: model\.canAddAddress, revision: model\.setupRevision\)\s*if saved \{ isPresented = false \}/);
});

test('setup sheet content scrolls while its toolbar and alert stay outside the scroll view', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  const body = source.split('struct HmeAppleSetupSheet: View')[1].split('private func restart()')[0];
  const scroll = /\n( +)NavigationStack \{\n\1    ScrollView \{\n\1        VStack\(spacing: 24\) \{\n([\s\S]*?)\n\1    \}\n([\s\S]*)/.exec(body);
  assert.ok(scroll, 'NavigationStack must directly wrap ScrollView and VStack');
  for (const identifier of ['hme-candidate-warning', 'hme-choose-again', 'hme-avoid-personal-email', 'hme-retry', 'hme-catalog-error']) assert.ok(scroll[2].includes(`"${identifier}"`), identifier);
  const identified = (source, identifier) => source.split(`.accessibilityIdentifier("${identifier}")`).length - 1;
  for (const identifier of ['hme-retry', 'hme-catalog-error']) assert.equal(identified(scroll[2], identifier), 1, `${identifier} is identified once inside the scroll content`);
  for (const identifier of ['hme-setup-scroll', 'hme-cancel', 'hme-use', 'hme-confirm-use']) assert.equal(identified(scroll[3], identifier), 1, `${identifier} is identified once outside the scroll content`);
  assert.match(scroll[2], /Button\(HmeStrings\.text\("hme-retry"\)\) \{ restart\(\) \}\s*\.disabled\(!model\.canAddAddress\)\s*\.accessibilityIdentifier\("hme-retry"\)/);
  assert.match(scroll[3], /^ +\.scrollDismissesKeyboard\(\.never\)\s*\.accessibilityIdentifier\("hme-setup-scroll"\)/);
  assert.match(scroll[3], /\.cancellationAction\) \{\s*Button[^\n]*\s*\.accessibilityIdentifier\("hme-cancel"\)/);
  assert.match(scroll[3], /\.disabled\(!setup\.canUse\(canAdd: model\.canAddAddress\)\)\s*\.accessibilityIdentifier\("hme-use"\)/);
  assert.match(scroll[3], /\{ useCandidate\(\) \}\s*\.accessibilityIdentifier\("hme-confirm-use"\)/);
  assert.doesNotMatch(scroll[2], /maxHeight: \.infinity/);
  assert.match(scroll[3], /^ +\.scrollDismissesKeyboard\(\.never\)/);
  assert.match(scroll[3], /\.toolbar \{[\s\S]*\.alert\(/);
  assert.match(source, /#available\(iOS 17\.0, \*\)/);
});

test('misregistration warnings are localized symmetrically', async () => {
  const [english, japanese] = await Promise.all(['en', 'ja'].map(async lang => {
    const strings = await read(`../experimental/hme/locales/${lang}.lproj/ExperimentalHme.strings`);
    return new Map([...strings.matchAll(/^"([^"]+)" = "([^"]+)";$/gm)].map(match => [match[1], match[2]]));
  }));
  assert.deepEqual([...english.keys()], [...japanese.keys()]);
  for (const key of ['hme-avoid-personal-email', 'hme-candidate-warning', 'hme-choose-again', 'hme-confirm-title', 'hme-confirm-message', 'hme-confirm-use']) assert.ok(english.has(key), key);
  for (const key of ['hme-avoid-personal-email', 'hme-candidate-warning', 'hme-confirm-message']) {
    assert.match(english.get(key), /personal Apple Account/);
    assert.match(japanese.get(key), /個人用のApple Account/);
  }
});
