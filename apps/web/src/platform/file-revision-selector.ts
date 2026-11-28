import { createElement as h } from 'react';
import { SelectField } from '../../../../packages/ui/src/index.js';
import { capturedVersion, historicalRevisions } from './file-revisions.js';
import { useFileScope } from './file-scope.js';
import { recordedTime } from './recorded-time.js';

/** Pick a file version with the same heading control as the Plan run selector. */
export function FileRevisionSelector() {
  const file = useFileScope();
  if (!file.project) return null;
  return h(SelectField<string>, {
    label: 'File revision',
    value: file.version,
    options: revisionOptions(file),
    onChange: file.select,
    hideLabel: true,
  });
}

function revisionOptions({ project, pinned, revisions }: ReturnType<typeof useFileScope>) {
  const latest = revisions.latest.value?.revisions ?? [];
  const captured = revisions.captured.value?.revisions ?? [];
  const latestCommit = latest[0]?.revision ?? project?.revision;
  const pinnedCommit = captured[0]?.revision ?? pinned;
  const options = historicalRevisions(latest, captured)
    .filter(({ revision }) => revision !== latestCommit && revision !== pinnedCommit)
    .map(({ revision, updated }) => ({
      value: revision,
      label: recordedTime(updated),
    }));
  if (revisions.historical) {
    const label = captured[0] ? recordedTime(captured[0].updated) : 'Captured revision';
    options.unshift({ value: capturedVersion, label });
  }
  if (!revisions.latest.error) options.unshift({ value: '', label: 'Latest revision' });
  return distinguishDates(options);
}

function distinguishDates(options: { value: string; label: string }[]) {
  const occurrences = new Map<string, number>();
  for (const { label } of options) occurrences.set(label, (occurrences.get(label) ?? 0) + 1);
  return options.map((option, index) =>
    occurrences.get(option.label) === 1
      ? option
      : { ...option, label: option.label + ' · Revision ' + (options.length - index) },
  );
}
