import { createElement as h } from 'react';
import { CodeView } from './code-view.js';
import { MarkdownView } from './markdown-view.js';
import { YamlView } from './yaml-view.js';

export type FileFormat = 'markdown' | 'yaml' | 'text';

export function fileFormat(path: string): FileFormat {
  if (/\.(?:md|mdx|markdown)$/i.test(path)) return 'markdown';
  if (/\.ya?ml$/i.test(path)) return 'yaml';
  return 'text';
}

/** Present file content consistently regardless of its workspace or popup host. */
export function FileContentView({
  path,
  content,
  format = fileFormat(path),
}: {
  path: string;
  content: string;
  format?: FileFormat;
}) {
  if (format === 'markdown') return h(MarkdownView, { content });
  if (format === 'yaml') return h(YamlView, { content });
  return h(CodeView, { path, content });
}
