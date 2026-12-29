import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const ALEMBIC = `<pre style="margin:0;background:var(--code);border:1px solid var(--rule);border-radius:10px;padding:10px 12px;font:12.5px/1.5 'IBM Plex Mono',monospace;white-space:pre-wrap"># versions/2026_12_28_add_status_norm.py   (expand step)
revision = "a1b2c3"; down_revision = "9f8e7d"

def upgrade():
    op.execute("SET lock_timeout = '2s'")
    op.add_column("patients", sa.Column("status_norm", sa.Text(), nullable=True))
    with op.get_context().autocommit_block():          # CONCURRENTLY can't run in a transaction
        op.create_index("ix_patients_status_norm", "patients", ["status_norm"],
                        postgresql_concurrently=True)

def downgrade():
    with op.get_context().autocommit_block():
        op.drop_index("ix_patients_status_norm", table_name="patients",
                      postgresql_concurrently=True)
    op.drop_column("patients", "status_norm")

# backfill: a separate job, in batches, not in the migration
# contract: a later revision, after every reader uses status_norm</pre>`;

export const P9 = [
{
  id: 'm38', n: '38', phase: 9, title: 'Functions, triggers and generated columns', mins: 45,
  sub: 'Code inside the database: functions and procedures, volatility, triggers of every kind, and generated columns.',
  learn: ['SQL functions', 'PL/pgSQL', 'Stored procedures', 'Volatility: IMMUTABLE, STABLE, VOLATILE', 'Parallel safety', 'BEFORE and AFTER triggers', 'INSTEAD OF triggers', 'Row vs statement triggers', 'UPDATE OF triggers', 'Transition tables', 'Trigger recursion', 'Trigger overhead', 'Generated columns', 'Stored vs virtual generated columns', 'Generated columns vs triggers', 'Expression indexes vs generated columns'],
  setup: trial({ patients: 2000 }) + `
CREATE TABLE audit (at timestamptz DEFAULT clock_timestamp(), tbl text, op text, rows int, detail text);`,
  steps: [
    topics([
      ['SQL functions', 'LANGUAGE sql: a query with parameters. Simple ones can be inlined into the calling query, so the planner sees through them.'],
      ['PL/pgSQL', 'Postgres\'s procedural language: variables, IF, loops, exceptions. Used for triggers and logic that needs control flow.'],
      ['Procedures', 'CREATE PROCEDURE, run with CALL. Unlike functions, they can COMMIT inside, which makes them right for batch jobs that commit every N rows.'],
      ['Volatility', 'IMMUTABLE: same inputs, same output forever (lower()); required for expression indexes and generated columns. STABLE: same within one statement (now()). VOLATILE: can change every call (random(), anything that writes). Wrong labels give wrong results or block optimizations.'],
      ['Parallel safety', 'PARALLEL SAFE functions can run in parallel workers; UNSAFE ones (the default for new functions) force the whole query to run without parallelism.'],
      ['BEFORE and AFTER triggers', 'BEFORE row triggers can change NEW or skip the row (return NULL): for normalizing input. AFTER triggers see the final row: for audit, sync and notifications.'],
      ['INSTEAD OF triggers', 'On views: run your code instead of the INSERT, UPDATE or DELETE, making a complex view writable.'],
      ['Row vs statement level', 'FOR EACH ROW runs per row; FOR EACH STATEMENT once per statement, even if it touched no rows.'],
      ['UPDATE OF', 'AFTER UPDATE OF status ON patients fires only when the statement\'s SET list includes status. Saves work on unrelated updates.'],
      ['Transition tables', 'REFERENCING NEW TABLE AS new_rows (and OLD TABLE) give a statement-level trigger all affected rows at once, so it can process them in one set-based query.'],
      ['Trigger recursion', 'A trigger that updates its own table fires itself again. Guard with pg_trigger_depth(), a WHEN condition or UPDATE OF.'],
      ['Trigger overhead', 'A row trigger runs a function call per row, typically adding 10 to 100 % to bulk writes. Statement triggers with transition tables are much cheaper for bulk.'],
      ['Generated columns', 'GENERATED ALWAYS AS (expression): a column computed from others in the same row. You can\'t write to it.'],
      ['Stored vs virtual', 'STORED computes on write and keeps the value on disk; it can be indexed. VIRTUAL (PG 18+, and the default there) computes on read and takes no space, but can\'t be indexed yet. Aurora versions before 18 have STORED only.'],
      ['Generated columns vs triggers', 'For a value derived from the same row, a generated column is simpler, can\'t drift and is fast. Triggers can read other tables and do more, at a higher cost.'],
      ['Expression index vs generated column', 'Both make lower(email) searchable. An expression index stores the value only in the index, and queries must repeat the exact expression; a stored generated column can be selected, indexed, and queried by name.'],
    ], data(`SELECT proname, prokind, provolatile, proparallel, (SELECT lanname FROM pg_language l WHERE l.oid = prolang) AS lang FROM pg_proc WHERE proname IN ('lower', 'now', 'random', 'clock_timestamp', 'length', 'to_tsvector', 'gen_random_uuid') ORDER BY 1, 2`, 'Built-in functions: kind, volatility (i/s/v), parallel safety (s/r/u)')),
    { kind: 'try', title: 'Functions, volatility and indexes', short: 'Volatility',
      scene: data(`SELECT proname, provolatile, proparallel FROM pg_proc WHERE pronamespace = current_schema()::regnamespace ORDER BY 1`, 'Functions in this schema'),
      text: `<p>An expression index needs an IMMUTABLE function. Mark a normalizing function IMMUTABLE and index it. A function that uses now() is not immutable, and the last statement shows Postgres refusing to index it.</p>`,
      sql: `CREATE FUNCTION norm_status(s text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN lower(replace(coalesce(s, ''), '-', '_'));
CREATE INDEX p_norm ON patients (norm_status(status));
SELECT norm_status('Active-Enrollment') AS normalized;
CREATE FUNCTION days_since(t timestamptz) RETURNS int LANGUAGE sql STABLE RETURN (now()::date - t::date);
CREATE INDEX p_age ON patients (days_since(created_at));`,
      err: true,
      insight: `Lying about volatility is dangerous: mark a function IMMUTABLE when it isn't, and indexes built with it can hold stale values that queries then trust.` },
    { kind: 'try', title: 'A procedure that commits in batches', short: 'Procedures',
      scene: data(`SELECT count(*) FILTER (WHERE status = 'unknown') AS fixed, count(*) FILTER (WHERE status IS NULL) AS still_null FROM patients`, 'Progress of the backfill'),
      text: `<p>A procedure can COMMIT between batches, so a long backfill doesn't hold one huge transaction (and its locks and snapshot) open. Module 41 uses this for safe migrations.</p>`,
      sql: `CREATE PROCEDURE fill_unknown(batch int) LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  LOOP
    UPDATE patients SET status = 'unknown' WHERE id IN (SELECT id FROM patients WHERE status IS NULL LIMIT batch);
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO audit (tbl, op, rows, detail) VALUES ('patients', 'backfill', n, 'batch');
    COMMIT;
    EXIT WHEN n < batch;
  END LOOP;
END $$;
CALL fill_unknown(15);
SELECT op, rows FROM audit WHERE op = 'backfill' ORDER BY at;` },
    { kind: 'try', title: 'BEFORE, AFTER and UPDATE OF', short: 'Row triggers',
      scene: data(`SELECT * FROM audit WHERE op <> 'backfill' ORDER BY at DESC LIMIT 8`, 'audit (latest first)'),
      text: `<p>A BEFORE trigger cleans the status on the way in, so every writer stores one spelling. An AFTER UPDATE OF status trigger records status changes, and ignores updates that don't touch status.</p>`,
      sql: `CREATE FUNCTION clean_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.status := norm_status(NEW.status); RETURN NEW; END $$;
CREATE TRIGGER patients_clean BEFORE INSERT OR UPDATE OF status ON patients FOR EACH ROW EXECUTE FUNCTION clean_status();
CREATE FUNCTION log_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO audit (tbl, op, rows, detail) VALUES (TG_TABLE_NAME, TG_OP, 1, OLD.status || ' -> ' || NEW.status); RETURN NULL; END $$;
CREATE TRIGGER patients_log AFTER UPDATE OF status ON patients FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION log_status();
UPDATE patients SET status = 'Active-Enrollment' WHERE id = 1;
UPDATE patients SET last_name = 'Rao' WHERE id = 1;
SELECT id, status FROM patients WHERE id = 1;` },
    { kind: 'try', title: 'Statement triggers with transition tables', short: 'Transition tables',
      scene: data(`SELECT * FROM audit WHERE op = 'UPDATE-stmt' ORDER BY at DESC LIMIT 5`, 'One audit row per statement'),
      text: `<p>A statement-level trigger sees all changed rows at once through a transition table, so a bulk update of 500 rows writes one audit row instead of 500.</p>`,
      sql: `CREATE FUNCTION log_bulk() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO audit (tbl, op, rows, detail) SELECT TG_TABLE_NAME, 'UPDATE-stmt', count(*), 'sites ' || string_agg(DISTINCT site_id::text, ',') FROM new_rows; RETURN NULL; END $$;
CREATE TRIGGER patients_bulk AFTER UPDATE ON patients REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION log_bulk();
UPDATE patients SET first_name = upper(first_name) WHERE site_id IN (1, 2);
SELECT op, rows, detail FROM audit WHERE op = 'UPDATE-stmt';` },
    { kind: 'try', title: 'Trigger overhead and recursion', short: 'Overhead',
      scene: data(`SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgrelid = 'patients'::regclass AND NOT tgisinternal ORDER BY 1`, 'Triggers on patients'),
      text: `<p>Measure a bulk update with the row triggers on and off. Then see pg_trigger_depth(), which a trigger checks to avoid firing itself in a loop.</p>`,
      sql: `SELECT 'with triggers' AS run, median_ms FROM bench($$UPDATE patients SET status = 'screening' WHERE id <= 500$$, 5);
ALTER TABLE patients DISABLE TRIGGER USER;
SELECT 'without triggers' AS run, median_ms FROM bench($$UPDATE patients SET status = 'screening' WHERE id <= 500$$, 5);
ALTER TABLE patients ENABLE TRIGGER USER;
SELECT pg_trigger_depth() AS depth_outside_any_trigger;`,
      insight: `In a trigger that updates its own table, start with IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF; or use a WHEN clause, so its own update doesn't trigger it again.` },
    { kind: 'try', title: 'Generated columns: stored and virtual', short: 'Generated',
      scene: data(`SELECT attname, attgenerated, format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'contacts'::regclass AND attnum > 0 ORDER BY attnum`, 'contacts: attgenerated s = stored, v = virtual'),
      text: `<p>Two derived columns: a stored search key (indexable) and a virtual display name (computed when read, no storage). PG 18 made VIRTUAL the default when you write neither word.</p>`,
      sql: `CREATE TABLE contacts (id int PRIMARY KEY, first_name text, last_name text, email text,
  email_norm text GENERATED ALWAYS AS (lower(trim(email))) STORED,
  display_name text GENERATED ALWAYS AS (first_name || ' ' || last_name) VIRTUAL);
CREATE INDEX contacts_email_norm ON contacts (email_norm);
INSERT INTO contacts (id, first_name, last_name, email) VALUES (1, 'Asha', 'Rao', '  Asha.Rao@Example.ORG ');
SELECT id, email_norm, display_name, pg_column_size(contacts.*) AS row_bytes FROM contacts;
UPDATE contacts SET email_norm = 'x';`,
      err: true,
      insight: `The UPDATE fails: generated columns can't be written. That is their strength over triggers: the value can never drift from its definition.` },
    check([
      { q: 'CREATE INDEX ON t (my_func(col)) fails with "functions in index expression must be marked IMMUTABLE". What should you check first?', o: ['Disk space', 'Whether my_func really always returns the same output for the same input; only then mark it IMMUTABLE', 'Add PARALLEL SAFE', 'Use a trigger'], a: 1, why: 'Index values must not change unless the row does.' },
      { q: 'You need audit rows for bulk updates of 100,000 rows. Row or statement trigger?', o: ['Row trigger: one insert per row', 'Statement trigger with a transition table: one set-based insert', 'Either, same cost', 'A rule'], a: 1, why: 'Set-based work per statement avoids 100,000 function calls.' },
      { q: 'A derived search value comes from columns of the same row. Simplest reliable design?', o: ['An AFTER trigger', 'A STORED generated column with an index', 'Compute it in the app', 'A materialized view'], a: 1, why: 'It can\'t drift, needs no code and is indexable.' },
    ]),
    teach('Explain when you\'d use a stored generated column, an expression index or a trigger to keep a normalized patient status, and what volatility has to do with it.'),
  ]
},
{
  id: 'm39', n: '39', phase: 9, title: 'Views and derived data', mins: 40,
  sub: 'Views, materialized views and denormalized tables, and how to keep derived data in step.',
  learn: ['Regular views', 'Materialized views', 'Refreshing materialized views', 'REFRESH MATERIALIZED VIEW CONCURRENTLY', 'Denormalized search tables', 'Precomputed aggregates', 'Application-managed sync', 'Trigger-managed sync', 'Incremental refresh', 'Change Data Capture', 'Eventual consistency', 'Reconciliation jobs', 'Bidirectional sync', 'Preventing sync loops'],
  setup: trial({ patients: 5000 }),
  steps: [
    topics([
      ['Regular views', 'A stored query. Querying the view expands it into the underlying query at rewrite time, so it always shows current data and costs what the query costs.'],
      ['Materialized views', 'A stored query and its stored result, a real table on disk. Fast to read, stale until refreshed.'],
      ['REFRESH', 'REFRESH MATERIALIZED VIEW recomputes the whole result and takes an ACCESS EXCLUSIVE lock: readers wait while it runs.'],
      ['REFRESH ... CONCURRENTLY', 'Builds the new result alongside and applies the differences, so readers keep reading. Needs a unique index on the materialized view and takes longer.'],
      ['Denormalized search tables', 'A table shaped for one read path, such as patient_search with the patient\'s name, site, study and status in one row with the right indexes. Fast searches without joins, at the cost of keeping it in step.'],
      ['Precomputed aggregates', 'Counts or sums kept in their own table and updated as rows change, so dashboards don\'t scan millions of rows.'],
      ['Application-managed sync', 'The app writes both the source and the derived table in one transaction. Simple, but every writer must remember to do it.'],
      ['Trigger-managed sync', 'Triggers on the source update the derived table in the same transaction. Every writer is covered, at a cost on every write.'],
      ['Incremental refresh', 'Process only what changed since the last run, tracked by an updated_at watermark or a change log, instead of rebuilding everything.'],
      ['Change Data Capture (CDC)', 'Reading changes from the WAL through logical decoding (wal_level = logical, a replication slot, tools like Debezium or AWS DMS) to feed other systems, with no triggers.'],
      ['Eventual consistency', 'The derived copy lags the source by seconds or minutes. Fine for search and analytics, if everyone knows it.'],
      ['Reconciliation jobs', 'A periodic check that compares source and copy (EXCEPT both ways, or counts and checksums per key range) and repairs drift.'],
      ['Bidirectional sync', 'Two copies that both accept writes. Needs conflict rules (last writer wins, per-field ownership) and is far harder than one-way sync.'],
      ['Preventing sync loops', 'A change applied by the sync must not be synced back. Tag the writer (an origin column or application_name) and skip changes you made yourself. Don\'t use session_replication_role = replica for this: it switches off normal triggers and all foreign key checks.'],
    ], html(table(['Approach', 'Freshness', 'Read cost', 'Write cost'], [['View', 'Always current', 'The full query, every time', 'None'], ['Materialized view', 'As of the last refresh', 'A table scan or index lookup', 'Refresh cost, all at once'], ['Trigger-synced table', 'Current (same transaction)', 'Cheap, indexed for the read', 'Extra work on every write'], ['CDC / async job', 'Seconds to minutes behind', 'Cheap', 'Little on the source']]))),
    { kind: 'try', title: 'A view is just its query', short: 'Views',
      scene: { type: 'plan', caption: 'No "view" node: the planner sees the underlying join and pushes the filter in.' },
      text: `<p>Querying the view runs the join underneath. Filters on the view are pushed into the base tables, so a view costs no more than writing the query by hand.</p>`,
      sql: `CREATE VIEW patient_overview AS
SELECT p.id, p.first_name, p.last_name, p.status, s.name AS site, s.region, st.code AS study
FROM patients p JOIN sites s ON s.id = p.site_id JOIN studies st ON st.id = p.study_id;
SELECT * FROM patient_overview WHERE id = 42;` },
    { kind: 'try', title: 'Materialized views and refresh', short: 'Materialized',
      scene: data(`SELECT * FROM site_counts ORDER BY site_id LIMIT 8`, 'site_counts (materialized)'),
      text: `<p>The materialized view stores the counts. New patients don't appear until a refresh. CONCURRENTLY needs a unique index, and lets readers continue during the refresh.</p>`,
      sql: `CREATE MATERIALIZED VIEW site_counts AS SELECT site_id, count(*) AS patients FROM patients GROUP BY site_id;
CREATE UNIQUE INDEX ON site_counts (site_id);
INSERT INTO patients (id, site_id, study_id, first_name, last_name, created_at) SELECT 9000 + g, 1, 1, 'New', 'Patient', now() FROM generate_series(1, 25) g;
SELECT patients AS before_refresh FROM site_counts WHERE site_id = 1;
REFRESH MATERIALIZED VIEW CONCURRENTLY site_counts;
SELECT patients AS after_refresh FROM site_counts WHERE site_id = 1;` },
    { kind: 'try', title: 'A trigger-synced search table', short: 'Search table',
      scene: data(`SELECT * FROM patient_search ORDER BY patient_id LIMIT 6`, 'patient_search'),
      text: `<p>patient_search holds one row per patient, already joined and normalized, with indexes for the search path. AFTER triggers on patients keep it in step in the same transaction.</p>`,
      sql: `CREATE TABLE patient_search (patient_id bigint PRIMARY KEY, full_name text NOT NULL, email_norm text, site text, region text, status_norm text);
CREATE INDEX ps_name_trgm ON patient_search USING gin (full_name gin_trgm_ops);
CREATE INDEX ps_region_status ON patient_search (region, status_norm);
CREATE FUNCTION sync_patient_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN DELETE FROM patient_search WHERE patient_id = OLD.id; RETURN NULL; END IF;
  INSERT INTO patient_search
  SELECT NEW.id, lower(NEW.first_name || ' ' || NEW.last_name), lower(NEW.email), s.name, s.region, lower(replace(coalesce(NEW.status, ''), '-', '_'))
  FROM sites s WHERE s.id = NEW.site_id
  ON CONFLICT (patient_id) DO UPDATE SET full_name = EXCLUDED.full_name, email_norm = EXCLUDED.email_norm, site = EXCLUDED.site, region = EXCLUDED.region, status_norm = EXCLUDED.status_norm;
  RETURN NULL;
END $$;
CREATE TRIGGER patients_to_search AFTER INSERT OR UPDATE OR DELETE ON patients FOR EACH ROW EXECUTE FUNCTION sync_patient_search();
INSERT INTO patient_search SELECT p.id, lower(p.first_name || ' ' || p.last_name), lower(p.email), s.name, s.region, lower(replace(coalesce(p.status, ''), '-', '_')) FROM patients p JOIN sites s ON s.id = p.site_id;
UPDATE patients SET last_name = 'Venkatesan' WHERE id = 1;
SELECT patient_id, full_name FROM patient_search WHERE full_name LIKE '%venkat%';`,
      insight: `The trigger reads sites too, so renaming a site must also update patient_search: a trigger on sites, or a scheduled job. Every source table of a denormalized row needs a path to keep it current.` },
    { kind: 'try', title: 'Reconcile the copy with the source', short: 'Reconciliation',
      scene: data(`WITH source AS (SELECT p.id, lower(p.first_name || ' ' || p.last_name), lower(p.email), s.name, s.region, lower(replace(coalesce(p.status, ''), '-', '_')) FROM patients p JOIN sites s ON s.id = p.site_id) SELECT 'missing or different in copy' AS problem, count(*) FROM (SELECT * FROM source EXCEPT SELECT * FROM patient_search) x UNION ALL SELECT 'extra or different in copy', count(*) FROM (SELECT * FROM patient_search EXCEPT SELECT * FROM source) y`, 'Drift between patients and patient_search'),
      text: `<p>Simulate drift: three writes that bypassed the trigger. One row is different, one is missing from the copy and one is left over in it. Comparing all columns in both directions finds all three; the repair deletes the leftovers and upserts the rest. Run it on a schedule and alert when it finds anything.</p>`,
      sql: `ALTER TABLE patients DISABLE TRIGGER patients_to_search;
UPDATE patients SET first_name = 'Ravindra' WHERE id = 2;
DELETE FROM patient_search WHERE patient_id = 3;
INSERT INTO patient_search (patient_id, full_name) VALUES (999999, 'left over');
ALTER TABLE patients ENABLE TRIGGER patients_to_search;
-- the one definition of what the copy should contain
CREATE VIEW search_source AS SELECT p.id AS patient_id, lower(p.first_name || ' ' || p.last_name) AS full_name, lower(p.email) AS email_norm, s.name AS site, s.region, lower(replace(coalesce(p.status, ''), '-', '_')) AS status_norm FROM patients p JOIN sites s ON s.id = p.site_id;
(SELECT 'should be' AS side, * FROM (SELECT * FROM search_source EXCEPT SELECT * FROM patient_search) a)
UNION ALL (SELECT 'copy has', * FROM (SELECT * FROM patient_search EXCEPT SELECT * FROM search_source) b) ORDER BY patient_id, side;
BEGIN;
DELETE FROM patient_search c WHERE NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = c.patient_id);
INSERT INTO patient_search SELECT * FROM (SELECT * FROM search_source EXCEPT SELECT * FROM patient_search) d
ON CONFLICT (patient_id) DO UPDATE SET full_name = EXCLUDED.full_name, email_norm = EXCLUDED.email_norm, site = EXCLUDED.site, region = EXCLUDED.region, status_norm = EXCLUDED.status_norm
RETURNING patient_id, full_name;
COMMIT;`,
      insight: `The repair changes only the rows that drifted. In production, compare in key ranges (id BETWEEN ...) to keep each check cheap.` },
    { kind: 'try', title: 'Incremental refresh and sync loops', short: 'Incremental',
      scene: data(`SELECT * FROM sync_state`, 'sync_state: the watermark'),
      text: `<p>An incremental job processes only rows changed since its watermark, then moves the watermark forward in the same transaction. now() stays the same for a whole transaction, so the read and the new watermark use exactly the same cutoff. Tagging rows with the writer that made the change prevents a two-way sync from echoing its own writes back.</p>`,
      sql: `ALTER TABLE patients ADD COLUMN updated_at timestamptz NOT NULL DEFAULT '2025-01-01 00:00+00', ADD COLUMN updated_by text NOT NULL DEFAULT 'app';
ALTER TABLE patients ALTER COLUMN updated_at SET DEFAULT now();
CREATE TABLE sync_state (job text PRIMARY KEY, watermark timestamptz NOT NULL);
INSERT INTO sync_state VALUES ('to_crm', now() - interval '1 hour');
UPDATE patients SET status = 'screening', updated_at = now(), updated_by = 'app' WHERE id IN (5, 6);
UPDATE patients SET status = 'completed', updated_at = now(), updated_by = 'crm_sync' WHERE id = 7;
BEGIN;
SELECT id, status, updated_by FROM patients
WHERE updated_at > (SELECT watermark FROM sync_state WHERE job = 'to_crm') AND updated_at <= now() AND updated_by <> 'crm_sync'
ORDER BY updated_at, id;
UPDATE sync_state SET watermark = now() WHERE job = 'to_crm';
COMMIT;`,
      insight: `A timestamp watermark can miss rows committed late with an earlier timestamp. Overlap the window a little and make the sync idempotent, or use CDC from the WAL, which sees commits in order.` },
    check([
      { q: 'A dashboard reads a materialized view that is refreshed every 5 minutes with plain REFRESH. What do users see during the refresh?', o: ['Old data', 'They wait: plain REFRESH holds an ACCESS EXCLUSIVE lock', 'Errors', 'Partial data'], a: 1, why: 'Use CONCURRENTLY (with a unique index) to keep reads flowing.' },
      { q: 'patient_search is kept in step by a trigger on patients. A site is renamed. What happens?', o: ['patient_search updates itself', 'It stays stale unless sites has its own sync path', 'The rename fails', 'The trigger fires'], a: 1, why: 'Every source table of a denormalized row needs a sync path.' },
      { q: 'Two systems sync patient changes to each other and updates bounce back and forth forever. Fix?', o: ['Faster sync', 'Tag each change with its origin and skip applying or sending back your own changes', 'Bigger batches', 'Disable triggers'], a: 1, why: 'Loop prevention needs to know who made each change.' },
    ]),
    teach('Explain how you\'d design and keep a patient_search table correct: what writes to it, in which transaction, how you\'d detect drift, and what you\'d tell users about freshness.'),
  ]
},
{
  id: 'm40', n: '40', phase: 9, title: 'Table partitioning', mins: 40,
  sub: 'Splitting one big table into many: pruning, partition-wise plans, indexes and maintenance.',
  learn: ['Declarative partitioning', 'Range partitioning', 'List partitioning', 'Hash partitioning', 'Partition pruning', 'Runtime partition pruning', 'Partition-wise joins', 'Partition-wise aggregation', 'Partitioned indexes', 'Default partitions', 'Attaching and detaching partitions', 'Partition maintenance', 'Unique constraint limits', 'Partitioning vs indexing', 'Partitioning vs sharding'],
  setup: `CREATE TABLE appts (id bigint NOT NULL, patient_id bigint NOT NULL, at timestamptz NOT NULL, kind text NOT NULL) PARTITION BY RANGE (at);
CREATE TABLE appts_2025_01 PARTITION OF appts FOR VALUES FROM ('2025-01-01 00:00+00') TO ('2025-02-01 00:00+00');
CREATE TABLE appts_2025_02 PARTITION OF appts FOR VALUES FROM ('2025-02-01 00:00+00') TO ('2025-03-01 00:00+00');
CREATE TABLE appts_2025_03 PARTITION OF appts FOR VALUES FROM ('2025-03-01 00:00+00') TO ('2025-04-01 00:00+00');
CREATE TABLE appts_default PARTITION OF appts DEFAULT;
INSERT INTO appts SELECT g, 1 + g % 5000, timestamptz '2025-01-01 00:00+00' + g * interval '2 minutes', (ARRAY['screening','baseline','follow-up'])[1 + g % 3] FROM generate_series(1, 60000) g;
CREATE INDEX ON appts (patient_id, at);
ANALYZE appts;`,
  steps: [
    topics([
      ['Declarative partitioning', 'CREATE TABLE ... PARTITION BY: the parent holds no rows; each row goes to exactly one partition, chosen by the partition key. Queries on the parent see all partitions.'],
      ['Range partitioning', 'Partitions cover ranges of the key, such as one per month of at. The natural choice for time-series data and retention.'],
      ['List partitioning', 'Partitions hold explicit values, such as one per region.'],
      ['Hash partitioning', 'Rows are spread by a hash of the key into N partitions, to split write load or size evenly when there is no natural range.'],
      ['Partition pruning', 'The planner skips partitions that can\'t match the WHERE clause. A query for March touches only the March partition.'],
      ['Runtime pruning', 'When the value is only known at execution (a parameter, a subquery, a join), pruning happens then. Plans show "Subplans Removed: n".'],
      ['Partition-wise join', 'Two tables partitioned the same way can be joined partition by partition (enable_partitionwise_join, off by default).'],
      ['Partition-wise aggregation', 'GROUP BY done per partition, then combined (enable_partitionwise_aggregate, off by default).'],
      ['Partitioned indexes', 'An index created on the parent is created on every partition, existing and future. Each partition\'s index is separate and smaller.'],
      ['Default partition', 'Catches rows that fit no other partition, so inserts don\'t fail. A big default partition slows attaching new partitions, which must scan it.'],
      ['Attach and detach', 'ATTACH PARTITION adds a ready-made table; DETACH PARTITION (CONCURRENTLY, PG 14+) removes one, which you can then archive or drop instantly. Dropping a month this way is far cheaper than DELETE.'],
      ['Maintenance', 'Create future partitions ahead of time (cron, pg_partman), detach or drop old ones, vacuum and analyze each partition; analyze the parent too for its statistics.'],
      ['Unique constraint limits', 'A primary key or unique constraint on a partitioned table must include the partition key, because uniqueness is enforced per partition.'],
      ['Partitioning vs indexing', 'Partitioning rarely makes a single lookup faster than a good index. It helps with retention, maintenance per piece, and queries that scan a recent slice.'],
      ['Partitioning vs sharding', 'Partitions live in one database on one server. Sharding spreads data over many servers (Citus, application-level shards), and brings distributed-query and transaction problems.'],
    ], data(`SELECT c.relname AS partition, pg_get_expr(c.relpartbound, c.oid) AS bounds, (SELECT count(*) FROM appts a WHERE a.tableoid = c.oid) AS rows FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'appts'::regclass ORDER BY 1`, 'Partitions of appts')),
    { kind: 'try', title: 'Pruning at plan time', short: 'Pruning',
      scene: { type: 'plan', caption: 'Only the March partition is scanned.' },
      text: `<p>The WHERE clause names a range inside March, so the planner prunes the other partitions before running anything.</p>`,
      sql: `SELECT count(*) FROM appts WHERE at >= timestamptz '2025-03-10 00:00+00' AND at < timestamptz '2025-03-11 00:00+00';` },
    { kind: 'try', title: 'Pruning at run time', short: 'Runtime pruning',
      scene: data(`SELECT 'run the step' AS hint`, 'The plan is in the results panel'),
      text: `<p>With a parameter, a generic plan can't know the month. It keeps all partitions in the plan and prunes when it runs: look for "Subplans Removed".</p>`,
      sql: `SET plan_cache_mode = force_generic_plan;
PREPARE day_count(timestamptz) AS SELECT count(*) FROM appts WHERE at >= $1 AND at < $1 + interval '1 day';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF) EXECUTE day_count('2025-02-14 00:00+00');
DEALLOCATE day_count;` },
    { kind: 'try', title: 'List and hash partitions, and unique keys', short: 'List and hash',
      scene: data(`SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) AS bounds FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent IN ('patients_by_region'::regclass, 'patients_by_hash'::regclass) ORDER BY 1`, 'List and hash partitions'),
      text: `<p>List partitions by region; hash partitions by id. The last statement tries a primary key without the partition key, which Postgres rejects.</p>`,
      sql: `CREATE TABLE patients_by_region (id bigint, region text NOT NULL, name text, PRIMARY KEY (id, region)) PARTITION BY LIST (region);
CREATE TABLE pr_us PARTITION OF patients_by_region FOR VALUES IN ('us-east', 'us-west');
CREATE TABLE pr_eu PARTITION OF patients_by_region FOR VALUES IN ('eu');
CREATE TABLE pr_apac PARTITION OF patients_by_region FOR VALUES IN ('apac');
CREATE TABLE patients_by_hash (id bigint PRIMARY KEY, name text) PARTITION BY HASH (id);
CREATE TABLE ph_0 PARTITION OF patients_by_hash FOR VALUES WITH (MODULUS 2, REMAINDER 0);
CREATE TABLE ph_1 PARTITION OF patients_by_hash FOR VALUES WITH (MODULUS 2, REMAINDER 1);
CREATE TABLE bad_pk (id bigint PRIMARY KEY, at timestamptz) PARTITION BY RANGE (at);`,
      err: true },
    { kind: 'try', title: 'Partition-wise aggregation', short: 'Partition-wise',
      scene: { type: 'plan', caption: 'A Partial HashAggregate under each partition, then a Finalize step that combines them.' },
      text: `<p>With partition-wise aggregation on, each partition counts its own rows by kind, and a final step adds the partial counts together. When the GROUP BY includes the partition key, each partition's groups are already final. It is off by default because planning gets more expensive with many partitions.</p>`,
      sql: `SET enable_partitionwise_aggregate = on;
SELECT kind, count(*) FROM appts GROUP BY kind ORDER BY kind;` },
    { kind: 'try', title: 'Retention: detach instead of delete', short: 'Detach',
      scene: data(`SELECT c.relname AS partition, c.relispartition FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace AND c.relname LIKE 'appts\\_%' AND c.relkind = 'r' ORDER BY 1`, 'Tables named appts_*'),
      text: `<p>Add next month ahead of time, then retire January: detach it (it becomes an ordinary table you can archive) and drop it. No dead tuples, no VACUUM, no long DELETE.</p>`,
      sql: `CREATE TABLE appts_2025_04 (LIKE appts INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE appts_2025_04 ADD CONSTRAINT in_april CHECK (at >= '2025-04-01 00:00+00' AND at < '2025-05-01 00:00+00');
ALTER TABLE appts ATTACH PARTITION appts_2025_04 FOR VALUES FROM ('2025-04-01 00:00+00') TO ('2025-05-01 00:00+00');
ALTER TABLE appts DETACH PARTITION appts_2025_01;
SELECT count(*) AS rows_in_detached_january FROM appts_2025_01;
DROP TABLE appts_2025_01;`,
      insight: `The CHECK constraint matching the bounds lets ATTACH skip scanning the new table. ATTACH must also check the default partition, and fails if that already holds April rows. Here it is empty, because the data ends in March: one reason to keep a default partition empty.` },
    check([
      { q: 'A partitioned table\'s primary key must…', o: ['Be a UUID', 'Include the partition key columns', 'Be on the default partition', 'Be deferrable'], a: 1, why: 'Uniqueness is enforced within each partition.' },
      { q: 'You keep 13 months of appointments. Cheapest way to remove the oldest month?', o: ['DELETE WHERE at < …', 'Detach (or drop) that month\'s partition', 'VACUUM FULL', 'TRUNCATE the parent'], a: 1, why: 'Dropping a partition removes its files instantly.' },
      { q: 'A query looks up one patient by id on a table partitioned by month, with an index on id and no date condition. What happens?', o: ['One partition is scanned', 'Every partition has to be searched, which is slower than one unpartitioned index', 'It fails', 'Only the default partition'], a: 1, why: 'Without the partition key in WHERE, nothing can be pruned.' },
    ]),
    teach('Explain when partitioning a patients or appointments table helps and when it hurts, using pruning, retention and the primary key rule in your answer.'),
  ]
},
{
  id: 'm41', n: '41', phase: 9, title: 'Schema design and migrations', mins: 45,
  sub: 'Changing a live schema without downtime: expand and contract, safe DDL, backfills, and history-keeping designs.',
  learn: ['Schema evolution', 'Alembic migrations', 'Zero-downtime migrations', 'Expand-and-contract', 'Adding columns safely', 'Adding constraints safely', 'Concurrent index creation', 'Backfill strategies', 'Batch migrations', 'Dual writes', 'Shadow tables', 'Data reconciliation', 'Rollback strategies', 'Migration lock management', 'Data retention and archival', 'Temporal tables', 'Slowly changing dimensions', 'Snapshot versioning'],
  setup: trial({ patients: 5000 }),
  steps: [
    topics([
      ['Schema evolution', 'Schemas change for as long as the app lives. The goal is to change them while old and new app versions both run, without blocking traffic.'],
      ['Alembic', 'SQLAlchemy\'s migration tool: ordered revision files with upgrade() and downgrade(), tracked in an alembic_version table. See the example on the left.'],
      ['Zero-downtime migrations', 'Every step must be compatible with the code running before and after it, take only brief locks, and be safe to retry.'],
      ['Expand and contract', 'Expand: add the new column or table alongside the old. Migrate: backfill and dual-write. Switch readers. Contract: remove the old once nothing uses it. Each phase is a separate deploy.'],
      ['Adding columns', 'ADD COLUMN with no default, or a constant default (PG 11+), only changes the catalog: instant. A volatile default (like random()) rewrites the whole table under ACCESS EXCLUSIVE.'],
      ['Adding constraints', 'Add CHECK and foreign keys NOT VALID (brief lock), then VALIDATE CONSTRAINT (no write blocking). For NOT NULL, validate a CHECK (col IS NOT NULL) first; PG 12+ then uses it to skip the scan, and PG 18 allows NOT NULL ... NOT VALID directly.'],
      ['Concurrent index creation', 'CREATE INDEX CONCURRENTLY, outside a transaction (Module 21). Check indisvalid afterwards.'],
      ['Backfills', 'Fill a new column for old rows in small batches that each commit, so locks, WAL bursts, replication lag and vacuum stay under control.'],
      ['Batch migrations', 'Loop over key ranges (id BETWEEN n AND n + 9999) with a pause between batches, and make the loop restartable.'],
      ['Dual writes', 'During the move, write both old and new columns (in the app or with a trigger), so a rollback to old code still finds current data.'],
      ['Shadow tables', 'Build the new shape as a separate table, backfill it, keep it in step, then swap names in one short transaction.'],
      ['Reconciliation', 'Before contracting, prove old and new agree: counts, EXCEPT queries or checksums per range (Module 39).'],
      ['Rollback strategies', 'Expand steps are reversible by dropping what you added; contract steps are not, so delay them until the new path has run for a while.'],
      ['Lock management', 'SET lock_timeout before DDL, retry on timeout, and never run DDL while a long transaction holds the table (Module 29).'],
      ['Retention and archival', 'Move old rows to an archive table or partition, then delete in batches, or detach and drop a partition (Module 40).'],
      ['Temporal tables', 'Rows valid over a time range. PG 18 adds temporal keys: PRIMARY KEY (id, valid_at WITHOUT OVERLAPS) on a range column.'],
      ['Slowly changing dimensions', 'Type 1 overwrites; Type 2 keeps history by closing the old row (valid_to) and inserting a new one, so you can ask what a value was on a date.'],
      ['Snapshot versioning', 'Keep a copy of the whole row in a history table on each change (via trigger), with the version number and time, for audit and undo.'],
    ], html(ALEMBIC)),
    { kind: 'try', title: 'Adding a column: instant or a rewrite', short: 'Add column',
      scene: data(`SELECT attname, atthasmissing, attmissingval FROM pg_attribute WHERE attrelid = 'patients'::regclass AND attnum > 0 AND attname IN ('consent', 'token') ORDER BY 1`, 'Catalog now: after a rewrite every row stores its own value, so no "missing value" is kept'),
      text: `<p>A constant default is stored once in the catalog and returned for old rows: no rewrite, the file stays the same. A volatile default must compute a value per row, so the table is rewritten: a new relfilenode.</p>`,
      sql: `SELECT pg_relation_filenode('patients') AS file_before;
ALTER TABLE patients ADD COLUMN consent boolean NOT NULL DEFAULT false;
SELECT pg_relation_filenode('patients') AS file_after_constant_default;
SELECT attname, atthasmissing, attmissingval FROM pg_attribute WHERE attrelid = 'patients'::regclass AND attname = 'consent';
ALTER TABLE patients ADD COLUMN token uuid DEFAULT gen_random_uuid();
SELECT pg_relation_filenode('patients') AS file_after_volatile_default;`,
      insight: `On a 500 GB table, the second ALTER would hold an ACCESS EXCLUSIVE lock for the whole rewrite. Add the column without a default, set the default for new rows, and backfill old rows in batches instead.` },
    { kind: 'try', title: 'NOT NULL without a long lock', short: 'Safe NOT NULL',
      scene: data(`SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'patients'::regclass AND conname LIKE 'patients_email%' ORDER BY 1`, 'Constraints on email'),
      text: `<p>SET NOT NULL scans the whole table under ACCESS EXCLUSIVE. The safe order: fill the gaps, add a CHECK NOT VALID (brief), VALIDATE it (no write blocking), then SET NOT NULL, which sees the valid CHECK and skips its scan.</p>`,
      sql: `SET lock_timeout = '2s';
UPDATE patients SET email = 'unknown+' || id || '@example.org' WHERE email IS NULL;
ALTER TABLE patients ADD CONSTRAINT patients_email_nn CHECK (email IS NOT NULL) NOT VALID;
ALTER TABLE patients VALIDATE CONSTRAINT patients_email_nn;
ALTER TABLE patients ALTER COLUMN email SET NOT NULL;
ALTER TABLE patients DROP CONSTRAINT patients_email_nn;
RESET lock_timeout;` },
    { kind: 'try', title: 'Expand, backfill in batches, dual-write', short: 'Expand and backfill',
      scene: data(`SELECT count(*) FILTER (WHERE status_norm IS NULL) AS not_yet_backfilled, count(*) AS total FROM patients`, 'Backfill progress'),
      text: `<p>Expand: add status_norm (instant). Dual-write: a trigger fills it for every new write. Backfill: a procedure fills old rows 1,000 at a time, committing each batch.</p>`,
      sql: `ALTER TABLE patients ADD COLUMN status_norm text;
CREATE FUNCTION dual_write_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.status_norm := lower(replace(coalesce(NEW.status, ''), '-', '_')); RETURN NEW; END $$;
CREATE TRIGGER patients_dual_write BEFORE INSERT OR UPDATE OF status ON patients FOR EACH ROW EXECUTE FUNCTION dual_write_status();
CREATE PROCEDURE backfill_status(batch int) LANGUAGE plpgsql AS $$
DECLARE lo bigint := (SELECT min(id) - 1 FROM patients); hi bigint := (SELECT max(id) FROM patients);
BEGIN
  WHILE lo < hi LOOP
    UPDATE patients SET status_norm = lower(replace(coalesce(status, ''), '-', '_')) WHERE id > lo AND id <= lo + batch AND status_norm IS NULL;
    lo := lo + batch;
    COMMIT;
  END LOOP;
END $$;
CALL backfill_status(1000);
SELECT status_norm, count(*) FROM patients GROUP BY 1 ORDER BY 2 DESC;`,
      insight: `Contract comes later and separately: switch readers to status_norm, deploy, watch and reconcile. Then switch every writer to the new column. Only when nothing writes the old one any more, drop the trigger and (much later) the old column. Each step can be rolled back until the drop.` },
    { kind: 'try', title: 'Temporal keys and slowly changing history', short: 'Temporal',
      scene: data(`SELECT site_id, name, lower(valid_at)::date AS valid_from, upper(valid_at)::date AS valid_to FROM site_names ORDER BY site_id, valid_at`, 'site_names: a Type 2 history'),
      text: `<p>A Type 2 dimension keeps every version with the range it was valid for. PG 18's temporal primary key (WITHOUT OVERLAPS) guarantees no two versions of one site overlap in time. Then ask what the name was on a past date.</p>`,
      sql: `CREATE TABLE site_names (site_id int, name text NOT NULL, valid_at daterange NOT NULL, PRIMARY KEY (site_id, valid_at WITHOUT OVERLAPS));
INSERT INTO site_names VALUES (1, 'Pune General', '[2024-01-01, 2025-06-01)'), (1, 'Pune General Hospital', '[2025-06-01,)');
SELECT name FROM site_names WHERE site_id = 1 AND valid_at @> date '2025-03-15';
INSERT INTO site_names VALUES (1, 'Overlapping name', '[2025-05-01, 2025-07-01)');`,
      err: true,
      insight: `On Aurora versions before 18, get the same guarantee with an exclusion constraint: EXCLUDE USING gist (site_id WITH =, valid_at WITH &&), as in Module 5. Both forms need the btree_gist extension when a plain column such as site_id is part of the key (CREATE EXTENSION btree_gist); it is already loaded here.` },
    { kind: 'try', title: 'Snapshot versioning with a history table', short: 'History',
      scene: data(`SELECT patient_id, version, status, changed_at FROM patients_history ORDER BY patient_id, version`, 'patients_history'),
      text: `<p>Every update copies the old row into a history table with a version number, so you can audit or restore any earlier state.</p>`,
      sql: `CREATE TABLE patients_history (patient_id bigint, version int, status text, row_data jsonb, changed_at timestamptz DEFAULT clock_timestamp(), PRIMARY KEY (patient_id, version));
CREATE FUNCTION keep_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO patients_history (patient_id, version, status, row_data)
  VALUES (OLD.id, coalesce((SELECT max(version) FROM patients_history WHERE patient_id = OLD.id), 0) + 1, OLD.status, to_jsonb(OLD));
  RETURN NEW;
END $$;
CREATE TRIGGER patients_keep_history BEFORE UPDATE ON patients FOR EACH ROW EXECUTE FUNCTION keep_history();
UPDATE patients SET status = 'screening' WHERE id = 10;
UPDATE patients SET status = 'Active-Enrollment' WHERE id = 10;
SELECT patient_id, version, status FROM patients_history ORDER BY version;` },
    check([
      { q: 'Which ALTER is instant on a 1-billion-row table in PG 11+?', o: ['ADD COLUMN x uuid DEFAULT gen_random_uuid()', 'ADD COLUMN x boolean NOT NULL DEFAULT false', 'ALTER COLUMN y TYPE bigint (y is an int)', 'ADD COLUMN x serial'], a: 1, why: 'A constant default is stored once in the catalog; the others rewrite the table.' },
      { q: 'Correct order for a zero-downtime column rename?', o: ['RENAME COLUMN in one deploy', 'Add new column → dual-write → backfill → switch reads → stop old writes → drop old column', 'Drop old, add new', 'VACUUM FULL first'], a: 1, why: 'Expand and contract keeps old and new code working at every step.' },
      { q: 'Why backfill in committed batches rather than one UPDATE?', o: ['It\'s faster in total', 'Short transactions keep locks, WAL bursts, replica lag and dead-tuple buildup under control, and the job can resume', 'UPDATE can\'t touch all rows', 'Triggers need it'], a: 1, why: 'One giant UPDATE holds everything until the end.' },
    ]),
    teach('Write the plan you\'d give your team for replacing patients.status with a normalized status column on a busy production table: each deploy, each SQL statement, the locks it takes and how you\'d roll back.'),
  ]
},
];
