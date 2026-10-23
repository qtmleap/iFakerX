import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../experimental/autofill-diagnostics/MinimalCredentialProviderViewController.swift', import.meta.url));
const source = () => readFileSync(path, 'utf8');
const count = (text, needle) => text.split(needle).length - 1;

test('fixture is bounded, self-contained and named for the diagnostic storyboard', () => {
  const text = source();
  assert.ok(text.split('\n').length < 400);
  assert.deepEqual(text.match(/^import .+$/gm), ['import UIKit', 'import AuthenticationServices']);
  assert.match(text, /class CredentialProviderViewController: ASCredentialProviderViewController/);
  assert.doesNotMatch(text, /^\s*\/\/|\s\/\/\s|\/\*/m);
});

test('fixed literals and accessibility identifiers are present exactly', () => {
  const text = source();
  assert.equal(count(text, '"ABC123"'), 1);
  assert.equal(count(text, '"autofill-probe@example.invalid"'), 1);
  assert.equal(count(text, '"Probe-Only-42!"'), 1);
  for (const id of ['minimalProviderMode', 'minimalInsertText', 'minimalInsertCredential', 'minimalCancel']) {
    assert.equal(count(text, `"${id}"`), 1, id);
  }
  assert.match(text, /\.axis = \.vertical/);
});

test('request modes route through current API and enable only matching buttons', () => {
  const text = source();
  assert.match(text, /override func prepareInterfaceForUserChoosingTextToInsert\(\)/);
  assert.match(text, /override func prepareCredentialList\(for serviceIdentifiers: \[ASCredentialServiceIdentifier\]\)/);
  assert.match(text, /override func prepareInterfaceToProvideCredential\(for credentialRequest: any ASCredentialRequest\)/);
  assert.match(text, /override func provideCredentialWithoutUserInteraction\(for credentialRequest: any ASCredentialRequest\)/);
  assert.match(text, /ASExtensionError\(\.userInteractionRequired\)/);
  assert.match(text, /credentialRequest is ASPasswordCredentialRequest/);
  assert.match(text, /insertTextButton\.isEnabled = mode == \.text/);
  assert.match(text, /insertCredentialButton\.isEnabled = mode == \.password/);
  assert.match(text, /guard mode == \.password/);
  assert.match(text, /guard mode == \.text/);
});

test('completion APIs are single-shot and cancel is public userCanceled', () => {
  const text = source();
  assert.equal(count(text, 'completeRequest(withTextToInsert: "ABC123", completionHandler: { [timeline] expired in timeline.mark(.completeTextCallback, flags: [.expired: expired]) })'), 1);
  assert.equal(count(text, 'completionHandler: nil'), 1);
  assert.equal(count(text, 'completeRequest(withTextToInsert'), 1);
  assert.equal(count(text, 'completeRequest(withSelectedCredential'), 1);
  assert.equal(count(text, 'ASPasswordCredential(user: "autofill-probe@example.invalid", password: "Probe-Only-42!")'), 1);
  assert.match(text, /ASExtensionError\(\.userCanceled\)/);
  assert.doesNotMatch(text, /ASExtensionError\.Code|NSError\(/);
  assert.match(text, /guard !finished else \{ return \}/);
  assert.match(text, /override func prepareInterfaceForUserChoosingTextToInsert\(\) \{\s*finished = false/);
  assert.equal(count(text, 'finished = false'), 3 + 1);
  assert.match(text, /override func viewDidLoad\(\)/);
});

test('fixture forbids storage, network, index, focus, dismissal and diagnostics', () => {
  const text = source();
  const forbidden = [
    /UserDefaults|suiteName|AppGroup|containerURL|FileManager|FileHandle|\.write\(|Data\(contentsOf/,
    /URLSession|URLRequest|Network|Socket|http/i,
    /UIPasteboard|ASCredentialIdentityStore|IdentityIndex|saveCredentialIdentities/,
    /becomeFirstResponder|resignFirstResponder|inputView|UITextField|UITextView|focusAnchor|anchorField/i,
    /dismiss\(|presentedViewController|present\(|addChild|DispatchQueue|Timer|asyncAfter|Task\s*\{/,
    /print\(|NSLog|os_log|Logger|OSLog|debugPrint/,
  ];
  for (const pattern of forbidden) assert.doesNotMatch(source(), pattern);
  assert.ok(text.length > 0);
});

test('timeline marks are typed, closed, ordered around completion and capture no self', () => {
  const text = source();
  const timelineText = readFileSync(path.replace('MinimalCredentialProviderViewController.swift', 'AutoFillTimeline.swift'), 'utf8');
  const block = timelineText.match(/enum Phase[^{]*\{([\s\S]*?)\n    \}/)[1];
  const phases = new Set([...block.matchAll(/case ([^\n]+)/g)].flatMap(match => match[1].split(',').map(name => name.trim())));
  assert.equal(count(text, 'AutoFillTimeline('), 1);
  assert.equal(count(text, 'AutoFillTimeline(role: .provider)'), 1);
  const marks = [...text.matchAll(/timeline\.mark\(([^)]*)\)/g)];
  assert.equal(marks.length, count(text, 'timeline.mark('));
  for (const [, args] of marks) {
    const parsed = args.match(/^\.([A-Za-z]+)(?:, flags: \[\.expired: expired\])?$/);
    assert.ok(parsed, args);
    assert.ok(phases.has(parsed[1]), parsed[1]);
  }
  assert.match(text, /\{ \[timeline\] expired in timeline\.mark\(/);
  assert.doesNotMatch(text, /\[self\]|\[weak self\]/);
  const enter = text.indexOf('.completeTextEnter');
  const call = text.indexOf('completeRequest(withTextToInsert');
  const back = text.indexOf('.completeTextReturn');
  assert.ok(enter > 0 && enter < call && call < back);
});
