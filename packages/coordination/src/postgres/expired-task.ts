import { z } from 'zod';

export const cancellation = z.strictObject({ run: z.int().positive(), reason: z.string().min(1) });
const expiration = cancellation.extend({
  node: z.string().min(1),
  deadline: z.int().positive(),
});

export const failedTask = { failedTask: z.literal(true), expiration: expiration.optional() };

/** A watchdog can race the Host's final failed outcome. Never infer an expiry from cancellation alone. */
export const matchingStop = `CASE WHEN $9::jsonb IS NULL THEN NOT cancellation ELSE
  cancellation AND outcome->>'operatorReason'=$9::jsonb->>'reason' AND EXISTS (
   WITH attempts AS (
    SELECT id FROM arcnexus_coordination.runs
    WHERE project=$1 AND request_id=$3 AND task_id=$5 AND parent_id IS NULL
   ), facts AS (
    SELECT id,content::jsonb fact FROM arcnexus_coordination.events
    WHERE project=$1 AND run=(SELECT max(id) FROM attempts)
      AND run=($9::jsonb->>'run')::bigint
   )
   SELECT FROM facts clock JOIN facts terminal ON terminal.id>clock.id
   WHERE clock.id=(SELECT max(id) FROM facts WHERE fact ? 'milestoneTiming')
     AND clock.fact->'milestoneTiming' @> (($9::jsonb-'reason'-'run')||'{"phase":"expired"}'::jsonb)
     AND (clock.fact#>>'{milestoneTiming,at}')::bigint >= ($9::jsonb->>'deadline')::bigint
     AND terminal.id=(SELECT max(id) FROM facts WHERE fact ? 'outcome')
     AND terminal.fact#>>'{outcome,kind}'='failed'
     AND terminal.fact#>>'{outcome,reason}'=outcome->>'reason'
  ) END`;
