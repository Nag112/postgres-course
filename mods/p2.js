import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const SMALL = `CREATE TABLE a (id int, x text); CREATE TABLE b (id int, y text);
INSERT INTO a VALUES (1, 'a1'), (2, 'a2'), (3, 'a3');
INSERT INTO b VALUES (2, 'b2'), (3, 'b3'), (3, 'b3-again'), (4, 'b4');`;

export const P2 = [
{
  id: 'm6', n: '6', phase: 2, title: 'Joins', mins: 35,
  sub: 'Every join type, what each does to row counts, and the traps that quietly change answers.',
  learn: ['INNER JOIN', 'LEFT and RIGHT JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'Self joins', 'Semi joins', 'Anti joins', 'JOIN conditions vs WHERE conditions', 'One-to-many row multiplication', 'Accidental Cartesian products', 'Join cardinality', 'Joining on multiple columns'],
  setup: SMALL + trial({ patients: 20000, appts: 60000 }) + `
DELETE FROM appointments WHERE patient_id % 10 = 0;`,
  steps: [
    topics([
      ['INNER JOIN', 'Pairs every row of the left table with every row of the right table where the ON condition is true. Rows with no partner disappear from both sides.'],
      ['LEFT and RIGHT JOIN', 'LEFT keeps every left row; where nothing on the right matches, the right columns are NULL. RIGHT is the mirror image, and is usually rewritten as a LEFT join for readability.'],
      ['FULL OUTER JOIN', 'Keeps unmatched rows from both sides, with NULLs on whichever side is missing. Useful for comparing two lists.'],
      ['CROSS JOIN', 'Every row with every row: 3 × 4 = 12 rows. Deliberate for generating combinations, like every site with every day.'],
      ['Self joins', 'A table joined to itself under two aliases, such as patients paired with other patients at the same site, or an employee with their manager.'],
      ['Semi join', 'Keep left rows that have at least one match, without multiplying them. Written as EXISTS or IN; the plan shows Semi Join.'],
      ['Anti join', 'Keep left rows that have no match. Written as NOT EXISTS, or LEFT JOIN ... WHERE right.id IS NULL; the plan shows Anti Join.'],
      ['ON vs WHERE', 'For inner joins they mean the same. For outer joins they don\'t: a condition in ON decides which rows match, a condition in WHERE throws rows away after the join, which can turn a LEFT join back into an inner one.'],
      ['One-to-many multiplication', 'Joining a patient to their 3 appointments gives 3 rows, so sum() over a patient column counts the patient 3 times.'],
      ['Accidental Cartesian products', 'A missing or wrong join condition joins everything to everything. Symptom: row counts that are the product of two table sizes.'],
      ['Join cardinality', 'One-to-one, one-to-many, many-to-many. Knowing which one each join is tells you how many rows to expect, and the planner\'s guess at it decides the plan.'],
      ['Joining on several columns', 'ON a.study_id = b.study_id AND a.external_id = b.external_id. Missing one of the columns is a common way to get duplicates.'],
    ], data([[`SELECT * FROM a`, 'a'], [`SELECT * FROM b`, 'b']])),
    { kind: 'try', title: 'Inner, left, right, full and cross', short: 'Join types',
      scene: data([[`SELECT a.id AS a_id, a.x, b.id AS b_id, b.y FROM a JOIN b ON b.id = a.id`, 'INNER'], [`SELECT a.id AS a_id, a.x, b.id AS b_id, b.y FROM a LEFT JOIN b ON b.id = a.id`, 'LEFT'], [`SELECT a.id AS a_id, a.x, b.id AS b_id, b.y FROM a FULL JOIN b ON b.id = a.id`, 'FULL']]),
      text: `<p>a has ids 1, 2, 3. b has 2, 3, 3 and 4. Before you look at the tables on the left, predict how many rows each join returns.</p>
<p>INNER gives 3: id 2 once and id 3 twice, because b has two rows for 3. LEFT adds id 1 with NULLs. FULL also adds id 4 from b.</p>`,
      sql: `SELECT count(*) AS inner_rows FROM a JOIN b ON b.id = a.id;
SELECT count(*) AS left_rows FROM a LEFT JOIN b ON b.id = a.id;
SELECT count(*) AS right_rows FROM a RIGHT JOIN b ON b.id = a.id;
SELECT count(*) AS full_rows FROM a FULL JOIN b ON b.id = a.id;
SELECT count(*) AS cross_rows FROM a CROSS JOIN b;` },
    { kind: 'try', title: 'ON vs WHERE in a LEFT JOIN', short: 'ON vs WHERE',
      scene: data([[`SELECT a.id, b.y FROM a LEFT JOIN b ON b.id = a.id AND b.y LIKE '%again' ORDER BY 1`, 'Condition in ON: every a row stays'], [`SELECT a.id, b.y FROM a LEFT JOIN b ON b.id = a.id WHERE b.y LIKE '%again' ORDER BY 1`, 'Condition in WHERE: it became an inner join']]),
      text: `<p>The same condition in two places. In ON it only decides which b rows count as a match, so all three a rows survive. In WHERE it runs after the join, and NULL LIKE '%again' is unknown, so unmatched rows vanish.</p>
<p>Real case: "all patients, with their follow-up appointments if any". Put the kind = 'follow-up' test in ON, not WHERE.</p>`,
      sql: `SELECT count(*) AS patients_listed_on FROM (
  SELECT p.id FROM patients p LEFT JOIN appointments ap ON ap.patient_id = p.id AND ap.kind = 'follow-up' GROUP BY p.id) x;
SELECT count(*) AS patients_listed_where FROM (
  SELECT p.id FROM patients p LEFT JOIN appointments ap ON ap.patient_id = p.id WHERE ap.kind = 'follow-up' GROUP BY p.id) x;`,
      insight: `If a LEFT JOIN's WHERE clause tests a right-side column with anything other than IS NULL, you have probably written an inner join by accident. The planner notices and plans it as one.` },
    { kind: 'try', title: 'One-to-many multiplication and Cartesian accidents', short: 'Row multiplication',
      scene: data(`SELECT p.id, p.site_id, count(ap.id) AS appts FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.id <= 5 GROUP BY 1, 2 ORDER BY 1`, 'Appointments per patient, first 5'),
      text: `<p>Each patient has several appointments. Summing a patient-level value after joining counts each patient once per appointment. Compare the three totals.</p>`,
      sql: `SELECT sum(p.site_id) AS right_total FROM patients p WHERE p.id <= 5;
SELECT sum(p.site_id) AS inflated_total FROM patients p JOIN appointments ap ON ap.patient_id = p.id WHERE p.id <= 5;
SELECT sum(p.site_id) AS fixed_with_exists FROM patients p WHERE p.id <= 5 AND EXISTS (SELECT 1 FROM appointments ap WHERE ap.patient_id = p.id);
-- a join condition that matches far too much: patients x studies
SELECT count(*) AS accidental_rows, 20000 * 25 AS product_of_sizes FROM patients p JOIN studies s ON s.active OR s.id = p.study_id;`,
      insight: `When a count equals the product of two table sizes, or a sum is a neat multiple of the right one, look for a join that multiplies rows. Fix it with EXISTS, by aggregating before joining, or by joining on the full key.` },
    { kind: 'try', title: 'Self joins and multi-column joins', short: 'Self joins',
      scene: data(`SELECT s1.id AS site, s2.id AS same_region_site, s1.region FROM sites s1 JOIN sites s2 ON s2.region = s1.region AND s2.id > s1.id WHERE s1.id <= 2 ORDER BY 1, 2 LIMIT 12`, 'Sites paired with other sites in the same region'),
      text: `<p>A self join uses two aliases of one table. <code>s2.id &gt; s1.id</code> lists each pair once and skips pairing a row with itself.</p>
<p>A multi-column join must use the whole key. Joining only on study_id below multiplies rows; adding external_id gives the true matches.</p>`,
      sql: `CREATE TABLE partner_feed (study_id int, external_id text, note text);
CREATE TABLE ours (study_id int, external_id text, patient_id bigint);
INSERT INTO partner_feed SELECT 1 + g % 5, 'X' || g, 'from partner' FROM generate_series(1, 100) g;
INSERT INTO ours SELECT 1 + g % 5, 'X' || g, g FROM generate_series(1, 100) g;
SELECT count(*) AS half_key_rows FROM partner_feed f JOIN ours o ON o.study_id = f.study_id;
SELECT count(*) AS full_key_rows FROM partner_feed f JOIN ours o ON o.study_id = f.study_id AND o.external_id = f.external_id;` },
    { kind: 'try', title: 'Semi joins and anti joins in the plan', short: 'Semi and anti',
      scene: { type: 'plan', caption: 'The anti join, as the planner runs it.' },
      text: `<p>"Patients with at least one baseline visit" is a semi join. "Patients with no appointments at all" is an anti join. The planner has dedicated nodes for both, so they never multiply rows.</p>`,
      sql: `SELECT count(*) AS with_baseline FROM patients p
WHERE EXISTS (SELECT 1 FROM appointments ap WHERE ap.patient_id = p.id AND ap.kind = 'baseline');
SELECT count(*) AS left_join_way FROM patients p LEFT JOIN appointments ap ON ap.patient_id = p.id WHERE ap.patient_id IS NULL;
SELECT count(*) AS no_appointments FROM patients p
WHERE NOT EXISTS (SELECT 1 FROM appointments ap WHERE ap.patient_id = p.id);`,
      insight: `Look for <b>Hash Semi Join</b> or <b>Hash Anti Join</b> in the plan. The LEFT JOIN ... IS NULL form is also planned as an anti join when it tests the join column, as here. Test another column, such as ap.id, and PostgreSQL 18 joins everything first and filters afterwards. NOT EXISTS doesn't have that trap.` },
    check([
      { q: 'patients LEFT JOIN appointments ... WHERE appointments.kind = \'baseline\'. What happens to patients with no appointments?', o: ['They appear with NULLs', 'They disappear, because NULL = \'baseline\' is not true', 'They appear twice', 'The query fails'], a: 1, why: 'A WHERE test on a right-side column removes the NULL-extended rows. Move the test into ON to keep them.' },
      { q: 'A query joins orders to order_items and sums orders.shipping_fee. The total is 3× too high. Why?', o: ['Rounding', 'Each order appears once per item, so its fee is added once per item', 'Hash join bug', 'NULLs'], a: 1, why: 'One-to-many joins repeat the "one" side. Sum the fee before joining, or from orders alone.' },
      { q: 'Which is an anti join?', o: ['WHERE EXISTS (...)', 'WHERE NOT EXISTS (...)', 'CROSS JOIN', 'FULL JOIN'], a: 1, why: 'An anti join keeps rows with no match. EXISTS is a semi join.' },
    ]),
    teach('Explain to a teammate why "SELECT ... FROM patients LEFT JOIN appointments ON ... WHERE appointments.kind = \'follow-up\'" lost patients, and how you would also avoid double-counting a patient-level number in the same query.'),
  ]
},
{
  id: 'm7', n: '7', phase: 2, title: 'Subqueries and nested queries', mins: 35,
  sub: 'How the planner flattens, decorrelates or repeats a subquery, and the NOT IN trap.',
  learn: ['Scalar subqueries', 'Correlated subqueries', 'Non-correlated subqueries', 'Derived tables', 'EXISTS and NOT EXISTS', 'IN vs EXISTS', 'NOT IN and NULL problems', 'Subquery flattening', 'Subquery decorrelation', 'InitPlan vs SubPlan', 'Nested queries vs joins', 'Predicate pushdown', 'When correlated queries become expensive'],
  setup: trial({ patients: 20000, appts: 60000 }) + `\nDELETE FROM appointments WHERE patient_id % 10 = 0;\nCREATE INDEX ON appointments (patient_id);\nVACUUM ANALYZE appointments;`,
  steps: [
    topics([
      ['Scalar subquery', 'A subquery that returns one value, used like a value: (SELECT max(at) FROM appointments). Returning two rows is an error.'],
      ['Correlated subquery', 'Refers to the outer row, as in WHERE ap.patient_id = p.id. Logically it runs once per outer row.'],
      ['Non-correlated subquery', 'Doesn\'t refer to the outer query, so its answer is the same for every row and can be computed once.'],
      ['Derived table', 'A subquery in FROM, which acts like a temporary table with its own name: FROM (SELECT ...) AS x.'],
      ['EXISTS and NOT EXISTS', 'True as soon as one matching row is found, or when none is. They ignore what the subquery selects, so SELECT 1 is the convention.'],
      ['IN vs EXISTS', 'For positive tests they plan the same in Postgres: both become semi joins. Pick the one that reads better.'],
      ['NOT IN and NULLs', 'x NOT IN (1, 2, NULL) is never true, because x <> NULL is unknown. One NULL in the subquery makes NOT IN return no rows at all. NOT EXISTS has no such trap.'],
      ['Subquery flattening', 'The planner pulls simple subqueries in FROM, and IN or EXISTS subqueries in WHERE, up into the main join tree so it can reorder them.'],
      ['Decorrelation', 'Turning a per-row subquery into a join that runs once. Postgres does it for EXISTS and IN; a correlated scalar subquery in the SELECT list stays a per-row SubPlan.'],
      ['InitPlan vs SubPlan', 'An InitPlan is a non-correlated subquery run once at the start. A SubPlan is run for each outer row (it may be cached when hashed).'],
      ['Nested queries vs joins', 'Both can say the same thing. Joins give the planner the most freedom; a correlated subquery forces a nested-loop shape unless it can be flattened.'],
      ['Predicate pushdown', 'Moving a WHERE condition down into a subquery or view, so rows are filtered before they are joined or grouped.'],
      ['When correlated queries get expensive', 'When the outer query returns many rows and the inner one can\'t use an index: the plan shows a SubPlan with loops equal to the outer row count.'],
    ], html(table(['Shape', 'Plan node', 'Runs'], [['Non-correlated scalar: (SELECT max(...) FROM t)', 'InitPlan', 'Once'], ['Correlated scalar in SELECT', 'SubPlan', 'Once per outer row'], ['EXISTS / IN in WHERE', 'Semi Join', 'As one join'], ['NOT EXISTS', 'Anti Join', 'As one join'], ['NOT IN (subquery)', 'hashed SubPlan, or a plain one', 'Per row, with the NULL trap'], ['Simple subquery in FROM', 'Flattened into the join tree', 'As part of the join']]))),
    { kind: 'try', title: 'InitPlan: computed once', short: 'InitPlan',
      scene: { type: 'plan', caption: 'Look for "InitPlan" and loops = 1 on its scan.' },
      text: `<p>This subquery doesn't mention the outer row, so Postgres computes the latest appointment time once and compares every row with it.</p>`,
      sql: `SELECT id, at FROM appointments WHERE at > (SELECT max(at) - interval '1 day' FROM appointments) ORDER BY at;` },
    { kind: 'try', title: 'SubPlan: once per row', short: 'SubPlan',
      scene: { type: 'plan', caption: 'The SubPlan runs once for every patient row (see loops).' },
      text: `<p>A correlated scalar subquery in the SELECT list runs for each outer row. With an index on appointments.patient_id each run is cheap, so it is fine for 500 rows. For 500,000 rows it would be 500,000 index lookups.</p>`,
      sql: `SELECT p.id, (SELECT max(ap.at) FROM appointments ap WHERE ap.patient_id = p.id) AS last_appt
FROM patients p WHERE p.site_id = 3 ORDER BY p.id;`,
      insight: `When the outer side is large, join to a grouped subquery instead (SELECT patient_id, max(at) ... GROUP BY patient_id). Then the planner can pick a hash join. LEFT JOIN LATERAL (Module 10) with an aggregate still runs once per row.` },
    { kind: 'try', title: 'IN and EXISTS become the same semi join', short: 'Flattening',
      scene: { type: 'plan', caption: 'The IN version. Change it to the EXISTS version and run again: same plan.' },
      text: `<p>Postgres flattens both into a semi join. You won't see a SubPlan at all: the subquery became part of the join tree.</p>`,
      sql: `SELECT count(*) FROM patients p WHERE EXISTS (SELECT 1 FROM appointments ap WHERE ap.patient_id = p.id AND ap.kind = 'baseline');
SELECT count(*) FROM patients p WHERE p.id IN (SELECT ap.patient_id FROM appointments ap WHERE ap.kind = 'baseline');` },
    { kind: 'try', title: 'The NOT IN trap', short: 'NOT IN',
      scene: data(`SELECT patient_id FROM blocked`, 'blocked: note the NULL'),
      text: `<p>A list of blocked patient ids contains one NULL. NOT IN returns zero rows, because for every patient "id &lt;&gt; NULL" is unknown. NOT EXISTS gives the answer you meant.</p>`,
      sql: `CREATE TABLE blocked (patient_id bigint);
INSERT INTO blocked VALUES (1), (2), (NULL);
SELECT count(*) AS not_in_result FROM patients WHERE id NOT IN (SELECT patient_id FROM blocked);
SELECT count(*) AS not_exists_result FROM patients p WHERE NOT EXISTS (SELECT 1 FROM blocked b WHERE b.patient_id = p.id);`,
      insight: `Habit worth keeping: use NOT EXISTS for "not in another table". NOT IN is safe only with a literal list or a column that is NOT NULL, and it often plans worse too.` },
    { kind: 'try', title: 'Derived tables and predicate pushdown', short: 'Pushdown',
      scene: { type: 'plan', caption: 'The filter on site_id was pushed down into the scan of patients, inside the grouped subquery.' },
      text: `<p>The derived table groups all patients per site, but the outer query asks for one site. The planner pushes <code>site_id = 7</code> down past the GROUP BY, so only that site's rows are read and grouped.</p>`,
      sql: `SELECT * FROM (
  SELECT site_id, status, count(*) AS n FROM patients GROUP BY site_id, status
) per_site
WHERE site_id = 7;`,
      insight: `Pushdown stops at things that would change the answer if filtered early, such as LIMIT, window functions over other columns, or volatile functions. Then the inner query runs in full.` },
    check([
      { q: 'blocked(patient_id) holds 1, 2 and NULL. How many rows does WHERE id NOT IN (SELECT patient_id FROM blocked) return from 20,000 patients?', o: ['19,998', '0', '20,000', '1'], a: 1, why: 'id <> NULL is unknown for every row, so NOT IN is never true.' },
      { q: 'A Seq Scan returns 500,000 rows. Under it, "SubPlan 1" shows loops=500000, and its index condition uses a column of the outer row. What is happening?', o: ['An InitPlan ran once', 'A correlated subquery runs once per outer row', 'A hash join', 'Parallel query'], a: 1, why: 'SubPlan is evaluated per outer row. Consider a join or LATERAL with a supporting index.' },
      { q: 'IN (subquery) vs EXISTS (subquery) for a positive test in Postgres:', o: ['IN is always slower', 'Both are normally flattened into the same semi join', 'EXISTS cannot use indexes', 'IN runs per row'], a: 1, why: 'The planner turns both into a semi join, so the plans match.' },
    ]),
    teach('Teach the difference between an InitPlan, a SubPlan and a semi join using one example query for each, and say which one you\'d worry about on a 10-million-row table.'),
  ]
},
{
  id: 'm8', n: '8', phase: 2, title: 'DISTINCT and deduplication', mins: 30,
  sub: 'Latest record per group, and the sort, hash and index tricks behind deduplication.',
  learn: ['DISTINCT', 'DISTINCT ON', 'DISTINCT vs GROUP BY', 'DISTINCT ON vs nested queries', 'DISTINCT ON vs window functions', 'Sort-based deduplication', 'Hash-based deduplication', 'Unique execution nodes', 'Index-assisted deduplication', 'Deterministic ordering and tie-breakers', 'Latest record per group'],
  setup: trial({ patients: 20000, appts: 60000 }),
  steps: [
    topics([
      ['DISTINCT', 'Removes duplicate output rows, comparing every selected column.'],
      ['DISTINCT ON', 'A Postgres extension: keeps the first row of each group of equal DISTINCT ON values, where "first" is set by ORDER BY. The ORDER BY must start with the DISTINCT ON columns.'],
      ['DISTINCT vs GROUP BY', 'SELECT DISTINCT a, b and SELECT a, b ... GROUP BY a, b give the same rows and usually the same plan. GROUP BY is needed as soon as you want aggregates.'],
      ['DISTINCT ON vs a nested query', 'The portable way to get the latest row per group is a subquery: WHERE at = (SELECT max(at) ...). It returns ties twice and is often slower.'],
      ['DISTINCT ON vs window functions', 'ROW_NUMBER() OVER (PARTITION BY ... ORDER BY ...) = 1 does the same job, works in every database and lets you keep the top 2 or 3, at the cost of an extra step.'],
      ['Sort-based deduplication', 'Sort the rows, then a Unique node drops each row equal to the one before. Memory-light and gives sorted output.'],
      ['Hash-based deduplication', 'A HashAggregate keeps one entry per distinct key in a hash table. No sort needed, but it needs memory for every distinct key and can spill to disk.'],
      ['Unique nodes', 'The plan node that removes adjacent duplicates from input that is already sorted.'],
      ['Index-assisted deduplication', 'An index that is already in the DISTINCT ON order lets Postgres skip the sort: Index Scan, then Unique.'],
      ['Tie-breakers', 'If two rows share the latest time, DISTINCT ON picks one of them arbitrarily. Add a unique column to the ORDER BY (such as id DESC) so the answer is the same every time.'],
      ['Latest record per group', 'The everyday use: the latest status, appointment or import per patient. DISTINCT ON, ROW_NUMBER and LATERAL (Module 10) are the three main ways.'],
    ], data(`SELECT patient_id, id, at, kind FROM appointments WHERE patient_id IN (1, 2) ORDER BY patient_id, at DESC`, 'All appointments of patients 1 and 2')),
    { kind: 'try', title: 'DISTINCT, GROUP BY, and hash vs sort', short: 'Hash vs sort',
      scene: { type: 'plan', caption: 'With a small work_mem the hash table would not fit, so the planner sorts instead. Change work_mem and run again.' },
      text: `<p>DISTINCT and GROUP BY on the same columns plan the same way. Postgres either hashes (HashAggregate) or sorts and drops neighbours (Sort, then Unique). Which it picks depends on how many distinct values it expects and on <code>work_mem</code>.</p>`,
      sql: `SELECT count(*) AS distinct_pairs FROM (SELECT DISTINCT site_id, kind FROM appointments ap JOIN patients p ON p.id = ap.patient_id) x;
SET work_mem = '64kB';
SELECT DISTINCT patient_id, kind FROM appointments;`,
      insight: `Reset with RESET work_mem, or just run the step again after changing it to '64MB'. The planner will likely switch to HashAggregate.` },
    { kind: 'try', title: 'Latest appointment per patient with DISTINCT ON', short: 'DISTINCT ON',
      scene: data(`SELECT DISTINCT ON (patient_id) patient_id, id, at, kind FROM appointments WHERE patient_id <= 5 ORDER BY patient_id, at DESC, id DESC`, 'Latest appointment of patients 1 to 5'),
      text: `<p>ORDER BY must start with the DISTINCT ON columns; what follows decides which row of each group wins. <code>id DESC</code> is a tie-breaker, so the same row wins every run.</p>`,
      sql: `SELECT DISTINCT ON (patient_id) patient_id, id, at, kind
FROM appointments
WHERE patient_id <= 5
ORDER BY patient_id, at DESC, id DESC;
SELECT patient_id, id, at FROM appointments WHERE patient_id <= 5 ORDER BY at DESC;`,
      err: false },
    { kind: 'try', title: 'Three ways to the same answer', short: 'Compare',
      scene: { type: 'plan', caption: 'The ROW_NUMBER version. Try the other two and compare the plans and times.' },
      text: `<p>DISTINCT ON, a nested max() query and ROW_NUMBER all find the latest appointment per patient. The first two queries count; the last is drawn as a plan.</p>`,
      sql: `SELECT count(*) AS distinct_on FROM (SELECT DISTINCT ON (patient_id) patient_id FROM appointments ORDER BY patient_id, at DESC, id DESC) x;
SELECT count(*) AS nested_max FROM appointments WHERE (patient_id, at) IN (SELECT patient_id, max(at) FROM appointments GROUP BY patient_id);
SELECT count(*) FROM (SELECT patient_id, row_number() OVER (PARTITION BY patient_id ORDER BY at DESC, id DESC) AS rn FROM appointments) x WHERE rn = 1;`,
      insight: `The nested max() form is not correlated: Postgres groups the table once and joins the result back. It returns two rows for a patient whose two latest appointments share the same time, so its count can be higher than the other two.` },
    { kind: 'try', title: 'Let an index do the sorting', short: 'Index-assisted',
      scene: { type: 'plan', caption: 'An index in DISTINCT ON order: no Sort node, just Index Scan and Unique.' },
      text: `<p>An index on (patient_id, at DESC, id DESC) stores rows in exactly the order DISTINCT ON needs. The plan reads it in order and keeps the first row of each patient.</p>`,
      sql: `CREATE INDEX appts_latest ON appointments (patient_id, at DESC, id DESC);
VACUUM ANALYZE appointments;
SELECT DISTINCT ON (patient_id) patient_id, at, id FROM appointments ORDER BY patient_id, at DESC, id DESC;`,
      insight: `The index still visits every appointment. For "latest of a few patients" LATERAL with LIMIT 1 is better, because it jumps straight to each patient (Module 10). PG 18's skip scan helps some shapes too (Module 19).` },
    check([
      { q: 'SELECT DISTINCT ON (patient_id) * FROM appointments ORDER BY at DESC fails. Why?', o: ['DISTINCT ON needs GROUP BY', 'ORDER BY must start with the DISTINCT ON column', 'at is not indexed', 'You cannot use * with it'], a: 1, why: 'Write ORDER BY patient_id, at DESC.' },
      { q: 'Two appointments of one patient share the latest time. DISTINCT ON (patient_id) ... ORDER BY patient_id, at DESC returns:', o: ['Both', 'One of them, and which one can change between runs', 'An error', 'Neither'], a: 1, why: 'Add a unique tie-breaker such as id DESC.' },
      { q: 'When does Postgres prefer Sort + Unique over HashAggregate for DISTINCT?', o: ['Never', 'When the distinct keys would not fit in work_mem, or sorted output is useful anyway', 'Only for text', 'Only with LIMIT'], a: 1, why: 'Hashing needs memory per distinct key; sorting can spill gracefully and gives ordered rows.' },
    ]),
    teach('Explain three ways to get each patient\'s latest status, when you\'d pick each one, and why a tie-breaker matters.'),
  ]
},
{
  id: 'm9', n: '9', phase: 2, title: 'Window functions', mins: 35,
  sub: 'Calculations across related rows without collapsing them, and the frame rules that trip people up.',
  learn: ['OVER()', 'PARTITION BY', 'ROW_NUMBER()', 'RANK() and DENSE_RANK()', 'LAG() and LEAD()', 'FIRST_VALUE() and LAST_VALUE()', 'Running totals', 'Moving averages', 'Window frames: ROWS, RANGE, GROUPS', 'Top N per group', 'Comparing current and previous records', 'Window functions vs GROUP BY'],
  setup: trial({ patients: 2000, appts: 6000 }) + `
CREATE TABLE daily (site_id int, day date, enrolled int);
INSERT INTO daily SELECT s, date '2026-01-01' + d, (s * 7 + d * 3) % 11 FROM generate_series(1, 3) s, generate_series(0, 13) d;`,
  steps: [
    topics([
      ['OVER()', 'Turns an aggregate or ranking function into a window function: it sees a set of related rows but every row stays in the result.'],
      ['PARTITION BY', 'Splits the rows into groups, like GROUP BY, but without folding them. Each partition has its own numbering and totals.'],
      ['ROW_NUMBER()', '1, 2, 3 ... within each partition in ORDER BY order, with no ties: equal rows get different numbers.'],
      ['RANK() and DENSE_RANK()', 'Equal rows share a rank. RANK leaves gaps after ties (1, 1, 3); DENSE_RANK doesn\'t (1, 1, 2).'],
      ['LAG() and LEAD()', 'The value from the previous or next row in the partition, such as yesterday\'s count next to today\'s.'],
      ['FIRST_VALUE() and LAST_VALUE()', 'The value from the first or last row of the frame. LAST_VALUE surprises people: with the default frame it only sees up to the current row.'],
      ['Running totals', 'sum(x) OVER (ORDER BY day): with ORDER BY, the default frame runs from the start of the partition to the current row.'],
      ['Moving averages', 'avg(x) OVER (ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW): a 7-row window that slides.'],
      ['Frames: ROWS, RANGE, GROUPS', 'ROWS counts physical rows. RANGE uses values, so rows with an equal ORDER BY value (peers) enter together, and RANGE can use offsets like interval \'7 days\'. GROUPS counts groups of peers.'],
      ['Top N per group', 'ROW_NUMBER() OVER (PARTITION BY site ORDER BY score DESC) in a subquery, then WHERE rn <= 3.'],
      ['Current vs previous row', 'x - LAG(x) OVER (...) gives the change since the previous row; a status that differs from LAG(status) marks a transition.'],
      ['Window functions vs GROUP BY', 'GROUP BY returns one row per group. A window returns every row plus group-level numbers next to it.'],
    ], data(`SELECT * FROM daily WHERE site_id = 1 ORDER BY day`, 'daily: site 1')),
    { kind: 'try', title: 'Numbering and ranking', short: 'Ranking',
      scene: data(`SELECT site_id, enrolled, row_number() OVER w AS row_number, rank() OVER w AS rank, dense_rank() OVER w AS dense_rank FROM daily WHERE site_id = 1 WINDOW w AS (ORDER BY enrolled DESC) ORDER BY enrolled DESC`, 'Site 1 days ranked by enrolled'),
      text: `<p>Where two days enrolled the same number, ROW_NUMBER still gives them different numbers, RANK gives them the same one and skips, and DENSE_RANK gives them the same one without skipping.</p>
<p>Top 2 days per site is ROW_NUMBER in a subquery, then a filter.</p>`,
      sql: `SELECT site_id, day, enrolled FROM (
  SELECT *, row_number() OVER (PARTITION BY site_id ORDER BY enrolled DESC, day) AS rn FROM daily
) x WHERE rn <= 2 ORDER BY site_id, rn;`,
      insight: `You can't write WHERE row_number() ... directly: window functions are computed after WHERE (see the order in Module 4). Hence the subquery.` },
    { kind: 'try', title: 'LAG, LEAD and changes over time', short: 'LAG and LEAD',
      scene: data(`SELECT day, enrolled, lag(enrolled) OVER w AS yesterday, enrolled - lag(enrolled) OVER w AS change, lead(enrolled) OVER w AS tomorrow FROM daily WHERE site_id = 2 WINDOW w AS (ORDER BY day) ORDER BY day`, 'Site 2: each day next to the one before and after'),
      text: `<p>LAG looks back, LEAD looks ahead, both within the partition and in ORDER BY order. The first row has no yesterday, so it gets NULL (or a default: lag(x, 1, 0)).</p>
<p>Next, find the real changes in a small status log: rows where the status differs from the patient's row before it. A patient's first row has nothing before it, so <code>rn &gt; 1</code> leaves it out.</p>`,
      sql: `WITH status_log (patient_id, day, status) AS (VALUES
  (1, date '2026-01-05', 'screening'), (1, date '2026-01-12', 'screening'), (1, date '2026-02-02', 'active'),
  (2, date '2026-01-07', 'screening'), (2, date '2026-01-21', NULL), (2, date '2026-02-04', 'withdrawn'))
SELECT patient_id, day, prev_status, status FROM (
  SELECT *, lag(status) OVER w AS prev_status, row_number() OVER w AS rn
  FROM status_log WINDOW w AS (PARTITION BY patient_id ORDER BY day)
) x WHERE rn > 1 AND prev_status IS DISTINCT FROM status ORDER BY patient_id, day;` },
    { kind: 'try', title: 'Running totals, moving averages and frames', short: 'Frames',
      scene: data(`SELECT day, enrolled, sum(enrolled) OVER (ORDER BY day) AS running_total, round(avg(enrolled) OVER (ORDER BY day ROWS BETWEEN 2 PRECEDING AND CURRENT ROW), 2) AS avg_3_rows FROM daily WHERE site_id = 3 ORDER BY day`, 'Site 3: running total and 3-day moving average'),
      text: `<p>The difference between ROWS and RANGE only shows when ORDER BY values tie. Sort by enrolled, which has ties, and compare.</p>`,
      sql: `SELECT enrolled,
       sum(enrolled) OVER (ORDER BY enrolled ROWS UNBOUNDED PRECEDING) AS rows_frame,
       sum(enrolled) OVER (ORDER BY enrolled RANGE UNBOUNDED PRECEDING) AS range_frame,
       sum(enrolled) OVER (ORDER BY enrolled GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW) AS groups_frame
FROM daily WHERE site_id = 1 ORDER BY enrolled;`,
      insight: `With RANGE, tied rows are peers and enter the frame together, so they all show the same total. ROWS adds them one by one. When you write only ORDER BY, the default frame is RANGE UNBOUNDED PRECEDING.` },
    { kind: 'try', title: 'The LAST_VALUE surprise', short: 'LAST_VALUE',
      scene: data(`SELECT day, enrolled, first_value(enrolled) OVER w AS first, last_value(enrolled) OVER w AS last_default, last_value(enrolled) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS last_whole FROM daily WHERE site_id = 1 WINDOW w AS (ORDER BY day) ORDER BY day`, 'last_value with the default frame vs the whole partition'),
      text: `<p>last_default equals the current row on every line. The default frame ends at the current row, so the "last" value it sees is the row itself. Widen the frame to UNBOUNDED FOLLOWING to see the real last value.</p>
<p>Windows vs GROUP BY: GROUP BY gives one row per site; the window version keeps every day and adds the site total. The date filter sits outside, because a WHERE next to the window would run first and shrink the totals.</p>`,
      sql: `SELECT site_id, sum(enrolled) AS total FROM daily GROUP BY site_id ORDER BY 1;
SELECT * FROM (
  SELECT site_id, day, enrolled, sum(enrolled) OVER (PARTITION BY site_id) AS site_total,
         round(100.0 * enrolled / sum(enrolled) OVER (PARTITION BY site_id), 1) AS pct_of_site
  FROM daily
) x WHERE day < date '2026-01-04' ORDER BY site_id, day;` },
    check([
      { q: 'Scores 90, 90, 80, ranked from high to low. What does DENSE_RANK() give the 80?', o: ['3', '2', '1', '80'], a: 1, why: 'DENSE_RANK has no gaps: 1, 1, 2. RANK would give 3.' },
      { q: 'Every day appears once. last_value(x) OVER (ORDER BY day) returns the current row\'s x on every row. Why?', o: ['A bug', 'The default frame ends at the current row', 'ORDER BY is ignored', 'NULLs'], a: 1, why: 'Use ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING. If several rows had the same day, the default frame would end at the last of them.' },
      { q: 'How do you keep only the top 3 rows per site?', o: ['WHERE row_number() <= 3', 'ROW_NUMBER() OVER (PARTITION BY site ORDER BY ...) in a subquery, then WHERE rn <= 3', 'LIMIT 3', 'GROUP BY site LIMIT 3'], a: 1, why: 'Window functions run after WHERE, so filter on them one level up.' },
    ]),
    teach('Explain window frames to a colleague: what ROWS, RANGE and GROUPS mean, what the default frame is, and why last_value() looks broken until you change it.'),
  ]
},
{
  id: 'm10', n: '10', phase: 2, title: 'CTEs and LATERAL', mins: 40,
  sub: 'WITH, recursion, when CTEs are inlined, and LATERAL for "the latest row for each of these".',
  learn: ['Common Table Expressions (WITH)', 'Recursive CTEs', 'CTE inlining', 'MATERIALIZED CTEs', 'NOT MATERIALIZED CTEs', 'Data-modifying CTEs', 'LATERAL subqueries', 'CROSS JOIN LATERAL', 'LEFT JOIN LATERAL', 'Parameterized index scans', 'LATERAL vs DISTINCT ON vs ROW_NUMBER', 'Memoize execution nodes'],
  setup: trial({ patients: 20000, appts: 60000 }) + `
CREATE INDEX appts_patient_at ON appointments (patient_id, at DESC);
CREATE TABLE staff (id int PRIMARY KEY, name text, manager_id int REFERENCES staff);
INSERT INTO staff VALUES (1, 'Director', NULL), (2, 'Lead A', 1), (3, 'Lead B', 1), (4, 'Coordinator A1', 2), (5, 'Coordinator A2', 2), (6, 'Nurse A1a', 4), (7, 'Coordinator B1', 3);
VACUUM ANALYZE;`,
  steps: [
    topics([
      ['WITH (CTE)', 'Names a subquery at the top of a statement so the main query can refer to it, sometimes several times. It is mainly for readability.'],
      ['Recursive CTEs', 'WITH RECURSIVE: a starting query UNION ALL a query that refers to the CTE itself, repeated until it returns no rows. Used for trees, graphs and series.'],
      ['CTE inlining', 'Since PG 12, a CTE that is referenced once and has no side effects is folded into the main query, so the planner can push filters into it.'],
      ['MATERIALIZED', 'Forces the CTE to be computed once and stored, acting as an optimization fence. Useful when it is expensive and referenced many times.'],
      ['NOT MATERIALIZED', 'Asks for inlining even when the CTE is referenced more than once. Postgres still materializes a CTE that is recursive, changes data or calls a volatile function such as random().'],
      ['Data-modifying CTEs', 'INSERT, UPDATE or DELETE with RETURNING inside WITH, such as moving rows from one table to another in one statement.'],
      ['LATERAL', 'A subquery in FROM that may refer to columns of tables listed before it. Think "for each row on the left, run this".'],
      ['CROSS JOIN LATERAL', 'Drops left rows for which the subquery returns nothing.'],
      ['LEFT JOIN LATERAL ... ON true', 'Keeps left rows with NULLs when the subquery returns nothing.'],
      ['Parameterized index scan', 'An inner index scan that takes its key from the current outer row. It is what makes LATERAL ... ORDER BY ... LIMIT 1 cheap: one short index descent per outer row.'],
      ['LATERAL vs DISTINCT ON vs ROW_NUMBER', 'For a few chosen outer rows LATERAL wins, since it jumps straight to each one. For all rows, DISTINCT ON or ROW_NUMBER over the whole table is usually cheaper.'],
      ['Memoize', 'A cache between a nested loop and its parameterized inner side (PG 14+). When outer rows repeat the same key, the inner result comes from the cache instead of another scan.'],
    ], data(`SELECT * FROM staff ORDER BY id`, 'staff: a small tree')),
    { kind: 'try', title: 'Recursive CTEs: walk a tree', short: 'Recursive',
      scene: data(`WITH RECURSIVE chain AS (SELECT id, name, manager_id, 1 AS depth, name::text AS path FROM staff WHERE manager_id IS NULL UNION ALL SELECT s.id, s.name, s.manager_id, c.depth + 1, c.path || ' > ' || s.name FROM staff s JOIN chain c ON s.manager_id = c.id) SELECT depth, path FROM chain ORDER BY path`, 'The whole tree from the top'),
      text: `<p>The first part finds the start (the director). The second part joins staff to the rows found in the previous round. It repeats until a round finds nothing.</p>
<p>Below: the chain of managers above one nurse, and a recursive series of dates.</p>`,
      sql: `WITH RECURSIVE up AS (
  SELECT id, name, manager_id FROM staff WHERE id = 6
  UNION ALL
  SELECT s.id, s.name, s.manager_id FROM staff s JOIN up ON s.id = up.manager_id
)
SELECT * FROM up;
WITH RECURSIVE d(day) AS (SELECT date '2026-01-01' UNION ALL SELECT day + 7 FROM d WHERE day < date '2026-02-01')
SELECT day::text FROM d;`,
      insight: `Always give recursion a way to stop. A cycle in the data (A manages B manages A) loops forever unless you track the path or use the CYCLE clause (PG 14+).` },
    { kind: 'try', title: 'Inlined, MATERIALIZED and NOT MATERIALIZED', short: 'Materialized',
      scene: { type: 'plan', caption: 'MATERIALIZED: the CTE is built in full first (CTE Scan), then filtered.' },
      text: `<p>Referenced once, a CTE is inlined, so <code>WHERE site_id = 3</code> is pushed into it and only that site's rows are read. With MATERIALIZED, the CTE groups every site first and the filter runs on the stored result.</p>
<p>The first statement is the inlined version; the plan on the left is the last, materialized one.</p>`,
      sql: `EXPLAIN (COSTS OFF) WITH per_site AS (SELECT site_id, count(*) AS n FROM patients GROUP BY site_id)
SELECT * FROM per_site WHERE site_id = 3;
WITH per_site AS MATERIALIZED (SELECT site_id, count(*) AS n FROM patients GROUP BY site_id)
SELECT * FROM per_site WHERE site_id = 3;`,
      insight: `Before PG 12 every CTE was materialized, so old advice says "CTEs are optimization fences". Today it's only true for MATERIALIZED, recursive CTEs, CTEs with side effects and (by default) CTEs used more than once.` },
    { kind: 'try', title: 'Data-modifying CTEs', short: 'Modifying CTEs',
      scene: data([[`SELECT count(*) AS still_in_appointments FROM appointments WHERE at < timestamptz '2025-02-02 00:00+00'`, 'appointments before 2 Feb 2025'], [`SELECT count(*) AS in_archive FROM appointments_archive`, 'appointments_archive']]),
      text: `<p>Move old appointments to an archive in one statement. DELETE ... RETURNING feeds the rows it removed straight into the INSERT, inside one transaction.</p>`,
      sql: `CREATE TABLE IF NOT EXISTS appointments_archive (LIKE appointments);
WITH moved AS (
  DELETE FROM appointments WHERE at < timestamptz '2025-02-02 00:00+00' RETURNING *
)
INSERT INTO appointments_archive SELECT * FROM moved;
SELECT count(*) AS archived FROM appointments_archive;`,
      insight: `All parts of a data-modifying WITH see the same snapshot from before the statement, so the main query can't see the CTE's changes by reading the table again. Use RETURNING to pass rows along.` },
    { kind: 'try', title: 'LATERAL: the latest appointment for each of these', short: 'LATERAL',
      scene: { type: 'plan', caption: 'A nested loop: for each of the chosen patients, one parameterized index scan with LIMIT 1.' },
      text: `<p>For 20 chosen patients, LATERAL runs the inner query 20 times, each a quick descent of the index on (patient_id, at DESC). It never touches the other 59,000 appointments.</p>
<p>The first statement uses LEFT JOIN LATERAL, so a patient with no appointments still appears.</p>`,
      sql: `SELECT p.id, last.at, last.kind
FROM patients p
LEFT JOIN LATERAL (SELECT at, kind FROM appointments ap WHERE ap.patient_id = p.id ORDER BY at DESC LIMIT 1) last ON true
WHERE p.id IN (1, 2, 3)
ORDER BY p.id;
SELECT p.id, last.at, last.kind
FROM patients p
CROSS JOIN LATERAL (SELECT at, kind FROM appointments ap WHERE ap.patient_id = p.id ORDER BY at DESC LIMIT 1) last
WHERE p.id BETWEEN 100 AND 119;`,
      insight: `Compare with DISTINCT ON over all appointments: that reads all 60,000 rows to answer for 20 patients. LATERAL is the tool for "the latest row for each of a selected few".` },
    { kind: 'try', title: 'Memoize: caching a repeated inner lookup', short: 'Memoize',
      scene: { type: 'plan', caption: 'Look for Memoize, with Cache Hits and Cache Misses.' },
      text: `<p>3,000 patients point at only 40 sites, so a nested loop that looks up each patient's site would look up the same 40 sites again and again. A <b>Memoize</b> node caches each lookup by its key (site_id), so 2,960 of the 3,000 lookups are cache hits instead of index scans.</p>`,
      sql: `SET enable_hashjoin = off;
SET enable_mergejoin = off;
SELECT count(*), max(s.name)
FROM patients p JOIN sites s ON s.id = p.site_id
WHERE p.id <= 3000;`,
      insight: `The step turns hash and merge joins off so the nested loop, and Memoize, show up on this small data. On production-sized tables the planner picks Memoize by itself when outer keys repeat. The settings go back to normal when you move to another module.` },
    check([
      { q: 'In PG 16, WITH x AS (SELECT ... FROM big) SELECT * FROM x WHERE id = 5, with x used once. Is the filter pushed into x?', o: ['No, CTEs are always fences', 'Yes, the CTE is inlined', 'Only with an index', 'Only if x is recursive'], a: 1, why: 'Since PG 12, single-use side-effect-free CTEs are inlined. MATERIALIZED would block that.' },
      { q: 'You need each of 50 selected patients\' last appointment from a 100-million-row table. Best shape?', o: ['DISTINCT ON over the whole table', 'LEFT JOIN LATERAL (... ORDER BY at DESC LIMIT 1) with an index on (patient_id, at DESC)', 'A recursive CTE', 'GROUP BY patient_id with max(at)'], a: 1, why: 'LATERAL does 50 index descents; the others read every row.' },
      { q: 'What does a Memoize node cache?', o: ['Whole tables', 'Results of the inner side of a nested loop, keyed by the outer row\'s parameter', 'Query plans', 'WAL'], a: 1, why: 'Repeated keys from the outer side hit the cache.' },
    ]),
    teach('Explain LATERAL with the example "latest appointment for each patient on this page of results", including the index it needs and what the plan looks like.'),
  ]
},
{
  id: 'm11', n: '11', phase: 2, title: 'Advanced SQL patterns', mins: 45,
  sub: 'Set operations, upserts and MERGE, bulk writes, aggregation tricks and pagination that stays fast.',
  learn: ['UNION vs UNION ALL', 'INTERSECT and EXCEPT', 'Conditional query branches', 'INSERT ... ON CONFLICT', 'UPSERT patterns', 'MERGE', 'RETURNING', 'Bulk inserts and updates', 'UPDATE FROM', 'DELETE USING', 'UNNEST', 'ARRAY_AGG', 'JSONB aggregation', 'GROUPING SETS, ROLLUP and CUBE', 'Keyset vs OFFSET pagination'],
  setup: trial({ patients: 20000, appts: 0 }) + `
CREATE INDEX ON patients (last_name);
CREATE TABLE ingest (study_id int, external_id text, name text, seen int DEFAULT 1, PRIMARY KEY (study_id, external_id));
INSERT INTO ingest VALUES (1, 'E1', 'Asha'), (1, 'E2', 'Ravi');`,
  steps: [
    topics([
      ['UNION vs UNION ALL', 'UNION removes duplicates, which costs a sort or hash. UNION ALL just appends. Use UNION ALL whenever duplicates are impossible or wanted.'],
      ['INTERSECT and EXCEPT', 'Rows in both inputs, and rows in the first but not the second. Like UNION they deduplicate unless you add ALL.'],
      ['Conditional query branches', 'One query that behaves differently by input, such as "search by id if it looks like an id, else by name". Writing it as UNION ALL of branches with their own WHERE lets each branch use its own index.'],
      ['INSERT ... ON CONFLICT', 'Insert, or when a unique key already exists, DO NOTHING or DO UPDATE. It needs a unique index or constraint to detect the conflict, and it is safe under concurrency.'],
      ['UPSERT patterns', 'ON CONFLICT DO UPDATE SET x = EXCLUDED.x, where EXCLUDED is the row you tried to insert. Add WHERE to skip updates that change nothing.'],
      ['MERGE', 'SQL-standard insert/update/delete in one statement driven by a source (PG 15+, RETURNING from PG 17). Unlike ON CONFLICT it doesn\'t use a unique index, so concurrent MERGEs can still collide.'],
      ['RETURNING', 'Get the rows a write touched back from INSERT, UPDATE, DELETE or MERGE. PG 18 can return both OLD and NEW values.'],
      ['Bulk inserts and updates', 'Many rows per statement: multi-row VALUES, INSERT ... SELECT, unnest() of arrays, or COPY. Far fewer round trips and much less overhead per row.'],
      ['UPDATE ... FROM', 'Update rows using values joined from another table, such as a staging table.'],
      ['DELETE ... USING', 'Delete rows that match a join with another table.'],
      ['UNNEST', 'Turns an array into rows. With several arrays of the same length it zips them into columns: the fastest way to send a batch from Python.'],
      ['ARRAY_AGG', 'The reverse: folds rows into an array, ordered if you add ORDER BY inside the call.'],
      ['JSONB aggregation', 'jsonb_agg makes a JSON array of rows; jsonb_object_agg makes an object from key-value pairs. Handy for building API responses in SQL.'],
      ['GROUPING SETS, ROLLUP, CUBE', 'Several GROUP BYs in one pass: subtotals per region, per site and a grand total. GROUPING() tells you which columns were rolled up.'],
      ['Keyset vs OFFSET pagination', 'OFFSET 10000 reads and discards 10,000 rows. Keyset pagination remembers the last row seen and asks WHERE (last_name, id) > (...), which an index answers directly, at any depth.'],
    ], data(`SELECT * FROM ingest ORDER BY 1, 2`, 'ingest: a table fed by a partner system')),
    { kind: 'try', title: 'UNION, UNION ALL, INTERSECT, EXCEPT', short: 'Set operations',
      scene: { type: 'plan', caption: 'UNION has to deduplicate (look for HashAggregate or Unique). UNION ALL is a plain Append.' },
      text: `<p>Count both ways to see the duplicates UNION removed. The plan on the left is the UNION version.</p>`,
      sql: `SELECT count(*) AS union_all FROM (SELECT site_id FROM patients WHERE status = 'screening' UNION ALL SELECT site_id FROM patients WHERE status = 'Withdrawn') x;
SELECT count(*) AS union_ FROM (SELECT site_id FROM patients WHERE status = 'screening' UNION SELECT site_id FROM patients WHERE status = 'Withdrawn') x;
SELECT count(*) AS both_statuses FROM (SELECT site_id FROM patients WHERE status = 'screening' INTERSECT SELECT site_id FROM patients WHERE status = 'Withdrawn') x;
SELECT site_id FROM patients WHERE status = 'screening' UNION SELECT site_id FROM patients WHERE status = 'Withdrawn';` },
    { kind: 'try', title: 'Conditional branches with UNION ALL', short: 'Branches',
      scene: { type: 'plan', caption: 'With the input written as a constant, the planner drops the false branch entirely. In the prepared version, a One-Time Filter skips it at run time.' },
      text: `<p>A search box takes either a patient id or a last name. One WHERE with OR mixes the two and makes indexing hard. UNION ALL of two branches, each guarded by a test of the input, lets each branch use its own index. The false branch is pruned by a One-Time Filter.</p>`,
      sql: `PREPARE search(text) AS
SELECT id, last_name FROM patients WHERE $1 ~ '^\\d+$' AND id = CASE WHEN $1 ~ '^\\d+$' THEN $1::bigint END
UNION ALL
SELECT id, last_name FROM patients WHERE $1 !~ '^\\d+$' AND last_name = $1;
EXECUTE search('42');
EXECUTE search('Nair');
DEALLOCATE search;
SELECT id, last_name FROM patients WHERE '42' ~ '^\\d+$' AND id = 42 UNION ALL SELECT id, last_name FROM patients WHERE '42' !~ '^\\d+$' AND last_name = '42';`,
      insight: `Module 46 builds a full patient search this way, adding trigram and prefix branches.` },
    { kind: 'try', title: 'Upserts with ON CONFLICT', short: 'ON CONFLICT',
      scene: data(`SELECT * FROM ingest ORDER BY 1, 2`, 'ingest after the step'),
      text: `<p>The feed sends E2 again and a new E3. ON CONFLICT on the primary key updates E2 and inserts E3, atomically, even if another session sends the same rows at the same moment.</p>`,
      sql: `INSERT INTO ingest (study_id, external_id, name) VALUES (1, 'E2', 'Ravi K'), (1, 'E3', 'Meera')
ON CONFLICT (study_id, external_id) DO UPDATE SET name = EXCLUDED.name, seen = ingest.seen + 1
RETURNING study_id, external_id, name, seen, (xmax <> 0) AS was_update;
INSERT INTO ingest (study_id, external_id, name) VALUES (1, 'E3', 'Meera')
ON CONFLICT (study_id, external_id) DO UPDATE SET name = EXCLUDED.name, seen = ingest.seen + 1
WHERE ingest.name IS DISTINCT FROM EXCLUDED.name
RETURNING *;`,
      insight: `The second statement returns nothing: the WHERE skips an update that would change nothing, which saves a new row version, WAL and index work. (xmax &lt;&gt; 0) is a well-known trick to tell an update from an insert in RETURNING. PostgreSQL 18 has a clean way: RETURNING old IS NULL AS was_insert.` },
    { kind: 'try', title: 'MERGE and RETURNING', short: 'MERGE',
      scene: data(`SELECT * FROM ingest ORDER BY 1, 2`, 'ingest after MERGE'),
      text: `<p>MERGE takes a source and says what to do when a row matches and when it doesn't, including deleting. RETURNING with merge_action() (PG 17+) reports what happened to each row. <code>AND NOT s.gone</code> matters when the same feed runs twice: without it, the deleted row would be inserted again.</p>`,
      sql: `MERGE INTO ingest t
USING (VALUES (1, 'E1', 'Asha R', false), (1, 'E3', NULL, true), (1, 'E4', 'Kiran', false)) AS s(study_id, external_id, name, gone)
ON t.study_id = s.study_id AND t.external_id = s.external_id
WHEN MATCHED AND s.gone THEN DELETE
WHEN MATCHED THEN UPDATE SET name = s.name, seen = t.seen + 1
WHEN NOT MATCHED AND NOT s.gone THEN INSERT (study_id, external_id, name) VALUES (s.study_id, s.external_id, s.name)
RETURNING merge_action(), t.*;`,
      insight: `ON CONFLICT is the safe choice for concurrent upserts, because it uses the unique index to lock the key. Two MERGEs inserting the same new key at once can both see "not matched" and one fails with a unique violation.` },
    { kind: 'try', title: 'Bulk writes: unnest, UPDATE FROM, DELETE USING', short: 'Bulk writes',
      scene: data(`SELECT id, status FROM patients WHERE id BETWEEN 1 AND 6 ORDER BY id`, 'patients 1 to 6'),
      text: `<p>A driver can send three arrays as three parameters, and unnest zips them into rows: one statement and one round trip for thousands of rows. Then update from a staging table and delete with a join.</p>`,
      sql: `CREATE TEMP TABLE staging AS
SELECT * FROM unnest(ARRAY[1, 2, 3]::bigint[], ARRAY['screening', 'completed', 'Withdrawn']) AS t(id, new_status);
UPDATE patients p SET status = s.new_status FROM staging s WHERE s.id = p.id AND p.status IS DISTINCT FROM s.new_status;
DELETE FROM patients p USING staging s WHERE s.id = p.id AND s.new_status = 'Withdrawn' AND false;
SELECT p.id, p.status FROM patients p JOIN staging s USING (id) ORDER BY id;`,
      insight: `The DELETE has AND false so it removes nothing here; take it out to see DELETE USING remove patient 3. In SQLAlchemy, executemany with insertmanyvalues or an unnest() insert does the same batching (Module 33).` },
    { kind: 'try', title: 'Aggregating into arrays, JSON and subtotals', short: 'Aggregation',
      scene: data(`SELECT s.region, p.status, count(*) AS n, grouping(s.region, p.status) AS g FROM patients p JOIN sites s ON s.id = p.site_id WHERE p.status IN ('screening', 'Withdrawn') GROUP BY ROLLUP (s.region, p.status) ORDER BY s.region NULLS LAST, p.status NULLS LAST`, 'ROLLUP: per region and status, per region, and a grand total'),
      text: `<p>ROLLUP (region, status) groups by (region, status), then (region), then (), all in one pass. grouping() returns a bitmask of which columns are rolled up, so you can tell a subtotal row from a real NULL.</p>`,
      sql: `SELECT site_id, array_agg(id ORDER BY id) FILTER (WHERE id <= 200) AS first_ids
FROM patients WHERE site_id <= 3 GROUP BY site_id ORDER BY 1;
SELECT jsonb_agg(jsonb_build_object('id', id, 'name', first_name) ORDER BY id) AS as_json_array FROM patients WHERE id <= 3;
SELECT jsonb_object_agg(status, n) AS counts_by_status FROM (SELECT coalesce(status, 'none') AS status, count(*) AS n FROM patients GROUP BY 1) x;
SELECT s.region, p.study_id % 2 AS odd_study, count(*) FROM patients p JOIN sites s ON s.id = p.site_id GROUP BY CUBE (s.region, p.study_id % 2) ORDER BY 1 NULLS LAST, 2 NULLS LAST;` },
    { kind: 'try', title: 'Keyset pagination vs OFFSET', short: 'Pagination',
      scene: { type: 'plan', caption: 'The keyset version: an index range scan that starts right after the last row of the previous page.' },
      text: `<p>Page 200 with OFFSET reads and throws away 3,980 rows first. Keyset pagination passes the last (last_name, id) of the previous page and starts there. Its cost doesn't grow with page depth.</p>
<p>The first statement is OFFSET, drawn as text so you can compare "rows removed" with the keyset plan.</p>`,
      sql: `CREATE INDEX IF NOT EXISTS patients_name_id ON patients (last_name, id);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT id, last_name FROM patients ORDER BY last_name, id OFFSET 3980 LIMIT 20;
SELECT id, last_name FROM patients WHERE (last_name, id) > ('Gupta', 7160) ORDER BY last_name, id LIMIT 20;`,
      insight: `The row comparison (last_name, id) &gt; ('Gupta', 7160) must match the index column order and the ORDER BY. The id tie-breaker makes the order total, so no row is skipped or shown twice.` },
    check([
      { q: 'Two branches can never return the same row, and neither has duplicates of its own. UNION or UNION ALL?', o: ['UNION, always', 'UNION ALL: it skips the deduplication work', 'They cost the same', 'INTERSECT'], a: 1, why: 'UNION sorts or hashes to remove duplicates that can\'t exist.' },
      { q: 'Two API workers upsert the same new patient at the same moment, in READ COMMITTED. Which always ends in one insert and one update?', o: ['MERGE', 'INSERT ... ON CONFLICT (key) DO UPDATE', 'SELECT then INSERT', 'UPDATE then INSERT if 0 rows'], a: 1, why: 'ON CONFLICT uses the unique index to serialize the two inserts; the others can race.' },
      { q: 'Why does OFFSET 100000 LIMIT 20 get slow?', o: ['LIMIT is slow', 'Postgres must produce and discard 100,000 rows before the 20 you want', 'Indexes stop working after 100,000', 'It sorts twice'], a: 1, why: 'Keyset pagination starts at the last seen key instead.' },
    ]),
    teach('Explain how you would ingest a partner feed of 10,000 patients per batch: the statement you\'d use, why it is safe when two batches overlap, and how you\'d avoid rewriting rows that did not change.'),
  ]
},
];
