/** Admit receipt-bound guide workflows without removing their project-exclusive reservation. */
export const exclusiveStagingMigration = {
  id: 'coordination/exclusive-staging',
  sql: `
    LOCK TABLE arcnexus_coordination.workflow_requests, arcnexus_coordination.runs,
      arcnexus_coordination.pending_staging IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests WHERE state='running')
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging)
      THEN RAISE EXCEPTION 'Drain hosted requests and reconcile staging publication before upgrading';
      END IF;
    END $$;
    ALTER TABLE arcnexus_coordination.pending_staging ADD COLUMN publication_task text NOT NULL;

    CREATE FUNCTION arcnexus_coordination.exclusive_publication(command jsonb, continuation jsonb)
      RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
        SELECT continuation IS NULL AND command->>'command' IN ('task_plan','architecture_update');
      $$;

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
        SELECT 1 FROM arcnexus_coordination.pending_staging effect
        JOIN arcnexus_coordination.workflow_requests holder ON holder.id=effect.request_id
        WHERE effect.project=NEW.project AND holder.id<>NEW.id
          AND (NEW.logical_task IS NULL OR holder.logical_task IS NULL
            OR holder.logical_task=NEW.logical_task)
      ) OR EXISTS (
        SELECT 1 FROM arcnexus_coordination.workflow_requests as other
        WHERE other.project=NEW.project AND other.id<>NEW.id AND other.state<>'finished'
          AND (NEW.logical_task IS NULL OR other.logical_task IS NULL OR NEW.logical_task=other.logical_task)
      ) OR EXISTS (
        SELECT 1 FROM arcnexus_coordination.runs as run
        WHERE run.project=NEW.project AND run.active=1 AND NOT run.documentation_only
          AND (NEW.logical_task IS NULL OR run.request_id IS NULL)
      ) THEN RETURN NULL; END IF;
      RETURN NEW;
    END $$;

    CREATE OR REPLACE FUNCTION arcnexus_coordination.fence_run_admission() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || NEW.project, 0));
      IF NEW.request_id IS NULL THEN
        IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests
          WHERE project=NEW.project AND state<>'finished' AND logical_task IS NOT NULL)
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging WHERE project=NEW.project)
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.runs WHERE project=NEW.project
          AND active=1 AND request_id IS NOT NULL AND NOT documentation_only)
        THEN RAISE EXCEPTION 'A receipt-scoped Host has reserved this project'; END IF;
      ELSIF NOT EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests
        WHERE id=NEW.request_id AND project=NEW.project AND worker=current_setting('arcnexus.worker', true)
          AND state='running' AND scoped_claim=id
          AND ((logical_task IS NOT NULL AND (NEW.parent_id IS NOT NULL OR logical_task=NEW.goal_id))
            OR arcnexus_coordination.exclusive_publication(request,continuation)))
      THEN RAISE EXCEPTION 'The Host no longer owns admission for this execution'; END IF;
      IF NEW.request_id IS NOT NULL AND NEW.parent_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM arcnexus_coordination.runs AS parent
        WHERE parent.project=NEW.project AND parent.id=NEW.parent_id AND parent.active=1
          AND parent.lease=NEW.lease AND parent.request_id=NEW.request_id
      ) THEN RAISE EXCEPTION 'The publishing child has no active parent in its receipt'; END IF;
      IF NEW.request_id IS NOT NULL AND NEW.parent_id IS NULL THEN
        UPDATE arcnexus_coordination.workflow_requests SET execution=NEW.task_id
          WHERE id=NEW.request_id AND (execution IS NULL OR execution=NEW.task_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'The receipt is bound to a different logical execution'; END IF;
      END IF;
      RETURN NEW;
    END $$;
  `,
};

/** Give inventory and refinement receipts the same fenced publishing children as guide commands. */
export const goalStagingMigration = {
  id: 'coordination/goal-staging',
  sql: `
    LOCK TABLE arcnexus_coordination.workflow_requests, arcnexus_coordination.runs,
      arcnexus_coordination.pending_staging IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests WHERE state='running')
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging)
      THEN RAISE EXCEPTION 'Drain hosted requests and reconcile staging publication before upgrading';
      END IF;
    END $$;
    CREATE OR REPLACE FUNCTION arcnexus_coordination.exclusive_publication(command jsonb, continuation jsonb)
      RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
        SELECT command->>'command'='architecture_update'
          OR (continuation IS NULL AND (command->>'command' IN ('task_plan','refine')
            OR (command->>'command'='task_run' AND NOT command ? 'goal')));
      $$;
  `,
};
