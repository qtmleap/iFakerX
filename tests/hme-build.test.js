import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildInlineScript, buildBackgroundScript } from '../extension/build.js';
import { buildHmeScripts } from '../experimental/hme/build.mjs';

test('experimental scripts are standalone, explicit and never change standard builders', () => {
  const profile = { kind: 'permission-scoped-https' };
  const before = [buildInlineScript({ profile }), buildBackgroundScript({ profile })];
  const result = buildHmeScripts({ profile });
  assert.match(result.inline, /installHmePage/);
  assert.match(result.background, /installHmeBackground/);
  assert.match(result.background, /ifakerx-hme/);
  assert.match(result.inline, /captureRegistration/);
  assert.match(result.inline, /notifyStandardFill/);
  assert.ok(result.inline.indexOf('const hmeController =') < result.inline.indexOf('Promise.resolve(page.installPage'));
  assert.doesNotMatch(result.inline, /then\(\(\) => hmePage.installHmePage/);
  for (const script of Object.values(result)) {
    assert.doesNotThrow(() => new vm.Script(script));
    assert.doesNotMatch(script, /^\s*(?:import|export)\s/m);
    assert.doesNotMatch(script, /http:\/\/localhost|127\.0\.0\.1|debug-lan|debug-local/);
  }
  assert.deepEqual([buildInlineScript({ profile }), buildBackgroundScript({ profile })], before);
});
