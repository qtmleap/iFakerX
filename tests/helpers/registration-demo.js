import test from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { buildRegistrationDemo } from '../../scripts/build-registration-demo.mjs';

export const EXPANDED = {
  'address-japanese-labels-fill-whole-group': 'text',
  'address-autocomplete-tokens-fill-whole-group': 'text',
  'option-prefecture-matches-by-value-text': 'text-only',
  'option-prefecture-matches-by-option-value': 'value-only',
};

export const NATIONWIDE = JSON.parse(readFileSync(new URL('../../extension/data/index.json', import.meta.url), 'utf8')).files.map((file) => file.prefecture);

export const NEGATIVE = ['option-prefecture-missing-option-skips-group', 'option-prefecture-duplicate-options-are-not-unique', 'option-prefecture-only-disabled-option-matches'];

export const SOURCES = JSON.parse(readFileSync(new URL('../fixtures/registration-sources.json', import.meta.url), 'utf8'));

export const SCRIPT = fileURLToPath(new URL('../../scripts/build-registration-demo.mjs', import.meta.url));

export const ROOT = mkdtempSync(join(tmpdir(), 'registration-demo-'));

export const OUT = join(ROOT, 'site');

await buildRegistrationDemo({ outputDirectory: OUT });

export const read = (path) => readFileSync(join(OUT, path), 'utf8');

export const manifest = JSON.parse(read('manifest.json'));

export const entryOf = (id) => manifest.cases.find((entry) => entry.id === id);

export const CONTROLS = 'input, select, textarea';

export const JAPANESE = /[぀-ヿ一-鿿]/;

export const PROVENANCE = { 'source-observed': 'observed', 'source-derived': 'derived', synthetic: 'synthetic' };

export const NEW_IDS = ['password-maxlength-too-short-skips-only-password', 'password-confirmation-incompatible-skips-pair',
  'association-controls-outside-form', 'unsupported-contenteditable-lookalike'];

export function listFiles(directory) {
  const out = [];
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (lstatSync(path).isDirectory()) out.push(...listFiles(path));
    else out.push(relative(OUT, path));
  }
  return out.sort();
}

export const open = (path) => new JSDOM(read(path)).window.document;

export const signature = (control) => ({
  tag: control.tagName, type: control.type, value: control.value, checked: control.checked,
  attrs: Object.fromEntries([...control.attributes].map((attribute) => [attribute.name, attribute.value])),
});

export const isAuto = (scenario) => Boolean(scenario.url || scenario.values || scenario.afterScan || scenario.arrange);

export const prefectureOptions = (id) => {
  const select = open(entryOf(id).page).getElementById('prefecture');
  return { select, placeholder: select.options[0], options: [...select.options].slice(1) };
};

test.after(() => rmSync(ROOT, { recursive: true, force: true }));
