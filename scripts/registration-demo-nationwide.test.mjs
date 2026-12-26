import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { buildRegistrationDemo } from './build-registration-demo.mjs';
import { createAnalyzerSession } from '../extension/src/analyzer.ts';

test('positive address demos accept one coherent row from every prefecture', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-nationwide-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const output = path.join(directory, 'site');
  await buildRegistrationDemo({ outputDirectory: output });
  const manifest = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'));
  const index = JSON.parse(await fs.readFile(new URL('../extension/data/index.json', import.meta.url), 'utf8'));
  for (const file of index.files) {
    const shard = JSON.parse(await fs.readFile(new URL(`../extension/${file.path}`, import.meta.url), 'utf8'));
    const [postalCode, city, town] = shard.rows[0];
    const candidate = { postalCode, prefecture: file.prefecture, city, town };
    for (const number of [73, 74, 87, 88]) {
      const html = await fs.readFile(path.join(output, manifest.cases[number - 1].page), 'utf8');
      const dom = new JSDOM(html, { url: 'http://localhost:8769/signup' });
      try {
        const document = dom.window.document;
        const analyzer = createAnalyzerSession();
        assert.equal(analyzer.scanDocument(document).ok, true, `${number}/${file.prefecture}`);
        const result = analyzer.fillScanned(document, candidate);
        assert.equal(result.ok, true, `${number}/${file.prefecture}`);
        const selected = document.querySelector('#prefecture').selectedOptions[0];
        assert.ok([selected.value, selected.text].includes(file.prefecture), `${number}/${file.prefecture}`);
        if (number === 73 || number === 74) {
          assert.equal(document.querySelector('#postal').value, postalCode);
          assert.equal(document.querySelector('#city').value, city);
          assert.equal(document.querySelector('#town').value, town);
        }
        assert.equal(document.querySelector('#password').value, '');
      } finally { dom.window.close(); }
    }
  }
});
