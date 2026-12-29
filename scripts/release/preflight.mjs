import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { REPORT_SCHEMA_VERSION } from './artifact-flavor.mjs';
import { HOST_SWIFT_FILES, NO_LOGGING_SOURCES } from './host-sources.mjs';
import { RELEASE_UI_FILES, RELEASE_UI_SHA256 } from './app-links.mjs';
import { validateCheckedInProject } from './checked-in-project.mjs';

// What Safari loads. Everything else in the extension directory is source that no product may hold.
export const PRODUCT_FILES = Object.freeze(['background-entry.js', 'inline.js', 'manifest.json', 'options.css', 'options.html', 'options.js',
  'popup.css', 'popup.html', 'popup.js', '_locales/en/messages.json', '_locales/ja/messages.json']);
const SOURCE_MODULES = ['address-data', 'analyzer-dom', 'analyzer-heading-patterns', 'analyzer-headings', 'analyzer-ownership', 'analyzer-patterns', 'analyzer-roles',
  'analyzer-signup', 'analyzer-split', 'analyzer-types', 'analyzer-values', 'analyzer', 'background', 'browser-types', 'candidate', 'generator-core',
  'generator', 'gesture-intent', 'i18n', 'inline-controller', 'inline-support', 'location-profile', 'name-candidate', 'native-settings', 'options',
  'page-controller', 'page-notice', 'page-session', 'page-types', 'password-characters', 'password-form', 'password-pattern', 'password-rules', 'phone', 'popup',
  'site-permission-changes', 'site-permissions', 'site-settings', 'types'];
export const ICON_SIZES = Object.freeze([48, 96, 128, 1024]);
export const HOST_FILES = Object.freeze([...HOST_SWIFT_FILES,
  'en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings', 'App.entitlements', 'Extension.entitlements']);
const HOSTS = ['http://localhost/*', 'http://127.0.0.1/*'];
const PHONE_WARN_DAYS = 14;
export const DATA_FILES = ['data/index.json', ...Array.from({ length: 47 }, (_, index) => `data/addresses-${String(index + 1).padStart(2, '0')}.json`)];
export const ICON_FILES = Object.freeze(ICON_SIZES.map((size) => `icons/icon-${size}.png`));
// All that the source directory may hold. The generated content.js is inert and never shipped.
export const EXTENSION_SOURCE_FILES = Object.freeze([...PRODUCT_FILES, ...DATA_FILES, ...SOURCE_MODULES.map((name) => `src/${name}.ts`), 'build.ts', 'bun-worker.ts',
  'content.js', 'globals.d.ts', 'name-data.js', 'name-data.d.ts', 'phone-data.js', 'phone-data.d.ts'].sort());
export const STAGED_RESOURCE_FILES = Object.freeze([...PRODUCT_FILES, ...DATA_FILES, ...ICON_FILES].sort());
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PRIVATE_ADDRESS = /\b(?:10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|0\.0\.0\.0)\b/;
const AUDITED_PRIVACY = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>NSPrivacyTracking</key><false/><key>NSPrivacyTrackingDomains</key><array/><key>NSPrivacyCollectedDataTypes</key><array/><key>NSPrivacyAccessedAPITypes</key><array><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryUserDefaults</string><key>NSPrivacyAccessedAPITypeReasons</key><array><string>CA92.1</string></array></dict><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryFileTimestamp</string><key>NSPrivacyAccessedAPITypeReasons</key><array><string>C617.1</string></array></dict></array></dict></plist>';
const groupEntitlement = (group) => '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.application-groups</key><array><string>' + group + '</string></array></dict></plist>';

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  requireCondition(JSON.stringify(actual) === JSON.stringify(expected), message);
}

export function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function validateConfig(input) {
  const keys = ['appName', 'displayName', 'bundleId', 'teamId', 'version', 'build', 'minimumOS', 'scope', 'usesNonExemptEncryption'];
  requireCondition(input && typeof input === 'object' && !Array.isArray(input), 'Invalid release config');
  equal(Object.keys(input).sort(), [...keys].sort(), 'Unexpected or missing release config fields');
  requireCondition(typeof input.appName === 'string' && /^[A-Za-z][A-Za-z0-9]{1,63}$/.test(input.appName), 'Invalid appName');
  requireCondition(typeof input.displayName === 'string' && input.displayName.length > 0 && input.displayName.length <= 80 &&
    !/[\x00-\x1f"\\]|\$[({]|__(?:DISPLAY_NAME|EXTENSION_BUNDLE_IDENTIFIER|VERSION)__/.test(input.displayName), 'Invalid displayName');
  requireCondition(typeof input.bundleId === 'string' && /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]*){2,}$/.test(input.bundleId) && input.bundleId.length < 230, 'Invalid bundle identity');
  requireCondition(typeof input.teamId === 'string' && /^[A-Z0-9]{10}$/.test(input.teamId), 'Invalid team identity');
  requireCondition(typeof input.version === 'string' && VERSION.test(input.version) && input.version.split('.').every((value) => Number(value) <= 65535), 'Invalid version');
  requireCondition(typeof input.build === 'string' && /^[1-9]\d{0,8}$/.test(input.build), 'Invalid build number');
  requireCondition(typeof input.minimumOS === 'string' && /^[1-9]\d?\.(?:0|[1-9]\d?)$/.test(input.minimumOS), 'Invalid deployment target');
  requireCondition(Number(input.minimumOS.split('.')[0]) >= 17, 'Release requires deployment target 17.0 or later');
  requireCondition(input.scope === 'permission-scoped-https', 'Only permission-scoped-https release scope is supported');
  requireCondition(input.usesNonExemptEncryption === null || typeof input.usesNonExemptEncryption === 'boolean', 'Encryption declaration must be explicit boolean or null');
  return { ...input };
}

export function validateManifest(manifest, { debug = false } = {}) {
  const keys = ['manifest_version', 'name', 'version', 'description', 'default_locale', 'permissions', 'host_permissions', 'content_scripts', 'background', 'action', 'options_ui', 'content_security_policy', 'icons'];
  requireCondition(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'Invalid manifest');
  requireCondition(Object.keys(manifest).every((key) => keys.includes(key)), 'Unexpected manifest capability');
  requireCondition(manifest.manifest_version === 3 && VERSION.test(manifest.version), 'Invalid manifest version');
  requireCondition(typeof manifest.name === 'string' && manifest.name.length > 0 && typeof manifest.description === 'string', 'Invalid manifest description');
  equal(manifest.permissions, debug ? ['activeTab', 'scripting', 'storage'] : ['scripting', 'storage', 'nativeMessaging'], 'Release permissions changed');
  requireCondition(manifest.default_locale === 'en' && /^__MSG_[A-Za-z0-9_]+__$/.test(manifest.description), 'Manifest localization changed');
  if (debug) {
    equal(manifest.host_permissions, HOSTS, 'Debug host allowlist changed');
  } else {
    equal(manifest.host_permissions, ['https://*/*'], 'HTTPS host scope changed');
  }
  equal(manifest.content_scripts, [{ matches: debug ? HOSTS : ['https://*/*'], js: ['inline.js'], run_at: 'document_start', all_frames: false }], 'Static bootstrap changed');
  equal(manifest.background, { scripts: ['background-entry.js'], persistent: false }, 'Nonpersistent background changed');
  equal(manifest.options_ui, { page: 'options.html' }, 'Release options page changed');
  requireCondition(manifest.action?.default_popup === 'popup.html' && typeof manifest.action.default_title === 'string' && Object.keys(manifest.action).length === 2, 'Release popup changed');
  equal(manifest.content_security_policy, { extension_pages: "script-src 'self'; object-src 'none'" }, 'Release CSP changed');
  if (manifest.icons !== undefined) equal(manifest.icons, Object.fromEntries(ICON_SIZES.map((size) => [size, `icons/icon-${size}.png`])), 'Release icons changed');
  return manifest;
}

export async function listFiles(directory, prefix = '') {
  const stat = await fs.lstat(directory);
  requireCondition(stat.isDirectory() && !stat.isSymbolicLink(), `Resource directory is not a real directory: ${directory}`);
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    requireCondition(!entry.isSymbolicLink(), `Symlink resource refused: ${relative}`);
    if (entry.isDirectory()) files.push(...await listFiles(path.join(directory, entry.name), relative));
    else {
      requireCondition(entry.isFile(), `Unsupported resource: ${relative}`);
      files.push(relative);
    }
  }
  return files.sort();
}

export async function fingerprint(directory) {
  const files = await listFiles(directory);
  return Object.fromEntries(await Promise.all(files.map(async (relative) => [relative, sha256(await fs.readFile(path.join(directory, relative)))])));
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function validatePng(bytes, size, { allowTransparency = false } = {}) {
  requireCondition(bytes.length >= 57 && bytes.length <= 16 * 1024 * 1024 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Invalid PNG icon');
  const chunks = [];
  let offset = 8;
  while (offset < bytes.length) {
    requireCondition(offset + 12 <= bytes.length, 'Truncated PNG icon');
    const length = bytes.readUInt32BE(offset);
    requireCondition(offset + length + 12 <= bytes.length, 'Truncated PNG chunk');
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    requireCondition(crc32(bytes.subarray(offset + 4, offset + 8 + length)) === bytes.readUInt32BE(offset + 8 + length), 'Invalid PNG checksum');
    chunks.push({ type, data });
    offset += length + 12;
  }
  const header = chunks[0];
  requireCondition(header.type === 'IHDR' && header.data.length === 13 && chunks.at(-1).type === 'IEND' && chunks.at(-1).data.length === 0, 'Invalid PNG structure');
  const metadata = header.data;
  requireCondition(metadata.readUInt32BE(0) === size && metadata.readUInt32BE(4) === size && metadata[8] === 8 && [2, 6].includes(metadata[9]) && metadata[10] === 0 && metadata[11] === 0 && metadata[12] === 0, `Expected non-interlaced ${size}px RGB icon`);
  requireCondition(!chunks.some((chunk) => chunk.type === 'tRNS'), 'Transparent PNG icon refused');
  const channels = metadata[9] === 6 ? 4 : 3;
  const stride = size * channels;
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)), { maxOutputLength: size * (stride + 1) });
  requireCondition(raw.length === size * (stride + 1), 'Invalid PNG image data');
  let previous = Buffer.alloc(stride);
  for (let row = 0; row < size; row++) {
    const filter = raw[row * (stride + 1)];
    requireCondition(filter <= 4, 'Invalid PNG filter');
    const current = Buffer.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
    for (let column = 0; column < stride; column++) {
      const left = column >= channels ? current[column - channels] : 0;
      const above = previous[column];
      const upperLeft = column >= channels ? previous[column - channels] : 0;
      const predictor = left + above - upperLeft;
      const distances = [Math.abs(predictor - left), Math.abs(predictor - above), Math.abs(predictor - upperLeft)];
      const paeth = distances[0] <= distances[1] && distances[0] <= distances[2] ? left : distances[1] <= distances[2] ? above : upperLeft;
      const addition = [0, left, above, Math.floor((left + above) / 2), paeth][filter];
      current[column] = (current[column] + addition) & 255;
      if (channels === 4 && column % 4 === 3 && !allowTransparency) requireCondition(current[column] === 255, 'Transparent PNG icon refused');
    }
    previous = current;
  }
}

async function validateData(extensionDir) {
  const index = JSON.parse(await fs.readFile(path.join(extensionDir, 'data/index.json'), 'utf8'));
  requireCondition(index.version === 1 && Array.isArray(index.files) && index.files.length === 47 && typeof index.source === 'string' && typeof index.license === 'string', 'Invalid address index');
  const prefectures = new Set();
  let total = 0;
  for (let position = 0; position < index.files.length; position++) {
    const entry = index.files[position];
    requireCondition(entry.path === DATA_FILES[position + 1] && typeof entry.prefecture === 'string' && entry.prefecture.length > 0 && !prefectures.has(entry.prefecture), 'Address index path or prefecture mismatch');
    prefectures.add(entry.prefecture);
    const bytes = await fs.readFile(path.join(extensionDir, entry.path));
    requireCondition(entry.bytes === bytes.length && entry.sha256 === sha256(bytes), `Address shard hash mismatch: ${entry.path}`);
    const shard = JSON.parse(bytes);
    requireCondition(shard.prefecture === entry.prefecture && Array.isArray(shard.rows) && shard.rows.length === entry.count && entry.count > 0, `Address shard count mismatch: ${entry.path}`);
    for (const row of shard.rows) requireCondition(Array.isArray(row) && row.length === 3 && /^\d{7}$/.test(row[0]) && row.slice(1).every((value) => typeof value === 'string' && value.length > 0), `Invalid address row: ${entry.path}`);
    total += entry.count;
  }
  requireCondition(index.total === total, 'Address total mismatch');
  return total;
}

async function validateNames(extensionDir) {
  const source = await fs.readFile(path.join(extensionDir, 'name-data.js'), 'utf8');
  const match = source.match(/^export const NAME_DATA = (\{[\s\S]*\});\n$/);
  requireCondition(match, 'Invalid name data module');
  const pools = JSON.parse(match[1]);
  requireCondition(pools && typeof pools === 'object' && !Array.isArray(pools), 'Invalid name pools');
  equal(Object.keys(pools).sort(), ['family', 'female', 'male', 'neutral'], 'Unexpected name pools');
  for (const [style, rows] of Object.entries(pools)) {
    requireCondition(Array.isArray(rows) && rows.length === (style === 'neutral' ? 1000 : 5000), `Invalid name pool count: ${style}`);
    const writings = new Set();
    for (const tuple of rows) {
      requireCondition(Array.isArray(tuple) && tuple.length === 3 && tuple.every(value => typeof value === 'string'), `Invalid name tuple: ${style}`);
      requireCondition(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+$/u.test(tuple[0]) &&
        /^[ァ-ヶヷ-ヺー]+$/u.test(tuple[1]) && /^[a-z]{1,24}$/.test(tuple[2]), `Invalid name fields: ${style}`);
      requireCondition(!writings.has(tuple[0]), `Duplicate name writing: ${style}`);
      writings.add(tuple[0]);
    }
  }
  const metadataPath = path.join(path.dirname(extensionDir), 'data/names/metadata.json');
  const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
  requireCondition(metadata.version === 1 && metadata.output?.sha256 === sha256(Buffer.from(source)) &&
    metadata.output?.bytes === Buffer.byteLength(source), 'Name data hash differs from prepared metadata');
  for (const [style, rows] of Object.entries(pools)) requireCondition(metadata.counts?.[style] === rows.length, `Name metadata count mismatch: ${style}`);
}

async function validatePhones(extensionDir, { now = Date.now() } = {}) {
  const source = await fs.readFile(path.join(extensionDir, 'phone-data.js'), 'utf8');
  const match = source.match(/^export const PHONE_DATA = (\{[^\n]+\});\n$/);
  requireCondition(match, 'Invalid phone data module');
  const data = JSON.parse(match[1]);
  const validator = await import(pathToFileURL(path.join(extensionDir, 'src/phone.ts')).href);
  const { status, asOf, expiresAt, daysRemaining, policy } = await validator.inspectPhoneData(data, { now });
  requireCondition(status !== 'expired', `Phone data expired on ${expiresAt} (asOf ${asOf}); run "bun run update:phones && bun run build"`);
  requireCondition(status === 'valid', 'Phone data is invalid or expired');
  const metadata = JSON.parse(await fs.readFile(path.join(path.dirname(extensionDir), 'data/phones/metadata.json'), 'utf8'));
  const payload = JSON.parse(data.payload);
  requireCondition(metadata.version === 1 && metadata.output?.sha256 === sha256(Buffer.from(source)) &&
    metadata.output?.bytes === Buffer.byteLength(source) && metadata.asOf === payload.asOf && metadata.expiresAt === payload.expiresAt &&
    metadata.counts?.unassignedPrefixes === policy.prefixes.length && metadata.counts?.checkedPrefixes === 900 &&
    metadata.counts?.numbersPerPrefix === 100000, 'Phone metadata mismatch');
  equal(metadata.sources, payload.sources, 'Phone source provenance mismatch');
  return { asOf, expiresAt, daysRemaining, expiringSoon: daysRemaining <= PHONE_WARN_DAYS };
}

function importBuilder(sourceDir) {
  return import(pathToFileURL(path.join(sourceDir, 'build.ts')).href);
}

export async function validateExtension({ extensionDir, sourceDir, config, now }) {
  const { buildInlineScript, buildBackgroundScript, buildContentScript, buildPopupScript, buildOptionsScript } = await importBuilder(sourceDir || extensionDir);
  return validateExtensionWithBuilder({ extensionDir, sourceDir, config, now, buildInlineScript, buildBackgroundScript, buildContentScript,
    buildPopupScript, buildOptionsScript });
}

export async function validateExtensionWithBuilder({ extensionDir, sourceDir, config, now, buildInlineScript, buildBackgroundScript, buildContentScript,
  buildPopupScript, buildOptionsScript }) {
  const staged = sourceDir !== undefined;
  const builders = [buildInlineScript, buildBackgroundScript, ...(staged ? [] : [buildContentScript, buildPopupScript, buildOptionsScript])];
  requireCondition(builders.every((builder) => typeof builder === 'function'), 'Extension builder functions are required');
  equal(await listFiles(extensionDir), staged ? STAGED_RESOURCE_FILES : EXTENSION_SOURCE_FILES, 'Unexpected resource outside release whitelist');
  const manifest = validateManifest(JSON.parse(await fs.readFile(path.join(extensionDir, 'manifest.json'), 'utf8')), { debug: !staged });
  const catalogs = await Promise.all(['en', 'ja'].map(async (language) => JSON.parse(await fs.readFile(path.join(extensionDir, `_locales/${language}/messages.json`), 'utf8'))));
  equal(Object.keys(catalogs[0]).sort(), Object.keys(catalogs[1]).sort(), 'Extension localization keys differ');
  for (const key of Object.keys(catalogs[0])) {
    const messages = catalogs.map(catalog => catalog[key]?.message);
    requireCondition(messages.every(message => typeof message === 'string' && message.trim()), `Empty extension localization: ${key}`);
    equal(messages[0].match(/\$[A-Za-z0-9_]+\$/g)?.sort() || [], messages[1].match(/\$[A-Za-z0-9_]+\$/g)?.sort() || [], `Extension localization placeholders differ: ${key}`);
  }
  const descriptionKey = manifest.description.slice(6, -2);
  requireCondition(catalogs.every(catalog => catalog[descriptionKey]?.message), 'Missing manifest description translation');
  requireCondition(catalogs.every(catalog => catalog[descriptionKey].message.length <= 112), 'Manifest description exceeds 112 characters');
  if (staged) {
    requireCondition(config && manifest.version === config.version && manifest.name === config.displayName, 'Staged manifest version or name mismatch');
    requireCondition(manifest.icons !== undefined, 'Missing release icons');
  }
  // A product only holds scripts bundled from the sources, so those are checked in either case.
  const sources = sourceDir || extensionDir;
  const analyzer = await fs.readFile(path.join(sources, 'src/analyzer.ts'), 'utf8');
  const allowFunction = analyzer.match(/export function isAllowedLocation\([^\n]*\n[\s\S]*?\n\}/g);
  const expectedFunction = 'export function isAllowedLocation(loc: LocationLike | null): boolean { return isProfileLocation(loc); }';
  requireCondition(allowFunction?.length === 1 && allowFunction[0].replace(/\s+/g, '') === expectedFunction.replace(/\s+/g, ''), 'Analyzer profile delegation changed');
  for (const filename of staged ? PRODUCT_FILES : EXTENSION_SOURCE_FILES.filter((name) => !DATA_FILES.includes(name))) {
    const bytes = await fs.readFile(path.join(extensionDir, filename));
    requireCondition(!PRIVATE_ADDRESS.test(bytes.toString('utf8')), `LAN address found in release source: ${filename}`);
    if (staged && !['manifest.json', 'inline.js', 'background-entry.js'].includes(filename)) {
      const source = RELEASE_UI_FILES.includes(filename) ? path.join(path.dirname(sourceDir), 'release', filename) : path.join(sourceDir, filename);
      requireCondition(bytes.equals(await fs.readFile(source)), `Staged resource changed: ${filename}`);
      if (RELEASE_UI_FILES.includes(filename)) requireCondition(sha256(bytes) === RELEASE_UI_SHA256[filename], `Unaudited app launcher: ${filename}`);
    }
  }
  await validateNames(sources);
  const phoneData = await validatePhones(sources, { now });
  const profile = { kind: staged ? 'permission-scoped-https' : 'debug-local' };
  if (!staged) {
    const profileSource = await fs.readFile(path.join(extensionDir, 'src/location-profile.ts'), 'utf8');
    requireCondition(profileSource.includes("Object.freeze({ kind: 'debug-local' } as LocationProfile);"), 'Debug profile changed');
  }
  const generated = { inline: ['inline.js', buildInlineScript], background: ['background-entry.js', buildBackgroundScript],
    ...(staged ? {} : { content: ['content.js', buildContentScript], popup: ['popup.js', buildPopupScript], options: ['options.js', buildOptionsScript] }) };
  for (const [name, [filename, build]] of Object.entries(generated)) {
    equal(await fs.readFile(path.join(extensionDir, filename), 'utf8'), build({ profile }), `Stale generated ${name} bundle`);
  }
  // The popup is copied from the source directory, which holds that of the debug profile, so it must not depend on the profile.
  if (staged) for (const filename of PRODUCT_FILES.filter((name) => name.endsWith('.js'))) {
    requireCondition(!/debug-local|debug-lan|http:\/\/localhost|127\.0\.0\.1/.test(await fs.readFile(path.join(extensionDir, filename), 'utf8')), 'Debug code in product bundle');
  }
  if (staged) for (const size of ICON_SIZES) validatePng(await fs.readFile(path.join(extensionDir, `icons/icon-${size}.png`)), size, { allowTransparency: true });
  return { addressRows: await validateData(extensionDir), resources: await fingerprint(extensionDir), phoneData };
}

export async function preflightRelease({ repositoryRoot, configPath, now } = {}) {
  requireCondition(typeof repositoryRoot === 'string' && repositoryRoot.length > 0, 'Explicit repositoryRoot is required');
  const root = path.resolve(repositoryRoot);
  const config = validateConfig(JSON.parse(await fs.readFile(configPath ? path.resolve(root, configPath) : path.join(root, 'release/config.json'), 'utf8')));
  const validated = await validateExtension({ extensionDir: path.join(root, 'extension'), now });
  validateManifest(JSON.parse(await fs.readFile(path.join(root, 'release/manifest.json'), 'utf8')));
  for (const filename of RELEASE_UI_FILES) requireCondition(sha256(await fs.readFile(path.join(root, 'release', filename))) === RELEASE_UI_SHA256[filename], `Unaudited app launcher: ${filename}`);
  const { buildReleaseOptionsScript } = await importBuilder(path.join(root, 'extension'));
  equal(await fs.readFile(path.join(root, 'release/options.js'), 'utf8'), buildReleaseOptionsScript(), 'Stale generated release options bundle');
  for (const size of ICON_SIZES) validatePng(await fs.readFile(path.join(root, `release/assets/icon-${size}.png`)), size);
  for (const size of ICON_SIZES) validatePng(await fs.readFile(path.join(root, `release/assets/extension-icon-${size}.png`)), size, { allowTransparency: true });
  validatePng(await fs.readFile(path.join(root, 'release/assets/icon-source.png')), 1024, { allowTransparency: true });
  const privacy = await fs.readFile(path.join(root, 'release/PrivacyInfo.xcprivacy'), 'utf8');
  requireCondition(privacy.trim().replace(/>\s+</g, '><') === AUDITED_PRIVACY, 'Privacy artifact differs from audited declarations');
  for (const filename of HOST_FILES) {
    const source = await fs.readFile(path.join(root, 'release/host', filename), 'utf8');
    requireCondition(source.length > 0 && !PRIVATE_ADDRESS.test(source), `Invalid release host source: ${filename}`);
    requireCondition(!/__[A-Z_]+__/.test(source), `Unresolved native source placeholder: ${filename}`);
    if (NO_LOGGING_SOURCES.includes(filename)) requireCondition(!/\bos_log\b|\bNSLog\b|\bprint\s*\(/.test(source), 'Native message logging refused');
    if (filename.endsWith('.entitlements')) requireCondition(source.trim().replace(/>\s+</g, '><') === groupEntitlement(`group.${config.bundleId}`), 'Unexpected native group entitlement');
  }
  await validateCheckedInProject({ repositoryRoot: root, config });
  return { reportSchemaVersion: REPORT_SCHEMA_VERSION, artifactFlavor: 'standard', phase: 'preflight', config, encryptionCompliance: config.usesNonExemptEncryption === null ? 'publisher-decision-pending' : 'publisher-configured', addressRows: validated.addressRows, phoneData: validated.phoneData };
}
