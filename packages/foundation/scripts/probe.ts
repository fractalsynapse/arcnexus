import { build } from 'esbuild';
import { projectInputs } from '../src/impact.js';
import { requireComplete } from './complete.js';
import { mkdirSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Quality, ownedSuite, registerSuite } from '../src/index.js';

const [owner, path, ...extra] = process.argv.slice(2);
if (!owner || extra.length) throw Error('Specify one owner and optionally one owned test file');
const quality = new Quality(process.cwd());
if (path) await runSuite(owner, path);
else process.exitCode = await diagnose(owner);

/** Compile runnable JS fixtures separately from the required typechecked build. */
async function runSuite(owner: string, path: string) {
  const members = quality.components();
  if (!ownedSuite(process.cwd(), path, owner, members))
    throw Error('Expected a single owned source suite');
  registerSuite(path, members, readFileSync(path, 'utf8'));
  mkdirSync('dist', { recursive: true });
  if (!lstatSync('dist').isDirectory()) throw Error('Expected a local build directory');
  const output = mkdtempSync('dist/.probe-');
  try {
    const { fileNames } = projectInputs(process.cwd());
    await build({
      entryPoints: fileNames.filter((f) => !f.endsWith('.d.ts')),
      outbase: '.',
      outdir: output,
      platform: 'node',
      format: 'esm',
      target: 'node22',
    });
    console.log('Diagnostic only. Running ' + path);
    await requireComplete([join(output, path.replace(/\.ts$/, '.js'))]);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

async function diagnose(owner: string) {
  const { files, consumers, errors } = await quality.impact(owner);
  console.log(
    JSON.stringify({
      owner,
      files: files.length,
      directConsumers: consumers.length,
      owners: [...new Set(consumers.map((f) => f.owner))].sort(),
    }),
  );
  for (const finding of errors) console.error(JSON.stringify(finding));
  const lint = await quality.lint(files);
  return errors.length ? 1 : lint;
}
