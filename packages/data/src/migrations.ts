import type { MigrationContribution } from '../../database/src/index.js';
import {
  analyticalViewsMigration,
  executionHistoryMigration,
  verificationInputsMigration,
  activityLookupMigration,
  outcomeFieldsMigration,
  historyLookupMigration,
} from './schema/analytics.js';
import {
  analyticalHistoryMigration,
  councilAssessmentsMigration,
  receiptView,
} from './schema/analytical-history.js';
import {
  analystLeaseMigration,
  executionEvidenceMigration,
  reviewEvidenceMigration,
} from './schema/analyst-lease.js';

/** Public schema contribution for trusted DB app composition. */
export const dataMigrations: MigrationContribution = {
  owner: 'data',
  entries: [
    analyticalViewsMigration,
    executionHistoryMigration,
    verificationInputsMigration,
    activityLookupMigration,
    outcomeFieldsMigration,
    historyLookupMigration,
    analyticalHistoryMigration,
    analystLeaseMigration,
    executionEvidenceMigration,
    reviewEvidenceMigration,
    councilAssessmentsMigration,
    {
      id: 'data/admission-observations',
      requires: [analyticalHistoryMigration.id, 'coordination/admission-refusals'],
      sql: `
       ${receiptView(
         'CREATE OR REPLACE',
         `,
              (SELECT COALESCE(jsonb_agg(r.observation ORDER BY r.id),'[]'::jsonb)
                 FROM arcnexus_coordination.admission_refusals r WHERE r.receipt=w.id) AS refusals`,
       )}
       COMMENT ON COLUMN arcnexus_analytics.receipts.refusals IS
        'Denied requests observed alongside this unfinished receipt. Each entry gives the attempt ID, command, SHA256 of request JSONB text, revision, observed state, execution, version and time. No receipt was created by that attempt.';
     `,
    },
  ],
};
