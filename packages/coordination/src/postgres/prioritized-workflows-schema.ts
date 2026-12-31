/** Isolate hosted admission from the existing staging publication fence. */
export const prioritizedWorkflowsMigration = {
  id: 'coordination/prioritized-workflows',
  requires: ['coordination/hosted-independent-tasks'],
  sql: `
    LOCK TABLE arcnexus_coordination.workflow_requests, arcnexus_coordination.runs
      IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests WHERE state='running')
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging)
      THEN RAISE EXCEPTION 'Drain hosted writers and reconcile staging before upgrading admission';
      END IF;
    END $$;

    CREATE FUNCTION arcnexus_coordination.is_focused(request jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
      SELECT CASE request->>'command'
        WHEN 'task_plan' THEN request ?| ARRAY['objective','focus','draft']
        WHEN 'architecture_update' THEN request ?| ARRAY['feedback','documentation','draft']
        WHEN 'task_run' THEN request ? 'goal'
        ELSE false END;
    $$;

    ALTER TABLE arcnexus_coordination.workflow_requests
      ADD COLUMN dependencies uuid[] NOT NULL DEFAULT '{}';

    CREATE FUNCTION arcnexus_coordination.dependencies_ready(dependencies uuid[]) RETURNS boolean
    LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
      SELECT NOT EXISTS (
        SELECT 1 FROM unnest(dependencies) needed(id)
        LEFT JOIN arcnexus_coordination.workflow_requests previous ON previous.id=needed.id
        WHERE previous.state IS DISTINCT FROM 'finished'
          OR NOT COALESCE(previous.outcome->>'kind' IN ('merged','planned','satisfied')
            OR (previous.outcome->>'kind'='round' AND previous.outcome->>'completed'='true'),false)
      );
    $$;

    CREATE FUNCTION arcnexus_coordination.focused_work(subject uuid, command jsonb) RETURNS boolean
    LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
      WITH RECURSIVE dependent(id,request) AS (
        SELECT id,request FROM arcnexus_coordination.workflow_requests
         WHERE state<>'finished' AND subject=ANY(dependencies)
        UNION
        SELECT successor.id,successor.request FROM arcnexus_coordination.workflow_requests successor
          JOIN dependent predecessor ON predecessor.id=ANY(successor.dependencies)
         WHERE successor.state<>'finished'
      )
      SELECT arcnexus_coordination.is_focused(command)
        OR EXISTS (SELECT 1 FROM dependent WHERE arcnexus_coordination.is_focused(dependent.request));
    $$;

    DROP INDEX arcnexus_coordination.workflow_request_active_goal;
    CREATE UNIQUE INDEX workflow_request_active_goal
      ON arcnexus_coordination.workflow_requests(project, logical_task)
      WHERE state<>'finished' AND logical_task IS NOT NULL;

    CREATE OR REPLACE FUNCTION arcnexus_coordination.reserve_workflow_lane() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog AS $$
    BEGIN
      IF NEW.state='queued' THEN NEW.scoped_claim := NULL; END IF;
      IF TG_OP='UPDATE' AND OLD.state='queued' AND NEW.state='running'
        AND NEW.logical_task IS NOT NULL AND NEW.scoped_claim IS DISTINCT FROM NEW.id
      THEN RAISE EXCEPTION 'Independent hosted tasks require an exact Host assignment'; END IF;
      IF (TG_OP='UPDATE' AND OLD.state<>'finished') OR NEW.state='finished' THEN RETURN NEW; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || NEW.project, 0));
      IF TG_OP='INSERT' AND NEW.request->>'command'='task_run'
        AND jsonb_typeof(NEW.request->'goal')='string' THEN
        NEW.logical_task := encode(sha256(convert_to(NEW.request->>'goal','UTF8')),'hex');
      END IF;
      IF EXISTS (
        SELECT 1 FROM arcnexus_coordination.workflow_requests other
        WHERE other.project=NEW.project AND other.id<>NEW.id AND other.state<>'finished'
          AND NOT (
            other.request->>'command'='refine'
            OR arcnexus_coordination.focused_work(other.id, other.request)
            OR (other.request->>'command'='task_plan' AND NOT arcnexus_coordination.is_focused(other.request)
              AND arcnexus_coordination.is_focused(NEW.request))
          )
      ) THEN RETURN NULL; END IF;
      IF EXISTS (
        SELECT 1 FROM arcnexus_coordination.runs AS run
        LEFT JOIN arcnexus_coordination.workflow_requests other ON other.id=run.request_id
        WHERE run.project=NEW.project AND run.active=1 AND NOT run.documentation_only
          AND (run.request_id IS NULL OR NOT (
            other.request->>'command'='refine'
            OR arcnexus_coordination.focused_work(other.id, other.request)
            OR (other.request->>'command'='task_plan' AND NOT arcnexus_coordination.is_focused(other.request)
              AND arcnexus_coordination.is_focused(NEW.request))
          ))
      ) THEN RETURN NULL; END IF;
      RETURN NEW;
    END $$;

    UPDATE arcnexus_coordination.rounds AS round
       SET namespace='hosted:' || receipt.id || ':' || round.namespace
      FROM arcnexus_coordination.workflow_requests AS receipt
     WHERE receipt.project=round.project AND receipt.state<>'finished' AND round.finished=0
       AND ((round.namespace='task' AND receipt.request->>'command'='task_run'
             AND NOT receipt.request ? 'goal')
         OR starts_with(round.namespace, 'refine:' || receipt.execution || ':'));
  `,
};
