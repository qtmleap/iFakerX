import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateLanAddress } from './lan-probe.mjs';

function replaceOnce(source, pattern, replacement) {
  const matches = source.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`));
  if (matches?.length !== 1) throw new Error('Extension source changed; LAN profile generation refused');
  return source.replace(pattern, replacement);
}

export async function createLanExtension({ address, port, outputDirectory, assignedAddresses }) {
  validateLanAddress(address, assignedAddresses);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid LAN test port');
  const sourceDirectory = fileURLToPath(new URL('../extension/', import.meta.url));
  await cp(sourceDirectory, outputDirectory, { recursive: true, errorOnExist: true, force: false });
  await writeFile(join(outputDirectory, 'package.json'), '{"private":true,"type":"module"}\n');
  const profilePath = join(outputDirectory, 'src/location-profile.ts');
  const profile = { kind: 'debug-lan', origin: `http://${address}:${port}` };
  const source = replaceOnce(await readFile(profilePath, 'utf8'), /export const PROFILE = Object\.freeze\([^\n]+\);/,
    `export const PROFILE = Object.freeze(${JSON.stringify(profile)});`);
  await writeFile(profilePath, source);
  const builder = await import(pathToFileURL(join(outputDirectory, 'build.ts')).href);
  await writeFile(join(outputDirectory, 'content.js'), builder.buildContentScript());
  await writeFile(join(outputDirectory, 'inline.js'), builder.buildInlineScript({ profile }));
  await writeFile(join(outputDirectory, 'background-entry.js'), builder.buildBackgroundScript({ profile }));
  await writeFile(join(outputDirectory, 'popup.js'), builder.buildPopupScript({ profile }));
  await writeFile(join(outputDirectory, 'options.js'), builder.buildOptionsScript({ profile }));
  const manifestPath = join(outputDirectory, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.name = `${manifest.name} LAN Test`;
  manifest.host_permissions = [...new Set([...manifest.host_permissions, `http://${address}/*`])];
  manifest.content_scripts[0].matches = [...manifest.host_permissions];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const filename of ['popup.html', 'popup.js']) {
    const path = join(outputDirectory, filename);
    const content = await readFile(path, 'utf8');
    await writeFile(path, content.replaceAll('localhost / 127.0.0.1', `localhost / 127.0.0.1 / LAN検証 ${address}:${port}`));
  }
  return { outputDirectory, origin: `http://${address}:${port}` };
}

async function main() {
  const argumentsList = process.argv.slice(2);
  const options = {};
  for (let index = 0; index < argumentsList.length; index += 2) {
    const name = argumentsList[index];
    if (!['--address', '--port'].includes(name) || argumentsList[index + 1] === undefined) throw new Error('Usage: node scripts/lan-extension.mjs --address PRIVATE_IP [--port 8770]');
    options[name.slice(2)] = argumentsList[index + 1];
  }
  const address = validateLanAddress(options.address ?? '');
  const port = Number(options.port ?? 8770);
  await mkdir('artifacts', { recursive: true });
  const temporary = await mkdtemp(resolve('artifacts/lan-profile-'));
  const result = await createLanExtension({ address, port, outputDirectory: join(temporary, 'extension') });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
