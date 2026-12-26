import test from 'node:test';
import assert from 'node:assert/strict';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('native HME store refuses links, directories and oversized files without touching them', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-hme-boundaries.swift'), /Native HME boundary checks passed/);
});
