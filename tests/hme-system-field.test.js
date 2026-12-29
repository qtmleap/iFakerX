import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const read = (path) => fs.readFile(new URL(path, import.meta.url), 'utf8');
const native = name => read(`../experimental/hme/native/${name}.swift`);

test('native settings lists read-only addresses and an Apple setup action', async () => {
  const model = await native('HmeSettingsModel');
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  assert.match(source, /Toggle\(HmeStrings\.text\("hme-switch"\)/);
  assert.match(source, /\.sheet\(/);
  assert.match(source, /NavigationStack/);
  assert.match(source, /ToolbarItem\(placement: \.cancellationAction\)/);
  assert.match(source, /ToolbarItem\(placement: \.confirmationAction\)/);
  assert.match(source, /textContentType = \.emailAddress/);
  assert.match(source, /keyboardType = \.emailAddress/);
  assert.match(source, /"hme-apple-receiver"/);
  assert.match(source, /scenePhase/);
  assert.match(source, /model\.addAndSelect/);
  assert.match(model, /store\.appendAndSelect\(address, expectedRevision: pinned\.catalog, expectedPreferencesRevision: pinned\.preferences\)/);
  assert.doesNotMatch(source, /System email input probe|systemEmail/);
  const mainView = source.split('struct HmeSettingsView: View')[1].split('struct HmeAppleSetupSheet: View')[0];
  assert.doesNotMatch(mainView, /TextField|onDelete/);
  assert.match(mainView, /ForEach\(model\.entries, id: \\\.id\) \{ entry in\s*HmeAliasRow\(model: model, entry: entry, deleting: \$deletingAlias\)/);
  assert.match(mainView, /Button \{ model\.select\(entry\.id\) \}[\s\S]*?\.buttonStyle\(\.plain\)[\s\S]*?\.accessibilityIdentifier\("hme-alias-select-\\\(entry\.address\)"\)/);
  assert.match(mainView, /\.accessibilityAddTraits\(selected \? \.isSelected : \[\]\)/, 'the selected row is the only statement of the selected address');
  assert.match(mainView, /\.swipeActions\(edge: \.trailing, allowsFullSwipe: false\) \{ deleteButton \}\s*\.contextMenu \{ deleteButton \}/);
  assert.match(mainView, /Button\(role: \.destructive\) \{ deleting = entry \}[^\n]*\s*\.accessibilityIdentifier\("hme-alias-delete-\\\(entry\.address\)"\)/);
  assert.match(mainView, /HmeSiteRulesSection\(model: model, deleting: \$deletingOrigin\)/);
  assert.match(mainView, /Text\(entry\.address\)/);
  assert.match(mainView, /if model\.selectedAddress == nil \{\s*Text\(HmeStrings\.text\("hme-no-addresses"\)\)/);
  assert.match(mainView, /"hme-setup" : "hme-add"/);
  assert.doesNotMatch(source, /\bTextField\(/);
  assert.doesNotMatch(source, /onChange\(of: scenePhase\) \{ _,/);
});

test('native store and bridge expose only the strict selected-address contract', async () => {
  const store = await native('HmeStore');
  const bridge = await native('HmeBridge');
  assert.match(store, /hme-catalog\.v1\.json/);
  assert.match(store, /FileProtectionComplete|\.complete/);
  assert.ok(store.indexOf('FileProtectionType.complete') < store.indexOf('var offset = 0'), 'Protect the temporary file before writing any address bytes');
  assert.match(store, /catalog-full/);
  assert.match(store, /invalid-address/);
  assert.match(bridge, /"get-selected"/);
  assert.match(bridge, /settings-changed/);
  assert.doesNotMatch(bridge, /"(add|select|remove)-(?:address|excluded-origin)"/);
  assert.doesNotMatch(bridge, /"(?:begin|claim|record-candidate|mark-uncertain|mark-confirmed|read-operation)"/);
});

test('address addition follows the iCloud+ toggle in the view and open sheet', async () => {
  const source = await read('../experimental/hme/native/HmeSettingsView.swift');
  const mainView = source.split('struct HmeSettingsView: View')[1].split('struct HmeAppleSetupSheet: View')[0];
  const addSheet = source.split('struct HmeAppleSetupSheet: View')[1].split('struct HmeSettingsLink: View')[0];
  const model = await native('HmeSettingsModel');
  assert.match(model, /var canAddAddress: Bool \{ enabled && canEdit && catalogRevision != nil \}/);
  assert.match(model, /var canAddMoreAddresses: Bool \{ canAddAddress && !isFull \}/);
  assert.match(mainView, /\.disabled\(!model\.canAddMoreAddresses\)\s*\.accessibilityIdentifier\("hme-setup-address"\)/);
  assert.match(mainView, /\.onChange\(of: model\.canAddAddress\) \{ canAdd in if !canAdd \{ adding = false \} \}/);
  assert.match(addSheet, /HmeAppleAddressReceiver\(active: model\.canAddAddress/);
  assert.match(addSheet, /model\.addAndSelect\(candidate, expectedRevision: expectedRevision\)/);
  assert.match(addSheet, /State\(initialValue: HmeSetupState\(revision: model\.setupRevision\)\)/);
  assert.match(addSheet, /Button\(HmeStrings\.text\("hme-use"\)\)[\s\S]*?\.disabled\(saving \|\| !setup\.canUse\(canAdd: model\.canAddAddress\)\)/);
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
  assert.doesNotMatch(await native('HmeSettingsModel'), /enabled = false; canEdit = false; revision = nil; errorCode = nil/);
});

test('catalog strings exist in en and ja', async () => {
  for (const lang of ['en', 'ja']) {
    const strings = await read(`../experimental/hme/locales/${lang}.lproj/ExperimentalHme.strings`);
    for (const key of ['hme-selected', 'hme-setup', 'hme-add', 'hme-alias-delete', 'hme-alias-limit', 'hme-cancel', 'hme-use', 'hme-guidance', 'hme-open-keyboard', 'hme-no-suggestion', 'hme-catalog-error', 'hme-invalid-address', 'hme-no-addresses']) {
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
  assert.match(source, /let saved = await model\.confirmed \{ model\.addAndSelect\(candidate, expectedRevision: expectedRevision\) \}\s*setup\.finishSave\(saved: saved, canAdd: model\.canAddAddress, revision: model\.setupRevision\)\s*if saved \{ isPresented = false \}/);
  assert.match(source, /guard !saving, let \(candidate, expectedRevision\) = setup\.beginSave\(\) else \{ return \}\s*saving = true\s*Task \{\s*defer \{ saving = false \}/);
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
  assert.match(scroll[3], /\.disabled\(saving \|\| !setup\.canUse\(canAdd: model\.canAddAddress\)\)\s*\.accessibilityIdentifier\("hme-use"\)/);
  assert.match(scroll[3], /\{ useCandidate\(\) \}\s*\.accessibilityIdentifier\("hme-confirm-use"\)/);
  assert.doesNotMatch(scroll[2], /maxHeight: \.infinity/);
  assert.match(scroll[3], /^ +\.scrollDismissesKeyboard\(\.never\)/);
  assert.match(scroll[3], /\.toolbar \{[\s\S]*\.alert\(/);
  // iOS 17 is the deployment target, so nothing in the app needs a check for it.
  assert.match(await native('HmeSettingsModel'), /static var supported: Bool \{\s*#if os\(iOS\)\s*true\s*#else\s*false\s*#endif\s*\}/);
  for (const name of ['HmeSettingsModel', 'HmeSettingsView', 'HmeSiteRulesView']) assert.doesNotMatch(await native(name), /available\(iOS 1[0-7]\b/, name);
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

test('per-site exclusions have their own section and add sheet', async () => {
  const source = await native('HmeSiteRulesView');
  const [section, sheet] = source.split('struct HmeSiteRuleAddSheet: View');
  assert.match(section, /ForEach\(model\.excludedOrigins, id: \\\.self\)/);
  assert.match(section, /\.swipeActions\(edge: \.trailing, allowsFullSwipe: false\) \{ deleteButton\(origin\) \}\s*\.contextMenu \{ deleteButton\(origin\) \}/, 'a full swipe cannot delete');
  assert.match(section, /Button\(role: \.destructive\) \{ deleting = origin \}/, 'the row action only asks');
  assert.match(section, /\.accessibilityIdentifier\("hme-excluded-delete-\\\(origin\)"\)/);
  assert.match(section, /\.disabled\(!model\.canEditSiteRules \|\| model\.excludedOrigins\.count >= NativeHmeStore\.maxExcludedOrigins\)\s*\.accessibilityIdentifier\("hme-excluded-add"\)/);
  assert.equal(sheet.split('TextField(').length, 2);
  for (const identifier of ['hme-excluded-origin', 'hme-excluded-input-error', 'hme-excluded-cancel', 'hme-excluded-save']) assert.ok(sheet.includes(`.accessibilityIdentifier("${identifier}")`), identifier);
  assert.match(sheet, /if await model\.confirmed\(\{ model\.addExcludedOrigin\(normalized\) \}\) \{ isPresented = false \}/);
});

test('deleting an address or an excluded site asks first and names the item', async () => {
  const settings = await native('HmeSettingsView');
  const rules = await native('HmeSiteRulesView');
  const alerts = settings.split('struct HmeSettingsView: View')[1].split('struct HmeAliasRow: View')[0];
  for (const [title, state, item, call, message, identifier] of [
    ['hme-alias-delete-title', 'deletingAlias', 'entry', 'model.remove(entry.id)', 'entry.address', 'hme-alias-delete-confirm'],
    ['hme-excluded-delete-title', 'deletingOrigin', 'origin', 'model.removeExcludedOrigin(origin)', 'origin', 'hme-excluded-delete-confirm'],
  ]) {
    const alert = alerts.split(`.alert(HmeStrings.text("${title}"), isPresented: $${state}.isPresent(), presenting: ${state}) { ${item} in`)[1]?.split(/\n {8}\.(?:alert|sheet)\(/)[0];
    assert.ok(alert, title);
    assert.match(alert, /"hme-cancel"\), role: \.cancel\)/);
    assert.ok(alert.includes(`role: .destructive) { ${call} }`), call);
    assert.ok(alert.includes(`.accessibilityIdentifier("${identifier}")`), identifier);
    assert.ok(alert.includes(`message: { ${item} in Text(${message}) }`), message);
    assert.equal((settings + rules).split(call).length, 2, `${call} runs only from its confirmation`);
  }
});

test('HME sheets keep the brand tint and the selected appearance', async () => {
  for (const [name, count] of [['HmeSettingsView', 1], ['HmeSiteRulesView', 1]]) {
    const source = await native(name);
    assert.equal(source.split('.tint(HostTheme.accent)\n        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)').length, count + 1, name);
  }
});

test('every string key used by the native views is localized', async () => {
  const sources = await Promise.all(['HmeSettingsModel', 'HmeSettingsView', 'HmeSiteRulesView'].map(native));
  const swift = sources.join('\n').split('\n').filter(line => !line.includes('accessibilityIdentifier')).join('\n');
  const used = new Set([...swift.matchAll(/"(hme-[a-z-]+)"/g)].map(match => match[1]));
  used.delete('hme-apple-receiver');
  const strings = await read('../experimental/hme/locales/en.lproj/ExperimentalHme.strings');
  assert.ok(used.size > 30);
  assert.deepEqual([...used].filter(key => !strings.includes(`"${key}" = `)), []);
});
