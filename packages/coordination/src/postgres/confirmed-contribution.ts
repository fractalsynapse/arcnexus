/** A pinned, locally confirmed contribution is distinct from a published task checkpoint.
 * Every intervening writer must be the same owner and every edit must have a confirmed receipt. */
export const confirmedContribution = `EXISTS (
 SELECT FROM facts latestChange
 JOIN facts accepted ON accepted.id>latestChange.id
 WHERE $13::jsonb IS NOT NULL
 AND latestChange.id=(SELECT max(id) FROM facts WHERE fact ? 'contributionCheckpoint')
 AND latestChange.id>acknowledged
 AND latestChange.fact->>'contributionBranch'=$13::jsonb->>'branch'
 AND latestChange.fact->>'contributionNode'=$13::jsonb->>'node'
 AND latestChange.fact#>>'{contributionCheckpoint,head}'=$13::jsonb->>'head'
 AND accepted.fact->>'contributionConfirmed'=$13::jsonb->>'head'
 AND accepted.fact->>'contributionBranch'=$13::jsonb->>'branch'
 AND EXISTS (SELECT FROM facts ws WHERE ws.id>acknowledged AND ws.id<latestChange.id
    AND ws.fact#>>'{contributionWorkspace,id}'=$13::jsonb->>'node'
    AND ws.fact#>>'{contributionWorkspace,branch}'=$13::jsonb->>'branch'
    AND ws.fact#>>'{contributionWorkspace,base}'=$4)
 AND NOT EXISTS (SELECT FROM facts e WHERE e.id>saved AND (
   e.fact ?| ARRAY['issueIntent','integrationIntent','architectureWrite'] OR
   (e.fact ?| ARRAY['edits','editIntent','contributionCheckpoint'] AND
    (e.fact->>'contributionBranch' IS DISTINCT FROM $13::jsonb->>'branch'
    OR e.fact->>'contributionNode' IS DISTINCT FROM $13::jsonb->>'node'
    OR e.id>latestChange.id))))
 AND NOT EXISTS (
    SELECT FROM facts e CROSS JOIN LATERAL jsonb_array_elements(coalesce(e.fact->'editIntent',e.fact->'edits')) part
    WHERE e.id>saved AND NOT EXISTS (
      SELECT FROM facts localSave JOIN facts proof ON proof.id>localSave.id
      WHERE localSave.id>e.id AND localSave.fact->'editReceipt' @> part
      AND localSave.fact->>'contributionBranch'=$13::jsonb->>'branch'
      AND proof.fact->>'contributionBranch'=$13::jsonb->>'branch'
      AND proof.fact->>'contributionConfirmed'=localSave.fact#>>'{contributionCheckpoint,head}'))
)`;
