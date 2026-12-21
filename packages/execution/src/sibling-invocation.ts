import { normalize, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { checkMounts, guestWorkspace } from './check-sandbox.js';
import { isolation, workspaceArguments } from './bash.js';
import { nextDescriptor } from './process.js';

function refuse(): never {
  throw new Error('Unsupported verification sandbox request');
}

/** Accept only the two production sandbox grammars. Never forward caller options to Bubblewrap. */
export function siblingInvocation(raw: unknown) {
  if (
    !Array.isArray(raw) ||
    !raw.every((value) => typeof value === 'string' && !value.includes('\0'))
  )
    refuse();
  const input: string[] = [...raw];
  const descriptors: string[] = [];
  const args: string[] = [];
  const take = () => input.shift() ?? refuse();
  const accept = (...words: string[]) => {
    for (const word of words) if (take() !== word) refuse();
  };
  const emit = (...words: string[]) => {
    accept(...words);
    args.push(...words);
  };
  const status = input[0] === '--json-status-fd' ? input.splice(0, 2) : undefined;
  const request = { input, accept, emit, descriptors };
  if (input[3] === '--new-session') shell(request);
  else check(request);
  if (status) {
    if (descriptors.includes('both') || status[1] !== String(nextDescriptor(descriptors))) refuse();
    args.unshift('--json-status-fd', status[1]);
    descriptors.push('out');
  }
  return { args: [...args, ...input], descriptors };
}

interface Request {
  input: string[];
  accept: (...words: string[]) => void;
  emit: (...words: string[]) => void;
  descriptors: string[];
}

function local(value: string) {
  if (
    !value ||
    !value.startsWith('/tmp/') ||
    normalize(value) !== value ||
    realpathSync(value) !== value
  )
    refuse();
  return value;
}

function shell(request: Request) {
  const { input, accept, emit, descriptors } = request;
  emit(...isolation);
  accept('--disable-userns');
  while (input[0] === '--ro-bind' && input[1]?.startsWith('/') && !input[1].startsWith('/tmp/')) {
    const path = input[1];
    if (
      !/^\/(?:usr\/bin\/[\w.+-]+|(?:usr\/)?lib(?:64)?\/[\w.+/-]+)$/.test(path) ||
      normalize(path) !== path
    )
      refuse();
    emit('--ro-bind', path, path);
  }
  const channels = programs(request);
  const results = input[2] === '/arc-results' ? local(input[1]!) : undefined;
  const workspace = local(input[results ? 4 : 1]!);
  emit(...workspaceArguments(workspace, results));
  if (input[0] === '/usr/bin/bash') {
    emit('/usr/bin/bash', '--noprofile', '--norc', '-s');
    if (channels) descriptors.push('both', 'both');
  } else if (!/^\/usr\/bin\/[\w-]+$/.test(input[0] ?? '')) refuse();
}

function programs({ input, emit, descriptors }: Request) {
  let channels = false;
  while (input[0] === '--perms') {
    const file = input[4] ?? refuse();
    const name = /^\/opt\/arcnexus\/project\/([\w-]+)(?:\.ts)?$/.exec(file)?.[1] ?? refuse();
    emit(
      '--perms',
      '0500',
      '--ro-bind-data',
      String(nextDescriptor(descriptors)),
      file,
      '--symlink',
      file,
      '/usr/bin/' + name,
    );
    descriptors.push('in');
    channels ||= !file.endsWith('.ts');
  }

  return channels;
}

function check({ input, accept, emit }: Request) {
  const tree = local(input[input.indexOf('--overlay-src') + 1]!);
  const at = input.indexOf('--tmp-overlay');
  const common = input[at + 1] === guestWorkspace ? undefined : local(input[at + 3]!);
  const cwd = common ? tree : guestWorkspace;
  emit(...checkMounts(tree, common));
  if (!common) accept('--disable-userns');
  if (input[0] === '--ro-bind' || input[0] === '--bind') {
    const mode = input[0];
    const path = local(input[1]!);
    const dest = input[2];
    if (mode === '--ro-bind' && dest === join(cwd, '.git')) emit(mode, path, dest);
    else emit(mode, path, join(cwd, 'node_modules'));
  }
  emit('--chdir', cwd, '--');
  if (!input.length) refuse();
}
