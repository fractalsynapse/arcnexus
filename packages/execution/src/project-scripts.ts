import { validateScriptName } from '../../shell/src/index.js';
import { commandClient } from './command-client.js';
export interface ProjectScript {
  name: string;
  source: string;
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
