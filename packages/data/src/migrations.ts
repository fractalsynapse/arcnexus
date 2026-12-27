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
  ],
};
