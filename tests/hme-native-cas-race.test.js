import test from 'node:test';
import assert from 'node:assert/strict';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('native HME store lets exactly one of six processes win a save from the same revision', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-hme-cas-race.swift'), /Native HME CAS race checks passed/);
});
