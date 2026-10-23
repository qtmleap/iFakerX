import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../experimental/autofill-diagnostics/Tests/PasswordRequestTests.swift', import.meta.url));
const source = () => readFileSync(path, 'utf8');
const count = (text, needle) => text.split(needle).length - 1;
const between = (text, from, to) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return text.slice(start, end);
};

test('fixture is bounded, comment free and uses only XCTest', () => {
  const text = source();
  assert.ok(text.split('\n').length <= 399);
  assert.deepEqual(text.match(/^import .+$/gm), ['import XCTest']);
  assert.doesNotMatch(text, /^\s*\/\/|\s\/\/\s|\/\*/m);
  assert.match(text, /final class PasswordRequestTests: XCTestCase/);
  assert.match(text, /func testPasswordAccessory\(\) throws/);
  assert.match(text, /func testPasswordContextMenu\(\) throws/);
});

test('accessory and context menu are separate entries sharing one trial body', () => {
  const text = source();
  assert.match(between(text, 'func testPasswordAccessory', 'func testPasswordContextMenu'), /try runTrial\(\.accessory\)/);
  assert.match(between(text, 'func testPasswordContextMenu', 'private func runTrial'), /try runTrial\(\.contextMenu\)/);
  assert.equal(count(text, 'private func runTrial(_ route: Route)'), 1);
  assert.equal(count(text, 'try tapContextMenuEntry()'), 1);
  assert.equal(count(text, 'try tapAccessory()'), 1);
  const wrappers = between(text, 'func testPasswordAccessory', 'private func runTrial');
  assert.doesNotMatch(wrappers, /tapContextMenuEntry|press\(/);
});

test('context menu route long-presses the password field and never selects other sources', () => {
  const text = source();
  const menu = between(text, 'private func tapContextMenuEntry', 'private func providerScope');
  assert.equal(count(text, 'press(forDuration: 1.1)'), 1);
  assert.match(text, /case \.contextMenu:\n\s+present\.password\.press\(forDuration: 1\.1\)\n\s+try tapContextMenuEntry\(\)/);
  for (const label of ['AutoFill', 'Passwords', '自動入力', 'パスワード']) assert.ok(menu.includes(`"${label}"`), label);
  assert.match(menu, /unexpectedUI/);
  assert.doesNotMatch(text, /selectApplePasswords|vault/i);
  assert.equal(count(text, 'try selectOwnSource()'), 1);
  assert.equal(count(text, 'password_context_menu_tapped=true'), 1);
  assert.ok(menu.indexOf('selected.tap()') < menu.indexOf('password_context_menu_tapped=true'));
  assert.match(menu, /try tapMenu\(\["AutoFill", "自動入力"\]\)/);
  assert.match(menu, /try tapMenu\(\["Passwords", "パスワード"\]\)/);
  assert.ok(menu.indexOf('try tapMenu(["AutoFill"') < menu.indexOf('try tapMenu(["Passwords"'));
  assert.match(menu, /password_context_autofill_tapped=true/);
  assert.match(menu, /password_context_passwords_tapped=true/);
  assert.match(menu, /password_context_direct_source=true/);
  assert.match(menu, /if directSource/);
  assert.match(menu, /self\.ownSource\(\$0\)/);
  assert.match(text, /private func ownSource/);
  assert.match(text, /XCUIElement\.ElementType\.cell\.rawValue/);
  assert.match(menu, /app\.menuItems\.matching/);
  assert.match(menu, /app\.menus\.buttons\.matching/);
  assert.match(menu, /app\.popovers\.buttons\.matching/);
  assert.doesNotMatch(menu, /app\.descendants|app\.buttons|keyboards|toolbars|tapAccessory/);
});

test('direct accessory route uses only the keyboard accessory', () => {
  const text = source();
  const direct = between(text, 'private func tapAccessory', 'private func tapContextMenuEntry');
  for (const label of ['AutoFill', 'Passwords', 'AutoFill Passwords']) assert.ok(text.includes(`"${label}"`), label);
  assert.match(direct, /keyboards/);
  assert.match(direct, /receiver\.toolbars\.buttons/);
  assert.doesNotMatch(text, /NSPredicate \{ object/);
  assert.doesNotMatch(direct, /press\(forDuration|\.press\(|doubleTap|twoFingerTap|rightClick|contextMenu|menuItem|coordinate\(|\.swipe(Left|Right|Down)/i);
  assert.doesNotMatch(between(text, 'case .accessory:', 'case .contextMenu:'), /press\(|ContextMenu/);
  assert.doesNotMatch(text, /prepareText|minimalInsertText|"text"\s*\)/);
  assert.equal(count(text, '"iFakerX AutoFill Probe"'), 1);
  assert.match(text, /label == %@/);
  for (const scope of ['jp.qleap.ifakerx.NativeProbe.Receiver', 'com.apple.springboard', 'com.apple.SafariViewService']) {
    assert.equal(count(text, `"${scope}"`), 1, scope);
  }
});

test('provider mode gate requires password and clicks the credential button once', () => {
  const text = source();
  assert.equal(count(text, '"minimalProviderMode"'), 1);
  assert.equal(count(text, '"minimalInsertCredential"'), 1);
  assert.match(text, /case "password"/);
  assert.match(text, /case "text"/);
  assert.doesNotMatch(text, /minimalInsertText|minimalCancel/);
  assert.match(text, /searchFields\.count/);
});

test('delivery verdict uses exact status, hittable clear, 10s dismissal and stable samples', () => {
  const text = source();
  assert.equal(count(text, '"syntheticCredentialStatus"'), 1);
  assert.equal(count(text, '"Synthetic credential exact: true"'), 1);
  for (const id of ['openPasswordReceiver', 'syntheticPassword', 'syntheticUsername', 'clearSyntheticFields', 'openAutoFillSettings']) {
    assert.ok(text.includes(`"${id}"`), id);
  }
  assert.match(text, /1Password/);
  assert.match(text, /poll\(10\)/);
  assert.match(text, /forTimeInterval: 0\.3/);
  assert.match(text, /isHittable/);
  assert.doesNotMatch(text, /syntheticUsername"\]\.value|syntheticPassword"\]\.value|\.label\s*==\s*"syntheticPassword/);
});

test('classification precedes cleanup and teardown performs no provider writes', () => {
  const text = source();
  assert.match(text, /routingInconclusive/);
  assert.match(text, /deliveryFailure/);
  const catchAt = text.indexOf('catch');
  assert.ok(catchAt > 0);
  const classify = text.indexOf('classification =', catchAt);
  const cleanup = text.indexOf('cleanUp()', catchAt);
  assert.ok(classify > 0 && cleanup > classify, 'classification assigned before cleanup');
  assert.match(text, /override func tearDownWithError\(\) throws/);
  assert.match(text, /let clean = cleanUp\(\)/);
  assert.doesNotMatch(text, /switches[^\n]*\.tap\(|\.setValue|typeText|adjust\(toNormalizedSliderPosition/);
  assert.match(text, /terminate\(\)/);
});

test('output is fixed password_ evidence only with no dangerous API', () => {
  const text = source();
  const prints = text.split('\n').filter((line) => line.includes('print('));
  assert.ok(prints.length > 0);
  for (const line of prints) assert.match(line, /print\("password_[a-zA-Z_]+=" \+ (String\((?!describing|reflecting)[a-zA-Z_.]+\)|[a-zA-Z_.]*\.rawValue)\)|print\("password_[a-zA-Z_]+=(true|false)"\)/, line);
  assert.doesNotMatch(text, /screenshot|XCTAttachment|XCUIScreen|debugDescription|\bdescription\b|String\(describing|dump\(|NSLog|os_log|Logger|\.accessibilityActivate/);
  assert.doesNotMatch(text, /allElementsBoundByIndex[^\n]*(label|value)[^\n]*(print|rawValue)/);
  assert.match(text, /compactDescription: "Password control /);
  assert.doesNotMatch(text, /issue\.compactDescription|issue\.detailedDescription|issue\.error/);
});
