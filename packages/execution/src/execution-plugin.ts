import type { Context } from 'cordis';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import type { GitHubCredential, WorkCheckpointPublisher } from '../../collaboration/src/index.js';
import { applicationStorage } from './host-config.js';
import { Execution } from './execution.js';

declare module 'cordis' {
  interface Context {
    execution: Execution;
  }
}

/** Give every Host service the same trusted storage root. */
export function executionPluginFor(
  storage?: string,
  runtime?: RuntimeImage,
  github?: GitHubCredential,
  binding?: 'app-server',
  workCheckpoint?: WorkCheckpointPublisher,
  bindCollaboration = false,
  testStackSocket?: string,
  postgresql?: import('./postgresql.js').PostgreSQLBinding,
) {
  return {
    inject: executionDependencies(binding, bindCollaboration),
    apply(context: Context) {
      const execution = new Execution(
        context.architecture,
        context.coordination,
        storage ?? applicationStorage(),
        runtime,
        github,
        binding ? context.codexHarness : undefined,
        workCheckpoint,
        bindCollaboration ? collaborationBinding(context) : undefined,
        testStackSocket,
        binding ? context.hostedTools.activate : undefined,
        postgresql,
      );
      context.provide('execution', execution);
    },
  };
}

function executionDependencies(binding?: 'app-server', bindCollaboration = false) {
  return [
    'architecture',
    'coordination',
    ...(bindCollaboration
      ? ['workRepository', 'workTracker', 'reviewProvider', 'collaborationRecords']
      : []),
    ...(binding ? ['codexHarness', 'hostedTools'] : []),
  ];
}

export const executionPlugin = executionPluginFor();

function collaborationBinding(context: Context) {
  const { workRepository, workTracker, reviewProvider, collaborationRecords: records } = context;
  return { workRepository, workTracker, reviewProvider, records };
}
