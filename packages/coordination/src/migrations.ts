import type { MigrationContribution } from '../../database/src/index.js';
import { requiredCheckMigration } from './schema/required-check.js';
import {
  coordinationMigration,
  journalNotificationMigration,
  hostedCoordinationMigration,
  hostSessionMigration,
  evidenceArtifactsMigration,
  historySearchMigration,
  artifactLookupMigration,
} from './schema/journal.js';
import {
  workflowRequestsMigration,
  workflowDocumentationMigration,
  workflowReceiptsMigration,
  workflowRuntimeMigration,
  documentationDiscoveryMigration,
  retireDocumentationDiscoveryMigration,
  workflowContinuationMigration,
  workflowAnswersMigration,
  hostedParallelMigration,
} from './schema/workflow.js';
import {
  stagingPublisherMigration,
  exclusiveStagingMigration,
  contributorReceiptMigration,
  goalStagingMigration,
  landedStagingMigration,
  runtimeAdoptionMigration,
  nativeMergeReceiptMigration,
} from './schema/staging.js';

/** Public schema contribution for trusted DB app composition. */
export const coordinationMigrations: MigrationContribution = {
  owner: 'coordination',
  entries: [
    requiredCheckMigration,
    coordinationMigration,
    journalNotificationMigration,
    hostedCoordinationMigration,
    hostSessionMigration,
    evidenceArtifactsMigration,
    historySearchMigration,
    artifactLookupMigration,
    workflowRequestsMigration,
    workflowDocumentationMigration,
    workflowReceiptsMigration,
    workflowRuntimeMigration,
    documentationDiscoveryMigration,
    retireDocumentationDiscoveryMigration,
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
  ],
};
