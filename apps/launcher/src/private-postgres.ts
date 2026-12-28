import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  lstatSync,
} from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline';
import {
  fixtureKey,
  postgresIdentity,
} from '../../../packages/execution/src/postgresql-provider.js';
import type { RequiredCheckAssignment } from '../../../packages/coordination/src/index.js';
import { docker } from './docker-host-image.js';

type Proof = ReturnType<import('./test-stack-runtime.js').TestStackRuntime['proof']>;
/** Provider-owned storage and an admitted image ID are never taken from the check command. */
export class PrivatePostgres {
  readonly provider: string;

  /** Pin the trusted image and canonical storage root. */
  constructor(
    private storage: string,
    private image: string,
  ) {
    if (realpathSync(storage) !== storage)
      throw new Error('Private PostgreSQL requires admitted storage and an immutable image');
    this.provider = postgresIdentity(image);
  }

  /** Derive the reconciliation label without an external path. */
  private identity(input: RequiredCheckAssignment) {
    if (input.provider !== this.provider) throw new Error('Foreign PostgreSQL provider');
    const key = fixtureKey(input);
    const root = join(this.storage, key);
    return { root, directory: join(root, 'pg'), label: 'arcnexus.fixture=' + key };
  }

  /** An isolated server has no host network, engine socket, project files or managed credentials. */
  async prepare(input: RequiredCheckAssignment, signal: AbortSignal, proof?: Proof) {
    signal.throwIfAborted();
    const { root, directory, label } = this.identity(input);
    const { uid, gid } = userInfo();
    if (!uid) throw new Error('Private PostgreSQL requires an unprivileged provider');
    // Standalone Docker registers the mount before creating it. Compose binds the private directory at launch.
    if (directory.includes(':')) throw new Error('Invalid PostgreSQL exchange path');
    const created = proof ? undefined : await this.create(directory, label, uid, gid);
    signal.throwIfAborted();
    mkdirSync(root, { mode: 0o700 });
    mkdirSync(directory, { mode: 0o700 });
    const id = proof ? await launchProof(proof, directory, label, uid + ':' + gid) : created!;
    if (created) await docker('start', id);
    await ready(id, signal);
    chmodSync(directory, 0o700);
    return { fixture: input.fixture, socket: join(directory, '.s.PGSQL.5432') };
  }

  /** Create a networkless, unprivileged server with one private exchange directory. */
  private async create(directory: string, label: string, uid: number, gid: number) {
    return (
      await docker(
        'create',
        '--pull=never',
        '--network=none',
        '--user',
        uid + ':' + gid,
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--label',
        label,
        '-e',
        'PGDATA=/tmp/data',
        '-e',
        'POSTGRES_HOST_AUTH_METHOD=trust',
        '--volume',
        directory + ':/var/run/postgresql',
        this.image,
        '-c',
        'listen_addresses=',
      )
    ).trim();
  }

  /** Reconcile even an interrupted create by exact receipt, attempt and fixture identity. */
  async dispose(input: RequiredCheckAssignment) {
    const { root, label } = this.identity(input);
    const ids = (await docker('ps', '-aq', '--no-trunc', '--filter', 'label=' + label)).trim();
    for (const id of ids ? ids.split('\n') : []) {
      // A replacement lease has a different control directory. Only Docker knows the old mount.
      const path = (
        await docker(
          'inspect',
          '--format',
          '{{range .Mounts}}{{if and (eq .Type "bind") (eq .Destination "/var/run/postgresql")}}{{.Source}}{{end}}{{end}}',
          id,
        )
      ).trim();
      const previous = dirname(path);
      if (basename(previous) !== basename(root) || path !== join(previous, 'pg'))
        throw new Error('Unexpected private PostgreSQL mount');
      await docker('stop', id);
      if (previous !== root && existsSync(previous)) {
        removeExchange(previous, path);
      }
      await docker('rm', '--volumes', id);
    }
    if (existsSync(root)) rmSync(root, { recursive: true });
  }
}

// Never recursively remove an inspected path. Leave unexpected entries for investigation.
function removeExchange(root: string, directory: string) {
  for (const path of [root, directory]) {
    if (!existsSync(path)) continue;
    const info = lstatSync(path);
    if (realpathSync(path) !== path || !info.isDirectory() || info.uid !== userInfo().uid)
      throw new Error('Untrusted PostgreSQL exchange directory');
  }
  if (existsSync(directory)) rmdirSync(directory);
  rmdirSync(root);
}

/** The entrypoint starts a temporary database before the final PID 1 server. */
async function ready(id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const logs = spawn('/usr/bin/docker', ['logs', '--follow', id], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const stop = () => {
    logs.kill();
  };
  signal.addEventListener('abort', stop, { once: true });
  const lines = createInterface({ input: logs.stderr });
  logs.on('error', () => lines.close());
  const diagnostics = [];
  try {
    for await (const line of lines) {
      diagnostics.push(line);
      if (line.includes('[1] LOG:  database system is ready to accept connections')) return;
    }
    signal.throwIfAborted();
    throw new Error('PostgreSQL did not start: ' + diagnostics.join('\n'));
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

/** Compose owns the immutable project manifest. Only the provider can attach this directory. */
async function launchProof(proof: Proof, directory: string, label: string, user: string) {
  return (
    await docker(
      'compose',
      '--project-name',
      proof.project,
      '--file',
      proof.manifest,
      'run',
      '--no-deps',
      '--pull',
      'never',
      '-d',
      '--user',
      user,
      '--label',
      label,
      '--volume',
      directory + ':/var/run/postgresql',
      proof.service,
    )
  ).trim();
}
