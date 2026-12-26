import type { Client } from 'pg';
const roleLock = "pg_advisory_xact_lock(hashtext('arcnexus/roles')::bigint)";
export const lockRuntimeRoles = 'SELECT ' + roleLock;
const schema = 'arcnexus_analytics';
const restrictReaders = 'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA arcnexus_analytics FROM PUBLIC;';

/** Portable dumps omit ACLs. Reinstate the migration's denial before granting any runtime access. */
export async function restrictRestoredReaders(database: Client) {
  await database.query(restrictReaders);
  const result = await database.query(
    'SELECT EXISTS(SELECT FROM arcnexus_analytics.principals) AS leased',
  );
  if (result.rows[0].leased) throw new Error('Archive contains nonportable analytical logins');
}

const functions = ['reader_claim', 'open_reader', 'close_reader'];

/** Only the Host gets the claim-bound functions. Setup functions remain private. */
export async function grantAnalystHost(database: Client, role: string) {
  const identifier = database.escapeIdentifier(role);
  await database.query(`${lockRuntimeRoles};
 GRANT USAGE ON SCHEMA ${schema} TO ${identifier};
 GRANT EXECUTE ON FUNCTION ${functions.map((name) => schema + '.' + name).join(', ')} TO ${identifier};`);
}

const originalScope = `   IF (task IS NULL AND 'execution_history'=ANY(resources)) OR
      (task IS NOT NULL AND (btrim(task)='' OR resources IS DISTINCT FROM ARRAY['execution_history'])) THEN
     RAISE EXCEPTION 'Execution history requires a dedicated execution-scoped login';
   END IF;`;

/** Reuse the same role provisioning SQL while preserving the original evaluated ledger entry. */
function allocate(verb: 'CREATE' | 'CREATE OR REPLACE', guard: string) {
  return `
 ${verb} FUNCTION arcnexus_analytics.allocate_reader(
   target text, task text, resources text[], claim uuid
 ) RETURNS TABLE ("user" text,password text)
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
 DECLARE
   login text := 'analyst_' || replace(gen_random_uuid()::text,'-','');
   secret text := gen_random_uuid()::text;
   resource text;
 BEGIN
${guard}
   PERFORM ${roleLock};
   EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT PASSWORD %L',login,secret);
   EXECUTE format('ALTER ROLE %I SET default_transaction_read_only=on',login);
   INSERT INTO arcnexus_analytics.principals(role_id,project,execution,receipt)
     VALUES(login::regrole::oid,target,task,claim);
   EXECUTE format('GRANT USAGE ON SCHEMA arcnexus_analytics TO %I',login);
   FOREACH resource IN ARRAY array_prepend('identity'::text,resources) LOOP
     IF NOT EXISTS (SELECT FROM pg_views WHERE schemaname='arcnexus_analytics'
                     AND viewname::text=resource) THEN
       RAISE EXCEPTION 'Unknown analytical view: %',resource;
     END IF;
     EXECUTE format('GRANT SELECT ON arcnexus_analytics.%I TO %I',resource,login);
   END LOOP;
   RETURN QUERY SELECT login,secret;
 END $$;`;
}

const retire = `
 CREATE FUNCTION arcnexus_analytics.retire_reader(login text,claim uuid) RETURNS void
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
 DECLARE reader oid;
 BEGIN
   IF login !~ '^analyst_[a-f0-9]+$' THEN RAISE EXCEPTION 'Invalid analyst'; END IF;
   PERFORM ${roleLock};
   DELETE FROM arcnexus_analytics.principals
    WHERE role_id=to_regrole(login)::oid AND receipt IS NOT DISTINCT FROM claim
    RETURNING role_id INTO reader;
   IF NOT FOUND THEN RETURN; END IF;
   PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE usesysid=reader;
   EXECUTE format('REVOKE SELECT ON ALL TABLES IN SCHEMA arcnexus_analytics FROM %I',login);
   EXECUTE format('REVOKE USAGE ON SCHEMA arcnexus_analytics FROM %I',login);
   EXECUTE format('DROP ROLE %I',login);
 END $$;`;

const claim = `
 CREATE FUNCTION arcnexus_analytics.reader_claim(claim uuid, holder text,target text,revision_id text)
 RETURNS TABLE(principal text,execution text,version bigint)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 BEGIN
   RETURN QUERY SELECT w.principal,w.execution,w.version FROM arcnexus_coordination.workflow_requests w
    WHERE w.id=claim AND w.worker=holder AND w.project=target AND w.revision=revision_id
      AND w.state='running' AND NOT w.cancellation AND NOT w.documentation_only
      AND btrim(w.execution)<>'' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing active analytical claim'; END IF;
 END $$;
${openReader('CREATE')} BEGIN
   PERFORM FROM arcnexus_analytics.reader_claim(claim,holder,target,revision_id) c
    WHERE c.version=expected AND (task IS NULL OR c.execution=task);
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed analytical claim'; END IF;
   RETURN QUERY SELECT * FROM arcnexus_analytics.allocate_reader(target,task,resources,claim);
 END $$;
 CREATE FUNCTION arcnexus_analytics.close_reader(claim uuid,login text) RETURNS void
 LANGUAGE sql STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp
 RETURN arcnexus_analytics.retire_reader(login,claim);`;

const cleanup = `
 CREATE FUNCTION arcnexus_analytics.end_readers() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 DECLARE login text;
 BEGIN
   FOR login IN SELECT r.rolname FROM arcnexus_analytics.principals p
     JOIN pg_roles r ON r.oid=p.role_id WHERE p.receipt=OLD.id
   LOOP
     PERFORM arcnexus_analytics.retire_reader(login,OLD.id);
   END LOOP;
   RETURN NULL;
 END $$;
 CREATE TRIGGER end_readers AFTER UPDATE ON arcnexus_coordination.workflow_requests
 FOR EACH ROW WHEN (OLD.state='running' AND
   (NEW.state<>'running' OR NEW.cancellation OR
    ROW(OLD.worker,OLD.revision,OLD.execution,OLD.project,OLD.principal)
    IS DISTINCT FROM ROW(NEW.worker,NEW.revision,NEW.execution,NEW.project,NEW.principal)))
 EXECUTE FUNCTION arcnexus_analytics.end_readers();`;

/** Reconcile reader access in the transaction that relinquishes the workflow claim. */
export const analystLeaseMigration = {
  id: 'database/analyst-leases',
  sql: `
 ALTER TABLE arcnexus_analytics.principals ADD COLUMN receipt uuid
   REFERENCES arcnexus_coordination.workflow_requests(id);
 ${allocate('CREATE', originalScope)}
 ${retire}
 ${claim}
 ${cleanup}
 ${restrictReaders}`,
};

export const executionRelations = Object.freeze(['execution_history', 'execution_evidence']);
const scoped = `ARRAY[${executionRelations.map((name) => "'" + name + "'").join(',')}]`;
const evidenceScope = `
   IF resources IS NULL OR cardinality(resources)=0 OR
      (task IS NULL AND resources && ${scoped}) OR
      (task IS NOT NULL AND (btrim(task)='' OR NOT resources <@ ${scoped})) THEN
     RAISE EXCEPTION 'Execution relations require a dedicated execution-scoped login';
   END IF;`;

/** Preserve exact binary diagnostics while making retained text readable through SQL. */
export const executionEvidenceMigration = {
  id: 'database/execution-evidence',
  sql: `
${evidenceView('CREATE', 'arcnexus_analytics.identity')} COMMENT ON VIEW arcnexus_analytics.execution_evidence IS
   'Retained artifacts of the assigned execution across resumed runs';
 COMMENT ON COLUMN arcnexus_analytics.execution_evidence.content IS
   'Complete original text or base64 of the original binary artifact as indicated by encoding';
 ${allocate('CREATE OR REPLACE', evidenceScope)}
 ${restrictReaders}`,
};

function openReader(verb: string) {
  return ` ${verb} FUNCTION arcnexus_analytics.open_reader(
  claim uuid,holder text,target text,revision_id text,expected bigint,task text,resources text[]
 ) RETURNS TABLE("user" text,password text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
`;
}
function evidenceView(verb: string, scope: string) {
  return ` ${verb} VIEW arcnexus_analytics.execution_evidence WITH (security_barrier) AS
   SELECT a.execution,a.reference,a.digest,
     CASE WHEN a.text_content THEN 'utf8' ELSE 'base64' END AS encoding,
     CASE WHEN a.text_content THEN convert_from(a.contents,'UTF8')
          ELSE encode(a.contents,'base64') END AS content
   FROM arcnexus_analytics.evidence a JOIN ${scope} USING (execution);
`;
}

const reviewScope = `(
 SELECT execution FROM arcnexus_analytics.identity
 UNION SELECT r.task_id FROM arcnexus_analytics.principals p
 JOIN arcnexus_coordination.runs r ON r.project=p.project AND r.request_id=p.receipt AND r.id=p.review_run
 JOIN arcnexus_coordination.runs parent ON parent.id=r.parent_id AND parent.project=p.project
 WHERE p.role_id=session_user::regrole::oid AND r.active=1 AND parent.active=1
 AND parent.request_id=p.receipt AND parent.task_id=p.execution
) permitted`;

/** An attached review can see its delivery and the original approval until the writer closes. */
export const reviewEvidenceMigration = {
  id: 'database/review-evidence',
  sql: `
 ALTER TABLE arcnexus_analytics.principals ADD COLUMN review_run bigint;
${openReader('CREATE OR REPLACE')} DECLARE root text; delivery bigint;
 BEGIN
   SELECT c.execution INTO root FROM arcnexus_analytics.reader_claim(claim,holder,target,revision_id) c
   WHERE c.version=expected;
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed analytical claim'; END IF;
   IF task IS NOT NULL AND task<>root THEN
     SELECT r.id INTO STRICT delivery FROM arcnexus_coordination.runs r
     JOIN arcnexus_coordination.runs parent ON parent.project=r.project AND parent.id=r.parent_id
     WHERE r.project=target AND r.request_id=claim AND r.task_id=task AND r.active=1
       AND parent.task_id=root AND parent.active=1 AND parent.parent_id IS NULL
       AND parent.request_id=claim AND resources=ARRAY['execution_evidence'];
   END IF;
   SELECT a."user",a.password INTO STRICT "user",password FROM arcnexus_analytics.allocate_reader(
     target,CASE WHEN task IS NOT NULL THEN root END,resources,claim) a;
   IF delivery IS NOT NULL THEN
     UPDATE arcnexus_analytics.principals SET review_run=delivery WHERE role_id="user"::regrole::oid;
   END IF;
   RETURN NEXT;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'Missing unique delivery claim';
 END $$;
${evidenceView('CREATE OR REPLACE', reviewScope)}`,
};
