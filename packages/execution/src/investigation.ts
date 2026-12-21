import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.js';
import type { TaskContext } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';

type Identity = NonNullable<TaskContext['investigation']>;
type Admission = NonNullable<Identity['admissions']>[number];
type Investigation = Pick<Identity, 'workspaceRevision' | 'requestedPredecessor'> & {
  taskID: string;
};

/** Compare only complete, unanimous task admissions, never a checkout or a guide revision. */
export function investigationIdentity(
  query: Investigation,
  records: readonly Admission[],
): Identity {
  const admissions = records.filter((record) => record.taskID === query.taskID);
  const revision = admissions[0]?.revision;
  const recordedRevision =
    revision &&
    fullRevision(revision) &&
    query.taskID.trim() &&
    admissions.every((record) => record.revision === revision && record.reference.trim())
      ? revision
      : null;
  const requested = query.requestedPredecessor;
  const comparison =
    !recordedRevision || !requested || !fullRevision(requested)
      ? 'unknown'
      : recordedRevision === requested
        ? 'match'
        : 'mismatch';
  return { ...query, admissions, recordedRevision, comparison };
}

/** Require an actual Git object name, excluding the null object. */
function fullRevision(value: string) {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value) && !/^0+$/.test(value);
}

/** A recovered task keeps its first admission even when the working branch advances. */
export function taskIdentity(task: HostTask, root: string) {
  const { taskID } = task;
  const workspaceRevision = existsSync(join(root, '.git')) ? git(root, 'rev-parse', 'HEAD') : null;
  const events = task.observations<{ taskExecution?: { revision?: string } }>();
  const records = events.flatMap(({ taskExecution }) =>
    taskExecution
      ? [
          {
            taskID,
            revision: taskExecution.revision ?? '',
            reference: `journal:${taskID}`,
          },
        ]
      : [],
  );
  return investigationIdentity({ taskID, workspaceRevision }, records);
}
