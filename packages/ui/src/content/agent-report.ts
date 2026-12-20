import { createElement as h } from 'react';
import { Tabs, type TabSection } from '../controls/tabs.js';
import { MarkdownView } from './markdown-view.js';

/** Keep an agent's summary and structured findings readable in the outcome panel. */
export function AgentReport({
  summary,
  sections,
  label,
}: {
  summary: string;
  sections: readonly TabSection[];
  label: string;
}) {
  return h(
    'div',
    { className: 'arc-agent-report' },
    summary && h(MarkdownView, { className: 'arc-agent-summary', content: summary, message: true }),
    h(Tabs, { label, sections }),
  );
}
