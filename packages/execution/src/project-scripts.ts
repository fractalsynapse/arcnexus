import type { Capture } from '../../architecture/src/index.js';
import { team } from '../../team/src/index.js';

export interface ProjectScript {
  name: string;
  source: string;
}

/** Read approved bytes from the authority revision, never from the candidate workspace. */
export function projectScripts(names: readonly string[], capture?: Capture): ProjectScript[] {
  return names.map((name) => {
    const path = '.arc/architecture/scripts/' + name + '.ts';
    if (!capture?.source.files?.includes(path))
      throw new Error('Unprovisioned project script: ' + name);
    const ownership = team.ownerFor(Object.values(capture.components), path);
    if (ownership.kind !== 'owned' || ownership.owner.id !== capture.project.architect?.component)
      throw new Error('Project script lacks exclusive Architect ownership: ' + name);
    return { name, source: capture.source.read(path) };
  });
}

/** Deliver immutable commands via private descriptors even when Host scratch storage is noexec. */
export function stageScripts(scripts: readonly ProjectScript[]) {
  const inputs: string[] = [];
  const args = scripts.flatMap(({ name, source }) => {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Invalid project script: ' + name);
    const target = '/opt/arcnexus/project/' + name + '.ts';
    const descriptor = String(3 + inputs.length);
    inputs.push('#!/usr/bin/node --experimental-strip-types\n' + source);
    return [
      '--perms',
      '0500',
      '--ro-bind-data',
      descriptor,
      target,
      '--symlink',
      target,
      '/usr/bin/' + name,
    ];
  });
  return { inputs, args };
}
