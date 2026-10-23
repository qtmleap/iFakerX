import fs from 'node:fs/promises';
import path from 'node:path';
import { buildInlineScript } from '../extension/build.js';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const resources = path.join(root, 'artifacts/video-promo/project/iFakerXBeta Extension/Resources');
const archived = path.join(root, 'artifacts/password-release-20261019-fZ3kzS/archive/project/iFakerXBeta Extension/Resources');
await fs.access(path.join(resources, 'manifest.json'));
await fs.rm(resources, { recursive: true });
await fs.cp(archived, resources, { recursive: true });
const profile = Object.freeze({ kind: 'debug-local' });
const manifest = JSON.parse(await fs.readFile(path.join(root, 'extension/manifest.json'), 'utf8'));
const original = JSON.parse(await fs.readFile(path.join(archived, 'manifest.json'), 'utf8'));
manifest.name = 'iFakerX';
manifest.version = '1.0.0';
manifest.action.default_title = 'iFakerX';
manifest.icons = original.icons;
await fs.writeFile(path.join(resources, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const blockPattern = /const locationProfile = \(\(\) => \{\n[\s\S]*?\n\}\)\(\);/;
const localBlock = buildInlineScript({ profile }).match(blockPattern)?.[0];
if (!localBlock) throw new Error('Canonical local location profile not found.');
for (const filename of ['inline.js', 'background-entry.js']) {
  const originalScript = await fs.readFile(path.join(archived, filename), 'utf8');
  const originalBlock = originalScript.match(blockPattern)?.[0];
  if (!originalBlock) throw new Error(`Archived location profile absent: ${filename}`);
  if (originalScript.split(originalBlock).length !== 2) throw new Error('Ambiguous original profile.');
  const localScript = originalScript.replace(originalBlock, () => localBlock);
  if (localScript.split(localBlock).length !== 2 || localScript.replace(localBlock, () => originalBlock) !== originalScript) throw new Error('Unexpected source delta.');
  await fs.writeFile(path.join(resources, filename), localScript);
}
console.log(`Canonical debug-local profile staged only in ${resources}`);
