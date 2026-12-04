/** Append contribution facts under the existing project lock without sharing a client transaction. */
export const requiredCheckMigration = {
  id: 'coordination/required-check-contribution',
  sql: `
    CREATE FUNCTION arcnexus_coordination.required_check_write(
      project_key text, worker_key text, receipt_key uuid, assignment jsonb, result jsonb
    ) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    DECLARE
      receipt arcnexus_coordination.workflow_requests%ROWTYPE;
      origin arcnexus_coordination.runs%ROWTYPE;
      prior jsonb;
      fence jsonb;
      observation jsonb;
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || project_key, 0));
      SELECT * INTO receipt FROM arcnexus_coordination.workflow_requests
        WHERE project=project_key AND id=receipt_key FOR UPDATE;
      IF NOT FOUND OR receipt.state<>'running' OR receipt.cancellation
        OR receipt.worker IS DISTINCT FROM worker_key
        OR receipt.execution IS DISTINCT FROM assignment->>'execution'
        OR receipt_key::text IS DISTINCT FROM assignment->>'receipt' THEN
        RAISE EXCEPTION 'Required-check receipt ownership was lost';
      END IF;
      SELECT * INTO origin FROM arcnexus_coordination.runs
        WHERE project=project_key AND id=(assignment->>'run')::bigint
          AND request_id=receipt_key FOR UPDATE;
      IF NOT FOUND OR origin.active<>1
        OR origin.lease::jsonb->>'worker' IS DISTINCT FROM worker_key THEN
        RAISE EXCEPTION 'Required-check run ownership was lost';
      END IF;
      fence := jsonb_build_object('worker',worker_key,'version',receipt.version,'lease',origin.lease);
      SELECT content::jsonb->'requiredCheck' INTO prior
        FROM arcnexus_coordination.events
        WHERE project=project_key
          AND content::jsonb->'requiredCheck'->'assignment'->>'id'=assignment->>'id'
        ORDER BY id DESC FETCH FIRST ROW ONLY;
      IF result IS NULL THEN
        IF prior IS NOT NULL THEN
          IF prior->'assignment'=assignment AND prior->'fence'=fence THEN
            RETURN assignment;
          END IF;
          RAISE EXCEPTION 'Required-check assignment identity was already used';
        END IF;
        IF EXISTS (SELECT 1 FROM arcnexus_coordination.events
          WHERE project=project_key
            AND content::jsonb->'requiredCheck'->'assignment'->>'attempt'=assignment->>'attempt') THEN
          RAISE EXCEPTION 'Required-check attempt identity was already used';
        END IF;
      ELSE
        IF prior IS NULL OR prior ? 'result' OR prior->'assignment'<>assignment
          OR prior->'fence'<>fence THEN
          RAISE EXCEPTION 'Required-check completion is stale, duplicate or mismatched';
        END IF;
      END IF;
      observation := jsonb_build_object('assignment',assignment,'fence',fence);
      IF result IS NOT NULL THEN
        observation := observation || jsonb_build_object('result',result);
      END IF;
      INSERT INTO arcnexus_coordination.events(project,run,content,recorded_at)
        VALUES(project_key,origin.id,jsonb_build_object('requiredCheck',observation)::text,
          to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
      RETURN COALESCE(result,assignment);
    END
    $$;
  `,
};
