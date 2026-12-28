/** Always project from the project-filtered journal, retaining the original run and sequence. */
function journalView(
  name: string,
  meaning: string,
  fields: string,
  where: string,
  source?: string,
) {
  return `
    ${source ? 'CREATE OR REPLACE' : 'CREATE'} VIEW arcnexus_analytics.${name} WITH (security_barrier) AS
      SELECT run, sequence, recorded_at, ${fields}
      FROM ${source ?? 'arcnexus_analytics.observations'} WHERE ${where};
    COMMENT ON VIEW arcnexus_analytics.${name} IS '${meaning}';`;
}

/** Preserve distinct historical payload shapes without exposing unrelated event siblings. */
function records(name: string, meaning: string, ...keys: string[]) {
  return journalView(
    name,
    meaning,
    keys
      .map(
        (key) =>
          "event->'" +
          key +
          "' AS " +
          key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()),
      )
      .join(', '),
    keys.map((key) => "event ? '" + key + "'").join(' OR '),
  );
}

const counters = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
];

/** Provider totals include cached inputs. Only subtract when both reported values agree. */
function counter(key: string) {
  return `(event#>>'{nativeEvent,event,usage,${key}}')::numeric`;
}

const input = counter('input_tokens'),
  cached = counter('cached_input_tokens');
const activation = "event#>>'{nativeEvent,activation}' AS activation";

const conversationFields = `
        event#>>'{nativeStarted,activation}' AS activation,
        event#>>'{nativeStarted,conversation}' AS conversation,
        event#>>'{nativeStarted,role}' AS role,
        event#>>'{nativeStarted,milestone}' AS milestone,
        event#>>'{nativeStarted,assignment}' AS assignment,
        event#>>'{nativeStarted,profile}' AS profile,
        event#>>'{nativeStarted,model}' AS model,
        event#>>'{nativeStarted,reasoning}' AS reasoning,
        event#>>'{nativeStarted,revision}' AS revision,
        event#>>'{nativeStarted,request}' AS request,
        event#>'{nativeStarted,pricing}' AS pricing`;

const assessments = [
  'assessments',
  'Recorded evaluation and optimization evidence',
  'architectureScorecard',
  'architectureOptimization',
  'architectureAssessment',
] as const;

/** Append a column without altering prior definitions, view ownership or grants. */
export const councilAssessmentsMigration = {
  id: 'data/council-assessments',
  requires: [
    'database/analytical-history',
    'database/review-evidence',
    'coordination/receipt-submission',
  ],
  sql: records(...assessments, 'councilAssessment').replace(
    'CREATE VIEW',
    'CREATE OR REPLACE VIEW',
  ),
};

/** Keep the original receipt projection byte-identical across additive upgrades. */
export function receiptView(operation: 'CREATE' | 'CREATE OR REPLACE' = 'CREATE', extra = '') {
  return `
    ${operation} VIEW arcnexus_analytics.receipts WITH (security_barrier) AS
      SELECT w.id AS receipt, w.execution, w.state, w.revision, w.ordinal,
             w.cancellation, w.worker, w.outcome${extra}
      FROM arcnexus_coordination.workflow_requests w JOIN arcnexus_analytics.identity USING (project);`;
}

export const analyticalHistoryMigration = {
  id: 'database/analytical-history',
  sql: [
    `${receiptView()}
    COMMENT ON VIEW arcnexus_analytics.receipts IS 'Workflow admissions and outcomes including unfinished requests';`,
    ...activityHistory(),
    journalView(
      'model_transitions',
      'Model changes within the recorded activation',
      `
       ${activation}, event#>>'{nativeEvent,event,threadId}' AS thread,
       event#>>'{nativeEvent,event,previousModel}' AS previous_model,
       event#>>'{nativeEvent,event,model}' AS model`,
      "event#>>'{nativeEvent,event,type}'='thread.model'",
    ),
    journalView(
      'handoffs',
      'Sequential supplier, clarification, escalation and research requests',
      "event#>>'{projectRequest,kind}' AS kind, event->'projectRequest' AS request",
      "event ? 'projectRequest'",
    ),
    records(
      'assignments',
      'Milestone plans and activity progress',
      'plan',
      'position',
      'activation',
      'supplier',
    ),
    records(
      'repairs',
      'Correction and recovery observations',
      'repair',
      'recovering',
      'reflectionRepair',
      'architectureResponseRepair',
      'reviewerCitationRepair',
    ),
    records(
      'source_changes',
      'Checked edit receipts and resulting source identities',
      'editReceipt',
      'edits',
      'owner',
      'nativeActivation',
    ),
    records(
      'checkpoints',
      'Recorded checkpoints and publication confirmation',
      'checkpoint',
      'confirmed',
    ),
    records(
      'proposals',
      'Architect and steward proposals',
      'architectureProposal',
      'stewardProposals',
    ),
    records(
      'decisions',
      'Recorded architectural decisions and exact approvals',
      'architectureDecision',
      'approvedBatch',
    ),
    records(
      'architecture_revisions',
      'Writes and adoption of captured architectural revisions',
      'architectureWrite',
      'architectureAdoption',
    ),
    records(
      'landings',
      'Confirmed landings and staging verification',
      'gitLandingConfirmed',
      'protectedStagingVerified',
      'protectedStagingIntegrated',
    ),
    records(...assessments),
  ].join('\n'),
};

/** Reuse the exact projection when moving predicates inside the project barrier. */
export function activityHistory(source?: string) {
  return [
    journalView(
      'conversations',
      'Captured conversation, assignment, profile, source revision and pricing basis',
      conversationFields,
      "event ? 'nativeStarted'",
      source,
    ),
    journalView(
      'turn_usage',
      'One provider turn including incomplete usage reports. Unknown counters remain null',
      `
       ${activation},
       ${counters.map((key) => counter(key) + ' AS ' + key).join(', ')},
       CASE WHEN ${input} >= ${cached} THEN ${input} - ${cached} END AS uncached_input_tokens`,
      "event#>>'{nativeEvent,event,type}'='turn.completed'",
      source,
    ),
  ];
}
