const channel = 'arcnexus_journal_events';

export const coordinationMigration = {
  id: 'coordination/initial',
  sql: `
    CREATE SCHEMA arcnexus_coordination;
    CREATE TABLE arcnexus_coordination.runs (
      project text NOT NULL, id bigint NOT NULL, goal_id text NOT NULL,
      task_id text, goal text NOT NULL, active integer NOT NULL CHECK (active IN (0, 1)),
      lease text, parent_id bigint,
      PRIMARY KEY (project, id),
      FOREIGN KEY (project, parent_id) REFERENCES arcnexus_coordination.runs (project, id)
        DEFERRABLE INITIALLY DEFERRED
    );
    CREATE TABLE arcnexus_coordination.rounds (
      project text NOT NULL, id bigint NOT NULL, inventory text NOT NULL,
      finished integer NOT NULL, namespace text NOT NULL,
      PRIMARY KEY (project, id)
    );
    CREATE TABLE arcnexus_coordination.events (
      project text NOT NULL, id bigint NOT NULL, run bigint NOT NULL,
      content text NOT NULL, recorded_at text,
      PRIMARY KEY (project, id),
      FOREIGN KEY (project, run) REFERENCES arcnexus_coordination.runs (project, id)
    );
    CREATE TABLE arcnexus_coordination.sqlite_imports (
      project text PRIMARY KEY, digest text NOT NULL
    );
  `,
};

export const journalNotificationMigration = {
  id: 'coordination/journal-notifications',
  sql: `
    CREATE FUNCTION arcnexus_coordination.notify_events() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog
    AS $$
    BEGIN
      PERFORM pg_notify('${channel}', encode(sha256(convert_to(project, 'UTF8')), 'hex'))
      FROM (SELECT DISTINCT project FROM inserted) affected;
      RETURN NULL;
    END
    $$;
    CREATE TRIGGER notify_events AFTER INSERT ON arcnexus_coordination.events
    REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT
    EXECUTE FUNCTION arcnexus_coordination.notify_events();
  `,
};

export const hostedCoordinationMigration = {
  id: 'coordination/hosted-writer',
  sql: `
    CREATE TABLE arcnexus_coordination.hosted_deployment (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      identity uuid NOT NULL DEFAULT gen_random_uuid()
    );
    INSERT INTO arcnexus_coordination.hosted_deployment DEFAULT VALUES;
    CREATE TABLE arcnexus_coordination.hosted_projects (
      project text PRIMARY KEY REFERENCES arcnexus_coordination.sqlite_imports(project),
      digest text NOT NULL,
      receipt jsonb NOT NULL
    );
    CREATE UNIQUE INDEX hosted_root ON arcnexus_coordination.runs (project)
      WHERE active = 1 AND parent_id IS NULL;
    CREATE UNIQUE INDEX hosted_child ON arcnexus_coordination.runs (project, parent_id)
      WHERE active = 1 AND parent_id IS NOT NULL;
  `,
};

export const hostSessionMigration = {
  id: 'coordination/host-session',
  sql: `
    CREATE FUNCTION arcnexus_coordination.json_extract(content text, path text) RETURNS text
    LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
    RETURN jsonb_path_query_first(content::jsonb, path::jsonpath) #>> '{}';
    CREATE FUNCTION arcnexus_coordination.json_type(content text, path text) RETURNS text
    LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
    RETURN (
      SELECT CASE jsonb_typeof(v)
        WHEN 'string' THEN 'text'
        WHEN 'boolean' THEN v #>> '{}'
        ELSE jsonb_typeof(v)
      END FROM jsonb_path_query_first(content::jsonb, path::jsonpath) AS v
    );
    CREATE FUNCTION arcnexus_coordination.assign_sequence() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      IF NEW.id IS NULL THEN
        EXECUTE format('SELECT COALESCE(MAX(id),0)+1 FROM arcnexus_coordination.%I WHERE project=$1', TG_TABLE_NAME)
          INTO NEW.id USING NEW.project;
      END IF;
      RETURN NEW;
    END
    $$;
    ALTER TABLE arcnexus_coordination.runs ALTER project SET DEFAULT current_setting('arcnexus.project', true);
    ALTER TABLE arcnexus_coordination.rounds ALTER project SET DEFAULT current_setting('arcnexus.project', true),
      ALTER finished SET DEFAULT 0;
    ALTER TABLE arcnexus_coordination.events ALTER project SET DEFAULT current_setting('arcnexus.project', true);
    CREATE TRIGGER assign_sequence BEFORE INSERT ON arcnexus_coordination.runs
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.assign_sequence();
    CREATE TRIGGER assign_sequence BEFORE INSERT ON arcnexus_coordination.rounds
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.assign_sequence();
    CREATE TRIGGER assign_sequence BEFORE INSERT ON arcnexus_coordination.events
      FOR EACH ROW EXECUTE FUNCTION arcnexus_coordination.assign_sequence();
  `,
};

/** Store immutable run artifacts independently of the worker's filesystem. */
export const evidenceArtifactsMigration = {
  id: 'coordination/evidence-artifacts',
  sql: `
    CREATE TABLE arcnexus_coordination.artifacts (
      project text NOT NULL,
      reference text NOT NULL,
      execution text NOT NULL,
      digest text NOT NULL,
      contents bytea NOT NULL,
      text_content boolean NOT NULL,
      PRIMARY KEY (project, reference)
    );
  `,
};

/** Preserve full-text matching and search oversized records without dropping their contents. */
export const historySearchMigration = {
  id: 'coordination/history-search',
  sql: `
    CREATE FUNCTION arcnexus_coordination.history_matches(document text, query text)
    RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT AS $$
    BEGIN
      RETURN to_tsvector('simple', document) @@ websearch_to_tsquery('simple', query);
    EXCEPTION WHEN program_limit_exceeded THEN
      RETURN strpos(lower(document), lower(query)) > 0;
    END;
    $$;
  `,
};

/** Match the Host's exact membership lookup without indexing unrelated journal payloads. */
export const artifactLookupMigration = {
  id: 'coordination/artifact-lookup',
  sql: `
    CREATE INDEX journal_artifacts ON arcnexus_coordination.events
    USING hash (arcnexus_coordination.json_extract(content, '$.artifact'))
    WHERE arcnexus_coordination.json_extract(content, '$.artifact') IS NOT NULL;
  `,
};
