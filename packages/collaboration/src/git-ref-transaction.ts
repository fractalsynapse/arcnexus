import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { openRepositoryGit } from './git-process.js';

/** Read direct ref kinds after Git acquires both locks and before asking it to commit. */
export async function guardedRefTransaction(
  repository: string,
  updates: string[],
  direct: () => boolean,
  signal: AbortSignal,
) {
  const process = openRepositoryGit(['update-ref', '--stdin'], repository, signal);
  const output = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
  const closed = once(process, 'close');
  void closed.catch(() => {});
  process.stdin.on('error', () => {});
  let stderr = '';
  process.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  try {
    process.stdin.write(['start', ...updates, 'prepare', ''].join('\n'));
    await acknowledge(output, 'start');
    await acknowledge(output, 'prepare');
    signal.throwIfAborted();
    const action = direct() ? 'commit' : 'abort';
    process.stdin.end(action + '\n');
    await acknowledge(output, action);
    const [status] = await closed;
    if (status !== 0) throw new Error('Git ref transaction exited without confirming');
    return action === 'commit';
  } catch (cause) {
    process.stdin.end();
    await closed.catch(() => {});
    throw Object.assign(new Error('Git ref transaction did not complete', { cause }), { stderr });
  }
}

async function acknowledge(output: AsyncIterator<string>, action: string) {
  const { value } = await output.next();
  if (value !== action + ': ok')
    throw new Error('Git ref transaction did not acknowledge ' + action);
}
