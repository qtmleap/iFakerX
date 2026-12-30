// Stages the web extension that the app extension ships, and installs a staged copy into a built .appex.
// Stage:   node scripts/stage-extension-resources.mjs --root <repository> --flavor <standard|public-hme|debug-hme> --output <dir>
// Install: node scripts/stage-extension-resources.mjs --install-from <staged-dir> --dest <appex-resources-dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ICON_SIZES, PRODUCT_FILES, STAGED_RESOURCE_FILES, listFiles, sha256, validateConfig, validateExtension } from './release/preflight.mjs';
import { ARTIFACT_FLAVORS } from './release/artifact-flavor.mjs';
import { RELEASE_UI_FILES } from './release/app-links.mjs';

const PROFILE = Object.freeze({ kind: 'permission-scoped-https' });
// Any name that a staged file has now or had in an earlier version. Nothing native in an .appex looks like this.
const WEB_EXTENSION_FILE = /^(?:_locales\/[A-Za-z_]+\/messages\.json|data\/(?:index|names|addresses-\d{2})\.json|icons\/icon-\d+\.png)$/;
const isWebExtensionFile = (filename) => STAGED_RESOURCE_FILES.includes(filename) || WEB_EXTENSION_FILE.test(filename);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

async function exists(filename) {
  try { await fs.lstat(filename); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function put(filename, content) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, content);
}

function overlaps(left, right) {
  const inside = (parent, child) => {
    const relative = path.relative(parent, child);
    return relative === '' || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  return inside(left, right) || inside(right, left);
}

// A build phase stages again into the same directory. Only an earlier staging may be replaced, never other files.
async function clearStaging(outputDir) {
  if (!await exists(outputDir)) return;
  if ((await listFiles(outputDir)).some((filename) => !isWebExtensionFile(filename))) throw new Error('Staging output holds files other than staged extension resources');
  await fs.rm(outputDir, { recursive: true, force: true });
}

/** Writes and validates the 64 files of the shipped web extension. The standard scripts and the HME scripts are the only difference between flavors. */
export async function stageExtensionResources({ repositoryRoot, outputDir, artifactFlavor, config: input } = {}) {
  for (const [name, value] of Object.entries({ repositoryRoot, outputDir })) if (typeof value !== 'string' || !value.trim()) throw new Error(`Explicit ${name} is required`);
  if (!ARTIFACT_FLAVORS.includes(artifactFlavor)) throw new Error('Unknown or missing artifact flavor');
  const root = path.resolve(repositoryRoot);
  const output = path.resolve(outputDir);
  const sourceDir = path.join(root, 'extension');
  if (overlaps(sourceDir, output) || overlaps(path.join(root, 'release'), output)) throw new Error('Staging output must not overlap the sources');
  const config = validateConfig(input ?? JSON.parse(await fs.readFile(path.join(root, 'release/config.json'), 'utf8')));
  await clearStaging(output);
  const hme = artifactFlavor === 'standard' ? null : await import('../experimental/hme/build.ts');
  const builder = await import(pathToFileURL(path.join(sourceDir, 'build.ts')).href);
  const scripts = hme ? hme.buildHmeScripts({ profile: PROFILE, repositoryRoot: root }) :
    { inline: builder.buildInlineScript({ profile: PROFILE }), background: builder.buildBackgroundScript({ profile: PROFILE }) };
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'release/manifest.json'), 'utf8'));
  manifest.name = config.displayName;
  manifest.action.default_title = config.displayName;
  manifest.version = config.version;
  manifest.icons = Object.fromEntries(ICON_SIZES.map((size) => [size, `icons/icon-${size}.png`]));
  const generated = { 'inline.js': scripts.inline, 'background-entry.js': scripts.background, 'manifest.json': `${JSON.stringify(manifest, null, 2)}\n` };
  for (const filename of PRODUCT_FILES) {
    await put(path.join(output, filename), generated[filename] ?? await fs.readFile(path.join(RELEASE_UI_FILES.includes(filename) ? path.join(root, 'release') : sourceDir, filename)));
  }
  await fs.cp(path.join(sourceDir, 'data'), path.join(output, 'data'), { recursive: true, force: false, errorOnExist: true });
  for (const size of ICON_SIZES) await put(path.join(output, `icons/icon-${size}.png`), await fs.readFile(path.join(root, `release/assets/extension-icon-${size}.png`)));
  return hme ? hme.validateHmeExtension({ extensionDir: output, repositoryRoot: root, config }) : validateExtension({ extensionDir: output, sourceDir, config });
}

/** Replaces the web extension files of a built .appex, and leaves its native files alone. */
export async function installExtensionResources({ stagedDir, destinationDir } = {}) {
  for (const [name, value] of Object.entries({ stagedDir, destinationDir })) if (typeof value !== 'string' || !value.trim()) throw new Error(`Explicit ${name} is required`);
  const staged = await fs.realpath(path.resolve(stagedDir));
  if (!same(await listFiles(staged), STAGED_RESOURCE_FILES)) throw new Error('Staged extension differs from the fixed resource allowlist');
  await fs.mkdir(path.resolve(destinationDir), { recursive: true });
  // An archive build reaches its products through a symbolic link.
  const destination = await fs.realpath(path.resolve(destinationDir));
  if (overlaps(staged, destination)) throw new Error('Staged and installed extension directories must not overlap');
  for (const filename of await listFiles(destination)) if (isWebExtensionFile(filename)) await fs.rm(path.join(destination, filename));
  const resources = {};
  for (const filename of STAGED_RESOURCE_FILES) {
    const bytes = await fs.readFile(path.join(staged, filename));
    await put(path.join(destination, filename), bytes);
    resources[filename] = sha256(bytes);
  }
  return { resources };
}

function parseArguments(argumentsList) {
  const options = {};
  for (let index = 0; index < argumentsList.length; index += 2) {
    const [name, value] = [argumentsList[index], argumentsList[index + 1]];
    if (!['--root', '--flavor', '--output', '--install-from', '--dest'].includes(name) || !value || Object.hasOwn(options, name)) throw new Error('Invalid or duplicate staging option');
    options[name] = value;
  }
  return options;
}

export async function main(argumentsList = process.argv.slice(2)) {
  const options = parseArguments(argumentsList);
  const names = Object.keys(options).sort();
  if (same(names, ['--flavor', '--output', '--root'])) {
    const { resources } = await stageExtensionResources({ repositoryRoot: options['--root'], outputDir: options['--output'], artifactFlavor: options['--flavor'] });
    return { mode: 'staged', artifactFlavor: options['--flavor'], files: Object.keys(resources).length };
  }
  if (same(names, ['--dest', '--install-from'])) {
    const { resources } = await installExtensionResources({ stagedDir: options['--install-from'], destinationDir: options['--dest'] });
    return { mode: 'installed', files: Object.keys(resources).length };
  }
  throw new Error('Usage: stage-extension-resources.mjs --root <dir> --flavor <standard|public-hme|debug-hme> --output <dir> | --install-from <staged-dir> --dest <appex-resources-dir>');
}

// Node resolves symbolic links in import.meta.url but not in argv, and a build phase that does nothing must not succeed.
if (process.argv[1] && await fs.realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) {
  main().then((result) => process.stdout.write(`${JSON.stringify(result)}\n`), (error) => {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 1;
  });
}
