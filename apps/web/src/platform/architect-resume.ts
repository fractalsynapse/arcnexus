import { createElement as h, useRef, useState } from 'react';
import { Button } from '../../../../packages/ui/src/index.js';
import {
  architectureResumePath,
  type ArchitectureResumeStatus,
} from '../../../../packages/commands/src/browser.js';
import { useExecution } from './execution-scope.js';
import { useResource } from './resource.js';

/** Ask the gateway about the selected failure and resume only its saved request. */
export function ArchitectResume({ execution }: { execution: string }) {
  const { root, command, binding, recorded } = useExecution();
  const resume = binding.resumeArchitect;
  const [state, setState] = useState<{ working?: boolean; error?: string }>({});
  const nonce = useRef<string | undefined>(undefined);
  const path = root && resume ? root + '/commands' + architectureResumePath(execution) : undefined;
  const status = useResource<ArchitectureResumeStatus>(path, command.status, recorded?.attempt);
  if (!path || !resume) return null;
  if (status.error) return h('p', { role: 'alert' }, status.error);
  if (!status.value) return h('p', { role: 'status' }, 'Checking whether delivery can resume…');
  if (!status.value.available) return h('p', null, status.value.reason);
  const submit = async () => {
    if (state.working) return;
    setState({ working: true });
    try {
      await resume(execution, (nonce.current ??= crypto.randomUUID()));
    } catch (error) {
      setState({ error: error instanceof Error ? error.message : 'Unable to resume Architect.' });
    }
  };
  return h(
    'div',
    null,
    h(Button, { onClick: submit, disabled: state.working }, state.working ? 'Resuming…' : 'Resume'),
    state.error && h('p', { role: 'alert' }, state.error),
  );
}
