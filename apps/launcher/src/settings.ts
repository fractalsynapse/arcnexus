import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { providerIdentitySchema } from '../../../packages/capacity/src/index.js';
import { endpoint, type Identity } from './connection.js';

const concurrency = z.coerce.number().int().positive().default(3);
const config = z.strictObject({ api: z.string(), mcp: z.string(), concurrency });
const configurationFile = 'config.json';
const storedIdentity = z.strictObject({ api: z.string(), identity: providerIdentitySchema });

const directory = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
  'arcnexus',
  'launcher',
);

/** Return the provider's positive worker count from trusted launcher configuration. */
export function hostConcurrency(value?: string) {
  return concurrency.parse(value);
}

/** Apply the same persisted capacity to the connected service and manual dispatch. */
export function configuredHostConcurrency() {
  return savedSettings()?.concurrency ?? hostConcurrency();
}

/** Locate the provider-specific lock beside the trusted enrollment configuration. */
export function providerLockFile(provider: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return join(directory, z.uuid().parse(provider) + '.lock');
}

function load(name: string) {
  try {
    return JSON.parse(readFileSync(join(directory, name), 'utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function save(name: string, value: unknown) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(directory, '.write-'));
  try {
    const staged = join(temporary, name);
    writeFileSync(staged, JSON.stringify(value) + '\n', { mode: 0o600 });
    renameSync(staged, join(directory, name));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function savedSettings() {
  return config.optional().parse(load(configurationFile));
}

export function configure(api: string, mcp: string, count?: string) {
  const capacity = count === undefined ? configuredHostConcurrency() : hostConcurrency(count);
  save(configurationFile, { api: endpoint(api), mcp: endpoint(mcp), concurrency: capacity });
}

export function settings() {
  const saved = savedSettings();
  return config.parse({
    api: process.env.ARC_API_URL ?? saved?.api,
    mcp: process.env.ARC_MCP_URL ?? saved?.mcp,
    concurrency: saved?.concurrency,
  });
}

export function saveIdentity(api: string, identity: Identity) {
  save('identity.json', { api: endpoint(api), identity });
}

export function identityFor(api: string) {
  const stored = storedIdentity.parse(load('identity.json'));
  if (stored.api !== endpoint(api))
    throw new Error('Launcher identity belongs to a different platform');
  return stored.identity;
}
