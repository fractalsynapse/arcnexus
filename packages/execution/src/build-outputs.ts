import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Capture } from '../../architecture/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { runConfinedCheck } from './check.js';
import type { CommandObservation } from './command-checks.js';

type Recipe = NonNullable<Capture['project']['capabilities']['buildOutput']>;
type Request = Parameters<typeof runConfinedCheck>[0];
interface Product {
  path: string;
  digest: string;
}

/** Seal only ordinary files from a completed process. Never follow links out of a sandbox. */
function fingerprint(root: string) {
  const hash = createHash('sha256');
  function visit(path: string) {
    const stat = lstatSync(path);
    const key = path.slice(root.length);
    hash.update(JSON.stringify([key, stat.mode, stat.size]));
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    } else if (stat.isFile() && stat.nlink === 1) hash.update(readFileSync(path));
    else throw Error('Build outputs must be private regular files');
  }
  visit(root);
  return hash.digest('hex');
}

/** Cache only within one admitted execution. A worker restart always gives a cold cache. */
export class BuildOutputs {
  private readonly products = new Map<string, Product>();

  /** Bind reuse to the whole source snapshot, toolchain, authority and actual installation. */
  bind(recipe: Recipe | undefined, observe: (event: Record<string, unknown>) => void) {
    if (!recipe) return;
    return (request: Request, inputs: CommandObservation['inputs']) => {
      const command = [request.executable, ...request.args].join(' ');
      if (request.script || request.inventory || request.socket) return runConfinedCheck(request);
      const { source, authority, runtime, parser, scripts, dependencies } = inputs;
      const key = textDigest(
        JSON.stringify([recipe, source, authority, runtime, parser, scripts, dependencies]),
      );
      if (command === recipe.command) return this.produce(request, recipe.directory, key, observe);
      const ready = this.products.get(key);
      if (!ready || !recipe.consumers.some((c) => command === c || command.startsWith(c + ' ')))
        return runConfinedCheck(request);
      if (fingerprint(ready.path) !== ready.digest)
        throw Error('Build output changed after sealing');
      observe({ buildReuse: { command, key, digest: ready.digest } });
      return runConfinedCheck({
        ...request,
        output: { directory: recipe.directory, path: ready.path, readOnly: true },
      });
    };
  }

  /** Build in an empty mount and withhold publication until the launcher confirms success. */
  private async produce(
    request: Request,
    directory: string,
    key: string,
    observe: (event: Record<string, unknown>) => void,
  ) {
    const path = mkdtempSync(join(tmpdir(), 'arc-output-'));
    try {
      const result = await runConfinedCheck({
        ...request,
        output: { path, directory, readOnly: false },
      });
      if (
        result.status === 0 &&
        !result.diagnostic &&
        !request.signal.aborted &&
        !this.products.has(key)
      ) {
        this.seal({ key, path, log: request.log }, observe);
      }
      return result;
    } finally {
      if (this.products.get(key)?.path !== path) rmSync(path, { recursive: true, force: true });
    }
  }

  /** Treat a non-regular output as a cache miss, retaining the original command result. */
  private seal(
    { key, path, log }: { key: string; path: string; log: string },
    observe: (event: Record<string, unknown>) => void,
  ) {
    let digest: string;
    try {
      digest = fingerprint(path);
    } catch (error) {
      observe({ buildNotReusable: { key, reason: String(error) } });
      return;
    }
    observe({ buildProduced: { key, digest, log } });
    this.products.set(key, { path, digest });
  }

  /** Release disposable compiled trees independently of retained evidence. */
  close() {
    for (const { path } of this.products.values()) rmSync(path, { recursive: true, force: true });
    this.products.clear();
  }
}
