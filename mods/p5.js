import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const BIG = trial({ patients: 20000, appts: 60000 }) + `
CREATE INDEX appts_patient ON appointments (patient_id);
CREATE INDEX patients_site ON patients (site_id);
VACUUM ANALYZE;`;

export const P5 = [
{
  id: 'm22', n: '22', phase: 5, title: 'EXPLAIN and execution plans', mins: 35,
  sub: 'Reading a plan: estimates against reality, where time and pages go, and when memory runs out.',
  learn: ['EXPLAIN', 'EXPLAIN ANALYZE', 'EXPLAIN (ANALYZE, BUFFERS)', 'WAL statistics', 'SETTINGS and VERBOSE', 'Estimated vs actual rows', 'Startup vs total cost', 'Actual execution time', 'Loops', 'Rows removed by filter', 'Index Cond vs Filter', 'Heap fetches', 'Planning vs execution time', 'Shared buffer hits and reads', 'Temporary disk I/O'],
  setup: BIG,
  steps: [
    topics([
      ['EXPLAIN', 'Shows the plan the planner chose, with its cost estimates, without running the query.'],
      ['EXPLAIN ANALYZE', 'Runs the query and adds what really happened: rows, time and loops per node. It really executes, so wrap writes in BEGIN ... ROLLBACK.'],
      ['BUFFERS', 'Pages touched per node: shared hit (found in shared buffers), read (fetched from the OS or disk), dirtied, written, and temp pages for spills. On by default with ANALYZE from PG 18.'],
      ['WAL', 'EXPLAIN (ANALYZE, WAL) adds the WAL records, full-page images and bytes each node generated: a direct measure of write cost.'],
      ['SETTINGS and VERBOSE', 'SETTINGS lists planner settings that differ from the defaults. VERBOSE shows output columns, schema-qualified names and more detail per node.'],
      ['Estimated vs actual rows', '"rows=" in the cost part is the planner\'s guess; "actual rows=" is reality. A 10× or worse gap points at statistics problems and often explains a bad plan.'],
      ['Startup vs total cost', 'cost=12.5..840.0: the cost before the first row can come out, and to produce all rows. In arbitrary units, based on seq_page_cost = 1.'],
      ['Actual time', 'actual time=0.02..4.10 in milliseconds, per loop: time to the first row and to the last.'],
      ['Loops', 'How many times the node ran. Rows and time are per loop, so multiply by loops for the total. Inner sides of nested loops often have loops in the thousands.'],
      ['Rows Removed by Filter', 'Rows a node read and threw away. Big numbers mean work spent on rows you didn\'t want: often a missing or mismatched index.'],
      ['Index Cond vs Filter', 'Index Cond is used to navigate the index (cheap). A Filter on an index scan is checked after fetching each row (costly). Same query, very different work.'],
      ['Heap Fetches', 'On an index-only scan, the rows that still needed a heap visit because their page wasn\'t all-visible.'],
      ['Planning vs execution time', 'Planning time is spent before running. For tiny OLTP queries it can be larger than execution, which is what prepared statements save.'],
      ['Shared hits and reads', 'A hit costs a memory lookup; a read costs a system call and maybe a disk read. Warm-cache benchmarks show mostly hits.'],
      ['Temporary disk I/O', 'temp read/written means a sort, hash or materialize didn\'t fit in work_mem and spilled to temporary files.'],
    ], html(stack([['Aggregate  (cost=1210..1210 rows=1) (actual time=6.1..6.1 rows=1 loops=1)', 'the root: one row out'], ['→ Hash Join  (rows=1500) (actual rows=1500 loops=1)', 'Hash Cond: (ap.patient_id = p.id)'], ['→ Seq Scan on appointments ap  (rows=60000)', 'Buffers: shared hit=383'], ['→ Hash → Index Scan on patients p  (rows=500) (actual rows=500)', 'Index Cond: (site_id = 3)']]))),
    { kind: 'try', title: 'Read a plan, estimate against reality', short: 'Read a plan',
      scene: { type: 'plan', caption: 'Each box is a node. Compare est. and actual rows; red means off by 10× or more.' },
      text: `<p>Appointments for patients at site 3, counted by kind. Read the plan from the bottom: which table is scanned how, how the join is done, where the time goes.</p>`,
      sql: `SELECT ap.kind, count(*)
FROM patients p JOIN appointments ap ON ap.patient_id = p.id
WHERE p.site_id = 3
GROUP BY ap.kind;` },
    { kind: 'try', title: 'Index Cond vs Filter, and rows removed', short: 'Cond vs Filter',
      scene: { type: 'plan', caption: 'The index navigates on site_id; last_name is a Filter checked on every fetched row.' },
      text: `<p>The index is on site_id only, so last_name can't help navigate it. The scan fetches all 500 rows of site 3 and filters away all but the Reddys. The first statement shows the same query with a composite index, as text, for comparison.</p>`,
      sql: `CREATE INDEX IF NOT EXISTS patients_site_last ON patients (site_id, last_name);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF) SELECT id FROM patients WHERE site_id = 3 AND last_name = 'Reddy';
DROP INDEX patients_site_last;
SELECT id FROM patients WHERE site_id = 3 AND last_name = 'Reddy';` },
    { kind: 'try', title: 'Loops, and per-loop numbers', short: 'Loops',
      scene: { type: 'plan', caption: 'The inner index scan ran once per outer row: look at its loops.' },
      text: `<p>A nested loop runs its inner side once for each outer row. The inner node's rows and time are averages per loop. Multiply by loops to get its real total.</p>`,
      sql: `SET enable_hashjoin = off; SET enable_mergejoin = off;
SELECT p.id, ap.at FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.id BETWEEN 100 AND 400;` },
    { kind: 'try', title: 'Buffers, WAL and settings', short: 'BUFFERS and WAL',
      scene: data(`SELECT 'run the step' AS hint`, 'The plans are in the results panel'),
      text: `<p>EXPLAIN (ANALYZE, WAL) on an UPDATE shows how much WAL it writes. It really runs, so it sits inside BEGIN and ROLLBACK. SETTINGS lists what you changed from the defaults.</p>`,
      sql: `BEGIN;
EXPLAIN (ANALYZE, BUFFERS, WAL, COSTS OFF, TIMING OFF) UPDATE patients SET status = 'screening' WHERE site_id = 3;
ROLLBACK;
SET random_page_cost = 1.1;
EXPLAIN (SETTINGS, VERBOSE, COSTS OFF) SELECT id, last_name FROM patients WHERE site_id = 3;
RESET random_page_cost;`,
      insight: `"WAL: records=… fpi=… bytes=…": fpi counts full-page images, which are the expensive part right after a checkpoint (deep dive 43a).` },
    { kind: 'try', title: 'When memory runs out: temp I/O', short: 'Temp I/O',
      scene: { type: 'plan', caption: 'Sort Method: external merge, and temp buffers: the sort spilled to disk.' },
      text: `<p>Sorting 60,000 appointments by time needs a few megabytes. With work_mem at 64 kB it spills to temporary files. Run it, then change work_mem to '8MB' and run again: the sort becomes an in-memory quicksort.</p>`,
      sql: `SET work_mem = '64kB';
SELECT * FROM appointments ORDER BY at, id;`,
      insight: `work_mem is per sort or hash node, per query, per connection. 100 connections each running a query with 3 sorts can use 300 × work_mem. Raise it per session or per query for reports, not globally.` },
    check([
      { q: 'A node shows rows=10 (estimated) and actual rows=48000 loops=1. What does it suggest?', o: ['The query is fast', 'A bad estimate, probably from stale or missing statistics, which may have led to a poor plan', 'Parallel query', 'Nothing'], a: 1, why: 'Plans are chosen on estimates; a 4,800× miss can make the planner pick, say, a nested loop that should have been a hash join.' },
      { q: 'An index scan node shows Filter: (status = \'x\') and Rows Removed by Filter: 90000. What is the fix to consider?', o: ['More work_mem', 'An index whose key includes status, so it becomes an Index Cond', 'VACUUM FULL', 'Drop the index'], a: 1, why: 'Conditions that navigate the index avoid fetching rows you throw away.' },
      { q: 'actual time=0.010..0.020 rows=1 loops=50000 on an inner index scan. Total time in that node?', o: ['0.02 ms', 'About 1,000 ms (0.02 × 50,000)', '50 ms', 'Unknown'], a: 1, why: 'Times are per loop.' },
    ]),
    teach('Teach someone to read EXPLAIN (ANALYZE, BUFFERS) output: the five numbers you look at first on each node, and what each one tells you.'),
  ]
},
{
  id: 'm23', n: '23', phase: 5, title: 'Scan algorithms', mins: 30,
  sub: 'Every way Postgres reads a table, and when each one wins.',
  learn: ['Sequential scans', 'Index scans', 'Index-only scans', 'Bitmap index scans', 'Bitmap heap scans', 'Lossy bitmaps', 'Parallel scans', 'TID scans', 'Foreign scans'],
  setup: BIG + `
CREATE TABLE big (id int, grp int, pad text);
INSERT INTO big SELECT g, (g * 7) % 1000, repeat('x', 150) FROM generate_series(1, 100000) g;
CREATE INDEX ON big (grp);
VACUUM ANALYZE big;`,
  steps: [
    topics([
      ['Sequential scan', 'Reads every page of the table in order and filters rows. Cheapest per page, and the best plan when a large share of rows match.'],
      ['Index scan', 'Walks the index to each matching entry and fetches its heap row right away, so rows come out in index order. Each fetch can be a random page read.'],
      ['Index-only scan', 'Like an index scan, but takes the columns from the index and checks the visibility map instead of the heap. Skips heap pages that are all-visible.'],
      ['Bitmap index scan', 'Collects all matching TIDs from the index into an in-memory bitmap first, without touching the heap. Several of these can be ANDed or ORed.'],
      ['Bitmap heap scan', 'Reads the heap pages in the bitmap in physical order, each once, then rechecks the condition on their rows. Good for "medium" selectivity.'],
      ['Lossy bitmap', 'When the bitmap doesn\'t fit in work_mem, it remembers whole pages instead of exact rows. Every row on those pages must then be rechecked: "Lossy Heap Blocks" in the plan.'],
      ['Parallel scans', 'Parallel Seq Scan, Parallel Index Scan and Parallel Bitmap Heap Scan split the work across worker processes under a Gather node. The Postgres in this page can\'t start workers, so you won\'t see them here.'],
      ['TID scan', 'Reads rows by ctid directly, as in WHERE ctid = \'(0,1)\'. A TID Range Scan (PG 14+) reads a range of pages, handy for batch jobs over a table in physical chunks.'],
      ['Foreign scan', 'Reading from another server through a foreign data wrapper such as postgres_fdw. Conditions may be pushed to the remote server.'],
    ], html(table(['Scan', 'Reads index?', 'Reads heap?', 'Order of output', 'Best when'], [['Seq Scan', 'No', 'Every page', 'Physical', 'Many rows match'], ['Index Scan', 'Yes', 'Each match, randomly', 'Index order', 'Few rows, or ORDER BY ... LIMIT'], ['Index Only Scan', 'Yes', 'Only pages not all-visible', 'Index order', 'All needed columns in the index'], ['Bitmap Index + Heap', 'Yes, first', 'Each matching page once, in order', 'Physical', 'Medium selectivity, or combining indexes'], ['TID Scan', 'No', 'Exact pages', 'As given', 'You know the ctid']]))),
    { kind: 'try', title: 'Seq scan, index scan, bitmap scan', short: 'Three scans',
      scene: { type: 'plan', caption: 'The bitmap version. The first two statements show the others in the results panel.' },
      text: `<p>The same table, three selectivities. One row: index scan. A few thousand rows: bitmap scan. Most rows: sequential scan.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT * FROM appointments WHERE patient_id = 42;
EXPLAIN (COSTS OFF) SELECT * FROM appointments WHERE patient_id > 100;
SELECT * FROM appointments WHERE patient_id BETWEEN 1000 AND 1800;` },
    { kind: 'try', title: 'Lossy bitmaps', short: 'Lossy',
      scene: { type: 'plan', caption: 'Lossy Heap Blocks: pages that had to be rechecked row by row.' },
      text: `<p>A wider table, big, has 100,000 rows over about 2,300 pages. With very little work_mem, the bitmap can't remember each matching row on every page, so for some pages it keeps only "something on this page matches", and the heap scan rechecks every row on them.</p>
<p>The step turns sequential scans off, because at 20 % of the rows the planner would rather read the whole table.</p>`,
      sql: `SET work_mem = '64kB';
SET enable_seqscan = off;
SELECT count(pad) FROM big WHERE grp < 200;`,
      insight: `Rows Removed by Index Recheck counts the rows thrown away by that recheck. In production, a lossy bitmap on a hot query is a sign work_mem is too small for it.` },
    { kind: 'try', title: 'Index-only scans', short: 'Index-only',
      scene: { type: 'plan', caption: 'Index Only Scan with Heap Fetches: 0, because VACUUM ran in setup.' },
      text: `<p>Only patient_id is needed, and it is in the index. The scan never touches appointments' heap pages.</p>`,
      sql: `SELECT patient_id, count(*) FROM appointments WHERE patient_id BETWEEN 1000 AND 1100 GROUP BY patient_id;` },
    { kind: 'try', title: 'TID scans and parallel plans', short: 'TID and parallel',
      scene: { type: 'plan', caption: 'A TID Range Scan: reading pages 10 to 19 of the table directly.' },
      text: `<p>A TID range scan reads a slice of the table by physical address. Batch jobs use it to walk a huge table in chunks without an index. Parallel query is off in this page (no worker processes), so the setting is 0 here.</p>`,
      sql: `SELECT ctid, * FROM appointments WHERE ctid = '(0,1)';
SHOW max_parallel_workers_per_gather;
SELECT count(*) FROM appointments WHERE ctid >= '(10,0)' AND ctid < '(20,0)';`,
      insight: `On a real server, a large Seq Scan with max_parallel_workers_per_gather = 2 shows Gather → Parallel Seq Scan, with Workers Launched: 2.` },
    check([
      { q: 'Which scan reads each heap page at most once, in physical order?', o: ['Index Scan', 'Bitmap Heap Scan', 'TID Scan', 'Index Only Scan'], a: 1, why: 'The bitmap sorts matches by page before reading the heap.' },
      { q: 'Lossy Heap Blocks appear. What happened?', o: ['Data loss', 'The bitmap ran out of work_mem and kept whole pages, so rows needed a recheck', 'Corruption', 'A parallel worker failed'], a: 1, why: 'Lossy means page-level, not row-level, matches.' },
      { q: 'ORDER BY created_at LIMIT 10 on 10 million rows with an index on created_at. Likely scan?', o: ['Seq Scan and Sort', 'Index Scan, stopping after 10 rows', 'Bitmap Heap Scan', 'TID Scan'], a: 1, why: 'An index scan returns rows in order, so the limit stops it early.' },
    ]),
    teach('Explain the difference between an index scan and a bitmap heap scan to a colleague, including why Postgres switches between them as a condition matches more rows.'),
  ]
},
{
  id: 'm24', n: '24', phase: 5, title: 'Join and execution algorithms', mins: 40,
  sub: 'Nested loop, hash and merge joins, and the sort, aggregate and append nodes around them.',
  learn: ['Nested Loop Join', 'Hash Join', 'Merge Join', 'Join algorithm selection', 'Parameterized nested loops', 'Memoize', 'Materialize', 'Sort', 'Incremental Sort', 'Top-N heapsort', 'External merge sort', 'HashAggregate', 'GroupAggregate', 'Append and Merge Append', 'Gather and Gather Merge', 'Parallel execution', 'Parallel hash joins'],
  setup: BIG + `
CREATE INDEX appts_patient_at ON appointments (patient_id, at);`,
  steps: [
    topics([
      ['Nested Loop', 'For each outer row, scan the inner side. Great when the outer side is small and the inner side has an index: cost grows with outer rows × one index lookup.'],
      ['Hash Join', 'Build a hash table of the smaller input in memory, then stream the larger input through it. Great for big unsorted inputs joined on equality; needs work_mem for the hash table or it splits into batches.'],
      ['Merge Join', 'Walk two inputs sorted on the join key side by side, like a zipper. Great when both are already sorted (by indexes) or must be sorted anyway.'],
      ['Choosing a join', 'The planner prices all three using estimated row counts. That is why bad estimates lead straight to bad join choices.'],
      ['Parameterized nested loop', 'A nested loop whose inner side is an index scan using the outer row\'s value as its key ($1 = outer.id).'],
      ['Memoize', 'Caches inner results by key for a parameterized nested loop, so repeated outer keys skip the inner scan (Module 10).'],
      ['Materialize', 'Stores the inner side\'s rows in memory the first time, so later loops re-read them instead of re-running the scan.'],
      ['Sort', 'Sorts rows by a key: quicksort in memory, or an external merge using temp files when work_mem is too small.'],
      ['Incremental Sort', 'When input is already sorted on a prefix of the keys (say patient_id), sort only within each group of equal prefix values. Uses less memory and can return rows early.'],
      ['Top-N heapsort', 'ORDER BY ... LIMIT N keeps only the best N rows in a small heap while reading, instead of sorting everything.'],
      ['External merge sort', 'Sort chunks that fit in memory, write them as sorted runs, then merge the runs. Shows as "external merge Disk: 2400kB".'],
      ['HashAggregate', 'GROUP BY with a hash table of groups. No sort needed; can spill to disk when there are too many groups (PG 13+).'],
      ['GroupAggregate', 'GROUP BY over input already sorted by the group key: each group is finished as soon as the key changes.'],
      ['Append and Merge Append', 'Append concatenates inputs (UNION ALL, partitions). Merge Append merges several sorted inputs into one sorted output.'],
      ['Gather and Gather Merge', 'Collect rows from parallel workers; Gather Merge keeps their sort order.'],
      ['Parallel execution', 'Workers each scan part of a table; the leader combines results. Limited by max_parallel_workers_per_gather and table size.'],
      ['Parallel hash join', 'Workers build one shared hash table together, then all probe it. Lets big joins use several CPUs.'],
    ], html(table(['Join', 'Needs', 'Cost grows with', 'Wins when'], [['Nested Loop', 'An index on the inner join key, ideally', 'outer rows × inner lookup', 'Few outer rows'], ['Hash Join', 'Equality condition, memory for the smaller side', 'size of both inputs', 'Large unsorted inputs'], ['Merge Join', 'Both inputs sorted on the key', 'size of both, plus any sorting', 'Inputs already sorted']]))),
    { kind: 'try', title: 'Three joins on the same query', short: 'Three joins',
      scene: { type: 'plan', caption: 'The planner\'s own choice. The results panel has the other two, forced with enable_* settings.' },
      text: `<p>Join site 7's patients to their appointments. Force each algorithm in turn with enable_hashjoin, enable_mergejoin and enable_nestloop, and compare the plans and times.</p>`,
      sql: `SET enable_hashjoin = off; SET enable_mergejoin = off;
EXPLAIN (ANALYZE, COSTS OFF, BUFFERS OFF) SELECT count(*) FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.site_id = 7;
SET enable_nestloop = off; SET enable_mergejoin = on;
EXPLAIN (ANALYZE, COSTS OFF, BUFFERS OFF) SELECT count(*) FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.site_id = 7;
RESET enable_hashjoin; RESET enable_mergejoin; RESET enable_nestloop;
SELECT count(*) FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.site_id = 7;`,
      insight: `enable_* settings don't forbid an algorithm. PostgreSQL 18 prefers the plan with the fewest switched-off steps; older versions added a huge cost instead. Use them to learn and to test, never as a production fix.` },
    { kind: 'try', title: 'Hash joins that spill', short: 'Hash batches',
      scene: { type: 'plan', caption: 'Hash Batches above 1: the hash table didn\'t fit in work_mem and was split.' },
      text: `<p>Joining all 60,000 appointments to all 20,000 patients needs a hash table of patients. With work_mem at 64 kB it is split into batches written to temp files.</p>`,
      sql: `SET work_mem = '64kB';
SELECT count(*), max(p.last_name) FROM appointments ap JOIN patients p ON p.id = ap.patient_id;` },
    { kind: 'try', title: 'Sorts: top-N, incremental and external', short: 'Sorts',
      scene: { type: 'plan', caption: 'Incremental Sort: the index gives rows ordered by patient_id; only kind within each patient is sorted.' },
      text: `<p>ORDER BY at LIMIT 10 keeps a 10-row heap: top-N heapsort. ORDER BY patient_id, kind can use the index on (patient_id, at) for the first key and sort the rest per patient: Incremental Sort.</p>`,
      sql: `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF) SELECT * FROM appointments ORDER BY kind, at LIMIT 10;
SELECT * FROM appointments ORDER BY patient_id, kind LIMIT 50;` },
    { kind: 'try', title: 'HashAggregate vs GroupAggregate', short: 'Aggregates',
      scene: { type: 'plan', caption: 'GroupAggregate over input already sorted by the index.' },
      text: `<p>Grouping by kind (3 groups) hashes. Grouping by patient_id, which the index already orders, can stream: each group ends when the key changes.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT kind, count(*) FROM appointments GROUP BY kind;
SELECT patient_id, count(*) FROM appointments WHERE patient_id < 2000 GROUP BY patient_id;` },
    { kind: 'try', title: 'Append and Merge Append', short: 'Append',
      scene: { type: 'plan', caption: 'Merge Append: two sorted inputs merged into one sorted stream, then cut by LIMIT.' },
      text: `<p>UNION ALL of two index-ordered queries with an ORDER BY on top can merge the two streams instead of sorting everything. Partitioned tables (Module 40) use the same node.</p>`,
      sql: `(SELECT at, patient_id FROM appointments WHERE patient_id = 5 ORDER BY at)
UNION ALL
(SELECT at, patient_id FROM appointments WHERE patient_id = 9 ORDER BY at)
ORDER BY at LIMIT 4;` },
    check([
      { q: 'Outer side: 3 rows. Inner side: 50 million rows with a unique index on the join key. Best join?', o: ['Hash Join', 'Nested Loop with a parameterized index scan', 'Merge Join', 'Cross join'], a: 1, why: 'Three index lookups beat hashing 50 million rows.' },
      { q: 'Hash Join shows Batches: 16. What does it mean?', o: ['16 parallel workers', 'The hash table didn\'t fit in work_mem and was split into 16 parts on disk', '16 loops', 'A bug'], a: 1, why: 'More work_mem, or a smaller inner side, brings it back to 1 batch.' },
      { q: 'Which node lets ORDER BY a, b use an index on (a)?', o: ['Top-N heapsort', 'Incremental Sort', 'HashAggregate', 'Materialize'], a: 1, why: 'Input sorted on a prefix only needs sorting within each prefix group.' },
    ]),
    teach('Explain when Postgres picks a nested loop, a hash join and a merge join, and how a wrong row estimate can make it pick the wrong one.'),
  ]
},
{
  id: 'm25', n: '25', phase: 5, title: 'Query planner statistics', mins: 40,
  sub: 'Where the planner\'s row estimates come from, and how to fix them when columns are related.',
  learn: ['Cost-based optimization', 'Cardinality estimation', 'Selectivity estimation', 'pg_stats', 'n_distinct', 'Most common values', 'Histograms', 'Column correlation', 'Statistics targets', 'Extended statistics', 'Multicolumn dependencies', 'Multicolumn MCV', 'Multicolumn distinct counts', 'ANALYZE', 'Generic vs custom prepared plans', 'GEQO', 'Planner cost parameters'],
  setup: trial({ patients: 20000 }) + `
ALTER TABLE patients ADD COLUMN region text, ADD COLUMN tz text;
UPDATE patients p SET region = s.region, tz = s.tz FROM sites s WHERE s.id = p.site_id;
CREATE INDEX patients_status ON patients (status);
VACUUM ANALYZE patients;`,
  steps: [
    topics([
      ['Cost-based optimization', 'The planner enumerates possible plans, estimates the cost of each from row counts and cost constants, and keeps the cheapest.'],
      ['Cardinality estimation', 'Guessing how many rows each step returns. Errors multiply up a join tree, so a small miss at the bottom can be a huge miss at the top.'],
      ['Selectivity estimation', 'For each condition, the fraction of rows it keeps, worked out from statistics. Conditions on different columns are assumed independent and multiplied.'],
      ['pg_stats', 'A readable view of what ANALYZE stored per column: null_frac, avg_width, n_distinct, most common values and frequencies, histogram bounds and correlation.'],
      ['n_distinct', 'Distinct values. Positive means a fixed count; negative means a fraction of rows (-1 = all distinct), so it scales as the table grows.'],
      ['Most common values', 'The most frequent values and their frequencies. status = \'completed\' is estimated straight from this list.'],
      ['Histograms', 'For values not in the MCV list: bucket boundaries with equal numbers of rows in each, used for ranges and rarer values.'],
      ['Correlation', 'How closely the column\'s order matches the physical row order, from -1 to 1. Near ±1 makes index range scans cheaper, because matching rows sit on few pages.'],
      ['Statistics target', 'How many MCVs and histogram buckets to keep (default_statistics_target = 100). Raise it per column for skewed data: ALTER TABLE ... ALTER COLUMN ... SET STATISTICS 1000.'],
      ['Extended statistics', 'CREATE STATISTICS on several columns of a table, so the planner knows they are related.'],
      ['Dependencies', 'Functional dependencies: knowing region tells you tz. Stops the planner multiplying their selectivities as if independent.'],
      ['Multicolumn MCV', 'The most common combinations of values and their frequencies, for conditions on several columns together.'],
      ['Multicolumn n_distinct', 'How many distinct combinations exist, for GROUP BY a, b estimates.'],
      ['ANALYZE', 'Samples 300 × statistics target rows and recomputes the stats. Autovacuum runs it as data changes; run it yourself after big loads.'],
      ['Generic vs custom plans', 'A prepared statement is planned with the actual parameter values (custom) for its first 5 runs, then Postgres may switch to one generic plan for any value, if that plan isn\'t costlier on average. plan_cache_mode overrides this.'],
      ['GEQO', 'With geqo_threshold (12) or more tables in FROM, the planner uses a genetic search instead of trying every join order.'],
      ['Cost parameters', 'seq_page_cost (1), random_page_cost (4, often 1.1 on SSDs), cpu_tuple_cost, effective_cache_size. They describe your hardware to the planner.'],
    ], { type: 'stats', rel: 'patients', col: 'status' }),
    { kind: 'try', title: 'MCVs, histograms and correlation', short: 'pg_stats',
      scene: { type: 'stats', rel: 'patients', col: 'created_at' },
      text: `<p>status has 5 values, all in the MCV list. created_at is unique, so it has a histogram instead, and correlation 1: rows were inserted in time order. Compare estimates with reality for three conditions.</p>`,
      sql: `SELECT attname, n_distinct, correlation, array_length(most_common_vals::text::text[], 1) AS mcvs, array_length(histogram_bounds::text::text[], 1) AS hist_bounds
FROM pg_stats WHERE schemaname = current_schema() AND tablename = 'patients' AND attname IN ('status', 'created_at', 'site_id', 'email');
EXPLAIN SELECT * FROM patients WHERE status = 'screening';
EXPLAIN SELECT * FROM patients WHERE created_at < timestamptz '2025-02-01 00:00+00';`,
      insight: `The estimates in the EXPLAIN output (rows=…) come straight from these numbers: the MCV frequency for screening times 20,000, and the histogram fraction for the date range.` },
    { kind: 'try', title: 'Related columns fool the planner', short: 'Correlated columns',
      scene: { type: 'plan', caption: 'Estimated 1,250 rows, actually 5,000: a 4× miss from treating related columns as independent.' },
      text: `<p>region and tz always go together: every eu site is in Europe/Berlin. The planner assumes they are independent, multiplies 1/4 × 1/4, and expects 1/16 of the rows when the truth is 1/4.</p>`,
      sql: `SELECT count(*) FILTER (WHERE region = 'eu') AS eu, count(*) FILTER (WHERE region = 'eu' AND tz = 'Europe/Berlin') AS eu_and_berlin FROM patients;
SELECT id FROM patients WHERE region = 'eu' AND tz = 'Europe/Berlin';` },
    { kind: 'try', title: 'Extended statistics fix it', short: 'Extended stats',
      scene: { type: 'plan', caption: 'With dependency statistics the estimate matches the real 5,000.' },
      text: `<p>Tell the planner the columns are related, run ANALYZE, and the estimate is right. ndistinct and mcv help GROUP BY and multi-value conditions.</p>`,
      sql: `CREATE STATISTICS patients_region_tz (dependencies, ndistinct, mcv) ON region, tz FROM patients;
ANALYZE patients;
SELECT statistics_name, dependencies FROM pg_stats_ext WHERE schemaname = current_schema() AND tablename = 'patients';
EXPLAIN SELECT region, tz, count(*) FROM patients GROUP BY region, tz;
SELECT id FROM patients WHERE region = 'eu' AND tz = 'Europe/Berlin';`,
      insight: `Typical real cases: city and postcode, study and site, region and site, a status and a "closed" flag. When combining such filters misestimates, extended statistics are the first thing to try.` },
    { kind: 'try', title: 'Generic and custom plans', short: 'Prepared plans',
      scene: data(`SELECT name, generic_plans, custom_plans FROM pg_prepared_statements`, 'Prepared statements in this session'),
      text: `<p>status is skewed: 'completed' is 55 % of rows, 'Withdrawn' 6 %. A custom plan is made for each value. After five runs Postgres compares the average custom cost with a generic plan's and may switch to the generic one, which shows $1 instead of a value and estimates an average row count.</p>
<p>Here it keeps custom plans (see the counters). Forcing a generic plan shows what it would look like.</p>`,
      sql: `PREPARE by_status(text) AS SELECT count(*) FROM patients WHERE status = $1;
EXECUTE by_status('Withdrawn'); EXECUTE by_status('Withdrawn'); EXECUTE by_status('Withdrawn'); EXECUTE by_status('Withdrawn'); EXECUTE by_status('Withdrawn'); EXECUTE by_status('Withdrawn');
EXPLAIN EXECUTE by_status('completed');
SET plan_cache_mode = force_generic_plan;
EXPLAIN EXECUTE by_status('completed');`,
      insight: `If the plan for one value is terrible for another, a generic plan hurts some calls badly. plan_cache_mode = force_custom_plan (per role, session or query) trades planning time for a plan fit to each value.` },
    { kind: 'try', title: 'Cost parameters change the choice', short: 'Cost parameters',
      scene: { type: 'plan', caption: 'With random_page_cost = 1.1, random index reads look cheap and the index wins.' },
      text: `<p>random_page_cost = 4 says random reads cost 4× sequential ones, which was true for spinning disks. On SSDs and cloud storage it is closer to 1.1, which makes index scans attractive for more queries.</p>`,
      sql: `SET random_page_cost = 4;
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE status = 'screening';
SET random_page_cost = 1.1;
SHOW geqo_threshold;
SELECT * FROM patients WHERE status = 'screening';`,
      insight: `Aurora and RDS ship their own defaults for these. Check SHOW random_page_cost on your cluster before copying advice.` },
    check([
      { q: 'The planner estimates 300 rows for WHERE city = \'Pune\' AND postcode = \'411001\', and 4,800 come back. Most likely fix?', o: ['More work_mem', 'CREATE STATISTICS (dependencies) ON city, postcode, then ANALYZE', 'REINDEX', 'random_page_cost = 1'], a: 1, why: 'Related columns break the independence assumption.' },
      { q: 'n_distinct = -0.5 in pg_stats means…', o: ['Half the values are NULL', 'Distinct values are about half the row count, and scale with the table', 'Negative values', 'Statistics are missing'], a: 1, why: 'Negative n_distinct is a fraction of rows.' },
      { q: 'A prepared query was fast for every status. After a few calls it got slow for common ones, and EXPLAIN EXECUTE now shows $1 instead of the value. Why?', o: ['Caching', 'After 5 runs it switched to a generic plan suited to rare values', 'Locks', 'Autovacuum'], a: 1, why: 'Use force_custom_plan or different queries for very skewed parameters.' },
    ]),
    teach('Explain how Postgres estimates the rows for WHERE region = \'eu\' AND status = \'screening\', why that can be wrong, and two ways you\'d fix it.'),
  ]
},
{
  id: 'm26', n: '26', phase: 5, title: 'Query optimization patterns', mins: 45,
  sub: 'Rewrites that make queries index-friendly, cheaper and measurable.',
  learn: ['Sargable predicates', 'Functions on indexed columns', 'Implicit type conversion', 'OR vs UNION ALL', 'Predicate pushdown', 'Early filtering', 'Join elimination', 'Unnecessary DISTINCT', 'Unnecessary sorting', 'Avoiding repeated calculations', 'N+1 elimination', 'Query batching', 'Projection optimization', 'Prepared statements', 'Parameter-sensitive plans', 'Query rewriting', 'Benchmarking with median, p95, p99'],
  setup: BIG + `
CREATE INDEX patients_created ON patients (created_at);
CREATE INDEX patients_email ON patients (email);
ANALYZE patients;`,
  steps: [
    topics([
      ['Sargable predicates', '"Search ARGument ABLE": a condition an index can search on, such as col = value or col BETWEEN a AND b. col compared with a constant, untouched.'],
      ['Functions on indexed columns', 'date_trunc(\'day\', created_at) = \'2025-03-01\' hides the column inside a function, so its index can\'t be used. Rewrite it as a range on the bare column.'],
      ['Implicit type conversion', 'Comparing a bigint column with a numeric value casts the column, not the value, and the index on it stops working. Match the parameter type to the column.'],
      ['OR vs UNION ALL', 'An OR across different columns or tables can block a good plan. Splitting it into UNION ALL branches lets each branch use its own index (watch for duplicates).'],
      ['Predicate pushdown', 'Moving filters as close to the scans as possible. The planner does it for you, unless something blocks it (LIMIT, window functions, materialized CTEs).'],
      ['Early filtering', 'Filter and aggregate before joining when you can, so the join handles thousands of rows instead of millions.'],
      ['Join elimination', 'A LEFT JOIN to a table on its unique key, whose columns you never use, can\'t change the result. The planner removes it.'],
      ['Unnecessary DISTINCT', 'DISTINCT over a result that is already unique (joined on keys) still costs a sort or hash. Remove it, or fix the join that made duplicates.'],
      ['Unnecessary sorting', 'ORDER BY in subqueries or views that are re-sorted later, or sorting that the API never needed.'],
      ['Repeated calculations', 'The same expensive expression computed in SELECT, WHERE and ORDER BY. Compute it once in a LATERAL, CTE or stored generated column.'],
      ['N+1 queries', 'One query for a list, then one more per item. 1 + 500 round trips. Replace with one query using JOIN or = ANY($1).'],
      ['Batching', 'Group many small writes or lookups into one statement. Round trips, not CPU, are usually what makes chatty code slow.'],
      ['Projection', 'Select only the columns you use. Smaller rows, fewer TOAST reads, and index-only scans become possible.'],
      ['Prepared statements', 'Parse and plan once, execute many times. Saves planning time for frequent small queries. Drivers and SQLAlchemy can do this for you.'],
      ['Parameter-sensitive plans', 'When the best plan depends on the parameter value (a rare vs a common status), one cached generic plan is wrong for some values (Module 25).'],
      ['Query rewriting', 'Same answer, different SQL: EXISTS instead of IN with duplicates, a range instead of a function, LATERAL instead of a correlated subquery.'],
      ['Benchmarking: median, p95, p99', 'Run each version many times on warm, realistic data. Report the median and the tail (p95, p99), not one run or the average, because users feel the tail.'],
    ], html(table(['Instead of', 'Write'], [['WHERE date_trunc(\'day\', created_at) = \'2025-03-01\'', 'WHERE created_at >= \'2025-03-01\' AND created_at < \'2025-03-02\''], ['WHERE id = 42.0 (numeric)', 'WHERE id = 42 (same type as the column)'], ['WHERE lower(email) = $1 (no matching index)', 'an index on lower(email), or a stored normalized column'], ['SELECT DISTINCT … over a key join', 'no DISTINCT, or EXISTS'], ['for p in patients: query(p.id)', 'one query with WHERE id = ANY($1)']]))),
    { kind: 'try', title: 'Sargable rewrites', short: 'Sargable',
      scene: { type: 'plan', caption: 'The range on the bare column: an index scan.' },
      text: `<p>The first form wraps created_at in date_trunc, so the index can't be used. The range form leaves the column alone. Same rows, different plans. The third argument, 'UTC', matters: without it date_trunc cuts days in the session's time zone, and in India the first query would find nothing.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT count(*) FROM patients WHERE date_trunc('day', created_at, 'UTC') = timestamptz '2025-03-01 00:00+00';
SELECT count(*) FROM patients WHERE created_at >= timestamptz '2025-03-01 00:00+00' AND created_at < timestamptz '2025-03-02 00:00+00';` },
    { kind: 'try', title: 'Types that silently break an index', short: 'Implicit casts',
      scene: { type: 'plan', caption: 'With the right type the primary key index is used.' },
      text: `<p>id is bigint. Comparing it with 42.0 makes Postgres compare as numeric, which casts id on every row, so the primary key can't be used. Drivers cause this when a Python Decimal or float meets an integer column.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE id = 42.0;
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE id = '42';
SELECT * FROM patients WHERE id = 42;`,
      insight: `'42' as an untyped literal is fine: Postgres types it to match the column. A value already typed numeric is not.` },
    { kind: 'try', title: 'Join elimination and needless DISTINCT', short: 'Elimination',
      scene: { type: 'plan', caption: 'No sites in the plan: the LEFT JOIN was removed because it could not change the result.' },
      text: `<p>The query LEFT JOINs sites on its primary key but never uses its columns. Each patient matches at most one site, so the join can't add or remove rows. The planner drops it.</p>
<p>The first statement has a DISTINCT that can't remove anything (each patient-appointment pair is already unique), yet it still costs a hash.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT DISTINCT p.id, ap.id FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.site_id = 3;
SELECT p.id, p.last_name FROM patients p LEFT JOIN sites s ON s.id = p.site_id WHERE p.id < 50;` },
    { kind: 'try', title: 'N+1 vs one batched query', short: 'N+1',
      scene: data(`SELECT 'run the step' AS hint`, 'Timings are in the results panel'),
      text: `<p>An API loads 200 patients, then their appointments one patient at a time: 201 queries. The batched form sends all 200 ids in one array. Inside the database the gap is small; over a network each query adds a round trip, often 0.5 to 2 ms, so 200 of them add 100 to 400 ms.</p>`,
      sql: `SELECT 'n_plus_1' AS approach, median_ms FROM bench($b$DO $d$ DECLARE r record; BEGIN FOR r IN SELECT id FROM patients WHERE site_id = 3 LIMIT 200 LOOP PERFORM * FROM appointments WHERE patient_id = r.id; END LOOP; END $d$$b$, 10);
SELECT 'batched' AS approach, median_ms FROM bench($$SELECT * FROM appointments WHERE patient_id = ANY (ARRAY(SELECT id FROM patients WHERE site_id = 3 LIMIT 200))$$, 10);`,
      insight: `This measures only database time. In Module 33 the same N+1 pattern shows up in SQLAlchemy as lazy loading, and selectinload turns it into one query.` },
    { kind: 'try', title: 'Normalized status: three designs compared', short: 'Status filter',
      scene: data(`SELECT relname AS index, pg_size_pretty(pg_relation_size(oid)) AS size FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname LIKE 'st\\_%' ORDER BY 1`, 'Indexes built in this step'),
      text: `<p>The filter lower(replace(coalesce(status, ''), '-', '_')) = 'active_enrollment' recomputes text on every row. Three fixes; the step measures the first two:</p>
<p>1. An expression index on exactly that expression. 2. A stored generated column with a plain index. 3. Clean the data once and enforce one spelling with a CHECK.</p>`,
      sql: `SELECT 'no index' AS design, median_ms, p95_ms FROM bench($$SELECT count(*) FROM patients WHERE lower(replace(coalesce(status, ''), '-', '_')) = 'active_enrollment'$$, 10);
CREATE INDEX st_expr ON patients (lower(replace(coalesce(status, ''), '-', '_')));
ANALYZE patients;
SELECT 'expression index' AS design, median_ms, p95_ms FROM bench($$SELECT count(*) FROM patients WHERE lower(replace(coalesce(status, ''), '-', '_')) = 'active_enrollment'$$, 10, 5);
ALTER TABLE patients ADD COLUMN status_norm text GENERATED ALWAYS AS (lower(replace(coalesce(status, ''), '-', '_'))) STORED;
CREATE INDEX st_gen ON patients (status_norm);
ANALYZE patients;
SELECT 'generated column' AS design, median_ms, p95_ms FROM bench($$SELECT count(*) FROM patients WHERE status_norm = 'active_enrollment'$$, 10, 5);`,
      insight: `Option 3 is cleanest long term: UPDATE patients SET status = lower(replace(status, '-', '_')), add CHECK (status IN (...)) NOT VALID then VALIDATE, and index status. The generated column suits a gradual move: the app can switch to status_norm before the data is fixed.` },
    { kind: 'try', title: 'Benchmark like you mean it: p50, p95, p99', short: 'Percentiles',
      scene: data(`SELECT 'run the step' AS hint`, 'Percentiles are in the results panel'),
      text: `<p>A single timing is noise. Take many samples on warm data and look at the median and the tail. Here, two versions of "latest appointment for 50 patients".</p>`,
      sql: `CREATE INDEX IF NOT EXISTS appts_patient_at ON appointments (patient_id, at DESC);
SELECT 'DISTINCT ON' AS version, * FROM bench($$SELECT DISTINCT ON (patient_id) patient_id, at FROM appointments WHERE patient_id BETWEEN 1000 AND 1049 ORDER BY patient_id, at DESC$$, 40, 5);
SELECT 'LATERAL' AS version, * FROM bench($$SELECT p.id, l.at FROM patients p CROSS JOIN LATERAL (SELECT at FROM appointments WHERE patient_id = p.id ORDER BY at DESC LIMIT 1) l WHERE p.id BETWEEN 1000 AND 1049$$, 40, 5);`,
      insight: `Before trusting a winner: check both return the same rows (EXCEPT both ways returns nothing), run on realistic data volumes, and repeat on the real server. This page runs in one browser thread, so absolute numbers mean little; the comparison is what counts.` },
    check([
      { q: 'WHERE created_at::date = \'2025-03-01\' doesn\'t use the index on created_at. Best rewrite?', o: ['Add an index on created_at::text', 'created_at >= \'2025-03-01\' AND created_at < \'2025-03-02\'', 'Use LIKE', 'Increase work_mem'], a: 1, why: 'Keep the column bare so the B-tree can range-scan it.' },
      { q: 'Your API makes 1 + 300 queries per request, one after another. Each takes 0.2 ms in the database and 1 ms on the network and in the driver. Where does the time go?', o: ['Disk', 'Mostly network round trips and driver overhead, about 300 of them', 'Planning', 'Locks'], a: 1, why: 'About 300 ms of round trips against 60 ms of database time. Batch into one query with = ANY($1) or a join.' },
      { q: 'Which number best describes what most users feel, and which shows the worst common case?', o: ['Average and max', 'Median (p50) and p95/p99', 'Min and max', 'Total and count'], a: 1, why: 'The median is typical; tails show the slow requests people complain about.' },
    ]),
    teach('Explain how you would speed up a slow endpoint that filters on a normalized status, step by step: how you\'d measure, which three designs you\'d compare, and how you\'d prove the new query returns the same rows.'),
  ]
},
];
