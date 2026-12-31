import { pendingStaging, stagingBarriers } from './staging-barrier.js';

export const retainedStagingEffect = `
  EXISTS (SELECT 1 FROM ${pendingStaging} AS effect
    WHERE effect.project=workflow_requests.project AND effect.request_id=workflow_requests.id)
  OR EXISTS (SELECT 1 FROM ${stagingBarriers} AS landing
    WHERE landing.project=workflow_requests.project AND landing.receipt=workflow_requests.id)`;

export const pendingStagingRetry = `
  ((logical_task IS NOT NULL OR scoped_claim=id
      AND arcnexus_coordination.exclusive_publication(request,continuation))
    AND (outcome->>'resume'='staging' OR outcome->'goals'->-1->'outcome'->>'resume'='staging'))
  OR (${retainedStagingEffect})`;

export const workflowReceiptColumns = `id,request,revision,runtime,state,execution,gate,outcome,version::text,
  logical_task IS NOT NULL AS parallel,
  CASE WHEN arcnexus_coordination.focused_work(id,request) THEN 'focused' ELSE 'background' END AS priority,
  CASE WHEN state='waiting' THEN 'approval'
       WHEN state='queued' AND NOT arcnexus_coordination.dependencies_ready(dependencies) THEN 'dependency'
       WHEN state='queued' AND COALESCE((${pendingStagingRetry}), false) THEN 'publication'
       WHEN state='queued' THEN 'capacity' END AS "waitReason",
  (state='finished' AND gate IS NULL AND NOT documentation_only
    AND COALESCE((${pendingStagingRetry}),false)) AS reconcilable`;

/** Project the same effective binding for assignment, claim and stopped-worker recovery. */
export const recoveryBinding = "continuation->'stagingRecovery'";
export const assignedRevision = `COALESCE(${recoveryBinding}->>'revision',revision)`;
export const assignedRuntime = `COALESCE(${recoveryBinding}->'runtime',runtime)`;
