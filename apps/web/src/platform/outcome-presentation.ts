import { createElement as h, Fragment, type ReactNode } from 'react';
import { MarkdownView, OutcomeCard } from '../../../../packages/ui/src/index.js';
import type { OutcomeResult } from '../../../../packages/coordination/src/outcome-schema.js';
import { displayName } from './display-name.js';
import { OutcomeFileExplorer, type OutcomeFileScope } from './outcome-file-explorer.js';

/** Map each known Zod field to its own presentation while sharing card and file controls. */
export function outcomePresentation(result: OutcomeResult, scope: OutcomeFileScope) {
  const files = (items: Parameters<typeof OutcomeFileExplorer>[0]['files'], label: string) =>
    items.length ? h(OutcomeFileExplorer, { files: items, scope, label }) : null;
  return {
    proposedFiles: () => files(result.proposedFiles ?? [], 'Proposed files'),
    filesChanged: () => files(result.filesChanged ?? [], 'Files changed'),
    evidence: () => files(result.evidence ?? [], 'Review evidence'),
    ...workflowCards(result, files),
    ...planningCards(result, files),
  };
}

type FileList = (
  items: Parameters<typeof OutcomeFileExplorer>[0]['files'],
  label: string,
) => ReactNode;

function workflowCards(result: OutcomeResult, files: FileList) {
  return {
    milestones: () =>
      cards(result.milestones, ({ title, steward, criteria, activities }) =>
        card(displayName(title), displayName(steward), prose(criteria), activityList(activities)),
      ),
    criteria: () =>
      cards(result.criteria, ({ criterion, steward }) =>
        card(steward ? displayName(steward) : 'Criterion', 'Accepted', markdown(criterion)),
      ),
    findings: () => findings(result, files),
    checks: () =>
      cards(result.checks, ({ check, result, detail }) =>
        card(check, result, detail && markdown(detail)),
      ),
    assignments: () =>
      cards(result.assignments, ({ steward, purpose, files: paths }) =>
        card(displayName(steward), 'Assigned', markdown(purpose), files(paths, 'Assigned files')),
      ),
  };
}

function findings(result: OutcomeResult, files: FileList) {
  return cards(
    Array.isArray(result.findings) ? result.findings : undefined,
    ({ criterion, steward, reason, evidence }) =>
      card(
        steward ? displayName(steward) : 'Finding',
        'Returned',
        markdown(criterion),
        markdown(reason),
        files(evidence, 'Finding evidence'),
      ),
  );
}

function planningCards(result: OutcomeResult, files: FileList) {
  const sources = (items: NonNullable<OutcomeResult['sources']>) => citationCards(items, files);
  return {
    drafts: () =>
      cards(result.drafts, ({ title, path, gap, sources: citations }) =>
        card(title, 'Draft', markdown(gap), files([path], 'Draft file'), sources(citations)),
      ),
    ratings: () => ratingCards(result, sources),
    changes: () =>
      cards(result.changes, ({ id, category, content }) =>
        card(
          displayName(id),
          content === null ? 'Proposed removal' : 'Proposed change',
          category && h('small', null, displayName(category)),
        ),
      ),
    sources: () => sources(result.sources ?? []),
    sourceChanges: () => sources(result.sourceChanges ?? []),
  };
}

function ratingCards(
  result: OutcomeResult,
  sources: (items: NonNullable<OutcomeResult['sources']>) => ReactNode,
) {
  return cards(
    result.ratings,
    ({ id, alignment, evidence, reason, sources: citations, observations }) =>
      card(
        displayName(id),
        displayName(alignment),
        markdown(reason),
        h('small', null, 'Evidence: ' + evidence),
        sources([...citations, ...observations]),
      ),
  );
}

function citationCards(
  items: NonNullable<OutcomeResult['sources']>,
  files: (items: readonly string[], label: string) => ReactNode,
) {
  return h(
    Fragment,
    null,
    files(
      items.flatMap((item) => ('path' in item ? [item.path] : [])),
      'Source files',
    ),
    cards(items, (item) =>
      'path' in item
        ? card(item.path, 'Source excerpt', h('blockquote', null, item.quote))
        : card(item.url, 'Source', markdown(item.note)),
    ),
  );
}

function cards<T>(items: readonly T[] | undefined, render: (item: T) => ReactNode) {
  return items?.length
    ? h(
        'ol',
        { className: 'arc-outcome-cards' },
        items.map((item, index) => h('li', { key: index }, render(item))),
      )
    : undefined;
}

function card(title: string, state?: string, ...children: ReactNode[]) {
  return h(OutcomeCard, { title, state }, ...children);
}

function markdown(content: string) {
  return h(MarkdownView, { content, message: true });
}

function prose(items: readonly string[]) {
  return h(
    'ul',
    null,
    items.map((item, index) => h('li', { key: index }, markdown(item))),
  );
}

function activityList(activities: readonly string[]) {
  return h(
    'ol',
    { className: 'arc-outcome-activities' },
    activities.map((activity, index) => h('li', { key: index }, displayName(activity))),
  );
}
