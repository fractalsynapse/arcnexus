import { readGit, textDigest } from '../../foundation/src/index.js';
import { requiresArchitectureApproval } from '../../architecture/src/index.js';
import { verifyIsolation, type HostTask } from '../../execution/src/index.js';
import type { Publication } from './publication.js';
import { PublicationHold } from './staging-integration.js';

/** Bind personal review to the actual PR changes independently of retries and commit metadata. */
export async function reviewStaging(
  task: HostTask,
  { target, parent, head }: Pick<Publication, 'target' | 'parent' | 'head'>,
  pr: string,
  signal: AbortSignal,
) {
  if (task.config.localExploration) {
    verifyIsolation(task);
    return;
  }
  const { identity, prompt } = reviewDetails(task, { target, parent, head }, pr);
  const decide = personalDecision(task, signal, identity, prompt);
  const choice = await decide(
    'choice',
    'Review ' + pr + ' before integration into ' + target + '? Reply review or skip.',
    ['review', 'skip'],
  );
  if (
    choice === 'review' &&
    (await decide('review', 'Accept the reviewed changes in ' + pr + '? Reply accept or reject.', [
      'accept',
      'reject',
    ])) === 'reject'
  )
    throw new PublicationHold('Personal review rejected the staging candidate: ' + pr);
}

/** Include exact before and after object IDs, file modes and paths in the comparison. */
function reviewDetails(
  task: HostTask,
  { target, parent, head }: Pick<Publication, 'target' | 'parent' | 'head'>,
  pr: string,
) {
  const { source } = task.config.capture;
  const root = task.worktree ?? source.root;
  const options = ['--no-ext-diff', '--no-textconv', '--no-renames'];
  const diff = (...args: string[]) =>
    readGit(root, 'diff', ...options, ...args, parent, head, '--');
  const identity = textDigest(
    JSON.stringify([source.remote, pr, target, diff('--raw', '--no-abbrev', '-z')]),
  );
  const protectedPaths = diff('--name-only', '-z')
    .split('\0')
    .filter((path) => path && requiresArchitectureApproval(task.capture, path));
  const prompt = [
    pr + ' → ' + target,
    'Required candidate checks and independent review verified.',
    'Protected paths: ' + (protectedPaths.join(', ') || 'none'),
    diff('--binary', '--full-index'),
  ].join('\n');
  return { identity, prompt };
}
/** Keep the two distinct questions durable under their own exact scopes. */
function personalDecision(task: HostTask, signal: AbortSignal, identity: string, prompt: string) {
  const { project } = task.config.capture;
  return async (stage: string, question: string, answers: string[]) => {
    const result = await task.requestDecision(
      project.director,
      'Staging ' + stage + ' ' + identity,
      question,
      signal,
      {
        prompt: question + '\n' + prompt,
        accepts: (answer) => answers.includes(answer.trim().toLowerCase()),
      },
    );
    const answer = result.answer.trim().toLowerCase();
    if (!answers.includes(answer)) throw new PublicationHold('Unrecognized staging review choice');
    return answer;
  };
}
