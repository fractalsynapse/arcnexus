import { spawn } from 'node:child_process';
import { once } from 'node:events';

/** Prevent overlapping connections on this launcher from racing admission at the Docker boundary. */
export function providerDispatch(lock: string) {
  return async <T>(effect: () => Promise<T>) => {
    const child = spawn('/usr/bin/flock', [lock, '/usr/bin/cat']);
    const closed = once(child, 'close');
    child.stdin.on('error', () => {});
    const ready = once(child.stdout, 'data').then(() => true);
    child.stdin.write('dispatch\n');
    try {
      if (!(await Promise.race([ready, closed.then(() => false)])))
        throw new Error('The launcher could not lock provider dispatch');
      return await effect();
    } finally {
      child.stdin.end();
      await closed;
    }
  };
}
