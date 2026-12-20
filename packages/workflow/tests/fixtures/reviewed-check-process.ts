import childProcess, { type SpawnOptions } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import type { TestContext } from 'node:test';
import { confinedExitPolicy } from '../../../execution/src/check.js';

/**
 * Control only nested confinement launch while production check/result/journal code executes.
 * The declared command still runs as a real subprocess in the outer Testing sandbox.
 * This fixture establishes result-shape recovery, not native Bubblewrap confinement.
 */
export function controlledCheckLaunch(t: TestContext, diagnostic: () => string) {
  const spawn = childProcess.spawn;
  const mocked = t.mock.method(
    childProcess,
    'spawn',
    (command: string, args: string[], options: SpawnOptions) => {
      if (command !== '/usr/bin/bwrap') return spawn(command, args, options);
      const separator = args.indexOf('--');
      if (separator < 0) throw new Error('Expected a declared confined check command');
      const invocation = args.slice(separator + 1);
      const statusPipe = args.indexOf(confinedExitPolicy);
      if (statusPipe < 0) return spawn(invocation[0]!, invocation.slice(1), options);
      if (args[statusPipe + 1] !== '3') throw new Error('Expected the dedicated status pipe');
      return spawn(
        '/usr/bin/sh',
        ['-c', observedCheck, 'fixture-check', ...invocation, '', diagnostic()],
        options,
      );
    },
  );
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
}

const observedCheck = `printf '{"child-pid": %s}\\n' "$$" >&3
"$@"
status=$?
printf '{"exit-code": %s}\\n' "$status" >&3
exit "$status"`;
