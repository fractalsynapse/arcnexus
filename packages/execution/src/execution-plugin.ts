import type { Context } from 'cordis';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import type {
  CollaborationServices,
  GitHubCredential,
  WorkCheckpointPublisher,
} from '../../collaboration/src/index.js';
import { applicationStorage } from './host-config.js';
import { Execution } from './execution.js';

/** Give every Host service the same trusted storage root. */
export function executionPluginFor(
  storage?: string,
  runtime?: RuntimeImage,
  github?: GitHubCredential,
  binding?: 'app-server',
  workCheckpoint?: WorkCheckpointPublisher,
  reviewProvider?: CollaborationServices['reviewProvider'],
) {
  return {
    inject: ['architecture', 'coordination', ...(binding ? ['codexHarness'] : [])],
    /** Register the production implementation used by Workflow's host calls. */
    apply(context: Context) {
      context.provide(
        'execution',
        new Execution(
          context.architecture,
          context.coordination,
          storage ?? applicationStorage(),
          runtime,
          github,
          binding ? context.codexHarness : undefined,
          workCheckpoint,
          reviewProvider,
        ),
      );
    },
  };
}

export const executionPlugin = executionPluginFor();
