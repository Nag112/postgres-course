import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const NOTE = `<p class="small">Each module in this phase runs on a sample clinical-trial schema (sites, studies, patients with JSONB profiles, appointments, ingestion records). Swap in your own tables and the steps carry over.</p>`;
const BASE = trial({ patients: 30000, appts: 60000, profiles: true }) + `
CREATE INDEX appts_patient_at ON appointments (patient_id, at DESC);
CREATE TABLE ingestions (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, study_id int NOT NULL, source text NOT NULL, status text NOT NULL, started_at timestamptz NOT NULL, rows_loaded int);
INSERT INTO ingestions (study_id, source, status, started_at, rows_loaded)
SELECT 1 + g % 25, (ARRAY['partner_api','csv_upload'])[1 + g % 2], CASE WHEN g % 10 = 0 THEN 'failed' ELSE 'done' END, timestamptz '2025-01-01 00:00+00' + g * interval '37 minutes', g % 500 FROM generate_series(1, 20000) g;
VACUUM ANALYZE;`;

export const P11 = [
{
  id: 'm46', n: '46', phase: 11, title: 'Patient search optimization', mins: 45,
  sub: 'A complete patient search: a dedicated search table, the right index per search mode, and fast pagination.',
  learn: ['TOAST: avoid reading big JSONB', 'Denormalization: a patient_search table', 'GIN and pg_trgm: name substrings', 'B-tree: exact patient id', 'text_pattern_ops: prefixes', 'Expression indexes: normalized values', 'Generated columns: consistent derived values', 'Partial indexes: searchable subsets', 'UNION ALL: search modes', 'Covering indexes: fewer heap visits', 'Keyset pagination'],
  setup: BASE,
  steps: [
    topics([
      ['TOAST', 'Search results show names and statuses, never the whole profile. Keeping profiles out of the search path avoids detoasting kilobytes per row (Module 15).'],
      ['Denormalization', 'A patient_search table with exactly the columns search needs, already joined and normalized, one row per patient (Module 39).'],
      ['GIN and pg_trgm', 'Name substring and typo-tolerant search with a trigram GIN index on the normalized full name (Module 20).'],
      ['B-tree', 'Exact lookups by patient id or external identifier: the primary key or a unique index.'],
      ['text_pattern_ops', 'Prefix search on email local part or identifier: LIKE \'abc%\' as a B-tree range scan, regardless of collation.'],
      ['Expression indexes', 'Indexes on lower(...) or digits-only phone numbers, matching how the query normalizes input.'],
      ['Generated columns', 'Store the normalized forms as generated columns so every writer and every query uses the same expression.'],
      ['Partial indexes', 'Index only the patients people actually search (for example, not withdrawn), keeping indexes smaller.'],
      ['UNION ALL', 'One query with a branch per search mode, each guarded by a test of the input, so each branch uses its own index (Module 11).'],
      ['Covering indexes', 'INCLUDE the columns the result list shows, so a page of results comes from the index alone.'],
      ['Keyset pagination', 'Next page by (sort key, id) > (last seen), not OFFSET (Module 11).'],
    ], html(NOTE + table(['User types', 'Mode', 'Index'], [['12017', 'Exact id', 'patient_search primary key'], ['ravi nai', 'Name contains', 'GIN trigram on full_name'], ['user123', 'Email starts with', 'B-tree text_pattern_ops on email_local'], ['+1 555 042', 'Phone digits start with', 'B-tree text_pattern_ops on phone_digits']]))),
    { kind: 'try', title: 'Build the search table with generated columns', short: 'Search table',
      scene: data(`SELECT patient_id, full_name, email_local, email_domain, phone_digits, status_norm, site_id, region FROM patient_search ORDER BY patient_id LIMIT 6`, 'patient_search'),
      text: `<p>Every normalized value is a stored generated column, so it can't drift from its source columns in the same row. The table holds no profile JSONB at all.</p>`,
      sql: `CREATE TABLE patient_search (
  patient_id bigint PRIMARY KEY, first_name text NOT NULL, last_name text NOT NULL, email text, phone text, status text, site_id int, region text, created_at timestamptz,
  full_name text GENERATED ALWAYS AS (lower(first_name || ' ' || last_name)) STORED,
  email_local text GENERATED ALWAYS AS (lower(split_part(email, '@', 1))) STORED,
  email_domain text GENERATED ALWAYS AS (lower(split_part(email, '@', 2))) STORED,
  phone_digits text GENERATED ALWAYS AS (regexp_replace(phone, '\\D', '', 'g')) STORED,
  status_norm text GENERATED ALWAYS AS (lower(replace(coalesce(status, ''), '-', '_'))) STORED);
INSERT INTO patient_search (patient_id, first_name, last_name, email, phone, status, site_id, region, created_at)
SELECT p.id, p.first_name, p.last_name, p.email, p.phone, p.status, p.site_id, s.region, p.created_at FROM patients p JOIN sites s ON s.id = p.site_id;
SELECT pg_size_pretty(pg_total_relation_size('patients')) AS patients_with_profiles, pg_size_pretty(pg_total_relation_size('patient_search')) AS search_table;` },
    { kind: 'try', title: 'One index per search mode', short: 'Indexes',
      scene: data(`SELECT indexrelname AS index, pg_size_pretty(pg_relation_size(indexrelid)) AS size FROM pg_stat_user_indexes WHERE schemaname = current_schema() AND relname = 'patient_search' ORDER BY 1`, 'Indexes on patient_search'),
      text: `<p>A trigram GIN for names, prefix B-trees for email and phone, and a partial covering index for the default list view: active patients by site, newest first.</p>`,
      sql: `CREATE INDEX ps_name_trgm ON patient_search USING gin (full_name gin_trgm_ops) WHERE status_norm <> 'withdrawn';
CREATE INDEX ps_email_local ON patient_search (email_local text_pattern_ops);
CREATE INDEX ps_phone ON patient_search (phone_digits text_pattern_ops);
CREATE INDEX ps_site_list ON patient_search (site_id, created_at DESC, patient_id DESC) INCLUDE (full_name, status_norm) WHERE status_norm <> 'withdrawn';
VACUUM ANALYZE patient_search;` },
    { kind: 'try', title: 'The search query: one branch per mode', short: 'Search query',
      scene: { type: 'plan', caption: 'The name branch: a Bitmap Index Scan on the trigram index. The other branches are pruned.' },
      text: `<p>A SQL function takes the raw input and picks the branch from its shape. Each branch has its own WHERE and index, and the false branches are skipped by a One-Time Filter. Searches under 3 characters return nothing from the trigram branch. In the name branch LIKE finds parts of a name and % (similarity) forgives typos. The regexp_replace puts a backslash before % and _, so they are searched as plain characters and not as wildcards.</p>`,
      sql: `CREATE FUNCTION search_patients(q text, lim int DEFAULT 20) RETURNS TABLE (patient_id bigint, full_name text, status_norm text, mode text) LANGUAGE sql STABLE AS $$
  SELECT patient_id, full_name, status_norm, 'id' FROM patient_search WHERE q ~ '^\\d+$' AND patient_id = CASE WHEN q ~ '^\\d{1,18}$' THEN q::bigint END
  UNION ALL
  (SELECT patient_id, full_name, status_norm, 'email' FROM patient_search WHERE q ~* '^[a-z0-9._+-]+@?$' AND q !~ '^\\d+$' AND email_local LIKE regexp_replace(rtrim(lower(q), '@'), '([%_])', '\\\\\\1', 'g') || '%' ORDER BY email_local, patient_id LIMIT lim)
  UNION ALL
  (SELECT patient_id, full_name, status_norm, 'phone' FROM patient_search WHERE q ~ '^\\+?[\\d\\s()-]{6,}$' AND q !~ '^\\d+$' AND length(regexp_replace(q, '\\D', '', 'g')) >= 4 AND phone_digits LIKE regexp_replace(q, '\\D', '', 'g') || '%' ORDER BY phone_digits LIMIT lim)
  UNION ALL
  (SELECT patient_id, full_name, status_norm, 'name' FROM patient_search WHERE length(q) >= 3 AND q ~ '[a-zA-Z]' AND q !~ '@' AND q ~ ' ' AND status_norm <> 'withdrawn' AND (full_name LIKE '%' || regexp_replace(lower(q), '([\\\\%_])', '\\\\\\1', 'g') || '%' OR full_name % lower(q)) ORDER BY similarity(full_name, lower(q)) DESC, patient_id LIMIT lim)
$$;
SELECT * FROM search_patients('12017');
SELECT * FROM search_patients('User1234') LIMIT 3;
SELECT * FROM search_patients('+1 (555) 017');
SELECT * FROM search_patients('ravi nayir') LIMIT 3;   -- a typo
SELECT count(*) AS found_by_dashes FROM search_patients('------');
SELECT patient_id, full_name, status_norm FROM patient_search WHERE status_norm <> 'withdrawn' AND (full_name LIKE '%ravi nai%' OR full_name % 'ravi nai') ORDER BY similarity(full_name, 'ravi nai') DESC, patient_id LIMIT 20;`,
      insight: `The name branch requires a space here only to keep the demo modes distinct; in your app the input's shape (or an explicit mode from the UI) decides. Check each branch's plan separately: the drawn plan is the name branch written out on its own.` },
    { kind: 'try', title: 'The list view: covering index and keyset pages', short: 'List view',
      scene: { type: 'plan', caption: 'Index Only Scan on the partial covering index, starting after the last row of the previous page.' },
      text: `<p>The default screen lists a site's active patients, newest first, 20 per page. Page 2 starts after the last (created_at, patient_id) of page 1, and every column comes from the index.</p>`,
      sql: `SELECT patient_id, full_name, status_norm, created_at FROM patient_search WHERE site_id = 12 AND status_norm <> 'withdrawn' ORDER BY created_at DESC, patient_id DESC LIMIT 20;
SELECT patient_id, full_name, status_norm, created_at FROM patient_search
WHERE site_id = 12 AND status_norm <> 'withdrawn' AND (created_at, patient_id) < ('2026-04-09 09:39:00+00', 29013)
ORDER BY created_at DESC, patient_id DESC LIMIT 20;` },
    check([
      { q: 'Why does the search table have no profile column?', o: ['JSONB can\'t be indexed', 'Search never shows the profile; leaving it out keeps rows small and avoids TOAST reads', 'To save WAL only', 'Generated columns forbid it'], a: 1, why: 'Fetch the profile separately when a patient is opened.' },
      { q: 'Why generated columns instead of computing lower(...) in each query?', o: ['They are faster to write', 'Every reader and writer then uses exactly the same expression, and indexes on them match by name', 'Postgres requires it', 'They compress better'], a: 1, why: 'Matching expressions by hand across a codebase drifts.' },
      { q: 'Which part of the design makes page 500 as fast as page 1?', o: ['GIN', 'Keyset pagination on (created_at, patient_id) with a matching index', 'UNION ALL', 'INCLUDE'], a: 1, why: 'OFFSET would read and discard 10,000 rows first.' },
    ]),
    teach('Present this search design to your team in five minutes: the table, each index and the query it serves, and the one rule (3 characters minimum, normalized input) every caller must follow.'),
  ]
},
{
  id: 'm47', n: '47', phase: 11, title: 'Query optimization audit', mins: 45,
  sub: 'A repeatable way to audit an application\'s queries, with the fixes from earlier modules applied to each finding.',
  learn: ['Repeated configuration lookups: scalar subqueries, joins, caching', 'Latest status: DISTINCT ON, LATERAL', 'Latest ingestion record: composite partial indexes', 'Region-specific lookups: partial covering indexes', 'Repeated join parameters: Memoize', 'Incorrect row estimates: extended statistics', 'Large sorts: incremental sort, work_mem', 'Large JSONB projections: TOAST, column selection', 'Normalized status filters: expression indexes', 'Unnecessary duplicate removal: join cardinality'],
  setup: BASE + `
ALTER TABLE patients ADD COLUMN region text;
UPDATE patients p SET region = s.region FROM sites s WHERE s.id = p.site_id;
VACUUM ANALYZE patients;`,
  steps: [
    topics([
      ['Repeated configuration lookups', 'The same study\'s settings fetched once per patient in a loop or a correlated subquery. Fix: join once, or batch with = ANY, or cache in the app when it rarely changes.'],
      ['Latest status per patient', 'DISTINCT ON for all patients; LATERAL ... LIMIT 1 for a selected few, with an index on (patient_id, at DESC) (Modules 8 and 10).'],
      ['Latest ingestion record', '"Latest successful run per study": a composite partial index on (study_id, started_at DESC) WHERE status = \'done\' turns it into one short index read.'],
      ['Region-specific lookups', 'A query that always filters one region can use a partial index for that region, covering the columns it returns.'],
      ['Repeated join parameters', 'A nested loop looking up the same few keys again and again: Memoize caches them; check Cache Hits in the plan (Module 10).'],
      ['Incorrect row estimates', 'Related filters (region and site, study and status) misestimated: extended statistics (Module 25).'],
      ['Large sorts', 'Sorts that spill: an index that gives the order (full or partial for Incremental Sort), or more work_mem for that query (Modules 24 and 42).'],
      ['Large JSONB projections', 'SELECT * or SELECT profile in list endpoints: select the keys you need, or move the document to a side table (Module 15).'],
      ['Normalized status filters', 'lower(replace(...)) in WHERE: expression index, generated column, or clean data (Module 26).'],
      ['Unnecessary duplicate removal', 'DISTINCT added to hide a join that multiplies rows: fix the join (EXISTS, aggregate first) and drop the DISTINCT (Module 6).'],
    ], html(NOTE + `<ol style="margin:0;padding-inline-start:20px;font-size:14.5px;display:flex;flex-direction:column;gap:4px"><li>List the top queries by total time from pg_stat_statements.</li><li>For each, EXPLAIN (ANALYZE, BUFFERS) with real parameters.</li><li>Match what you see to a row of this module\'s list.</li><li>Fix, then measure with bench() or your load test: median, p95, p99, and that results are identical.</li><li>Write down the finding, the fix and the numbers.</li></ol>`)),
    { kind: 'try', title: 'Start from pg_stat_statements', short: 'Top queries',
      scene: data(`SELECT left(query, 80) AS query, calls, round(total_exec_time::numeric, 1) AS total_ms, round(mean_exec_time::numeric, 3) AS mean_ms, shared_blks_hit + shared_blks_read AS blocks, temp_blks_written AS temp_blocks FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) AND query NOT LIKE '%pg_stat_statements%' AND query NOT LIKE 'SELECT pg_stat%' ORDER BY total_exec_time DESC LIMIT 8`, 'Top statements by total time'),
      text: `<p>Simulate an app's traffic: a correlated config lookup per patient, a JSONB-heavy list, a normalized status filter and a latest-ingestion query. Then read the ranking. (On most servers only a superuser may set pg_stat_statements.track; on Aurora it is set in the parameter group.)</p>`,
      sql: `SELECT pg_stat_statements_reset();
SET pg_stat_statements.track = 'all';
SELECT p.id, (SELECT st.code FROM studies st WHERE st.id = p.study_id) AS study_code FROM patients p WHERE p.site_id = 5;
SELECT * FROM patients WHERE site_id = 5 ORDER BY created_at DESC LIMIT 50;
SELECT count(*) FROM patients WHERE lower(replace(coalesce(status, ''), '-', '_')) = 'active_enrollment';
SELECT DISTINCT ON (study_id) study_id, started_at, rows_loaded FROM ingestions WHERE status = 'done' ORDER BY study_id, started_at DESC;
DO $$ BEGIN FOR i IN 1..200 LOOP PERFORM code FROM studies WHERE id = 1 + i % 25; END LOOP; END $$;` },
    { kind: 'try', title: 'Latest ingestion: a composite partial index', short: 'Latest ingestion',
      scene: { type: 'plan', caption: 'With the partial index the latest done run per study is a short index read per study.' },
      text: `<p>The DISTINCT ON over 18,000 done ingestions sorts them all. A partial index in exactly that order, only for status = 'done', serves it directly; LATERAL does one index descent per study.</p>`,
      sql: `CREATE INDEX ingest_latest_done ON ingestions (study_id, started_at DESC) INCLUDE (rows_loaded) WHERE status = 'done';
VACUUM ANALYZE ingestions;
SELECT s.id AS study_id, l.started_at, l.rows_loaded FROM studies s
CROSS JOIN LATERAL (SELECT started_at, rows_loaded FROM ingestions i WHERE i.study_id = s.id AND i.status = 'done' ORDER BY started_at DESC LIMIT 1) l;` },
    { kind: 'try', title: 'Region-specific lookups and estimates', short: 'Region queries',
      scene: { type: 'plan', caption: 'With extended statistics and a partial covering index for the eu region.' },
      text: `<p>An EU dashboard filters region = 'eu' and a site in that region. The planner thinks those are independent and underestimates. Extended statistics fix the estimate; a partial covering index for the region serves the query from the index.</p>`,
      sql: `EXPLAIN SELECT id, last_name, status FROM patients WHERE region = 'eu' AND site_id = 6;
CREATE STATISTICS patients_region_site (dependencies) ON region, site_id FROM patients;
CREATE INDEX patients_eu_site ON patients (site_id, created_at DESC) INCLUDE (id, last_name, status) WHERE region = 'eu';
VACUUM ANALYZE patients;
SELECT id, last_name, status FROM patients WHERE region = 'eu' AND site_id = 6 ORDER BY created_at DESC LIMIT 50;` },
    { kind: 'try', title: 'JSONB projections and needless DISTINCT', short: 'Projection',
      scene: data(`SELECT 'run the step' AS hint`, 'Numbers are in the results panel'),
      text: `<p>Two common findings, measured in bytes and rows rather than milliseconds (which are noisy on small data): a list endpoint selecting whole profiles when it shows only the language, and a DISTINCT hiding a join that multiplied rows.</p>`,
      sql: `SELECT pg_size_pretty(sum(pg_column_size(p.*))) AS select_star_bytes, pg_size_pretty(sum(pg_column_size(ROW(p.id, p.last_name, p.profile ->> 'lang')))) AS needed_columns_bytes FROM patients p WHERE site_id = 5;
SELECT (SELECT count(*) FROM patients p JOIN appointments a ON a.patient_id = p.id WHERE p.site_id = 5) AS rows_before_distinct,
       (SELECT count(*) FROM (SELECT DISTINCT p.id, p.last_name FROM patients p JOIN appointments a ON a.patient_id = p.id WHERE p.site_id = 5) d) AS rows_after_distinct,
       (SELECT count(*) FROM patients p WHERE p.site_id = 5 AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id)) AS rows_from_exists;`,
      insight: `The DISTINCT version builds every joined row, then sorts or hashes them away; EXISTS stops at the first appointment per patient. Before replacing a query, prove the new one returns the same rows: (old EXCEPT ALL new) and (new EXCEPT ALL old) must both be empty. Without ALL, a row returned twice instead of once goes unnoticed. Module 50 makes this part of every benchmark.` },
    check([
      { q: 'pg_stat_statements shows SELECT code FROM studies WHERE id = $1 with 2 million calls a day at 0.05 ms each. Every request asks for the same study many times. Best first fix?', o: ['An index on studies.id', 'Load study configuration once (join, batch or app cache) instead of once per patient', 'More work_mem', 'Partition studies'], a: 1, why: 'The query is already fast; it runs far too often.' },
      { q: '"Latest successful ingestion per study" scans and sorts all done rows. Index?', o: ['(status)', '(study_id, started_at DESC) WHERE status = \'done\'', '(started_at)', 'GIN on source'], a: 1, why: 'A composite partial index in the query\'s order.' },
      { q: 'A query has DISTINCT because a join produced duplicates. Better fix?', o: ['Keep DISTINCT', 'Rewrite the join as EXISTS or aggregate before joining, then drop DISTINCT', 'Add an index', 'Use GROUP BY instead'], a: 1, why: 'Avoid creating duplicates instead of removing them.' },
    ]),
    teach('Write up one audit finding as you would for your team: the query, what EXPLAIN showed, which concept explains it, the fix, and the before and after numbers.'),
  ]
},
{
  id: 'm48', n: '48', phase: 11, title: 'Data consistency audit', mins: 40,
  sub: 'Finding operations that should be one transaction, and choosing the right concurrency control for each.',
  learn: ['Concurrent patient updates', 'JSONB read-modify-write', 'Lost updates', 'Transaction boundaries', 'Premature commits', 'Duplicate ingestion', 'Composite uniqueness with nullable columns', 'Idempotency', 'Atomic upserts', 'Synchronization between tables', 'Partial failures'],
  setup: trial({ patients: 2000, profiles: true }) + `
CREATE TABLE partner_patients (study_id int NOT NULL, external_id text, patient_id bigint REFERENCES patients, received_at timestamptz DEFAULT now());`,
  steps: [
    topics([
      ['Concurrent patient updates', 'Several services or workers changing the same patient: check every write path for read-modify-write in application code.'],
      ['JSONB read-modify-write', 'Loading the profile, editing it in Python and writing it back loses other writers\' changes (Module 30). Use jsonb_set in SQL, a row lock, or a version column.'],
      ['Lost updates', 'Any app-side "read, compute, write" without a lock, a version check or REPEATABLE READ with retries.'],
      ['Transaction boundaries', 'List each business operation and the statements it runs. Everything that must succeed or fail together belongs in one transaction, owned by one function.'],
      ['Premature commits', 'Helpers that commit, so a later failure leaves half an operation behind (Module 32).'],
      ['Duplicate ingestion', 'The same partner record arriving twice (retries, replays, overlapping batches) must not create two patients.'],
      ['Composite uniqueness with NULLs', 'UNIQUE (study_id, external_id) lets duplicates through when external_id is NULL, unless NULLS NOT DISTINCT or a partial unique index says otherwise (Module 5).'],
      ['Idempotency', 'Retrying an operation must not repeat its effect: unique keys on the natural identifier or an idempotency key (Module 30).'],
      ['Atomic upserts', 'INSERT ... ON CONFLICT on the right unique key, never "SELECT, then INSERT if missing".'],
      ['Synchronizing tables', 'Derived tables (search, aggregates) updated in the same transaction, by trigger, or by a reconciled async job (Module 39).'],
      ['Partial failures', 'A crash between two writes in different transactions, or between a database write and an external call. Find them, then make them one transaction or an outbox (Module 30).'],
    ], html(NOTE + table(['Write path', 'Risk to check', 'Pattern'], [['Profile edits from several services', 'JSONB lost update', 'jsonb_set in SQL, or version column'], ['Status changes', 'Lost update, missing audit', 'Atomic UPDATE + trigger or outbox in one transaction'], ['Partner ingestion', 'Duplicates, NULL identifiers', 'Unique NULLS NOT DISTINCT + ON CONFLICT'], ['Enroll = patient + enrollment + event', 'Partial failure', 'One transaction; outbox for the event'], ['Search table sync', 'Drift', 'Same-transaction trigger + reconciliation job']]))),
    { kind: 'try', title: 'Find the duplicates the schema let in', short: 'Duplicates',
      scene: data(`SELECT study_id, external_id, count(*) AS copies FROM partner_patients GROUP BY 1, 2 HAVING count(*) > 1 ORDER BY 3 DESC`, 'Duplicate partner records'),
      text: `<p>Replay the same partner batch twice, as a retry would. With no unique rule, every record is now there twice, including the ones without an external id.</p>`,
      sql: `INSERT INTO partner_patients (study_id, external_id, patient_id) SELECT 1 + g % 5, CASE WHEN g % 7 = 0 THEN NULL ELSE 'X' || g END, g FROM generate_series(1, 200) g;
INSERT INTO partner_patients (study_id, external_id, patient_id) SELECT 1 + g % 5, CASE WHEN g % 7 = 0 THEN NULL ELSE 'X' || g END, g FROM generate_series(1, 200) g;
SELECT count(*) AS rows, count(DISTINCT (study_id, external_id, patient_id)) AS distinct_records FROM partner_patients;` },
    { kind: 'try', title: 'Fix it: dedupe, constrain, upsert', short: 'Fix duplicates',
      scene: data(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'partner_patients'`, 'Unique rules on partner_patients'),
      text: `<p>Remove the copies, keeping the one received first. Then add two unique rules: one record per partner id, and for records without a partner id, one per patient. Make ingestion an upsert, and replaying the batch changes nothing.</p>`,
      sql: `DELETE FROM partner_patients WHERE ctid IN (SELECT ctid FROM (
  SELECT ctid, row_number() OVER (PARTITION BY study_id, external_id, CASE WHEN external_id IS NULL THEN patient_id END ORDER BY received_at, ctid) AS copy_no
  FROM partner_patients) x WHERE copy_no > 1);
CREATE UNIQUE INDEX partner_once ON partner_patients (study_id, external_id);
CREATE UNIQUE INDEX partner_once_no_id ON partner_patients (study_id, patient_id) WHERE external_id IS NULL;
INSERT INTO partner_patients (study_id, external_id, patient_id) SELECT 1 + g % 5, CASE WHEN g % 7 = 0 THEN NULL ELSE 'X' || g END, g FROM generate_series(1, 200) g
ON CONFLICT DO NOTHING;
SELECT count(*) AS rows_after_replay FROM partner_patients;`,
      insight: `The first rule lets NULLs repeat, so it needs the second one. A single rule UNIQUE NULLS NOT DISTINCT (study_id, external_id, patient_id) (PG 15+) looks simpler, but it would accept the same partner id twice with two different patients. If one partner id already points to two patients, look at those rows by hand before you delete one.` },
    { kind: 'try', title: 'JSONB profile writes: atomic and versioned', short: 'Profile writes',
      scene: { type: 'timeline', id: 'jsonb_atomic', caption: 'Two concurrent jsonb_set updates of different keys: both survive.' },
      text: `<p>Audit every profile write path. Writes that change one key become jsonb_set in SQL (no lost updates); writes from a form the user edited for minutes use a version column, so a stale save is refused instead of overwriting.</p>`,
      sql: `ALTER TABLE patients ADD COLUMN profile_version int NOT NULL DEFAULT 1;
UPDATE patients SET profile = jsonb_set(profile, '{consent}', 'true'), profile_version = profile_version + 1 WHERE id = 7 RETURNING profile_version;
UPDATE patients SET profile = profile || '{"lang": "ta"}', profile_version = profile_version + 1 WHERE id = 7 AND profile_version = 1 RETURNING profile_version;
SELECT id, profile -> 'consent' AS consent, profile ->> 'lang' AS lang, profile_version FROM patients WHERE id = 7;`,
      insight: `The second UPDATE matched no row: it was based on version 1, and the row is at version 2. The app reloads, shows the user the change, and lets them save again.` },
    { kind: 'try', title: 'One operation, one transaction', short: 'Boundaries',
      scene: data(`SELECT 'patients' AS t, count(*) FROM patients WHERE id = 5000 UNION ALL SELECT 'partner_patients', count(*) FROM partner_patients WHERE patient_id = 5000`, 'Did a half-done enrollment survive?'),
      text: `<p>"Register a partner patient" writes two tables. In two transactions, a failure after the first leaves an orphan patient. In one, the failure rolls back both. The step runs the safe version, with a failure in the second write.</p>`,
      sql: `BEGIN;
INSERT INTO patients (id, site_id, study_id, first_name, last_name, status, created_at) VALUES (5000, 1, 1, 'Nila', 'Menon', 'screening', now());
INSERT INTO partner_patients (study_id, external_id, patient_id) VALUES (1, 'P5000', 5000);
INSERT INTO partner_patients (study_id, external_id, patient_id) VALUES (2, 'X1', 1);
COMMIT;`,
      keepGoing: true,
      insight: `The third insert repeats an existing partner record (study 2, X1, patient 1), which conflicts with the first unique rule from step 3, so the whole registration rolls back, patient 5000 included. Map each API endpoint to the transactions it opens; more than one per business operation is a finding.` },
    check([
      { q: 'UNIQUE (study_id, external_id) exists, yet duplicate partner rows with NULL external_id appear. Why?', o: ['A bug', 'NULLs are distinct by default, so they never conflict', 'The index is invalid', 'Replication'], a: 1, why: 'Use NULLS NOT DISTINCT or a partial unique index.' },
      { q: 'An ingestion job does SELECT ... then INSERT if no row was found. What can go wrong with two workers?', o: ['Nothing', 'Both see no row and both insert: a duplicate (or a unique violation)', 'Deadlock always', 'It is slower only'], a: 1, why: 'Use INSERT ... ON CONFLICT on a unique key.' },
      { q: 'Which write path needs a version column rather than jsonb_set?', o: ['A worker adding one tag', 'A user editing a whole profile form for several minutes, then saving', 'A counter increment', 'An append-only log'], a: 1, why: 'The user\'s edit is based on what they saw; a stale save should be refused, not merged blindly.' },
    ]),
    teach('List three write paths in your own application, and for each say which concurrency risk it has, which transaction boundary it needs and which pattern from Phase 6 you\'d apply.'),
  ]
},
{
  id: 'm49', n: '49', phase: 11, title: 'Database health audit', mins: 40,
  sub: 'Baseline the numbers that show a database\'s health, and keep snapshots so you can see trends.',
  learn: ['HOT update ratio', 'Dead tuple count', 'Heap and index sizes', 'TOAST size', 'Index usage', 'Heap fetches', 'Cache hit ratio', 'Temporary blocks', 'Transaction duration', 'Lock wait duration', 'WAL generation', 'Query p95 and p99'],
  setup: BASE + `
UPDATE patients SET status = 'screening' WHERE id % 7 = 0;
UPDATE patients SET created_at = created_at + interval '1 second' WHERE id % 11 = 0;
SELECT pg_stat_force_next_flush();`,
  steps: [
    topics([
      ['HOT update ratio', 'n_tup_hot_upd / n_tup_upd per table. Low on update-heavy tables means index write amplification and index bloat.'],
      ['Dead tuple count', 'n_dead_tup and the dead ratio per table: vacuum pressure, and whether autovacuum keeps up.'],
      ['Heap and index sizes', 'pg_relation_size and pg_indexes_size per table, trended weekly: growth you didn\'t expect is bloat or a feature nobody told you about.'],
      ['TOAST size', 'pg_total_relation_size of each TOAST table: large-value overhead and TOAST bloat.'],
      ['Index usage', 'idx_scan per index since the last reset: candidates to drop, and tables read mainly by sequential scans.'],
      ['Heap fetches', 'idx_tup_read vs idx_tup_fetch, and Heap Fetches in plans: whether index-only scans really skip the heap.'],
      ['Cache hit ratio', 'Database and per-table hit ratios as a trend; a drop means the working set outgrew memory.'],
      ['Temporary blocks', 'temp_files and temp_bytes in pg_stat_database, temp_blks_written in pg_stat_statements: sorts and hashes spilling.'],
      ['Transaction duration', 'The oldest open transaction and idle-in-transaction sessions: risks to vacuum and locking.'],
      ['Lock wait duration', 'How long sessions wait on locks: sampled from pg_stat_activity, or from log_lock_waits (logs waits longer than deadlock_timeout).'],
      ['WAL generation', 'Bytes of WAL per hour from pg_stat_wal or LSN differences: write amplification, replica and backup load.'],
      ['Query p95 and p99', 'pg_stat_statements keeps mean, min, max and stddev, not percentiles. Get percentiles from application metrics or a load test.'],
    ], html(NOTE + table(['Metric', 'What it reveals', 'Where it comes from'], [['HOT update ratio', 'Update efficiency', 'pg_stat_user_tables'], ['Dead tuples', 'Vacuum pressure', 'pg_stat_user_tables'], ['Heap and index sizes', 'Storage growth', 'pg_relation_size, pg_indexes_size'], ['TOAST size', 'Large-value overhead', 'pg_class.reltoastrelid'], ['Index usage', 'Redundant indexes', 'pg_stat_user_indexes'], ['Heap fetches', 'Index-only scan effectiveness', 'pg_stat_user_indexes, EXPLAIN'], ['Cache hit ratio', 'Cache efficiency', 'pg_stat_database, pg_statio_*'], ['Temp blocks', 'Sort and hash spills', 'pg_stat_database, pg_stat_statements'], ['Transaction duration', 'Vacuum and lock risk', 'pg_stat_activity'], ['Lock waits', 'Concurrency bottlenecks', 'pg_stat_activity, logs'], ['WAL generation', 'Write amplification', 'pg_stat_wal'], ['p95 / p99', 'Tail latency', 'App metrics, load tests']]))),
    { kind: 'try', title: 'Table health in one query', short: 'Tables',
      scene: data(`SELECT relname, n_live_tup, n_dead_tup, round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) AS dead_pct, round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 1) AS hot_pct, seq_scan, idx_scan, last_autovacuum, last_vacuum FROM pg_stat_user_tables WHERE schemaname = current_schema() ORDER BY n_dead_tup DESC`, 'Per-table health'),
      text: `<p>Sizes split into heap, TOAST and indexes, with the counters next to them. Save this as a view you run weekly.</p>`,
      sql: `SELECT c.relname,
  pg_size_pretty(pg_relation_size(c.oid)) AS heap,
  pg_size_pretty(coalesce(pg_total_relation_size(nullif(c.reltoastrelid, 0)), 0)) AS toast,
  pg_size_pretty(pg_indexes_size(c.oid)) AS indexes,
  pg_size_pretty(pg_total_relation_size(c.oid)) AS total
FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r'
ORDER BY pg_total_relation_size(c.oid) DESC;` },
    { kind: 'try', title: 'Index health', short: 'Indexes',
      scene: data(`SELECT s.relname AS table_, s.indexrelname AS index, s.idx_scan, s.idx_tup_read, s.idx_tup_fetch, pg_size_pretty(pg_relation_size(s.indexrelid)) AS size, i.indisunique AS unique FROM pg_stat_user_indexes s JOIN pg_index i USING (indexrelid) WHERE s.schemaname = current_schema() ORDER BY s.idx_scan, pg_relation_size(s.indexrelid) DESC`, 'Indexes, least used first'),
      text: `<p>Unused large indexes are first in the list. idx_tup_read much larger than idx_tup_fetch suggests entries pointing at dead or invisible rows, or index-only scans.</p>`,
      sql: `SELECT count(*) FROM appointments WHERE patient_id = 42;
SELECT pg_stat_force_next_flush();
SELECT indexrelname, idx_scan FROM pg_stat_user_indexes WHERE schemaname = current_schema() AND idx_scan = 0 AND indexrelname NOT LIKE '%pkey';` },
    { kind: 'try', title: 'Database, sessions and WAL', short: 'Database',
      scene: data(`SELECT datname, round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) AS cache_hit_pct, temp_files, pg_size_pretty(temp_bytes) AS temp, deadlocks, xact_commit, xact_rollback FROM pg_stat_database WHERE datname = current_database()`, 'Database-level health'),
      text: `<p>The rest of the baseline: oldest transactions and lock waits from pg_stat_activity, and WAL volume.</p>`,
      sql: `SELECT max(now() - xact_start) AS oldest_open_transaction, count(*) FILTER (WHERE state = 'idle in transaction') AS idle_in_tx, count(*) FILTER (WHERE wait_event_type = 'Lock') AS waiting_on_locks FROM pg_stat_activity;
SELECT pg_size_pretty(wal_bytes) AS wal_since_reset, wal_records, wal_fpi, stats_reset FROM pg_stat_wal;` },
    { kind: 'try', title: 'Snapshots for trends', short: 'Snapshots',
      scene: data(`SELECT taken_at, relname, n_dead_tup, total_bytes FROM health_snapshots ORDER BY taken_at, relname LIMIT 12`, 'health_snapshots'),
      text: `<p>One baseline tells you little. A table of snapshots, taken daily by a scheduled job, shows trends: a dead count that keeps rising, an index that keeps growing. The second snapshot here comes after some churn. Subtract the first from the last: a negative number means the table shrank or was cleaned.</p>`,
      sql: `CREATE TABLE health_snapshots AS
SELECT now() AS taken_at, s.relname, s.n_live_tup, s.n_dead_tup, s.n_tup_upd, s.n_tup_hot_upd, pg_total_relation_size(s.relid) AS total_bytes
FROM pg_stat_user_tables s WHERE s.schemaname = current_schema();
UPDATE appointments SET kind = kind WHERE id % 5 = 0;
SELECT pg_stat_force_next_flush();
INSERT INTO health_snapshots
SELECT now() + interval '1 day', s.relname, s.n_live_tup, s.n_dead_tup, s.n_tup_upd, s.n_tup_hot_upd, pg_total_relation_size(s.relid)
FROM pg_stat_user_tables s WHERE s.schemaname = current_schema();
SELECT b.relname, b.n_dead_tup - a.n_dead_tup AS dead_growth, pg_size_pretty(b.total_bytes - a.total_bytes) AS size_growth
FROM health_snapshots a JOIN health_snapshots b USING (relname)
WHERE a.taken_at = (SELECT min(taken_at) FROM health_snapshots) AND b.taken_at = (SELECT max(taken_at) FROM health_snapshots) ORDER BY 2 DESC;`,
      insight: `Counters reset on pg_stat_reset() and on some restarts. Keep stats_reset with each snapshot and only compare snapshots from the same window. (The second snapshot's time is shifted a day here to stand for tomorrow's run.)` },
    check([
      { q: 'Which number does pg_stat_statements NOT give you?', o: ['Mean time', 'p95 latency', 'Calls', 'Temp blocks'], a: 1, why: 'It keeps mean, min, max and stddev. Percentiles come from app metrics or load tests.' },
      { q: 'hot_pct is 3 % on your most updated table. What do you look at next?', o: ['Cache hit ratio', 'Which indexes include the updated columns, and the table\'s fillfactor', 'WAL archiving', 'pg_dump'], a: 1, why: 'HOT needs unchanged indexed columns and room on the page.' },
      { q: 'Why store snapshots instead of reading the views when needed?', o: ['The views are slow', 'Counters are cumulative; trends and rates need values over time', 'They\'re required by Postgres', 'For backups'], a: 1, why: 'Growth and rates come from differences between snapshots.' },
    ]),
    teach('Present a one-page health report for a database you know: the twelve metrics, today\'s value of each, and which two you\'d act on first and why.'),
  ]
},
{
  id: 'm50', n: '50', phase: 11, title: 'Production benchmarking framework', mins: 45,
  sub: 'Measuring an optimization properly: data, cache state, percentiles, concurrency, correctness, cost and a decision record.',
  learn: ['Baseline query performance', 'Representative datasets', 'Cold and warm cache tests', 'Before and after indexing', 'Alternative implementations', 'p50, p95 and p99', 'Throughput under concurrency', 'Read vs write performance', 'WAL overhead', 'CPU and I/O consumption', 'Concurrent correctness', 'Result equivalence', 'Infrastructure cost savings', 'Documenting decisions', 'Rollback criteria'],
  setup: BASE,
  steps: [
    topics([
      ['Baseline', 'Measure the current query on current data before changing anything. Without a baseline, an improvement is a story.'],
      ['Representative datasets', 'Production-like row counts, value distributions and skew (Postgres plans depend on them). A copy, a sanitized sample, or generated data shaped like production.'],
      ['Cold and warm cache', 'Run once after a restart or cache drop (cold), then repeatedly (warm). Production usually sits in between; report both.'],
      ['Before and after indexing', 'Measure the target query and the write paths of the table, with and without the index.'],
      ['Alternative implementations', 'Compare rewrites side by side on the same data and cache state, interleaving runs so drift affects both.'],
      ['p50, p95, p99', 'Report the median and the tail from many runs, not one run or the mean.'],
      ['Throughput under concurrency', 'pgbench or a load tool with N clients: transactions per second and latency at each N. Some fixes help one client and hurt fifty.'],
      ['Read vs write performance', 'An index that speeds reads slows writes; measure both on the paths that matter.'],
      ['WAL overhead', 'Bytes of WAL per operation (LSN difference or pg_stat_wal): affects replicas, backups and Aurora I/O.'],
      ['CPU and I/O', 'Buffers per query (EXPLAIN BUFFERS), blocks read, and on Aurora CPUUtilization, VolumeReadIOPs and Database Insights load.'],
      ['Concurrent correctness', 'Run the concurrency scenarios (lost updates, duplicates) against the new code, not just the happy path.'],
      ['Result equivalence', 'Prove old and new queries return the same rows: (A EXCEPT ALL B) and (B EXCEPT ALL A) both empty (without ALL, duplicates go unnoticed), on real data and edge cases.'],
      ['Cost savings', 'Turn the gain into money: fewer vCPUs, a smaller instance, fewer I/O requests, a reader you can remove.'],
      ['Decision records', 'Write down the problem, options, measurements, decision and date, so the next person knows why.'],
      ['Rollback criteria', 'Before shipping, decide what number would make you undo it (p95 worse by 20 %, write latency up by 10 %) and how you would undo it.'],
    ], html(NOTE + `<pre style="margin:0;background:var(--code);border:1px solid var(--rule);border-radius:10px;padding:10px 12px;font:12.5px/1.5 'IBM Plex Mono',monospace;white-space:pre-wrap"># latest_status.sql: a pgbench script
\\set pid random(1, 30000)
SELECT at, kind FROM appointments WHERE patient_id = :pid ORDER BY at DESC LIMIT 1;

# 32 clients, 4 threads, 60 seconds, average latency every 10 s.
# pgbench prints no percentiles: compute p95 and p99 from the --log files.
pgbench -n -c 32 -j 4 -T 60 -P 10 -f latest_status.sql --log --sampling-rate=0.1 mydb</pre>`)),
    { kind: 'try', title: 'Baseline, then before and after', short: 'Before and after',
      scene: data(`SELECT * FROM bench_results ORDER BY id`, 'bench_results'),
      text: `<p>Record every measurement in a table with its label, so results stay comparable. The target: count of a study's screening patients, before and after an index. Reads get faster, inserts get slower: measure both, both times.</p>`,
      sql: `CREATE TABLE bench_results (id int GENERATED ALWAYS AS IDENTITY, label text, runs int, median_ms numeric, p95_ms numeric, p99_ms numeric, max_ms numeric, at timestamptz DEFAULT now());
INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'baseline: no index', * FROM bench($$SELECT count(*) FROM patients WHERE study_id = 7 AND status = 'screening'$$, 30);
INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'baseline: insert 1000 patients', * FROM bench($$INSERT INTO patients (id, site_id, study_id, first_name, last_name, status, created_at) SELECT 1000000 + g + (random() * 1e9)::bigint, 1, 7, 'B', 'B', 'screening', now() FROM generate_series(1, 1000) g$$, 5);
DELETE FROM patients WHERE id > 1000000;   -- take the test rows out again
CREATE INDEX patients_study_status ON patients (study_id, status);
VACUUM ANALYZE patients;
INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'after: (study_id, status) index', * FROM bench($$SELECT count(*) FROM patients WHERE study_id = 7 AND status = 'screening'$$, 30, 10);
INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'after: insert 1000 patients', * FROM bench($$INSERT INTO patients (id, site_id, study_id, first_name, last_name, status, created_at) SELECT 1000000 + g + (random() * 1e9)::bigint, 1, 7, 'B', 'B', 'screening', now() FROM generate_series(1, 1000) g$$, 5);` },
    { kind: 'try', title: 'Prove two queries return the same rows', short: 'Equivalence',
      scene: data(`SELECT 'run the step' AS hint`, 'Counts are in the results panel'),
      text: `<p>Two ways to get each patient's latest appointment, for one site. Before comparing speed, check the results: both EXCEPT ALL directions must return zero rows. ALL also catches a row that comes back twice.</p>`,
      sql: `CREATE TEMP TABLE a_old AS SELECT DISTINCT ON (ap.patient_id) ap.patient_id, ap.at, ap.kind FROM appointments ap JOIN patients p ON p.id = ap.patient_id WHERE p.site_id = 9 ORDER BY ap.patient_id, ap.at DESC, ap.id DESC;
CREATE TEMP TABLE a_new AS SELECT p.id AS patient_id, l.at, l.kind FROM patients p CROSS JOIN LATERAL (SELECT at, kind FROM appointments WHERE patient_id = p.id ORDER BY at DESC, id DESC LIMIT 1) l WHERE p.site_id = 9;
SELECT (SELECT count(*) FROM (SELECT * FROM a_old EXCEPT ALL SELECT * FROM a_new) x) AS only_in_old, (SELECT count(*) FROM (SELECT * FROM a_new EXCEPT ALL SELECT * FROM a_old) y) AS only_in_new, (SELECT count(*) FROM a_old) AS rows_compared;`,
      insight: `Both 0 means equal as sets. If order matters to the API, compare with row numbers too. Run it on edge cases: patients with no appointments, ties on at, NULLs.` },
    { kind: 'try', title: 'Compare implementations fairly', short: 'Compare',
      scene: data(`SELECT label, median_ms, p95_ms, p99_ms FROM bench_results ORDER BY id`, 'bench_results'),
      text: `<p>Interleave runs of the two versions so cache state and background noise affect both equally, and record each round.</p>`,
      sql: `DO $$ BEGIN FOR r IN 1..3 LOOP
  INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'round ' || r || ': DISTINCT ON', * FROM bench($b$SELECT DISTINCT ON (ap.patient_id) ap.patient_id, ap.at FROM appointments ap JOIN patients p ON p.id = ap.patient_id WHERE p.site_id = 9 ORDER BY ap.patient_id, ap.at DESC, ap.id DESC$b$, 10);
  INSERT INTO bench_results (label, runs, median_ms, p95_ms, p99_ms, max_ms) SELECT 'round ' || r || ': LATERAL', * FROM bench($b$SELECT p.id, l.at FROM patients p CROSS JOIN LATERAL (SELECT at FROM appointments WHERE patient_id = p.id ORDER BY at DESC, id DESC LIMIT 1) l WHERE p.site_id = 9$b$, 10);
END LOOP; END $$;
SELECT split_part(label, ': ', 2) AS version, round(avg(median_ms), 3) AS avg_median_ms, max(p95_ms) AS worst_p95_ms FROM bench_results WHERE label LIKE 'round%' GROUP BY 1;` },
    { kind: 'try', title: 'WAL, buffers and cost', short: 'WAL and cost',
      scene: data(`SELECT 'run the step' AS hint`, 'Numbers are in the results panel'),
      text: `<p>Two more columns for the decision: WAL per write (replicas, backups, I/O charges) and buffers per read (CPU and I/O). Then a back-of-the-envelope cost line.</p>`,
      sql: `CREATE TEMP TABLE wal_m (label text, bytes numeric);
DO $$ DECLARE l pg_lsn; BEGIN
  l := pg_current_wal_insert_lsn(); UPDATE patients SET status = 'screening' WHERE study_id = 3; INSERT INTO wal_m VALUES ('update study 3 status', pg_current_wal_insert_lsn() - l);
END $$;
SELECT label, pg_size_pretty(bytes) AS wal FROM wal_m;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT count(*) FROM patients WHERE study_id = 7 AND status = 'screening';
SELECT 2000000 AS calls_per_day, round(2000000 * (5.0 - 0.3) / 1000 / 3600, 2) AS cpu_hours_saved_per_day_if_5ms_becomes_0_3ms;`,
      insight: `CPU hours saved per day, divided by 24, is roughly how many vCPUs you free up. On Aurora Standard, also count the read and write I/O requests you no longer make.` },
    { kind: 'try', title: 'The decision record', short: 'Decision',
      scene: html(`<pre style="margin:0;background:var(--code);border:1px solid var(--rule);border-radius:10px;padding:10px 12px;font:12.5px/1.55 'IBM Plex Mono',monospace;white-space:pre-wrap">Decision: index patients (study_id, status)        2026-12-28
Problem   Screening counts per study: p95 18 ms, 2 M calls/day,
          top of pg_stat_statements by total time.
Options   1. (study_id, status) B-tree   2. partial index per status
          3. cached counts table
Measured  baseline p50 ? / p95 ? ms; option 1 p50 ? / p95 ? ms
          write path +? % ; WAL per insert +? bytes; index ? MB
Correct   EXCEPT ALL both ways: 0 / 0 rows
Decision  Option 1: largest read gain, small write cost
Rollback  if insert p95 rises > 10 % or CPU does not drop within
          a week: DROP INDEX CONCURRENTLY patients_study_status
Owner     …</pre>`),
      text: `<p>Fill the template from your bench_results. Keep these next to the migration, so anyone can see why the index exists and when to remove it.</p>`,
      sql: `SELECT label, median_ms, p95_ms FROM bench_results WHERE label NOT LIKE 'round%' ORDER BY id;` },
    check([
      { q: 'A rewrite is 40 % faster in your benchmark. What must you check before shipping?', o: ['Nothing', 'That it returns the same rows (EXCEPT both ways), on realistic data, and that write paths and concurrency aren\'t worse', 'Only the plan', 'The query text length'], a: 1, why: 'Fast and wrong is a bug; fast on toy data is a guess.' },
      { q: 'Why interleave runs of version A and B?', o: ['It is faster', 'So cache warming and background noise affect both versions equally', 'pgbench requires it', 'To save WAL'], a: 1, why: 'Running all of A then all of B biases toward whichever ran warmer.' },
      { q: 'What should a rollback criterion look like?', o: ['"If it seems slow"', 'A measurable threshold and an action: "if insert p95 rises more than 10 %, drop the index concurrently"', '"Never roll back"', '"Ask the DBA"'], a: 1, why: 'Decide in advance, with numbers, and know the undo command.' },
    ]),
    teach('Write the benchmarking plan for one real optimization you want to make: dataset, cache state, the numbers you\'d record, how you\'d prove correctness, the cost estimate and the rollback rule.'),
  ]
},
];
