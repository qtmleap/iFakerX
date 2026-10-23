import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(root + name, 'utf8');
const base = 'experimental/autofill-diagnostics/';

test('provider records callback and completion boundaries without input-bearing metadata', () => {
  const source = read(base + 'MinimalCredentialProviderViewController.swift');
  for (const phase of ['prepareTextEnter', 'prepareTextExit', 'completeTextEnter', 'completeTextReturn', 'completeTextCallback', 'providerViewAppeared', 'providerViewDisappeared']) {
    assert.match(source, new RegExp('\\.' + phase + '\\b'), phase);
  }
  assert.doesNotMatch(source, /print\(|NSLog|UIPasteboard|becomeFirstResponder|dismiss\(/);
});

test('diagnostic timeline has a bounded asynchronous sink and closed metadata', () => {
  assert.ok(existsSync(root + base + 'AutoFillTimeline.swift'), 'phase timeline is missing');
  const source = read(base + 'AutoFillTimeline.swift');
  assert.match(source, /enum Phase/);
  assert.match(source, /enum Flag/);
  assert.match(source, /128/);
  assert.doesNotMatch(source, /NSLock|OSAllocatedUnfairLock|withLock|\.sync\s*\{|URLSession|UIPasteboard/);
  assert.ok(source.split('\n').length < 400);
});

test('plain diagnostic receiver avoids legacy synchronous observers', () => {
  assert.ok(existsSync(root + base + 'TimelineReceiverViewController.swift'), 'plain receiver is missing');
  const source = read(base + 'TimelineReceiverViewController.swift');
  assert.doesNotMatch(source, /ProbeDiagnostics|PresentationMetadata|Data\(contentsOf|\.write\(/);
  for (const identifier of ['receivedName', 'receivedAddress', 'receivedEmail', 'clearReceivedFields']) assert.ok(source.includes(identifier));
  assert.ok(source.split('\n').length < 400);
});
