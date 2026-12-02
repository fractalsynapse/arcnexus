import { splitMarkdown } from '../../foundation/src/markdown-document.js';
import type { WorkBrief } from '../../execution/src/index.js';
import type { GuideDraft } from './guide-draft.js';

/** Explain the baseline and operator action behind an exact file save. */
export function guideDraftBrief(
  kind: NonNullable<GuideDraft['kind']>,
  path: string,
  before: string,
): WorkBrief {
  const { body } = splitMarkdown(before);
  const opening = body
    .trim()
    .replace(/^#\s+[^\n]*\n/, '')
    .trim()
    .split(/\n\s*\n/)[0];
  return {
    rationale:
      opening && !opening.startsWith('#') ? ['**Captured guide intent**\n\n' + opening] : [],
    decisions: [
      kind === 'goals'
        ? 'The operator submitted this exact goal draft for independent review.'
        : 'The operator authorized this exact objective draft at the captured revision.',
    ],
    sources: [path],
  };
}

/** Describe the review purpose and cite new substantive text from the exact saved draft. */
export function guideDraftOutcome(
  kind: NonNullable<GuideDraft['kind']>,
  content: string,
  patch: string,
) {
  const changed = editedText(content, addedLines(patch));
  const measures = changed.filter(({ section }) =>
    /^(?:success measures|observable success)$/i.test(section),
  );
  const purpose = measures.length
    ? 'Make the intended outcome verifiable by spelling out what reviewers can observe.'
    : kind === 'objectives'
      ? 'Give Planner the revised human direction to use when aligning standing goals.'
      : 'Give stewards and reviewers a shared description of the outcome they should work toward.';
  const details = measures.length ? measures : changed;
  if (!details.length) return purpose + ' The recorded diff shows the removed or revised material.';
  const quote = details.map(({ text }) => '> ' + text).join('\n');
  return [purpose, 'The draft adds or revises this guidance.', quote].join('\n\n');
}

/** Map added patch lines to their positions in the proposed document. */
function addedLines(patch: string) {
  const added = new Set<number>();
  let line: number | undefined;
  for (const row of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) line = Number(hunk[1]);
    else if (line !== undefined && (row.startsWith('+') || row.startsWith(' '))) {
      if (row.startsWith('+')) added.add(line);
      line++;
    }
  }
  return added;
}

/** Skip frontmatter and label changed prose by its actual Markdown section. */
function editedText(content: string, added: ReadonlySet<number>) {
  const { frontmatter, body } = splitMarkdown(content);
  const first = frontmatter.split('\n').length;
  let section = '';
  return body.split(/\r?\n/).flatMap((line, index) => {
    const text = line.trim();
    const heading = /^#+\s+(.+)$/.exec(text);
    if (heading) {
      section = heading[1]!;
      return [];
    }
    return text && added.has(first + index) ? [{ section, text }] : [];
  });
}
