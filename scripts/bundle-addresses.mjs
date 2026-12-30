import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const EXCLUDED_TOWN = /[（）()、〜～~・，,「」［］\[\]]|番地|無番地|地割|階|ビル|区画|以下|次に|場合|その他|いない|除く|一円|を除/;
const COLUMNS = ['postalCode', 'prefecture', 'city', 'town', 'prefectureKana', 'cityKana', 'townKana', 'townFlags', 'simpleTownCandidate'];

export function isStrictRow(row) {
  const [postalCode, prefecture, city, town, , , , flags, simple] = row;
  return simple === true
    && /^[0-9]{7}$/.test(postalCode)
    && /^[01]{4}$/.test(flags)
    && flags[0] !== '1'
    && Boolean(prefecture && city && town)
    && !EXCLUDED_TOWN.test(town);
}

export function buildShards(source) {
  if (source.schemaVersion !== 1 || JSON.stringify(source.columns) !== JSON.stringify(COLUMNS)) {
    throw new Error('unexpected postal-towns schema');
  }
  const byPrefecture = new Map();
  for (const row of source.rows) {
    if (!isStrictRow(row)) continue;
    if (!byPrefecture.has(row[1])) byPrefecture.set(row[1], []);
    byPrefecture.get(row[1]).push([row[0], row[2], row[3]]);
  }
  if (byPrefecture.size !== 47) throw new Error(`expected 47 prefectures, got ${byPrefecture.size}`);
  return [...byPrefecture].map(([prefecture, rows], position) => ({
    path: `data/addresses-${String(position + 1).padStart(2, '0')}.json`,
    prefecture,
    rows,
  }));
}

export function buildAddressBundle({ sourcePath, metadataPath, outDir }) {
  const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  const shards = buildShards(source);
  fs.mkdirSync(outDir, { recursive: true });
  // The names are kept in the same directory.
  for (const name of fs.readdirSync(outDir)) if (/^(?:index|addresses-\d{2})\.json$/.test(name)) fs.rmSync(path.join(outDir, name));
  for (const shard of shards) {
    const body = JSON.stringify({ prefecture: shard.prefecture, rows: shard.rows });
    const bytes = Buffer.from(`${body}\n`);
    shard.bytes = bytes.length;
    shard.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(path.join(outDir, path.basename(shard.path)), bytes);
  }
  const index = {
    version: 1,
    source: metadata.source,
    sourceUrl: metadata.sourceUrl,
    license: metadata.licenseSummary,
    licensePage: metadata.licensePage,
    processing: `${metadata.processing} 町域単一郵便番号・単純町域のみを都道府県別JSONへ分割。`,
    archiveSha256: metadata.archiveSha256,
    ...(metadata.csvSha256 ? { csvSha256: metadata.csvSha256 } : {}),
    total: shards.reduce((sum, shard) => sum + shard.rows.length, 0),
    files: shards.map((shard) => ({ path: shard.path, prefecture: shard.prefecture, count: shard.rows.length, bytes: shard.bytes, sha256: shard.sha256 })),
  };
  fs.writeFileSync(path.join(outDir, 'index.json'), `${JSON.stringify(index)}\n`);
  return index;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = buildAddressBundle({
    sourcePath: fileURLToPath(new URL('data/derived/postal-towns.json', root)),
    metadataPath: fileURLToPath(new URL('data/derived/metadata.json', root)),
    outDir: fileURLToPath(new URL('extension/data/', root)),
  });
  console.log(`${index.files.length} shards, ${index.total} rows`);
}
