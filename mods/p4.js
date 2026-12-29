import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

export const P4 = [
{
  id: 'm17', n: '17', phase: 4, title: 'Index fundamentals', mins: 30,
  sub: 'What a B-tree is, what it costs to keep, and why Postgres sometimes walks past it.',
  learn: ['How indexes work', 'B-tree architecture', 'Root, internal and leaf pages', 'Index entries and heap TIDs', 'Index page splits', 'Index selectivity', 'Index cardinality', 'Index maintenance overhead', 'Why PostgreSQL sometimes ignores indexes', 'Index scans vs sequential scans', 'Index naming conventions'],
  setup: trial({ patients: 20000 }) + `
CREATE INDEX patients_status_idx ON patients (status);
CREATE INDEX patients_email_idx ON patients (email);
ANALYZE patients;`,
  steps: [
    topics([
      ['How indexes work', 'An index is a separate structure, sorted by its key, that maps each key to the heap addresses (TIDs) of the rows holding it. It trades extra storage and slower writes for fast lookups.'],
      ['B-tree architecture', 'A balanced tree of 8 KB pages: every leaf is the same distance from the root, so a lookup in a billion rows takes about 4 page reads.'],
      ['Root, internal and leaf pages', 'A metapage (block 0) points to the root. Root and internal pages hold separator keys and child links. Leaf pages hold the actual entries and link to their left and right neighbours.'],
      ['Entries and heap TIDs', 'A leaf entry is (key, ctid). The ctid says which heap page and line pointer to read. That second read is the "heap fetch" an index scan pays for each row.'],
      ['Page splits', 'When a leaf is full, Postgres splits it in two and adds a separator to the parent. Inserting in key order (like a sequence) splits at the right edge and leaves full pages; random keys split in the middle and leave pages half full.'],
      ['Selectivity', 'The fraction of rows a condition matches. An index pays off for selective conditions; for one that matches 40 % of rows, reading the whole table in order is cheaper than jumping around it.'],
      ['Cardinality', 'How many distinct values the indexed column has. A boolean has 2, an email column nearly as many as rows.'],
      ['Maintenance overhead', 'Every INSERT adds an entry to every index; every non-HOT UPDATE adds one more; VACUUM must clean dead entries from each. Each index also takes space in shared buffers.'],
      ['Why Postgres ignores an index', 'The condition isn\'t selective enough, the table is tiny, the column is wrapped in a function or cast, the statistics are stale, or the operator isn\'t one the index supports.'],
      ['Index scan vs sequential scan', 'A sequential scan reads every page in order, which the disk and OS read-ahead love. An index scan reads a few index pages and then random heap pages. The planner prices both and picks the cheaper.'],
      ['Naming conventions', 'Something like table_column_idx, table_col1_col2_idx, table_pkey and table_col_key (unique) makes \\di readable and matches what Postgres names indexes by default.'],
    ], html(stack([['Metapage · block 0', 'points at the root and records the tree\'s height'], ['Root page', 'separator keys: "below Iyer go left, from Iyer go right"'], ['Internal pages', 'more separators, one level down'], ['Leaf pages', 'sorted (key, heap TID) entries, linked left ↔ right'], ['Heap pages', 'the rows themselves, in no particular order']], [3]))),
    { kind: 'try', title: 'Selective or not: the planner decides', short: 'Selectivity',
      scene: { type: 'plan', caption: 'A selective email lookup. Change the query to status = \'completed\' and run again.' },
      text: `<p>Both columns have an index. status = 'completed' matches about 55 % of patients, so the planner reads the whole table. An email matches one row, so it uses the index.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE status = 'completed';
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE status = 'screening';
SELECT * FROM patients WHERE email = 'user4242@outlook.com';`,
      insight: `screening (10 %) sits in between, so you'll likely see a Bitmap Heap Scan: collect the matching TIDs, sort them by page, then read each heap page once (Module 23).` },
    { kind: 'try', title: 'The shape of a B-tree', short: 'Tree shape',
      scene: { type: 'btree', idx: 'patients_email_idx' },
      text: `<p>bt_metap says how tall the tree is. A tree of level 1 has a root and leaves. Count leaves and see how full they are.</p>`,
      sql: `SELECT level, root, fastroot FROM bt_metap('patients_email_idx');
SELECT count(*) AS leaf_pages, round(avg(live_items)) AS avg_entries, round(100 - avg(free_size) * 100.0 / 8192) AS pct_full
FROM generate_series(1, pg_relation_size('patients_email_idx') / 8192 - 1) b, LATERAL bt_page_stats('patients_email_idx', b::int) s
WHERE s.type = 'l';`,
      insight: `Deep dive 17a reads these pages entry by entry and traces one lookup from the root to the heap.` },
    { kind: 'try', title: 'Page splits: ordered vs random keys', short: 'Page splits',
      scene: data(`SELECT relname AS index, pg_relation_size(oid) / 8192 AS pages FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('seq_k', 'rnd_k') ORDER BY 1`, 'Same 20,000 keys, two insert orders'),
      text: `<p>Insert the same 20,000 numbers twice, once in order and once shuffled. Ordered inserts split only the rightmost leaf, leaving full pages behind. Shuffled inserts split pages in the middle, leaving them about 70 % full.</p>`,
      sql: `CREATE TABLE seq_t (k int); CREATE INDEX seq_k ON seq_t (k);
CREATE TABLE rnd_t (k int); CREATE INDEX rnd_k ON rnd_t (k);
INSERT INTO seq_t SELECT g FROM generate_series(1, 20000) g;
INSERT INTO rnd_t SELECT g FROM generate_series(1, 20000) g ORDER BY md5(g::text);
SELECT 'ordered' AS inserts, round(100 - avg(free_size) * 100.0 / 8192) AS pct_full FROM generate_series(1, pg_relation_size('seq_k') / 8192 - 1) b, LATERAL bt_page_stats('seq_k', b::int) s WHERE s.type = 'l'
UNION ALL
SELECT 'random', round(100 - avg(free_size) * 100.0 / 8192) FROM generate_series(1, pg_relation_size('rnd_k') / 8192 - 1) b, LATERAL bt_page_stats('rnd_k', b::int) s WHERE s.type = 'l';`,
      insight: `Building an index with CREATE INDEX on existing data sorts first and packs leaves to the index fillfactor (90 %). That is one reason a REINDEX can shrink an index that grew by random inserts.` },
    { kind: 'try', title: 'What each index costs on writes', short: 'Write cost',
      scene: data(`SELECT relname, (SELECT count(*) FROM pg_index WHERE indrelid = c.oid) AS indexes FROM pg_class c WHERE relnamespace = current_schema()::regnamespace AND relname IN ('w0', 'w4') ORDER BY 1`, 'Two tables, different index counts'),
      text: `<p>Insert 5,000 rows into a table with no index and one with four, five times each, and compare the median time. Every index is another B-tree insert per row, plus more WAL.</p>`,
      sql: `CREATE TABLE w0 (a int, b int, c text, d text);
CREATE TABLE w4 (a int, b int, c text, d text);
CREATE INDEX ON w4 (a); CREATE INDEX ON w4 (b); CREATE INDEX ON w4 (c); CREATE INDEX ON w4 (d);
SELECT 'no index' AS table_kind, median_ms FROM bench($$INSERT INTO w0 SELECT g, g, md5(g::text), md5((g + 1)::text) FROM generate_series(1, 5000) g$$, 5)
UNION ALL
SELECT 'four indexes', median_ms FROM bench($$INSERT INTO w4 SELECT g, g, md5(g::text), md5((g + 1)::text) FROM generate_series(1, 5000) g$$, 5);`,
      insight: `bench(sql, n, reps) is a helper in this page: it takes n timed samples of the SQL and reports the median and tail times. The clock here ticks in whole milliseconds, so for fast queries each sample runs the SQL reps times and divides. Module 26 uses it for p95 and p99.` },
    { kind: 'try', title: 'Five reasons an index is skipped', short: 'Ignored indexes',
      scene: { type: 'plan', caption: 'The last query: the expression on the column hides the index. Change it to WHERE email = \'user42@outlook.com\' and run again.' },
      text: `<p>Each query below has an index it could use and doesn't. Read each plan, then fix the last one.</p>`,
      sql: `EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE lower(email) = 'user42@outlook.com';
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE status = 'completed';
EXPLAIN (COSTS OFF) SELECT * FROM sites WHERE id = 3;
EXPLAIN (COSTS OFF) SELECT * FROM patients WHERE email LIKE '%@yahoo.com';
SELECT * FROM patients WHERE email::text || '' = 'user42@outlook.com';`,
      insight: `In order: a function on the column (index lower(email) instead), a condition that isn't selective, a table so small (40 rows, one page) that a scan is cheapest, a leading wildcard (Module 20), and an expression on the column.` },
    check([
      { q: 'A B-tree over 100 million rows has height 3. How many index pages does one equality lookup read?', o: ['100 million', 'About 4: meta or root, two internal levels, one leaf', '1', 'Depends on the table size only'], a: 1, why: 'B-trees are shallow; height grows with log of the row count.' },
      { q: 'An index on status exists, but WHERE status = \'completed\' does a Seq Scan. Most likely why?', o: ['The index is broken', 'It matches most rows, so reading the table sequentially is cheaper', 'Postgres can\'t index text', 'work_mem'], a: 1, why: 'Low selectivity makes random heap reads cost more than a scan.' },
      { q: 'Which inserts leave B-tree leaves fullest?', o: ['Random UUIDs', 'Increasing keys, like an identity column', 'Hashes', 'Text'], a: 1, why: 'Increasing keys split only the rightmost page, leaving the rest full.' },
    ]),
    teach('Explain to a junior developer what happens, page by page, when Postgres uses an index to find one patient by email, and give three reasons it might choose not to use that index.'),
  ]
},
{
  id: 'm18', n: '18', phase: 4, title: 'PostgreSQL index types', mins: 35,
  sub: 'B-tree, Hash, GIN, GiST, SP-GiST and BRIN, what each is for, and operator classes.',
  learn: ['B-tree: equality, range, sorting', 'Hash: equality', 'GIN: JSONB, arrays, trigrams, full text', 'GiST: ranges, spatial, similarity', 'SP-GiST: partitioned search spaces', 'BRIN: large, physically correlated tables', 'Operator classes', 'Operator families', 'Index-supported operators', 'Choosing an index type'],
  setup: trial({ patients: 20000, profiles: true }) + `
CREATE TABLE events (id bigint, at timestamptz, kind text);
INSERT INTO events SELECT g, timestamptz '2025-01-01 00:00+00' + g * interval '1 minute', (ARRAY['login','view','edit'])[1 + g % 3] FROM generate_series(1, 200000) g;
CREATE TABLE slots (room int, during tstzrange);
INSERT INTO slots SELECT 1 + g % 20, tstzrange(timestamptz '2026-01-01 00:00+00' + g * interval '30 minutes', timestamptz '2026-01-01 00:00+00' + g * interval '30 minutes' + interval '45 minutes') FROM generate_series(1, 20000) g;
ANALYZE;`,
  steps: [
    topics([
      ['B-tree', 'The default. Equality, ranges (<, BETWEEN), sorting (ORDER BY can read it in order), prefix LIKE in C collation, uniqueness. If unsure, it\'s B-tree.'],
      ['Hash', 'Equality only, no ordering or ranges. Since PG 10 it is crash-safe. It can be smaller than a B-tree for long keys, but it can\'t be unique or multicolumn, so it is rarely the best choice.'],
      ['GIN', 'Generalized Inverted Index: for values that contain many items (JSONB keys, array elements, trigrams, words). It maps each item to the rows containing it, like the index at the back of a book.'],
      ['GiST', 'Generalized Search Tree: a balanced tree of bounding boxes, for "overlaps", "contains" and "nearest" questions on ranges, geometry, and trigram similarity. Needed for exclusion constraints.'],
      ['SP-GiST', 'Space-partitioned GiST: unbalanced trees such as quadtrees, k-d trees and radix trees, good for points, IP networks (inet) and text with shared prefixes.'],
      ['BRIN', 'Block Range INdex: stores only the min and max of each run of 128 pages. Tiny, and very good when the column follows the physical order of the table, like an append-only created_at.'],
      ['Operator classes', 'An opclass tells an index method how to handle a type: which operators it supports and how to compare. jsonb_ops (the default) vs jsonb_path_ops, text_pattern_ops, gin_trgm_ops are examples.'],
      ['Operator families', 'Groups of opclasses that work together across related types, so an index on int can serve a comparison with bigint.'],
      ['Supported operators', 'An index helps only for operators its opclass lists: a jsonb_path_ops GIN index serves @> but not ? (key exists).'],
      ['Choosing', 'Start from the query\'s operator: = and ranges → B-tree; contains or key-exists on documents and arrays → GIN; overlap and nearest → GiST; huge append-only tables queried by time → BRIN.'],
    ], html(table(['Index type', 'Main use', 'Typical operators'], [['B-tree', 'Equality, ranges, sorting, uniqueness', '= < <= > >= BETWEEN IN, LIKE \'abc%\''], ['Hash', 'Equality only', '='], ['GIN', 'JSONB, arrays, trigrams, full-text', '@> ? ?| ?& && @@ LIKE \'%x%\' (trgm)'], ['GiST', 'Ranges, geometry, similarity, exclusion', '&& @> <@ <-> %'], ['SP-GiST', 'Points, inet, prefix trees', '<< >> ~= ^@ (prefix)'], ['BRIN', 'Huge tables in natural order', '= < > on correlated columns']]))),
    { kind: 'try', title: 'BRIN vs B-tree on an append-only table', short: 'BRIN',
      scene: data(`SELECT relname AS index, pg_size_pretty(pg_relation_size(oid)) AS size FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('events_at_btree', 'events_at_brin') ORDER BY 1`, 'Two indexes on events.at (200,000 rows)'),
      text: `<p>events.at only grows, so rows on page 1 are older than rows on page 100. A BRIN index records the time range of each block range. Compare sizes, then see BRIN answer a one-day query.</p>`,
      sql: `CREATE INDEX events_at_btree ON events (at);
CREATE INDEX events_at_brin ON events USING brin (at);
SELECT correlation FROM pg_stats WHERE schemaname = current_schema() AND tablename = 'events' AND attname = 'at';
-- hide the B-tree for one query, so the planner has only BRIN; ROLLBACK brings it back
BEGIN;
DROP INDEX events_at_btree;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT count(*) FROM events WHERE at >= timestamptz '2025-02-01 00:00+00' AND at < timestamptz '2025-02-02 00:00+00';
ROLLBACK;`,
      insight: `BRIN is "lossy": it returns whole block ranges that might match, and the Bitmap Heap Scan rechecks each row (see Rows Removed by Index Recheck). If rows were shuffled, every range would cover all times and BRIN would be useless.` },
    { kind: 'try', title: 'GIN for JSONB, and two operator classes', short: 'GIN and JSONB',
      scene: { type: 'plan', caption: 'A containment query (@>) served by a GIN index.' },
      text: `<p>A GIN index with the default jsonb_ops indexes every key and value, so it serves @&gt;, ? and friends. jsonb_path_ops indexes hashes of paths: smaller and faster for @&gt;, but it can't answer "does key x exist".</p>`,
      sql: `CREATE INDEX prof_gin ON patients USING gin (profile);
CREATE INDEX prof_gin_path ON patients USING gin (profile jsonb_path_ops);
SELECT relname, pg_size_pretty(pg_relation_size(oid)) FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('prof_gin', 'prof_gin_path');
SELECT count(*) FROM patients WHERE profile @> '{"tags": ["vip"]}';`,
      insight: `GIN won't help profile ->> 'lang' = 'hi'. That operator isn't in the opclass. Use @> '{"lang": "hi"}', or a B-tree expression index on (profile ->> 'lang').` },
    { kind: 'try', title: 'GiST for ranges, hash for equality, SP-GiST for networks', short: 'GiST and others',
      scene: { type: 'plan', caption: 'An overlap (&&) query on time ranges, served by GiST.' },
      text: `<p>"Which bookings overlap 10:00 to 11:00 on 1 March?" is a GiST question. A B-tree can't index overlap. The first statements also build a hash and an SP-GiST index for comparison.</p>`,
      sql: `CREATE INDEX slots_during ON slots USING gist (during);
CREATE INDEX patients_email_hash ON patients USING hash (email);
CREATE TABLE nets (cidr inet); INSERT INTO nets SELECT ('10.' || (g / 256) % 256 || '.' || g % 256 || '.0/24')::inet FROM generate_series(1, 5000) g;
CREATE INDEX nets_spgist ON nets USING spgist (cidr);
SELECT count(*) FROM nets WHERE cidr >> '10.3.7.9';
SELECT * FROM slots WHERE during && tstzrange('2026-03-01 10:00+00', '2026-03-01 11:00+00');` },
    { kind: 'try', title: 'Opclasses and the operators they support', short: 'Opclasses',
      scene: data(`SELECT am.amname AS method, opc.opcname AS opclass, opc.opcintype::regtype AS for_type, opc.opcdefault AS is_default FROM pg_opclass opc JOIN pg_am am ON am.oid = opc.opcmethod WHERE opc.opcintype IN ('jsonb'::regtype, 'text'::regtype, 'tstzrange'::regtype) ORDER BY 1, 2`, 'Operator classes for jsonb, text and tstzrange'),
      text: `<p>Ask the catalog which operators an opclass supports. That list is exactly the set of WHERE clauses the index can help with.</p>`,
      sql: `SELECT opc.opcname AS opclass, amop.amopopr::regoperator AS operator
FROM pg_opclass opc JOIN pg_amop amop ON amop.amopfamily = opc.opcfamily JOIN pg_am am ON am.oid = opc.opcmethod
WHERE am.amname = 'gin' AND opc.opcname IN ('jsonb_ops', 'jsonb_path_ops')
ORDER BY 1, 2;` },
    check([
      { q: 'A 2-billion-row append-only log is queried by time range. Which index is smallest and still useful?', o: ['B-tree', 'BRIN', 'Hash', 'GIN'], a: 1, why: 'Time follows the physical order, so block-range summaries prune well at a tiny size.' },
      { q: 'WHERE profile ? \'consent\' (key exists). Which GIN opclass can serve it?', o: ['jsonb_path_ops', 'jsonb_ops', 'Both', 'Neither'], a: 1, why: 'jsonb_path_ops supports containment operators only.' },
      { q: 'You need "no two bookings of a room overlap". Which index type does the constraint need?', o: ['B-tree', 'GiST (with btree_gist for the room column)', 'Hash', 'BRIN'], a: 1, why: 'Exclusion constraints need an index that supports the overlap operator.' },
    ]),
    teach('Explain to a colleague how you choose between B-tree, GIN, GiST and BRIN, starting from the operator in the WHERE clause, with one example query for each.'),
  ]
},
{
  id: 'm19', n: '19', phase: 4, title: 'Advanced index design', mins: 40,
  sub: 'Column order, covering and partial indexes, expressions, sort order, deduplication and finding redundant indexes.',
  learn: ['Composite indexes', 'Leftmost column behaviour', 'Index column ordering', 'Covering indexes', 'INCLUDE columns', 'Index-only scans', 'Partial indexes', 'Expression indexes', 'Unique indexes', 'Partial unique indexes', 'ASC and DESC', 'NULLS FIRST and NULLS LAST', 'B-tree deduplication', 'Skip scans', 'Combining multiple indexes', 'Redundant and overlapping indexes'],
  setup: trial({ patients: 20000, appts: 60000 }) + `
ALTER TABLE patients ADD COLUMN region text;
UPDATE patients p SET region = s.region FROM sites s WHERE s.id = p.site_id;
VACUUM ANALYZE patients;`,
  steps: [
    topics([
      ['Composite index', 'One index on several columns, sorted by the first, then the second within equal firsts, and so on, like a phone book by (last name, first name).'],
      ['Leftmost column', 'A composite index is easy to use when the query constrains its leading columns. A query only on the second column must scan the whole index (or, from PG 18, skip-scan it).'],
      ['Column ordering', 'Put columns compared with = first and range or sort columns last: (study_id, status, created_at) serves "study 3, screening, newest first" in one range read.'],
      ['Covering index', 'An index that contains every column the query needs, so the query never visits the table (given a fresh visibility map).'],
      ['INCLUDE', 'INCLUDE (col) stores extra columns in the leaf entries only. They make the index covering without affecting its order or uniqueness.'],
      ['Index-only scan', 'A scan that answers from the index alone, checking only the visibility map. Plans show it as Index Only Scan with a Heap Fetches count.'],
      ['Partial index', 'CREATE INDEX ... WHERE condition indexes only matching rows. Smaller and cheaper to maintain, used only when the query\'s WHERE implies the condition.'],
      ['Expression index', 'An index on lower(email) or (profile ->> \'lang\'). Queries must use the same expression. The function must be IMMUTABLE.'],
      ['Unique index', 'Enforces uniqueness on its key; with INCLUDE, only the key columns count.'],
      ['Partial unique index', 'Uniqueness only among rows that match, such as one active enrollment per patient (Module 5).'],
      ['ASC and DESC', 'A B-tree can be read forwards and backwards, so DESC matters only for mixed orders like ORDER BY study_id ASC, created_at DESC.'],
      ['NULLS FIRST / LAST', 'B-trees store NULLs at the end by default (NULLS LAST for ASC). An index can also be read backwards, so the exact reverse works too: DESC, which means NULLS FIRST. Any other mix, such as DESC NULLS LAST on a default index, needs a sort.'],
      ['B-tree deduplication', 'Since PG 13, equal keys are stored once with a list of TIDs (a posting list), making indexes on repetitive columns much smaller.'],
      ['Skip scan', 'PG 18+: an index on (a, b) can serve WHERE b = 5 by jumping to each distinct value of a, when a has few distinct values. The plan shows Index Searches > 1.'],
      ['Combining indexes', 'Two single-column indexes can be combined with a BitmapAnd or BitmapOr, which is flexible but slower than one well-chosen composite index.'],
      ['Redundant indexes', 'An index on (a) is redundant next to one on (a, b) for most queries. Exact duplicates are pure cost. Find them in the catalog and drop them.'],
    ], html(boxes([['(study_id, status, created_at)', 'serves: study = 3 · study = 3 AND status = \'x\' · and ordering by created_at within those'], ['Doesn\'t serve well', 'status alone · created_at alone (without a skip scan) · study_id range then status'], ['INCLUDE (last_name)', 'adds last_name to the leaves for index-only scans, without changing the order'], ['WHERE status = \'screening\'', 'a partial index: only those rows, tiny to keep']]))),
    { kind: 'try', title: 'Column order and the leftmost rule', short: 'Column order',
      scene: { type: 'plan', caption: 'A query on the second column only. See Index Searches: PG 18+ can skip-scan instead of reading the whole index.' },
      text: `<p>With (study_id, status, created_at), queries on the leading columns read a narrow range. A query only on status has no leading column to start from. Older versions scan the whole index or the table; PG 18+ can use a <b>skip scan</b>, jumping once per study.</p>`,
      sql: `CREATE INDEX p_study_status_created ON patients (study_id, status, created_at);
EXPLAIN (COSTS OFF) SELECT id FROM patients WHERE study_id = 3 AND status = 'screening' ORDER BY created_at DESC LIMIT 10;
SELECT id, created_at FROM patients WHERE status = 'Withdrawn' AND created_at > timestamptz '2025-06-01 00:00+00';`,
      insight: `Skip scans need PG 18. On Aurora versions before that, the same query needs its own index on (status, created_at) or a filter on study_id.` },
    { kind: 'try', title: 'Covering indexes and INCLUDE', short: 'Covering',
      scene: { type: 'plan', caption: 'Index Only Scan: every column comes from the index.' },
      text: `<p>A list endpoint needs id and last_name for one site. An index on (site_id) INCLUDE (id, last_name) covers it, after VACUUM marks the pages all-visible.</p>`,
      sql: `CREATE INDEX p_site_incl ON patients (site_id) INCLUDE (id, last_name);
VACUUM patients;
SELECT id, last_name FROM patients WHERE site_id = 12 ORDER BY id;`,
      insight: `The primary key is not stored in other indexes (unlike MySQL's InnoDB). Leave id out of INCLUDE and the same query needs a heap visit per row: try it by editing the index.` },
    { kind: 'try', title: 'Partial and expression indexes', short: 'Partial and expression',
      scene: data(`SELECT relname AS index, pg_size_pretty(pg_relation_size(oid)) AS size FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('p_status_all', 'p_screening_only', 'p_status_norm') ORDER BY 1`, 'Index sizes'),
      text: `<p>Only screening patients are searched by created_at, and they are 10 % of the table. A partial index holds just them. An expression index stores the normalized status, so a query that normalizes the same way can use it.</p>`,
      sql: `CREATE INDEX p_status_all ON patients (status, created_at);
CREATE INDEX p_screening_only ON patients (created_at) WHERE status = 'screening';
CREATE INDEX p_status_norm ON patients (lower(replace(coalesce(status, ''), '-', '_')));
ANALYZE patients;
EXPLAIN (COSTS OFF) SELECT id FROM patients WHERE status = 'screening' AND created_at > timestamptz '2025-10-01 00:00+00';
EXPLAIN (COSTS OFF) SELECT count(*) FROM patients WHERE lower(replace(coalesce(status, ''), '-', '_')) = 'active_enrollment';`,
      insight: `The expression must match exactly, character for character, and the planner must be able to prove a partial index's WHERE from yours. status = $1 with a parameter can't use the screening-only index under a generic plan, because it can't prove $1 = 'screening'.` },
    { kind: 'try', title: 'Sort order, NULLs and deduplication', short: 'Order and dedup',
      scene: data(`SELECT relname AS index, pg_size_pretty(pg_relation_size(oid)) AS size FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN ('appt_kind_dedup', 'appt_kind_nodedup') ORDER BY 1`, 'Same index, deduplication on and off'),
      text: `<p>appointments.kind has 3 values over 60,000 rows. With deduplication each value is stored once per leaf with a list of TIDs. Turn it off and compare. Then see a mixed-direction ORDER BY use a matching index.</p>`,
      sql: `CREATE INDEX appt_kind_dedup ON appointments (kind);
CREATE INDEX appt_kind_nodedup ON appointments (kind) WITH (deduplicate_items = off);
CREATE INDEX appt_patient_at_desc ON appointments (patient_id ASC, at DESC NULLS LAST);
EXPLAIN (COSTS OFF) SELECT * FROM appointments ORDER BY patient_id, at DESC NULLS LAST LIMIT 5;
EXPLAIN (COSTS OFF) SELECT * FROM appointments ORDER BY patient_id, at DESC NULLS FIRST LIMIT 5;`,
      insight: `The second plan has an extra sort step (Incremental Sort or Sort): asking for NULLS FIRST doesn't match the stored order. Real bug pattern: ORM default ordering that doesn't match the index's NULL placement.` },
    { kind: 'try', title: 'Combining indexes, and finding redundant ones', short: 'Redundant',
      scene: { type: 'plan', sql: `SELECT count(*) FROM patients WHERE site_id = 12 OR email = 'user42@outlook.com'`, caption: 'Two single-column indexes combined with BitmapOr.' },
      text: `<p>Separate indexes can be OR-ed or AND-ed as bitmaps. The query below finds indexes whose columns are a leading prefix of another index on the same table: candidates to drop.</p>`,
      sql: `CREATE INDEX IF NOT EXISTS p_email ON patients (email);
CREATE INDEX IF NOT EXISTS p_site ON patients (site_id);
CREATE INDEX IF NOT EXISTS p_site_dup ON patients (site_id);
SELECT a.indexrelid::regclass AS maybe_redundant, b.indexrelid::regclass AS covered_by, pg_size_pretty(pg_relation_size(a.indexrelid)) AS size
FROM pg_index a JOIN pg_index b ON a.indrelid = b.indrelid AND a.indexrelid <> b.indexrelid
 AND (b.indkey::text || ' ') LIKE (a.indkey::text || ' %') AND a.indpred IS NULL AND b.indpred IS NULL AND a.indexprs IS NULL AND b.indexprs IS NULL
 AND NOT a.indisunique
WHERE a.indrelid = 'patients'::regclass
ORDER BY 1, 2;`,
      insight: `Before dropping, check pg_stat_user_indexes.idx_scan on each, and keep indexes that back a constraint. The query lists both directions for exact duplicates: keep one.` },
    check([
      { q: 'Index (study_id, created_at). Which query is served best?', o: ['WHERE created_at > now() - interval \'1 day\'', 'WHERE study_id = 3 ORDER BY created_at DESC LIMIT 20', 'WHERE study_id > 3 AND created_at = now()', 'ORDER BY created_at'], a: 1, why: 'Equality on the leading column, then the order of the second column.' },
      { q: 'What does INCLUDE (last_name) change about an index on (site_id)?', o: ['Sort order', 'Leaf entries also store last_name, so queries needing it can be index-only', 'It becomes unique on both', 'Nothing'], a: 1, why: 'INCLUDE columns are payload, not key.' },
      { q: 'A partial index WHERE status = \'screening\' isn\'t used by WHERE status = $1 in a prepared statement that runs with a generic plan. Why?', o: ['Partial indexes can\'t be used by prepared statements', 'A generic plan can\'t prove $1 = \'screening\'', 'The index is corrupt', 'Statistics'], a: 1, why: 'The planner must prove the index predicate from the query; a parameter hides its value.' },
    ]),
    teach('Design indexes for "screening patients of one study, newest first, 20 per page, showing id and last name", explain each column\'s position, and say what you\'d check before adding it in production.'),
  ]
},
{
  id: 'm20', n: '20', phase: 4, title: 'Text search and specialized indexing', mins: 40,
  sub: 'Trigrams for substring and fuzzy search, prefixes, case, collations, full-text search, emails and phone numbers.',
  learn: ['pg_trgm', 'Trigram generation', 'GIN vs GiST trigram indexes', 'Similarity operators', 'LIKE and ILIKE indexing', 'Prefix vs substring search', 'text_pattern_ops', 'Case-insensitive indexes', 'CITEXT', 'Collations', 'Full-text search', 'TSVECTOR and TSQUERY', 'Fuzzy matching', 'Email local-part vs domain', 'Phone normalization', 'Minimum search length'],
  setup: trial({ patients: 20000 }),
  steps: [
    topics([
      ['pg_trgm', 'An extension that splits text into trigrams (3-character pieces) and indexes them, so LIKE \'%vik%\', ILIKE and regex searches can use an index.'],
      ['Trigram generation', 'Text is lowercased, split into words, padded with two spaces in front and one behind, and cut into every run of 3 characters: "ravi" → "  r", " ra", "rav", "avi", "vi ".'],
      ['GIN vs GiST trigram indexes', 'GIN (gin_trgm_ops) is faster to search and bigger, slower to update. GiST (gist_trgm_ops) is smaller and supports ordering by distance (<->) for "closest names first".'],
      ['Similarity operators', 'similarity(a, b) is the share of trigrams they have in common (0 to 1). a % b is true above pg_trgm.similarity_threshold (0.3). a <-> b is 1 - similarity, for ORDER BY.'],
      ['LIKE and ILIKE indexing', 'A trigram index serves LIKE and ILIKE with wildcards anywhere. A plain B-tree serves only LIKE \'abc%\' prefixes, and only in C collation or with text_pattern_ops.'],
      ['Prefix vs substring', 'Prefix (starts with) is a range scan on a B-tree: cheap. Substring (contains) needs trigrams: more index work and a recheck of each candidate row.'],
      ['text_pattern_ops', 'A B-tree opclass that compares byte by byte, so LIKE \'abc%\' can use the index under a non-C collation such as en_US. This page uses the C collation, where a plain B-tree already works.'],
      ['Case-insensitive indexes', 'Index lower(email) and query lower(email) = lower($1). Or use citext, or a nondeterministic ICU collation.'],
      ['CITEXT', 'A case-insensitive text type: \'Asha@X.org\'::citext = \'asha@x.org\' is true, and its indexes and unique constraints ignore case.'],
      ['Collations', 'Rules for sorting and comparing text (C, en_US, ICU). They change ORDER BY results and which LIKE patterns a B-tree can serve. Changing the OS collation library can even require reindexing.'],
      ['Full-text search', 'Turns documents into searchable words (lexemes) with stemming and stop words, for queries like "consent & form" in notes.'],
      ['TSVECTOR and TSQUERY', 'to_tsvector(\'english\', text) gives sorted lexemes with positions; to_tsquery or websearch_to_tsquery parses the search; @@ matches; GIN indexes it.'],
      ['Fuzzy matching', 'Finding near misses: trigram similarity for typos, plus extensions like fuzzystrmatch (levenshtein, soundex) where available.'],
      ['Email local part vs domain', 'Searches are usually "starts with" on the local part or "equals" on the domain. Expression indexes on split_part(email, \'@\', 1) and \'@\', 2) serve both.'],
      ['Phone normalization', 'Store or index digits only (regexp_replace(phone, \'\\D\', \'\', \'g\')), and normalize the search input the same way.'],
      ['Minimum search length', 'Trigram searches shorter than 3 characters extract no useful trigrams and degrade to scanning. Require at least 3 characters in the search box.'],
    ], data(`SELECT show_trgm('Ravi') AS trigrams_of_ravi, similarity('Ravi', 'Ravee') AS ravi_vs_ravee, similarity('Ravi', 'Meera') AS ravi_vs_meera`, 'Trigrams and similarity')),
    { kind: 'try', title: 'Substring search with a trigram index', short: 'Trigram GIN',
      scene: { type: 'plan', caption: 'ILIKE with wildcards on both sides, served by the trigram GIN index.' },
      text: `<p>A search box for names: "contains", case-insensitive. A B-tree can't help with a leading %. A trigram GIN index can, as long as the search has at least 3 characters.</p>`,
      sql: `CREATE INDEX p_name_trgm ON patients USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
ANALYZE patients;
SELECT id, first_name, last_name FROM patients WHERE (first_name || ' ' || last_name) ILIKE '%ravi ne%' LIMIT 5;
SELECT count(*) FROM patients WHERE (first_name || ' ' || last_name) ILIKE '%vi n%';`,
      insight: `The index expression and the query expression must match exactly. In production, store the search text in a generated column (Module 38) so every query writes it the same way.` },
    { kind: 'try', title: 'Fuzzy search: closest names first', short: 'Fuzzy',
      scene: data(`SELECT DISTINCT last_name, round(similarity(last_name, 'Reddi')::numeric, 2) AS sim FROM patients WHERE last_name % 'Reddi' ORDER BY sim DESC`, 'Names similar to the typo "Reddi"'),
      text: `<p>A user types "Reddi" and means Reddy. % filters by the similarity threshold. A GiST trigram index can order by distance (&lt;-&gt;) and stop after the closest few.</p>`,
      sql: `CREATE INDEX p_last_gist ON patients USING gist (last_name gist_trgm_ops);
SELECT id, last_name, last_name <-> 'Guptha' AS distance FROM patients ORDER BY last_name <-> 'Guptha' LIMIT 3;`,
      insight: `GiST's nearest-neighbour ordering is a "K nearest" search: the plan is an Index Scan with an Order By, not a Sort of all 20,000 rows.` },
    { kind: 'try', title: 'Prefix search, case and citext', short: 'Prefix and case',
      scene: { type: 'plan', caption: 'A prefix search on the email local part: a B-tree range scan.' },
      text: `<p>Expression indexes on the two halves of the email let "local part starts with" and "domain equals" both use a B-tree. citext makes a column compare without case.</p>`,
      sql: `CREATE INDEX p_email_local ON patients (lower(split_part(email, '@', 1)) text_pattern_ops);
CREATE INDEX p_email_domain ON patients (lower(split_part(email, '@', 2)));
SELECT 'Asha@Example.org'::citext = 'asha@example.org' AS citext_equal, 'Asha@Example.org'::text = 'asha@example.org' AS text_equal;
SELECT count(*) FROM patients WHERE lower(split_part(email, '@', 2)) = 'outlook.com';
SELECT id, email FROM patients WHERE lower(split_part(email, '@', 1)) LIKE 'user123%';`,
      insight: `LIKE 'user123%' becomes the range >= 'user123' AND < 'user124' on the index. That rewrite needs byte-order comparisons, which is what text_pattern_ops (or the C collation) gives.` },
    { kind: 'try', title: 'Phone numbers: normalize once', short: 'Phones',
      scene: data(`SELECT phone, regexp_replace(phone, '\\D', '', 'g') AS digits FROM patients WHERE id <= 5`, 'Stored vs normalized'),
      text: `<p>People type phone numbers in every format. Index the digits only, and normalize the search input the same way before comparing.</p>`,
      sql: `CREATE INDEX p_phone_digits ON patients ((regexp_replace(phone, '\\D', '', 'g')));
ANALYZE patients;
SELECT id, phone FROM patients WHERE regexp_replace(phone, '\\D', '', 'g') = regexp_replace('+1 555-242-4242', '\\D', '', 'g');` },
    { kind: 'try', title: 'Full-text search over notes', short: 'Full text',
      scene: data(`SELECT to_tsvector('english', 'Patients were consenting to the forms') AS tsvector, websearch_to_tsquery('english', 'consent form -withdrawn') AS tsquery`, 'Stemming: consenting → consent, forms → form'),
      text: `<p>Full-text search matches words, not characters: "consenting" finds "consent". Store the tsvector in a generated column and index it with GIN.</p>`,
      sql: `CREATE TABLE visit_notes (id int, body text, doc tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED);
INSERT INTO visit_notes (id, body) SELECT g, (ARRAY['Consent form signed at baseline', 'Patient withdrew consent', 'Follow-up visit, no issues', 'Forms missing, call again'])[1 + g % 4] || ' #' || g FROM generate_series(1, 4000) g;
CREATE INDEX notes_doc ON visit_notes USING gin (doc);
SELECT id, body, ts_rank(doc, q) AS rank FROM visit_notes, websearch_to_tsquery('english', 'consent forms') q WHERE doc @@ q ORDER BY rank DESC, id LIMIT 5;`,
      insight: `Full-text search is for words in prose. For names, ids and emails, where users type fragments, trigrams fit better.` },
    { kind: 'try', title: 'Why searches need at least 3 characters', short: 'Minimum length',
      scene: { type: 'plan', caption: 'A 2-character search: no usable trigram, so every row is checked.' },
      text: `<p>show_trgm('ra') gives only padded trigrams like "  r" and " ra". They are true only at the start of a word, but <code>%ra%</code> may match in the middle, so the search has no trigram it can use and Postgres reads everything. <code>%ravi%</code> has two (rav and avi), so the index finds a few candidates. Compare the two plans.</p>`,
      sql: `SELECT show_trgm('ra') AS two_chars, show_trgm('ravi') AS four_chars;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT count(*) FROM patients WHERE (first_name || ' ' || last_name) ILIKE '%ravi%';
SELECT count(*) FROM patients WHERE (first_name || ' ' || last_name) ILIKE '%ra%';`,
      insight: `Make the API reject searches shorter than 3 characters, or fall back to a prefix search on a B-tree for 1 or 2 characters.` },
    check([
      { q: 'Which index serves WHERE name ILIKE \'%kri%\'?', o: ['B-tree on name', 'GIN on name gin_trgm_ops', 'Hash', 'BRIN'], a: 1, why: 'Only trigram indexes handle wildcards at the start.' },
      { q: 'You need "closest 5 names to what the user typed". Which index type?', o: ['GIN trigram', 'GiST trigram, ordered by <->', 'B-tree', 'Full-text GIN'], a: 1, why: 'GiST supports nearest-neighbour ordering by distance.' },
      { q: 'Why normalize phone numbers in both the index and the query?', o: ['To save space', 'The index only helps when the query computes exactly the same expression', 'Postgres needs digits', 'For sorting'], a: 1, why: 'An expression index matches only an identical expression.' },
    ]),
    teach('Design a patient search box that accepts a name fragment, an email or a phone number: which indexes you\'d create, how you\'d normalize input, and why you\'d require 3 characters.'),
  ]
},
{
  id: 'm21', n: '21', phase: 4, title: 'Index maintenance and optimization', mins: 30,
  sub: 'Building and rebuilding indexes without downtime, bloat, GIN pending lists, and deciding which indexes earn their keep.',
  learn: ['CREATE INDEX CONCURRENTLY', 'DROP INDEX CONCURRENTLY', 'REINDEX', 'REINDEX CONCURRENTLY', 'Index fillfactor', 'Index bloat', 'GIN pending lists', 'GIN fastupdate', 'Unused index identification', 'Index size monitoring', 'Hypothetical indexes with HypoPG', 'Index benchmarking', 'Read benefit vs write overhead'],
  setup: trial({ patients: 20000, profiles: true }) + `
CREATE INDEX patients_status_idx ON patients (status);
CREATE INDEX patients_created_idx ON patients (created_at);
CREATE INDEX patients_unused_idx ON patients (phone);`,
  steps: [
    topics([
      ['CREATE INDEX CONCURRENTLY', 'Builds an index while writes continue. It takes longer (two table scans), can\'t run inside a transaction, and leaves an INVALID index behind if it fails, which you must drop and retry.'],
      ['DROP INDEX CONCURRENTLY', 'Drops an index without blocking reads and writes on the table. Plain DROP INDEX takes an ACCESS EXCLUSIVE lock on the table.'],
      ['REINDEX', 'Rebuilds an index from scratch, compact again. It blocks writes to the table (and reads that would use that index) while it runs.'],
      ['REINDEX CONCURRENTLY', 'PG 12+: builds a new copy alongside, then swaps it in. Writes continue. The safe way to fix a bloated or corrupt index in production.'],
      ['Index fillfactor', 'B-tree leaves are filled to 90 % on build, leaving room for inserts in the middle. Lower it for indexes on keys that get many middle inserts, raise it to 100 for read-only data.'],
      ['Index bloat', 'Space in an index that holds no live entries: half-empty pages after splits and deletes. VACUUM frees dead entries but rarely merges pages, so indexes stay big until rebuilt.'],
      ['GIN pending list', 'With fastupdate on (the default), new GIN entries go into an unsorted pending list first and are merged into the main index later, in bulk. Inserts are faster; searches must also scan the list.'],
      ['GIN fastupdate', 'Turn it off to keep search speed steady at the cost of slower inserts, or keep it and control gin_pending_list_limit (default 4 MB). gin_clean_pending_list() merges on demand.'],
      ['Unused indexes', 'pg_stat_user_indexes.idx_scan counts scans since the last stats reset. Zero over weeks (on the primary and every replica) means the index costs writes and speeds up nothing. Keep unique indexes: they enforce a rule even if no query scans them.'],
      ['Index size monitoring', 'pg_relation_size(index) and pg_indexes_size(table). Watch the ratio of index size to table size over time.'],
      ['HypoPG', 'An extension that creates hypothetical indexes the planner pretends exist, so EXPLAIN shows whether an index would be used before you build it. Not available in this page; available on many self-managed servers. Check whether your Aurora version supports it.'],
      ['Index benchmarking', 'Measure the queries an index is for, before and after, with realistic data and warm cache, and measure the write path too.'],
      ['Read benefit vs write cost', 'An index that speeds up one daily report by 2 seconds but slows every insert by 5 % on a hot table may not be worth it. Count both sides.'],
    ], data(`SELECT indexrelname AS index, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size FROM pg_stat_user_indexes WHERE schemaname = current_schema() AND relname = 'patients' ORDER BY 1`, 'Indexes on patients, and how often each was used')),
    { kind: 'try', title: 'Build and drop without blocking', short: 'CONCURRENTLY',
      scene: data(`SELECT indexrelid::regclass AS index, indisvalid, indisready FROM pg_index WHERE indrelid = 'patients'::regclass ORDER BY 1`, 'Index state flags'),
      text: `<p>Each of these runs as its own statement, outside a transaction block. On a real server they let writes continue. Check that the index ended up valid: a failed concurrent build leaves indisvalid = false.</p>`,
      sql: `CREATE INDEX CONCURRENTLY patients_email_idx ON patients (email);
REINDEX INDEX CONCURRENTLY patients_email_idx;
DROP INDEX CONCURRENTLY patients_unused_idx;
SELECT indexrelid::regclass AS index, indisvalid FROM pg_index WHERE indrelid = 'patients'::regclass AND NOT indisvalid;`,
      insight: `After a failed CREATE INDEX CONCURRENTLY, the INVALID index still slows writes. Find them with WHERE NOT indisvalid and drop them (concurrently).` },
    { kind: 'try', title: 'Bloat an index, then rebuild it', short: 'Index bloat',
      scene: data(`SELECT pg_size_pretty(pg_relation_size('patients_created_idx')) AS created_idx_size`, 'Index size now'),
      text: `<p>Updating created_at on every row adds a new entry for each (not HOT, since the column is indexed). VACUUM removes the old entries but leaves the pages. REINDEX packs them again.</p>`,
      sql: `SELECT pg_relation_size('patients_created_idx') AS before_updates;
UPDATE patients SET created_at = created_at + interval '1 second';
UPDATE patients SET created_at = created_at + interval '1 second';
VACUUM patients;
SELECT pg_relation_size('patients_created_idx') AS after_vacuum;
REINDEX INDEX patients_created_idx;
SELECT pg_relation_size('patients_created_idx') AS after_reindex;` },
    { kind: 'try', title: 'GIN pending lists', short: 'GIN pending list',
      scene: data(`SELECT * FROM gin_metapage_info(get_raw_page('prof_gin', 0))`, 'The GIN metapage: n_pending_pages and n_pending_tuples'),
      text: `<p>New rows' JSONB keys wait in the pending list until VACUUM, autoanalyze or gin_clean_pending_list() merges them. A search must scan that list too, so a long list slows searches.</p>`,
      sql: `CREATE INDEX IF NOT EXISTS prof_gin ON patients USING gin (profile) WITH (fastupdate = on);
INSERT INTO patients (id, site_id, study_id, first_name, last_name, status, created_at, profile)
SELECT 100000 + g, 1, 1, 'New', 'Patient', 'screening', now(), jsonb_build_object('lang', 'en', 'tag' || g, true) FROM generate_series(1, 300) g;
SELECT n_pending_pages, n_pending_tuples FROM gin_metapage_info(get_raw_page('prof_gin', 0));
SELECT gin_clean_pending_list('prof_gin') AS pages_merged;
SELECT n_pending_pages, n_pending_tuples FROM gin_metapage_info(get_raw_page('prof_gin', 0));` },
    { kind: 'try', title: 'Which indexes earn their keep', short: 'Unused indexes',
      scene: data(`SELECT s.indexrelname AS index, s.idx_scan, pg_size_pretty(pg_relation_size(s.indexrelid)) AS size, i.indisunique AS unique FROM pg_stat_user_indexes s JOIN pg_index i USING (indexrelid) WHERE s.schemaname = current_schema() AND s.relname = 'patients' ORDER BY s.idx_scan, pg_relation_size(s.indexrelid) DESC`, 'Least used first'),
      text: `<p>Run a few queries, then list indexes by use. Unused, non-unique indexes are drop candidates. Then measure with bench() what an index gains on reads, and what three indexes cost when you insert 1,000 rows.</p>`,
      sql: `SELECT count(*) FROM patients WHERE status = 'screening';
SELECT count(*) FROM patients WHERE email = 'user7@example.org';
SELECT pg_stat_force_next_flush();
SELECT 'with index' AS case_, median_ms, p95_ms FROM bench($$SELECT * FROM patients WHERE email = 'user4242@outlook.com'$$, 30, 20);
SELECT 'without (seq scan)' AS case_, median_ms, p95_ms FROM bench($$SELECT * FROM patients WHERE email || '' = 'user4242@outlook.com'$$, 10, 2);
CREATE TABLE w_plain (LIKE patients);
CREATE TABLE w_indexed (LIKE patients);
CREATE INDEX ON w_indexed (email); CREATE INDEX ON w_indexed (status); CREATE INDEX ON w_indexed (created_at);
SELECT 'insert, no indexes' AS case_, median_ms, p95_ms FROM bench($$INSERT INTO w_plain SELECT * FROM patients WHERE id <= 1000$$, 10);
SELECT 'insert, 3 indexes' AS case_, median_ms, p95_ms FROM bench($$INSERT INTO w_indexed SELECT * FROM patients WHERE id <= 1000$$, 10);`,
      insight: `Reset counters with pg_stat_reset() only on purpose; idx_scan counts since the last reset (pg_stat_database.stats_reset). And an index unused on the primary may be busy on a read replica: check each node.` },
    check([
      { q: 'CREATE INDEX CONCURRENTLY failed halfway. What is left?', o: ['Nothing', 'An INVALID index that still costs writes; drop it and retry', 'A corrupt table', 'A valid partial index'], a: 1, why: 'Check pg_index.indisvalid.' },
      { q: 'An index grew from 200 MB to 1 GB after heavy updates; VACUUM didn\'t shrink it. Safest fix in production?', o: ['VACUUM FULL', 'REINDEX INDEX CONCURRENTLY', 'DROP and CREATE', 'Restart'], a: 1, why: 'It rebuilds compactly without blocking writes.' },
      { q: 'idx_scan = 0 for an index. Before dropping it, check…', o: ['Nothing else', 'That it doesn\'t back a constraint, that stats weren\'t just reset, and that replicas don\'t use it', 'Its fillfactor', 'Its name'], a: 1, why: 'Counters are per node and since reset; unique indexes enforce rules even if never scanned.' },
    ]),
    teach('Write the runbook you\'d give a teammate for "this index is bloated and that one looks unused": the queries you\'d run, the commands you\'d use, and what could go wrong.'),
  ]
},
];
