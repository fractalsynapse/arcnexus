import { createElement as h, type ReactNode } from 'react';
import { Tabs } from '../controls/tabs.js';
import { GitReferenceText } from './git-reference-text.js';
import { JsonView } from './json-view.js';
import { MarkdownView } from './markdown-view.js';

/** Render the complete recorded response with readable fields and a structured fallback. */
export function ModelResponseView({ value, metadata }: { value: unknown; metadata?: ReactNode }) {
  const json = value !== null && typeof value === 'object';
  return h(
    'div',
    { className: 'arc-model-response' },
    metadata,
    json
      ? h(Tabs, {
          label: 'Response presentation',
          divided: true,
          sections: [
            { title: 'Response', content: h(ResponseFields, { value }) },
            { title: 'JSON', content: h(JsonView, { value, renderString: referenceText }) },
          ],
        })
      : responseValue(value),
  );
}

function ResponseFields({ value }: { value: object }) {
  if (Array.isArray(value)) return responseValue(value);
  const fields = Object.entries(value);
  const summary = fields.findIndex(([name]) => name === 'summary');
  if (summary > 0) fields.unshift(fields.splice(summary, 1)[0]!);
  return h(
    'dl',
    { className: 'arc-model-fields' },
    fields.map(([name, data]) =>
      h(
        'div',
        { key: name, className: 'arc-model-field' },
        h('dt', null, fieldLabel(name)),
        h('dd', null, responseValue(data)),
      ),
    ),
  );
}

function fieldLabel(name: string) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function responseValue(value: unknown): ReactNode {
  if (typeof value === 'string') return h(MarkdownView, { content: value, message: true });
  if (Array.isArray(value) && value.length && value.every((item) => typeof item === 'string'))
    return h(
      'ul',
      null,
      value.map((content, index) =>
        h('li', { key: index }, h(MarkdownView, { content, message: true })),
      ),
    );
  return h(JsonView, { value, renderString: referenceText });
}

function referenceText(text: string) {
  return h(GitReferenceText, { text });
}
