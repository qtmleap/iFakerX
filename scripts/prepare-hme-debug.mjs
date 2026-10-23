import path from 'node:path';
import { prepareHmeDevelopment } from '../experimental/hme/build.mjs';

const values = {};
const args = process.argv.slice(2);
for (let index = 0; index < args.length; index += 2) {
  const key = args[index];
  if (!['--root', '--output'].includes(key) || typeof args[index + 1] !== 'string' || values[key]) throw new Error('Use --root <source> --output <fresh directory>');
  values[key] = path.resolve(args[index + 1]);
}
if (!values['--root'] || !values['--output']) throw new Error('Explicit root and new output are required');
const report = await prepareHmeDevelopment({ repositoryRoot: values['--root'], outputDir: values['--output'] });
process.stdout.write(JSON.stringify({ phase: report.phase, artifactFlavor: report.artifactFlavor, build: report.config.build }) + '\n');
