import test from 'node:test';
import assert from 'node:assert/strict';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('native HME store retries a briefly held lock and fails closed on a permanent one', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-hme-concurrency.swift'), /Native HME concurrency checks passed/);
});
