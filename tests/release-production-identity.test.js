import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('production release identity uses the public name consistently', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../release/config.json', import.meta.url)));
  const manifest = JSON.parse(fs.readFileSync(new URL('../release/manifest.json', import.meta.url)));
  assert.equal(config.displayName, 'iFakerX');
  assert.equal(manifest.name, config.displayName);
  assert.equal(manifest.action.default_title, config.displayName);
  assert.equal(manifest.version, config.version);
});
