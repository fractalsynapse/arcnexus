import { requiredCheckMigration } from './required-check.js';
import {
  analystLeaseMigration,
  executionEvidenceMigration,
  reviewEvidenceMigration,
} from './analyst-lease.js';
import { analyticalHistoryMigration } from './analytical-history.js';
import {
  analyticalViewsMigration,
  activityLookupMigration,
  historyLookupMigration,
  outcomeFieldsMigration,
  executionHistoryMigration,
  verificationInputsMigration,
} from './analytics.js';
import {
  coordinationMigration,
  journalNotificationMigration,
  hostedCoordinationMigration,
  hostSessionMigration,
  artifactLookupMigration,
  evidenceArtifactsMigration,
  historySearchMigration,
} from './journal.js';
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
} from './workflow.js';
import {
  capacityMigration,
  catalogMigration,
  projectDocumentationMigration,
  uiPreferencesMigration,
} from './models.js';
import {
  stagingPublisherMigration,
  exclusiveStagingMigration,
  contributorReceiptMigration,
  goalStagingMigration,
  landedStagingMigration,
  runtimeAdoptionMigration,
  nativeMergeReceiptMigration,
} from './staging.js';

export const migrations = Object.freeze(
  [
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
    analyticalViewsMigration,
    analyticalHistoryMigration,
    executionHistoryMigration,
    analystLeaseMigration,
    executionEvidenceMigration,
    verificationInputsMigration,
    activityLookupMigration,
    outcomeFieldsMigration,
    requiredCheckMigration,
    historyLookupMigration,
    reviewEvidenceMigration,
    artifactLookupMigration,
  ].map((migration) => Object.freeze(migration)),
);
