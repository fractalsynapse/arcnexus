import type { MigrationContribution } from '../../database/src/index.js';
import { requiredCheckMigration } from './schema/required-check.js';
import { prioritizedWorkflowsMigration } from './postgres/prioritized-workflows-schema.js';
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

// Derive the replacement from the immutable original so all other fences stay identical.
const milestoneChecks = {
  id: 'coordination/scoped-check-contribution',
  requires: [requiredCheckMigration.id],
  sql: requiredCheckMigration.sql.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace(
    "AND content::jsonb#>>'{requiredCheck,assignment,owner}'",
    `AND (content::jsonb#>>'{requiredCheck,assignment,milestone}') IS NOT DISTINCT FROM (assignment->>'milestone')
            AND content::jsonb#>>'{requiredCheck,assignment,owner}'`,
  ),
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
    prioritizedWorkflowsMigration,
    stagingPublisherMigration,
    exclusiveStagingMigration,
    contributorReceiptMigration,
    goalStagingMigration,
    landedStagingMigration,
    runtimeAdoptionMigration,
    nativeMergeReceiptMigration,
    submissionClock,
    milestoneChecks,
    {
      id: 'coordination/admission-refusals',
      requires: [hostedParallelMigration.id],
      sql: `
        CREATE TABLE arcnexus_coordination.admission_refusals (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          receipt uuid NOT NULL REFERENCES arcnexus_coordination.workflow_requests(id),
          observation jsonb NOT NULL
        );
        CREATE INDEX refusals_by_receipt ON arcnexus_coordination.admission_refusals(receipt,id);
      `,
    },
  ],
};
