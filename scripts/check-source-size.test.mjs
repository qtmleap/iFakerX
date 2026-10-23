import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXCLUDED, MAX_LINES, ROOTS, countLines, findOversized } from './check-source-size.mjs';

const lines = count => Array.from({ length: count }, (_, index) => `// ${index}\n`).join('');

function tree(context, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source-size-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test('line counting ignores only the final newline', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\n\n'), 2);
});

test('the limit is below 400 lines and files at exactly 400 fail', context => {
  const root = tree(context, { 'tests/at-limit.test.js': lines(399), 'tests/over.test.js': lines(400), 'scripts/tool.mjs': lines(401) });
  assert.deepEqual(findOversized({ root }), [{ file: 'scripts/tool.mjs', lines: 401 }, { file: 'tests/over.test.js', lines: 400 }]);
  assert.equal(MAX_LINES, 399);
});

test('only exact listed paths are excluded and data or dependencies are not scanned', context => {
  const root = tree(context, {
    'extension/inline.js': lines(900), 'extension/nested/inline.js': lines(900), 'extension/data.json': lines(900),
    'experimental/hme/tool.js': lines(400),
    'node_modules/pkg/index.js': lines(900), 'artifacts/old.js': lines(900),
  });
  assert.deepEqual(findOversized({ root }), [{ file: 'extension/nested/inline.js', lines: 900 }, { file: 'experimental/hme/tool.js', lines: 400 }]);
});

test('every exclusion names an existing file under a scanned root', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const file of Object.keys(EXCLUDED)) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
    assert.ok(ROOTS.includes(file.split('/')[0]), file);
  }
});

test('maintained code stays below the size limit', () => {
  assert.deepEqual(findOversized({ root: fileURLToPath(new URL('../', import.meta.url)) }), []);
});
