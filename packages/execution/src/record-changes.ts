import {
  collaborationCommit,
  collaborationText,
  commitWording,
} from '../../collaboration/src/index.js';
import type { ActivityCheckpoint } from '../../workflow/src/index.js';
import { git, gitSource } from './git.js';
import type { HostTask } from './index.js';
import { list, recordTitle, taskPlan, taskRecords } from './task-records.js';

const actions = { A: 'Add', D: 'Remove', M: 'Update' } as const;
type Action = keyof typeof actions;
type FileChange = { path: string; description: string };

/** Describe the effect observable in the Git tree or an admitted guide draft. */
export function fileChange(path: string, action: Action, content?: string, knowledgeRoot?: string) {
  const guide = guideKind(path, knowledgeRoot);
  const title = guide && content?.match(/^# (\S.*)$/m)?.[1]?.trim();
  const target = title ? `${guide} “${title}”` : path;
  return { path, description: `${actions[action]} ${target}` } satisfies FileChange;
}

function guideKind(path: string, root = '.arc') {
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
  const owner = activity?.owner;
  const authored = activity?.outcome.kind === 'completed' ? activity.outcome : undefined;
  const proposed = messageSubject(
    authored?.commitMessage,
    changes.map(({ path }) => path),
  );
  const records = taskRecords(task);
  const description = proposed ?? changeSubject(changes, sync);
  const scope = checkpointScope(activity, sync);
  return records.render('commit', [parent, tree, sync, scope].join(':'), {
    subject: checkpointSubject(
      records,
      commitType(activity, sync, owner),
      description,
      task.issue!,
    ),
    summary: checkpointIntent(task, activity),
    changes: changeBody(changes, proposed ? authored?.commitMessage?.body : authored?.summary),
    scope,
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

function checkpointSubject(
  records: ReturnType<typeof taskRecords>,
  prefix: string,
  description: string,
  issue: string,
) {
  const label = prefix + ': ' + collaborationText(description);
  const suffix = ' (#' + issue + ')';
  const preceding = records.retained('commit');
  const identical = preceding.some(({ fields }) => fields.subject === label + suffix);
  return label + (identical ? ` (checkpoint ${preceding.length + 1})` : '') + suffix;
}

function changeBody(changes: FileChange[], explanation?: string) {
  return [explanation && collaborationText(explanation), changeList(changes)]
    .filter(Boolean)
    .join('\n\n');
}

/** Describe each exact file once, keeping its path when the title uses guide language. */
export function changeList(changes: readonly FileChange[]) {
  return list(
    changes.map(({ path, description }) =>
      description.endsWith(' ' + path) ? description : `${description} · ${path}`,
    ),
  );
}

function checkpointIntent(task: HostTask, activity?: ActivityCheckpoint) {
  const milestone = taskPlan(task)?.milestones.find(({ id }) => id === activity?.milestone);
  return collaborationText(milestone?.intent ?? recordTitle(task));
}

function commitType(
  activity: ActivityCheckpoint | undefined,
  sync: string | undefined,
  owner?: string,
) {
  const step = activity?.step;
  const type =
    step === 'testing' ? 'test' : step === 'documentation' ? 'docs' : sync ? 'chore' : 'fix';
  return type + (owner ? '(' + owner + ')' : '');
}

/** Treat wording as descriptive and require any claimed project files to be in the change. */
export function messageSubject(value: unknown, paths: readonly string[]) {
  const wording = commitWording.safeParse(value);
  if (!wording.success || !paths.length) return;
  const subject = collaborationText(wording.data.subject).split('\n')[0]!.trim();
  return subject && describedFilesMatch(subject + '\n' + wording.data.body, paths)
    ? subject.replace(/^\w+(?:\([\w-]+\))?:\s*/, '')
    : undefined;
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
