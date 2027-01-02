import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { HostTask } from './index.js';
import type { CommandObservation } from './command-checks.js';

interface Attempt {
  id: string;
  execution: string;
  run: number;
  binding: unknown;
  log: string;
}
interface History {
  verificationAttempt?: Attempt;
  command?: CommandObservation;
  baselineCommand?: CommandObservation;
}

/** Only an unfinished attempt from a retained run may recover its own supervised guest. */
export function verificationAttempt(task: HostTask, binding: unknown, log: string) {
  task.journal.assertWriter();
  const history = task.observations<History>();
  const prior = history.findLast(
    (e) =>
      e.verificationAttempt?.execution === task.taskID &&
      isDeepStrictEqual(e.verificationAttempt.binding, binding),
  )?.verificationAttempt;
  const id =
    prior &&
    task.journal.retained &&
    prior.run !== task.journal.run &&
    task.journal.retainsRun(prior.run) &&
    !history.some((e) => settled(e.command, prior) || settled(e.baselineCommand, prior))
      ? prior.id
      : randomUUID();
  task.note({
    verificationAttempt: { id, execution: task.taskID, run: task.journal.run, binding, log },
  });
  return id;
}

function settled(event: CommandObservation | undefined, prior: Attempt) {
  return event?.log === prior.log && event.status !== null;
}
