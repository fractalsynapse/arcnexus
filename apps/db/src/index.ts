export { databasePredecessorPlugin } from './predecessor.js';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { capacityMigration } from '../../../packages/capacity/src/index.js';
import {
  catalogMigration,
  projectDocumentationMigration,
} from '../../../packages/catalog/src/index.js';
import { uiPreferencesMigration } from '../../../packages/ui/src/preferences/server.js';
import {
  coordinationMigration,
  exclusiveStagingMigration,
  goalStagingMigration,
  landedStagingMigration,
  contributorReceiptMigration,
  importSqliteJournal,
  cutoverSqliteJournal,
  hostedCoordinationMigration,
  hostedParallelMigration,
  stagingPublisherMigration,
  hostSessionMigration,
  workflowRequestsMigration,
  workflowDocumentationMigration,
  workflowReceiptsMigration,
  workflowRuntimeMigration,
  runtimeAdoptionMigration,
  nativeMergeReceiptMigration,
  adoptPlanRuntime,
  adoptArchitectRuntime,
  workflowContinuationMigration,
  workflowAnswersMigration,
  documentationDiscoveryMigration,
  retireDocumentationDiscoveryMigration,
  journalNotificationMigration,
  evidenceArtifactsMigration,
  historySearchMigration,
  importHostedArtifacts,
} from '../../../packages/coordination/src/index.js';
import { migrate, verifyMigrations } from './migrations.js';

const modelMigrations = [
  coordinationMigration,
  journalNotificationMigration,
  hostedCoordinationMigration,
  hostSessionMigration,
  workflowRequestsMigration,
  workflowDocumentationMigration,
  workflowReceiptsMigration,
  workflowRuntimeMigration,
  documentationDiscoveryMigration,
  retireDocumentationDiscoveryMigration,
  capacityMigration,
  catalogMigration,
  projectDocumentationMigration,
  uiPreferencesMigration,
  workflowContinuationMigration,
  workflowAnswersMigration,
  hostedParallelMigration,
  stagingPublisherMigration,
  exclusiveStagingMigration,
  contributorReceiptMigration,
  goalStagingMigration,
  landedStagingMigration,
  runtimeAdoptionMigration,
  nativeMergeReceiptMigration,
  evidenceArtifactsMigration,
  historySearchMigration,
];

/** Refuse runtime schema mismatches before admitting requests. */
export function verifyPlatformDatabase(database: Client) {
  return verifyMigrations(database, modelMigrations);
}

declare module 'cordis' {
  interface Context {
    databaseSetup: {
      migrate(): Promise<void>;
      cutover(storage: string, remote: string): ReturnType<typeof cutoverSqliteJournal>;
      importEvidence(storage: string, remote: string): ReturnType<typeof importHostedArtifacts>;
      rehearseImport(storage: string, remote: string): ReturnType<typeof importSqliteJournal>;
      adoptArchitectRuntime: Context['databaseSetup']['adoptPlanRuntime'];
      adoptPlanRuntime(
        remote: string,
        staging: string,
        approved: unknown,
      ): ReturnType<typeof adoptPlanRuntime>;
    };
  }
}

export function databaseSetupPlugin(database: Client) {
  return {
    /** Compose owner migrations and rehearsal operations through the DB entry. */
    apply(context: Context) {
      context.provide('databaseSetup', {
        migrate: () => migrate(database, modelMigrations),
        cutover: (storage: string, remote: string) =>
          cutoverSqliteJournal(database, storage, remote),
        importEvidence: (storage, remote) => importHostedArtifacts(database, storage, remote),
        rehearseImport: (storage: string, remote: string) =>
          importSqliteJournal(database, storage, remote),
        adoptArchitectRuntime: (remote, staging, approved) =>
          adoptArchitectRuntime(database, remote, staging, approved),
        adoptPlanRuntime: (remote, staging, approved) =>
          adoptPlanRuntime(database, remote, staging, approved),
      });
    },
  };
}
