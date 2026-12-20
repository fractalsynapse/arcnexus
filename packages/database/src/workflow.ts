const workflowReceiptChannel = 'arcnexus_workflow_receipts';

export const workflowRequestsMigration = {
  id: 'coordination/workflow-requests',
  sql: `
    CREATE TABLE arcnexus_coordination.workflow_requests (
      id uuid PRIMARY KEY,
      project text NOT NULL REFERENCES arcnexus_coordination.hosted_projects(project),
      principal text NOT NULL,
      request jsonb NOT NULL,
      revision text NOT NULL,
      state text NOT NULL CHECK (state IN ('queued','running','waiting','finished')),
      worker text,
      execution text,
      gate jsonb,
      reply text,
      outcome jsonb,
      cancellation boolean NOT NULL DEFAULT false
    );
    CREATE UNIQUE INDEX workflow_request_active ON arcnexus_coordination.workflow_requests (project)
      WHERE state <> 'finished';
    CREATE FUNCTION arcnexus_coordination.notify_workflow_request() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      IF NEW.state = 'queued' OR NEW.cancellation THEN
        PERFORM pg_notify('arcnexus_workflow_requests', encode(sha256(convert_to(NEW.project, 'UTF8')), 'hex'));
      END IF;
      RETURN NULL;
    END
    $$;
    CREATE TRIGGER notify_workflow_request AFTER INSERT OR UPDATE
      ON arcnexus_coordination.workflow_requests
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.notify_workflow_request();
  `,
};

export const workflowDocumentationMigration = {
  id: 'coordination/workflow-documentation-directories',
  sql: `ALTER TABLE arcnexus_coordination.workflow_requests ADD COLUMN documentation_directories jsonb;`,
};

export const workflowReceiptsMigration = {
  id: 'coordination/workflow-receipts',
  sql: `
    ALTER TABLE arcnexus_coordination.workflow_requests
      ADD COLUMN ordinal bigint GENERATED ALWAYS AS IDENTITY;
    CREATE INDEX workflow_request_current
      ON arcnexus_coordination.workflow_requests (project,principal,ordinal DESC);
    CREATE FUNCTION arcnexus_coordination.notify_workflow_receipt() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      PERFORM pg_notify('${workflowReceiptChannel}', encode(sha256(convert_to(NEW.project, 'UTF8')), 'hex'));
      RETURN NULL;
    END
    $$;
    CREATE TRIGGER notify_workflow_receipt AFTER INSERT OR UPDATE
      ON arcnexus_coordination.workflow_requests
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.notify_workflow_receipt();
  `,
};

export const workflowRuntimeMigration = {
  id: 'coordination/workflow-runtime',
  sql: 'ALTER TABLE arcnexus_coordination.workflow_requests ADD COLUMN runtime jsonb',
};

export const documentationDiscoveryMigration = {
  id: 'coordination/documentation-discovery',
  sql: `
    ALTER TABLE arcnexus_coordination.workflow_requests
      ADD COLUMN documentation_only boolean NOT NULL DEFAULT false,
      ADD COLUMN hosted_project text GENERATED ALWAYS AS (
        CASE WHEN NOT documentation_only THEN project ELSE NULL END
      ) STORED REFERENCES arcnexus_coordination.hosted_projects(project),
      DROP CONSTRAINT workflow_requests_project_fkey,
      ADD CONSTRAINT documentation_request CHECK (
        NOT documentation_only OR COALESCE(
          request->>'command' = 'task_plan' AND request->>'mode' = 'recommend-objectives'
            AND NOT request ?| ARRAY['objective', 'draft'], false
        )
      );
    ALTER TABLE arcnexus_coordination.runs
      ADD COLUMN documentation_only boolean NOT NULL
        DEFAULT COALESCE(current_setting('arcnexus.documentation_only', true), 'off') = 'on';
  `,
};

export const retireDocumentationDiscoveryMigration = {
  id: 'coordination/retire-documentation-discovery',
  sql: `
    UPDATE arcnexus_coordination.workflow_requests
    SET state='finished', cancellation=true,
        outcome='{"kind":"cancelled","reason":"Draft-only Plan was retired.","evidence":[]}'::jsonb
    WHERE documentation_only AND state <> 'finished';
    UPDATE arcnexus_coordination.runs SET active=0
    WHERE documentation_only AND active=1;
  `,
};

export const workflowContinuationMigration = {
  id: 'coordination/workflow-continuation',
  sql: `
    ALTER TABLE arcnexus_coordination.workflow_requests ADD COLUMN continuation jsonb;
    CREATE UNIQUE INDEX workflow_one_retry_per_receipt ON arcnexus_coordination.workflow_requests ((continuation->>'source'))
      WHERE continuation IS NOT NULL;
  `,
};

export const workflowAnswersMigration = {
  id: 'coordination/workflow-answers',
  sql: `
    ALTER TABLE arcnexus_coordination.workflow_requests
      ADD COLUMN answers jsonb NOT NULL DEFAULT '{}'::jsonb;
    UPDATE arcnexus_coordination.workflow_requests
       SET answers=jsonb_build_object(gate->>'id',reply)
       WHERE NOT documentation_only AND gate->'review'->>'kind'='architecture'
         AND gate->>'id' IS NOT NULL AND reply IS NOT NULL;
  `,
};

export const hostedParallelMigration = {
  id: 'coordination/hosted-independent-tasks',
  sql: `
    LOCK TABLE arcnexus_coordination.workflow_requests, arcnexus_coordination.runs
      IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests WHERE state='running')
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.runs WHERE active=1 AND NOT documentation_only)
      THEN RAISE EXCEPTION 'Drain and reconcile hosted writers before upgrading task admission';
      END IF;
    END $$;
    ALTER TABLE arcnexus_coordination.workflow_requests
      ADD COLUMN logical_task text, ADD COLUMN scoped_claim uuid, ADD COLUMN version bigint NOT NULL DEFAULT 0;
    ALTER TABLE arcnexus_coordination.runs ADD COLUMN request_id uuid
      REFERENCES arcnexus_coordination.workflow_requests(id) DEFAULT
        NULLIF(current_setting('arcnexus.execution_request', true), '')::uuid;
    DROP INDEX arcnexus_coordination.workflow_request_active;
    DROP INDEX arcnexus_coordination.hosted_root;
    CREATE UNIQUE INDEX hosted_root ON arcnexus_coordination.runs(project, request_id)
      NULLS NOT DISTINCT WHERE active=1 AND parent_id IS NULL;
    CREATE UNIQUE INDEX workflow_request_active_goal
      ON arcnexus_coordination.workflow_requests(project, logical_task)
      NULLS NOT DISTINCT WHERE state<>'finished';
    CREATE UNIQUE INDEX workflow_worker_active
      ON arcnexus_coordination.workflow_requests(project, worker) WHERE state='running';
    CREATE INDEX hosted_execution_receipt ON arcnexus_coordination.runs(project, request_id, id);
    CREATE TABLE arcnexus_coordination.pending_staging (
      project text PRIMARY KEY REFERENCES arcnexus_coordination.hosted_projects(project),
      request_id uuid NOT NULL REFERENCES arcnexus_coordination.workflow_requests(id)
    );

    CREATE FUNCTION arcnexus_coordination.reserve_workflow_lane() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
        WHERE effect.project=NEW.project AND (NEW.logical_task IS NULL
          OR (holder.id<>NEW.id AND holder.logical_task=NEW.logical_task))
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
    CREATE TRIGGER reserve_workflow_lane BEFORE INSERT OR UPDATE OF state
      ON arcnexus_coordination.workflow_requests
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.reserve_workflow_lane();

    CREATE FUNCTION arcnexus_coordination.fence_run_admission() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || NEW.project, 0));
      IF NEW.request_id IS NULL THEN
        IF EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests
          WHERE project=NEW.project AND state<>'finished' AND logical_task IS NOT NULL)
        OR EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging WHERE project=NEW.project)
        THEN RAISE EXCEPTION 'Independent hosted tasks have reserved this project'; END IF;
      ELSIF NOT EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests
        WHERE id=NEW.request_id AND project=NEW.project AND worker=current_setting('arcnexus.worker', true)
          AND state='running' AND logical_task IS NOT NULL
          AND (NEW.parent_id IS NOT NULL OR logical_task=NEW.goal_id))
      THEN RAISE EXCEPTION 'The Host no longer owns admission for this execution'; END IF;
      IF NEW.request_id IS NOT NULL AND NEW.parent_id IS NULL THEN
        UPDATE arcnexus_coordination.workflow_requests SET execution=NEW.task_id
          WHERE id=NEW.request_id AND (execution IS NULL OR execution=NEW.task_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'The receipt is bound to a different logical execution'; END IF;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fence_run_admission BEFORE INSERT ON arcnexus_coordination.runs
      FOR EACH ROW WHEN (NEW.active=1 AND NOT NEW.documentation_only)
      EXECUTE FUNCTION arcnexus_coordination.fence_run_admission();

    CREATE FUNCTION arcnexus_coordination.advance_workflow_version() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN NEW.version := OLD.version + 1; RETURN NEW; END $$;
    CREATE TRIGGER advance_workflow_version BEFORE UPDATE ON arcnexus_coordination.workflow_requests
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.advance_workflow_version();

    CREATE OR REPLACE FUNCTION arcnexus_coordination.notify_events() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      PERFORM pg_notify('arcnexus_journal_events', encode(sha256(convert_to(project, 'UTF8')), 'hex'))
      FROM (SELECT DISTINCT project FROM inserted) affected;
      PERFORM pg_notify('arcnexus_journal_events',
        encode(sha256(convert_to(project || '/' || task_id, 'UTF8')), 'hex'))
      FROM (
        WITH RECURSIVE ancestry(project,id,parent_id,task_id) AS (
          SELECT r.project,r.id,r.parent_id,r.task_id
          FROM inserted i JOIN arcnexus_coordination.runs r ON r.project=i.project AND r.id=i.run
          UNION
          SELECT parent.project,parent.id,parent.parent_id,parent.task_id
          FROM ancestry child JOIN arcnexus_coordination.runs parent
            ON parent.project=child.project AND parent.id=child.parent_id
        ) SELECT DISTINCT project,task_id FROM ancestry WHERE task_id IS NOT NULL
      ) affected;
      RETURN NULL;
    END $$;

    CREATE OR REPLACE FUNCTION arcnexus_coordination.notify_workflow_receipt() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      PERFORM pg_notify('${workflowReceiptChannel}', encode(sha256(convert_to(NEW.project, 'UTF8')), 'hex'));
      PERFORM pg_notify('${workflowReceiptChannel}', encode(sha256(convert_to(NEW.project || '/' || NEW.id::text,'UTF8')), 'hex'));
      RETURN NULL;
    END $$;
  `,
};
