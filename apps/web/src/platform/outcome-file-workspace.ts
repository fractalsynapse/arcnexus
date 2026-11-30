import { createElement as h } from 'react';
import type { Context } from 'cordis';
import { useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { executionPhase } from '../../../../packages/coordination/src/execution-resources.js';
import { OutcomeFileReader } from './outcome-file-reader.js';
import { outcomeFilePagePath, readOutcomeFilePage } from './outcome-file-route.js';

export const outcomeFileWorkspace = {
  inject: ['ui'],
  /** Give every execution file a shareable read-only page in the current frame. */
  apply(context: Context) {
    for (const phase of executionPhase.options)
      context.effect(() =>
        context.ui.register({
          path: outcomeFilePagePath(phase),
          parent: '/' + phase + '/',
          label: 'File reader',
          match: (path) => readOutcomeFilePage(path)?.phase === phase,
          title: OutcomeFileTitle,
          content: h(OutcomeFilePage),
        }),
      );
  },
};

function OutcomeFileTitle() {
  const route = readOutcomeFilePage(useWorkspaceRoute().path);
  return route?.path ?? 'File reader';
}

function OutcomeFilePage() {
  const route = readOutcomeFilePage(useWorkspaceRoute().path);
  return route ? h(OutcomeFileReader, { address: route.address }) : null;
}
