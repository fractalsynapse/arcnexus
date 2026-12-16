import { validateScriptName } from '../../shell/src/index.js';
import { commandClient } from './command-client.js';

const interpreter = '/usr/bin/node --experimental-strip-types';

// Node's --check parses .ts files as JavaScript. Strip types and parse without linking or evaluating.
const syntaxCheck = [
  'const source = require("node:fs").readFileSync(process.argv[1], "utf8");',
  'const code = require("node:module").stripTypeScriptTypes(source);',
  'new (require("node:vm").SourceTextModule)(code, { identifier: process.argv[1] });',
].join(' ');

export interface ProjectScript {
  name: string;
  source: string;
}

function guestPrograms(scripts: readonly ProjectScript[], clients: string[]) {
  const wire = 3 + scripts.length + clients.length;
  return [
    ...scripts.map(({ name, source }) => ({
      name,
      source: '#!' + interpreter + '\n' + source,
      ext: '.ts',
    })),
    ...clients.map((name) => ({ name, source: commandClient(name, wire), ext: '' })),
  ];
}

/** Deliver immutable commands via private descriptors even when Host scratch storage is noexec. */
export function stageScripts(scripts: readonly ProjectScript[], clients: string[]) {
  const probes = new Map<string, string>();
  const inputs: string[] = [];
  const programs = guestPrograms(scripts, clients);
  const args = programs.flatMap(({ name, source, ext }) => {
    validateScriptName(name);
    const target = '/opt/arcnexus/project/' + name + ext;
    if (ext)
      probes.set(name, `${interpreter} --experimental-vm-modules -e '${syntaxCheck}' ${target}`);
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
  return { inputs, args, probes };
}
