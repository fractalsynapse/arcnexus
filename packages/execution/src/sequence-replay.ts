import { unchanged } from './evidence-only.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AgentActivityHold } from '../../agent/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import { verifiedCheck, type CheckScope } from './check.js';
import { digest, editFingerprint } from './edits.js';
import { git, gitBlob, gitChangedPaths, replaceTreeFiles } from './git.js';
import type { HostTask } from './index.js';
import { candidateContext, runCheck } from './run-check.js';
import { predictionRoutes, testingFile } from './testing-red.js';

import { currentContribution } from './milestone-workspace.js';

interface Prediction {
  milestone: string;
  owner: string;
  base: string;
  command: string;
  regression: NonNullable<CheckScope['regression']>;
}

function recorded(task: HostTask, milestone: string, owner: string) {
  return task
    .observations<{ sequencePrediction?: Prediction }>()
    .flatMap(({ sequencePrediction: p }) =>
      p?.milestone === milestone && p.owner === owner ? [p] : [],
    );
}

/** Prevent an absent prediction from being mistaken for a successful historical replay. */
export function missingPrediction(task: HostTask, node: Milestone, activity: string) {
  const { id, owner, contribution } = node;
  const flow = task.capture.components[owner]?.activityFlow;
  const gate = flow?.verification;
  if (!gate || !['testing', 'implementation', gate.after].includes(activity)) return false;
  const policy = contribution ? flow.sequences?.[contribution] : gate;
  return (
    policy?.regression === 'required' && !recorded(task, id, owner).length && !unchanged(task, node)
  );
}

interface Started {
  component: string;
  milestone?: string;
  workspace?: string;
  orderedActivity?: boolean;
}

function originalCheckpoint(task: HostTask, milestone: string, owner: string) {
  const scoped = currentContribution(task)?.binding;
  if (scoped && scoped.id === milestone && scoped.owner === owner) return scoped.base;
  const start = task
    .observations<{ nativeStarted?: Started }>()
    .find(
      ({ nativeStarted: e }) =>
        e?.milestone === milestone && e.component === owner && e.orderedActivity,
    );
  if (!start) return git(task.worktree!, 'rev-parse', 'HEAD');
  if (!start.nativeStarted?.workspace)
    throw new AgentActivityHold('Original milestone checkpoint unavailable', task.evidence.slice());
  return start.nativeStarted.workspace;
}

/** Retain the original checkpoint across repeated declarations and worker changes. */
export function recordPrediction(
  task: HostTask,
  milestone: string,
  owner: string,
  command: string,
  regression: Prediction['regression'],
) {
  const prior = recorded(task, milestone, owner);
  const base = prior[0]?.base ?? originalCheckpoint(task, milestone, owner);
  if (!predictionRoutes(task.capture, owner).matches(command))
    throw Error('No final passing route for ' + command);
  const sequencePrediction = { milestone, owner, base, command, regression };
  if (!prior.some((p) => isDeepStrictEqual(p, sequencePrediction)))
    task.note({ sequencePrediction });
  return { deferred: true, base, command, regressionIntent: regression };
}

/** Project only the candidate's regular, uniquely owned test blobs onto the original tree. */
function testOverlay(task: HostTask, owner: string, base: string, head: string) {
  const root = task.worktree!;
  if (git(root, 'merge-base', base, head) !== base)
    throw Error('Regression checkpoint is outside the candidate history');
  const files = gitChangedPaths(root, base, head)
    .filter((path) => testingFile(task.capture, owner, path))
    .flatMap((path) => {
      const line = git(root, '--literal-pathspecs', 'ls-tree', head, '--', path);
      if (!line) return [];
      const [mode, type, blob] = line.split(/\s+/);
      if (
        !mode ||
        !['100644', '100755'].includes(mode) ||
        type !== 'blob' ||
        !blob ||
        editFingerprint(root, task.capture, owner, path) !== digest(gitBlob(root, blob))
      )
        throw Error('Unsafe or changed regression input: ' + path);
      return [{ path, entry: { mode, blob } }];
    });
  if (!files.length)
    throw new AgentActivityHold(
      'Missing owner test changes for regression replay',
      task.evidence.slice(),
    );
  return { tree: replaceTreeFiles(root, base, files), files };
}

/** Evaluate each command once and require its complete set of distinct assertions. */
function grouped(declarations: Prediction[]) {
  const routes = new Map<string, Prediction>();
  for (const entry of declarations) {
    const prior = routes.get(entry.command);
    if (!prior) routes.set(entry.command, structuredClone(entry));
    else (prior.regression.additional ??= []).push(entry.regression);
  }
  return [...routes.values()];
}

/** Show exactly the same grouped obligations that will run on the original checkpoint. */
export function replayGroups(task: HostTask, milestone: string, owner: string) {
  return grouped(recorded(task, milestone, owner));
}

/** A detached disposable checkout cannot adopt the candidate implementation or update a live ref. */
export async function replayPredictions(
  task: HostTask,
  milestone: Milestone,
  activity: string,
  signal: AbortSignal,
) {
  const { owner, id } = milestone;
  if (task.capture.components[owner]?.activityFlow?.verification?.after !== activity) return;
  const declarations = replayGroups(task, id, owner);
  const base = declarations[0]?.base;
  if (!base) return;
  const head = git(task.worktree!, 'rev-parse', 'HEAD');
  const overlay = testOverlay(task, owner, base, head);
  task.note({ regressionBaseline: { owner, milestone: id, head, base, ...overlay } });
  return withOverlay(task, base, overlay.tree, async (context) => {
    for (const p of declarations) {
      signal.throwIfAborted();
      const check = await replay(task, context, milestone, p, signal);
      const matched = verifiedCheck(check, 'fail');
      task.note({ regressionReplay: { ...p, tree: overlay.tree, head, log: check.log, matched } });
      if (!matched) return check;
    }
  });
}

export async function withOverlay<T>(
  task: HostTask,
  base: string,
  tree: string,
  work: (context: ReturnType<typeof candidateContext>) => Promise<T>,
) {
  const copy = mkdtempSync(join(task.config.storage, 'regression-'));
  let attached = false;
  try {
    git(task.worktree!, 'worktree', 'add', '--no-checkout', '--detach', copy, base);
    attached = true;
    git(copy, 'read-tree', '--reset', '-u', tree);
    if (git(copy, 'write-tree') !== tree) throw Error('Regression tree mismatch');
    return await work(candidateContext(task, task.capture, copy));
  } finally {
    if (attached) git(task.worktree!, 'worktree', 'remove', '--force', copy);
    else rmSync(copy, { recursive: true, force: true });
  }
}

function replay(
  task: HostTask,
  context: ReturnType<typeof candidateContext>,
  milestone: Milestone,
  p: Prediction,
  signal: AbortSignal,
) {
  const { command, owner, regression } = p;
  if (
    [regression, ...(regression.additional ?? [])].some(
      (r) => !milestone.criteria.some((c) => c.id === r.intent),
    ) ||
    !predictionRoutes(task.capture, owner).matches(command)
  )
    throw new AgentActivityHold(
      'Regression no longer matches the accepted criterion or route',
      task.evidence.slice(),
    );
  const scope = { owner, activity: 'testing', expected: 'fail', regression } as const;
  return task.measure('verification', () => runCheck(task, command, signal, scope, context));
}
