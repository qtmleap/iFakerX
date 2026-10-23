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
  assert.match(source, /store\.replaceSelectedAddress\(address, expectedRevision: catalogRevision\)/);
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
  assert.match(addSheet, /State\(initialValue: model\.setupRevision\)/);
  assert.match(addSheet, /Button\(HmeStrings\.text\("hme-use"\)\)[\s\S]*?\.disabled\(!model\.canAddAddress \|\| candidate == nil \|\| expectedRevision == nil\)/);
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
