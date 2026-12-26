import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const experiment = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || '');
const expected = path.resolve(experiment, '../../artifacts');
if (!root.startsWith(expected + path.sep) || !root.endsWith('/source')) throw new Error('An isolated artifacts source copy is required');
for (const relative of ['', 'release', 'release/host', 'release/host/App', 'scripts', 'scripts/release']) {
  const directory = path.join(root, relative);
  if (await fs.realpath(directory) !== directory) throw new Error('Probe source must not traverse symlinks');
}
for (const relative of ['release/config.json', 'release/host/SafariWebExtensionHandler.swift', 'release/options.js', 'release/options.ts',
  'scripts/release/app-links.mjs', 'scripts/release/artifact-flavor.mjs', 'release/host/App/HostAppLinks.swift', 'release/host/SceneDelegate.swift']) {
  if ((await fs.lstat(path.join(root, relative))).isSymbolicLink()) throw new Error('Probe mutation target must not be a symlink');
}
const configPath = path.join(root, 'release/config.json');
const config = JSON.parse(await fs.readFile(configPath));
if (config.bundleId !== 'jp.qleap.ifakerx' || config.build !== '12') throw new Error('Expected own-app Debug12 baseline');
const replaceOnce = (source, anchor, value) => {
  if (source.split(anchor).length !== 2) throw new Error('Unexpected probe source anchor');
  return source.replace(anchor, () => value);
};
config.build = '14';
await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
const handlerPath = path.join(root, 'release/host/SafariWebExtensionHandler.swift');
let handler = await fs.readFile(handlerPath, 'utf8');
const anchor = '        let reply = NativePolicyBridge(store: NativePolicyStore.appGroup())';
handler = replaceOnce(handler, anchor, `#if DEBUG && IFAKERX_PRIVATE_LAUNCH_PROBE
        if let reply = PrivateLaunchProbe.response(to: message) {
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: reply]
            context.completeRequest(returningItems: [response], completionHandler: nil)
            return
        }
#endif
${anchor}`);
const intent = await fs.readFile(path.join(experiment, 'PrivateSettingsIntent.swift'), 'utf8');
await fs.writeFile(handlerPath, handler + '\n' + intent + '\n' + await fs.readFile(path.join(experiment, 'PrivateLaunchProbe.swift'), 'utf8'));
const linksPath = path.join(root, 'release/host/App/HostAppLinks.swift');
await fs.appendFile(linksPath, '\n' + intent);
const scenePath = path.join(root, 'release/host/SceneDelegate.swift');
await fs.writeFile(scenePath, replaceOnce(await fs.readFile(scenePath, 'utf8'),
  '        if let pendingURL { open(pendingURL) }', `#if DEBUG && IFAKERX_PRIVATE_LAUNCH_PROBE
        if let directory = PrivateSettingsIntent.directory,
           PrivateSettingsIntent.consume(directory: directory, now: Date().timeIntervalSince1970) {
            open(URL(string: "jp.qleap.ifakerx://settings")!)
        }
#endif
        if let pendingURL { open(pendingURL) }`));
const optionsPath = path.join(root, 'release/options.js');
const original = await fs.readFile(optionsPath, 'utf8');
const launcher = await fs.readFile(path.join(experiment, 'launcher.mjs'), 'utf8');
// The page is generated, and preflight refuses one that differs from its source, so the source is what changes.
const optionsSourcePath = path.join(root, 'release/options.ts');
await fs.writeFile(optionsSourcePath, launcher + '\n' + replaceOnce(await fs.readFile(optionsSourcePath, 'utf8'), '  try { openApp(destination); } catch {}',
  '  void launchOwnApp({ document, browser, fallback: openApp }).catch(() => {});'));
const { buildReleaseOptionsScript } = await import(pathToFileURL(path.join(root, 'extension/build.ts')).href);
const options = buildReleaseOptionsScript();
await fs.writeFile(optionsPath, options);
const hashesPath = path.join(root, 'scripts/release/app-links.mjs');
const oldHash = createHash('sha256').update(original).digest('hex');
const newHash = createHash('sha256').update(options).digest('hex');
await fs.writeFile(hashesPath, replaceOnce(await fs.readFile(hashesPath, 'utf8'), oldHash, newHash));
const flavorPath = path.join(root, 'scripts/release/artifact-flavor.mjs');
await fs.writeFile(flavorPath, replaceOnce(await fs.readFile(flavorPath, 'utf8'),
  'DEBUG IFAKERX_HME_EXPERIMENT\';', 'DEBUG IFAKERX_HME_EXPERIMENT IFAKERX_PRIVATE_LAUNCH_PROBE\';'));
await fs.writeFile(path.join(root, '../probe-isolation.json'), JSON.stringify({
  configuration: 'Debug', privateAPI: 'LSApplicationWorkspace', ownBundleID: config.bundleId,
  build: config.build, upload: 'forbidden', stage: 'foreground plus one-shot native settings routing',
}, null, 2) + '\n');
process.stdout.write('Prepared isolated development-only launch probe\n');
