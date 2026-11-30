import { createContext, createElement as h, useContext, type PropsWithChildren } from 'react';
import type { Context } from 'cordis';
import { useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { executionPhase } from '../../../../packages/coordination/src/execution-resources.js';
import { OutcomeFileContent, useOutcomeFile } from './outcome-file-reader.js';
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
          scope: RecordedFileScope,
          title: OutcomeFileTitle,
          content: h(OutcomeFilePage),
        }),
      );
  },
};

const recordedFile = createContext<ReturnType<typeof useOutcomeFile>>({
  value: undefined,
  unavailable: true,
});

function RecordedFileScope({ children }: PropsWithChildren) {
  const route = readOutcomeFilePage(useWorkspaceRoute().path);
  return h(recordedFile.Provider, { value: useOutcomeFile(route?.address) }, children);
}

function OutcomeFileTitle() {
  return useContext(recordedFile).value?.path ?? 'File reader';
}

function OutcomeFilePage() {
  return h(OutcomeFileContent, { file: useContext(recordedFile) });
}
