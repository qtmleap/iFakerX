import test from 'node:test';
import assert from 'node:assert/strict';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('policy and HME stores in one container stay isolated through corruption and reset', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-container-isolation.swift'), /Native container isolation checks passed/);
});
