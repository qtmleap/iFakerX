import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readHostGroup } from './helpers/native-sources.js';

test('shared-container metadata inspection has an app-group scoped required reason', () => {
  const core = readHostGroup('policy');
  const privacy = fs.readFileSync(new URL('../release/PrivacyInfo.xcprivacy', import.meta.url), 'utf8');
  assert.match(core, /\bfstat\(/);
  assert.match(privacy, /NSPrivacyAccessedAPICategoryFileTimestamp/);
  assert.match(privacy, /C617\.1/);
  assert.match(privacy, /CA92\.1/);
  assert.match(privacy, /NSPrivacyCollectedDataTypes<\/key>\s*<array\/>/);
  assert.doesNotMatch(core, /\.st_mtime|\.st_atime|\.st_ctime|\.modificationDate|contentModificationDateKey/);
});
