import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const AURORA = `<div class="stack" style="max-width:640px">
<div class="hi"><b>Writer instance</b><span>Postgres engine, buffer cache, query processing. Sends only WAL (redo) records to storage, no data pages.</span></div>
<div class="arrow">↓ log records, quorum: 4 of 6 copies must confirm</div>
<div><b>Cluster volume: distributed storage</b><span>Data in 10 GiB segments, each kept as 6 copies across 3 Availability Zones. Storage nodes apply the log to build pages themselves, repair each other, and grow the volume automatically.</span></div>
<div class="arrow">↑ page reads (any copy that is current)</div>
<div><b>Up to 15 reader instances</b><span>Their own buffer caches, the same volume. They receive the writer's log stream to keep cached pages current, typically well under a second behind.</span></div></div>`;

export const P10 = [
{
  id: 'm42', n: '42', phase: 10, title: 'Memory and caching', mins: 35,
  sub: 'Where Postgres keeps data in memory, the settings that size each area, and what cache numbers really mean.',
  learn: ['Shared buffers', 'OS page cache', 'Buffer manager', 'Buffer replacement', 'work_mem', 'maintenance_work_mem', 'effective_cache_size', 'temp_buffers', 'Sort and hash memory', 'Disk spills', 'Huge pages', 'pg_buffercache', 'pg_prewarm', 'Cold vs warm cache benchmarks', 'Cache hit ratio interpretation'],
  setup: trial({ patients: 20000, appts: 60000 }),
  steps: [
    topics([
      ['Shared buffers', 'Postgres\'s own page cache in shared memory, shared by all backends: shared_buffers (often 25 % of RAM on a plain server). Every page read or written passes through it.'],
      ['OS page cache', 'On a normal server, files are also cached by the operating system, so a "read" that misses shared buffers may still come from RAM. Postgres relies on this double layer.'],
      ['Buffer manager', 'Finds a page in shared buffers through a hash table, pins it while in use, and loads it from the file when it is missing (deep dive 42a).'],
      ['Buffer replacement', 'A clock sweep: each buffer has a usage count that rises on use and falls as the clock passes; a buffer at 0 that isn\'t pinned is evicted. Big sequential scans use a small ring of buffers so they don\'t flush the cache.'],
      ['work_mem', 'Memory per sort, hash or bitmap node, per query, per connection (4 MB default). Exceed it and the node spills to temp files. Total use can be many times work_mem.'],
      ['maintenance_work_mem', 'Memory for VACUUM, CREATE INDEX and ALTER TABLE ADD FOREIGN KEY (64 MB default). More makes index builds and vacuums faster.'],
      ['effective_cache_size', 'Not an allocation: a hint to the planner of how much data is likely cached (shared buffers plus OS cache). Higher values make index scans look cheaper.'],
      ['temp_buffers', 'Per-session memory for temporary tables, which don\'t use shared buffers.'],
      ['Sort and hash memory', 'Sorts and hash tables grow up to work_mem (hashes up to work_mem × hash_mem_multiplier, 2.0), then switch to disk-based algorithms.'],
      ['Disk spills', 'Temp files written when a node exceeds its memory. Seen as "external merge Disk", "Batches: 8" or temp read/written in EXPLAIN, and as temp_bytes in pg_stat_database.'],
      ['Huge pages', '2 MB OS memory pages for shared memory, which cut page-table overhead on big shared_buffers. huge_pages = try uses them when the OS has them reserved.'],
      ['pg_buffercache', 'An extension that lists every shared buffer: which relation and block it holds, whether it is dirty, and its usage count.'],
      ['pg_prewarm', 'An extension that loads a table or index into shared buffers (or the OS cache) on demand, and can re-load what was cached before a restart. Not in this page.'],
      ['Cold vs warm benchmarks', 'The first run reads from disk (cold); repeated runs hit memory (warm). Report which you measured, and benchmark the case production actually sees.'],
      ['Cache hit ratio', 'Hits / (hits + reads) from pg_stat_database or pg_statio. Useful as a trend; "reads" may still come from the OS cache, and on Aurora from the storage layer.'],
    ], html(stack([['SQL executor', 'asks for page (relation, block)'], ['PostgreSQL shared buffers', 'hit: done. miss: ask the OS'], ['Operating system page cache', 'hit: copied from RAM. miss: read the disk'], ['Persistent storage', 'local SSD, EBS volume …']], [1]) + '<p class="small" style="text-align:center">Conventional Postgres. Aurora has no OS page cache for data files and no local data files: a miss goes to the distributed storage layer (Module 45).</p>')),
    { kind: 'try', title: 'The memory settings', short: 'Settings',
      scene: data(`SELECT name, setting, unit, short_desc FROM pg_settings WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem', 'effective_cache_size', 'temp_buffers', 'hash_mem_multiplier', 'huge_pages') ORDER BY 1`, 'Memory settings in this Postgres'),
      text: `<p>shared_buffers is counted in 8 kB pages (unit 8kB). Convert them to sizes, and work out the worst case for work_mem on a busy server.</p>`,
      sql: `SELECT pg_size_pretty(pg_size_bytes(current_setting('shared_buffers'))) AS shared_buffers,
       current_setting('work_mem') AS work_mem,
       pg_size_pretty(100 * 3 * pg_size_bytes(current_setting('work_mem'))) AS worst_case_100_conns_3_sorts;`,
      insight: `work_mem is the setting most likely to cause out-of-memory errors when raised globally. Raise it for one session or one role (ALTER ROLE reports SET work_mem = '256MB') instead.` },
    { kind: 'try', title: 'Spills: memory vs temp files', short: 'Spills',
      scene: { type: 'plan', caption: 'Sort Method and Hash Batches show whether each node fit in memory.' },
      text: `<p>The same aggregate with two work_mem values. Watch the HashAggregate's batches and the sort method change. The plan drawn is the last one.</p>`,
      sql: `SET work_mem = '64kB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT patient_id, count(*) FROM appointments GROUP BY patient_id ORDER BY count(*) DESC, patient_id LIMIT 5;
SET work_mem = '16MB';
SELECT patient_id, count(*) FROM appointments GROUP BY patient_id ORDER BY count(*) DESC, patient_id LIMIT 5;`,
      insight: `With 64 kB the HashAggregate writes batches to disk; with 16 MB everything stays in memory. pg_stat_statements has temp_blks_written per query, so you can find spilling queries without reading plans.` },
    { kind: 'try', title: 'What is in shared buffers', short: 'pg_buffercache',
      scene: data(`SELECT c.relname, count(*) AS buffers, pg_size_pretty(count(*) * 8192) AS cached, round(100.0 * count(*) / greatest(pg_relation_size(c.oid) / 8192, 1), 0) AS pct_of_relation, sum(b.usagecount)::int AS usage FROM pg_buffercache b JOIN pg_class c ON b.relfilenode = pg_relation_filenode(c.oid) WHERE c.relnamespace = current_schema()::regnamespace GROUP BY c.oid, c.relname ORDER BY 2 DESC LIMIT 10`, 'This module\'s relations in shared buffers'),
      text: `<p>pg_buffercache shows which tables and indexes occupy the cache. Read the whole appointments table and look again: all its pages are now cached.</p>`,
      sql: `SELECT count(*) FROM appointments;
SELECT count(*) AS buffers_total, count(*) FILTER (WHERE relfilenode IS NOT NULL) AS in_use, count(*) FILTER (WHERE isdirty) AS dirty FROM pg_buffercache;`,
      insight: `Deep dive 42a watches single pages enter shared buffers, get dirtied and written, and the clock sweep evict them. Deep dive 42b follows a page from shared buffers through the OS cache to the disk.` },
    { kind: 'try', title: 'effective_cache_size changes plans, not memory', short: 'Planner hint',
      scene: data(`SELECT 'run the step' AS hint`, 'Plans are in the results panel'),
      text: `<p>effective_cache_size tells the planner how likely it is that heap pages an index scan revisits are still cached. Force the same index scan under two values and compare its estimated cost: about 28 times higher when the planner thinks almost nothing is cached. Nothing about memory changed.</p>`,
      sql: `CREATE INDEX IF NOT EXISTS appts_patient ON appointments (patient_id);
ANALYZE appointments;
SET enable_bitmapscan = off; SET enable_seqscan = off;
SET effective_cache_size = '64kB';
EXPLAIN SELECT * FROM appointments WHERE patient_id BETWEEN 1 AND 6000;
SET effective_cache_size = '4GB';
EXPLAIN SELECT * FROM appointments WHERE patient_id BETWEEN 1 AND 6000;`,
      insight: `On a real workload, a cost difference that large is what flips the planner between an index scan and a sequential or bitmap scan. Set effective_cache_size to roughly shared_buffers plus the OS cache you expect (on Aurora, the parameter group sets it for you).` },
    check([
      { q: 'work_mem = 64MB, 200 connections, queries with 4 sort nodes each. Worst-case memory for those nodes?', o: ['64 MB', 'About 51 GB (64 MB × 4 × 200)', '12.8 GB', '256 MB'], a: 1, why: 'work_mem is per node per query per connection. Hash nodes may use twice as much (hash_mem_multiplier = 2), so 4 of those would need about 100 GB.' },
      { q: 'What does effective_cache_size allocate?', o: ['That much shared memory', 'Nothing: it only informs the planner\'s cost estimates', 'OS page cache', 'Temp files'], a: 1, why: 'It is a hint about available caching.' },
      { q: 'Right after the caches were emptied, a benchmark runs a query 10 times and reports the average. What is the flaw?', o: ['Too many runs', 'It mixes the first cold run with warm runs, and hides which case production sees', 'Averages are always right', 'It needs more work_mem'], a: 1, why: 'State cold or warm explicitly, and report percentiles.' },
    ]),
    teach('Explain the path a page read takes from the executor down to the disk on a normal Postgres server, which settings size each layer, and why the same picture doesn\'t apply to Aurora.'),
  ]
},
{
  id: 'm43', n: '43', phase: 10, title: 'WAL and durability', mins: 30,
  sub: 'How Postgres makes commits durable, what each write costs in WAL, and the knobs that trade safety for speed.',
  learn: ['Write-Ahead Logging', 'WAL records', 'WAL buffers', 'Log Sequence Numbers', 'Checkpoints', 'Background writer', 'Full-page writes', 'WAL compression', 'fsync', 'synchronous_commit', 'Crash recovery', 'WAL archiving', 'Write amplification', 'Unlogged tables', 'Temporary tables'],
  setup: `CREATE TABLE logged_t (id int, v text);
CREATE UNLOGGED TABLE unlogged_t (id int, v text);
CREATE TABLE indexed_t (id int PRIMARY KEY, v text, w text);
CREATE INDEX ON indexed_t (v); CREATE INDEX ON indexed_t (w);`,
  steps: [
    topics([
      ['Write-Ahead Logging', 'Before a changed data page may be written to disk, the WAL record describing the change must be on disk. Commit only needs the WAL flushed, not the data pages.'],
      ['WAL records', 'Small descriptions of changes: "insert this tuple at block 12, item 4 of relation X", "commit xid 900". Replaying them rebuilds the change.'],
      ['WAL buffers', 'Shared memory (wal_buffers) where records are assembled before the WAL writer or a committing backend writes them to the WAL files.'],
      ['LSN', 'Log Sequence Number: a byte position in the WAL stream, like 0/16B3F28. Every page header holds the LSN of the last record that changed it.'],
      ['Checkpoints', 'Periodically (checkpoint_timeout, or max_wal_size of WAL written) all dirty buffers are flushed and a checkpoint record written. Recovery starts from the last checkpoint, and older WAL can be recycled.'],
      ['Background writer', 'Writes some dirty buffers ahead of need, so backends rarely have to write a page themselves to free a buffer.'],
      ['Full-page writes', 'The first change to a page after a checkpoint logs the whole 8 KB page (a full-page image), so a page torn by a crash mid-write can be restored. The main cause of WAL spikes right after checkpoints.'],
      ['WAL compression', 'wal_compression compresses full-page images (pglz, lz4 or zstd), trading CPU for much less WAL.'],
      ['fsync', 'Forcing data from the OS cache to the disk. fsync = off makes Postgres fast and unsafe: a crash can corrupt the cluster. Never in production.'],
      ['synchronous_commit', 'on: COMMIT waits for its WAL to be flushed. off: COMMIT returns at once and the WAL is flushed within about 3 × wal_writer_delay; a crash can lose the last fraction of a second of commits, but never corrupts data. Settable per transaction.'],
      ['Crash recovery', 'On start after a crash, Postgres replays WAL from the last checkpoint\'s redo point, restoring full-page images and reapplying changes, until the data files match the last committed state.'],
      ['WAL archiving', 'archive_command or archive_library copies each finished WAL segment elsewhere. With a base backup, the archive allows point-in-time recovery (Module 44).'],
      ['Write amplification', 'One logical change becomes heap writes, index writes, WAL records and full-page images, and later vacuum work. More indexes and bigger rows multiply it.'],
      ['Unlogged tables', 'Skip WAL entirely: much faster writes, but emptied after a crash and not replicated. For caches and staging data you can rebuild.'],
      ['Temporary tables', 'Session-private and never WAL-logged, in local buffers (temp_buffers). Dropped at session end.'],
    ], data(`SELECT name, setting, unit FROM pg_settings WHERE name IN ('wal_level', 'fsync', 'synchronous_commit', 'full_page_writes', 'wal_compression', 'wal_buffers', 'checkpoint_timeout', 'max_wal_size', 'wal_writer_delay', 'archive_mode') ORDER BY 1`, 'WAL settings')),
    { kind: 'try', title: 'WAL cost: logged, unlogged, temporary, indexed', short: 'WAL per table kind',
      scene: data(`SELECT 'run the step' AS hint`, 'Byte counts are in the results panel'),
      text: `<p>Insert the same 10,000 rows into four tables and measure the WAL each insert generated, from the LSN before and after. Each index adds its own WAL.</p>
<p>One quirk of this page: its Postgres runs with fsync = off, because it lives in browser memory with no disk to flush. On a real server that setting can corrupt the cluster on a crash.</p>`,
      sql: `CREATE TEMP TABLE wal_cost (kind text, bytes numeric);
CREATE TEMP TABLE temp_t (id int, v text);
DO $$
DECLARE l pg_lsn;
BEGIN
  l := pg_current_wal_insert_lsn(); INSERT INTO logged_t SELECT g, md5(g::text) FROM generate_series(1, 10000) g;
  INSERT INTO wal_cost VALUES ('logged table', pg_current_wal_insert_lsn() - l);
  l := pg_current_wal_insert_lsn(); INSERT INTO unlogged_t SELECT g, md5(g::text) FROM generate_series(1, 10000) g;
  INSERT INTO wal_cost VALUES ('unlogged table', pg_current_wal_insert_lsn() - l);
  l := pg_current_wal_insert_lsn(); INSERT INTO temp_t SELECT g, md5(g::text) FROM generate_series(1, 10000) g;
  INSERT INTO wal_cost VALUES ('temporary table', pg_current_wal_insert_lsn() - l);
  l := pg_current_wal_insert_lsn(); INSERT INTO indexed_t SELECT g, md5(g::text), md5((g + 1)::text) FROM generate_series(1, 10000) g;
  INSERT INTO wal_cost VALUES ('logged + 3 indexes', pg_current_wal_insert_lsn() - l);
END $$;
SELECT kind, pg_size_pretty(bytes) AS wal_written FROM wal_cost;`,
      insight: `Unlogged and temp tables write almost no WAL. That is why they're fast, and why they lose their contents in a crash (unlogged) or at session end (temp). The step uses pg_current_wal_insert_lsn(), the position where the next record will go, because inside one transaction the WAL hasn't been written out yet.` },
    { kind: 'try', title: 'synchronous_commit and what it risks', short: 'synchronous_commit',
      scene: html(table(['synchronous_commit', 'COMMIT waits for', 'A crash can lose', 'Corruption?'], [['on (default)', 'Local WAL flush (and synchronous standbys, if configured)', 'Nothing committed', 'No'], ['remote_apply', 'Standby flushed and applied the WAL', 'Nothing committed', 'No'], ['remote_write', 'Standby received the WAL but has not flushed it to disk', 'The last commits, if both machines crash together', 'No'], ['local', 'Local flush only, even with sync standbys', 'Nothing locally', 'No'], ['off', 'Nothing: returns at once', 'The last ~0.6 s of commits', 'No'], ['fsync = off (not this setting)', '—', 'Anything', 'Yes, possibly the whole cluster']])),
      text: `<p>synchronous_commit = off can be set for one transaction, so low-value writes (like view counters) skip the flush while important ones keep it.</p>`,
      sql: `BEGIN;
SET LOCAL synchronous_commit = off;
INSERT INTO logged_t VALUES (0, 'page view counter');
COMMIT;
SHOW synchronous_commit;`,
      insight: `On Aurora, commits wait for 4 of 6 storage copies to confirm the log (wait event IO:XactSync). synchronous_commit = off skips that wait, with the same trade-off.` },
    { kind: 'try', title: 'Write amplification across the whole system', short: 'Amplification',
      scene: data(`SELECT wal_records, wal_fpi, pg_size_pretty(wal_bytes) AS wal_bytes, pg_size_pretty(wal_fpi_bytes) AS fpi_bytes, stats_reset FROM pg_stat_wal`, 'pg_stat_wal: WAL written since the last reset'),
      text: `<p>pg_stat_wal counts all WAL written by the server. Update 10,000 rows of the indexed table and compare records and full-page images. Deep dive 43a shows a full-page image appear right after a checkpoint, record by record.</p>`,
      sql: `SELECT pg_stat_reset_shared('wal');
CHECKPOINT;
UPDATE indexed_t SET w = md5(w);
SELECT pg_stat_force_next_flush();
SELECT wal_records, wal_fpi, pg_size_pretty(wal_bytes) AS wal_bytes FROM pg_stat_wal;`,
      insight: `Updating w (an indexed column) can't be HOT, so every row writes a heap record plus an index record for each index. Full-page images appear for every page touched for the first time since the CHECKPOINT.` },
    check([
      { q: 'At COMMIT with synchronous_commit = on, what must be on disk?', o: ['The changed data pages', 'The transaction\'s WAL records, up to its commit record', 'Nothing', 'A checkpoint'], a: 1, why: 'Data pages can be written later; the WAL is enough to redo them.' },
      { q: 'WAL volume jumps right after every checkpoint. Why?', o: ['Autovacuum', 'Full-page images: the first change to each page after a checkpoint logs the whole page', 'Network', 'pg_dump'], a: 1, why: 'Spreading checkpoints out (or wal_compression) reduces it.' },
      { q: 'A staging table is rebuilt every hour. Several sessions read it, and nobody needs it after a crash. What should it be?', o: ['Partitioned', 'UNLOGGED', 'TEMP', 'Materialized view'], a: 1, why: 'No WAL, much faster writes; emptied on crash, which is fine for rebuildable data.' },
    ]),
    teach('Explain to a teammate what "durable" means at COMMIT in Postgres, what synchronous_commit = off risks and doesn\'t risk, and why fsync = off is a completely different thing.'),
  ]
},
{
  id: 'm44', n: '44', phase: 10, title: 'Replication and disaster recovery', mins: 35,
  sub: 'Physical and logical replication, replicas and lag, backups and point-in-time recovery, pooling and HA.',
  learn: ['Physical replication', 'Logical replication', 'Streaming replication', 'Synchronous vs asynchronous', 'Replication slots', 'Publications and subscriptions', 'Read replicas', 'Replication lag', 'Hot standby', 'Standby query conflicts', 'Failover', 'Backup and restore', 'Point-in-time recovery', 'pg_dump vs pg_basebackup', 'RPO and RTO', 'PgBouncer', 'High availability'],
  setup: `CREATE TABLE patients (id int PRIMARY KEY, name text);
INSERT INTO patients SELECT g, 'P' || g FROM generate_series(1, 100) g;`,
  steps: [
    topics([
      ['Physical replication', 'Replicas replay the primary\'s WAL byte for byte, so they are exact copies of the whole cluster, same major version, read-only.'],
      ['Logical replication', 'Changes decoded from the WAL into row-level inserts, updates and deletes, sent per table. Works across major versions and to different schemas; used for upgrades, CDC and selective copies.'],
      ['Streaming replication', 'A standby connects and receives WAL continuously from a WAL sender process, instead of waiting for whole WAL files to be archived.'],
      ['Synchronous vs asynchronous', 'Asynchronous: COMMIT doesn\'t wait for replicas, so a failover can lose the last commits. Synchronous (synchronous_standby_names): COMMIT waits for chosen standbys, adding network latency to every commit.'],
      ['Replication slots', 'Make the primary keep WAL (and, for logical slots, catalog rows) until a consumer confirms it. A slot whose consumer disappeared fills the disk, and can hold back vacuum (Module 35).'],
      ['Publications and subscriptions', 'Logical replication\'s two ends: CREATE PUBLICATION on the source lists tables; CREATE SUBSCRIPTION on the target connects and applies changes.'],
      ['Read replicas', 'Standbys that serve read-only queries, to scale reads or isolate reporting.'],
      ['Replication lag', 'How far a replica is behind: bytes of WAL (sent vs replayed LSN) or time (now() - pg_last_xact_replay_timestamp(), which also grows when the primary is simply idle). Reads from a lagging replica can be stale.'],
      ['Hot standby', 'A standby that accepts read queries while it replays WAL (hot_standby = on).'],
      ['Standby query conflicts', 'Replaying a VACUUM that removed rows a standby query still needs conflicts with that query. After max_standby_streaming_delay the query is cancelled. hot_standby_feedback avoids it by holding the primary\'s horizon, at the cost of bloat there.'],
      ['Failover', 'Promoting a standby to primary when the primary fails, and pointing clients at it: by tools (Patroni, repmgr) or the cloud service.'],
      ['Backup and restore', 'Logical backups (pg_dump) save SQL or data per database; physical backups (pg_basebackup, snapshots) copy the cluster\'s files.'],
      ['Point-in-time recovery', 'Restore a physical base backup, then replay archived WAL up to a chosen moment, such as one second before a bad DELETE.'],
      ['pg_dump vs pg_basebackup', 'pg_dump: one database, portable across versions, slow to restore large data, no PITR. pg_basebackup: the whole cluster, same version, fast to restore, the base for PITR and new replicas.'],
      ['RPO and RTO', 'Recovery Point Objective: how much data you can afford to lose. Recovery Time Objective: how long you can afford to be down. They decide which of the above you need.'],
      ['PgBouncer', 'A lightweight connection pooler in front of Postgres. Transaction pooling lets thousands of client connections share a few server connections, but session features (SET, advisory locks, LISTEN, temp tables) don\'t carry across transactions.'],
      ['High availability', 'Replicas plus automatic failover plus clients that reconnect: the system keeps serving when one server dies. Managed services like Aurora provide it as a feature.'],
    ], html(table(['', 'Physical', 'Logical'], [['Copies', 'The whole cluster, byte for byte', 'Chosen tables, row changes'], ['Versions', 'Same major version', 'Across major versions'], ['Replica writable?', 'No', 'Yes (other tables)'], ['DDL replicated?', 'Yes, everything', 'No, schema changes are manual'], ['Used for', 'HA, read replicas, PITR', 'Upgrades, CDC, consolidation']]))),
    { kind: 'try', title: 'The replication views and settings', short: 'Views',
      scene: data(`SELECT name, setting FROM pg_settings WHERE name IN ('wal_level', 'max_wal_senders', 'max_replication_slots', 'hot_standby', 'hot_standby_feedback', 'max_standby_streaming_delay', 'synchronous_standby_names', 'wal_keep_size', 'max_slot_wal_keep_size') ORDER BY 1`, 'Replication settings'),
      text: `<p>This page runs a single server, so these views are empty. On a primary, pg_stat_replication has one row per connected standby with its lag; pg_replication_slots lists slots and how much WAL each retains.</p>`,
      sql: `SELECT pg_current_wal_lsn() AS current_lsn, pg_walfile_name(pg_current_wal_lsn()) AS wal_file;
SELECT application_name, state, sent_lsn, replay_lsn, write_lag, replay_lag FROM pg_stat_replication;
SELECT slot_name, slot_type, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS wal_retained FROM pg_replication_slots;`,
      insight: `Alert on an inactive slot with growing wal_retained. max_slot_wal_keep_size (PG 13+) limits how much WAL a slot can keep before it is invalidated. The default is -1, no limit, and the limit is applied only at checkpoints, so leave some spare disk space above it.` },
    { kind: 'try', title: 'A publication for logical replication', short: 'Publications',
      scene: data(`SELECT pubname, puballtables, pubinsert, pubupdate, pubdelete FROM pg_publication ORDER BY 1`, 'Publications'),
      text: `<p>A publication lists what to send. The subscriber side would run CREATE SUBSCRIPTION ... CONNECTION '...' PUBLICATION ... on another server. This server's wal_level is replica, so logical decoding wouldn't start here until wal_level = logical.</p>`,
      sql: `CREATE PUBLICATION patients_pub FOR TABLE patients;
SELECT * FROM pg_publication_tables WHERE pubname = 'patients_pub';
SELECT relreplident FROM pg_class WHERE oid = 'patients'::regclass;`,
      insight: `relreplident d means updates and deletes are identified by the primary key. A table without a primary key needs REPLICA IDENTITY FULL (slow) or an index before logical replication can send its updates.` },
    { kind: 'try', title: 'Backups, PITR, RPO and RTO', short: 'Backups',
      scene: html(table(['', 'pg_dump', 'pg_basebackup + WAL archive', 'Storage or cloud snapshot'], [['Scope', 'One database', 'Whole cluster', 'Whole volume'], ['Restore speed', 'Slow (replays SQL, rebuilds indexes)', 'Fast (copy files, replay WAL)', 'Fastest'], ['Point-in-time', 'No', 'Yes, to any second covered by WAL', 'Snapshot time, or PITR with WAL'], ['Across versions', 'Yes', 'No', 'No'], ['Typical RPO', 'Hours (time since dump)', 'Seconds', 'Minutes or seconds']])),
      text: `<p>Pick the method from the RPO and RTO you need. Most production setups combine physical backups with archived WAL (or the managed equivalent) and keep pg_dump for portable copies of single databases.</p>`,
      sql: `SELECT name, setting FROM pg_settings WHERE name IN ('archive_mode', 'archive_command', 'archive_library', 'archive_timeout') ORDER BY 1;`,
      insight: `A backup you haven't restored is a hope, not a backup. Schedule regular restore tests and time them: the measured time must be below your RTO.` },
    { kind: 'try', title: 'Pooling with PgBouncer', short: 'PgBouncer',
      scene: html(table(['Mode', 'Server connection held for', 'Breaks'], [['session', 'The whole client session', 'Nothing, but little sharing'], ['transaction', 'One transaction', 'SET (non-LOCAL), session advisory locks, LISTEN, WITH HOLD cursors, temp tables across transactions; protocol prepared statements unless max_prepared_statements is set (PgBouncer 1.21+)'], ['statement', 'One statement', 'Multi-statement transactions']])),
      text: `<p>Transaction pooling is what lets 5,000 app connections share 50 server connections. Code must not rely on session state between transactions. These are the statements that behave differently through it:</p>`,
      sql: `SELECT 'SET work_mem = ''64MB'' (lasts the session, so leaks to other clients)' AS risky UNION ALL
SELECT 'SET LOCAL work_mem = ''64MB'' inside BEGIN ... COMMIT (safe)' UNION ALL
SELECT 'pg_advisory_lock(1) (session level: unsafe)' UNION ALL
SELECT 'pg_advisory_xact_lock(1) (transaction level: safe)';`,
      insight: `RDS Proxy (Module 45) does similar pooling, and "pins" a client to one server connection when it detects session state, which quietly removes the benefit.` },
    check([
      { q: 'You must upgrade from PG 13 to 16 with minutes of downtime. Which replication helps?', o: ['Physical streaming replication', 'Logical replication into a new PG 16 cluster, then switch', 'pg_basebackup', 'Synchronous replication'], a: 1, why: 'Physical replication needs the same major version.' },
      { q: 'The primary\'s disk fills with WAL although archiving works. First thing to check?', o: ['Autovacuum', 'An inactive replication slot retaining WAL', 'work_mem', 'Checkpoint timeout'], a: 1, why: 'Slots keep WAL until their consumer confirms it.' },
      { q: 'Business says "we can lose at most 5 seconds of data and must be back in 15 minutes". Which numbers are these?', o: ['RTO 5 s, RPO 15 min', 'RPO 5 s, RTO 15 min', 'Both RPO', 'Neither'], a: 1, why: 'RPO is data loss; RTO is downtime.' },
    ]),
    teach('Explain to your manager the difference between a read replica, a backup and point-in-time recovery, using RPO and RTO, and what each would and wouldn\'t save you from (a server dying vs a bad DELETE).'),
  ]
},
{
  id: 'm45', n: '45', phase: 10, title: 'AWS Aurora PostgreSQL', mins: 40,
  sub: 'How Aurora differs from a normal Postgres server, and how to monitor, size and pay for it.',
  learn: ['Aurora distributed storage', 'Compute and storage separation', 'Writer vs reader instances', 'Cluster endpoints', 'Reader endpoints', 'Provisioned vs Serverless', 'Aurora buffer cache', 'Cluster cache management', 'Replica cache independence', 'Aurora wait events', 'CloudWatch metrics', 'Database Insights', 'Average Active Sessions', 'Load vs vCPU count', 'RDS Proxy', 'Parameter groups', 'Instance vs cluster parameters', 'Aurora I/O costs', 'Standard vs I/O-Optimized', 'Benchmarking on readers vs writers', 'Graviton', 'Instance sizing and cost'],
  setup: ``,
  steps: [
    topics([
      ['Distributed storage', 'One cluster volume shared by all instances, stored in 10 GiB segments with 6 copies across 3 Availability Zones. A write counts when 4 of the 6 confirm; reads need any up-to-date copy. The volume grows automatically.'],
      ['Compute and storage separation', 'Instances run the Postgres engine and caches; storage is a separate service. You can add readers, resize or replace instances without copying data.'],
      ['Writer vs readers', 'One writer handles all writes. Up to 15 readers share the same volume, read-only, each with its own cache, kept current by the writer\'s log stream.'],
      ['Cluster endpoint', 'DNS name that always points to the current writer, including after a failover. Use it for writes.'],
      ['Reader endpoint', 'DNS name that spreads new connections across readers. It balances connections, not queries, so a pool of long-lived connections can stick to one reader. With no reader in the cluster it points to the writer, and then accepts writes. Instance and custom endpoints exist too.'],
      ['Provisioned vs Serverless v2', 'Provisioned: you choose an instance class. Serverless v2: capacity in Aurora Capacity Units (about 2 GiB of memory each) scales up and down in small steps within a min and max you set. Both can mix in one cluster.'],
      ['Aurora buffer cache', 'There are no local data files, so no OS page cache for data. Aurora gives shared_buffers most of the instance memory (around three quarters by default), and the cache can survive engine restarts.'],
      ['Cluster cache management', 'An option (apg_ccm_enabled) that keeps a chosen failover reader\'s cache in sync with the writer\'s hot pages, so it is warm when promoted.'],
      ['Replica cache independence', 'Each reader caches what its own queries read. A query fast on the writer can be slow on a cold reader, and vice versa.'],
      ['Aurora wait events', 'Familiar ones (Lock, LWLock, CPU) plus Aurora\'s own, such as IO:XactSync (commit waiting for storage to confirm the log) and IO:DataFileRead (page fetched from storage).'],
      ['CloudWatch metrics', 'CPUUtilization, FreeableMemory, DatabaseConnections, BufferCacheHitRatio, CommitLatency, AuroraReplicaLag, VolumeReadIOPs and VolumeWriteIOPs (billed I/O, counted per 5 minutes, not per second), Deadlocks and more, per instance or cluster.'],
      ['Database Insights', 'CloudWatch Database Insights (the successor to Performance Insights) samples active sessions every second and breaks database load down by wait event, SQL statement, user and host.'],
      ['Average Active Sessions', 'DB load measured as the average number of sessions active (running or waiting) at once. The top-line number in Database Insights.'],
      ['Load vs vCPUs', 'If load from CPU alone is above the instance\'s vCPU count, sessions queue for CPU. Load above vCPUs made of IO or Lock waits points elsewhere.'],
      ['RDS Proxy', 'A managed connection pooler between apps and the cluster: multiplexes many client connections, and holds them during failover. Session state (SET, temp tables, some prepared statements) pins a client to one connection.'],
      ['Parameter groups', 'Postgres settings live in parameter groups attached to the cluster or instance, not in postgresql.conf. Static parameters need a reboot; dynamic ones apply live.'],
      ['Instance vs cluster parameters', 'DB cluster parameter groups hold settings that must match across instances (for example logical replication, timezone); DB parameter groups hold per-instance ones (for example work_mem, shared_buffers). Some can be set at either level.'],
      ['I/O costs', 'Aurora Standard charges per million read and write I/O requests to storage, plus storage and instance hours. Heavy scans and big working sets that don\'t fit in cache cost money directly.'],
      ['Standard vs I/O-Optimized', 'I/O-Optimized has no per-I/O charge but higher instance and storage prices. AWS suggests it when I/O is more than about 25 % of your Aurora bill.'],
      ['Readers vs writers in benchmarks', 'Benchmark where the query will run. Readers have their own caches, see changes after a small lag, and the reader endpoint balances connections, not load.'],
      ['Graviton', 'ARM-based instance classes (r6g, r7g, r8g and similar) that usually give better price-performance than comparable Intel classes. Test extensions and drivers, then switch.'],
      ['Sizing and cost', 'Size memory so the working set fits the buffer cache (watch BufferCacheHitRatio and VolumeReadIOPs), size CPU from load vs vCPUs, use readers or Serverless v2 for variable read load, and consider reserved instances for steady ones.'],
    ], html(AURORA)),
    { kind: 'concept', title: 'Storage: what changes from normal Postgres', short: 'Storage',
      scene: html(table(['', 'Postgres on a server', 'Aurora PostgreSQL'], [['Data files', 'Local disk or EBS, per server', 'One shared cluster volume'], ['Writes to storage', 'Data pages (checkpoints) + WAL', 'Log records only; storage builds pages'], ['Full-page writes', 'Needed for torn pages', 'Not needed'], ['Replicas', 'Own copy of the data, replay WAL', 'Share the volume, update caches from the log'], ['Typical replica lag', 'Seconds or less, varies', 'Usually well under a second'], ['Shared buffers', '~25 % of RAM, plus OS cache', 'Most of the instance memory'], ['Crash recovery', 'Replay WAL since last checkpoint', 'Storage already applied the log: fast restart']])),
      text: `<p>The writer sends WAL records, not pages, to six storage copies and considers a write durable when four confirm. Storage nodes turn the log into pages in the background. That removes checkpoint page flushes and full-page images from the writer's work, and lets readers share the same data.</p>
<p>What doesn't change: MVCC, VACUUM, bloat, indexes, the planner, locks and everything in Phases 1 to 9. Aurora is the same Postgres engine above the storage layer.</p>`,
      insight: `Some Postgres features behave differently or are managed for you on Aurora: no direct file access, so no pg_basebackup or archive_command; backups and PITR are continuous and built in; extensions are limited to the supported list for your engine version.` },
    { kind: 'concept', title: 'Endpoints, readers and caches', short: 'Endpoints',
      scene: html(table(['Endpoint', 'Points to', 'Use for'], [['Cluster (writer)', 'The current writer, follows failover', 'All writes, and reads that must see the latest data'], ['Reader', 'Readers, one per new connection (DNS round robin)', 'Read-only traffic that tolerates a small lag'], ['Instance', 'One specific instance', 'Diagnostics, pinning a workload'], ['Custom', 'A set of instances you choose', 'Separating reporting from app reads']])),
      text: `<p>Long-lived pooled connections opened through the reader endpoint stay on whichever reader DNS gave them, so load can end up uneven. Recycling connections (pool_recycle) or a driver that understands Aurora topology spreads it again.</p>
<p>Each reader warms its own cache. A failover to a reader whose cache is cold is slow for a while, which is what cluster cache management prevents for the reader you mark as the first failover target.</p>`,
      insight: `On Aurora, run SELECT aurora_version(); and SELECT * FROM aurora_replica_status(); to see the engine version and each instance's lag. Check feature availability (for example uuidv7, skip scans, virtual generated columns) against that version: the Postgres in this page is newer than many Aurora versions.` },
    { kind: 'concept', title: 'Load, wait events and Database Insights', short: 'Monitoring',
      scene: html(table(['You see', 'It usually means', 'Look at'], [['Load ≫ vCPUs, mostly CPU', 'CPU-bound: too much work per query or too many queries', 'Top SQL by CPU, missing indexes, N+1'], ['IO:DataFileRead high', 'Working set not in cache; reads go to storage', 'BufferCacheHitRatio, VolumeReadIOPs, plans with large scans'], ['IO:XactSync high', 'Many small commits waiting on storage', 'Batch commits, synchronous_commit for low-value writes'], ['Lock:transactionid / Lock:tuple', 'Row lock contention', 'pg_blocking_pids, hot rows, transaction length'], ['LWLock:BufferMapping', 'Contention in shared buffers', 'Instance size, hot pages, query patterns'], ['Client:ClientRead', 'Waiting for the app', 'App latency, idle in transaction']])),
      text: `<p>Database Insights draws DB load (average active sessions) as a stacked chart by wait event, next to a line for the vCPU count. Start there: is the load above the line, and what colour is it?</p>
<p>Everything from Module 37 still works on Aurora: pg_stat_statements, pg_stat_activity and pg_locks are the same views.</p>` },
    { kind: 'concept', title: 'Paying for Aurora', short: 'Cost',
      scene: html(table(['Lever', 'What to check', 'Typical action'], [['Instance class', 'CPU vs vCPUs in load, FreeableMemory', 'Right-size; try Graviton classes'], ['I/O charges (Standard)', 'VolumeReadIOPs + VolumeWriteIOPs cost as a share of the bill', 'Switch to I/O-Optimized above about 25 %; fix scans that miss the cache'], ['Readers', 'Reader CPU and replica lag', 'Remove idle readers; Serverless v2 for spiky read load'], ['Connections', 'DatabaseConnections, memory per backend', 'RDS Proxy or app-side pooling'], ['Storage', 'VolumeBytesUsed growth, bloat', 'VACUUM tuning, archive old data, drop unused indexes']])),
      text: `<p>Every optimization in this course has a cost angle on Aurora: an index that avoids a full scan saves I/O charges on Standard; less bloat means less storage and fewer pages to read; fewer connections allow a smaller instance.</p>
<p>Benchmark on the instance type and endpoint you'll use, and include cost per 1,000 requests next to latency in your results (Module 50).</p>` },
    check([
      { q: 'Why does Aurora set shared_buffers far higher than the usual 25 % of RAM?', o: ['A bug', 'There is no OS page cache for data files, so the buffer cache is the only memory cache', 'Readers need it', 'To store WAL'], a: 1, why: 'Without local data files, double buffering doesn\'t exist.' },
      { q: 'Database Insights shows load of 12 on a 4-vCPU writer, almost all CPU. Meaning?', o: ['Storage is slow', 'Sessions are queuing for CPU: reduce work per query or add CPU', 'Locks', 'Replica lag'], a: 1, why: 'CPU load above vCPUs means waiting to run.' },
      { q: 'When does Aurora I/O-Optimized usually pay off?', o: ['Always', 'When I/O charges are more than about a quarter of the Aurora bill', 'Never for writes', 'Only on Serverless'], a: 1, why: 'It trades higher instance and storage prices for no I/O charge.' },
    ]),
    teach('Explain to your team how Aurora\'s storage differs from a normal Postgres server, what that changes (replicas, caches, WAL, costs) and what it doesn\'t change at all.'),
  ]
},
];
