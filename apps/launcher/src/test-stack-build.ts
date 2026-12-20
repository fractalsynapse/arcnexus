import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { imageDigest } from '../../../packages/foundation/src/runtime-image.js';
import type { ComposeBuild } from './test-stack-compose.js';
import { prepareNpmInputs } from './test-stack-npm.js';

const run = promisify(execFile);
type Result = { status: number; output: string };
type Docker = (args: string[], signal: AbortSignal) => Promise<Result>;

/** Build task-local images with a separate offline BuildKit worker and approved OCI inputs. */
export class TestStackBuilder {
  private readonly repository: string;
  private readonly records: string;
  private output = '';
  private ready = false;

  /** Use receipt-derived names for every build resource and image tag. */
  constructor(
    private readonly directory: string,
    private readonly name: string,
    private readonly image: string,
    private readonly docker: Docker,
    private readonly npmRegistries: readonly string[] = [],
  ) {
    this.repository = name + '-image';
    this.records = join(directory, 'built-images');
  }

  /** Reuse an existing task-owned image only when its complete build input matches. */
  async build(service: string, input: ComposeBuild, signal: AbortSignal) {
    this.output = '';
    const key = buildKey(service, this.image, input);
    const tag = this.repository + ':' + key;
    const observation = join(this.records, key, 'image');
    mkdirSync(join(this.records, key), { recursive: true, mode: 0o700 });
    const existing = await this.retainedImage(tag, observation, signal);
    if (existing) return { image: existing, output: '' };
    try {
      await this.buildImage(tag, input, signal);
      const built = await this.imageIdentity(tag, signal);
      if (!built) throw new Error('BuildKit did not load the task image');
      writeFileSync(observation, built, { mode: 0o600 });
      return { image: built, output: this.output };
    } catch (error) {
      signal.throwIfAborted();
      throw new Error('Compose build failed for ' + service + '\n' + this.output + String(error), {
        cause: error,
      });
    }
  }

  /** Prepare registry inputs on the provider before running the networkless builder. */
  private async buildImage(tag: string, input: ComposeBuild, signal: AbortSignal) {
    const directory = mkdtempSync(join(this.directory, 'build-input-'));
    try {
      const contexts: string[] = [];
      const cache = join(this.directory, 'npm-artifacts');
      for (const [alias, lock] of Object.entries(input.npmLocks ?? {})) {
        const output = join(directory, alias);
        this.output += await prepareNpmInputs(lock, output, cache, this.npmRegistries, signal);
        contexts.push('--build-context', alias + '=' + output);
      }
      await this.ensureWorker(signal);
      const bases = await this.contexts(input.bases, signal);
      await this.perform(buildArgs(this.name, tag, [...bases, ...contexts], input), signal);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  /** Remove only the receipt's named builder and its task-local image tags. */
  async close(signal: AbortSignal) {
    if (!existsSync(this.records)) return '';
    this.output = '';
    const registered = await this.docker(['buildx', 'inspect', this.name], signal);
    if (registered.status === 0) await this.perform(['buildx', 'rm', '--force', this.name], signal);
    else if (!isMissing(registered, 'builder', this.name)) throw new Error(registered.output);
    for (const key of readdirSync(this.records)) {
      const tag = this.repository + ':' + key;
      if (await this.imageIdentity(tag, signal))
        await this.perform(['image', 'rm', '--no-prune', tag], signal);
    }
    this.ready = false;
    return this.output;
  }

  /** Bootstrap and inspect the exact approved worker before executing any Dockerfile. */
  private async ensureWorker(signal: AbortSignal) {
    if (this.ready) return;
    const registered = await this.docker(['buildx', 'inspect', this.name], signal);
    if (registered.status !== 0) {
      if (!isMissing(registered, 'builder', this.name)) throw new Error(registered.output);
      await this.createWorker(signal);
    }
    await this.perform(['buildx', 'inspect', '--bootstrap', this.name], signal);
    const inspection = await this.docker(
      [
        'container',
        'inspect',
        '--format',
        '{{.HostConfig.NetworkMode}} {{.Image}}',
        'buildx_buildkit_' + this.name + '0',
      ],
      signal,
    );
    if (inspection.status !== 0 || inspection.output.trim() !== 'none ' + this.image)
      throw new Error('BuildKit worker differs from its offline approval: ' + inspection.output);
    this.ready = true;
  }

  /** Reserve an offline builder from a locally available approved image. */
  private async createWorker(signal: AbortSignal) {
    if (!(await this.imageIdentity(this.image, signal)))
      throw new Error('Approved BuildKit image is unavailable locally');
    await this.perform(
      [
        'buildx',
        'create',
        '--name',
        this.name,
        '--driver',
        'docker-container',
        '--driver-opt',
        'network=none',
        '--driver-opt',
        'image=' + this.image,
        '--buildkitd-flags',
        '--debug=false',
      ],
      signal,
    );
  }

  /** Reuse only a completed build whose loaded image still matches its recorded ID. */
  private async retainedImage(tag: string, observation: string, signal: AbortSignal) {
    if (!existsSync(observation)) return;
    const image = await this.imageIdentity(tag, signal);
    if (image && image !== readFileSync(observation, 'utf8'))
      throw new Error('Loaded Compose image differs from its retained build: ' + tag);
    return image;
  }

  /** Expose bases through local OCI layouts so the builder never needs a registry. */
  private async contexts(bases: ComposeBuild['bases'], signal: AbortSignal) {
    const contexts: string[] = [];
    for (const [alias, image] of Object.entries(bases)) {
      const layout = join(this.directory, 'oci-' + image.slice('sha256:'.length));
      if (!existsSync(layout)) await this.exportLayout(layout, image, signal);
      const index = ociIndex.parse(JSON.parse(readFileSync(join(layout, 'index.json'), 'utf8')));
      contexts.push(
        '--build-context',
        alias + '=oci-layout://' + layout + '@' + index.manifests[0]!.digest,
      );
    }
    return contexts;
  }

  /** Publish a complete approved OCI export only after Docker save and unpack both complete. */
  private async exportLayout(layout: string, image: string, signal: AbortSignal) {
    if (!(await this.imageIdentity(image, signal)))
      throw new Error('Approved build base is unavailable locally: ' + image);
    const temporary = mkdtempSync(join(this.directory, 'oci-export-'));
    const archive = join(temporary, 'base.tar');
    const output = join(temporary, 'layout');
    mkdirSync(output);
    try {
      await this.perform(['image', 'save', '--output', archive, image], signal);
      await run('/usr/bin/tar', ['-xf', archive, '-C', output], { signal });
      if (!existsSync(join(output, 'oci-layout')))
        throw new Error('The provider Docker image store did not export an OCI layout');
      renameSync(output, layout);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  /** Separate an absent image from an unavailable Docker engine. */
  private async imageIdentity(name: string, signal: AbortSignal) {
    const result = await this.docker(['image', 'inspect', '--format', '{{.Id}}', name], signal);
    if (result.status === 0) return imageDigest.parse(result.output.trim());
    if (!isMissing(result, 'image', name)) throw new Error(result.output);
  }

  /** Preserve real BuildKit and Docker output in the stack observation. */
  private async perform(args: string[], signal: AbortSignal) {
    const result = await this.docker(args, signal);
    this.output += result.output + '\n';
    if (result.status !== 0) throw new Error('Docker command exited ' + result.status);
  }
}

const ociIndex = z.object({ manifests: z.array(z.object({ digest: imageDigest })).min(1) });

/** Require a concrete missing-resource response before creating or skipping cleanup. */
function isMissing(result: Result, resource: 'builder' | 'image', name: string) {
  const message =
    resource === 'builder' ? 'no builder "' + name + '" found' : 'No such image: ' + name;
  return result.output.includes(message);
}

/** Bind the image to the recipe, dependency bytes, build arguments and approved build tools. */
function buildKey(service: string, builder: string, input: ComposeBuild) {
  const { context, dockerfile, args, target, bases, npmLocks } = input;
  const hash = createHash('sha256');
  hash.update(
    JSON.stringify([
      service,
      builder,
      relative(context, dockerfile),
      Object.entries(args ?? {}).sort(),
      target,
      Object.entries(bases).sort(),
    ]),
  );
  hash.update(readFileSync(dockerfile));
  if (existsSync(dockerfile + '.dockerignore'))
    hash.update(readFileSync(dockerfile + '.dockerignore'));
  for (const [alias, lock] of Object.entries(npmLocks ?? {}).sort())
    hash.update(JSON.stringify([alias, relative(context, lock)])).update(readFileSync(lock));
  hashPaths(hash, context, context);
  return hash.digest('hex');
}

/** Walk the already exported source by relative names and exact bytes. */
function hashPaths(hash: ReturnType<typeof createHash>, context: string, path: string) {
  const stat = statSync(path);
  hash.update(
    JSON.stringify([relative(context, path), stat.mode & 0o777, stat.isFile() ? stat.size : null]),
  );
  if (stat.isDirectory()) {
    for (const child of readdirSync(path).sort()) hashPaths(hash, context, join(path, child));
  } else hash.update(readFileSync(path));
}

/** Load one generated local tag without push, secrets, host networking or extra entitlements. */
function buildArgs(name: string, tag: string, contexts: string[], input: ComposeBuild) {
  return [
    'buildx',
    'build',
    '--builder',
    name,
    '--network',
    'none',
    '--progress',
    'plain',
    '--provenance=false',
    '--label',
    'io.arcnexus.test-builder=' + name,
    '--load',
    '--tag',
    tag,
    '--file',
    input.dockerfile,
    ...contexts,
    ...(input.target ? ['--target', input.target] : []),
    ...Object.entries(input.args ?? {}).flatMap(([key, value]) => [
      '--build-arg',
      key + '=' + String(value),
    ]),
    input.context,
  ];
}
