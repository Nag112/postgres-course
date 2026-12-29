import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

export const P3 = [
{
  id: 'm12', n: '12', phase: 3, title: 'Heap, pages and tuples', mins: 20,
  sub: 'The map of how a row is laid out on disk. The three deep dives after this module open every byte.',
  learn: ['Heap storage', 'Physical row organization', '8 KB pages', 'Page headers', 'Line pointers', 'Tuple headers', 'Alignment and padding', 'CTID', 'Physical vs logical row identifiers', 'Row size estimation', 'Relation files and forks'],
  setup: `CREATE TABLE people (id int PRIMARY KEY, name text);
INSERT INTO people SELECT g, 'person ' || g FROM generate_series(1, 1000) g;
CREATE TABLE wide (a bigint, b bigint, c bigint, d bigint, e bool);
INSERT INTO wide SELECT g, g, g, g, true FROM generate_series(1, 2000) g;
VACUUM ANALYZE;`,
  steps: [
    topics([
      ['Heap storage', 'A Postgres table is a heap: rows are kept in no particular order, wherever there is room. Order comes only from indexes or ORDER BY.'],
      ['Physical row organization', 'Each row version is a tuple stored inside one page. Updating a row writes a new tuple; the old one stays until VACUUM or page pruning (Module 14) removes it.'],
      ['8 KB pages', 'Every table and index file is a sequence of 8192-byte pages (blocks). Postgres reads and writes whole pages, never single rows.'],
      ['Page header', 'The first 24 bytes of each page: the LSN of the last WAL record that changed it, a checksum, flags, and pd_lower and pd_upper, which mark where free space starts and ends.'],
      ['Line pointers', 'A 4-byte slot per tuple, growing down from the header. Each holds the tuple\'s offset and length, so tuples can move inside the page while their slot number stays fixed.'],
      ['Tuple header', '23 bytes before the data: xmin and xmax (who created and who deleted this version), a command id, t_ctid (the newer version\'s address), flag bits, and the null bitmap.'],
      ['Alignment and padding', 'Tuples start on 8-byte boundaries (MAXALIGN), and each value starts on its type\'s alignment, so Postgres inserts padding bytes. Column order changes row size.'],
      ['CTID', 'The physical address of a tuple: (page, line pointer). (3,17) is item 17 on page 3. It is what an index stores to find the row.'],
      ['Physical vs logical identifiers', 'ctid changes whenever the row is updated or the table is rewritten, so never store it. A primary key is the logical identifier: stable for the row\'s whole life.'],
      ['Row size estimation', 'Per row: 4 bytes of line pointer + 24 bytes of aligned header + the data, padded to 8. Divide the 8,168 usable bytes per page by that to estimate rows per page and table size.'],
      ['Relation files and forks', 'A table is files named by its relfilenode: the main fork with the data, _fsm (free space map), _vm (visibility map), split into 1 GB segments.'],
    ], html(stack([['Page header · 24 bytes', 'pd_lsn, pd_checksum, pd_flags, pd_lower, pd_upper, pd_special, version, pd_prune_xid'], ['Line pointers · 4 bytes each, growing down', 'lp 1, lp 2, lp 3 … each: offset, flags, length'], ['Free space', 'between pd_lower and pd_upper'], ['Tuples · growing up from the end of the page', '23-byte header + null bitmap + padding + the column values'], ['Special space', 'empty in tables; indexes keep their sibling links here']], [2]))),
    { kind: 'try', title: 'ctid is physical, the primary key is logical', short: 'ctid vs key',
      scene: data(`SELECT ctid, id, name FROM people WHERE id IN (1, 2, 500) ORDER BY id`, 'Three rows and their addresses'),
      text: `<p>Update a row and its ctid changes, because the new version is a new tuple. Its id stays the same. VACUUM FULL rewrites the whole table, so every ctid can change.</p>`,
      sql: `SELECT ctid, id FROM people WHERE id = 2;
UPDATE people SET name = 'renamed' WHERE id = 2;
SELECT ctid, id FROM people WHERE id = 2;
VACUUM FULL people;
SELECT ctid, id FROM people WHERE id = 2;`,
      insight: `People sometimes use ctid to delete duplicates in one statement (DELETE ... WHERE ctid NOT IN (SELECT min(ctid) ...)). That works because it runs in one snapshot. Keeping a ctid in your app between requests does not.` },
    { kind: 'try', title: 'Estimate a table\'s size before you build it', short: 'Row size',
      scene: data(`SELECT relname, pg_relation_size(oid) / 8192 AS real_pages, reltuples::int AS rows FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('people', 'wide') ORDER BY 1`, 'Real sizes'),
      text: `<p>A row of <code>wide</code> has four bigints (32 bytes) and a bool (1 byte). Header 23 bytes rounds to 24; data 33 bytes ends at 57, padded to 64. Add the 4-byte line pointer: 68 bytes. 8,168 / 68 = 120 rows per page, so 2,000 rows need about 17 pages.</p>
<p>Check the estimate against reality, then estimate a 50-million-row version.</p>`,
      sql: `SELECT 24 + 32 + 1 AS unpadded, ((24 + 32 + 1 + 7) / 8) * 8 AS padded_tuple, ((24 + 33 + 7) / 8) * 8 + 4 AS per_row_with_lp,
       floor(8168.0 / (((24 + 33 + 7) / 8) * 8 + 4)) AS rows_per_page;
SELECT count(*) AS rows, count(DISTINCT (ctid::text::point)[0]) AS pages_used, max((ctid::text::point)[1])::int AS max_rows_on_a_page FROM wide;
SELECT pg_size_pretty(ceil(50000000 / 120.0)::bigint * 8192) AS estimate_for_50m_rows;`,
      insight: `The (ctid::text::point)[0] trick turns '(16,85)' into page 16. Deep dive 12b explains why people holds exactly 185 rows per page.` },
    check([
      { q: 'Each row of a table has a 24-byte aligned header and 40 bytes of data. About how many rows fit in one page?', o: ['128', 'About 120: 8,168 / (24 + 40 + 4)', '200', '8192 / 40 = 204'], a: 1, why: 'Count the header and the line pointer too: 68 bytes per row.' },
      { q: 'Why shouldn\'t an app store ctid as a row id?', o: ['It is secret', 'It changes when the row is updated or the table rewritten', 'It is too long', 'It is only for indexes'], a: 1, why: 'ctid is a physical address of one row version.' },
    ]),
    teach('Draw, in words, an 8 KB heap page with three rows: where the header, the line pointers, the free space and the tuples are, and what a ctid like (0,2) points at.'),
  ]
},
{
  id: 'm13', n: '13', phase: 3, title: 'MVCC', mins: 30,
  sub: 'How Postgres lets readers and writers work at the same time, and what it costs.',
  learn: ['Multi-Version Concurrency Control', 'Transaction IDs', 'xmin and xmax', 'Tuple visibility', 'Transaction snapshots', 'Live and dead tuples', 'Why UPDATE creates new row versions', 'Why DELETE does not remove rows at once', 'Readers vs writers', 'Visibility horizons', 'Long-running transactions'],
  setup: `CREATE TABLE acct (id int PRIMARY KEY, balance int) WITH (autovacuum_enabled = off);
INSERT INTO acct SELECT g, 100 FROM generate_series(1, 1000) g;`,
  steps: [
    topics([
      ['MVCC', 'Instead of locking a row while it is read, Postgres keeps several versions of it. Each transaction sees the versions that were committed when its snapshot was taken.'],
      ['Transaction IDs', 'Each transaction that writes gets a 32-bit xid, in order. Read-only transactions don\'t need one. xids wrap around after about 4 billion, which is why VACUUM must freeze old rows (Module 34).'],
      ['xmin and xmax', 'Every tuple records the xid that created it (xmin) and the xid that deleted or replaced it (xmax). xmax is 0 in a new row. A live row can have one too, from a row lock or a delete that was rolled back.'],
      ['Tuple visibility', 'A tuple is visible to you if its xmin committed before your snapshot and its xmax is empty, only a row lock, aborted, or not yet committed in your snapshot.'],
      ['Snapshots', 'A snapshot records which xids were finished at a moment: xmin (all older are done), xmax (all at or above haven\'t started) and the list in between still running. READ COMMITTED takes one per statement, REPEATABLE READ one per transaction.'],
      ['Live and dead tuples', 'A live tuple is visible to someone now or later. A dead tuple is no longer visible to any running or future transaction, and VACUUM or page pruning (Module 14) can reclaim its space.'],
      ['Why UPDATE makes a new version', 'Readers with an older snapshot may still need the old values, so UPDATE writes a whole new tuple and sets xmax on the old one. An update is an insert plus a delete.'],
      ['Why DELETE doesn\'t remove the row', 'DELETE only sets xmax. Other transactions may still see the row, and a rollback must be able to undo it, so the bytes stay until a later cleanup.'],
      ['Readers vs writers', 'Readers never block writers and writers never block readers. Two writers to the same row do wait for each other (Module 29).'],
      ['Visibility horizon', 'The oldest xmin of any running snapshot. Tuples deleted after it might still be needed by someone, so VACUUM must keep them.'],
      ['Long-running transactions', 'A transaction that has written something, or that keeps a snapshot (REPEATABLE READ, or a query still running), holds the horizon back for the whole database until it ends. Dead tuples pile up and tables bloat. A READ COMMITTED transaction that has only read holds nothing back between its statements.'],
    ], { type: 'timeline', id: 'nonrepeatable', caption: 'Two sessions on a real Postgres. In READ COMMITTED, A sees B\'s committed change; in REPEATABLE READ it keeps seeing its first snapshot.' }),
    { kind: 'try', title: 'Your xid and your snapshot', short: 'Snapshots',
      scene: data(`SELECT pg_current_snapshot() AS snapshot_now`, 'pg_current_snapshot(): xmin:xmax:running xids'),
      text: `<p>A read-only transaction has no xid until it writes. Ask for one with pg_current_xact_id(). Then see the xmin of the tuples you wrote: it is your xid.</p>`,
      sql: `BEGIN;
SELECT pg_current_xact_id_if_assigned() AS before_writing;
UPDATE acct SET balance = balance - 10 WHERE id = 1;
SELECT pg_current_xact_id() AS my_xid, pg_current_snapshot() AS my_snapshot;
SELECT xmin, xmax, ctid, * FROM acct WHERE id = 1;
COMMIT;`,
      insight: `The snapshot reads xmin:xmax:list. Here only your session exists, so the list of running xids is empty. On a busy server it lists every transaction that was still running when the snapshot was taken.` },
    { kind: 'try', title: 'Live and dead tuples', short: 'Dead tuples',
      scene: data(`SELECT n_live_tup, n_dead_tup, n_tup_upd, n_tup_del, pg_relation_size('acct') / 8192 AS pages FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'acct'`, 'What the statistics say about acct'),
      text: `<p>Update every row once. The table now holds 2,000 tuples: 1,000 live and 1,000 dead, and it has grown. VACUUM marks the dead space reusable, but the file does not shrink.</p>`,
      sql: `UPDATE acct SET balance = balance + 1;
SELECT pg_stat_force_next_flush();
SELECT n_live_tup, n_dead_tup, pg_relation_size('acct') / 8192 AS pages FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'acct';
VACUUM acct;
SELECT pg_stat_force_next_flush();
SELECT n_live_tup, n_dead_tup, pg_relation_size('acct') / 8192 AS pages FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'acct';`,
      insight: `pg_stat_force_next_flush() makes this session publish its counters now. Normally they arrive within a second, so you rarely need it.` },
    { kind: 'try', title: 'A long transaction holds back cleanup', short: 'Horizon',
      scene: { type: 'timeline', id: 'horizon', caption: 'A real Postgres: session A holds a REPEATABLE READ snapshot while B updates 1,000 rows and runs VACUUM VERBOSE twice.' },
      text: `<p>Read the timeline. While A's snapshot is open, B's VACUUM reports "1000 are dead but not yet removable": A might still need the old versions. Once A commits, the same VACUUM removes them.</p>
<p>The same happens with a session that wrote something and was left "idle in transaction", an abandoned replication slot or a forgotten prepared transaction. This query finds the sessions on a real server; Module 35 also looks for slots and prepared transactions.</p>`,
      sql: `SELECT pid, state, now() - xact_start AS open_for, backend_xid, backend_xmin, left(query, 40) AS last_query
FROM pg_stat_activity
WHERE backend_xid IS NOT NULL OR backend_xmin IS NOT NULL
ORDER BY greatest(age(backend_xid), age(backend_xmin)) DESC;`,
      insight: `Look at both columns: a session that has written and now sits idle has a backend_xid but no backend_xmin. Set idle_in_transaction_session_timeout (for example to 5 minutes) so a forgotten open transaction is ended for you.` },
    check([
      { q: 'An UPDATE changes one column of a 200-byte row. How much new tuple data is written?', o: ['Just the column', 'A whole new tuple of about 200 bytes', 'Nothing until COMMIT', 'Only WAL'], a: 1, why: 'MVCC never edits a tuple in place; the new version is a full copy.' },
      { q: 'VACUUM says "dead but not yet removable". The most likely cause?', o: ['The table is too big', 'An older snapshot is still open somewhere in the database', 'autovacuum is off', 'The disk is full'], a: 1, why: 'Dead tuples newer than the oldest running snapshot\'s horizon must be kept.' },
      { q: 'In READ COMMITTED, when is the snapshot taken?', o: ['At BEGIN', 'At the start of each statement', 'At COMMIT', 'Once per connection'], a: 1, why: 'Each statement sees data committed before it started. REPEATABLE READ takes one snapshot at the first statement.' },
    ]),
    teach('Explain to a new engineer why "readers never block writers" in Postgres, what xmin and xmax are, and why leaving a transaction open for an hour makes the whole database slower.'),
  ]
},
{
  id: 'm14', n: '14', phase: 3, title: 'HOT updates and fillfactor', mins: 30,
  sub: 'When an update can skip every index, and how to leave room so it can.',
  learn: ['Heap-Only Tuple updates', 'HOT chains', 'Normal vs HOT updates', 'Index write amplification', 'Same-page requirement', 'Indexed column restriction', 'INCLUDE columns and HOT', 'Expression indexes and HOT', 'Heap page pruning', 'Fillfactor tuning', 'Monitoring HOT ratios', 'Storage density vs update speed'],
  setup: `CREATE TABLE p100 (id int PRIMARY KEY, status text, email text, note text) WITH (fillfactor = 100, autovacuum_enabled = off);
CREATE TABLE p70  (id int PRIMARY KEY, status text, email text, note text) WITH (fillfactor = 70, autovacuum_enabled = off);
INSERT INTO p100 SELECT g, 'new', 'u' || g || '@x.org', repeat('n', 40) FROM generate_series(1, 5000) g;
INSERT INTO p70 SELECT * FROM p100;
CREATE INDEX p100_email ON p100 (lower(email));
CREATE INDEX p70_email ON p70 (lower(email));
VACUUM ANALYZE;`,
  steps: [
    topics([
      ['Heap-Only Tuple (HOT) update', 'An update that writes the new version on the same page and changes no indexed column. No index gets a new entry: indexes keep pointing at the old tuple, which redirects to the new one.'],
      ['HOT chain', 'old tuple → new tuple → newer tuple, linked by t_ctid on one page. An index lookup lands on the chain\'s first line pointer and follows it to the visible version.'],
      ['Normal vs HOT', 'A normal update inserts a new entry into every index on the table, even indexes on columns that didn\'t change.'],
      ['Index write amplification', 'A table with 8 indexes turns one non-HOT update into 1 heap write plus 8 index inserts, and later 8 index cleanups for VACUUM.'],
      ['Same-page requirement', 'HOT needs free space on the old tuple\'s page. If the page is full, the new version goes to another page and every index is updated.'],
      ['Indexed columns', 'If any column used by any index changes, the update can\'t be HOT. (Since PG 16, columns used only by BRIN indexes don\'t count.)'],
      ['INCLUDE columns', 'Columns in an index\'s INCLUDE list are stored in the index, so changing them blocks HOT just like key columns.'],
      ['Expression indexes', 'An index on lower(email) depends on email. Changing email blocks HOT even if lower(email) stays the same.'],
      ['Heap page pruning', 'When a page gets full, any query that reads it may prune it: dead HOT chain members are removed and their space reused, without waiting for VACUUM.'],
      ['Fillfactor', 'fillfactor = 70 tells inserts to fill pages only to 70 %, leaving 30 % free for future HOT updates. Indexes have a fillfactor too (default 90).'],
      ['Monitoring HOT', 'pg_stat_user_tables.n_tup_hot_upd / n_tup_upd. Hot tables with a low ratio are candidates for a lower fillfactor or fewer indexes.'],
      ['Density vs speed', 'Lower fillfactor makes the table bigger (more pages to scan and cache) in exchange for cheaper updates. Use it on update-heavy tables, not append-only ones.'],
    ], data(`SELECT relname, reloptions, pg_relation_size(oid) / 8192 AS pages FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('p100', 'p70') ORDER BY 1`, 'Same 5,000 rows, two fillfactors')),
    { kind: 'try', title: 'HOT or not: which column you change', short: 'HOT or not',
      scene: data(`SELECT relname, n_tup_upd, n_tup_hot_upd, round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 1) AS hot_pct FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname IN ('p100', 'p70') ORDER BY 1`, 'Update counters'),
      text: `<p>Update a column no index uses (status) on 250 rows of the table with room (p70), about 3 rows per page. Then update email on the same rows: the lower(email) index depends on it. Compare the HOT counts.</p>`,
      sql: `UPDATE p70 SET status = 'screened' WHERE id % 20 = 0;
SELECT pg_stat_force_next_flush();
SELECT n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'p70';
UPDATE p70 SET email = upper(email) WHERE id % 20 = 0;
SELECT pg_stat_force_next_flush();
SELECT n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname = 'p70';`,
      insight: `upper(email) leaves lower(email) unchanged, yet none of those 250 updates was HOT. Postgres checks whether an indexed column changed, not whether the index value did.` },
    { kind: 'try', title: 'Fillfactor makes room for HOT', short: 'Fillfactor',
      scene: data(`SELECT relname, n_tup_upd, n_tup_hot_upd, round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 1) AS hot_pct, pg_relation_size(relid) / 8192 AS pages FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname IN ('p100', 'p70') ORDER BY 1`, 'Update counters and size'),
      text: `<p>The same status update on the packed table (fillfactor 100). Its pages are full, so the new versions must go to other pages and can't be HOT. The 70 % table had room on every page.</p>
<p>Room is finite, though. One UPDATE of every row on a page can't be fully HOT even at 70 %: the old versions aren't dead until the statement commits, so they can't make way for the new ones yet.</p>`,
      sql: `UPDATE p100 SET status = 'screened' WHERE id % 20 = 0;
SELECT pg_stat_force_next_flush();
SELECT relname, n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname IN ('p100', 'p70') ORDER BY 1;`,
      insight: `On a real packed table the first updates after a page fills are non-HOT, but pruning and VACUUM free space, and HOT improves later. Lower fillfactor helps most where the same rows are updated again and again, like status or "last seen" columns.` },
    { kind: 'try', title: 'Watch a HOT chain on the page', short: 'HOT chain',
      scene: { type: 'mvcc', rel: 'chain' },
      text: `<p>Update the same row three times on a page with room. Each version points at the next through t_ctid, and the index still has a single entry for the first line pointer.</p>`,
      sql: `CREATE TABLE chain (id int PRIMARY KEY, v int) WITH (autovacuum_enabled = off);
INSERT INTO chain VALUES (1, 0), (2, 0);
UPDATE chain SET v = 1 WHERE id = 1;
UPDATE chain SET v = 2 WHERE id = 1;
UPDATE chain SET v = 3 WHERE id = 1;
SELECT lp, t_ctid, t_xmax <> 0 AS replaced, (t_infomask2 & 16384) > 0 AS hot_updated, (t_infomask2 & 32768) > 0 AS heap_only FROM heap_page_items(get_raw_page('chain', 0));
SELECT itemoffset, ctid FROM bt_page_items('chain_pkey', 1);`,
      insight: `Deep dive 13a shows the same chain byte by byte, including how VACUUM turns line pointer 1 into a redirect.` },
    check([
      { q: 'A table has an index on (patient_id) INCLUDE (status). Can an update of status be HOT?', o: ['Yes, INCLUDE columns don\'t count', 'No, INCLUDE columns are stored in the index', 'Only with fillfactor 50', 'Only for NULLs'], a: 1, why: 'Any column stored in an index (key or INCLUDE) blocks HOT when it changes.' },
      { q: 'Your status table has hot_pct = 5 %. Two changes most likely to raise it?', o: ['More indexes and fillfactor 100', 'Drop indexes that include the updated columns, and lower fillfactor', 'VACUUM FULL every hour', 'Use bigger types'], a: 1, why: 'HOT needs unchanged indexed columns and room on the page.' },
    ]),
    teach('Explain HOT to someone who maintains a patient-status table updated 1,000 times a second: what makes an update HOT, what fillfactor does, and which indexes would ruin it.'),
  ]
},
{
  id: 'm15', n: '15', phase: 3, title: 'TOAST and large data storage', mins: 30,
  sub: 'How Postgres stores values bigger than a page, and what large JSONB costs on read and on update.',
  learn: ['The Oversized-Attribute Storage Technique', 'Inline vs out-of-line storage', 'TOAST tables', 'PGLZ and LZ4 compression', 'PLAIN, MAIN, EXTENDED, EXTERNAL', 'TOAST access overhead', 'JSONB storage internals', 'JSONB update amplification', 'Large column projection cost', 'Vertical decomposition'],
  setup: `CREATE TABLE prof (id int PRIMARY KEY, status text, profile jsonb) WITH (autovacuum_enabled = off);
INSERT INTO prof SELECT g, 'new', jsonb_build_object('lang', 'en', 'history',
  (SELECT jsonb_agg(jsonb_build_object('visit', v, 'note', md5((g * 1000 + v)::text) || md5(v::text || g))) FROM generate_series(1, 120) v))
FROM generate_series(1, 300) g;
VACUUM ANALYZE prof;`,
  steps: [
    topics([
      ['TOAST', 'The Oversized-Attribute Storage Technique. When a row would be bigger than about 2 KB, Postgres compresses its large values and, if still too big, moves them out of the row into a side table.'],
      ['Inline vs out-of-line', 'Inline: the value is inside the tuple (maybe compressed). Out of line: the tuple holds an 18-byte pointer and the value lives in the TOAST table in chunks.'],
      ['TOAST tables', 'Each table with a variable-length column gets pg_toast.pg_toast_<oid>, holding (chunk_id, chunk_seq, chunk_data) rows of up to about 2 KB, with its own index.'],
      ['PGLZ and LZ4', 'Two compression methods. lz4 (PG 14+) is much faster to compress and decompress; pglz compresses a little smaller. Set with default_toast_compression or per column.'],
      ['Storage strategies', 'EXTENDED (default for text and jsonb): compress, then move out. EXTERNAL: move out without compressing (fast substring reads). MAIN: compress, move out only as a last resort. PLAIN: never (fixed-size types).'],
      ['TOAST access overhead', 'Reading a TOASTed value means extra index lookups and page reads in the TOAST table, plus decompression. You pay it only for the columns you actually read.'],
      ['JSONB internals', 'jsonb is a binary tree of keys and values with offsets, stored as one varlena value. Reading one key still needs the whole value fetched and, if compressed, decompressed.'],
      ['JSONB update amplification', 'Changing one key rewrites the whole jsonb value: a new compressed copy, new TOAST chunks, new WAL, and later dead chunks for VACUUM.'],
      ['Projection cost', 'SELECT * or SELECT profile on many rows detoasts every profile. Leaving the column out of the list skips the TOAST table entirely.'],
      ['Vertical decomposition', 'Moving large, rarely read or often rewritten columns into a 1:1 side table, so the main table stays small and its updates stay cheap.'],
    ], data(`SELECT pg_size_pretty(pg_relation_size('prof')) AS main_table, pg_size_pretty(pg_total_relation_size(reltoastrelid)) AS toast_table, pg_column_compression(profile) AS method, round(avg(pg_column_size(profile))) AS stored_bytes, round(avg(octet_length(profile::text))) AS text_bytes FROM prof, pg_class WHERE pg_class.oid = 'prof'::regclass GROUP BY 1, 2, 3`, 'Where 300 large profiles live')),
    { kind: 'try', title: 'Change one key, rewrite the whole value', short: 'Update amplification',
      scene: data(`SELECT pg_size_pretty(pg_total_relation_size(reltoastrelid)) AS toast_size, (SELECT count(*) FROM toast_chunks('prof')) AS chunks_now FROM pg_class WHERE oid = 'prof'::regclass`, 'TOAST table now'),
      text: `<p>Each profile is about 10 KB of JSON, stored as a few kilobytes of compressed TOAST chunks. Mark the WAL position, set "lang" to "hi" on every row, and measure the TOAST growth and the WAL written. The change itself is 2 bytes per row.</p>`,
      sql: `SELECT mark_wal();
SELECT pg_total_relation_size(reltoastrelid) AS toast_bytes_before FROM pg_class WHERE oid = 'prof'::regclass;
UPDATE prof SET profile = jsonb_set(profile, '{lang}', '"hi"');
SELECT pg_total_relation_size(reltoastrelid) AS toast_bytes_after FROM pg_class WHERE oid = 'prof'::regclass;
SELECT pg_size_pretty(sum(record_length)) AS wal_written, count(*) AS wal_records FROM wal_since_mark();`,
      insight: `A status column next to the profile is cheap to update: changing status alone copies the 18-byte TOAST pointer, not the profile. That is the case for keeping hot, small fields out of big JSONB documents.` },
    { kind: 'try', title: 'Projection: don\'t read what you don\'t need', short: 'Projection',
      scene: { type: 'plan', caption: 'Selecting the profile: compare Buffers with the id-only query in the first statement.' },
      text: `<p>Both queries scan the same 300 rows. The first only reads the main table. The second also reads every profile's TOAST chunks and decompresses them.</p>`,
      sql: `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT id, status FROM prof;
SELECT id, profile ->> 'lang' FROM prof;`,
      insight: `Buffers counts pages touched. The TOAST reads show up only in the second plan, and they grow with every large column you select.` },
    { kind: 'try', title: 'Split hot columns from big ones', short: 'Decomposition',
      scene: data(`SELECT relname, pg_size_pretty(pg_relation_size(oid)) AS main, pg_size_pretty(pg_total_relation_size(oid)) AS with_toast_and_indexes FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('prof', 'prof_core', 'prof_doc') ORDER BY 1`, 'Before and after the split'),
      text: `<p>Move the big document to a 1:1 side table. Searches and status updates touch only the small core table; the document is read when someone asks for it.</p>`,
      sql: `CREATE TABLE prof_core AS SELECT id, status FROM prof;
CREATE TABLE prof_doc AS SELECT id, profile FROM prof;
ALTER TABLE prof_core ADD PRIMARY KEY (id);
ALTER TABLE prof_doc ADD PRIMARY KEY (id), ADD FOREIGN KEY (id) REFERENCES prof_core;
SELECT c.id, c.status, d.profile -> 'lang' AS lang FROM prof_core c JOIN prof_doc d USING (id) WHERE c.id = 7;`,
      insight: `The split costs a join when you need both. It pays off when the big column is read or rewritten much less often than the small ones, which is common for profiles.` },
    check([
      { q: 'You update profile->\'lang\' with jsonb_set on a row whose profile is 50 KB, compressed and stored in TOAST. Roughly how much is written?', o: ['A few bytes', 'A whole new compressed copy of the profile, plus WAL for it', 'Only the WAL record of the key', 'Nothing, jsonb is updated in place'], a: 1, why: 'jsonb values are replaced whole; TOAST chunks are rewritten.' },
      { q: 'Which storage strategy makes substring() on a large text fast?', o: ['MAIN', 'EXTERNAL: out of line and uncompressed, so only the needed chunks are read', 'PLAIN', 'EXTENDED'], a: 1, why: 'Compressed values must be decompressed from the start; uncompressed external values can be sliced.' },
      { q: 'A list endpoint returns id and name but its query is SELECT *. The table has a 30 KB JSONB column, compressed and stored in TOAST. What does that cost?', o: ['Nothing', 'Every row\'s JSONB is fetched from TOAST and decompressed, then thrown away', 'Only network time', 'An index rebuild'], a: 1, why: 'Name the columns; unselected TOASTed columns are never read.' },
    ]),
    teach('Explain to your team why updating one key in a large patient profile JSONB is expensive, and propose a schema change that makes status updates cheap again.'),
  ]
},
{
  id: 'm16', n: '16', phase: 3, title: 'Visibility Map and Free Space Map', mins: 25,
  sub: 'The two side files that let VACUUM skip pages, index-only scans skip the heap and inserts find room.',
  learn: ['Visibility Map (VM)', 'All-visible pages', 'All-frozen pages', 'Free Space Map (FSM)', 'Heap page reuse', 'Index-only scan visibility checks', 'Heap fetches', 'How VACUUM updates visibility information', 'pageinspect', 'pg_visibility'],
  setup: `CREATE TABLE vt (id int PRIMARY KEY, v int, pad text) WITH (autovacuum_enabled = off);
INSERT INTO vt SELECT g, g % 100, repeat('p', 60) FROM generate_series(1, 4000) g;
ANALYZE vt;`,
  steps: [
    topics([
      ['Visibility Map', 'The _vm fork: 2 bits per heap page. Tiny: one 8 KB VM page covers about 32,000 heap pages (256 MB).'],
      ['All-visible', 'Bit 1: every tuple on the page is visible to every transaction. VACUUM can skip the page, and index-only scans can trust the index without checking the heap.'],
      ['All-frozen', 'Bit 2: every tuple is also frozen, so even an anti-wraparound VACUUM can skip the page.'],
      ['Free Space Map', 'The _fsm fork: one byte per heap page saying roughly how much room it has, kept in a small tree so an insert can find a page with enough space quickly.'],
      ['Heap page reuse', 'After VACUUM frees dead tuples, it records the space in the FSM, and later inserts and non-HOT updates fill those holes instead of growing the file.'],
      ['Index-only scan checks', 'An index has no visibility information. For each entry it finds, an index-only scan checks the VM bit of the heap page; only if the page is not all-visible does it visit the heap.'],
      ['Heap fetches', 'The count of those heap visits in EXPLAIN ANALYZE. High numbers mean the VM is stale and the "index-only" scan isn\'t.'],
      ['How VACUUM sets the bits', 'VACUUM sets all-visible on pages it finds clean. Any INSERT, UPDATE or DELETE on the page clears the bit again.'],
      ['pageinspect', 'An extension to read raw pages: page_header, heap_page_items, bt_page_items. The deep dives use it everywhere.'],
      ['pg_visibility', 'An extension to read the VM: pg_visibility_map(rel) lists each page\'s two bits.'],
    ], data(`SELECT pg_relation_size('vt', 'main') / 8192 AS heap_pages, pg_relation_size('vt', 'vm') AS vm_bytes, pg_relation_size('vt', 'fsm') AS fsm_bytes`, 'vt and its forks')),
    { kind: 'try', title: 'Index-only scans need a fresh VM', short: 'Heap fetches',
      scene: { type: 'plan', caption: 'Heap Fetches: how often the "index-only" scan still had to visit the table.' },
      text: `<p>Right after loading, VACUUM has never run, so no page is all-visible and every index entry would need a heap visit. The planner knows (it reads relallvisible) and picks a Seq Scan instead. After VACUUM the same query becomes an Index Only Scan with Heap Fetches: 0.</p>`,
      sql: `SELECT count(*) FILTER (WHERE all_visible) AS all_visible_pages, count(*) AS pages FROM pg_visibility_map('vt');
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT id FROM vt WHERE id BETWEEN 100 AND 3000;
VACUUM vt;
SELECT count(*) FILTER (WHERE all_visible) AS all_visible_pages, count(*) AS pages FROM pg_visibility_map('vt');
SELECT id FROM vt WHERE id BETWEEN 100 AND 3000;`,
      insight: `On an insert-heavy table, index-only scans degrade until autovacuum runs. PG 13+ triggers autovacuum on inserts too (autovacuum_vacuum_insert_threshold) partly for this reason.` },
    { kind: 'try', title: 'Writes clear the bit, FREEZE sets the second one', short: 'VM bits',
      scene: data(`SELECT blkno, all_visible, all_frozen FROM pg_visibility_map('vt') ORDER BY blkno LIMIT 12`, 'First 12 pages of the visibility map'),
      text: `<p>Update one row on page 0. Its page loses all-visible; the others keep it. Then VACUUM (FREEZE) sets both bits everywhere.</p>`,
      sql: `UPDATE vt SET v = -1 WHERE id = 1;
SELECT blkno, all_visible, all_frozen FROM pg_visibility_map('vt') WHERE blkno < 3 ORDER BY 1;
VACUUM (FREEZE) vt;
SELECT count(*) FILTER (WHERE all_frozen) AS frozen_pages, count(*) AS pages FROM pg_visibility_map('vt');` },
    { kind: 'try', title: 'The FSM sends new rows into old holes', short: 'Page reuse',
      scene: { type: 'files', rel: 'vt' },
      text: `<p>Delete every row on pages 2 to 5, vacuum, and insert 300 new rows. Watch the ctids: the new rows land in the freed pages instead of the end of the file, and the file doesn't grow.</p>`,
      sql: `SELECT pg_relation_size('vt') / 8192 AS pages_before;
DELETE FROM vt WHERE (ctid::text::point)[0] BETWEEN 2 AND 5;
VACUUM vt;
INSERT INTO vt SELECT g, 0, repeat('q', 60) FROM generate_series(10001, 10300) g;
SELECT (ctid::text::point)[0]::int AS page, count(*) AS new_rows FROM vt WHERE id > 10000 GROUP BY 1 ORDER BY 1;
SELECT pg_relation_size('vt') / 8192 AS pages_after;`,
      insight: `This is why a table under steady churn plateaus in size instead of growing forever, as long as VACUUM keeps up. When it can't, the FSM has nothing to offer and the file grows: bloat (Module 36).` },
    check([
      { q: 'EXPLAIN shows Index Only Scan with Heap Fetches: 48,000 out of 50,000 rows. What helps most?', o: ['A bigger index', 'VACUUM the table so its pages are marked all-visible', 'REINDEX', 'More work_mem'], a: 1, why: 'Heap fetches happen for pages not marked all-visible in the VM.' },
      { q: 'What does the FSM store?', o: ['Free rows', 'Roughly how much free space each heap page has', 'Dead tuples', 'Which pages are cached'], a: 1, why: 'One byte per page, used to place new tuples.' },
    ]),
    teach('Explain how an index-only scan decides whether it may skip the table, what Heap Fetches means in a plan, and what you\'d do about a high number.'),
  ]
},
];
