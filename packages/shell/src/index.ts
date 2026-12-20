import type { Context } from 'cordis';
import { parse, walk, type Word } from 'sh-syntax';
import { parserEndpoint, type ParserAdapter } from '../../foundation/src/index.js';

declare module 'cordis' {
  interface Context {
    shell: Shell;
  }
}

export interface ShellGrants {
  commands: readonly string[];
  scripts: readonly string[];
  environment: string;
  verification: readonly string[];
}

/** Match complete literal command words. Expansion is permitted only after the approved prefix. */
function literal(word: Word) {
  const [part] = word.parts;
  return word.parts.length === 1 && part?.type === 'Lit' ? part.value : undefined;
}

/** Require an unambiguous static command prefix before matching executable words. */
export function commandPrefix(command: string) {
  if (!/^[\w.:-]+(?:[ \t]+[\w.:-]+)*$/.test(command))
    throw new Error('Invalid command prefix: ' + command);
  return command.split(/[ \t]+/);
}

export function validateScriptName(name: string) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Invalid project script: ' + name);
}

/** Script publication cannot replace a binary, scoped command or the interpreter itself. */
export function validateScriptGrants(
  scripts: readonly string[],
  commands: readonly string[],
  binaries = commands,
) {
  if (!scripts.length) return;
  const names = new Set(['bash', ...commands.map((command) => commandPrefix(command)[0]!)]);
  for (const script of scripts) {
    validateScriptName(script);
    if (names.has(script)) throw new Error('Conflicting project script: ' + script);
    names.add(script);
  }
  if (!binaries.includes('node'))
    throw new Error('Project scripts require an authorized node runtime');
}

/** Allow only literal error handling options under an existing interpreter grant. */
function validateStrictMode(words: (string | undefined)[], bash: boolean) {
  if (!bash) throw new Error('Command not authorized: set requires a full bash grant');
  const flags = words[1] ?? '';
  if (words.length === 2 && /^-[eu]+$/.test(flags)) return;
  if (words.length === 3 && /^-[eu]*o$/.test(flags) && words[2] === 'pipefail') return;
  throw new Error('Unsupported set options. Use literal strict flags such as set -euo pipefail');
}

/** Inspect nested calls as well as top-level statements before entering the confined runtime. */
export function bashAdapter(grants: ShellGrants, run: ParserAdapter): ParserAdapter {
  const prefixes = [...grants.commands, ...grants.scripts].map(commandPrefix);
  const bash = grants.commands.includes('bash');
  return async (source) => {
    const program = await parse(source);
    walk(program, (node) => {
      if (node.type === 'Stmt' && (node.background || node.coprocess || node.disown))
        throw new Error('Detached execution is unavailable');
      if (
        ['FuncDecl', 'CoprocClause', 'DeclClause', 'LetClause', 'TimeClause', 'ProcSubst'].includes(
          node.type,
        )
      )
        throw new Error('Unsupported Bash construct: ' + node.type);
      if (node.type !== 'CallExpr' || !node.args.length) return;
      const words = node.args.map(literal);
      if (prefixes.some((prefix) => prefix.every((part, i) => words[i] === part))) return;
      if (words[0] === 'set') return validateStrictMode(words, bash);
      throw new Error(
        'Command not authorized: ' +
          (words[0] ?? 'dynamic name') +
          '. Check shell index for granted command prefixes',
      );
    });
    return run(source);
  };
}

/** Capture the trusted parser composition separately from untrusted activity requests. */
export class Shell {
  /** Bind a fresh executor and immutable command set to one activity. */
  bind(grants: ShellGrants, run: ParserAdapter) {
    const parsers = new Map<string, ParserAdapter>();
    if (grants.commands.length || grants.scripts.length)
      parsers.set('bash', bashAdapter(grants, run));
    return parserEndpoint(grants, parsers);
  }
}

export const shellPlugin = {
  /** Publish command composition without granting runtime access. */
  apply(context: Context) {
    context.provide('shell', new Shell());
  },
};
