/** Match unchanged checked writes without attributing a new commit or bypassing edit proof. */
const localWrites = ` WITH recent AS MATERIALIZED (
  SELECT id, fact FROM facts WHERE id>saved AND fact ?| ARRAY[
    'editIntent','edits','editReceipt','contributionCheckpoint','contributionConfirmed','contributionWorkspace',
    'issueIntent','integrationIntent','architectureWrite','dependencyIntent','dependencyApplied']
 ), changes AS (
  SELECT id, fact, fact#>>'{contributionCheckpoint,head}' AS head,
    lag(fact#>>'{contributionCheckpoint,head}') OVER (ORDER BY id) AS prior
  FROM recent WHERE fact ? 'contributionCheckpoint'
 ), writes AS (
  SELECT id, fact, lag(id,2) OVER w AS intent, lag(id) OVER w AS applied,
    lag(fact,2) OVER w AS opening, lag(fact) OVER w AS result, fact->'editReceipt' AS receipt
  FROM recent WHERE fact ?| ARRAY['editIntent','edits','editReceipt','contributionCheckpoint']
  WINDOW w AS (ORDER BY id)
 ), unchanged AS (
  SELECT unnest(ARRAY[intent,applied]) AS id FROM writes w
  WHERE $1 LIKE 'file://%' AND NOT fact ? 'contributionCheckpoint'
    AND fact->>'contributionBranch'=$13::jsonb->>'branch'
    AND fact->>'contributionNode'=$13::jsonb->>'node'
    AND receipt->>'id' IS NOT NULL AND receipt->>'path' IS NOT NULL
    AND receipt->>'before'=receipt->>'after'
    AND opening->'editIntent'=result->'edits'
    AND result->'edits'=jsonb_build_array(receipt-'id')
    AND receipt->>'before'=(SELECT c.fact#>>'{editReceipt,after}' FROM changes c
      WHERE c.id<w.intent AND c.fact#>>'{editReceipt,path}'=w.receipt->>'path'
      ORDER BY c.id DESC LIMIT 1)
 )`;

/** A pinned, locally confirmed contribution is distinct from a published task checkpoint.
 * Every intervening writer must be the same owner and every edit must have a confirmed receipt. */
export const confirmedContribution = `EXISTS (
${localWrites}
 SELECT FROM recent latestChange
 JOIN recent accepted ON accepted.id>latestChange.id
 WHERE $13::jsonb IS NOT NULL
 AND latestChange.id=(SELECT max(id) FROM recent WHERE fact ? 'contributionCheckpoint')
 AND latestChange.id>acknowledged
 AND latestChange.fact->>'contributionBranch'=$13::jsonb->>'branch'
 AND latestChange.fact->>'contributionNode'=$13::jsonb->>'node'
 AND latestChange.fact#>>'{contributionCheckpoint,head}'=$13::jsonb->>'head'
 AND accepted.fact->>'contributionConfirmed'=$13::jsonb->>'head'
 AND accepted.fact->>'contributionBranch'=$13::jsonb->>'branch'
 AND EXISTS (SELECT FROM recent ws WHERE ws.id>acknowledged AND ws.id<latestChange.id
    AND ws.fact#>>'{contributionWorkspace,id}'=$13::jsonb->>'node'
    AND ws.fact#>>'{contributionWorkspace,branch}'=$13::jsonb->>'branch'
    AND ws.fact#>>'{contributionWorkspace,base}'=$4)
 AND NOT EXISTS (SELECT FROM recent e WHERE e.id>saved AND (
   e.fact ?| ARRAY['issueIntent','integrationIntent','architectureWrite'] OR
   (e.fact ?| ARRAY['edits','editIntent','contributionCheckpoint'] AND
    (e.fact->>'contributionBranch' IS DISTINCT FROM $13::jsonb->>'branch'
    OR e.fact->>'contributionNode' IS DISTINCT FROM $13::jsonb->>'node'
    OR (e.id>latestChange.id AND (e.fact ? 'contributionCheckpoint'
      OR e.id NOT IN (SELECT id FROM unchanged)))))))
 AND NOT EXISTS (
    SELECT FROM recent e CROSS JOIN LATERAL jsonb_array_elements(coalesce(e.fact->'editIntent',e.fact->'edits')) part
    WHERE e.id>saved AND e.id NOT IN (SELECT id FROM unchanged) AND NOT EXISTS (
      SELECT FROM recent localSave JOIN recent proof ON proof.id>localSave.id
      WHERE localSave.id>e.id AND localSave.fact->'editReceipt' @> part
      AND localSave.fact->>'contributionBranch'=$13::jsonb->>'branch'
      AND proof.fact->>'contributionBranch'=$13::jsonb->>'branch'
      AND proof.fact->>'contributionConfirmed'=localSave.fact#>>'{contributionCheckpoint,head}'))
)`;

/** An interrupted local writer may have committed checked edits before activity confirmation.
 * Require an unbroken receipt chain from the task head or an acknowledged supplier merge. */
export const interruptedContribution = `$1 LIKE 'file://%' AND EXISTS (
${localWrites}, tip AS (SELECT * FROM changes ORDER BY id DESC LIMIT 1)
 SELECT FROM tip WHERE tip.head=$13::jsonb->>'head' AND tip.fact ? 'editReceipt'
 AND NOT EXISTS (
   SELECT FROM recent change WHERE change.id>saved AND (
     fact ?| ARRAY['issueIntent','integrationIntent','architectureWrite']
     OR (fact ?| ARRAY['edits','editIntent','contributionCheckpoint','dependencyIntent'] AND (
       fact->>'contributionBranch' IS DISTINCT FROM $13::jsonb->>'branch'
       OR fact->>'contributionNode' IS DISTINCT FROM $13::jsonb->>'node'
       OR (change.id>tip.id AND (fact ?| ARRAY['contributionCheckpoint','dependencyIntent']
          OR change.id NOT IN (SELECT id FROM unchanged)))))))
 AND NOT EXISTS (
   SELECT FROM changes c WHERE c.head IS NULL OR NOT coalesce(
    CASE WHEN c.fact ? 'dependencyIntent' THEN
      c.prior IS NULL AND c.fact#>>'{dependencyIntent,source}'=$4
      AND c.fact#>>'{dependencyIntent,head}'=c.head
      AND EXISTS(SELECT FROM recent a WHERE a.id>c.id AND a.fact->>'dependencyApplied'=c.head
        AND a.fact->>'contributionBranch'=$13::jsonb->>'branch')
    ELSE c.fact#>>'{contributionCheckpoint,parent}'=coalesce(c.prior,$4)
      AND c.fact#>>'{editReceipt,id}' IS NOT NULL AND EXISTS (
        SELECT FROM recent e WHERE e.id<c.id AND e.id>saved AND e.fact ? 'edits'
          AND c.fact->'editReceipt' @> (e.fact->'edits'->0)) END,false))
 AND NOT EXISTS (
   SELECT FROM recent e CROSS JOIN LATERAL jsonb_array_elements(coalesce(e.fact->'editIntent',e.fact->'edits')) part
   WHERE e.id>saved AND e.id NOT IN (SELECT id FROM unchanged) AND NOT EXISTS (SELECT FROM changes c
     WHERE c.id>e.id AND c.fact->'editReceipt' @> part))
)`;
export function contributionProof(value: object) {
  if (
    'interruptedContribution' in value &&
    value.interruptedContribution &&
    typeof value.interruptedContribution === 'object'
  )
    return JSON.stringify({ ...value.interruptedContribution, interrupted: true });
  return 'contribution' in value ? JSON.stringify(value.contribution) : null;
}
