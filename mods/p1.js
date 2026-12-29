import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

export const P1 = [
{
  id: 'm1', n: '1', phase: 1, title: 'Relational database fundamentals', mins: 25,
  sub: 'Tables, keys, cardinality and the normal forms, plus where Postgres sits among other databases.',
  learn: ['RDBMS architecture', 'Tables, rows, columns and schemas', 'Relational algebra', 'Primary, foreign, natural, surrogate and composite keys', 'Cardinality and selectivity', 'OLTP vs OLAP', 'Row-oriented vs column-oriented databases', 'PostgreSQL vs MySQL vs DuckDB vs Synapse', 'Normalization: 1NF, 2NF, 3NF, BCNF', 'Denormalization and its trade-offs'],
  setup: trial({ patients: 2000 }),
  steps: [
    topics([
      ['RDBMS architecture', 'A relational database management system takes SQL from a client, parses and plans it, runs the plan against tables stored as pages on disk, and wraps it all in transactions so many clients can work at once without corrupting data.'],
      ['Tables, rows, columns and schemas', 'A table is a set of rows that all have the same columns, and each column has one type. A schema is a namespace that groups tables, views and functions inside one database.'],
      ['Relational algebra', 'The maths underneath SQL: selection (filter rows), projection (pick columns), join, union, difference and rename. Every query you write is turned into a tree of these operations, and the planner rearranges that tree.'],
      ['Keys', 'A primary key identifies each row. A natural key is a real-world value (an email); a surrogate key is invented (an id sequence or UUID). A composite key spans several columns. A foreign key points at another table\'s key and keeps the two consistent.'],
      ['Cardinality and selectivity', 'Cardinality is how many distinct values a column has, or how many rows a step returns. Selectivity is the fraction of rows a condition keeps: 0.01 means 1 in 100. The planner lives on these two numbers.'],
      ['OLTP vs OLAP', 'OLTP (transaction processing) runs many small reads and writes that touch few rows, like an API. OLAP (analytics) runs few large queries that scan and aggregate millions of rows, like a dashboard.'],
      ['Row vs column storage', 'A row store keeps each row\'s values together, which suits fetching or changing whole rows. A column store keeps each column\'s values together, which suits scanning a few columns of many rows and compresses far better.'],
      ['PostgreSQL vs MySQL vs DuckDB vs Synapse', 'Postgres and MySQL are general-purpose row stores for OLTP. DuckDB is a columnar analytics engine that runs inside your program. Azure Synapse dedicated SQL pools spread columnar tables across many nodes for warehouse-scale OLAP. They are still supported, but Microsoft now tells new users to start with Fabric Data Warehouse.'],
      ['Normalization', 'Storing each fact once. 1NF: one value per cell. 2NF: no column depends on only part of a composite key. 3NF: no column depends on another non-key column. BCNF: every determinant is a candidate key.'],
      ['Denormalization', 'Copying data on purpose, such as a site name onto each patient row, so reads need fewer joins. You pay for it with more storage and the job of keeping the copies in step.'],
    ], html(stack([
      ['Client', 'psql, your FastAPI app, a BI tool. Sends SQL over a connection.'],
      ['Parser and rewriter', 'Checks the SQL and turns it into a tree. Views are expanded here.'],
      ['Planner', 'Turns the tree of relational operations into the cheapest plan it can find.'],
      ['Executor', 'Runs the plan, pulling rows up through scan, join and sort nodes.'],
      ['Storage', 'Tables and indexes as 8 KB pages, cached in shared memory, made durable by the WAL.'],
    ]))),
    { kind: 'try', title: 'Relational algebra, written as SQL', short: 'Algebra',
      scene: data([[`SELECT * FROM sites ORDER BY id LIMIT 6`, 'sites (first 6 of 40)'], [`SELECT * FROM studies ORDER BY id LIMIT 6`, 'studies (first 6 of 25)']]),
      text: `<p>Each relational operation has a SQL spelling. <b>Selection</b> is <code>WHERE</code>, <b>projection</b> is the column list, <b>join</b> is <code>JOIN</code>, <b>union</b> and <b>difference</b> are <code>UNION</code> and <code>EXCEPT</code>.</p>
<p>Run them one at a time and match each result to its operation. The last query is a difference: sites with no patients in study 1.</p>`,
      sql: `-- selection and projection
SELECT id, name FROM sites WHERE region = 'eu';
-- join
SELECT p.id, p.last_name, s.name AS site FROM patients p JOIN sites s ON s.id = p.site_id WHERE p.id <= 3;
-- union
SELECT region FROM sites WHERE id <= 2 UNION SELECT region FROM sites WHERE id BETWEEN 3 AND 4;
-- difference
SELECT id FROM sites EXCEPT SELECT site_id FROM patients WHERE study_id = 1 ORDER BY 1;`,
      insight: `SQL works on <b>bags</b>, not sets: a plain SELECT can return duplicate rows. <code>UNION</code> and <code>EXCEPT</code> remove duplicates; <code>UNION ALL</code> and <code>EXCEPT ALL</code> keep them.` },
    { kind: 'try', title: 'Keys, cardinality and selectivity', short: 'Selectivity',
      scene: data(`SELECT status, count(*) AS rows, round(count(*) / 2000.0, 3) AS selectivity FROM patients GROUP BY status ORDER BY 2 DESC`, 'Selectivity of status = …, over 2,000 patients'),
      text: `<p><code>patients.id</code> is a <b>surrogate</b> primary key. <code>studies.code</code> is a <b>natural</b> key, made UNIQUE. <code>site_id</code> and <code>study_id</code> are <b>foreign keys</b>.</p>
<p>Count distinct values to get each column's <b>cardinality</b>. A condition on a high-cardinality column like email is very selective; one on status is not. Indexes help selective conditions most.</p>`,
      sql: `SELECT count(*) AS rows,
       count(DISTINCT id) AS ids,
       count(DISTINCT email) AS emails,
       count(DISTINCT status) AS statuses,
       count(DISTINCT site_id) AS sites
FROM patients;
SELECT conname, contype, conrelid::regclass AS on_table, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND contype <> 'n' ORDER BY conrelid::regclass::text, contype;`,
      insight: `contype <b>p</b> is a primary key, <b>u</b> unique, <b>f</b> foreign key. (From PG 18, NOT NULL rules are listed here too, as <b>n</b>; this query hides them.) count(DISTINCT email) is below 2,000 because NULLs are not counted: every 17th patient has no email.` },
    { kind: 'try', title: 'Normalization, by breaking it first', short: 'Normal forms',
      scene: data(`SELECT * FROM visits_flat ORDER BY patient_id, visit_no`, 'visits_flat: one wide table'),
      text: `<p><code>visits_flat</code> repeats the site's name and region on every visit. Its key is (patient_id, visit_no), but <code>site_name</code> depends only on <code>site_id</code>. That breaks 3NF, and it lets the copies disagree: an <b>update anomaly</b>.</p>
<p>Rename the site in one row only, then find the disagreement. Then split the table so each fact lives once.</p>`,
      sql: `CREATE TABLE visits_flat AS
SELECT p.id AS patient_id, v AS visit_no, s.id AS site_id, s.name AS site_name, s.region
FROM patients p JOIN sites s ON s.id = p.site_id CROSS JOIN generate_series(1, 2) v
WHERE p.id IN (40, 80);
UPDATE visits_flat SET site_name = 'Renamed site' WHERE patient_id = 40 AND visit_no = 1;
SELECT site_id, array_agg(DISTINCT site_name) AS names FROM visits_flat GROUP BY site_id HAVING count(DISTINCT site_name) > 1;
-- normalized: the site facts live in sites, visits keep only the key
CREATE TABLE visits AS SELECT patient_id, visit_no, site_id FROM visits_flat;
SELECT v.*, s.name, s.region FROM visits v JOIN sites s ON s.id = v.site_id ORDER BY 1, 2;`,
      insight: `<b>Denormalizing</b> is that same copy made on purpose, to skip a join on a hot read path. Do it with a plan for keeping copies in step: a trigger or a rebuild job (Modules 38 and 39). A generated column can't do it, because it sees only its own row.` },
    { kind: 'concept', title: 'Row stores, column stores and four databases', short: 'Engines',
      scene: html(table(['', 'PostgreSQL', 'MySQL (InnoDB)', 'DuckDB', 'Azure Synapse (dedicated pool)'], [
        ['Built for', 'OLTP, plus decent analytics', 'OLTP', 'OLAP on one machine', 'OLAP at warehouse scale'],
        ['Layout', 'Row store: heap pages plus separate indexes', 'Row store: rows live inside the primary-key B-tree (clustered)', 'Column store, compressed row groups', 'Columnstore by default, spread across 60 distributions'],
        ['Runs as', 'Server, one process per connection', 'Server, one thread per connection', 'Library inside your process', 'Managed MPP service'],
        ['Concurrency', 'MVCC with old versions in the table itself', 'MVCC with old versions in undo logs', 'MVCC, aimed at few writers', 'Built for loads, not many small writes'],
        ['Good at', 'Transactions, rich types, extensions', 'Simple high-rate OLTP', 'Fast scans of files and tables', 'Huge joins and aggregates'],
      ])),
      text: `<p>A <b>row store</b> puts all of one row's values next to each other. Reading one patient, or updating one, touches one place. Postgres and MySQL are row stores, which is why they suit APIs.</p>
<p>A <b>column store</b> puts each column's values together. Summing one column over 100 million rows reads only that column, and similar values side by side compress well. DuckDB and Synapse work this way.</p>
<p>The biggest difference between Postgres and MySQL for this course is layout. Postgres keeps rows in an unordered <b>heap</b> and every index, primary key included, points into it. InnoDB stores the rows inside the primary key's B-tree, and other indexes point at the primary key.</p>`,
      insight: `<b>OLTP vs OLAP</b> is about the shape of the work, not the size of the data. One API call that reads 3 rows is OLTP even on a 2 TB table.` },
    check([
      { q: 'patients has 2,000 rows and 300 of them have status = \'screening\'. What is the selectivity of status = \'screening\'?', o: ['300', '0.15', '6.7', '0.85'], a: 1, why: 'Selectivity is the fraction of rows kept: 300 / 2000 = 0.15.' },
      { q: 'A table keyed on (patient_id, visit_no) also stores patient_name. Which normal form does that break first?', o: ['1NF', '2NF', '3NF only', 'None'], a: 1, why: 'patient_name depends on only part of the composite key (patient_id), which is a partial dependency. 2NF forbids that.' },
      { q: 'Why does InnoDB\'s secondary index lookup usually cost one more B-tree search than in Postgres?', o: ['InnoDB has no secondary indexes', 'Its secondary indexes store the primary key, so a second search through the clustered index finds the row', 'Postgres caches all rows in memory', 'Postgres indexes store whole rows'], a: 1, why: 'Postgres indexes store a heap address (ctid) and go straight to the page. InnoDB secondaries store the primary key value, then search the primary-key tree.' },
    ]),
    teach('Explain to a new teammate why a column store answers "average age of 100 million patients" faster than Postgres, and why Postgres answers "show me patient 42" faster. Use the words row store, column store, OLTP and OLAP.'),
  ]
},
{
  id: 'm2', n: '2', phase: 1, title: 'PostgreSQL architecture', mins: 25,
  sub: 'Processes, clusters, databases and schemas, and the catalogs that describe them.',
  learn: ['Server and client architecture', 'Database clusters', 'Databases vs schemas', 'search_path and default schemas', 'Backend processes', 'Connection lifecycle', 'System catalogs', 'Background workers', 'Extensions'],
  setup: `CREATE TABLE notes (id int PRIMARY KEY, body text);`,
  steps: [
    topics([
      ['Server and client', 'Clients speak the Postgres wire protocol over TCP or a Unix socket. The server listens on one port (5432 by default) and does all the work; clients only send SQL and read results.'],
      ['Database cluster', 'One running server and its data directory. A cluster holds many databases, shares one WAL and one set of roles, and is what you start, stop, back up and replicate.'],
      ['Databases vs schemas', 'A connection belongs to exactly one database and cannot query another database directly. Schemas are namespaces inside a database, and one query can join tables from many schemas.'],
      ['search_path', 'The list of schemas Postgres looks in for an unqualified name. The default is "$user", public. Creating a table without a schema puts it in the first schema on the path that exists.'],
      ['Backend processes', 'For each connection the main postgres process (the postmaster) forks a backend process. It parses, plans and runs that client\'s queries, and dies when the client disconnects.'],
      ['Connection lifecycle', 'Connect, authenticate (pg_hba.conf), fork a backend, run queries, disconnect. The fork and the backend\'s private memory make connections expensive, which is why apps use pools.'],
      ['System catalogs', 'Postgres describes itself in tables: pg_class (tables, indexes), pg_attribute (columns), pg_namespace (schemas), pg_index, pg_constraint, pg_proc (functions). Views like information_schema sit on top.'],
      ['Background workers', 'Processes with no client: checkpointer, background writer, WAL writer, autovacuum launcher and workers, archiver, WAL senders for replicas, the logical replication launcher, and parallel query workers.'],
      ['Extensions', 'Packages of types, functions, operators and index methods added with CREATE EXTENSION. pg_trgm, pg_stat_statements, pageinspect and PostGIS are extensions.'],
    ], html(stack([
      ['postmaster (the main postgres process)', 'Listens on the port, forks a backend for each new connection, restarts things that crash.'],
      ['One backend per connection', 'Parses, plans and runs your SQL with its own work_mem and caches.'],
      ['Shared memory', 'shared_buffers (cached pages), WAL buffers, the lock table, statistics.'],
      ['Background processes', 'checkpointer · background writer · WAL writer · autovacuum · archiver · WAL senders'],
      ['Data directory', 'base/ (databases), pg_wal/ (the WAL), global/ (shared catalogs), pg_xact/ (commit status)'],
    ], [1]))),
    { kind: 'try', title: 'Who is connected, and as what', short: 'Processes',
      scene: data(`SELECT pid, backend_type, state, left(query, 50) AS query FROM pg_stat_activity ORDER BY pid`, 'pg_stat_activity'),
      text: `<p><code>pg_stat_activity</code> has one row per server process. On a normal server you'd see client backends next to the checkpointer, background writer, WAL writer and autovacuum launcher.</p>
<p>The Postgres in this page runs in single-user mode inside your browser, so it has one backend: yours. The second query shows the background-process settings that would apply on a server.</p>`,
      sql: `SELECT pg_backend_pid() AS my_pid, current_database(), current_user, version();
SELECT name, setting, short_desc FROM pg_settings
WHERE name IN ('max_connections', 'autovacuum_max_workers', 'max_worker_processes', 'max_parallel_workers', 'checkpoint_timeout', 'bgwriter_delay')
ORDER BY name;`,
      note: `On a real server, try <code>SELECT backend_type, count(*) FROM pg_stat_activity GROUP BY 1;</code>. Aurora and RDS add their own internal processes to that list.` },
    { kind: 'try', title: 'Databases, schemas and search_path', short: 'search_path',
      scene: data([[`SELECT nspname AS schema, (SELECT count(*) FROM pg_class c WHERE c.relnamespace = n.oid AND relkind = 'r') AS tables FROM pg_namespace n WHERE nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%' ORDER BY 1`, 'Schemas in this database'], [`SHOW search_path`, 'search_path']]),
      text: `<p>This lesson runs in a schema called <code>m2</code>, and the site puts it first on <code>search_path</code>. So <code>notes</code> means <code>m2.notes</code>.</p>
<p>Make a second <code>notes</code> in another schema and watch which one an unqualified name finds as you change the path. <code>pg_catalog</code> is searched first even though the path doesn't show it. If you name it in the path, it is searched at the place where you put it.</p>`,
      sql: `CREATE SCHEMA IF NOT EXISTS archive;
CREATE TABLE IF NOT EXISTS archive.notes (id int, body text);
INSERT INTO archive.notes VALUES (1, 'from archive');
INSERT INTO notes VALUES (1, 'from m2') ON CONFLICT DO NOTHING;
SELECT * FROM notes;
SET search_path TO archive, m2, public;
SELECT * FROM notes;
SET search_path TO m2, public;
SELECT 'qualified names never depend on the path' AS tip, (SELECT body FROM archive.notes LIMIT 1);`,
      insight: `Security: a function that runs with its owner's rights (SECURITY DEFINER) should set its own search_path. Otherwise a user can put a schema first with a look-alike function or table.` },
    { kind: 'try', title: 'Postgres describes itself in tables', short: 'Catalogs',
      scene: data(`SELECT c.relname, c.relkind, c.oid, c.relfilenode, c.relpages, c.reltuples, n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() ORDER BY c.oid`, 'pg_class rows for this schema'),
      text: `<p>Every table, index, sequence and view is a row in <code>pg_class</code>. Its columns are rows in <code>pg_attribute</code>. The table <code>notes</code> made two pg_class rows: the table (relkind <b>r</b>) and its primary-key index (<b>i</b>).</p>
<p>Query the catalogs yourself. <code>information_schema</code> gives the same facts in a portable SQL-standard shape.</p>`,
      sql: `SELECT attnum, attname, atttypid::regtype AS type, attnotnull, attlen
FROM pg_attribute WHERE attrelid = 'notes'::regclass AND attnum > 0 ORDER BY attnum;
SELECT table_schema, table_name, column_name, data_type
FROM information_schema.columns WHERE table_name = 'notes' ORDER BY table_schema, ordinal_position;
SELECT extname, extversion FROM pg_extension ORDER BY 1;`,
      insight: `attnum below 1 are the system columns every row has: ctid (-1), xmin (-2), cmin (-3), xmax (-4), cmax (-5) and tableoid (-6). Module 12 shows where they live on disk.` },
    check([
      { q: 'Your app opens a connection to database "trials". Can one query join trials.public.patients with a table in database "billing"?', o: ['Yes, with billing.public.table', 'No, a connection sees one database; use a foreign data wrapper or a second connection', 'Yes, if both are in the same schema', 'Only as superuser'], a: 1, why: 'Schemas are namespaces inside one database. Crossing databases needs postgres_fdw, dblink or another connection.' },
      { q: 'Why do production apps put a pool such as PgBouncer or SQLAlchemy\'s pool in front of Postgres?', o: ['Postgres can only take one connection', 'Each connection forks a process with its own memory, so opening many is slow and costly', 'Pools make queries use indexes', 'Pools replace the WAL'], a: 1, why: 'Fork, authentication and backend warm-up cost milliseconds and megabytes. A pool reuses a few connections for many requests.' },
      { q: 'Which process writes dirty pages to disk at a checkpoint?', o: ['The client backend that changed them', 'The checkpointer', 'The autovacuum launcher', 'The WAL sender'], a: 1, why: 'The checkpointer flushes all dirty buffers at each checkpoint. The background writer trickles some out in between.' },
    ]),
    teach('A colleague asks: "When my FastAPI app runs a SELECT, which Postgres processes are involved, and what does search_path have to do with which table it reads?" Answer from the TCP connection to the result.'),
  ]
},
{
  id: 'm3', n: '3', phase: 1, title: 'Data types and storage choices', mins: 35,
  sub: 'What each type costs on disk and in an index, and the traps in time zones and casts.',
  learn: ['Integer, bigint, numeric and floating point', 'UUID vs bigint primary keys', 'VARCHAR vs TEXT vs CHAR', 'Boolean and ENUM', 'JSON vs JSONB', 'Arrays', 'Date, timestamp and timestamptz', 'Time zone conversions', 'Range and multirange types', 'Custom types and domains', 'Casting and implicit conversions', 'Storage and performance of types'],
  setup: ``,
  steps: [
    topics([
      ['integer, bigint, numeric, floating point', 'smallint is 2 bytes, integer 4, bigint 8. numeric is exact decimal of variable length and slow to compute. real and double precision are binary floating point: fast but inexact, so never use them for money.'],
      ['UUID vs bigint keys', 'A UUID is 16 bytes, a bigint 8. Random UUIDs (version 4) land all over the index, so inserts touch many pages. Time-ordered UUIDs (version 7, uuidv7() in PG 18+) append like a sequence while staying globally unique.'],
      ['VARCHAR vs TEXT vs CHAR', 'text and varchar are stored the same way; varchar(n) only adds a length check. char(n) pads with spaces to n. Comparisons with = ignore them, but LIKE and regular expressions don\'t, which surprises people. Prefer text with a CHECK if you need a limit.'],
      ['Boolean and ENUM', 'boolean is 1 byte. An enum is 4 bytes, sorts in the order the labels were declared, and adding a label is cheap but removing one is not supported.'],
      ['JSON vs JSONB', 'json stores the text exactly as given (spaces, key order, duplicate keys). jsonb parses it into a binary form: keys sorted, duplicates removed, fast to search, and indexable with GIN.'],
      ['Arrays', 'Any type can be an array: text[], int[]. Good for small lists you read whole. Search inside them with = ANY() or @>. A GIN index can serve @>, but not = ANY().'],
      ['date, timestamp, timestamptz', 'date is 4 bytes, timestamp and timestamptz 8. timestamptz stores an instant in UTC and shows it in your session\'s TimeZone. timestamp stores a wall-clock time with no zone at all.'],
      ['Time zone conversions', 'AT TIME ZONE converts both ways: timestamptz AT TIME ZONE \'Asia/Kolkata\' gives that local wall time; timestamp AT TIME ZONE \'Asia/Kolkata\' says "this wall time was in Kolkata" and gives the instant.'],
      ['Range and multirange types', 'int4range, numrange, tstzrange, daterange hold a span with inclusive [ or exclusive ( bounds. Multiranges (PG 14+) hold several spans. Operators like && (overlaps) and @> (contains) work with GiST indexes.'],
      ['Custom types and domains', 'A domain is an existing type plus constraints, such as an email domain with a CHECK. CREATE TYPE makes composite types (a row shape), enums and ranges.'],
      ['Casts and implicit conversions', 'value::type or CAST(value AS type). Postgres converts some types silently, such as int to bigint in comparisons. A comparison that casts the column, not the constant, can stop an index from being used.'],
      ['Storage and performance', 'Smaller types mean more rows per page, more rows in cache and smaller indexes. Column order matters too: Postgres aligns 8-byte values on 8-byte boundaries, so a bool next to a bigint wastes 7 bytes.'],
    ], data(`SELECT t AS type, typlen AS bytes, typalign AS align FROM (VALUES ('boolean'), ('smallint'), ('integer'), ('bigint'), ('real'), ('double precision'), ('numeric'), ('uuid'), ('date'), ('timestamptz'), ('text'), ('jsonb')) v(t) JOIN pg_type ON oid = t::regtype ORDER BY typlen DESC, 1`, 'Fixed size per value (-1 means variable length)')),
    { kind: 'try', title: 'Exact, inexact and how big', short: 'Numbers',
      scene: data(`SELECT 0.1::float8 + 0.2::float8 AS float_sum, 0.1::numeric + 0.2::numeric AS numeric_sum, (0.1::float8 + 0.2::float8) = 0.3 AS float_equal`, 'The classic floating point surprise'),
      text: `<p>Floating point stores binary fractions, so 0.1 has no exact form. numeric stores decimal digits and is exact. Measure what each costs per value with <code>pg_column_size</code>.</p>`,
      sql: `SELECT pg_column_size(1::smallint) AS smallint_b, pg_column_size(1::int) AS int_b, pg_column_size(1::bigint) AS bigint_b,
       pg_column_size(1.5::float8) AS float8_b, pg_column_size(1.5::numeric) AS numeric_small_b,
       pg_column_size(123456789.123456789::numeric) AS numeric_big_b;
SELECT 2147483647::int + 1;`,
      err: true,
      insight: `The last statement fails on purpose: integer overflows at 2,147,483,647. An id column that might pass 2 billion rows over its life should be bigint from day one, because changing it later rewrites the table.` },
    { kind: 'try', title: 'UUID vs bigint keys, measured', short: 'UUID vs bigint',
      scene: data(`SELECT relname AS index, pg_relation_size(oid) / 8192 AS pages, pg_size_pretty(pg_relation_size(oid)) AS size FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('k_big_pkey', 'k_v4_pkey', 'k_v7_pkey') ORDER BY 1`, 'Primary key index sizes, 20,000 rows each'),
      text: `<p>Three tables of 20,000 rows: a bigint key, a random UUID (v4) and a time-ordered UUID (v7, built in from PG 18). The UUID indexes are bigger because each key is twice the size.</p>
<p>The v4 index is bigger still: random keys land in the middle of full pages, which split in half and stay half empty. v7 keys arrive in order, so they fill pages left to right like a sequence.</p>`,
      sql: `CREATE TABLE k_big (id bigint PRIMARY KEY);
CREATE TABLE k_v4 (id uuid PRIMARY KEY);
CREATE TABLE k_v7 (id uuid PRIMARY KEY);
INSERT INTO k_big SELECT g FROM generate_series(1, 20000) g;
INSERT INTO k_v4 SELECT gen_random_uuid() FROM generate_series(1, 20000);
INSERT INTO k_v7 SELECT uuidv7() FROM generate_series(1, 20000);
SELECT 'v4' AS kind, id FROM k_v4 LIMIT 2;
SELECT 'v7' AS kind, id FROM k_v7 LIMIT 2;`,
      note: `uuidv7() needs PostgreSQL 18 or later. On older versions, including many Aurora versions, generate v7 UUIDs in the application. Check your Aurora engine version first.`,
      insight: `A random UUID also hurts the cache: recent inserts are spread over the whole index, so the "hot" part of the index is all of it.` },
    { kind: 'try', title: 'Text types, enums and booleans', short: 'Text and enums',
      scene: data(`SELECT 'ab '::char(5) = 'ab'::char(5) AS char_trims, length('ab'::char(5)) AS char_len, octet_length('ab'::char(5)) AS char_bytes, 'ab '::varchar = 'ab' AS varchar_trims`, 'char(n) pads, and hides it'),
      text: `<p>text and varchar are the same on disk. char(n) pads to n with spaces and ignores trailing spaces when comparing with = (but not in LIKE or regular expressions), which is rarely what anyone wants.</p>
<p>An enum sorts in the order you declared its labels, not alphabetically.</p>`,
      sql: `CREATE TYPE visit_status AS ENUM ('scheduled', 'checked_in', 'completed', 'cancelled');
CREATE TABLE visits (id int, status visit_status, done boolean);
INSERT INTO visits VALUES (1, 'completed', true), (2, 'scheduled', false), (3, 'checked_in', null);
SELECT * FROM visits ORDER BY status;
SELECT pg_column_size('completed'::visit_status) AS enum_bytes, pg_column_size('completed'::text) AS text_bytes, pg_column_size(true) AS bool_bytes;
ALTER TYPE visit_status ADD VALUE 'no_show' AFTER 'checked_in';
SELECT enumlabel, enumsortorder FROM pg_enum WHERE enumtypid = 'visit_status'::regtype ORDER BY enumsortorder;`,
      insight: `<code>ADD VALUE ... AFTER</code> gives the new label a fractional sort order (2.5 here) so nothing is rewritten. There is no DROP VALUE: to remove a label you make a new type and convert the column.` },
    { kind: 'try', title: 'JSON vs JSONB, and arrays', short: 'JSONB',
      scene: data(`SELECT '{"b": 1, "a": 2, "a": 3}'::json AS as_json, '{"b": 1, "a": 2, "a": 3}'::jsonb AS as_jsonb`, 'Same input text'),
      text: `<p>json keeps your text exactly, duplicates and all. jsonb keeps the last value of each key, sorts keys by length then bytes, and can be searched with operators like <code>@&gt;</code> and <code>?</code>.</p>`,
      sql: `SELECT '{"lang": "hi", "tags": ["vip", "spanish"]}'::jsonb @> '{"tags": ["vip"]}' AS has_vip_tag,
       '{"lang": "hi"}'::jsonb ? 'lang' AS has_lang_key,
       '{"lang": "hi"}'::jsonb ->> 'lang' AS lang_as_text,
       jsonb_set('{"a": {"b": 1}}', '{a,b}', '2') AS after_set;
SELECT ARRAY['vip', 'spanish'] @> ARRAY['vip'] AS array_contains, 'vip' = ANY (ARRAY['vip', 'spanish']) AS any_match,
       pg_column_size(ARRAY[1, 2, 3]) AS int_array_bytes;`,
      insight: `Changing one key with jsonb_set still writes a whole new copy of the value, and of the row. Module 15 measures that cost on large profiles.` },
    { kind: 'try', title: 'timestamp vs timestamptz, and time zones', short: 'Time zones',
      scene: data(`SELECT current_setting('TimeZone') AS session_time_zone`, 'This session'),
      text: `<p>A timestamptz is an instant. Postgres stores it in UTC and prints it in the session's <code>TimeZone</code>. A timestamp is a wall-clock reading with no zone, so the same value means different instants in Mumbai and New York.</p>
<p>Book a 9:00 visit at a Kolkata site and see it from New York. Values are cast to text here so you see exactly what Postgres prints.</p>`,
      sql: `SET TimeZone = 'UTC';
SELECT (timestamp '2026-03-10 09:00' AT TIME ZONE 'Asia/Kolkata')::text AS kolkata_9am_as_instant;
SELECT ((timestamp '2026-03-10 09:00' AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'America/New_York')::text AS same_instant_in_new_york;
SET TimeZone = 'Asia/Kolkata';
SELECT (timestamptz '2026-03-10 03:30+00')::text AS shown_in_kolkata, (timestamp '2026-03-10 03:30')::text AS plain_timestamp;
SELECT (timestamptz '2026-03-08 12:00 America/New_York' - timestamptz '2026-03-07 12:00 America/New_York')::text AS across_dst_change;
RESET TimeZone;`,
      insight: `The last result is 23:00:00, not 24 hours: clocks in New York jumped forward on 8 March 2026. Store instants as timestamptz, store each site's zone name (like America/New_York), and convert at the edges.` },
    { kind: 'try', title: 'Ranges, domains and composite types', short: 'Ranges and domains',
      scene: data(`SELECT int4range(1, 5) AS half_open, int4range(1, 5, '[]') AS closed, int4range(1, 5) @> 5 AS contains_5, '{[1,3), [7,9)}'::int4multirange @> 8 AS multi_contains_8`, 'Range bounds: [ inclusive, ) exclusive'),
      text: `<p>A range holds a span and knows about overlap and containment. A domain bolts a rule onto a type, so every column that uses it gets the same rule.</p>`,
      sql: `CREATE DOMAIN email AS text CHECK (VALUE ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$');
CREATE TYPE address AS (city text, postcode text);
CREATE TABLE contacts (id int, mail email, home address, available tstzrange);
INSERT INTO contacts VALUES (1, 'asha@example.org', ROW('Pune', '411001'), tstzrange('2026-01-05 09:00+05:30', '2026-01-05 12:00+05:30'));
SELECT id, mail, (home).city, available && tstzrange('2026-01-05 11:00+05:30', '2026-01-05 13:00+05:30') AS overlaps_11_to_1 FROM contacts;
INSERT INTO contacts (id, mail) VALUES (2, 'not-an-email');`,
      err: true,
      insight: `The last insert fails on purpose: the domain's CHECK runs on every column of type email. Module 5 uses a tstzrange with an exclusion constraint to stop double-booked visits.` },
    { kind: 'try', title: 'Casts, and column order on disk', short: 'Casts and padding',
      scene: data([[`SELECT 'bad order (bool, bigint, bool, bigint)' AS layout, pg_column_size(ROW(true, 1::bigint, true, 1::bigint)) AS row_bytes UNION ALL SELECT 'good order (bigint, bigint, bool, bool)', pg_column_size(ROW(1::bigint, 1::bigint, true, true))`, 'The same four values, two column orders']]),
      text: `<p>Each 8-byte value must start at a multiple of 8. A bool before a bigint leaves 7 bytes of padding. Ordering columns from widest to narrowest saves that space on every row.</p>
<p>Casts: <code>'42'::int</code> parses text. Comparing an integer column with a numeric value casts the column, which can stop an index being used (Module 26).</p>`,
      sql: `SELECT '42'::int + 1 AS parsed, (CAST('2026-01-05' AS date) + 30)::text AS plus_30_days, 7 / 2 AS integer_division, 7 / 2.0 AS numeric_division;
SELECT pg_typeof(1 + 1.5) AS int_plus_numeric, pg_typeof(1::int + 1::bigint) AS int_plus_bigint;
SELECT castsource::regtype, casttarget::regtype, castcontext FROM pg_cast
WHERE castsource = 'int'::regtype AND casttarget IN ('bigint'::regtype, 'numeric'::regtype, 'text'::regtype, 'boolean'::regtype);`,
      insight: `castcontext <b>i</b> means Postgres may cast silently, <b>a</b> only on assignment (INSERT/UPDATE), <b>e</b> only when you write the cast. There is no int to text cast in pg_cast at all: text conversions go through the type's input and output functions.` },
    check([
      { q: 'You store order totals in a double precision column and sum 10,000 of them. What can go wrong?', o: ['Nothing, doubles are exact', 'The sum can be off by tiny amounts, because values like 0.1 have no exact binary form', 'Doubles cannot be summed', 'It uses more disk than numeric'], a: 1, why: 'Floating point rounds. Use numeric (or integer cents) for money.' },
      { q: 'A site in Kolkata books "9:00 tomorrow". Which column type and data do you store?', o: ['timestamp, and hope everyone is in Kolkata', 'timestamptz for the instant, plus the site\'s zone name for showing it locally', 'text', 'date plus an integer of minutes'], a: 1, why: 'timestamptz pins the instant; the zone name lets you show local wall time and handle daylight saving correctly.' },
      { q: 'Why is a random UUID v4 primary key index usually larger than a bigint one with the same rows?', o: ['UUIDs are compressed', 'Each key is 16 bytes instead of 8, and random inserts split pages that then stay half full', 'Postgres stores UUIDs as text', 'It is not larger'], a: 1, why: 'Twice the key size, plus page splits in the middle of the tree that leave slack. Ordered keys fill pages fully.' },
      { q: 'json or jsonb for patient profiles you search by key and index?', o: ['json, because it keeps formatting', 'jsonb, because it is parsed once, searchable with operators and indexable with GIN', 'Either, they are the same', 'text'], a: 1, why: 'jsonb costs a little at write time and pays back on every read and search.' },
    ]),
    teach('Explain, with numbers, why the type and order of columns change how many rows fit in an 8 KB page, and give two type choices you would make for a patients table and why.'),
  ]
},
{
  id: 'm4', n: '4', phase: 1, title: 'SQL fundamentals', mins: 35,
  sub: 'The statements, the order SQL really runs in, and NULL, which breaks more queries than anything else.',
  learn: ['SELECT, INSERT, UPDATE, DELETE', 'TRUNCATE vs DELETE', 'WHERE, HAVING and GROUP BY', 'ORDER BY, LIMIT and OFFSET', 'Logical execution order', 'CASE', 'COALESCE and NULLIF', 'NULL and three-valued logic', 'IS NULL vs = NULL', 'IS DISTINCT FROM', 'LIKE, ILIKE and regular expressions', 'ANY, ALL and IN', 'Aggregate functions', 'FILTER clause', 'Why SELECT * can be inefficient'],
  setup: trial({ patients: 2000 }),
  steps: [
    topics([
      ['SELECT, INSERT, UPDATE, DELETE', 'Read rows, add rows, change rows, remove rows. In Postgres the three that write (INSERT, UPDATE, DELETE) can end with RETURNING to hand back the rows they touched.'],
      ['TRUNCATE vs DELETE', 'DELETE marks each row dead one by one, fires row triggers and leaves dead rows for VACUUM. TRUNCATE swaps in a new empty file at once, takes an ACCESS EXCLUSIVE lock and does not fire DELETE triggers.'],
      ['WHERE, GROUP BY, HAVING', 'WHERE filters rows before grouping. GROUP BY folds rows into groups. HAVING filters whole groups after aggregation.'],
      ['ORDER BY, LIMIT, OFFSET', 'Without ORDER BY, row order is whatever the plan produces and can change. OFFSET n still reads and throws away n rows, so deep pages get slow (Module 11 shows keyset pagination).'],
      ['Logical execution order', 'FROM and JOIN, then WHERE, GROUP BY, HAVING, SELECT, DISTINCT, ORDER BY, then LIMIT. That is why a SELECT alias works in ORDER BY but not in WHERE.'],
      ['CASE', 'CASE WHEN cond THEN x ... ELSE y END picks a value per row. It is an expression, so it fits anywhere a value does.'],
      ['COALESCE and NULLIF', 'COALESCE(a, b, c) returns the first value that is not NULL. NULLIF(a, b) returns NULL when a = b, which is handy to avoid dividing by zero.'],
      ['NULL and three-valued logic', 'NULL means unknown. Any comparison with NULL is unknown, not true or false, and WHERE keeps only true. NOT unknown is still unknown.'],
      ['IS NULL vs = NULL', 'x = NULL is never true, even when x is NULL. Use x IS NULL.'],
      ['IS DISTINCT FROM', 'A comparison that treats NULL as a normal value: NULL IS DISTINCT FROM NULL is false, 1 IS DISTINCT FROM NULL is true.'],
      ['LIKE, ILIKE, regular expressions', 'LIKE matches patterns with % and _; ILIKE ignores case; ~ and ~* match POSIX regular expressions. A leading % defeats a normal B-tree index (Module 20 fixes that).'],
      ['ANY, ALL, IN', 'x IN (1, 2, 3) is x = ANY (ARRAY[1, 2, 3]). x > ALL (...) must beat every value. ANY with an array parameter is how drivers send lists safely.'],
      ['Aggregates', 'count, sum, avg, min, max, array_agg, string_agg, jsonb_agg. count(*) counts rows; count(col) counts non-NULL values.'],
      ['FILTER', 'count(*) FILTER (WHERE status = \'screening\') aggregates only some rows, so one pass can produce many conditional counts.'],
      ['Why SELECT * can be slow', 'It drags every column through the executor and over the network, reads large TOASTed values you may not need, stops index-only scans, and breaks code when columns change.'],
    ], html(stack([['1. FROM, JOIN', 'Find and combine the tables'], ['2. WHERE', 'Keep rows that are true'], ['3. GROUP BY', 'Fold rows into groups'], ['4. HAVING', 'Keep groups that are true'], ['5. SELECT', 'Compute the output columns and aliases'], ['6. DISTINCT', 'Drop duplicate output rows'], ['7. ORDER BY', 'Sort, and aliases are visible now'], ['8. LIMIT, OFFSET', 'Cut the result']]))),
    { kind: 'try', title: 'The four statements, with RETURNING', short: 'CRUD',
      scene: data(`SELECT * FROM patients WHERE id > 2000 ORDER BY id`, 'Patients added in this step'),
      text: `<p>RETURNING hands back the rows a write touched, so you don't need a second query to learn the new id or the old value.</p>`,
      sql: `INSERT INTO patients (id, site_id, study_id, first_name, last_name, status, created_at)
VALUES (2001, 1, 1, 'Nila', 'Menon', 'screening', now()), (2002, 2, 1, 'Joe', 'Park', 'screening', now())
RETURNING id, status;
UPDATE patients SET status = 'Active-Enrollment' WHERE id = 2001 RETURNING id, status;
DELETE FROM patients WHERE id = 2002 RETURNING id, last_name;
SELECT id, first_name, status FROM patients WHERE id > 2000;` },
    { kind: 'try', title: 'TRUNCATE vs DELETE', short: 'TRUNCATE',
      scene: data(`SELECT relname, relfilenode, pg_relation_size(oid) AS bytes FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('log_d', 'log_t') ORDER BY 1`, 'File and size of each table'),
      text: `<p>Two identical tables of 5,000 rows. DELETE every row from one and TRUNCATE the other. Compare the file and the size afterwards.</p>`,
      sql: `CREATE TABLE log_d AS SELECT g AS id, repeat('x', 50) AS msg FROM generate_series(1, 5000) g;
CREATE TABLE log_t AS SELECT * FROM log_d;
SELECT relname, relfilenode, pg_relation_size(oid) AS bytes FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('log_d', 'log_t') ORDER BY 1;
DELETE FROM log_d;
TRUNCATE log_t;
SELECT relname, relfilenode, pg_relation_size(oid) AS bytes FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('log_d', 'log_t') ORDER BY 1;`,
      insight: `After DELETE the file is the same size: the rows are dead but still there until VACUUM. TRUNCATE gave log_t a new relfilenode and a 0-byte file. TRUNCATE is also transactional in Postgres: ROLLBACK brings the old file back.` },
    { kind: 'try', title: 'The order SQL really runs in', short: 'Execution order',
      scene: data(`SELECT site_id, count(*) AS n FROM patients WHERE status = 'screening' GROUP BY site_id HAVING count(*) > 5 ORDER BY n DESC LIMIT 5`, 'WHERE, then GROUP BY, then HAVING, then ORDER BY and LIMIT'),
      text: `<p>An alias made in SELECT exists from step 5 on. ORDER BY (step 7) can use it. WHERE (step 2) cannot, so the last statement fails.</p>`,
      sql: `SELECT site_id, count(*) AS n
FROM patients
WHERE status = 'screening'
GROUP BY site_id
HAVING count(*) > 5
ORDER BY n DESC
LIMIT 5;
SELECT id, upper(last_name) AS ln FROM patients ORDER BY ln LIMIT 3;
SELECT id, upper(last_name) AS ln FROM patients WHERE ln = 'RAO';`,
      err: true,
      insight: `Rule of thumb: filter rows in WHERE, filter groups in HAVING. A condition in HAVING without an aggregate works only on grouped columns, and it filters later than it could.` },
    { kind: 'try', title: 'NULL, three-valued logic and IS DISTINCT FROM', short: 'NULL',
      scene: data(`SELECT a, b, a = b AS "a = b", a <> b AS "a <> b", a IS DISTINCT FROM b AS "a IS DISTINCT FROM b" FROM (VALUES (1, 1), (1, 2), (1, NULL), (NULL::int, NULL::int)) v(a, b)`, 'Comparisons with NULL'),
      text: `<p>The table on the left is the whole story: anything compared with NULL is NULL (unknown), and WHERE drops unknown. Count how many patients have no status in three ways and see which one lies.</p>`,
      sql: `SELECT count(*) FILTER (WHERE status = NULL) AS eq_null,
       count(*) FILTER (WHERE status IS NULL) AS is_null,
       count(*) - count(status) AS star_minus_col
FROM patients;
SELECT count(*) AS not_screening FROM patients WHERE status <> 'screening';
SELECT count(*) AS not_screening_incl_null FROM patients WHERE status IS DISTINCT FROM 'screening';
SELECT coalesce(status, '(none)') AS status, count(*) FROM patients GROUP BY 1 ORDER BY 2 DESC;
SELECT 10 / nullif(0, 0) AS safe_divide;`,
      insight: `status &lt;&gt; 'screening' silently skips the 40 patients whose status is NULL. Whenever a column is nullable, ask what the query should do with unknowns.` },
    { kind: 'try', title: 'CASE, patterns, ANY and FILTER', short: 'CASE and FILTER',
      scene: data(`SELECT status, count(*) FROM patients GROUP BY status ORDER BY 2 DESC`, 'Raw status values: note the inconsistent spellings'),
      text: `<p>The status column has the same idea spelled three ways. CASE folds them into one bucket; a regular expression finds them; FILTER counts several buckets in one pass over the table.</p>`,
      sql: `SELECT CASE WHEN lower(replace(status, '-', '_')) = 'active_enrollment' THEN 'active'
            WHEN status IS NULL THEN 'unknown' ELSE lower(status) END AS bucket, count(*)
FROM patients GROUP BY 1 ORDER BY 2 DESC;
SELECT count(*) FILTER (WHERE status ~* '^active[-_]enrollment$') AS active,
       count(*) FILTER (WHERE last_name LIKE 'S%') AS last_s,
       count(*) FILTER (WHERE email ILIKE '%@GMAIL.COM') AS gmail,
       count(*) FILTER (WHERE site_id = ANY (ARRAY[1, 2, 3])) AS sites_1_to_3,
       count(*) FILTER (WHERE site_id > ALL (ARRAY[30, 35])) AS above_35
FROM patients;`,
      insight: `Cleaning values on every read, like lower(replace(...)) in WHERE, costs CPU on every row and needs a matching expression index to be fast. Module 26 compares that with storing the clean value once.` },
    { kind: 'try', title: 'Why SELECT * can be slow', short: 'SELECT *',
      scene: { type: 'plan', caption: 'The plan for the last statement. Edit it to SELECT * and run it again to compare.' },
      text: `<p>With an index on (study_id, last_name), a query that asks only for those columns can be answered from the index alone: an <b>Index Only Scan</b>. SELECT * needs every column, so it must visit the table too.</p>`,
      sql: `CREATE INDEX ON patients (study_id, last_name);
VACUUM ANALYZE patients;
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE study_id = 3;
SELECT study_id, last_name FROM patients WHERE study_id = 3;`,
      insight: `SELECT * also sends every column over the network and reads big TOASTed values (like a large profile JSONB) that you then throw away. Name the columns you need.` },
    check([
      { q: 'WHERE status <> \'withdrawn\' runs on 1,000 rows: 100 are withdrawn and 50 have NULL status. How many rows come back?', o: ['900', '850', '950', '1000'], a: 1, why: 'NULL <> \'withdrawn\' is unknown, so those 50 rows are dropped too: 1000 - 100 - 50 = 850.' },
      { q: 'Why can ORDER BY use a SELECT alias but WHERE cannot?', o: ['A bug', 'WHERE runs before SELECT computes aliases; ORDER BY runs after', 'Aliases only work with GROUP BY', 'WHERE only takes constants'], a: 1, why: 'Logical order: FROM, WHERE, GROUP BY, HAVING, SELECT, DISTINCT, ORDER BY, LIMIT.' },
      { q: 'You need to empty a 50 GB staging table that nothing else reads. DELETE or TRUNCATE?', o: ['DELETE, because it is faster', 'TRUNCATE: it swaps in an empty file at once, while DELETE writes 50 GB of dead rows for VACUUM', 'Either, they do the same', 'DROP DATABASE'], a: 1, why: 'TRUNCATE is near-instant and leaves no dead tuples, but it takes an ACCESS EXCLUSIVE lock, so it blocks readers while it runs.' },
    ]),
    teach('Teach NULL to someone who keeps writing WHERE x = NULL. Cover three-valued logic, IS DISTINCT FROM, COALESCE, and the trap in WHERE status <> \'x\'.'),
  ]
},
{
  id: 'm5', n: '5', phase: 1, title: 'Constraints and data integrity', mins: 35,
  sub: 'Rules the database enforces for you, including the ones that make upserts and deduplication reliable.',
  learn: ['PRIMARY KEY', 'UNIQUE constraints vs unique indexes', 'Foreign keys and their indexes', 'CHECK constraints', 'NOT NULL', 'Composite unique constraints', 'NULLS NOT DISTINCT', 'Partial unique indexes', 'Exclusion constraints', 'Deferrable constraints', 'Cascading updates and deletes', 'NOT VALID and VALIDATE CONSTRAINT'],
  setup: trial({ patients: 2000 }),
  steps: [
    topics([
      ['PRIMARY KEY', 'UNIQUE plus NOT NULL, one per table, backed by a unique B-tree index. Other tables point at it with foreign keys.'],
      ['UNIQUE constraint vs unique index', 'A UNIQUE constraint creates a unique index and records a constraint that foreign keys can reference and that can be DEFERRABLE. A bare unique index can also be partial or on an expression, which a constraint cannot.'],
      ['Foreign keys and their indexes', 'Postgres indexes the referenced key (it must be unique) but not the referencing column. Without an index on the child column, deleting a parent row scans the whole child table to check for references.'],
      ['CHECK', 'A boolean rule on each row, like CHECK (phase BETWEEN 1 AND 4). It can read only that row, never other rows or tables.'],
      ['NOT NULL', 'The column must have a value. It is the cheapest constraint and helps the planner too. From PG 18 it is a named constraint in pg_constraint (contype n) and can be added NOT VALID.'],
      ['Composite unique', 'UNIQUE (study_id, external_id): the pair must be unique, each column alone need not be.'],
      ['NULLS NOT DISTINCT', 'By default NULLs never clash, so (1, NULL) can appear twice in a unique pair. PG 15+ lets you say UNIQUE NULLS NOT DISTINCT so NULL counts as a value.'],
      ['Partial unique index', 'CREATE UNIQUE INDEX ... WHERE active: uniqueness only among the rows that match, such as one active enrollment per patient.'],
      ['Exclusion constraints', 'Generalized uniqueness: no two rows may satisfy an operator, such as overlapping (&&) time ranges for the same room. Needs a GiST index, and btree_gist for plain equality columns.'],
      ['Deferrable constraints', 'DEFERRABLE INITIALLY DEFERRED checks at COMMIT instead of after each statement, so you can swap two unique values or insert rows that point at each other.'],
      ['Cascading', 'ON DELETE CASCADE removes children with the parent; SET NULL and SET DEFAULT clear the link; RESTRICT and NO ACTION refuse. ON UPDATE does the same for key changes.'],
      ['NOT VALID and VALIDATE', 'Add a CHECK or foreign key NOT VALID to enforce it for new rows at once with a short lock, then VALIDATE CONSTRAINT later to check old rows without blocking writes.'],
    ], data(`SELECT conrelid::regclass AS on_table, conname, contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND contype <> 'n' ORDER BY 1, 2`, 'Constraints in this schema (NOT NULL rules hidden)')),
    { kind: 'try', title: 'Composite keys, NULLs and NULLS NOT DISTINCT', short: 'NULLS NOT DISTINCT',
      scene: data(`SELECT * FROM ext_ids ORDER BY id`, 'ext_ids'),
      text: `<p>A patient can arrive from a partner system with an id, or without one yet. We want (study_id, external_id) unique. Watch what a plain UNIQUE does with NULLs, then the PG 15+ fix.</p>`,
      sql: `CREATE TABLE ext_ids (id int GENERATED ALWAYS AS IDENTITY, study_id int NOT NULL, external_id text, UNIQUE (study_id, external_id));
INSERT INTO ext_ids (study_id, external_id) VALUES (1, 'A-1'), (1, NULL), (1, NULL);
SELECT study_id, external_id, count(*) FROM ext_ids GROUP BY 1, 2;
ALTER TABLE ext_ids DROP CONSTRAINT ext_ids_study_id_external_id_key;
DELETE FROM ext_ids WHERE id = 3;
ALTER TABLE ext_ids ADD UNIQUE NULLS NOT DISTINCT (study_id, external_id);
INSERT INTO ext_ids (study_id, external_id) VALUES (1, NULL);`,
      err: true,
      insight: `Two (1, NULL) rows got in at first, because NULL is never equal to NULL. With NULLS NOT DISTINCT the same insert fails. That is the difference between "no duplicates" and "no duplicates among known values".` },
    { kind: 'try', title: 'Constraint or index, and partial uniqueness', short: 'Partial unique',
      scene: data(`SELECT patient_id, study_id, active FROM enrollments ORDER BY 1, 2`, 'enrollments'),
      text: `<p>Rule: a patient may have many past enrollments but only one active one. A constraint can't say "only where active", but a partial unique index can.</p>`,
      sql: `CREATE TABLE enrollments (patient_id bigint NOT NULL REFERENCES patients, study_id int NOT NULL REFERENCES studies, active bool NOT NULL);
CREATE UNIQUE INDEX one_active_enrollment ON enrollments (patient_id) WHERE active;
INSERT INTO enrollments VALUES (1, 1, false), (1, 2, false), (1, 3, true);
SELECT indexrelid::regclass AS index, indisunique, pg_get_expr(indpred, indrelid) AS only_where FROM pg_index WHERE indrelid = 'enrollments'::regclass;
INSERT INTO enrollments VALUES (1, 4, true);`,
      err: true,
      insight: `ON CONFLICT can use a partial unique index too: ON CONFLICT (patient_id) WHERE active DO NOTHING. A unique index can also be on an expression, such as lower(email), which a UNIQUE constraint cannot.` },
    { kind: 'try', title: 'Foreign keys need an index on the child side', short: 'FK indexes',
      scene: { type: 'plan', sql: `SELECT 1 FROM patients WHERE site_id = 7`, caption: 'The check Postgres runs on patients when a site is deleted. With no index on site_id it is a Seq Scan.' },
      text: `<p>Deleting a site makes Postgres check that no patient still points at it. That check is a query on <code>patients.site_id</code>, and Postgres never creates that index for you.</p>
<p>Before you run this step, the plan on the left is a sequential scan. Run it: the first query lists every foreign key with no index that starts with its columns, and the second adds one. The plan turns into an index scan.</p>`,
      sql: `-- foreign keys with no index on the referencing column
SELECT c.conrelid::regclass AS child,
       (SELECT string_agg(a.attname, ', ' ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, pos)
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS fk_columns
FROM pg_constraint c
WHERE c.contype = 'f' AND c.connamespace = current_schema()::regnamespace
  AND NOT EXISTS (SELECT 1 FROM pg_index i          -- a valid, full index that starts with these columns
    WHERE i.indrelid = c.conrelid AND i.indisvalid AND i.indpred IS NULL AND i.indnkeyatts >= cardinality(c.conkey)
      AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey);
CREATE INDEX patients_site_id_idx ON patients (site_id);`,
      insight: `The same missing index also makes joins from parent to child slow and makes ON DELETE CASCADE take far longer than it needs to.` },
    { kind: 'try', title: 'CHECK, NOT NULL and cascades', short: 'CHECK and CASCADE',
      scene: data(`SELECT n.id, n.patient_id, n.body FROM notes n ORDER BY id`, 'notes'),
      text: `<p>notes points at patients with ON DELETE CASCADE, so deleting a patient deletes their notes in the same statement.</p>`,
      sql: `CREATE TABLE notes (id int PRIMARY KEY, patient_id bigint NOT NULL REFERENCES patients ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 500));
INSERT INTO notes VALUES (1, 1999, 'first visit'), (2, 1999, 'second visit'), (3, 1998, 'other patient');
DELETE FROM patients WHERE id = 1999;
SELECT * FROM notes ORDER BY id;
INSERT INTO notes VALUES (4, 1998, '');`,
      err: true,
      insight: `CASCADE is convenient and dangerous: one DELETE on a parent can remove millions of child rows. RESTRICT (or the default NO ACTION) makes the application delete children on purpose.` },
    { kind: 'try', title: 'Exclusion constraints: no double booking', short: 'Exclusion',
      scene: data(`SELECT room, during::text FROM bookings ORDER BY room, lower(during)`, 'bookings'),
      text: `<p>A plain UNIQUE constraint can't say "no two bookings of the same room overlap". An exclusion constraint can: equal room (=) and overlapping time range (&amp;&amp;) may not both be true for two rows.</p>`,
      sql: `CREATE TABLE bookings (room int, during tstzrange, EXCLUDE USING gist (room WITH =, during WITH &&));
INSERT INTO bookings VALUES (1, '[2026-01-05 09:00+00, 2026-01-05 10:00+00)'), (1, '[2026-01-05 10:00+00, 2026-01-05 11:00+00)'), (2, '[2026-01-05 09:30+00, 2026-01-05 10:30+00)');
SELECT count(*) AS booked FROM bookings;
INSERT INTO bookings VALUES (1, '[2026-01-05 09:30+00, 2026-01-05 09:45+00)');`,
      err: true,
      insight: `The 10:00 booking right after 9:00 to 10:00 is fine because the upper bound is exclusive: [9:00, 10:00) ends just before 10:00. room WITH = needs the btree_gist extension, which this page has loaded. PostgreSQL 18 also has a shorter form: UNIQUE (room, during WITHOUT OVERLAPS).` },
    { kind: 'try', title: 'DEFERRABLE, and NOT VALID then VALIDATE', short: 'Deferrable',
      scene: data(`SELECT conname, condeferrable, condeferred, convalidated FROM pg_constraint WHERE conrelid IN ('slots'::regclass, 'patients'::regclass) AND contype IN ('u', 'c') ORDER BY 1`, 'Constraint flags'),
      text: `<p>Swapping two positions in a unique column fails mid-swap with a normal constraint. Deferred to COMMIT, the swap works. Then add a CHECK to a big table the safe way: NOT VALID first, VALIDATE later.</p>`,
      sql: `CREATE TABLE slots (id int PRIMARY KEY, pos int UNIQUE DEFERRABLE INITIALLY DEFERRED);
INSERT INTO slots VALUES (1, 1), (2, 2);
BEGIN;
UPDATE slots SET pos = 2 WHERE id = 1;
UPDATE slots SET pos = 1 WHERE id = 2;
COMMIT;
SELECT * FROM slots ORDER BY id;
ALTER TABLE patients ADD CONSTRAINT status_known CHECK (status IS NOT NULL) NOT VALID;
SELECT count(*) AS old_rows_breaking_it FROM patients WHERE status IS NULL;
UPDATE patients SET status = 'unknown' WHERE status IS NULL;
ALTER TABLE patients VALIDATE CONSTRAINT status_known;`,
      insight: `NOT VALID takes a short ACCESS EXCLUSIVE lock and enforces the rule for new writes immediately. VALIDATE scans the table under a SHARE UPDATE EXCLUSIVE lock, which lets reads and writes carry on. Commit the first before you run the second, or the strong lock stays for the whole scan. Set a lock_timeout too: waiting for even a short lock blocks everyone behind it (Module 41).` },
    check([
      { q: 'UNIQUE (study_id, external_id) exists. Can two rows (5, NULL) both be inserted?', o: ['No', 'Yes, unless the constraint is NULLS NOT DISTINCT', 'Only in a transaction', 'Only if study 5 exists'], a: 1, why: 'By default NULLs are distinct from each other, so the pair never clashes.' },
      { q: 'A patient may have many inactive enrollments, but only one active one. What do you use?', o: ['UNIQUE (patient_id, active)', 'A partial unique index on (patient_id) WHERE active', 'A CHECK constraint', 'A trigger only'], a: 1, why: 'UNIQUE (patient_id, active) would also forbid two inactive rows. The partial index limits uniqueness to active rows.' },
      { q: 'Deleting one row from sites takes 2 seconds. What is the most likely cause?', o: ['sites has no primary key', 'patients.site_id has no index, so the foreign key check scans patients', 'TOAST', 'The WAL is full'], a: 1, why: 'Postgres indexes the referenced side automatically, never the referencing side.' },
    ]),
    teach('Explain how you would make "no duplicate patients per study, even when the partner id is missing" a rule the database enforces, and how the same constraint makes INSERT ... ON CONFLICT reliable.'),
  ]
},
];
