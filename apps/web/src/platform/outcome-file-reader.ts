import { createElement as h } from 'react';
import { CodeView, MarkdownView, YamlView } from '../../../../packages/ui/src/index.js';
import { outcomeFile } from '../../../../packages/coordination/src/outcome-schema.js';
import { useResource } from './resource.js';

/** Read the selected file lazily in the same read-only component on either surface. */
export function OutcomeFileReader({ address }: { address: string }) {
  const read = useResource<unknown>(address);
  if (read.error)
    return h('p', { role: 'alert' }, 'File content is unavailable for this recorded result.');
  if (!read.value) return h('p', { role: 'status' }, 'Loading file…');
  const parsed = outcomeFile.safeParse(read.value);
  if (!parsed.success)
    return h('p', { role: 'alert' }, 'File content is unavailable for this recorded result.');
  const { content, note, path } = parsed.data;
  return h(
    'div',
    { className: 'arc-platform-stack' },
    note && h('p', null, note),
    content !== null && fileBody(path, content),
  );
}

function fileBody(path: string, content: string) {
  if (/\.(?:md|mdx|markdown)$/i.test(path)) return h(MarkdownView, { content });
  if (/\.ya?ml$/i.test(path)) return h(YamlView, { content });
  return h(CodeView, { content, path });
}
