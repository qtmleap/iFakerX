import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const tests = fs.readdirSync(path.join(root, 'tests')).filter(name => /^(?:hme-|native-hme\.)/.test(name) && name.endsWith('.test.js')).sort();
if (!tests.length) throw new Error('No HME tests found');
const result = spawnSync(process.execPath, ['--test', '--test-timeout=20000', ...tests.map(name => path.join(root, 'tests', name))], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
