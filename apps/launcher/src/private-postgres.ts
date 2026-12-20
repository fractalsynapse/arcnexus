import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline';
import { textDigest } from '../../../packages/foundation/src/index.js';
import type { RequiredCheckAssignment } from '../../../packages/coordination/src/index.js';
import { docker } from './docker-host-image.js';

/** Provider-owned storage and an admitted image ID are never taken from the check command. */
export class PrivatePostgres {
  readonly provider: string;

  /** Pin the trusted image and canonical storage root. */
  constructor(
    private storage: string,
    private image: string,
  ) {
    if (!/^sha256:[0-9a-f]{64}$/.test(image) || realpathSync(storage) !== storage)
      throw new Error('Private PostgreSQL requires admitted storage and an immutable image');
    this.provider = 'linux/postgresql/' + image;
  }

  /** Derive the reconciliation label without an external path. */
  private identity(input: RequiredCheckAssignment) {
    if (input.provider !== this.provider) throw new Error('Foreign PostgreSQL provider');
    const key = textDigest(
      JSON.stringify([input.receipt, input.execution, input.id, input.fixture, input.attempt]),
    );
    const root = join(this.storage, key);
    return { root, directory: join(root, 'pg'), label: 'arcnexus.fixture=' + key };
  }

  /** An isolated server has no host network, engine socket, project files or managed credentials. */
  async prepare(input: RequiredCheckAssignment, signal: AbortSignal) {
    signal.throwIfAborted();
    const { root, directory, label } = this.identity(input);
    const { uid, gid } = userInfo();
    if (!uid) throw new Error('Private PostgreSQL requires an unprivileged provider');
    mkdirSync(root, { mode: 0o700 });
    mkdirSync(directory, { mode: 0o700 });
    const id = await this.create(directory, label, uid, gid);
    signal.throwIfAborted();
    await docker('start', id);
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
        '--mount',
        'type=bind,src=' + directory + ',dst=/var/run/postgresql',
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
    if (ids) await docker('rm', '--force', '--volumes', ...ids.split('\n'));
    if (existsSync(root)) rmSync(root, { recursive: true });
  }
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
