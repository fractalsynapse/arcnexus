import { createElement as h } from 'react';
import { CodeView, MarkdownView, YamlView } from '../../../../packages/ui/src/index.js';
import { outcomeFile } from '../../../../packages/coordination/src/outcome-schema.js';
import { useResource } from './resource.js';

/** Read the selected file lazily in the same read-only component on either surface. */
export function OutcomeFileReader({ address }: { address: string }) {
  return h(OutcomeFileContent, { file: useOutcomeFile(address) });
}

export function useOutcomeFile(address: string | undefined) {
  const read = useResource<unknown>(address);
  const parsed = read.value === undefined ? undefined : outcomeFile.safeParse(read.value);
  return { value: parsed?.data, unavailable: !!read.error || parsed?.success === false };
}

/** Render the validated recorded file through the same readers on both surfaces. */
export function OutcomeFileContent({ file }: { file: ReturnType<typeof useOutcomeFile> }) {
  if (file.unavailable)
    return h('p', { role: 'alert' }, 'File content is unavailable for this recorded result.');
  if (!file.value) return h('p', { role: 'status' }, 'Loading file…');
  const { content, note, path } = file.value;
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
