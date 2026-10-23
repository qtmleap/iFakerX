import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHARD_PATH = /^data\/addresses-[0-9]{2}\.json$/;
const SHARD_COUNT = 47;
const NAME_GROUPS = ['family', 'male', 'female', 'neutral'];
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function readRegular(file) {
  const info = fs.lstatSync(file);
  if (!info.isFile()) throw new Error(`Canonical input is not a regular file (symlink?): ${path.basename(file)}`);
  return fs.readFileSync(file);
}

async function loadNames(repositoryRoot) {
  const file = path.join(repositoryRoot, 'extension/name-data.js');
  const source = readRegular(file);
  const { NAME_DATA } = await import(`${pathToFileURL(file).href}?sha=${sha256(source)}`);
  const names = {};
  for (const group of NAME_GROUPS) {
    const entries = NAME_DATA?.[group];
    if (!Array.isArray(entries) || entries.length === 0) throw new Error(`Name group ${group} is missing or empty`);
    if (!entries.every(entry => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0])) {
      throw new Error(`Name group ${group} has malformed entries`);
    }
    names[group] = entries.map(entry => [entry[0]]);
  }
  return { names, sourceSha256: sha256(source) };
}

function validateShard(bytes, item) {
  const shard = JSON.parse(bytes.toString('utf8'));
  if (shard.prefecture !== item.prefecture || !Array.isArray(shard.rows) || shard.rows.length !== item.count) {
    throw new Error(`Shard ${item.path} does not match its index entry`);
  }
  for (const row of shard.rows) {
    if (!Array.isArray(row) || row.length !== 3 || !/^[0-9]{7}$/.test(row[0]) || !row[1] || !row[2]) {
      throw new Error(`Shard ${item.path} has an invalid address row`);
    }
  }
}

export async function prepareKeyboardData({ repositoryRoot, outputDir }) {
  const root = path.resolve(repositoryRoot);
  const output = path.resolve(outputDir);
  if (fs.existsSync(output) && fs.readdirSync(output).length > 0) throw new Error('Output directory must be empty');
  const indexBytes = readRegular(path.join(root, 'extension/data/index.json'));
  const index = JSON.parse(indexBytes.toString('utf8'));
  if (!Array.isArray(index.files) || index.files.length !== SHARD_COUNT) {
    throw new Error(`Canonical index must list ${SHARD_COUNT} shards`);
  }
  const { names, sourceSha256 } = await loadNames(root);
  const files = new Map();
  let total = 0;
  for (const item of index.files) {
    if (typeof item.path !== 'string' || !SHARD_PATH.test(item.path) || files.has(item.path)) {
      throw new Error(`Unsafe or duplicate shard path: ${String(item.path)}`);
    }
    const bytes = readRegular(path.join(root, 'extension', item.path));
    if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256) throw new Error(`Shard hash or bytes mismatch: ${item.path}`);
    validateShard(bytes, item);
    total += item.count;
    files.set(item.path, bytes);
  }
  if (total !== index.total) throw new Error('Canonical total does not match the shards');
  files.set('index.json', indexBytes);
  files.set('names.json', Buffer.from(JSON.stringify(names)));
  const resources = {};
  for (const relative of [...files.keys()].sort()) {
    const target = path.join(output, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, files.get(relative), { flag: 'wx' });
    resources[relative] = sha256(files.get(relative));
  }
  return {
    resources,
    provenance: { nameDataSha256: sourceSha256, indexSha256: sha256(indexBytes), shardCount: SHARD_COUNT, total },
  };
}
