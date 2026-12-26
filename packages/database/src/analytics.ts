import { activityHistory } from './analytical-history.js';
/** Keep the original migration byte-identical when replacing the projection in an existing store. */
function verificationView(
  verb: 'CREATE' | 'CREATE OR REPLACE',
  command: string,
  inputs: string,
  source = 'arcnexus_analytics.observations',
) {
  return `${verb} VIEW arcnexus_analytics.verification WITH (security_barrier) AS
      SELECT run, sequence, recorded_at, ${command} AS command,
             event#>'{check,args}' AS arguments, event#>>'{check,status}' AS status,
             event#>>'{check,log}' AS log, ${inputs} AS inputs,
             (event#>>'{check,durationMs}')::numeric AS duration_ms,
             event ? 'reusedFrom' AS reused
      FROM ${source} WHERE event ? 'check';`;
}

const executable = "event#>>'{check,command}'";
const historicalInput = "event->'checkInput'";

/** Bind journal visibility to a provisioned login, independent of query text and session settings. */
export const analyticalViewsMigration = {
  id: 'database/analytical-views',
  sql: `
    CREATE SCHEMA arcnexus_analytics;
    CREATE TABLE arcnexus_analytics.principals (
      role_id oid PRIMARY KEY,
      project text NOT NULL
    );
    CREATE VIEW arcnexus_analytics.identity WITH (security_barrier) AS
      SELECT project FROM arcnexus_analytics.principals WHERE role_id = session_user::regrole::oid;
    CREATE VIEW arcnexus_analytics.executions WITH (security_barrier) AS
      SELECT r.id AS run, r.task_id AS execution, r.parent_id AS parent,
             r.goal_id, r.goal, r.active
      FROM arcnexus_coordination.runs r
      JOIN arcnexus_analytics.principals p USING (project)
      WHERE p.role_id = session_user::regrole::oid;
    ${observationsView('CREATE', '')}
    CREATE VIEW arcnexus_analytics.evidence WITH (security_barrier) AS
      SELECT a.reference, a.execution, a.digest, a.contents, a.text_content
      FROM arcnexus_coordination.artifacts a
      JOIN arcnexus_analytics.principals p USING (project)
      WHERE p.role_id = session_user::regrole::oid;
    ${activitiesView('CREATE', 'arcnexus_analytics.observations', '')}
    ${verificationView('CREATE', executable, historicalInput)}
    COMMENT ON VIEW arcnexus_analytics.activities IS 'Captured agent starts with optional completion evidence';
    COMMENT ON VIEW arcnexus_analytics.executions IS 'Recorded project runs and their parents';
    COMMENT ON VIEW arcnexus_analytics.observations IS 'Original journal events ordered by sequence';
    COMMENT ON VIEW arcnexus_analytics.evidence IS 'Retained execution artifacts with original digests';
    COMMENT ON VIEW arcnexus_analytics.verification IS 'Observed commands including reused results';
  `,
};

/** A resumed task may span runs. The dedicated login fixes its durable execution identity. */
export const executionHistoryMigration = {
  id: 'database/execution-history',
  sql: `
    ALTER TABLE arcnexus_analytics.principals ADD COLUMN execution text;
    CREATE OR REPLACE VIEW arcnexus_analytics.identity WITH (security_barrier) AS
      SELECT project, execution FROM arcnexus_analytics.principals
      WHERE role_id = session_user::regrole::oid;
    CREATE VIEW arcnexus_analytics.execution_history WITH (security_barrier) AS
      SELECT o.sequence, o.run, r.execution, r.goal_id, r.parent, o.recorded_at, o.event
      FROM arcnexus_analytics.observations o
      JOIN arcnexus_analytics.executions r USING (run)
      JOIN arcnexus_analytics.identity i ON i.execution = r.execution;
    COMMENT ON VIEW arcnexus_analytics.execution_history IS
      'Journal of the assigned execution, including earlier runs resumed under the same task';
  `,
};

/** Current check IDs contain the submitted command. Historical IDs named operations. */
export const verificationInputsMigration = {
  id: 'database/verification-inputs',
  sql: verificationInputs(),
};

/** Keep the original view's columns, join semantics, grants and security barrier. */
function activitiesView(verb: 'CREATE' | 'CREATE OR REPLACE', source: string, scope: string) {
  return `${verb} VIEW arcnexus_analytics.activities WITH (security_barrier) AS
      SELECT a.run, a.sequence, a.recorded_at,
             a.event#>>'{nativeStarted,activation}' AS activation,
             a.event#>>'{nativeStarted,component}' AS component,
             a.event#>>'{nativeStarted,activity}' AS activity,
             a.event#>>'{nativeStarted,profile}' AS profile,
             f.sequence AS finished_sequence,
             (f.event#>>'{nativeFinished,durationMs}')::numeric AS elapsed_ms,
             f.event#>>'{nativeFinished,failure}' AS failure
      FROM ${source} a
      LEFT JOIN ${source} f
        ON ${scope}f.run=a.run AND f.event#>>'{nativeFinished,activation}'=a.event#>>'{nativeStarted,activation}'
      WHERE a.event ? 'nativeStarted';`;
}

const events = 'arcnexus_coordination.events';
const scopedEvents = `(SELECT e.project,e.id AS sequence,e.run,e.recorded_at,e.content::jsonb AS event
 FROM ${events} e JOIN arcnexus_analytics.identity USING (project))`;

/** Index only activation records so a start never requires scanning the entire event history. */
export const activityLookupMigration = {
  id: 'database/activity-lookup',
  sql: `
 CREATE INDEX activity_starts ON ${events} (project,run) WHERE content::jsonb ? 'nativeStarted';
 CREATE INDEX activity_finishes ON ${events} (project,run,(content::jsonb#>>'{nativeFinished,activation}'))
 WHERE content::jsonb ? 'nativeFinished';
 ${activitiesView('CREATE OR REPLACE', scopedEvents, "f.project=a.project AND f.event ? 'nativeFinished' AND ")}`,
};

/** Keep the original journal and reader scope identical across the append-only migration. */
function observationsView(verb: 'CREATE' | 'CREATE OR REPLACE', columns: string) {
  return `${verb} VIEW arcnexus_analytics.observations WITH (security_barrier) AS
      SELECT e.id AS sequence, e.run, e.recorded_at, e.content::jsonb AS event${columns}
      FROM arcnexus_coordination.events e
      JOIN arcnexus_analytics.principals p USING (project)
      WHERE p.role_id = session_user::regrole::oid;`;
}

export const outcomeFieldsMigration = {
  id: 'database/outcome-fields',
  sql: `${observationsView('CREATE OR REPLACE', ", e.content::jsonb#>>'{outcome,kind}' AS outcome_kind, e.content::jsonb#>>'{outcome,reason}' AS outcome_reason")}
 COMMENT ON COLUMN arcnexus_analytics.observations.event IS 'Complete original journal event. Prefer scalar fields for summaries';
 COMMENT ON COLUMN arcnexus_analytics.observations.outcome_kind IS 'Recorded outcome at this sequence, null when absent';
 COMMENT ON COLUMN arcnexus_analytics.receipts.outcome IS 'Complete workflow outcome document, distinct from journal events';`,
};

function verificationInputs(source?: string) {
  return verificationView(
    'CREATE OR REPLACE',
    `CASE WHEN event#>'{check,inputs}' IS NOT NULL THEN COALESCE(event#>>'{check,id}', ${executable}) ELSE ${executable} END`,
    `COALESCE(event#>'{check,inputs}', ${historicalInput})`,
    source,
  );
}

/** Keep analytical filters inside the scoped barrier so PostgreSQL can use partial indexes. */
export const historyLookupMigration = {
  id: 'database/history-lookup',
  sql: `
 CREATE INDEX journal_outcomes ON ${events} (run,project,id) WHERE content::jsonb#>>'{outcome,kind}' IS NOT NULL;
 CREATE INDEX journal_turns ON ${events} (project,run) WHERE content::jsonb#>>'{nativeEvent,event,type}'='turn.completed';
 CREATE INDEX journal_checks ON ${events} (project,run,id) WHERE content::jsonb ? 'check';
 ${activityHistory(scopedEvents + ' AS activity').join('\n')}
 ${verificationInputs(scopedEvents + ' AS checks')}`,
};
