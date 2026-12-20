import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import type { Client } from 'pg';
import { storedArtifactText } from './artifacts.js';

export type EvidenceRoots = string | readonly string[];

function contains(root: string, path: string) {
  const location = relative(root, path);
  return location && location !== '..' && !location.startsWith('..' + sep);
}

async function readArtifact(roots: readonly string[], path: string) {
  if (
    !isAbsolute(path) ||
    !roots.some((root) => contains(root, path)) ||
    (await realpath(path)) !== path
  )
    throw new Error('Recorded evidence is outside the mounted Host storage');
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1) throw new Error('Recorded evidence is unavailable');
  return readFile(path, 'utf8');
}

async function canonicalRoot(root: string) {
  if ((await realpath(root)) !== root) throw new Error('An evidence root is an alias');
  return root;
}

/** Read stored evidence, falling back to the verified legacy binding during migration. */
export async function retainedEvidenceText(
  database: Client,
  project: string,
  source: string,
  legacy?: EvidenceRoots,
) {
  const retained = await storedArtifactText(database, project, source);
  if (retained !== undefined) return retained;
  if (legacy) return readArtifact(await evidenceDirectories(legacy), source);
  throw new Error('The registered evidence bytes are unavailable');
}

function evidenceDirectories(roots: EvidenceRoots) {
  return Promise.all((typeof roots === 'string' ? [roots] : roots).map(canonicalRoot));
}
