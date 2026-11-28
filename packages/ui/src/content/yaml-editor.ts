import { createElement as h, useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import { syntaxHighlighting } from '@codemirror/language';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { classHighlighter } from '@lezer/highlight';
import './yaml-editor.css';

interface YamlEditorProps {
  content: string;
  change?(content: string): void;
}

/** Edit or read the exact YAML text in the active surface theme. */
export function YamlEditor({ content, change }: YamlEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(undefined);
  const latest = useRef({ content, change });
  const readOnly = !change;
  useEffect(() => {
    latest.current = { content, change };
    synchronizeText(editor.current, content);
  }, [content, change]);
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: latest.current.content,
      extensions: yamlExtensions(readOnly, (content) => {
        if (content !== latest.current.content) latest.current.change?.(content);
      }),
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = undefined;
    };
  }, [readOnly]);
  return h('div', { ref: host, className: 'arc-yaml-editor' });
}

function synchronizeText(view: EditorView | undefined, content: string) {
  if (view && view.state.doc.toString() !== content)
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } });
}

function yamlExtensions(readOnly: boolean, change: (content: string) => void) {
  return [
    yaml(),
    history(),
    lineNumbers(),
    syntaxHighlighting(classHighlighter),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    EditorView.lineWrapping,
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({
      'aria-label': 'Raw YAML',
      'aria-readonly': String(readOnly),
      role: 'textbox',
    }),
    EditorView.updateListener.of(({ docChanged, state }) => {
      if (docChanged) change(state.doc.toString());
    }),
  ];
}
