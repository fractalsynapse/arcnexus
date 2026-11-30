import { createElement as h, type ReactElement, type ReactNode } from 'react';
import { Tabs, type TabSection } from '../controls/tabs.js';
import { GitReferenceText } from './git-reference-text.js';
import { JsonView } from './json-view.js';
import { MarkdownView } from './markdown-view.js';
import { OutcomeCard } from './outcome-card.js';
import { OutcomeList } from './outcome-list.js';

/** Give each recorded field a readable view and retain the complete JSON separately. */
export function ModelResponseView({
  value,
  result,
  metadata,
  renderField,
}: {
  value: unknown;
  result?: Record<string, unknown>;
  metadata?: ReactNode;
  renderField?: (key: string) => ReactNode | undefined;
}) {
  return h(
    'div',
    { className: 'arc-model-response' },
    metadata,
    result || (value !== null && typeof value === 'object')
      ? h(Tabs, {
          label: 'Response presentation',
          divided: true,
          sections: responseSections(result ?? (value as object), value, renderField),
        })
      : h(ResponseValue, { value }),
  );
}

function responseSections(
  value: object,
  raw: unknown,
  renderField?: (key: string) => ReactNode | undefined,
): TabSection[] {
  const fields: [string, unknown][] = Array.isArray(value)
    ? [['response', value]]
    : Object.entries(value);
  const summary = fields.findIndex(([name]) => name === 'summary');
  if (summary > 0) fields.unshift(fields.splice(summary, 1)[0]!);
  const titles = new Set(['JSON']);
  const sections = fields.map(([name, field]) => ({
    id: 'field:' + name,
    title: fieldTabTitle(name, titles),
    content: renderField?.(name) ?? h(ResponseValue, { value: field }),
  }));
  if (!sections.length)
    sections.push({ id: 'empty', title: 'Response', content: h(ResponseValue, { value }) });
  return [
    ...sections,
    {
      id: 'json',
      title: 'JSON',
      content: h(JsonView, { value: raw, renderString: referenceText }),
    },
  ];
}

function fieldTabTitle(name: string, titles: Set<string>) {
  const label = fieldLabel(name);
  let title = label;
  for (let index = 1; titles.has(title); index += 1) {
    title = `${label} (field${index === 1 ? '' : ` ${index}`})`;
  }
  titles.add(title);
  return title;
}

function fieldLabel(name: string) {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_\s]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1) || 'Unnamed field';
}

function ResponseValue({ value }: { value: unknown }): ReactElement {
  if (typeof value === 'string')
    return value ? h(MarkdownView, { content: value, message: true }) : h('p', null, 'Empty text');
  if (Array.isArray(value))
    return h(OutcomeList<unknown>, {
      items: value,
      render: (item) => h(OutcomeCard, null, h(ResponseValue, { value: item })),
    });
  if (value !== null && typeof value === 'object') return h(ResponseFields, { value });
  if (typeof value === 'boolean') return h('p', null, value ? 'Yes' : 'No');
  return h('p', null, value == null ? 'No value' : String(value));
}

function ResponseFields({ value }: { value: object }): ReactElement {
  const fields = Object.entries(value);
  if (!fields.length) return h('p', null, 'No fields');
  return h(
    'dl',
    { className: 'arc-model-fields' },
    fields.map(([name, field]) =>
      h(
        'div',
        { key: name },
        h('dt', null, fieldLabel(name)),
        h('dd', null, h(ResponseValue, { value: field })),
      ),
    ),
  );
}

function referenceText(text: string) {
  return h(GitReferenceText, { text });
}
