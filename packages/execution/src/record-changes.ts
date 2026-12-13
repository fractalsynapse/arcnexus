import {
  collaborationCommit,
  collaborationSubject,
  commitWording,
} from '../../collaboration/src/index.js';
import { team } from '../../team/src/index.js';
import type { ActivityCheckpoint } from '../../workflow/src/index.js';
import { git, gitSource } from './git.js';
import type { HostTask } from './index.js';
import { list, publicEvidence, recordTitle, taskPlan, taskRecords } from './task-records.js';

const actions = { A: 'Add', D: 'Remove', M: 'Update' } as const;
type Action = keyof typeof actions;
type FileChange = { path: string; description: string };
type ChangeType = 'chore' | 'docs' | 'fix' | 'test';

/** Describe the effect observable in the Git tree or an admitted guide draft. */
export function fileChange(path: string, action: Action, content?: string, knowledgeRoot?: string) {
  const guide = guideKind(path, knowledgeRoot);
  const title = guide && content?.match(/^# (\S.*)$/m)?.[1]?.trim();
  const target = title ? `${guide} “${title}”` : path;
  return { path, description: `${actions[action]} ${target}` } satisfies FileChange;
}

export function guideKind(path: string, root = '.arc') {
  if (!path.endsWith('.md')) return;
  if (path.startsWith(root + '/objectives/')) return 'objective';
  if (path.startsWith(root + '/goals/')) return 'standing goal';
}

/** Read contributions from the same exact Git objects used by verification. */
export function documentedChanges(task: HostTask, base: string, head: string) {
  const root = task.worktree ?? task.capture.source.root;
  const { knowledgeRoot } = task.capture.project;
  const entries = git(root, 'diff', base, head, '--name-status', '--no-renames', '-z', '--').split(
    '\0',
  );
  const changes: FileChange[] = [];
  for (let index = 0; index + 1 < entries.length; index += 2) {
    const [kind, path] = [entries[index]!, entries[index + 1]!];
    const action = kind === 'A' || kind === 'D' ? kind : 'M';
    const content = guideKind(path, knowledgeRoot)
      ? gitSource(root, action === 'D' ? base : head, path)
      : undefined;
    changes.push(fileChange(path, action, content, knowledgeRoot));
  }
  return changes;
}

/** Record a distinguishable message and confirmed change for each exact checkpoint. */
export function checkpointRecord(
  task: HostTask,
  parent: string,
  tree: string,
  activity?: ActivityCheckpoint,
  sync?: string,
) {
  const changes = documentedChanges(task, parent, tree);
  const owner = activity?.owner ?? changeOwner(task, changes);
  const authored = activity?.outcome.kind === 'completed' ? activity.outcome : undefined;
  const proposed = messageSubject(
    authored?.commitMessage,
    changes.map(({ path }) => path),
  );
  const records = taskRecords(task);
  const description = proposed ?? changeSubject(changes, sync);
  const scope = checkpointScope(activity, sync);
  const type = sync ? 'chore' : changeCommitType(changes, activity?.step);
  const why = proposed ? authored?.commitMessage?.body : authored?.summary;
  return records.render('commit', [parent, tree, sync, scope].join(':'), {
    subject: checkpointSubject(records, { type, owner, description, issue: task.issue! }),
    summary: (why && publicEvidence(task, why)) || checkpointIntent(task, changes, activity),
    changes: changeList(changes),
    scope: scope === 'Checked work' ? (owner ?? scope) : scope,
    work: 'Part of #' + task.issue,
  });
}

function changeSubject(changes: readonly FileChange[], sync?: string) {
  return sync
    ? 'Sync the reviewed staging changes'
    : (changes[0]?.description ?? 'Record the checked tree');
}

function checkpointScope(activity?: ActivityCheckpoint, sync?: string) {
  if (activity) return `${activity.owner}/${activity.step} · ${activity.milestone}`;
  return sync ? 'Staging sync' : 'Checked work';
}

type Subject = { type: ChangeType; owner?: string; description: string; issue: string };

/** Keep the conventional issue-linked format shared by checkpoints and assembled delivery. */
export function commitSubject({ type, owner, description, issue }: Subject) {
  return type + (owner ? '(' + owner + ')' : '') + ': ' + description + ' (#' + issue + ')';
}

function checkpointSubject(records: ReturnType<typeof taskRecords>, input: Subject) {
  const subject = commitSubject(input);
  const preceding = records.retained('commit');
  if (!preceding.some(({ fields }) => fields.subject === subject)) return subject;
  return commitSubject({
    ...input,
    description: input.description + ` (checkpoint ${preceding.length + 1})`,
  });
}

/** Attribute deterministic checkpoints only when every changed path resolves to one owner. */
export function changeOwner(task: HostTask, changes: readonly FileChange[]) {
  const components = Object.values(task.capture.components);
  const owners = new Set(
    changes.map(({ path }) => {
      const found = team.ownerFor(components, path);
      return found.kind === 'owned' ? found.owner.id : undefined;
    }),
  );
  return owners.size === 1 ? owners.values().next().value : undefined;
}

/** Describe each exact file once, keeping its path when the title uses guide language. */
export function changeList(changes: readonly FileChange[]) {
  return list(
    changes.map(({ path, description }) =>
      description.endsWith(' ' + path) ? description : `${description} · ${path}`,
    ),
  );
}

function checkpointIntent(
  task: HostTask,
  changes: readonly FileChange[],
  activity?: ActivityCheckpoint,
) {
  const milestone = taskPlan(task)?.milestones.find(({ id }) => id === activity?.milestone);
  const guide =
    changes.length === 1 && guideKind(changes[0]!.path, task.capture.project.knowledgeRoot);
  if (guide === 'objective') return 'Record human-approved direction for independent review.';
  if (guide === 'standing goal') return 'Align the standing goal with the accepted direction.';
  return publicEvidence(task, milestone?.intent ?? recordTitle(task));
}

export function changeCommitType(
  changes: readonly FileChange[],
  step?: ActivityCheckpoint['step'],
): ChangeType {
  if (step === 'testing') return 'test';
  if (
    step === 'documentation' ||
    (changes.length && changes.every(({ path }) => /\.mdx?$/.test(path)))
  )
    return 'docs';
  return 'fix';
}

/** Treat wording as descriptive and require any claimed project files to be in the change. */
export function messageSubject(value: unknown, paths: readonly string[]) {
  const wording = commitWording.safeParse(value);
  if (!wording.success || !paths.length) return;
  const subject = collaborationSubject(wording.data.subject);
  return subject && describedFilesMatch(subject + '\n' + wording.data.body, paths)
    ? subject.replace(/^\w+(?:\([\w-]+\))?:\s*/, '')
    : undefined;
}

/** Describe a confirmed checkpoint in the past tense when its verb is known. */
export function completedChange(subject: string) {
  const change = subject.replace(/^\w+(?:\([\w-]+\))?: /, '').replace(/ \(#\d+\)$/, '');
  const verbs: Record<string, string> = {
    Add: 'Added',
    Update: 'Updated',
    Remove: 'Removed',
    Fix: 'Fixed',
    Sync: 'Synced',
    Preserve: 'Preserved',
    Record: 'Recorded',
  };
  const result = change.replace(/^\w+/, (verb) => verbs[verb] ?? verb);
  return /[.!?]$/.test(result) ? result : result + '.';
}

function describedFilesMatch(text: string, paths: readonly string[]) {
  const named = [...text.matchAll(/(?:^|[\s`])((?:[\w.-]+\/)+[\w.-]+\.[\w]+)(?=[\s`.,)]|$)/g)];
  return named.every(([, path]) => paths.includes(path!));
}

/** Include links only to commits observed in the reviewed ancestry. */
export function documentedCommits(task: HostTask, base: string, head: string) {
  const root = task.worktree ?? task.capture.source.root;
  return git(root, 'log', '--reverse', '--format=%H', base + '..' + head, '--')
    .split('\n')
    .filter(Boolean)
    .map((commit) => collaborationCommit(task.capture.source.remote, commit));
}
