/** Append contribution facts under the existing project lock without sharing a client transaction. */
export const requiredCheckMigration = {
  id: 'coordination/required-check-contribution',
  sql: `
    CREATE FUNCTION arcnexus_coordination.required_check_write(
      project_key text, worker_key text, receipt_key uuid, assignment jsonb, result jsonb, waiting_gate jsonb
    ) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    DECLARE
      receipt arcnexus_coordination.workflow_requests%ROWTYPE;
      origin arcnexus_coordination.runs%ROWTYPE;
      prior jsonb;
      fence jsonb;
      observation jsonb;
      released_version bigint;
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || project_key, 0));
      SELECT * INTO receipt FROM arcnexus_coordination.workflow_requests
        WHERE project=project_key AND id=receipt_key FOR UPDATE;
      IF NOT FOUND OR receipt.state <> 'running' OR receipt.cancellation
        OR receipt.worker IS DISTINCT FROM worker_key
        OR receipt.execution IS DISTINCT FROM assignment->>'execution'
        OR receipt_key::text IS DISTINCT FROM assignment->>'receipt' THEN
        RAISE EXCEPTION 'Required-check receipt ownership was lost';
      END IF;
      SELECT * INTO origin FROM arcnexus_coordination.runs
        WHERE project=project_key AND id=(assignment->>'run')::bigint
          AND request_id=receipt_key AND task_id=assignment->>'execution' FOR UPDATE;
      IF NOT FOUND OR origin.active IS DISTINCT FROM 1
        OR origin.lease::jsonb->>'worker' IS DISTINCT FROM worker_key THEN
        RAISE EXCEPTION 'Required-check run ownership was lost';
      END IF;
      fence := jsonb_build_object('worker',worker_key,'version',receipt.version,'lease',origin.lease);
      SELECT content::jsonb->'requiredCheck' INTO prior
        FROM arcnexus_coordination.events
        WHERE project=project_key
          AND content::jsonb->'requiredCheck'->'assignment'->>'id'=assignment->>'id'
        ORDER BY id DESC FETCH FIRST ROW ONLY;
      observation := jsonb_build_object('assignment',assignment,'fence',fence);
      IF result IS NULL AND waiting_gate IS NULL THEN
        IF prior IS NOT NULL OR EXISTS (
          SELECT 1 FROM arcnexus_coordination.events
          WHERE project=project_key
            AND content::jsonb->'requiredCheck'->'assignment'->>'attempt'=assignment->>'attempt'
        ) THEN
          RAISE EXCEPTION 'Required-check assignment or attempt identity was already used';
        END IF;
        SELECT content::jsonb->'requiredCheck' INTO prior
          FROM arcnexus_coordination.events
          WHERE project=project_key
            AND content::jsonb#>>'{requiredCheck,assignment,receipt}'=receipt_key::text
            AND content::jsonb#>>'{requiredCheck,assignment,owner}'=assignment->>'owner'
            AND content::jsonb#>>'{requiredCheck,assignment,activity}'=assignment->>'activity'
            AND content::jsonb#>>'{requiredCheck,assignment,check,command}'=assignment#>>'{check,command}'
          ORDER BY id DESC FETCH FIRST ROW ONLY;
        IF prior IS NOT NULL AND NOT (prior ? 'result' OR prior ? 'release') THEN
          RAISE EXCEPTION 'Reconcile pending required check before replacing its attempt';
        END IF;
      ELSIF prior IS NULL OR prior ? 'result' OR prior ? 'release'
        OR prior->'assignment' IS DISTINCT FROM assignment OR prior->'fence' IS DISTINCT FROM fence THEN
        RAISE EXCEPTION 'Required-check contribution is stale, duplicate or mismatched';
      ELSIF waiting_gate IS NOT NULL THEN
        IF result IS NOT NULL OR nullif(btrim(waiting_gate->>'id'),'') IS NULL
          OR nullif(btrim(waiting_gate->>'question'),'') IS NULL THEN
          RAISE EXCEPTION 'Required-check release requires an exclusive gate';
        END IF;
        UPDATE arcnexus_coordination.workflow_requests
          SET state='waiting',worker=NULL,reply=NULL,gate=waiting_gate,
            outcome=jsonb_build_object('kind','blocked','reason','Required check pending')
          WHERE project=project_key AND id=receipt_key RETURNING version INTO released_version;
        observation := observation || jsonb_build_object('release',
          jsonb_build_object('version',released_version,'gate',waiting_gate));
      ELSE
        IF result->'assignment' IS DISTINCT FROM assignment THEN
          RAISE EXCEPTION 'Required-check result has a foreign assignment';
        END IF;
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
