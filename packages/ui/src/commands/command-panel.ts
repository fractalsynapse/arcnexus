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
  const footer = useDockPosition();
  return h(
    'footer',
    {
      ref: footer,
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

function useDockPosition() {
  const footer = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = footer.current;
    if (!element) return;
    const viewport = window.visualViewport;
    const update = () => {
      element.toggleAttribute(
        'data-in-flow',
        element.offsetHeight >= (viewport?.height ?? window.innerHeight),
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    (viewport ?? window).addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      (viewport ?? window).removeEventListener('resize', update);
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
      { id: body, hidden: collapsed, key: 'composer' },
      h(Composer, { ...dock, state, key: state.scope }),
    ),
    state.gate &&
      !state.gate.review &&
      !state.gate.inTimeline &&
      h(CommandActions, { state, binding: dock.binding, key: 'actions:' + state.scope }),
  ];
}
