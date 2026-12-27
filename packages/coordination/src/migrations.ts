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

// Historical receipts have no trustworthy submission timestamp. Do not backfill at upgrade.
const submissionClock = {
  id: 'coordination/receipt-submission',
  requires: ['coordination/workflow-requests'],
  sql: `
    ALTER TABLE arcnexus_coordination.workflow_requests ADD COLUMN submitted_at timestamptz;
    ALTER TABLE arcnexus_coordination.workflow_requests ALTER COLUMN submitted_at SET DEFAULT statement_timestamp();
  `,
};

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
    submissionClock,
  ],
};
