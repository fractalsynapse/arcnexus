import { useId, createElement as h } from 'react';
import { IconButton } from '../controls/icon-button.js';
import { ExpansionButton } from '../controls/expansion-button.js';
import { LiveConnectionNotice } from '../controls/live-connection-notice.js';
import type { CommandState } from './command-binding.js';
import { RoundValues } from './round-values.js';

interface ReadoutProps {
  state: CommandState;
  collapsed: boolean;
  body: string;
  toggle: () => void;
  showMetrics: () => void;
}

export function RoundReadout({ state, collapsed, body, toggle, showMetrics }: ReadoutProps) {
  const details = useId();
  return h(
    'div',
    { className: 'arc-command-readout', role: 'group', 'aria-label': 'Round state' },
    h(IconButton, {
      icon: 'metrics',
      label: 'Round metrics',
      'aria-haspopup': 'dialog',
      onClick: showMetrics,
    }),
    h(RoundValues, { state, collapsed, details }),
    roundActions({ collapsed, body, details, toggle, disconnected: state.disconnected }),
  );
}

function roundActions({
  collapsed,
  body,
  details,
  toggle,
  disconnected,
}: Pick<ReadoutProps, 'collapsed' | 'body' | 'toggle'> & {
  details: string;
  disconnected?: boolean;
}) {
  return h(
    'div',
    { className: 'arc-round-tools' },
    disconnected && h(LiveConnectionNotice, { label: 'Command updates disconnected' }),
    h(ExpansionButton, {
      label: 'command panel',
      expanded: !collapsed,
      direction: 'vertical',
      'aria-controls': body + ' ' + details,
      onClick: toggle,
    }),
  );
}
