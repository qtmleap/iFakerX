import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../experimental/autofill-diagnostics/Tests/SimulatorCapabilityTests.swift', import.meta.url));
const source = () => readFileSync(path, 'utf8');
const count = (text, needle) => text.split(needle).length - 1;

test('file is bounded, simulator only, and carries no inline comments', () => {
  const text = source();
  assert.ok(text.split('\n').length < 400);
  assert.match(text, /^#if targetEnvironment\(simulator\)$/m);
  assert.match(text, /^#endif$/m);
  assert.deepEqual(text.match(/^import .+$/gm), ['import XCTest']);
  assert.doesNotMatch(text, /^\s*\/\/|\s\/\/\s|\/\*/m);
  assert.equal(count(text, 'func testCapability()'), 1);
});

test('targets own receiver, host and Settings by bundle identifier', () => {
  const text = source();
  assert.match(text, /bundleIdentifier: "jp\.qleap\.ifakerx\.NativeProbe\.Receiver"/);
  assert.match(text, /bundleIdentifier: "jp\.qleap\.ifakerx\.NativeProbe"/);
  assert.match(text, /bundleIdentifier: "com\.apple\.Preferences"/);
  assert.doesNotMatch(text, /1Password|onepassword/i);
});

test('phase 1 types the control string natively and samples twice at 250ms', () => {
  const text = source();
  assert.match(text, /receiver\.terminate\(\)/);
  assert.match(text, /receiver\.launch\(\)/);
  assert.match(text, /typeText\("ABC123"\)/);
  for (const id of ['receivedName', 'receivedEmail', 'receivedAddress', 'clearReceivedFields', 'dismissReceivingKeyboard']) {
    assert.ok(count(text, `"${id}"`) >= 1, id);
  }
  assert.match(text, /Thread\.sleep\(forTimeInterval: 0\.25\)/);
  assert.match(text, /environmentInconclusive/);
});

test('phase 2 uses the known settings path and exact own switch label', () => {
  const text = source();
  assert.match(text, /openAutoFillSettings/);
  assert.match(text, /label == 'iFakerX AutoFill Probe'|label == %@/);
  assert.match(text, /"iFakerX AutoFill Probe"/);
  assert.match(text, /enableProvider/);
  assert.match(text, /simcap_provider_listed|"provider_listed"/);
  assert.match(text, /"enabled"/);
  assert.doesNotMatch(text, /UserDefaults|defaults write|plutil|simctl|xcrun|Process\(\)/);
});

test('phase 3 routes through AutoFill and Passwords menus without search', () => {
  const text = source();
  for (const title of ['AutoFill', '自動入力', 'Passwords', 'パスワード']) assert.ok(text.includes(`"${title}"`), title);
  assert.match(text, /press\(forDuration: 1\.1\)/);
  assert.match(text, /minimalProviderMode/);
  assert.match(text, /label == 'text'/);
  assert.match(text, /"text_request"/);
  assert.match(text, /searchFields/);
  assert.match(text, /routingUnvalidated/);
});

test('phase 4 inserts only after all prior checks and has no rescue', () => {
  const text = source();
  assert.match(text, /minimalInsertText/);
  assert.match(text, /timeout: 10/);
  assert.match(text, /clearReceivedFields/);
  assert.match(text, /isHittable/);
  assert.doesNotMatch(text, /minimalCancel|minimalInsertCredential/);
  assert.match(text, /"text_exact"/);
  assert.match(text, /"text_stable"/);
  assert.match(text, /"action_dispatched"/);
  assert.match(text, /"others_empty"/);
  assert.doesNotMatch(text, /becomeFirstResponder|\.swipeDown\(\)|coordinate\(/);
});

test('output is restricted to simcap booleans and bounded classifications', () => {
  const text = source();
  const prints = text.match(/print\(/g) ?? [];
  assert.ok(prints.length >= 1 && prints.length <= 4);
  assert.ok(text.includes('"simcap_'));
  assert.doesNotMatch(text, /debugDescription|screenshot|XCTAttachment|XCUIScreenshot|\.label\)|\.value\)/);
  assert.doesNotMatch(text, /NSLog|os_log|Logger|debugPrint|dump\(/);
});

test('failures are masked and negative outcomes never raise XCTest failures', () => {
  const text = source();
  assert.match(text, /override func record\(_ issue: XCTIssue\)/);
  assert.match(text, /attachments: \[\]/);
  assert.match(text, /associatedError: nil/);
  assert.doesNotMatch(text, /XCTFail|XCTAssert/);
  assert.match(text, /continueAfterFailure = false/);
});
