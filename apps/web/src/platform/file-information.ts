import { createElement as h, type ReactNode } from 'react';
import { Readouts, TopicPicker } from '../../../../packages/ui/src/index.js';
import { GuideTopicChips } from './guide-topic-chips.js';
import { guideName, guideTopics, type Guide, type GuideCollection } from './guide.js';
import { useFileScope } from './file-scope.js';
import { useResource } from './resource.js';

/** Show one readout for every file and mount metadata inputs only when editing. */
export function FileInformation() {
  const file = useFileScope();
  const { detail, project, editing, collection, revision, route } = file;
  const metadata = route?.view.guideMetadata;
  const catalog = useResource<GuideCollection>(
    editing && metadata && collection
      ? collection + '?' + new URLSearchParams({ revision: revision ?? '' })
      : undefined,
  );
  if (!project) return h('p', null, 'Select a project to open this file.');
  if (detail.error) return h('p', { role: 'alert' }, detail.error);
  if (!detail.value) return h('p', { role: 'status' }, 'Loading file information…');
  const { entry } = detail.value;
  return editing && metadata
    ? h(MetadataInputs, { file, entry, topics: guideTopics(catalog.value?.entries) })
    : h(Readouts, { values: metadataValues(entry, metadata) });
}

function metadataValues(entry: Guide, metadata?: boolean) {
  const values: [string, ReactNode][] = [['Name', (metadata && entry.name) || guideName(entry)]];
  if (metadata && entry.priority !== undefined) values.push(['Priority', entry.priority]);
  if (metadata && entry.topics?.length)
    values.push(['Topics', h(GuideTopicChips, { topics: entry.topics })]);
  return values;
}

type FileState = ReturnType<typeof useFileScope>;

function MetadataInputs({
  entry,
  file,
  topics,
}: {
  entry: Guide;
  file: FileState;
  topics: string[];
}) {
  const { fields, setFields } = file;
  return h(
    'div',
    { className: 'arc-file-metadata' },
    h(NameInput, { entry, file }),
    h(PriorityInput, { entry, file }),
    h(
      'div',
      { className: 'arc-file-topics' },
      h(TopicPicker, {
        options: topics,
        selected: fields.topics ?? entry.topics ?? [],
        change: (topics) => setFields({ topics }),
        creatable: true,
      }),
    ),
  );
}

function NameInput({ entry, file }: { entry: Guide; file: FileState }) {
  return h(
    'label',
    null,
    'Name',
    h('input', {
      value: file.fields.name ?? entry.name ?? guideName(entry),
      onChange: (event) => file.setFields({ name: event.currentTarget.value }),
    }),
  );
}

function PriorityInput({ entry, file }: { entry: Guide; file: FileState }) {
  const { fields, setFields } = file;
  return h(
    'label',
    null,
    'Priority',
    h('input', {
      type: 'number',
      value: fields.priority ?? entry.priority ?? '',
      onChange: (event) => {
        const priority = event.currentTarget.valueAsNumber;
        if (Number.isSafeInteger(priority)) setFields({ priority });
      },
    }),
  );
}
