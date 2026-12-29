// Course content. Each lesson runs in its own schema (l1, l2, ...), so tables never clash.
// Step kinds: concept, try, check, teach. scene = what the stage draws for that step.

export const LESSONS = [
{
  id: 'l1', n: 1, title: 'Where a table lives', mins: 12,
  sub: 'Every table is a set of ordinary files, made of 8 KB pages.',
  learn: ['Which file holds a table', 'OID and relfilenode', 'Why files are made of 8 KB pages', 'Segments and forks', 'Why TRUNCATE makes a new file'],
  setup: `CREATE TABLE people (id int, name text);`,
  steps: [
    { kind: 'concept', title: 'A table is just files', short: 'Just files',
      scene: { type: 'files', rel: 'people' },
      text: `<p>Every table in Postgres is one or more ordinary files in a folder. There is no hidden storage engine underneath: just files, and rules for what goes inside them.</p>
<p>A running server and its folder together are a <b>cluster</b>. The folder is the <b>data directory</b>, often called <code>PGDATA</code>. Inside it, <code>base/</code> holds one folder per database, named by the database's <b>OID</b>, and each table is a file named by its <b>relfilenode</b>.</p>`,
      sql: `SELECT current_setting('data_directory') AS data_directory,
       pg_relation_filepath('people') AS file;`,
      note: `This Postgres runs inside your browser, so its data directory is a folder in memory. On a real server it would be something like /var/lib/postgresql/data.` },
    { kind: 'try', title: 'One tiny row, one whole page', short: 'One row',
      scene: { type: 'files', rel: 'people' },
      text: `<p>The new table's file is empty: 0 bytes. Insert one row of about 9 bytes and check the size again. Guess first.</p>
<p>Postgres never stores single rows in a file. It stores <b>pages</b> (also called <b>blocks</b>) of exactly 8192 bytes, so the first row costs a whole page.</p>`,
      sql: `SELECT pg_relation_size('people') AS bytes_before;
INSERT INTO people VALUES (1, 'Asha');
SELECT pg_relation_size('people') AS bytes_after;
SELECT ctid, * FROM people;`,
      insight: `<b>ctid</b> is the row's physical address: (page, item). (0,1) means the first item on page 0.` },
    { kind: 'try', title: 'Fill some pages', short: 'Fill pages',
      scene: { type: 'files', rel: 'people' },
      text: `<p>Add 999 more rows and watch the file grow page by page on the left. Then look at where the last rows landed.</p>
<p>If row 1000 sits at (5,75), pages 0 to 4 each hold 185 rows: 5 × 185 + 75 = 1000. Lesson 2 explains exactly why 185.</p>`,
      sql: `INSERT INTO people SELECT g, 'person ' || g FROM generate_series(2, 1000) g;
SELECT pg_relation_size('people') / 8192 AS pages;
SELECT ctid, * FROM people ORDER BY id DESC LIMIT 3;` },
    { kind: 'try', title: 'Segments and forks', short: 'Forks',
      scene: { type: 'files', rel: 'people', hl: 'forks' },
      text: `<p>No file grows past 1 GB. After that Postgres starts a new <b>segment</b>: <code>16385</code>, then <code>16385.1</code>, then <code>16385.2</code>. One segment holds 131,072 pages.</p>
<p>A table also has side files called <b>forks</b>: the <b>free space map</b> (<code>_fsm</code>), which says roughly how full each page is, and the <b>visibility map</b> (<code>_vm</code>), which VACUUM writes. Version 16 made it only at VACUUM; newer versions can start it during big inserts, so it may already be here.</p>`,
      sql: `SELECT pg_relation_size('people', 'fsm') AS fsm, pg_relation_size('people', 'vm') AS vm;
VACUUM people;
SELECT pg_relation_size('people', 'fsm') AS fsm, pg_relation_size('people', 'vm') AS vm;` },
    { kind: 'try', title: 'TRUNCATE makes a new file', short: 'TRUNCATE',
      scene: { type: 'files', rel: 'people' },
      text: `<p>The <b>OID</b> names the table forever. The <b>relfilenode</b> names its current file, and it changes whenever Postgres rewrites the whole table: <code>TRUNCATE</code>, <code>VACUUM FULL</code>, <code>CLUSTER</code>.</p>
<p>Why a new file? The rewrite goes into a fresh file while the old one stays whole. At commit the catalog switches names in one step, so a crash or a rollback halfway leaves nothing to repair.</p>`,
      sql: `SELECT oid, relfilenode FROM pg_class WHERE oid = 'people'::regclass;
TRUNCATE people;
SELECT oid, relfilenode, pg_relation_filepath(oid) FROM pg_class WHERE oid = 'people'::regclass;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'files', rel: 'people' },
      qs: [
        { q: 'A table\'s main fork is exactly 2 GB and its relfilenode is 16385. Which files hold it?', o: ['16385 only', '16385 and 16385.1', '16385.1 and 16385.2', '16385_fsm and 16385_vm'], a: 1, why: 'Two 1 GB segments: 16385 and 16385.1.' },
        { q: 'A row has ctid (131072, 3). Where does its page start?', o: ['File 16385 at byte 131072', 'File 16385.1 at byte 0', 'File 16385 at byte 3', 'File 16385.1 at byte 3'], a: 1, why: 'Page 131072 is the first page of the second segment.' },
        { q: 'Why does a table with one 9-byte row use 8192 bytes?', o: ['Postgres pads every row to 8 KB', 'Files are made of whole 8 KB pages', 'The free space map takes the rest', 'It reserves room for the index'], a: 1, why: 'The page is the unit of storage. The rest of the page waits for more rows.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'files', rel: 'people' },
      prompt: 'In 3 or 4 sentences, as if to a colleague who only knows SQL: what is the file base/16384/16385, what is inside it, and what happens to it when you run TRUNCATE?' }
  ]
},
{
  id: 'l2', n: 2, title: 'Inside one 8 KB page', mins: 15,
  sub: 'A header, line pointers growing right, tuples growing left, free space between.',
  learn: ['The parts of a page', 'The 24-byte page header', 'Line pointers', 'MAXALIGN, and the 185-row puzzle'],
  setup: `CREATE TABLE people (id int, name text);
INSERT INTO people SELECT g, 'person ' || g FROM generate_series(1, 1000) g;`,
  steps: [
    { kind: 'concept', title: 'The shape of a page', short: 'Shape',
      scene: { type: 'page', rel: 'people', blk: 0 },
      text: `<p>The picture is page 0 of the table, drawn byte by byte: 8192 squares, 128 to a row. Hover any square to see what it is.</p>
<p>Every heap page has the same layout. The <b>page header</b> takes the first 24 bytes. The <b>line pointer</b> array grows to the right after it, 4 bytes per row. <b>Tuples</b> (the row data) are written from the end of the page and grow to the left. The gap between them is the <b>free space</b>.</p>`,
      sql: `SELECT lower, upper, upper - lower AS free_bytes, special, pagesize
FROM page_header(get_raw_page('people', 0));`,
      insight: `<code>pd_lower</code> is where free space starts and <code>pd_upper</code> is where it ends. The page is full when a new line pointer and a new tuple no longer fit between them.` },
    { kind: 'try', title: 'The 24-byte header', short: 'Header',
      scene: { type: 'page', rel: 'people', blk: 0, hl: 'header' },
      text: `<p>The header holds 8 fields: <code>pd_lsn</code> (8 bytes, the WAL position of the last change), <code>pd_checksum</code> (2), <code>pd_flags</code> (2), <code>pd_lower</code> (2), <code>pd_upper</code> (2), <code>pd_special</code> (2), <code>pd_pagesize_version</code> (2) and <code>pd_prune_xid</code> (4).</p>
<p>Numbers are stored lowest byte first. So <code>pd_lower</code> = 764 appears as the bytes <code>fc 02</code>, because 0x02fc = 764. Click the header in the picture to decode it.</p>`,
      sql: `SELECT lsn, checksum, flags, lower, upper, special, pagesize, version
FROM page_header(get_raw_page('people', 0));
SELECT encode(substr(get_raw_page('people', 0), 1, 24), 'hex') AS first_24_bytes;`,
      insight: `This browser's Postgres has data checksums on (the default from version 18). The field stays 0 until the page is first written out, which Lesson 9 shows.` },
    { kind: 'try', title: 'Line pointers', short: 'Pointers',
      scene: { type: 'page', rel: 'people', blk: 0, hl: 'lp' },
      text: `<p>Each <b>line pointer</b> is 4 bytes packed into three fields: <code>lp_off</code> (15 bits, where the tuple starts), <code>lp_flags</code> (2 bits: 0 unused, 1 normal, 2 redirect, 3 dead) and <code>lp_len</code> (15 bits, its length).</p>
<p>The item number in a ctid is the position in this array. Because indexes point at the line pointer and not the bytes, Postgres can move a tuple inside its page and only update <code>lp_off</code>.</p>`,
      sql: `SELECT lp, lp_off, lp_flags, lp_len FROM heap_page_items(get_raw_page('people', 0)) LIMIT 5;
SELECT lp, lp_off, lp_flags, lp_len FROM heap_page_items(get_raw_page('people', 0)) ORDER BY lp DESC LIMIT 3;` },
    { kind: 'concept', title: 'MAXALIGN and the 185-row puzzle', short: '185 rows',
      scene: { type: 'page', rel: 'people', blk: 0, hl: 'tuples' },
      text: `<p>Tuples start on 8-byte boundaries on 64-bit machines, called <b>MAXALIGN</b>. A 37-byte tuple still takes 40 bytes; the extra 3 are padding (the paler squares between tuples).</p>
<p>Here every tuple takes 40 bytes plus a 4-byte line pointer, 44 in all. (8192 − 24) / 44 = 185.6, so 185 rows fit and 28 bytes are left: too few for one more.</p>`,
      sql: `SELECT lp, lp_off, lp_len, lp_off - lead(lp_off) OVER (ORDER BY lp) AS bytes_used
FROM heap_page_items(get_raw_page('people', 0)) LIMIT 4;` },
    { kind: 'try', title: 'A page that isn\'t full', short: 'Page 5',
      scene: { type: 'page', rel: 'people', blk: 5 },
      text: `<p>Page 5 holds only the last 75 rows. Its free space is the big gap in the middle. The next INSERT into this table lands here, because the free space map says it has room.</p>
<p>Use the page arrows above the picture to walk through all 6 pages.</p>`,
      sql: `SELECT lower, upper, upper - lower AS free_bytes FROM page_header(get_raw_page('people', 5));
INSERT INTO people VALUES (1001, 'newcomer');
SELECT ctid, * FROM people WHERE id = 1001;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'page', rel: 'people', blk: 0 },
      qs: [
        { q: 'A page has pd_lower = 104. How many line pointers does it have?', o: ['20', '26', '104', '80'], a: 0, why: '(104 − 24) / 4 = 20.' },
        { q: 'A tuple is 50 bytes long. How much of the page does it really use, line pointer included?', o: ['50', '54', '56', '60'], a: 3, why: '50 rounds up to 56 with MAXALIGN, plus 4 bytes of line pointer.' },
        { q: 'Why can a tuple move inside its page without breaking an index?', o: ['Indexes store the byte offset', 'Indexes store the line pointer number, not the offset', 'Indexes are rebuilt on every move', 'Tuples never move'], a: 1, why: 'Only lp_off changes; the ctid stays the same.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'page', rel: 'people', blk: 0 },
      prompt: 'Draw an 8 KB page on paper from memory: header, line pointers, free space, tuples, pd_lower and pd_upper. Then write two sentences explaining why page 0 held 185 rows.' }
  ]
},
{
  id: 'l3', n: 3, title: 'The row on disk', mins: 15,
  sub: 'A 23-byte header, a null bitmap, padding, then your columns.',
  learn: ['The tuple header fields', 'Infomask flags and hint bits', 'The null bitmap', 'How values and padding are stored'],
  setup: `CREATE TABLE people (id int, name text);
INSERT INTO people VALUES (1, 'Asha');
INSERT INTO people VALUES (2, NULL);
CREATE TABLE padded (a bool, b bigint, c bool, d bigint);
CREATE TABLE packed (b bigint, d bigint, a bool, c bool);
INSERT INTO padded VALUES (true, 1, true, 2);
INSERT INTO packed VALUES (1, 2, true, true);`,
  steps: [
    { kind: 'concept', title: 'Header, then data', short: 'Header',
      scene: { type: 'tuple', rel: 'people', lp: 1 },
      text: `<p>A stored row is a <b>tuple</b>. It starts with a fixed <b>tuple header</b>: <code>t_xmin</code> (who inserted it), <code>t_xmax</code> (who deleted, replaced or locked it), <code>t_cid</code>, <code>t_ctid</code> (its address, or its newer version's), <code>t_infomask2</code>, <code>t_infomask</code> and <code>t_hoff</code> (where the data starts).</p>
<p>That is 23 bytes, rounded to 24 for alignment. Every row pays it. The strip on the left is row 1, byte by byte: 24 header bytes, then id = 1 as <code>01 00 00 00</code>, then "Asha".</p>`,
      sql: `SELECT lp, lp_len, t_xmin, t_xmax, t_ctid, t_infomask2, t_infomask, t_hoff, t_bits, t_data
FROM heap_page_items(get_raw_page('people', 0));`,
      insight: `"Asha" is stored as <code>0b 41 73 68 61</code>. The <code>0b</code> is a 1-byte length header: (5 × 2) + 1 = 11. Short text values get this compact <b>varlena</b> header.` },
    { kind: 'try', title: 'The null bitmap', short: 'Nulls',
      scene: { type: 'tuple', rel: 'people', lp: 2 },
      text: `<p>Row 2 has a null name. Its tuple carries a <b>null bitmap</b>, 1 bit per column: 1 means "has a value", 0 means null. With up to 8 columns it fits in the 24th header byte, so it costs nothing.</p>
<p>The null column takes no data bytes at all: row 2 is only 28 bytes, 24 of header and 4 for the id.</p>`,
      sql: `SELECT lp, lp_len, t_hoff, t_bits, t_data FROM heap_page_items(get_raw_page('people', 0));` },
    { kind: 'try', title: 'Flags and hint bits', short: 'Hint bits',
      scene: { type: 'tuple', rel: 'people', lp: 1 },
      text: `<p><code>t_infomask</code> packs yes-or-no facts into 16 bits: has nulls, has variable-width columns, and <b>hint bits</b> saying whether the inserting and deleting transactions committed.</p>
<p>A brand-new tuple doesn't know yet whether its transaction committed. The first query that reads it looks the answer up in <code>pg_xact</code> and sets <code>HEAP_XMIN_COMMITTED</code> on the page. Run this and watch that flag appear in the second result.</p>`,
      sql: `SELECT lp, raw_flags FROM heap_page_items(get_raw_page('people', 0)),
  LATERAL heap_tuple_infomask_flags(t_infomask, t_infomask2);
SELECT * FROM people;
SELECT lp, raw_flags FROM heap_page_items(get_raw_page('people', 0)),
  LATERAL heap_tuple_infomask_flags(t_infomask, t_infomask2);`,
      insight: `So a plain SELECT can change a page. Lesson 6 shows the cost of that.` },
    { kind: 'try', title: 'Column order changes row size', short: 'Padding',
      scene: { type: 'tuple', rels: ['padded', 'packed'], lp: 1 },
      text: `<p>Each type has an <b>alignment</b>: bool none, int 4 bytes, bigint 8. Before each column Postgres adds padding until the offset is a multiple of that alignment.</p>
<p>Same four columns, two orders. <code>(bool, bigint, bool, bigint)</code> wastes 14 bytes of padding; <code>(bigint, bigint, bool, bool)</code> wastes none. The usual rule: 8-byte columns first, then 4, 2, 1 and variable-width.</p>`,
      sql: `SELECT 'padded' AS t, lp_len FROM heap_page_items(get_raw_page('padded', 0))
UNION ALL
SELECT 'packed', lp_len FROM heap_page_items(get_raw_page('packed', 0));
SELECT attname, typname, typlen, typalign FROM pg_attribute a
JOIN pg_type t ON t.oid = a.atttypid
WHERE attrelid = 'padded'::regclass AND attnum > 0 ORDER BY attnum;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'tuple', rel: 'people', lp: 1 },
      qs: [
        { q: 'Columns (id bigint, created_at timestamptz, active bool), no nulls. How long is the tuple before its own MAXALIGN?', o: ['17', '24', '41', '48'], a: 2, why: '24 header + 8 + 8 + 1 = 41, which then takes 48 bytes of the page.' },
        { q: 'Why does a null text value take less room than an empty string?', o: ['Nulls are compressed', 'A null is one bit in the bitmap; an empty string still has a 1-byte header', 'Empty strings are padded to 8 bytes', 'They take the same room'], a: 1, why: 'The empty string stores its 1-byte varlena header.' },
        { q: 'What sets HEAP_XMIN_COMMITTED on a tuple?', o: ['The INSERT itself', 'The COMMIT', 'The first reader after the commit', 'Only VACUUM'], a: 2, why: 'The first reader checks pg_xact and caches the answer as a hint bit.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'tuple', rel: 'people', lp: 1 },
      prompt: 'Using the byte strip for row 1, explain each group of bytes to an imaginary student in under two minutes. Write it down as you would say it.' }
  ]
},
{
  id: 'l4', n: 4, title: 'MVCC on disk', mins: 18,
  sub: 'UPDATE never overwrites. It writes a new version and marks the old one.',
  learn: ['How INSERT, UPDATE and DELETE look on a page', 'Snapshots and visibility', 'What VACUUM removes', 'HOT updates and freezing'],
  setup: `CREATE TABLE acct (id int PRIMARY KEY, balance int) WITH (autovacuum_enabled = off);
INSERT INTO acct VALUES (1, 100);
INSERT INTO acct VALUES (2, 200);`,
  steps: [
    { kind: 'concept', title: 'Many versions, one row', short: 'Versions',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Postgres uses <b>MVCC</b> (multi-version concurrency control): a change doesn't overwrite data, it writes a new <b>row version</b>. Readers never block writers, because the old version is still there for anyone who needs it.</p>
<p>The cards on the left are the tuples on page 0 of <code>acct</code>. Each shows <code>t_xmin</code> (who inserted it) and <code>t_xmax</code> (who ended it). Right now both rows are live.</p>`,
      sql: `SELECT lp, lp_flags, t_xmin, t_xmax, t_ctid FROM heap_page_items(get_raw_page('acct', 0));
SELECT pg_current_xact_id();` },
    { kind: 'try', title: 'UPDATE writes a new tuple', short: 'UPDATE',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Update row 1. The table still shows two rows, but the page now holds three tuples. The old version got <code>t_xmax</code> set to your transaction, and its <code>t_ctid</code> now points to the new version.</p>
<p>Only <code>balance</code> changed, and it isn't indexed, so this is a <b>HOT update</b> (heap-only tuple): the index still points at the old line pointer and readers follow the chain.</p>`,
      sql: `UPDATE acct SET balance = 150 WHERE id = 1;
SELECT ctid, xmin, xmax, * FROM acct;
SELECT lp, t_xmin, t_xmax, t_ctid, t_infomask2 FROM heap_page_items(get_raw_page('acct', 0));` },
    { kind: 'try', title: 'DELETE only sets xmax', short: 'DELETE',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Delete row 2. Nothing is removed: its tuple just gets a <code>t_xmax</code>. A query decides what it can see by comparing <code>t_xmin</code> and <code>t_xmax</code> with its <b>snapshot</b>, a note of which transactions were finished and which were still running when it started.</p>
<p>The visibility map now says this page is not "all visible": some snapshots must not see some of its tuples.</p>`,
      sql: `DELETE FROM acct WHERE id = 2;
SELECT lp, t_xmin, t_xmax, t_ctid FROM heap_page_items(get_raw_page('acct', 0));
SELECT * FROM pg_visibility_map('acct');` },
    { kind: 'try', title: 'VACUUM cleans the page', short: 'VACUUM',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Once no transaction can see an old version, it is a <b>dead tuple</b>. <b>VACUUM</b> frees it. Watch what happens to each line pointer: the deleted row's becomes <b>unused</b> (free to reuse), and the start of the HOT chain becomes a <b>redirect</b> to the live version, because the index still points there.</p>
<p>Plain VACUUM doesn't shrink the file; it makes the space reusable. <code>VACUUM FULL</code> rewrites the table into a new file.</p>`,
      sql: `VACUUM acct;
SELECT lp, lp_flags, lp_off, lp_len, t_xmin, t_xmax, t_ctid FROM heap_page_items(get_raw_page('acct', 0));
SELECT * FROM pg_visibility_map('acct');` },
    { kind: 'try', title: 'Follow a HOT chain', short: 'HOT chain',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Start fresh and update one row twice. The index has one entry, still pointing at item 1. A lookup lands there and walks item 1 → 2 → 3 through <code>t_ctid</code>. No index entries were added.</p>
<p>HOT needs two things: no indexed column changed (columns that only a BRIN index uses don't count, from version 16), and the new version fits on the same page. A lower <b>fillfactor</b> leaves room for it.</p>`,
      sql: `TRUNCATE acct;
INSERT INTO acct VALUES (1, 100);
UPDATE acct SET balance = balance + 1 WHERE id = 1;
UPDATE acct SET balance = balance + 1 WHERE id = 1;
SELECT itemoffset, ctid FROM bt_page_items('acct_pkey', 1);` },
    { kind: 'try', title: 'Freezing', short: 'Freeze',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Transaction IDs are 32 bits and wrap around after about 4 billion. A tuple untouched for 2 billion transactions would seem to come from the future and vanish. So VACUUM <b>freezes</b> old tuples: it marks them visible to everyone forever by setting both <code>XMIN_COMMITTED</code> and <code>XMIN_INVALID</code>.</p>
<p>The first VACUUM cleans up the HOT chain; the second freezes. When every tuple on a page is frozen, the visibility map's "all frozen" bit is set and later passes skip the page.</p>`,
      sql: `VACUUM acct;
VACUUM (FREEZE) acct;
SELECT lp, raw_flags FROM heap_page_items(get_raw_page('acct', 0)),
  LATERAL heap_tuple_infomask_flags(t_infomask, t_infomask2);
SELECT * FROM pg_visibility_map('acct');` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      qs: [
        { q: 'A table\'s pages are all full. You run UPDATE t SET flag = true on all 1 million rows in one statement. Roughly how big is the table afterwards?', o: ['The same size', 'About twice the size', 'Half the size', 'It depends only on the index'], a: 1, why: 'Every row got a new version, and the old versions stay until VACUUM.' },
        { q: 'Why can\'t an update to a column with a B-tree index be HOT?', o: ['HOT only works on small rows', 'The index needs a new entry for the new value', 'HOT is only for DELETE', 'Indexed columns are stored elsewhere'], a: 1, why: 'The index must find the row by its new value.' },
        { q: 'After a plain VACUUM, what does a deleted row\'s line pointer become?', o: ['Redirect', 'Dead forever', 'Unused, free to reuse', 'It is removed and the others shift'], a: 2, why: 'Its index entries are removed first, then the slot is marked unused.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      prompt: 'In under 150 words: why is UPDATE "really an INSERT plus a DELETE" in Postgres, and what does that mean for table size and for VACUUM? Use the cards on this page as your example.' }
  ]
},
{
  id: 'l5', n: 5, title: 'TOAST', mins: 12,
  sub: 'When a value is too big for the page, it is compressed or moved out of line.',
  learn: ['The 2 KB threshold', 'The TOAST table and its chunks', 'Storage strategies', 'Reading a TOAST pointer'],
  setup: `CREATE TABLE docs (id int, body text);`,
  steps: [
    { kind: 'concept', title: 'Too big for the page', short: 'The problem',
      scene: { type: 'toast', rel: 'docs' },
      text: `<p>A tuple can't span pages, yet a text value can be up to 1 GB. When a tuple would be larger than about 2 KB, Postgres works on its largest values until it fits: first it <b>compresses</b> them in place, then, if needed, it moves them <b>out of line</b> into a separate <b>TOAST table</b>, leaving an 18-byte <b>TOAST pointer</b> in the row.</p>
<p>Every table with a column that might need it gets its own TOAST table in the <code>pg_toast</code> schema.</p>`,
      sql: `SELECT reltoastrelid::regclass AS toast_table FROM pg_class WHERE oid = 'docs'::regclass;
SELECT attname, attstorage, attcompression FROM pg_attribute
WHERE attrelid = 'docs'::regclass AND attnum > 0;` },
    { kind: 'try', title: 'Three sizes of value', short: 'Three sizes',
      scene: { type: 'toast', rel: 'docs' },
      text: `<p>Insert a short value, a long one that compresses well, and a long one that doesn't (md5 output looks random). Guess which row will be biggest on the heap page.</p>
<p>The value that doesn't compress ends up with the smallest row: only its pointer stays on the page.</p>`,
      sql: `INSERT INTO docs VALUES (1, repeat('a', 100));
INSERT INTO docs VALUES (2, repeat('a', 10000));
INSERT INTO docs SELECT 3, string_agg(md5(g::text), '') FROM generate_series(1, 300) AS g;
SELECT id, octet_length(body) AS logical_bytes, pg_column_size(body) AS stored_bytes,
       pg_column_compression(body) AS method FROM docs ORDER BY id;
SELECT lp, lp_len FROM heap_page_items(get_raw_page('docs', 0));`,
      insight: `This browser's Postgres compresses with <b>lz4</b>. A normal server uses pglz by default up to version 18, and lz4 from 19. lz4 squeezes a few bytes even from md5 text, but not enough to keep it on the page.` },
    { kind: 'try', title: 'The chunks', short: 'Chunks',
      scene: { type: 'toast', rel: 'docs' },
      text: `<p>An out-of-line value is cut into <b>chunks</b> of 1996 bytes, so four chunk rows fit on a TOAST page. Each chunk row has a <code>chunk_id</code> (one per value), a <code>chunk_seq</code> and the bytes.</p>
<p>A query that doesn't touch the column never reads the chunks. That's why <code>SELECT id FROM docs</code> stays fast even when every body is a megabyte.</p>`,
      sql: `SELECT * FROM toast_chunks('docs');
SELECT pg_relation_size('docs') AS heap_bytes, pg_table_size('docs') - pg_relation_size('docs') AS toast_and_maps_bytes;`,
      note: `toast_chunks() is a small helper this site adds, because the TOAST table's name differs on every server. It just reads that table.` },
    { kind: 'try', title: 'Storage strategies', short: 'Strategies',
      scene: { type: 'toast', rel: 'docs' },
      text: `<p>Each column has a <b>storage strategy</b>: PLAIN (never compress or move), MAIN (compress, move only as a last resort), EXTERNAL (move, never compress) and EXTENDED (both; the default for text, bytea and jsonb).</p>
<p>Switch to EXTERNAL and store the compressible value again. The same 10,000 bytes that row 2 squeezed to a few dozen now take six chunks. EXTERNAL suits data that's already compressed, like images.</p>`,
      sql: `ALTER TABLE docs ALTER COLUMN body SET STORAGE EXTERNAL;
INSERT INTO docs VALUES (4, repeat('a', 10000));
SELECT id, octet_length(body), pg_column_size(body), pg_column_compression(body) FROM docs WHERE id = 4;
SELECT chunk_id, count(*) AS chunks FROM toast_chunks('docs') GROUP BY 1 ORDER BY 1;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'toast', rel: 'docs' },
      qs: [
        { q: 'A jsonb column holds 1.5 KB documents, and the rest of the row is small. Are they toasted?', o: ['Always', 'Usually not: the row stays under about 2 KB', 'Only when indexed', 'Only on UPDATE'], a: 1, why: 'Below the threshold, values stay in the row.' },
        { q: 'How many chunks does a 50,000-byte incompressible value take?', o: ['25', '26', '50', '13'], a: 1, why: '50,000 / 1996 = 25.05, so 25 full chunks and one small one.' },
        { q: 'An UPDATE changes only the id of a row with a toasted body. What happens to the chunks?', o: ['They are copied', 'They are reused through the same pointer', 'They are deleted', 'They are recompressed'], a: 1, why: 'Unchanged toasted values keep their pointer.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'toast', rel: 'docs' },
      prompt: 'In under 120 words: why does the 9,600-byte value in this lesson have the smallest row on the heap page?' }
  ]
},
{
  id: 'l6', n: 6, title: 'Shared buffers', mins: 14,
  sub: 'Queries never touch the files directly. They work on pages cached in memory.',
  learn: ['What shared buffers are', 'Dirty pages and who writes them', 'Why a SELECT can dirty pages', 'The clock sweep'],
  setup: `CREATE TABLE big (id int, pad text);
INSERT INTO big SELECT g, repeat('x', 100) FROM generate_series(1, 100000) g;`,
  steps: [
    { kind: 'concept', title: 'Pages live in memory', short: 'Memory',
      scene: { type: 'buffers', rel: 'big' },
      text: `<p>Queries work on copies of pages held in <b>shared buffers</b>, an array of 8 KB slots shared by every Postgres process. Each square on the left is one buffer. The darker ones hold pages of the table <code>big</code>; the marked ones are <b>dirty</b>: changed in memory, not yet written to the file.</p>
<p>To find a page, Postgres looks up its <b>buffer tag</b> (file and block number). Found is a <b>hit</b>; not found is a <b>read</b>.</p>`,
      sql: `SHOW shared_buffers;
SELECT count(*) AS buffers, count(relfilenode) AS in_use FROM pg_buffercache;` },
    { kind: 'try', title: 'New pages are dirty', short: 'Dirty',
      scene: { type: 'buffers', rel: 'big' },
      text: `<p>The setup inserted 100,000 rows. Count the table's pages in shared buffers, and how many are dirty. The new rows exist only in memory and in the WAL so far.</p>`,
      sql: `SELECT pg_relation_size('big') / 8192 AS table_pages;
SELECT count(*) AS cached, count(*) FILTER (WHERE isdirty) AS dirty
FROM pg_buffercache WHERE relfilenode = pg_relation_filenode('big');` },
    { kind: 'try', title: 'A checkpoint writes them', short: 'CHECKPOINT',
      scene: { type: 'buffers', rel: 'big' },
      text: `<p>Dirty pages reach the file three ways: the <b>checkpointer</b> writes all of them at each checkpoint, the <b>background writer</b> writes some between checkpoints, and a <b>backend</b> writes one itself if it needs a free slot. Force a checkpoint and watch the marks disappear. The pages stay cached, now clean.</p>`,
      sql: `CHECKPOINT;
SELECT count(*) AS cached, count(*) FILTER (WHERE isdirty) AS dirty
FROM pg_buffercache WHERE relfilenode = pg_relation_filenode('big');` },
    { kind: 'try', title: 'A SELECT that writes', short: 'Hint bits',
      scene: { type: 'buffers', rel: 'big' },
      text: `<p>Run the same count twice and compare the <code>Buffers:</code> lines. The first run <b>dirtied</b> every page: it set the hint bits from Lesson 3 on all 100,000 tuples. The second had nothing left to set.</p>
<p>This is why a read-only report after a big load can cause disk writes.</p>`,
      sql: `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT count(*) FROM big;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT count(*) FROM big;` },
    { kind: 'concept', title: 'The clock sweep', short: 'Clock sweep',
      scene: { type: 'buffers', rel: 'big', hl: 'usage' },
      text: `<p>When every slot is full, Postgres evicts one with the <b>clock sweep</b>: a hand moves around the array, lowering each buffer's <b>usage count</b> (0 to 5) by 1, and takes the first one already at 0. Every use raises the count by 1. Busy pages survive; pages read once are gone after a sweep or two.</p>
<p>Big sequential scans use a small <b>ring buffer</b> instead, so they can't wipe out the cache. The shading now shows usage counts.</p>`,
      sql: `UPDATE big SET pad = 'y' WHERE id <= 2000;
SELECT usagecount, count(*) AS buffers, count(*) FILTER (WHERE isdirty) AS dirty
FROM pg_buffercache WHERE relfilenode = pg_relation_filenode('big') GROUP BY 1 ORDER BY 1;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'buffers', rel: 'big' },
      qs: [
        { q: 'A plan shows shared read=50000. About how much data came from outside shared buffers?', o: ['50 MB', 'About 390 MB', '4 GB', '8 MB'], a: 1, why: '50,000 × 8 KB = 400,000 KB.' },
        { q: 'COMMIT returned. Are the changed pages in the data file yet?', o: ['Yes, always', 'Usually not; the WAL makes them safe', 'Only for small tables', 'Only if fsync is off'], a: 1, why: 'The WAL was flushed at commit; pages are written later.' },
        { q: 'Why doesn\'t a huge sequential scan wipe the cache?', o: ['It skips shared buffers', 'It reuses a small ring buffer', 'It runs only at night', 'It uses the OS cache only'], a: 1, why: 'Large scans recycle a few slots of their own.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'buffers', rel: 'big' },
      prompt: 'In under 150 words, describe the life of one page: from the first query that needs it, through being changed, to being written back and later evicted.' }
  ]
},
{
  id: 'l7', n: 7, title: 'The WAL', mins: 16,
  sub: 'How a commit is safe while its pages are still only in memory.',
  learn: ['The write-ahead rule', 'LSNs and WAL segments', 'WAL records and full-page images', 'Checkpoints and crash recovery'],
  setup: `CREATE TABLE t (id int, v text);`,
  steps: [
    { kind: 'concept', title: 'The write-ahead rule', short: 'The rule',
      scene: { type: 'wal' },
      text: `<p>Dirty pages sit in memory for minutes. Postgres keeps changes safe with the <b>write-ahead log</b> (WAL), an append-only record of every change in <code>pg_wal</code>.</p>
<p>The rule: <b>before a changed page is written to its data file, the WAL describing that change must already be on disk</b>. At COMMIT, Postgres flushes the WAL up to the commit record, then says "done". One small sequential write replaces many scattered page writes.</p>`,
      sql: `SHOW wal_segment_size;
SHOW full_page_writes;
SELECT pg_current_wal_lsn(), pg_walfile_name(pg_current_wal_lsn());` },
    { kind: 'try', title: 'The WAL of two inserts', short: 'Two inserts',
      scene: { type: 'wal' },
      text: `<p>Every byte of WAL has an address, its <b>LSN</b> (log sequence number), like <code>0/4D97610</code>. This step marks the current LSN, inserts two rows, and lists the WAL records written since the mark. They appear as blocks on the left.</p>
<p><code>INSERT+INIT</code> starts a brand new page. <code>rel 1663/5/16400</code> in a record is tablespace / database / relfilenode: the same pieces as a file path in Lesson 1.</p>`,
      sql: `SELECT mark_wal();
INSERT INTO t VALUES (1, 'one');
INSERT INTO t VALUES (2, 'two');
SELECT start_lsn, resource_manager, record_type, record_length, fpi_length FROM wal_since_mark();`,
      note: `mark_wal() and wal_since_mark() are helpers this site adds. They remember an LSN in a setting, so they write no WAL themselves.` },
    { kind: 'try', title: 'The full-page image', short: 'Full page',
      scene: { type: 'wal' },
      text: `<p>The first change to a page after a checkpoint carries a copy of the whole page, a <b>full-page image</b> (FPI). It protects against <b>torn pages</b>: if a crash cut an 8 KB page write in half, recovery just writes the whole page back from the WAL.</p>
<p>Checkpoint, then change the same page twice. Only the first record carries the image (the striped part of its block). The first line reads the table so its hint bits are set before the checkpoint; with data checksums on, setting a hint bit would otherwise be the first change, and log an <code>FPI_FOR_HINT</code> record instead.</p>`,
      sql: `SELECT * FROM t;
CHECKPOINT;
SELECT mark_wal();
UPDATE t SET v = 'dos' WHERE id = 2;
UPDATE t SET v = 'tres' WHERE id = 2;
SELECT resource_manager, record_type, record_length, fpi_length FROM wal_since_mark();
SELECT lsn AS page_lsn FROM page_header(get_raw_page('t', 0));`,
      insight: `The page's <code>pd_lsn</code> now equals the end of the last record. Before writing a dirty page, Postgres checks that the WAL is flushed at least that far. That's how the rule is enforced.` },
    { kind: 'concept', title: 'Checkpoints and crash recovery', short: 'Recovery',
      scene: { type: 'wal', hl: 'redo' },
      text: `<p>A <b>checkpoint</b> writes every dirty buffer to the data files, fsyncs them, and records a <b>redo point</b>. WAL before it is no longer needed for recovery.</p>
<p>After a crash, Postgres reads the last redo point from <code>pg_control</code> and replays every WAL record from there to the end. A full-page image is written back first, which repairs a torn page. Any other record is applied only if the page's <code>pd_lsn</code> is older, so replaying is safe. Streaming replicas are servers in endless recovery, replaying the primary's WAL.</p>`,
      sql: `SELECT checkpoint_lsn, redo_lsn, timeline_id FROM pg_control_checkpoint();
SELECT pg_current_wal_lsn() - (SELECT redo_lsn FROM pg_control_checkpoint()) AS wal_bytes_to_replay;`,
      note: `You can't crash the database inside a browser tab. The PDF's Lesson 7 shows a real crash and its recovery log.` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'wal' },
      qs: [
        { q: 'At which moment is a committed change first safe against a crash?', o: ['When the page is changed in memory', 'When the WAL flush up to the commit record returns', 'At the next checkpoint', 'When VACUUM runs'], a: 1, why: 'After that flush, recovery can always redo the change.' },
        { q: 'Why does WAL volume jump right after a checkpoint?', o: ['Checkpoints write WAL for every table', 'First changes to each page write full-page images', 'The WAL is compressed less', 'Autovacuum starts'], a: 1, why: 'Each page\'s first change since the checkpoint carries a whole-page copy.' },
        { q: 'Recovery meets an ordinary record, without a full-page image, for a page that was already written before the crash. What happens?', o: ['The page is corrupted', 'The record is skipped because pd_lsn is already past it', 'Recovery stops', 'The record is applied twice'], a: 1, why: 'pd_lsn tells recovery the change is already there.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'wal' },
      prompt: 'In under 150 words: why can Postgres say COMMIT succeeded when the changed table pages are still only in memory?' }
  ]
},
{
  id: 'l8', n: 8, title: 'B-tree indexes on disk', mins: 15,
  sub: 'An index is a file of pages too: a metapage, a root, and linked leaves.',
  learn: ['Metapage, root and leaf pages', 'Downlinks and high keys', 'Tracing a lookup', 'Index-only scans and deduplication'],
  setup: `CREATE TABLE users (id int, email text);
INSERT INTO users SELECT g, 'user' || g || '@example.com' FROM generate_series(1, 10000) g;
CREATE INDEX users_id_idx ON users (id);`,
  steps: [
    { kind: 'concept', title: 'An index is pages too', short: 'Pages',
      scene: { type: 'btree', idx: 'users_id_idx' },
      text: `<p>A <b>B-tree</b> index is a file of 8 KB pages, like a table. Block 0 is the <b>metapage</b>: it names the root. The <b>root page</b> points down to <b>leaf pages</b>, and leaves hold (key, heap ctid) entries in key order, linked left to right.</p>
<p>This index has two levels: one root and its leaves below.</p>`,
      sql: `SELECT pg_relation_size('users_id_idx') / 8192 AS index_pages;
SELECT root, level, fastroot FROM bt_metap('users_id_idx');` },
    { kind: 'try', title: 'Read the root', short: 'Root',
      scene: { type: 'btree', idx: 'users_id_idx' },
      text: `<p>Each root item is a separator key plus a <b>downlink</b>: the ctid's block number is the child page. The first item has no key: it means "minus infinity", everything below the next key.</p>
<p>Keys are stored lowest byte first: <code>6f 01 00 00</code> is 0x016f = 367.</p>`,
      sql: `SELECT itemoffset, ctid, itemlen, data FROM bt_page_items('users_id_idx', (SELECT root FROM bt_metap('users_id_idx'))) LIMIT 5;` },
    { kind: 'try', title: 'Read a leaf', short: 'Leaf',
      scene: { type: 'btree', idx: 'users_id_idx', hl: 1 },
      text: `<p>On a leaf, item 1 is the <b>high key</b>: nothing on this page may be that big. Every page but the rightmost has one, and with the right link (<code>btpo_next</code>) it lets searches run while pages split. This design is from the Lehman and Yao paper.</p>
<p>The other items point at heap tuples: key 1 → (0,1), key 2 → (0,2).</p>`,
      sql: `SELECT blkno, type, live_items, btpo_next FROM bt_page_stats('users_id_idx', 1);
SELECT itemoffset, ctid, data FROM bt_page_items('users_id_idx', 1) LIMIT 4;
SELECT ctid, * FROM users WHERE id = 1;`,
      insight: `A leaf holds about 366 entries, not 407, because CREATE INDEX fills leaves to 90% to leave room for inserts.` },
    { kind: 'try', title: 'Trace a lookup', short: 'Lookup',
      scene: { type: 'btree', idx: 'users_id_idx', key: 500 },
      text: `<p>To find <code>id = 500</code>, Postgres reads the root, finds the last separator ≤ 500 and follows its downlink to a leaf, then finds the entry and its heap ctid. The highlighted path on the left is that walk.</p>
<p>Change 500 to any id and run again: the path follows.</p>`,
      sql: `SELECT ctid, * FROM users WHERE id = 500;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT * FROM users WHERE id = 500;`,
      keyFromSql: true },
    { kind: 'try', title: 'Index-only scans', short: 'Index-only',
      scene: { type: 'btree', idx: 'users_id_idx' },
      text: `<p>An index entry has no xmin or xmax, so it can't say if a row is visible. An <b>index-only scan</b> checks the visibility map instead, and skips the heap for pages marked all visible.</p>
<p><code>Heap Fetches: 0</code> after VACUUM means the table wasn't read at all.</p>`,
      sql: `VACUUM users;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT id FROM users WHERE id BETWEEN 1 AND 100;
UPDATE users SET email = 'changed' WHERE id <= 50;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT id FROM users WHERE id BETWEEN 1 AND 100;` },
    { kind: 'try', title: 'Deduplication', short: 'Dedup',
      scene: { type: 'btree', idx: 'tags_idx' },
      text: `<p>When many rows share a key, a leaf stores the key once with a sorted list of ctids, a <b>posting list</b>. This is <b>deduplication</b>, and it can make indexes on low-variety columns several times smaller.</p>`,
      sql: `DROP TABLE IF EXISTS tags;
CREATE TABLE tags (tag text);
INSERT INTO tags SELECT 'tag' || (g % 3) FROM generate_series(1, 3000) g;
CREATE INDEX tags_idx ON tags (tag);
CREATE INDEX tags_nodedup ON tags (tag) WITH (deduplicate_items = off);
SELECT pg_relation_size('tags_idx') / 8192 AS with_dedup, pg_relation_size('tags_nodedup') / 8192 AS without;
SELECT itemoffset, itemlen, htid, left(tids::text, 40) AS tids FROM bt_page_items('tags_idx', 1) LIMIT 3;` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'btree', idx: 'users_id_idx' },
      qs: [
        { q: 'The metapage says level 2. How many index pages does a lookup read before the heap?', o: ['1', '2', '3', '4'], a: 2, why: 'Root (level 2), an internal page (level 1), a leaf (level 0).' },
        { q: 'Why is the first item on the root page empty?', o: ['It was deleted', 'It is the minus-infinity downlink', 'It holds the high key', 'It is the metapage pointer'], a: 1, why: 'It covers every key below the second item.' },
        { q: 'An index-only scan shows Heap Fetches: 48000. What helps?', o: ['REINDEX', 'VACUUM the table', 'A bigger fillfactor', 'ANALYZE'], a: 1, why: 'VACUUM sets the all-visible bits that let the scan skip the heap.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'btree', idx: 'users_id_idx', key: 500 },
      prompt: 'In under 150 words: how does SELECT * FROM users WHERE id = 500 find its row? Name each page it reads.' }
  ]
},
{
  id: 'l9', n: 9, title: 'The OS and the disk', mins: 12,
  sub: 'Below Postgres: two caches, fsync, 4 KB blocks, torn pages and checksums.',
  learn: ['Double buffering', 'Where Postgres calls fsync', 'Torn pages', 'Data checksums'],
  setup: `CREATE TABLE c (id int, v text);
INSERT INTO c SELECT g, 'row ' || g FROM generate_series(1, 100) g;`,
  steps: [
    { kind: 'concept', title: 'Two caches, not one', short: 'Two caches',
      scene: { type: 'layers', hl: 2 },
      text: `<p>Postgres reads and writes files with ordinary <code>read()</code> and <code>write()</code>. Those go through the operating system's <b>page cache</b>, so a page can be cached twice: in shared buffers and in the OS. That's <b>double buffering</b>, and why shared_buffers is usually about a quarter of RAM.</p>
<p>A <code>write()</code> only copies data into the OS cache. It's certainly on the disk only after <b>fsync()</b> returns.</p>`,
      sql: `SHOW shared_buffers;
SHOW block_size;` },
    { kind: 'concept', title: 'Where fsync happens', short: 'fsync',
      scene: { type: 'layers', hl: 3 },
      text: `<p>Postgres calls fsync at COMMIT (the WAL, up to the commit record), at the end of each checkpoint (every data file written since the last one), and when it creates files. A real flush takes tens of microseconds to a few milliseconds, and often limits commits per second.</p>
<p>Two things to know when teaching: drives can lie, with an unprotected write cache (on macOS a plain fsync doesn't empty it; <code>fsync_writethrough</code> does), and since 2018 Postgres stops with a PANIC if an fsync fails, rather than trust a retry.</p>`,
      sql: `SHOW wal_sync_method;
SHOW synchronous_commit;
SHOW fsync;`,
      note: `This browser Postgres keeps its files in memory, so it runs with fsync off. A real server must never do that.` },
    { kind: 'concept', title: 'Torn pages', short: 'Torn pages',
      scene: { type: 'layers', hl: 4 },
      text: `<p>Filesystems store data in 4 KB blocks, and disks write only one sector (512 bytes or 4 KB) all-or-nothing. An 8 KB page is two filesystem blocks. If power fails mid-write, the file can hold half old, half new: a <b>torn page</b>.</p>
<p>That's what Lesson 7's full-page images are for: recovery overwrites the torn page with the whole copy from the WAL.</p>`,
      sql: `SHOW full_page_writes;
SHOW wal_block_size;` },
    { kind: 'try', title: 'Data checksums', short: 'Checksums',
      scene: { type: 'page', rel: 'c', blk: 0, hl: 'header' },
      text: `<p>With <b>data checksums</b> on, Postgres stores a 16-bit checksum in each page's <code>pd_checksum</code> when it writes the page, and checks it on every read from the OS. A flipped bit gives a clear error, "page verification failed", instead of a wrong answer.</p>
<p>They're on by default from PostgreSQL 18. A page that has never been written out still shows 0. Change a row and checkpoint: the page is written, and its checksum appears (shown as a signed number). <code>page_checksum()</code> computes the same number.</p>
<p>That is how this browser's Postgres behaves. A normal server puts the checksum on a copy of the page and sends that copy to disk, so there the page in memory would still show 0.</p>`,
      sql: `SHOW data_checksums;
SELECT checksum FROM page_header(get_raw_page('c', 0));
UPDATE c SET v = 'changed' WHERE id = 1;
CHECKPOINT;
SELECT (page_header(get_raw_page('c', 0))).checksum AS in_memory, page_checksum(get_raw_page('c', 0), 0) AS computed;`,
      note: `get_raw_page reads the page from shared buffers. The checksum is computed again each time the page is written out.` },
    { kind: 'check', title: 'Check yourself', short: 'Check',
      scene: { type: 'layers', hl: 0 },
      qs: [
        { q: 'A query reports shared read=1000 but takes 2 ms. Where did the pages most likely come from?', o: ['The disk', 'The OS page cache', 'The WAL', 'The visibility map'], a: 1, why: 'Missing from shared buffers, but cached by the OS.' },
        { q: 'synchronous_commit = off. What can a crash cost?', o: ['A corrupted database', 'The last fraction of a second of commits', 'Every uncommitted index', 'Nothing at all'], a: 1, why: 'Recent commits may be lost, but the database stays consistent.' },
        { q: 'Why is a torn page possible when sectors are written atomically?', o: ['Postgres writes bytes one by one', 'A page spans several sectors, and a crash can land between them', 'Checksums tear pages', 'The WAL is 4 KB'], a: 1, why: 'Each sector is atomic, the 8 KB page isn\'t.' }
      ] },
    { kind: 'teach', title: 'Teach it back', short: 'Teach',
      scene: { type: 'layers', hl: 0 },
      prompt: 'Name each layer from shared buffers to the physical disk, and write one sentence per layer on what can go wrong there and what protects against it.' }
  ]
},
{
  id: 'l10', n: 10, title: 'The life of an UPDATE', mins: 14,
  sub: 'Everything from Lessons 1 to 9 in one story, the one you\'ll teach.',
  learn: ['Every step of one UPDATE, in order', 'What happens after COMMIT returns', 'How to teach it'],
  setup: `CREATE TABLE acct (id int PRIMARY KEY, balance int) WITH (autovacuum_enabled = off);
INSERT INTO acct VALUES (1, 100);
SELECT * FROM acct;
CHECKPOINT;`,
  steps: [
    { kind: 'concept', title: 'Find the row', short: 'Find',
      scene: { type: 'trace', hl: 0 },
      text: `<p><code>UPDATE acct SET balance = balance + 50 WHERE id = 1;</code></p>
<p>The planner picks the primary key. Postgres reads the B-tree root, follows a downlink to a leaf, and finds the entry for id 1 holding ctid (0,1). (Lesson 8)</p>`,
      sql: `SELECT ctid, * FROM acct WHERE id = 1;
SELECT itemoffset, ctid FROM bt_page_items('acct_pkey', 1);` },
    { kind: 'concept', title: 'Bring the page into memory', short: 'Buffer',
      scene: { type: 'trace', hl: 1 },
      text: `<p>Postgres looks up heap page (file, block 0) in shared buffers. On a miss it takes a slot with the clock sweep and reads the page, often from the OS cache. It pins and locks the buffer. (Lessons 6 and 9)</p>
<p>Then it follows the line pointer to the tuple and checks <code>t_xmin</code> and <code>t_xmax</code> against its snapshot. (Lessons 3 and 4)</p>` },
    { kind: 'concept', title: 'Write the new version', short: 'New tuple',
      scene: { type: 'trace', hl: 2 },
      text: `<p>It builds a new tuple: a 24-byte header with <code>t_xmin</code> = its transaction, then the columns, aligned. No indexed column changed and the page has room, so it's a HOT update: the tuple goes on the same page below <code>pd_upper</code>, with a new line pointer. (Lessons 2 to 4)</p>
<p>The old tuple gets <code>t_xmax</code> and a <code>t_ctid</code> pointing to the new one.</p>` },
    { kind: 'concept', title: 'Log it', short: 'WAL',
      scene: { type: 'trace', hl: 3 },
      text: `<p>It writes a <code>HOT_UPDATE</code> WAL record. This is the page's first change since the checkpoint, so the record carries a full-page image. The page's <code>pd_lsn</code> is set to the record's end, and the buffer is marked dirty. (Lesson 7)</p>` },
    { kind: 'concept', title: 'COMMIT', short: 'COMMIT',
      scene: { type: 'trace', hl: 4 },
      text: `<p>It writes a COMMIT record and flushes the WAL with <code>fdatasync()</code>. Only when that returns does the client hear COMMIT. The transaction's status in <code>pg_xact</code> becomes committed. (Lessons 7 and 9)</p>
<p>The table's data file still holds the old page.</p>` },
    { kind: 'concept', title: 'Later: checkpoint and cleanup', short: 'Later',
      scene: { type: 'trace', hl: 5 },
      text: `<p>Within minutes the checkpointer writes the dirty page to the OS cache and fsyncs the file, computing its checksum on the way. Later still, once no snapshot needs the old version, pruning or VACUUM frees it, and the visibility map bit is set again. (Lessons 4, 6, 7 and 9)</p>` },
    { kind: 'try', title: 'Watch it all happen', short: 'Run it',
      scene: { type: 'mvcc', rel: 'acct', idx: 'acct_pkey' },
      text: `<p>Now run the whole story and see each trace it leaves: the new tuple version on the page, the WAL records with their full-page image, the dirty buffer, and the page's new LSN.</p>`,
      sql: `SELECT mark_wal();
UPDATE acct SET balance = balance + 50 WHERE id = 1;
SELECT lp, t_xmin, t_xmax, t_ctid FROM heap_page_items(get_raw_page('acct', 0));
SELECT resource_manager, record_type, record_length, fpi_length FROM wal_since_mark()
WHERE resource_manager IN ('Heap', 'Btree', 'Transaction');
SELECT isdirty FROM pg_buffercache WHERE relfilenode = pg_relation_filenode('acct') AND relblocknumber = 0;
SELECT lsn FROM page_header(get_raw_page('acct', 0));` },
    { kind: 'teach', title: 'Teach the whole story', short: 'Teach',
      scene: { type: 'trace', hl: -1 },
      prompt: 'Tell the life of an UPDATE from memory, in order, answering "why" at each step. Then give the 20-minute talk "Where is my row?" to a friend, and note the three hardest questions they asked.' }
  ]
}
];
