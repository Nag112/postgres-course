import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

export const P8 = [
{
  id: 'm34', n: '34', phase: 8, title: 'VACUUM', mins: 35,
  sub: 'What VACUUM removes, what it can and can\'t give back, and why freezing keeps the database alive.',
  learn: ['Dead tuple cleanup', 'VACUUM', 'VACUUM FULL', 'VACUUM ANALYZE', 'VACUUM FREEZE', 'VACUUM VERBOSE', 'Index cleanup', 'Heap page pruning', 'Table truncation', 'Space reuse vs disk space recovery', 'VACUUM locks', 'Transaction ID freezing', 'Transaction ID wraparound', 'Multixact wraparound'],
  setup: `CREATE TABLE t (id int PRIMARY KEY, v int, pad text) WITH (autovacuum_enabled = off);
INSERT INTO t SELECT g, 0, repeat('x', 80) FROM generate_series(1, 20000) g;
VACUUM ANALYZE t;`,
  steps: [
    topics([
      ['Dead tuple cleanup', 'VACUUM finds tuples no snapshot can see any more, removes their index entries, frees their space on the page and marks their line pointers reusable.'],
      ['VACUUM', 'The normal kind: runs alongside reads and writes, never moves live rows, and makes freed space reusable inside the same file. It does not return space to the operating system, except empty pages at the end.'],
      ['VACUUM FULL', 'Rewrites the table into a new, compact file and rebuilds its indexes. Returns space to the OS, but holds an ACCESS EXCLUSIVE lock the whole time and needs room for a full copy.'],
      ['VACUUM ANALYZE', 'Vacuum, then refresh the planner statistics, in one command.'],
      ['VACUUM FREEZE', 'Vacuum and freeze every tuple it can, regardless of age. Useful before a table becomes read-only.'],
      ['VACUUM VERBOSE', 'Prints what it did: pages scanned, tuples removed, "dead but not yet removable" and the cutoffs it used. The first thing to read when a table won\'t shrink.'],
      ['Index cleanup', 'Removing index entries that point to dead tuples. It needs a pass over each index, which is often the slowest part. INDEX_CLEANUP OFF skips it in an emergency.'],
      ['Heap page pruning', 'Any query that reads a page may prune dead HOT chain members from it on the spot, without VACUUM (Module 14).'],
      ['Table truncation', 'If the last pages of the file are completely empty after vacuuming, VACUUM cuts them off and the file shrinks. It needs a short ACCESS EXCLUSIVE lock to do it.'],
      ['Reuse vs recovery', 'Plain VACUUM gives space back to the table (reuse), and cuts off only the empty pages at the end of the file. VACUUM FULL, pg_repack or CLUSTER give all of it back to the disk (recovery). PostgreSQL 19 adds REPACK, which can do it online with CONCURRENTLY.'],
      ['VACUUM locks', 'Plain VACUUM takes SHARE UPDATE EXCLUSIVE: it blocks DDL and other VACUUMs on that table, but not reads or writes. VACUUM FULL takes ACCESS EXCLUSIVE.'],
      ['Freezing', 'Old tuples get marked frozen: visible to everyone, forever, whatever their xmin says. Once a tuple is frozen its xmin no longer matters.'],
      ['Wraparound', 'xids are 32 bits and compared in a circle: about 2 billion behind looks like "in the future". If unfrozen tuples got that old they would vanish, so Postgres forces anti-wraparound vacuums from autovacuum_freeze_max_age (200 million) and stops new xids if a table gets within 3 million of the limit.'],
      ['Multixact wraparound', 'When several transactions lock one row (FOR SHARE, FK checks), the row\'s xmax holds a MultiXact id instead. Those wrap around too and are frozen the same way (autovacuum_multixact_freeze_max_age).'],
    ], data(`SELECT relname, pg_size_pretty(pg_relation_size(oid)) AS size, age(relfrozenxid) AS xid_age, mxid_age(relminmxid) AS multixact_age FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r' ORDER BY 1`, 'Size and freeze age of each table')),
    { kind: 'try', title: 'Reuse vs giving space back', short: 'VACUUM vs FULL',
      scene: { type: 'files', rel: 't' },
      text: `<p>Delete every other row. VACUUM frees half the space on every page, but the file stays the same size: the space is kept for future rows. VACUUM FULL rewrites the table, half the size, with a new file name.</p>`,
      sql: `DELETE FROM t WHERE id % 2 = 0;
VACUUM t;
SELECT pg_relation_filenode('t') AS file, pg_relation_size('t') / 8192 AS pages_after_vacuum;
VACUUM FULL t;
SELECT pg_relation_filenode('t') AS file, pg_relation_size('t') / 8192 AS pages_after_full;` },
    { kind: 'try', title: 'Truncating empty pages at the end', short: 'Truncation',
      scene: { type: 'files', rel: 't' },
      text: `<p>Plain VACUUM does shrink a file in one case: when the pages at the end are entirely empty. Delete the newest rows (which sit at the end) and vacuum.</p>`,
      sql: `SELECT pg_relation_size('t') / 8192 AS pages_before;
DELETE FROM t WHERE id > 15000;
VACUUM t;
SELECT pg_relation_size('t') / 8192 AS pages_after;`,
      insight: `vacuum_truncate = off (per table, PG 12+; a server setting from PG 18) disables this, because the brief exclusive lock can stall a hot table, and on replicas it can cancel queries.` },
    { kind: 'try', title: 'What VERBOSE tells you', short: 'VERBOSE',
      scene: { type: 'timeline', id: 'horizon', caption: 'VACUUM VERBOSE on a real Postgres, while another session holds an old snapshot and after it commits.' },
      text: `<p>Read B's two VACUUM VERBOSE outputs on the left. The first: "1000 are dead but not yet removable" and a removable cutoff held back by A. The second, after A commits: "1000 removed". The in-browser Postgres doesn't show VERBOSE output, so this comes from a real server.</p>`,
      sql: `SELECT relname, n_dead_tup, last_vacuum, vacuum_count FROM pg_stat_user_tables WHERE schemaname = current_schema();` },
    { kind: 'try', title: 'Freezing and xid age', short: 'Freezing',
      scene: data(`SELECT blkno, all_visible, all_frozen FROM pg_visibility_map('t') ORDER BY blkno LIMIT 10`, 'Visibility map: first 10 pages'),
      text: `<p>age(relfrozenxid) is how many transactions old the oldest unfrozen xid in the table can be. Burn some xids, watch the age grow, then VACUUM (FREEZE) resets it and sets the all-frozen bits.</p>`,
      sql: `SELECT age(relfrozenxid) AS age_before FROM pg_class WHERE oid = 't'::regclass;
DO $$ BEGIN FOR i IN 1..200 LOOP PERFORM pg_current_xact_id(); COMMIT; END LOOP; END $$;
SELECT age(relfrozenxid) AS age_after_200_xids FROM pg_class WHERE oid = 't'::regclass;
VACUUM (FREEZE) t;
SELECT age(relfrozenxid) AS age_after_freeze FROM pg_class WHERE oid = 't'::regclass;
SELECT name, setting FROM pg_settings WHERE name IN ('autovacuum_freeze_max_age', 'vacuum_freeze_min_age', 'vacuum_freeze_table_age', 'autovacuum_multixact_freeze_max_age') ORDER BY 1;`,
      insight: `Monitor SELECT datname, age(datfrozenxid) FROM pg_database. Alert well before 1 billion. If one table is stuck, the usual causes are a long transaction, an abandoned replication slot or prepared transaction, or autovacuum being cancelled again and again.` },
    check([
      { q: 'A 100 GB table had 60 % of its rows deleted, spread over the whole table. After VACUUM, how big is the file?', o: ['40 GB', 'About 100 GB: the space is reusable, not returned', '0', '160 GB'], a: 1, why: 'Only VACUUM FULL, pg_repack or CLUSTER rewrite the file. VACUUM can only cut off empty pages at the end.' },
      { q: 'Why is xid wraparound dangerous?', o: ['It slows inserts', 'Old unfrozen rows would look like they were written in the future and become invisible; Postgres stops accepting writes to prevent that', 'It corrupts indexes', 'It fills the WAL'], a: 1, why: 'Freezing marks rows as always visible so their xmin age stops mattering.' },
      { q: 'Which lock does plain VACUUM hold while it cleans?', o: ['ACCESS EXCLUSIVE', 'SHARE UPDATE EXCLUSIVE: reads and writes continue', 'None', 'ROW EXCLUSIVE'], a: 1, why: 'Only VACUUM FULL blocks everything. (Cutting off empty pages at the end needs a very short exclusive lock.)' },
    ]),
    teach('Explain to an on-call engineer the difference between VACUUM and VACUUM FULL, why the table didn\'t shrink, and what transaction ID wraparound is and how you\'d spot it coming.'),
  ]
},
{
  id: 'm35', n: '35', phase: 8, title: 'Autovacuum', mins: 30,
  sub: 'When autovacuum decides to run, how fast it works, and how to tune it for big and busy tables.',
  learn: ['Autovacuum launcher', 'Autovacuum workers', 'Vacuum threshold', 'Vacuum scale factor', 'Analyze threshold', 'Analyze scale factor', 'Insert-triggered vacuum', 'Vacuum cost delay', 'Vacuum cost limit', 'Per-table configuration', 'Large table tuning', 'Long-running transaction interference', 'Replication slots and vacuum horizons', 'Monitoring vacuum progress'],
  setup: `CREATE TABLE events (id bigint, at timestamptz, kind text);
INSERT INTO events SELECT g, now(), 'view' FROM generate_series(1, 50000) g;` + trial({ patients: 20000 }),
  steps: [
    topics([
      ['Launcher', 'One background process that wakes every autovacuum_naptime (1 min), checks each database, and starts workers for tables that need work.'],
      ['Workers', 'Up to autovacuum_max_workers (3) run at once, each vacuuming or analyzing one table at a time. They share one cost budget.'],
      ['Vacuum threshold', 'A table is vacuumed when dead tuples > autovacuum_vacuum_threshold (50) + autovacuum_vacuum_scale_factor (0.2) × rows. PostgreSQL 18 caps the result at autovacuum_vacuum_max_threshold (100 million).'],
      ['Vacuum scale factor', 'The 0.2 above: 20 % of the table must be dead. For a 400-million-row table that is 80 million dead rows before cleanup starts, far too late.'],
      ['Analyze threshold', 'Statistics are refreshed when rows changed since the last analyze > autovacuum_analyze_threshold (50) + autovacuum_analyze_scale_factor (0.1) × rows.'],
      ['Analyze scale factor', 'The 0.1 above. Tables whose recent data matters most (yesterday\'s orders) often need a much lower value.'],
      ['Insert-triggered vacuum', 'PG 13+: also vacuum after inserts > autovacuum_vacuum_insert_threshold (1000) + insert scale factor (0.2) × rows, so append-only tables get frozen and their visibility maps set.'],
      ['Cost delay', 'After using its cost budget, a worker sleeps autovacuum_vacuum_cost_delay (2 ms) to limit its I/O impact.'],
      ['Cost limit', 'The budget per round (autovacuum_vacuum_cost_limit, -1 = use vacuum_cost_limit, 200), shared by all running workers. Raising it makes autovacuum faster and more I/O-hungry.'],
      ['Per-table settings', 'ALTER TABLE big SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_cost_limit = 2000). Tune the few hot or huge tables; leave the rest at defaults.'],
      ['Large tables', 'Use small scale factors (or 0 with a fixed threshold), higher cost limits and enough maintenance_work_mem so index cleanup happens in one pass.'],
      ['Long transactions', 'An old snapshot, or an open transaction that has written something, holds the horizon: autovacuum runs, but can\'t remove what might still be needed, so it keeps running and achieving little.'],
      ['Replication slots', 'A slot whose consumer stopped keeps its WAL. It can hold back vacuum too: a logical slot for the system catalogs only (catalog_xmin), a physical slot for all tables if the standby uses hot_standby_feedback (xmin). Drop abandoned slots: they fill the disk and can lead to wraparound.'],
      ['Monitoring progress', 'pg_stat_progress_vacuum shows each running vacuum\'s phase and pages done; pg_stat_user_tables shows last_autovacuum, autovacuum_count and n_dead_tup.'],
    ], data(`SELECT name, setting, unit FROM pg_settings WHERE name LIKE 'autovacuum%' OR name LIKE 'vacuum_cost%' ORDER BY 1`, 'Autovacuum settings')),
    { kind: 'try', title: 'When will autovacuum run on each table?', short: 'Thresholds',
      scene: data(`SELECT relname, n_live_tup, n_dead_tup, n_mod_since_analyze, n_ins_since_vacuum FROM pg_stat_user_tables WHERE schemaname = current_schema() ORDER BY 1`, 'Counters autovacuum looks at'),
      text: `<p>Compute each table's trigger points from the settings and its row count. Then change some rows and see how close each table is.</p>`,
      sql: `UPDATE patients SET status = 'screening' WHERE id <= 3000;
SELECT pg_stat_force_next_flush();
SELECT s.relname, c.reltuples::bigint AS rows, s.n_dead_tup,
  round(current_setting('autovacuum_vacuum_threshold')::int + current_setting('autovacuum_vacuum_scale_factor')::float8 * c.reltuples) AS vacuum_at_dead,
  round(current_setting('autovacuum_analyze_threshold')::int + current_setting('autovacuum_analyze_scale_factor')::float8 * c.reltuples) AS analyze_at_changes,
  round(current_setting('autovacuum_vacuum_insert_threshold')::int + current_setting('autovacuum_vacuum_insert_scale_factor')::float8 * c.reltuples) AS vacuum_at_inserts
FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid WHERE s.schemaname = current_schema() ORDER BY 1;`,
      insight: `3,000 dead tuples on a 20,000-row table is below the 4,050 vacuum threshold, so autovacuum would wait. On a 2-billion-row table the same rule would wait for 400 million dead rows; PostgreSQL 18 stops at 100 million (autovacuum_vacuum_max_threshold), older versions don't.` },
    { kind: 'try', title: 'Tune one big table', short: 'Per-table',
      scene: data(`SELECT relname, reloptions FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r' ORDER BY 1`, 'Per-table storage options'),
      text: `<p>Make autovacuum visit events after 1 % dead rows instead of 20 %, and give it a bigger cost budget there. Settings in reloptions override the server defaults for that table only.</p>`,
      sql: `ALTER TABLE events SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 1000, autovacuum_analyze_scale_factor = 0.02, autovacuum_vacuum_cost_limit = 2000);
SELECT relname, reloptions FROM pg_class WHERE oid = 'events'::regclass;` },
    { kind: 'try', title: 'What holds the horizon back', short: 'Horizons',
      scene: { type: 'timeline', id: 'idle_in_tx', caption: 'A transaction left open in REPEATABLE READ: its backend_xmin pins the cleanup horizon for the whole database.' },
      text: `<p>On a real server, the first three queries find the usual things that stop autovacuum from removing dead rows: old snapshots and open transactions, replication slots, and prepared transactions.</p>`,
      sql: `SELECT pid, state, backend_xid, backend_xmin, greatest(age(backend_xid), age(backend_xmin)) AS xid_age
FROM pg_stat_activity WHERE backend_xid IS NOT NULL OR backend_xmin IS NOT NULL ORDER BY xid_age DESC LIMIT 5;
SELECT slot_name, active, xmin, catalog_xmin, restart_lsn FROM pg_replication_slots;
SELECT gid, prepared, age(transaction) AS xid_age FROM pg_prepared_xacts;
SELECT pid, relid::regclass, phase, heap_blks_total, heap_blks_scanned FROM pg_stat_progress_vacuum;`,
      insight: `Here the first query shows only this page's own session, and the others are empty. On production, the first one with a large xid_age is usually your answer to "why is autovacuum running all the time but the table keeps growing?"` },
    check([
      { q: 'Defaults, 50-million-row table. About how many dead rows before autovacuum vacuums it?', o: ['50', 'About 10 million (50 + 0.2 × 50M)', '1 million', '50 million'], a: 1, why: 'The scale factor dominates for big tables; lower it per table.' },
      { q: 'Autovacuum runs on a table constantly, but n_dead_tup stays high. Most likely cause?', o: ['Too many workers', 'Something holds an old xmin: a long transaction, a stale replication slot or a prepared transaction', 'Too much work_mem', 'Indexes'], a: 1, why: 'It can only remove rows older than the horizon.' },
      { q: 'An append-only table never gets updates. Does it still need vacuuming?', o: ['No, never', 'Yes: to freeze old rows and set the visibility map, which PG 13+ triggers by inserts', 'Only for TOAST', 'Only VACUUM FULL'], a: 1, why: 'Freezing and all-visible bits still need VACUUM.' },
    ]),
    teach('Explain how autovacuum decides when to run, why the defaults are wrong for a billion-row table, and what you\'d check when someone says "autovacuum is running but bloat keeps growing".'),
  ]
},
{
  id: 'm36', n: '36', phase: 8, title: 'Database bloat and storage monitoring', mins: 30,
  sub: 'Measuring wasted space in tables, indexes and TOAST, and the ways to reclaim it online.',
  learn: ['Heap bloat', 'Index bloat', 'TOAST bloat', 'Dead tuple ratios', 'HOT update ratios', 'Table size vs total relation size', 'pg_relation_size()', 'pg_total_relation_size()', 'pgstattuple', 'pgstatindex', 'pg_repack', 'REINDEX vs VACUUM FULL', 'Online table maintenance'],
  setup: `CREATE TABLE b (id int PRIMARY KEY, status text, note text, doc jsonb) WITH (autovacuum_enabled = off);
INSERT INTO b SELECT g, 'new', repeat('n', 100), jsonb_build_object('h', (SELECT jsonb_agg(md5((g * 100 + v)::text)) FROM generate_series(1, 80) v)) FROM generate_series(1, 5000) g;
CREATE INDEX b_status ON b (status);
VACUUM ANALYZE b;`,
  steps: [
    topics([
      ['Heap bloat', 'Space in a table\'s file that holds no live rows: dead tuples not yet vacuumed, plus free space VACUUM made but new rows haven\'t reused.'],
      ['Index bloat', 'Index pages that are mostly empty after deletes, updates and page splits. VACUUM removes dead entries but rarely merges pages.'],
      ['TOAST bloat', 'Dead chunks of large values that were rewritten. Updating a 10 KB JSONB rewrites all its chunks, so TOAST tables bloat fast under updates.'],
      ['Dead tuple ratio', 'n_dead_tup / (n_live_tup + n_dead_tup) from pg_stat_user_tables. A rough, cheap first signal.'],
      ['HOT ratio', 'n_tup_hot_upd / n_tup_upd. Low ratios on update-heavy tables mean more index bloat (Module 14).'],
      ['Table size vs total size', 'pg_relation_size(t) is the main fork only. pg_table_size(t) adds TOAST, FSM and VM. pg_indexes_size(t) is all indexes. pg_total_relation_size(t) is everything.'],
      ['pg_relation_size()', 'Bytes of one fork of one relation (main by default): a table, an index or a TOAST table.'],
      ['pg_total_relation_size()', 'A table with its TOAST table and all its indexes. The number to watch for disk growth.'],
      ['pgstattuple', 'An extension that reads a whole table and reports exact live, dead and free bytes. Accurate but it reads everything; pgstattuple_approx is cheaper. Not available in this page, so the steps here measure with pageinspect instead.'],
      ['pgstatindex', 'From the same extension: B-tree leaf density and fragmentation. Here, bt_page_stats over every page gives the same numbers.'],
      ['pg_repack', 'An extension and tool that rebuilds a table or index online: it copies into a new table while capturing changes with a trigger, then swaps with a brief lock. The usual production alternative to VACUUM FULL. PostgreSQL 19 has this built in: REPACK (CONCURRENTLY).'],
      ['REINDEX vs VACUUM FULL', 'REINDEX (CONCURRENTLY) rebuilds only indexes. VACUUM FULL rewrites the table and all its indexes under an ACCESS EXCLUSIVE lock.'],
      ['Online maintenance', 'Prevent first (autovacuum tuning, fillfactor, short transactions); fix online with REINDEX CONCURRENTLY and pg_repack; schedule anything exclusive for a quiet window with lock_timeout.'],
    ], data(`SELECT pg_size_pretty(pg_relation_size('b')) AS main_fork, pg_size_pretty(pg_table_size('b')) AS table_with_toast, pg_size_pretty(pg_indexes_size('b')) AS indexes, pg_size_pretty(pg_total_relation_size('b')) AS total`, 'Sizes of table b')),
    { kind: 'try', title: 'Make bloat, then measure it', short: 'Measure bloat',
      scene: data(`SELECT n_live_tup, n_dead_tup, round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) AS dead_pct, n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'b'`, 'Counters for b'),
      text: `<p>Update every row three times without vacuuming. Then measure: live bytes against file size, from the rows themselves. pgstattuple would give this in one call.</p>`,
      sql: `UPDATE b SET status = 'a', doc = doc || '{"x": 1}';
UPDATE b SET status = 'b', doc = doc || '{"x": 2}';
UPDATE b SET status = 'c', doc = doc || '{"x": 3}';
SELECT pg_stat_force_next_flush();
SELECT pg_size_pretty(pg_relation_size('b')) AS heap_size,
       pg_size_pretty(sum(pg_column_size(b.*) - pg_column_size(doc) + 18)) AS live_heap_bytes_est,
       round(100 - 100.0 * sum(pg_column_size(b.*) - pg_column_size(doc) + 18) / pg_relation_size('b'), 1) AS approx_heap_bloat_pct
FROM b;
SELECT pg_size_pretty(pg_relation_size(reltoastrelid)) AS toast_size, pg_size_pretty((SELECT sum(pg_column_size(doc)) FROM b)) AS live_toast_bytes FROM pg_class WHERE oid = 'b'::regclass;`,
      insight: `The estimate counts each live row's bytes, with the TOASTed doc counted as its 18-byte pointer. Aim for trends, not exact numbers: watch the ratio grow or shrink week to week.` },
    { kind: 'try', title: 'Index density without pgstatindex', short: 'Index density',
      scene: data(`SELECT count(*) AS leaf_pages, sum(live_items) AS live_entries, sum(dead_items) AS dead_entries, round(100 - avg(free_size) * 100.0 / 8192) AS avg_leaf_pct_full FROM generate_series(1, pg_relation_size('b_status') / 8192 - 1) n, LATERAL bt_page_stats('b_status', n::int) s WHERE s.type = 'l'`, 'Leaf pages of b_status'),
      text: `<p>Every update wrote a new entry into b_status, since status is indexed. VACUUM clears dead entries but leaves the pages; REINDEX packs them. Compare before and after.</p>`,
      sql: `VACUUM b;
SELECT pg_size_pretty(pg_relation_size('b_status')) AS index_after_vacuum;
REINDEX INDEX CONCURRENTLY b_status;
SELECT pg_size_pretty(pg_relation_size('b_status')) AS index_after_reindex;` },
    { kind: 'try', title: 'Reclaiming space: three options', short: 'Reclaim',
      scene: html(table(['Tool', 'Lock', 'Rewrites', 'Use it when'], [['VACUUM', 'SHARE UPDATE EXCLUSIVE (online)', 'Nothing: frees space for reuse', 'Always; tune autovacuum so it keeps up'], ['REINDEX CONCURRENTLY', 'Online (brief locks at swap)', 'One index', 'An index is bloated'], ['pg_repack', 'Online (brief lock at swap)', 'Table and indexes', 'A table must shrink and can\'t go offline'], ['VACUUM FULL / CLUSTER', 'ACCESS EXCLUSIVE for the whole run', 'Table and indexes', 'Maintenance window, or small tables']])),
      text: `<p>VACUUM FULL gives the most back but blocks everything while it runs. Measure what it would recover before you choose.</p>`,
      sql: `SELECT pg_size_pretty(pg_total_relation_size('b')) AS before_full;
VACUUM FULL b;
SELECT pg_size_pretty(pg_total_relation_size('b')) AS after_full;`,
      insight: `pg_repack needs a primary key, or a full unique index on NOT NULL columns, and free disk space of about twice the table and its indexes. On Aurora and RDS it is available as an extension plus a client tool.` },
    check([
      { q: 'pg_relation_size(\'orders\') is 2 GB, pg_total_relation_size(\'orders\') is 9 GB. Where are the other 7 GB?', o: ['WAL', 'TOAST data and indexes (plus small FSM and VM forks)', 'Temp files', 'Shared buffers'], a: 1, why: 'Total includes everything belonging to the table.' },
      { q: 'A large JSONB column, stored in TOAST, is updated often. Which part bloats fastest?', o: ['The main heap', 'The TOAST table: each update rewrites all of the value\'s chunks', 'The FSM', 'pg_class'], a: 1, why: 'Large values are rewritten whole.' },
      { q: 'You must shrink a 300 GB table while the app keeps reading and writing it. It has a primary key, and there is plenty of free disk. Which tool?', o: ['VACUUM FULL', 'pg_repack', 'TRUNCATE', 'REINDEX'], a: 1, why: 'It rebuilds online and swaps with a brief lock.' },
    ]),
    teach('Explain to your team how you\'d measure bloat on a table with a big JSONB column, which numbers you\'d trend, and which tool you\'d use to fix heap bloat, index bloat and TOAST bloat.'),
  ]
},
{
  id: 'm37', n: '37', phase: 8, title: 'Production observability', mins: 40,
  sub: 'The statistics views, what each tells you, and how to turn counters into dashboards.',
  learn: ['pg_stat_statements', 'pg_stat_activity', 'pg_stat_user_tables', 'pg_stat_user_indexes', 'pg_statio_user_tables', 'pg_statio_user_indexes', 'pg_stat_database', 'pg_stat_io', 'pg_stat_progress_vacuum', 'pg_stat_progress_create_index', 'pg_locks', 'pg_blocking_pids()', 'auto_explain', 'pg_wait_sampling', 'Reset timestamps', 'Counters vs rates', 'Cache hit ratios', 'Query fingerprints', 'Wait events', 'Prometheus and Grafana'],
  setup: trial({ patients: 20000, appts: 30000 }) + `
CREATE INDEX ON appointments (patient_id);
SELECT pg_stat_statements_reset();`,
  steps: [
    topics([
      ['pg_stat_statements', 'One row per normalized query (constants replaced by $1): calls, total and mean time, rows, buffers, temp and WAL. The single most useful view for "what is slow". To switch it on, add it to shared_preload_libraries, restart the server, and run CREATE EXTENSION pg_stat_statements in the database.'],
      ['pg_stat_activity', 'One row per process: state (active, idle, idle in transaction), query, wait event, when the transaction and query started.'],
      ['pg_stat_user_tables', 'Per table: sequential vs index scans, rows inserted, updated (and HOT), deleted, live and dead tuples, last (auto)vacuum and analyze.'],
      ['pg_stat_user_indexes', 'Per index: idx_scan and tuples read and fetched. The source for finding unused indexes.'],
      ['pg_statio_user_tables', 'Per table: heap, index and TOAST blocks read from outside shared buffers vs found in them.'],
      ['pg_statio_user_indexes', 'The same per index.'],
      ['pg_stat_database', 'Per database: commits, rollbacks, blocks hit and read, temp files and bytes, deadlocks, conflicts, checksum failures, and stats_reset.'],
      ['pg_stat_io', 'PG 16+: I/O by backend type, object and context: reads, writes, extends, fsyncs, hits and evictions. Shows who does the I/O, not just how much.'],
      ['pg_stat_progress_vacuum', 'Running vacuums: phase, heap blocks scanned and vacuumed, index passes.'],
      ['pg_stat_progress_create_index', 'Running index builds: phase, blocks and tuples done, including CONCURRENTLY waits.'],
      ['pg_locks', 'Every lock held or awaited, with its mode and whether it is granted.'],
      ['pg_blocking_pids()', 'pg_blocking_pids(pid) returns which processes block that one. The quickest way to find the head of a lock queue.'],
      ['auto_explain', 'A module that logs the plans of statements slower than auto_explain.log_min_duration, so you can see the plan of the slow run, not a rerun. Enabled with shared_preload_libraries or session_preload_libraries; on Aurora and RDS through the parameter group.'],
      ['pg_wait_sampling', 'An extension that samples wait events many times a second, building a profile of what sessions wait on. On Aurora, CloudWatch Database Insights does the same as a managed feature (it replaced Performance Insights in 2026).'],
      ['Reset timestamps', 'Counters accumulate since the last reset (pg_stat_database.stats_reset, pg_stat_statements_info.stats_reset). Always know the window before drawing conclusions.'],
      ['Counters vs rates', 'Every count here only grows. Take two snapshots and divide the difference by the seconds between them to get rates such as commits per second.'],
      ['Cache hit ratio', 'blks_hit / (blks_hit + blks_read). On OLTP, below about 99 % deserves a look, but "read" includes the OS cache, so it overstates disk I/O.'],
      ['Query fingerprints', 'queryid: a hash of the normalized query, the same across calls with different constants. It links pg_stat_statements, pg_stat_activity and logs.'],
      ['Wait events', 'wait_event_type and wait_event say what an active process waits on: Lock, LWLock, IO (DataFileRead), Client, IPC. Mostly CPU with no wait is "running".'],
      ['Prometheus and Grafana', 'postgres_exporter (or cloud agents) scrapes these views into Prometheus; Grafana graphs rates and percentiles and alerts on them.'],
    ], data(`SELECT schemaname || '.' || viewname AS view FROM pg_views WHERE viewname LIKE 'pg_stat%' OR viewname LIKE 'pg_statio%' ORDER BY 1`, 'Statistics views in this Postgres')),
    { kind: 'try', title: 'Find the expensive queries', short: 'pg_stat_statements',
      scene: data(`SELECT left(query, 70) AS query, calls, round(total_exec_time::numeric, 2) AS total_ms, round(mean_exec_time::numeric, 3) AS mean_ms, rows, shared_blks_hit + shared_blks_read AS blocks FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%' AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY total_exec_time DESC LIMIT 8`, 'Top queries by total time'),
      text: `<p>Run a mixed workload: many cheap lookups, a few scans, one N+1 loop. Then rank queries by total time. The N+1 lookups appear as one fingerprint with hundreds of calls.</p>`,
      sql: `SELECT count(*) FROM patients WHERE status = 'screening';
SELECT count(*) FROM patients WHERE email LIKE '%@gmail.com';
SET pg_stat_statements.track = 'all';
DO $$ BEGIN FOR i IN 1..300 LOOP PERFORM * FROM appointments WHERE patient_id = i; END LOOP; END $$;
SELECT queryid, calls, left(query, 60) AS normalized FROM pg_stat_statements WHERE query LIKE '%appointments WHERE patient_id%' ORDER BY calls DESC LIMIT 3;`,
      insight: `Sort by total_exec_time to find what costs the server most, by mean_exec_time for the slowest single calls, and by calls for chatty code. The default, pg_stat_statements.track = top, would count the loop as one DO call; the step sets it to all so the 300 lookups inside show up, as they would if an app sent them one by one. On most servers only a superuser may change this setting.` },
    { kind: 'try', title: 'Table, index and I/O statistics', short: 'Table stats',
      scene: data(`SELECT relname, seq_scan, seq_tup_read, idx_scan, n_tup_ins, n_live_tup FROM pg_stat_user_tables WHERE schemaname = current_schema() ORDER BY seq_tup_read DESC`, 'Scans per table'),
      text: `<p>seq_tup_read tells you how many rows sequential scans read: a table with millions here and few idx_scan is a candidate for an index. statio shows where blocks came from.</p>`,
      sql: `SELECT pg_stat_force_next_flush();
SELECT relname, heap_blks_read, heap_blks_hit, idx_blks_read, idx_blks_hit,
       round(100.0 * heap_blks_hit / nullif(heap_blks_hit + heap_blks_read, 0), 1) AS heap_hit_pct
FROM pg_statio_user_tables WHERE schemaname = current_schema() ORDER BY 1;
SELECT indexrelname, idx_scan, idx_tup_read FROM pg_stat_user_indexes WHERE schemaname = current_schema() ORDER BY idx_scan DESC;` },
    { kind: 'try', title: 'Database-wide counters and pg_stat_io', short: 'Database stats',
      scene: data(`SELECT backend_type, object, context, reads, writes, extends, hits, evictions FROM pg_stat_io WHERE (reads + writes + extends + hits) > 0 ORDER BY hits + reads DESC LIMIT 10`, 'pg_stat_io: who did the I/O'),
      text: `<p>pg_stat_database gives the cache hit ratio, temp file use and deadlocks for the whole database. To get rates, snapshot twice and subtract.</p>`,
      sql: `SELECT datname, xact_commit, xact_rollback, blks_read, blks_hit,
       round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) AS hit_pct, temp_files, temp_bytes, deadlocks, stats_reset
FROM pg_stat_database WHERE datname = current_database();
CREATE TEMP TABLE snap AS SELECT now() AS at, xact_commit FROM pg_stat_database WHERE datname = current_database();
SELECT pg_sleep(0.2);
SELECT pg_stat_force_next_flush();
SELECT round((d.xact_commit - s.xact_commit) / extract(epoch FROM now() - s.at)::numeric, 1) AS commits_per_second FROM pg_stat_database d, snap s WHERE d.datname = current_database();` },
    { kind: 'try', title: 'Who blocks whom, and wait events', short: 'Blocking',
      scene: { type: 'timeline', id: 'activity', caption: 'On a real server: B waits on A\'s row lock. pg_stat_activity shows the wait event and pg_blocking_pids names the blocker.' },
      text: `<p>The query on the left is the one to keep in your notes: every waiting session, what it waits on, and who blocks it. Here it is, ready to paste into a real server:</p>`,
      sql: `SELECT a.pid, a.application_name, a.state, a.wait_event_type, a.wait_event, pg_blocking_pids(a.pid) AS blocked_by,
       now() - a.xact_start AS xact_age, left(a.query, 60) AS query
FROM pg_stat_activity a
WHERE a.wait_event_type IS NOT NULL OR a.state = 'idle in transaction'
ORDER BY a.xact_start;`,
      insight: `Wait event types: Lock (heavyweight locks: rows, tables), LWLock (internal contention, e.g. buffer mapping), IO (reading data files or WAL), Client (waiting for the app), IPC, Timeout. Aurora adds its own IO:Aurora... events (Module 45).` },
    check([
      { q: 'pg_stat_statements shows one query with 2 million calls at 0.3 ms each and another with 40 calls at 900 ms. Which costs the server more in total?', o: ['The 900 ms one', 'The 0.3 ms one: 600 seconds vs 36 seconds', 'Equal', 'Unknown'], a: 1, why: 'Sort by total_exec_time to see cumulative cost.' },
      { q: 'blks_hit/(blks_hit+blks_read) is 92 %. Does that mean 8 % of reads hit the disk?', o: ['Yes, exactly', 'Not necessarily: "read" means outside shared buffers, which may still be the OS page cache', 'It means 92 % are writes', 'It means corruption'], a: 1, why: 'Postgres can\'t tell an OS cache hit from a disk read.' },
      { q: 'How do you get commits per second from pg_stat_database?', o: ['Read xact_commit once', 'Take two snapshots and divide the difference by the elapsed seconds', 'pg_stat_reset()', 'It isn\'t possible'], a: 1, why: 'Counters are cumulative; rates are differences over time.' },
    ]),
    teach('Write the "first 10 minutes" checklist you\'d give an on-call engineer for "the database is slow": which views they open, in which order, and what each one rules in or out.'),
  ]
},
];
