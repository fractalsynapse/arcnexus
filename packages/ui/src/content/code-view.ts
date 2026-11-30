import { createElement as h, useEffect, useState } from 'react';
import type { HLJSApi } from 'highlight.js';
import { renderCodeBlock } from './markdown.js';

/** Display source with the shared read-only Markdown code treatment. */
export function CodeView({
  content,
  language,
  path,
}: {
  content: string;
  language?: string;
  path?: string;
}) {
  const engine = useFileHighlighter(Boolean(path));
  return h('div', {
    className: 'arc-markdown',
    dangerouslySetInnerHTML: {
      __html: renderCodeBlock(content, language ?? fileLanguage(path), undefined, engine),
    },
  });
}

function useFileHighlighter(enabled: boolean) {
  const [engine, setEngine] = useState<HLJSApi>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void import('highlight.js').then(
      ({ default: languageEngine }) => {
        if (active) setEngine(languageEngine);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [enabled]);
  return engine;
}

function fileLanguage(path?: string) {
  const name = path?.split('/').at(-1)?.toLowerCase() ?? '';
  const aliases = {
    dockerfile: 'dockerfile',
    makefile: 'makefile',
    tsx: 'typescript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    mdx: 'markdown',
    yml: 'yaml',
  };
  const key = name.split('.').at(-1) ?? '';
  return Object.hasOwn(aliases, key) ? aliases[key as keyof typeof aliases] : key;
}
