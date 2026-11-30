import {
  useSyncExternalStore,
  useLayoutEffect,
  useRef,
  useState,
  useId,
  createElement as h,
} from 'react';
import { Dialog } from '../controls/dialog.js';
import { useMedia } from '../hooks/use-media.js';
import type { CommandState, CommandBinding, Operation } from './command-binding.js';
import { CommandActions } from './command-actions.js';
import { Composer } from './composer.js';
import { RoundMetrics } from './round-metrics.js';
import { RoundReadout } from './round-readout.js';

export interface DockProps {
  binding: CommandBinding;
  workspace: string;
  defaultOperation?: Operation;
}

/** Render the docked composer and round state from the injected command binding. */
export function CommandPanel(dock: DockProps) {
  const state = useSyncExternalStore(dock.binding.subscribe, dock.binding.getSnapshot);
  const mobile = useMedia('(max-width: 590px)');
  const [override, setOverride] = useState<boolean>();
  const [metrics, setMetrics] = useState(false);
  const collapsed = override ?? mobile;
  const body = useId();
  return h(
    'footer',
    {
      ref: useDockViewport(),
      className: 'arc-command-panel',
      'aria-label': 'Command controls',
      'data-collapsed': collapsed || undefined,
    },
    h(DockControls, { ...dock, body, collapsed, state }),
    h(RoundReadout, {
      state,
      collapsed,
      body,
      toggle: () => setOverride(!collapsed),
      showMetrics: () => setMetrics(true),
    }),
    h(
      Dialog,
      { title: 'End-to-end refinement metrics', open: metrics, onClose: () => setMetrics(false) },
      h(RoundMetrics, { state }),
    ),
  );
}

/** Follow the visible screen when the browser zooms or a keyboard covers the layout viewport. */
function useDockViewport() {
  const footer = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = footer.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    const update = () => {
      const hidden = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      element.style.setProperty('--arc-command-viewport', viewport.height + 'px');
      element.style.setProperty('--arc-command-bottom-inset', hidden + 'px');
    };
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    update();
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
  return footer;
}

function DockControls({
  body,
  collapsed,
  state,
  ...dock
}: DockProps & {
  body: string;
  collapsed: boolean;
  state: CommandState;
}) {
  return [
    h(
      'div',
      { id: body, hidden: collapsed, key: 'composer', className: 'arc-command-inputs' },
      h(Composer, { ...dock, state, key: state.scope }),
    ),
    state.gate &&
      !state.gate.review &&
      !state.gate.inTimeline &&
      h(CommandActions, { state, binding: dock.binding, key: 'actions:' + state.scope }),
  ];
}
