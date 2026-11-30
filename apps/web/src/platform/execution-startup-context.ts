import { createElement as h, Fragment, type ReactNode } from 'react';
import { LocalTime, ModelRequestView } from '../../../../packages/ui/src/index.js';
import type { ModelRequest } from '../../../../packages/foundation/src/model-request.js';
import { useExecution } from './execution-scope.js';
import { useResource } from './resource.js';

interface Capture {
  timestamp?: string | null;
  component?: string;
  activity?: string;
  request: ModelRequest;
}

/** Load startup evidence only when the Context tab is open. */
export function ExecutionStartupContext() {
  const { root, source, label, detail, recorded, refresh, history, missing, selected } =
    useExecution();
  const capture = useResource<Capture | null>(
    detail && detail + '/context',
    refresh,
    recorded?.attempt,
  );
  const hasNoCapture = capture.error || capture.value === null || (history.value && !recorded);
  const preview = !selected && source.inspection;
  const inspect = useResource<Capture & { placeholders: string[] }>(
    root && preview && hasNoCapture && !capture.value ? root + preview : undefined,
  );
  if (!root) return h('p', null, 'Select a project to inspect ' + label.actor + ' context.');
  if (missing) return null;
  if (capture.value) return capturedRequest(capture.value);
  if (inspect.value) return inspectPreview(inspect.value);
  if (inspect.error || history.error || (hasNoCapture && !preview))
    return h('p', { role: 'status' }, label.actor + ' context is unavailable.');
  return h('p', { role: 'status' }, 'Loading ' + label.actor + ' context…');
}

function capturedRequest({ request, timestamp, component, activity }: Capture) {
  return contextCard(
    'Captured model request',
    h(
      'div',
      { className: 'arc-platform-inline' },
      [component, activity].filter(Boolean).join(' / '),
      h(LocalTime, { timestamp, date: true }),
    ),
    request,
  );
}

function inspectPreview({ request, placeholders }: Capture & { placeholders: string[] }) {
  return contextCard(
    'Inspect preview',
    h(
      Fragment,
      null,
      h(
        'p',
        null,
        'Startup evidence is unavailable. This preview uses the project’s current revision.',
      ),
      !!placeholders.length &&
        h('small', null, 'Activation placeholders: ', placeholders.join(', ')),
    ),
    request,
  );
}

function contextCard(title: string, details: ReactNode, request: ModelRequest) {
  return h(
    'div',
    { className: 'arc-surface arc-context-view arc-platform-stack' },
    h('h2', null, title),
    details,
    h(ModelRequestView, { request }),
  );
}
