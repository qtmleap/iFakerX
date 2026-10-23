import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validatePng } from '../scripts/release/preflight.mjs';

test('icon renderer keeps app icons opaque and preserves extension artwork transparency', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-icon-'));
  try {
    const result = spawnSync('/usr/bin/swift', [
      fileURLToPath(new URL('../scripts/test-icons.swift', import.meta.url)),
      fileURLToPath(new URL('../release/assets/render-icons.swift', import.meta.url)),
      directory,
    ], { encoding: 'utf8', timeout: 55000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    for (const size of [48, 96, 128, 1024]) {
      validatePng(fs.readFileSync(path.join(directory, 'output', `icon-${size}.png`)), size);
      const extensionIcon = fs.readFileSync(path.join(directory, 'output', `extension-icon-${size}.png`));
      validatePng(extensionIcon, size, { allowTransparency: true });
      assert.throws(() => validatePng(extensionIcon, size), /Transparent/);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
