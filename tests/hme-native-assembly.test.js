import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { assembleHostSource } from '../scripts/release/release.mjs';

test('experimental native composition is explicit and leaves standard assembly unchanged', async () => {
  const { composeHmeHostSource } = await import('../experimental/hme/build.ts');
  const config = JSON.parse(await fs.readFile(new URL('../release/config.json', import.meta.url)));
  const repositoryRoot = new URL('../', import.meta.url).pathname;
  for (const target of ['app', 'extension']) {
    const standardSource = await assembleHostSource({ repositoryRoot, config, target });
    const experimental = await composeHmeHostSource({ repositoryRoot, standardSource, target, config });
    assert.match(experimental, /#if DEBUG && IFAKERX_HME_EXPERIMENT/);
    assert.match(experimental, /NativeHmeStore/);
    assert.doesNotMatch(experimental, /__APP_GROUP_IDENTIFIER__/);
    assert.equal(await assembleHostSource({ repositoryRoot, config, target }), standardSource);
    await assert.rejects(() => composeHmeHostSource({ repositoryRoot, standardSource: standardSource + standardSource, target, config }), /assembly|anchor|template/i);
    if (target === 'app') {
      assert.match(experimental, /HmeSettingsLink\(model: hmeModel, split: split\)/);
      assert.match(experimental, /case \.hme:\s*HmeSettingsView\(model: hmeModel\)/);
      assert.match(experimental, /label\.tag\(HostSettingsDestination\.hme\)/);
      assert.doesNotMatch(experimental, /NavigationLink\(value: HostSettingsDestination\.hme\)/);
      assert.match(experimental, /Toggle\(HmeStrings.text\("hme-switch"\)/);
      assert.match(experimental, /hme-apple-receiver/);
      assert.doesNotMatch(experimental, /systemEmail/);
      assert.match(experimental, /if await hmeModel\.confirmed\(\{ hmeModel\.reset\(\) \}\) \{ model\.reset\(\) \}/, 'HME is reset before the app settings');
      assert.match(experimental, /\.modifier\(HmeResetFailureAlert\(model: hmeModel, retry: \{ resetAppSettings\(\) \}\)\)/);
    }
    else assert.match(experimental, /NativeHmeBridge/);
  }
});
