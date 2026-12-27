import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  chmodSync,
  constants,
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';

export const npmOrigin = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    );
  }, 'Use an HTTPS registry origin without credentials, path or query')
  .transform((value) => new URL(value).origin);

const packageLock = z.object({
  lockfileVersion: z.union([z.literal(2), z.literal(3)]),
  packages: z.record(
    z.string(),
    z.object({
      resolved: z.string().optional(),
      integrity: z.string().optional(),
    }),
  ),
});
type Artifact = { url: URL; algorithm: string; expected: string; name: string };

/** Supply only integrity-verified locked tarballs to an offline BuildKit named context. */
export async function prepareNpmInputs(
  lock: string,
  directory: string,
  cache: string,
  registries: readonly string[],
  signal: AbortSignal,
) {
  mkdirSync(directory, { recursive: true });
  chmodSync(directory, 0o755);
  if (!registries.length)
    return 'No npm registry is approved. Using the offline toolchain cache.\n';
  const distinct = registryInputs(lock, registries);
  mkdirSync(cache, { mode: 0o700, recursive: true });
  let fetched = 0;
  for (const artifact of distinct.values()) {
    signal.throwIfAborted();
    const path = join(cache, artifact.name);
    if (await materialize(artifact, path, signal)) fetched++;
    // The offline builder may use a different uid. Never chmod a hard link to the cache.
    const copy = join(directory, artifact.name);
    copyFileSync(path, copy, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    chmodSync(copy, 0o444);
  }
  return `Verified npm registry inputs: ${fetched} fetched, ${distinct.size - fetched} reused.\n`;
}

/** Validate every remote entry before issuing any request and share identical bytes. */
function registryInputs(path: string, registries: readonly string[]) {
  const { packages } = packageLock.parse(JSON.parse(readFileSync(path, 'utf8')));
  const entries = Object.values(packages).flatMap((entry) => lockedArtifact(entry, registries));
  return new Map(entries.map((entry) => [entry.name, entry]));
}

/** Decide all network destinations from the checked lock and the provider's trusted allowlist. */
function lockedArtifact(
  value: z.infer<typeof packageLock>['packages'][string],
  registries: readonly string[],
): Artifact[] {
  const { resolved, integrity } = value;
  if (!resolved || resolved.startsWith('file:') || !/^[a-z][a-z0-9+.-]*:/i.test(resolved))
    return [];
  const url = new URL(resolved);
  if (
    url.protocol !== 'https:' ||
    !registries.includes(url.origin) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith('.tgz')
  )
    throw new Error('npm lockfile artifact is outside an approved registry: ' + url.origin);
  const sri = /^sha(256|384|512)-([a-zA-Z0-9+/]+={0,2})$/.exec(integrity ?? '');
  if (!sri) throw new Error('npm lockfile artifact requires SHA-256, SHA-384 or SHA-512 integrity');
  const [, bits, encoded] = sri;
  const digest = Buffer.from(encoded!, 'base64');
  if (digest.toString('base64') !== encoded || digest.length * 8 !== Number(bits))
    throw new Error('Invalid npm lockfile integrity');
  const algorithm = 'sha' + bits;
  const expected = digest.toString('hex');
  return [{ url, algorithm, expected, name: algorithm + '-' + expected + '.tgz' }];
}

/** Never release a partial, redirected or mismatched registry response to the builder. */
async function materialize(artifact: Artifact, path: string, signal: AbortSignal) {
  if (existsSync(path)) {
    await verifyRetained(artifact, path, signal);
    return false;
  }
  const temporary = path + '.' + randomUUID();
  try {
    await download(artifact, temporary, signal);
    renameSync(temporary, path);
    return true;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Stream the exact response to disposable storage and verify the declared integrity. */
async function download(artifact: Artifact, path: string, signal: AbortSignal) {
  const response = await fetch(artifact.url, { signal, redirect: 'error', credentials: 'omit' });
  if (!response.ok || !response.body)
    throw new Error(
      'Approved npm registry returned HTTP ' + response.status + ' for ' + artifact.url.pathname,
    );
  const hash = createHash(artifact.algorithm);
  const observer = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(response.body, observer, createWriteStream(path, { flags: 'wx', mode: 0o600 }), {
    signal,
  });
  if (hash.digest('hex') !== artifact.expected)
    throw new Error('npm lockfile integrity mismatch for ' + artifact.url.pathname);
}

/** A reused content-addressed file must still carry the complete locked bytes. */
async function verifyRetained(artifact: Artifact, path: string, signal: AbortSignal) {
  const hash = createHash(artifact.algorithm);
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk as Buffer);
  if (hash.digest('hex') !== artifact.expected)
    throw new Error('Retained npm registry input is corrupt');
}
