import { validateScriptName } from '../../shell/src/index.js';
import { commandClient } from './command-client.js';
import type { Capture } from '../../architecture/src/index.js';
import { team } from '../../team/src/index.js';

export interface ProjectScript {
  name: string;
  source: string;
}

/** Read approved bytes from the authority revision, never from the candidate workspace. */
export function projectScripts(names: readonly string[], capture?: Capture): ProjectScript[] {
  return names.map((name) => {
    validateScriptName(name);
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
export function stageScripts(scripts: readonly ProjectScript[], clients: string[]) {
  const inputs: string[] = [];
  const wire = 3 + scripts.length + clients.length;
  const programs = [
    ...scripts.map(({ name, source }) => ({
      name,
      source: '#!/usr/bin/node --experimental-strip-types\n' + source,
      ext: '.ts',
    })),
    ...clients.map((name) => ({ name, source: commandClient(name, wire), ext: '' })),
  ];
  const args = programs.flatMap(({ name, source, ext }) => {
    validateScriptName(name);
    const target = '/opt/arcnexus/project/' + name + ext;
    const descriptor = String(3 + inputs.length);
    inputs.push(source);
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
