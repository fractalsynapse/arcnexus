import { createElement as h, useRef, useState, useSyncExternalStore } from 'react';
import { Button, useCommandAction } from '../../../../packages/ui/src/index.js';
import {
  architectureResumePath,
  type ArchitectureResumeStatus,
} from '../../../../packages/commands/src/browser.js';
import { useExecution } from './execution-scope.js';
import { useResource } from './resource.js';

/** Ask the gateway about the selected failure and resume only its saved request. */
export function ArchitectResume({ execution }: { execution: string }) {
  const { root, binding, recorded } = useExecution();
  const resume = binding.resumeArchitect;
  const command = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const { pending, error, perform } = useCommandAction();
  const [submitted, setSubmitted] = useState(false);
  const nonce = useRef<string | undefined>(undefined);
  const path = root && resume ? root + '/commands' + architectureResumePath(execution) : undefined;
  const status = useResource<ArchitectureResumeStatus>(path, command.status, recorded?.attempt);
  if (!path || !resume) return null;
  if (status.error) return h('p', { role: 'alert' }, status.error);
  if (!status.value) return h('p', { role: 'status' }, 'Checking whether delivery can resume…');
  if (!status.value.available) return h('p', null, status.value.reason);
  const submit = () =>
    void perform(async () => {
      await resume(execution, (nonce.current ??= crypto.randomUUID()));
      setSubmitted(true);
    }, 'Unable to resume Architect.');
  const working = pending || submitted;
  return h(
    'div',
    null,
    h(Button, { onClick: submit, disabled: working }, working ? 'Resuming…' : 'Resume'),
    error && h('p', { role: 'alert' }, error),
  );
}
