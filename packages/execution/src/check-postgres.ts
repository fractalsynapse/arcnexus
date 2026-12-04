import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = '/usr/lib/postgresql/18/bin';

/** Provision only inside the same networkless, disposable sandbox as the check. */
function run(command: string, args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-pg-'));
  const data = join(directory, 'data');
  const serverLog = join(directory, 'postgres.log');
  try {
    postgres('initdb', [
      '-D',
      data,
      '--username=postgres',
      '--auth=trust',
      '--locale=C',
      '--encoding=UTF8',
      '--no-sync',
    ]);
    postgres('pg_ctl', ['start', '-w', '-D', data, '-l', serverLog, '-o', `-h '' -k ${directory}`]);
    return checkUsingSocket(command, args, directory);
  } catch (error) {
    if (existsSync(serverLog)) process.stderr.write(readFileSync(serverLog));
    throw error;
  } finally {
    stopPostgres(data, directory);
  }
}

/** Pass the socket endpoint only to the declared check process. */
function checkUsingSocket(command: string, args: string[], directory: string) {
  const url = 'postgresql://postgres@localhost/postgres?host=' + encodeURIComponent(directory);
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ARC_TEST_DATABASE_URL: url },
  });
  if (result.error) throw result.error;
  if (result.status === null) throw new Error('The PostgreSQL check process did not exit normally');
  return result.status;
}

/** Invoke only packaged fixture executables with their matching client library. */
function postgres(command: 'initdb' | 'pg_ctl', args: string[]) {
  return execFileSync(join(bin, command), args, {
    stdio: 'inherit',
    env: { ...process.env, LD_LIBRARY_PATH: '/usr/lib/postgresql/18/lib' },
  });
}

/** Dispose this database even when the candidate check or the normal shutdown fails. */
function stopPostgres(data: string, directory: string) {
  try {
    if (existsSync(join(data, 'postmaster.pid')))
      postgres('pg_ctl', ['stop', '-w', '-m', 'immediate', '-D', data]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const [mark, command, ...args] = process.argv.slice(2);
if (!mark || !command)
  throw new Error('Expected the captured check and fixture observation marker');
const status = run(command, args);
console.log(mark + ' ' + status);
process.exitCode = status;
