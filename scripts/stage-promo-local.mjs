import fs from 'node:fs/promises';
import path from 'node:path';
import { buildBackgroundScript, buildInlineScript, buildOptionsScript, buildPopupScript } from '../extension/build.ts';
import { PRODUCT_FILES } from './release/preflight.mjs';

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
// The archive keeps the files that the Xcode project lists. All that Safari loads is replaced at once, since the scripts talk to each other.
for (const filename of PRODUCT_FILES.filter(name => name !== 'manifest.json')) {
  await fs.cp(path.join(root, 'extension', filename), path.join(resources, filename), { force: true });
}
await fs.writeFile(path.join(resources, 'inline.js'), buildInlineScript({ profile }));
await fs.writeFile(path.join(resources, 'background-entry.js'), buildBackgroundScript({ profile }));
await fs.writeFile(path.join(resources, 'popup.js'), buildPopupScript({ profile }));
await fs.writeFile(path.join(resources, 'options.js'), buildOptionsScript({ profile }));
console.log(`Current debug-local build staged only in ${resources}`);
