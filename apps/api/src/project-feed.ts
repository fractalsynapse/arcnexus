import { EventEmitter, on } from 'node:events';
import type { Data, DataScope } from '../../../packages/data/src/index.js';
import type { TimelineChanges } from '../../../packages/coordination/src/index.js';
import type { ProjectFeedEvent } from '../../../packages/foundation/src/project-events.js';
import { workflowSelection } from '../../../packages/commands/src/browser.js';
import { scopedEventStream } from './scoped-event-stream.js';

type Source = { kind: ProjectFeedEvent; subscribe: TimelineChanges };

/** Follow the authorized command receipt and journal over one project connection. */
export async function projectFeed(
  data: Data,
  scope: DataScope,
  request: Request,
  commands: TimelineChanges,
  timeline: TimelineChanges,
) {
  const sources: Source[] = [];
  const commandAllowed = await data.allows(scope, 'workflow-requests', 'current');
  if (commandAllowed) sources.push({ kind: 'command', subscribe: commands });
  if (await data.allows(scope, 'execution-events', 'read'))
    sources.push({ kind: 'journal', subscribe: timeline });
  if (!sources.length)
    return Response.json({ error: 'Live resource unavailable' }, { status: 403 });
  return scopedEventStream(request, scope, mergeChanges(sources), async (kind) => {
    const receipt = commandAllowed && (kind === 'command' || kind === undefined);
    const command = receipt ? await commandFrame(data, scope) : '';
    return (
      (kind === 'journal' || kind === undefined ? 'event: journal\ndata: null\n\n' : '') + command
    );
  });
}

/** Serialize the current snapshot for approved command consumers. */
export async function commandFrame(data: Data, scope: DataScope) {
  const result = await data.invoke(scope, 'workflow-requests', 'current', {});
  return 'event: command\ndata: ' + JSON.stringify(result) + '\n\n';
}

/** Open an independently versioned live stream for the caller's exact workflow receipt. */
export function receiptStream(
  data: Data,
  scope: DataScope,
  input: unknown,
  request: Request,
  changes: TimelineChanges,
) {
  const selection = workflowSelection.parse(input);
  const subscribe: TimelineChanges = (project, signal) =>
    changes(project, signal, { receipt: selection.id });
  return scopedEventStream(request, scope, subscribe, async () => {
    const result = await data.invoke(scope, 'workflow-requests', 'read', selection);
    return 'event: receipt\ndata: ' + JSON.stringify(result) + '\n\n';
  });
}

function mergeChanges(sources: Source[]): TimelineChanges {
  return async (scope, signal) => {
    const emitter = new EventEmitter();
    const events = on(emitter, 'change', { signal });
    const subscriptions = await Promise.all(
      sources.map(({ subscribe }) => subscribe(scope, signal)),
    );
    sources.forEach(({ kind }, index) => {
      void forwardChanges(subscriptions[index]!, kind, signal, emitter).catch((error: unknown) => {
        if (!signal.aborted) emitter.emit('error', error);
      });
    });
    return (async function* () {
      for await (const [kind] of events) yield kind as ProjectFeedEvent;
    })();
  };
}

async function forwardChanges(
  subscription: AsyncIterator<unknown>,
  kind: ProjectFeedEvent,
  signal: AbortSignal,
  emitter: EventEmitter,
) {
  try {
    while (!signal.aborted && !(await subscription.next()).done) emitter.emit('change', kind);
    if (!signal.aborted) throw new Error('Project change subscription ended');
  } finally {
    await subscription.return?.();
  }
}
