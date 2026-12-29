import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const ACCT = `CREATE TABLE acct (id int PRIMARY KEY, owner text, balance int NOT NULL CHECK (balance >= 0), version int NOT NULL DEFAULT 1);
INSERT INTO acct VALUES (1, 'Asha', 100), (2, 'Ravi', 100), (3, 'Meera', 100);`;
const Y = 'y', N = 'n';
const MODES = ['ACCESS SHARE', 'ROW SHARE', 'ROW EXCLUSIVE', 'SHARE UPDATE EXCLUSIVE', 'SHARE', 'SHARE ROW EXCLUSIVE', 'EXCLUSIVE', 'ACCESS EXCLUSIVE'];
const CONFLICTS = [[7], [6, 7], [4, 5, 6, 7], [3, 4, 5, 6, 7], [2, 3, 5, 6, 7], [2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 4, 5, 6, 7]];
const TAKEN_BY = ['SELECT', 'SELECT … FOR UPDATE / SHARE', 'INSERT, UPDATE, DELETE, MERGE', 'VACUUM, ANALYZE, CREATE INDEX CONCURRENTLY, VALIDATE CONSTRAINT', 'CREATE INDEX', 'CREATE TRIGGER, some ALTER TABLE', 'REFRESH MATERIALIZED VIEW CONCURRENTLY', 'DROP, TRUNCATE, VACUUM FULL, most ALTER TABLE, LOCK TABLE'];
const lockMatrix = table(['Requested ↓ · held →', ...MODES.map(m => m.split(' ').map(w => w[0]).join('')), 'Taken by'],
  MODES.map((m, i) => [m, ...MODES.map((_, j) => CONFLICTS[i].includes(j) ? '✕' : ''), TAKEN_BY[i]]),
  MODES.map((_, i) => ['', ...MODES.map((_, j) => CONFLICTS[i].includes(j) ? N : Y), '']));

export const P6 = [
{
  id: 'm27', n: '27', phase: 6, title: 'ACID and transactions', mins: 30,
  sub: 'What a transaction promises, how to use savepoints, and what happens when one fails.',
  learn: ['Atomicity', 'Consistency', 'Isolation', 'Durability', 'BEGIN, COMMIT and ROLLBACK', 'SAVEPOINT', 'ROLLBACK TO SAVEPOINT', 'Autocommit', 'Transaction boundaries', 'Transaction failure states', 'Transactional DDL', 'Read-only transactions', 'Transaction retries'],
  setup: ACCT,
  steps: [
    topics([
      ['Atomicity', 'All of a transaction happens or none of it does. A crash or an error halfway leaves no half-finished transfer.'],
      ['Consistency', 'A transaction takes the database from one valid state to another: every constraint holds at commit. The rules are yours (constraints); the database enforces them.'],
      ['Isolation', 'Concurrent transactions don\'t see each other\'s unfinished work, and, depending on the isolation level, don\'t interfere in other ways (Module 28).'],
      ['Durability', 'Once COMMIT returns, the change survives a crash, because its WAL is on disk (Module 43).'],
      ['BEGIN, COMMIT, ROLLBACK', 'BEGIN starts a transaction block, COMMIT makes it permanent, ROLLBACK throws it away.'],
      ['SAVEPOINT', 'A named point inside a transaction you can return to, without abandoning everything before it.'],
      ['ROLLBACK TO SAVEPOINT', 'Undoes everything after the savepoint and keeps the transaction alive. It is how you recover from an error mid-transaction.'],
      ['Autocommit', 'Without BEGIN, each statement is its own transaction. psql works that way by default; Python drivers and SQLAlchemy open a transaction implicitly instead.'],
      ['Transaction boundaries', 'Where a unit of work starts and ends. Too wide and you hold locks and snapshots too long; too narrow and a failure leaves half the work done.'],
      ['Failure states', 'After an error inside a block, Postgres refuses everything ("current transaction is aborted") until you ROLLBACK, or ROLLBACK TO a savepoint taken before the error.'],
      ['Transactional DDL', 'In Postgres, CREATE, ALTER and DROP are transactional: a migration that fails halfway rolls back completely. (A few commands, like CREATE INDEX CONCURRENTLY, can\'t run in a block.)'],
      ['Read-only transactions', 'BEGIN READ ONLY refuses writes. It documents intent, protects against mistakes, and lets SERIALIZABLE read-only transactions use cheaper deferrable snapshots.'],
      ['Retries', 'Serialization failures and deadlocks are normal outcomes, not bugs. The client retries the whole transaction from the start, a few times, with a short backoff.'],
    ], data(`SELECT * FROM acct ORDER BY id`, 'acct')),
    { kind: 'try', title: 'Atomicity: all or nothing', short: 'Atomicity',
      scene: data(`SELECT * FROM acct ORDER BY id`, 'acct after the step'),
      text: `<p>Move 150 from Asha to Ravi. The credit succeeds, then the debit breaks the CHECK (balance >= 0). The error aborts the whole transaction, so Ravi's credit disappears too.</p>`,
      sql: `BEGIN;
UPDATE acct SET balance = balance + 150 WHERE id = 2;
UPDATE acct SET balance = balance - 150 WHERE id = 1;
COMMIT;
SELECT * FROM acct ORDER BY id;`,
      keepGoing: true,
      insight: `COMMIT on a transaction that already failed doesn't commit anything: Postgres answers ROLLBACK. Ravi's balance is still 100.` },
    { kind: 'try', title: 'Savepoints and the aborted state', short: 'Savepoints',
      scene: data(`SELECT * FROM acct ORDER BY id`, 'acct after the step'),
      keepGoing: true,
      text: `<p>This step keeps going after errors, so you can see the aborted state. The first error is caught by ROLLBACK TO SAVEPOINT; the second one has no savepoint to return to, so every later statement is refused until ROLLBACK.</p>`,
      sql: `BEGIN;
UPDATE acct SET balance = balance - 10 WHERE id = 1;
SAVEPOINT before_risky;
UPDATE acct SET balance = balance - 500 WHERE id = 3;
ROLLBACK TO SAVEPOINT before_risky;
UPDATE acct SET balance = balance + 10 WHERE id = 3;
COMMIT;
BEGIN;
SELECT 1 / 0;
SELECT 'refused' AS this_never_runs;
ROLLBACK;` },
    { kind: 'try', title: 'Transactional DDL', short: 'DDL rollback',
      scene: data(`SELECT relname FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r' ORDER BY 1`, 'Tables in this schema'),
      text: `<p>Inside one transaction, create a table, drop acct, and change your mind. ROLLBACK brings acct back with its data, and the new table never existed.</p>`,
      sql: `BEGIN;
CREATE TABLE audit_log (id int, msg text);
DROP TABLE acct;
SELECT relname FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r';
ROLLBACK;
SELECT count(*) AS acct_rows_after_rollback FROM acct;` },
    { kind: 'try', title: 'Read-only transactions and retries', short: 'Read only',
      scene: { type: 'timeline', id: 'rr_conflict', caption: 'A retryable failure on a real Postgres: A\'s REPEATABLE READ update conflicts with B\'s committed change.' },
      text: `<p>READ ONLY refuses writes. On the left, a serialization failure: the right response is to roll back and run the whole transaction again, which then sees B's update and succeeds.</p>`,
      sql: `BEGIN READ ONLY;
SELECT sum(balance) FROM acct;
UPDATE acct SET balance = 0;`,
      err: true,
      insight: `Retry on SQLSTATE 40001 (serialization_failure) and 40P01 (deadlock_detected). Retry the whole transaction, not the failed statement, because its earlier reads may be stale. Modules 30 and 32 show retry loops.` },
    check([
      { q: 'One transaction debits an account, then its credit to another account fails a constraint. What does the database contain afterwards?', o: ['The debit only', 'Neither change: the transaction is rolled back as a unit', 'The credit only', 'It depends on autocommit'], a: 1, why: 'Atomicity: all or nothing.' },
      { q: 'After an error inside BEGIN, every statement fails with "current transaction is aborted". You took a savepoint before the error. How do you continue and keep the work before it?', o: ['Run COMMIT', 'ROLLBACK TO the savepoint', 'Restart Postgres', 'Wait'], a: 1, why: 'COMMIT and plain ROLLBACK also end the error state, but they undo the whole transaction.' },
      { q: 'A migration does CREATE TABLE, ALTER TABLE and an UPDATE in one transaction, and the UPDATE fails. What is left?', o: ['The new table', 'Nothing: DDL is transactional in Postgres', 'A broken schema', 'Half the UPDATE'], a: 1, why: 'Postgres rolls back DDL like any other change.' },
    ]),
    teach('Explain atomicity and savepoints to a backend developer using a money transfer example, including what happens to the transaction after an error and how a retry should work.'),
  ]
},
{
  id: 'm28', n: '28', phase: 6, title: 'Isolation levels', mins: 40,
  sub: 'What each isolation level prevents, shown with two real sessions side by side.',
  learn: ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE', 'Dirty reads', 'Non-repeatable reads', 'Phantom reads', 'Lost updates', 'Write skew', 'Serialization anomalies', 'Serializable Snapshot Isolation', 'Statement vs transaction snapshots'],
  setup: ACCT,
  steps: [
    topics([
      ['READ UNCOMMITTED', 'Accepted as a keyword, but Postgres runs it as READ COMMITTED. Postgres never shows you uncommitted data.'],
      ['READ COMMITTED', 'The default. Each statement sees data committed before that statement started. If a row you update was changed meanwhile, Postgres waits, then re-checks your WHERE on the newest version.'],
      ['REPEATABLE READ', 'One snapshot for the whole transaction, taken at its first statement. You never see other transactions\' later commits. Updating a row someone else changed after your snapshot fails with a serialization error.'],
      ['SERIALIZABLE', 'Like REPEATABLE READ, plus Postgres watches for patterns of reads and writes that no serial order could produce, and fails one transaction when it finds them.'],
      ['Dirty read', 'Seeing another transaction\'s uncommitted change. Impossible in Postgres at every level.'],
      ['Non-repeatable read', 'Reading a row twice in one transaction and getting different values, because someone committed in between. Possible in READ COMMITTED.'],
      ['Phantom read', 'Running the same query twice and getting new rows that match. The SQL standard allows it in REPEATABLE READ, but Postgres\'s snapshots prevent it there too.'],
      ['Lost update', 'Two transactions read a value, both compute a new one and write it; the second write erases the first. READ COMMITTED allows it if you compute in the app; REPEATABLE READ turns it into an error.'],
      ['Write skew', 'Two transactions each read a shared condition ("two doctors on call"), each change different rows, and together break the rule. Only SERIALIZABLE catches it.'],
      ['Serialization anomaly', 'Any outcome impossible if the transactions had run one after another. Write skew is the classic example.'],
      ['Serializable Snapshot Isolation (SSI)', 'Postgres\'s SERIALIZABLE: snapshots plus SIRead locks that track what each transaction read, to detect dangerous read/write dependency cycles without blocking readers.'],
      ['Statement vs transaction snapshots', 'READ COMMITTED takes a new snapshot per statement; REPEATABLE READ and SERIALIZABLE take one per transaction.'],
    ], html(table(['Level', 'Dirty read', 'Non-repeatable read', 'Phantom', 'Lost update', 'Write skew'],
      [['Read committed (default)', 'prevented', 'possible', 'possible', 'possible (app-side read-modify-write)', 'possible'], ['Repeatable read', 'prevented', 'prevented', 'prevented in Postgres', 'error, then retry', 'possible'], ['Serializable', 'prevented', 'prevented', 'prevented', 'error, then retry', 'error, then retry']],
      [['', Y, 'm', 'm', 'm', 'm'], ['', Y, Y, Y, Y, 'm'], ['', Y, Y, Y, Y, Y]]) + `<p class="small">Postgres treats READ UNCOMMITTED as READ COMMITTED.</p>`)),
    { kind: 'try', title: 'Non-repeatable reads, and the fix', short: 'Non-repeatable',
      scene: { type: 'timeline', id: 'nonrepeatable', caption: 'Top: READ COMMITTED, A sees 100 then 50. Bottom: REPEATABLE READ, A keeps seeing 50 after B changes it to 25.' },
      text: `<p>Read the timeline top to bottom. Then check the levels in this session. SHOW confirms READ UNCOMMITTED is accepted, though it behaves as READ COMMITTED.</p>`,
      sql: `SHOW default_transaction_isolation;
BEGIN ISOLATION LEVEL READ UNCOMMITTED;
SHOW transaction_isolation;
COMMIT;` },
    { kind: 'try', title: 'Phantoms: new rows appearing', short: 'Phantoms',
      scene: { type: 'timeline', id: 'phantom', caption: 'A counts accounts with balance ≥ 100 twice while B inserts one. READ COMMITTED: 2 then 3. REPEATABLE READ: 3 then still 3.' },
      text: `<p>A phantom is a whole new row matching your condition. Postgres's REPEATABLE READ prevents it, which is stronger than the SQL standard requires. In one session you can see the snapshot staying put: it is taken once and reused.</p>`,
      sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT pg_current_snapshot() AS first_statement;
SELECT count(*) FROM acct;
SELECT pg_current_snapshot() AS later_statement_same_snapshot;
COMMIT;` },
    { kind: 'try', title: 'Lost updates', short: 'Lost update',
      scene: { type: 'timeline', id: 'lostupdate', caption: 'Both read 100. A writes 110, B writes 120 after waiting for A. A\'s +10 is lost: final 120, not 130.' },
      text: `<p>Classic app bug: read the balance into Python, add to it, write it back. In READ COMMITTED, B waits for A's lock, then simply overwrites. Module 30 fixes it three ways; the simplest is to let SQL do the arithmetic: <code>SET balance = balance + 20</code>.</p>`,
      sql: `SELECT id, balance FROM acct WHERE id = 1;` },
    { kind: 'try', title: 'Write skew, caught only by SERIALIZABLE', short: 'Write skew',
      scene: { type: 'timeline', id: 'writeskew_ser', caption: 'Rule: at least one doctor on call. Under SERIALIZABLE, B\'s commit fails, so the rule holds.' },
      text: `<p>Alice and Bob are both on call. Each checks "are 2 on call?" and goes off call. They change different rows, so no lock conflicts. Under REPEATABLE READ both commit and nobody is on call (recording <i>writeskew_rr</i>). Under SERIALIZABLE, Postgres sees the cycle and fails one.</p>
<p>In this session, see the SIRead locks a SERIALIZABLE transaction takes on what it reads.</p>`,
      sql: `BEGIN ISOLATION LEVEL SERIALIZABLE;
SELECT * FROM acct WHERE id = 2;
SELECT locktype, relation::regclass, page, tuple, mode FROM pg_locks WHERE pid = pg_backend_pid() AND mode = 'SIReadLock';
COMMIT;`,
      insight: `SIRead locks never block anyone. They only record what was read so conflicts can be detected at commit. Without an index, a SERIALIZABLE query locks whole relations, causing more false failures: index your SERIALIZABLE queries.` },
    { kind: 'try', title: 'READ COMMITTED re-checks updated rows', short: 'Re-check',
      scene: { type: 'timeline', id: 'recheck', caption: 'B\'s UPDATE waits for A, then re-checks balance >= 100 on the new version: account 1 (now 50) is skipped.' },
      text: `<p>In READ COMMITTED, an UPDATE that waited for another transaction re-evaluates its WHERE clause against the row as committed, rather than failing. Usually that's what you want; sometimes it surprises people, because the statement's other rows came from an older snapshot.</p>`,
      sql: `SELECT id, balance FROM acct ORDER BY id;` },
    check([
      { q: 'Which anomaly can happen in Postgres REPEATABLE READ?', o: ['Dirty read', 'Write skew', 'Non-repeatable read', 'Phantom read'], a: 1, why: 'Snapshot isolation prevents the others; write skew needs SERIALIZABLE.' },
      { q: 'You set READ UNCOMMITTED. Can you see another session\'s uncommitted insert?', o: ['Yes', 'No, Postgres runs it as READ COMMITTED', 'Only with an index', 'Only as superuser'], a: 1, why: 'Postgres never exposes uncommitted data.' },
      { q: 'Under REPEATABLE READ your UPDATE fails with "could not serialize access due to concurrent update". The right reaction?', o: ['Retry the statement', 'Roll back and retry the whole transaction', 'Switch to READ UNCOMMITTED', 'Ignore it'], a: 1, why: 'Your snapshot is stale; the whole unit of work must start again.' },
    ]),
    teach('Teach isolation levels with two stories: the lost +10 on a balance and the two doctors who both went off call. Say which level prevents each and what the app must do in return.'),
  ]
},
{
  id: 'm29', n: '29', phase: 6, title: 'PostgreSQL locking', mins: 40,
  sub: 'Table locks, row locks, advisory and predicate locks, deadlocks, lock queues and timeouts.',
  learn: ['Table-level locks', 'ACCESS SHARE', 'ROW SHARE', 'ROW EXCLUSIVE', 'SHARE UPDATE EXCLUSIVE', 'SHARE', 'SHARE ROW EXCLUSIVE', 'EXCLUSIVE', 'ACCESS EXCLUSIVE', 'Row-level locks', 'SELECT FOR UPDATE', 'FOR NO KEY UPDATE', 'FOR SHARE', 'FOR KEY SHARE', 'NOWAIT', 'SKIP LOCKED', 'Advisory locks', 'Transaction-level advisory locks', 'Predicate locks', 'Lock compatibility', 'Deadlocks', 'Lock queues', 'lock_timeout', 'statement_timeout'],
  setup: ACCT + `
CREATE TABLE visits (id int PRIMARY KEY, acct_id int REFERENCES acct);`,
  steps: [
    topics([
      ['Table-level locks', 'Eight modes, taken automatically by each command and held until the transaction ends. Most of them don\'t conflict with each other; the matrix on the left shows which do.'],
      ['ACCESS SHARE', 'Taken by SELECT. Conflicts only with ACCESS EXCLUSIVE.'],
      ['ROW SHARE', 'Taken by SELECT ... FOR UPDATE / SHARE. Conflicts with EXCLUSIVE and ACCESS EXCLUSIVE.'],
      ['ROW EXCLUSIVE', 'Taken by INSERT, UPDATE, DELETE and MERGE. Writers don\'t block each other at table level, only on the same rows.'],
      ['SHARE UPDATE EXCLUSIVE', 'VACUUM, ANALYZE, CREATE INDEX CONCURRENTLY, VALIDATE CONSTRAINT. Conflicts with itself, so two of these can\'t run on one table at once.'],
      ['SHARE', 'CREATE INDEX (not concurrent). Blocks writes, allows reads.'],
      ['SHARE ROW EXCLUSIVE', 'CREATE TRIGGER and some ALTER TABLE forms. Blocks writes and other SHARE ROW EXCLUSIVE.'],
      ['EXCLUSIVE', 'REFRESH MATERIALIZED VIEW CONCURRENTLY. Allows only plain reads.'],
      ['ACCESS EXCLUSIVE', 'DROP, TRUNCATE, VACUUM FULL, most ALTER TABLE, LOCK TABLE. Blocks everything, reads included.'],
      ['Row-level locks', 'Stored in the row itself (its xmax and flag bits), not in shared memory, so locking a million rows costs no lock-table space. Taken by writes and by SELECT ... FOR ....'],
      ['FOR UPDATE', 'The strongest row lock: you intend to delete the row or change its key. Taken by DELETE and by updates of key columns.'],
      ['FOR NO KEY UPDATE', 'Taken by ordinary UPDATEs that don\'t change a key. Doesn\'t block FOR KEY SHARE, so foreign key checks can proceed.'],
      ['FOR SHARE', 'Read-lock: others can read and share-lock, nobody can update or delete until you finish.'],
      ['FOR KEY SHARE', 'The weakest: only stops the key from changing or the row being deleted. Taken by foreign key checks on the parent row.'],
      ['NOWAIT', 'Fail at once instead of waiting if the row is locked.'],
      ['SKIP LOCKED', 'Silently skip locked rows: the building block of job queues where many workers take different jobs.'],
      ['Advisory locks', 'Locks on numbers you choose, with meaning only to your app: pg_advisory_lock(42) for "only one worker runs the nightly sync". Session-level ones last until you unlock or disconnect.'],
      ['Transaction-level advisory locks', 'pg_advisory_xact_lock(42) is released automatically at commit or rollback, so it can\'t leak.'],
      ['Predicate locks', 'SIRead locks taken by SERIALIZABLE transactions to record what they read. They never block; they feed conflict detection.'],
      ['Compatibility', 'Two locks conflict if their modes are marked in the matrix. A request waits for every conflicting lock held, and for conflicting requests ahead of it in the queue.'],
      ['Deadlocks', 'A waits for B and B waits for A. After deadlock_timeout (1 s) Postgres checks for cycles and cancels one transaction with an error.'],
      ['Lock queues', 'Requests wait in order. An ALTER TABLE waiting behind one slow SELECT blocks every later SELECT too, because they queue behind its ACCESS EXCLUSIVE request.'],
      ['lock_timeout', 'Give up waiting for a lock after this long. Set it low (like 2 s) in migrations so a blocked ALTER fails instead of freezing the app.'],
      ['statement_timeout', 'Cancel any statement running longer than this, whether waiting or working.'],
    ], html(lockMatrix + '<p class="small">✕ = the two modes conflict. Each column is a mode already held, abbreviated by its initials.</p>')),
    { kind: 'try', title: 'Which locks each command takes', short: 'Table locks',
      scene: html(lockMatrix),
      text: `<p>Inside one transaction, run a read, a write, a row lock and an index build, and list the locks this session holds. All of them stay until COMMIT or ROLLBACK.</p>`,
      sql: `BEGIN;
SELECT count(*) FROM acct;
UPDATE acct SET balance = balance + 1 WHERE id = 1;
SELECT * FROM acct WHERE id = 2 FOR UPDATE;
CREATE INDEX acct_owner ON acct (owner);
SELECT relation::regclass AS on_rel, mode, granted FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'relation' AND relation <> 'pg_locks'::regclass ORDER BY 1, 2;
ROLLBACK;` },
    { kind: 'try', title: 'Row locks live in the row', short: 'Row locks',
      scene: { type: 'timeline', id: 'forupdate', caption: 'A locks row 1 FOR UPDATE. B can still read it, NOWAIT fails at once, and a waiting FOR UPDATE gets the row after A commits, seeing A\'s change.' },
      text: `<p>A row lock is recorded in the tuple: its xmax becomes your xid and flag bits say "locked only, not deleted". Look at the page while holding three different row locks.</p>`,
      sql: `BEGIN;
SELECT * FROM acct WHERE id = 1 FOR UPDATE;
SELECT * FROM acct WHERE id = 2 FOR SHARE;
SELECT * FROM acct WHERE id = 3 FOR KEY SHARE;
SELECT lp, t_xmax, (t_infomask & 128) > 0 AS lock_only, (t_infomask & 64) > 0 AS excl_bit, (t_infomask & 16) > 0 AS keyshare_bit, (t_infomask2 & 8192) > 0 AS keys_updated
FROM heap_page_items(get_raw_page('acct', 0)) WHERE t_xmax <> 0 ORDER BY lp;
ROLLBACK;`,
      insight: `FOR SHARE is the exclusive and key-share bits together; FOR UPDATE adds "keys updated". Because row locks are in the rows, Postgres has no lock escalation: locking a million rows writes a million tuples' headers instead.` },
    { kind: 'try', title: 'Weak locks for foreign keys', short: 'KEY SHARE',
      scene: { type: 'timeline', id: 'fk_keyshare', caption: 'A updates a parent row (FOR NO KEY UPDATE). B inserts a child pointing at it: its FK check takes FOR KEY SHARE, which doesn\'t conflict, so it goes through.' },
      text: `<p>Before PG 9.3, inserting a child row blocked behind any update of its parent. The four row-lock strengths fix that: an update that doesn't touch the key takes FOR NO KEY UPDATE, and FK checks take FOR KEY SHARE.</p>`,
      sql: `SELECT 'FOR KEY SHARE' AS requested, 'conflicts only with FOR UPDATE' AS rule
UNION ALL SELECT 'FOR SHARE', 'conflicts with FOR NO KEY UPDATE and FOR UPDATE'
UNION ALL SELECT 'FOR NO KEY UPDATE', 'conflicts with FOR SHARE, FOR NO KEY UPDATE, FOR UPDATE'
UNION ALL SELECT 'FOR UPDATE', 'conflicts with all four';` },
    { kind: 'try', title: 'Deadlocks', short: 'Deadlocks',
      scene: { type: 'timeline', id: 'deadlock', caption: 'A locks 1 then wants 2; B locks 2 then wants 1. Postgres cancels B with "deadlock detected"; A continues.' },
      text: `<p>Deadlocks come from taking the same locks in different orders. The fix is to always lock in one consistent order, such as by id, and to retry the transaction that was cancelled.</p>`,
      sql: `-- consistent order: lock both accounts, lowest id first, before changing either
BEGIN;
SELECT id FROM acct WHERE id IN (2, 1) ORDER BY id FOR UPDATE;
UPDATE acct SET balance = balance - 10 WHERE id = 2;
UPDATE acct SET balance = balance + 10 WHERE id = 1;
COMMIT;` },
    { kind: 'try', title: 'Lock queues and timeouts', short: 'Queues and timeouts',
      scene: { type: 'timeline', id: 'lockqueue', caption: 'A holds ACCESS SHARE from a SELECT in an open transaction. B\'s ALTER TABLE waits for ACCESS EXCLUSIVE, and would block every new query behind it.' },
      text: `<p>A slow or idle-in-transaction reader can turn a 10 ms ALTER TABLE into an outage: the ALTER waits, and every new query waits behind the ALTER. The other recording, <i>timeouts</i>, shows the protection: lock_timeout makes the waiter give up.</p>`,
      sql: `SET lock_timeout = '2s';
SET statement_timeout = '30s';
SHOW lock_timeout;
RESET lock_timeout; RESET statement_timeout;`,
      insight: `Migrations: SET lock_timeout = '2s' (or less), and retry the DDL in a loop. Better to fail fast and try again than to queue the whole application behind you. Timeouts are not enforced in this in-browser Postgres, so the recordings come from a real server.` },
    { kind: 'try', title: 'SKIP LOCKED and advisory locks', short: 'Advisory',
      scene: { type: 'timeline', id: 'advisory', caption: 'Only one session can hold advisory lock 42 at a time.' },
      text: `<p>Advisory locks are numbers your app agrees on. Use the transaction-level form where possible so the lock can't outlive the work. The <i>skiplocked</i> recording shows two workers taking different jobs.</p>`,
      sql: `BEGIN;
SELECT pg_advisory_xact_lock(42);
SELECT locktype, objid, mode FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'advisory';
COMMIT;
SELECT count(*) AS advisory_locks_after_commit FROM pg_locks WHERE locktype = 'advisory';` },
    check([
      { q: 'A long SELECT is running on orders. You run ALTER TABLE orders ADD COLUMN note text. What happens to new SELECTs on orders?', o: ['They run normally', 'They queue behind the ALTER\'s ACCESS EXCLUSIVE request until the long SELECT ends', 'They fail', 'They read the new column'], a: 1, why: 'Lock requests are queued; use lock_timeout in migrations.' },
      { q: 'Which pair of table locks does NOT conflict?', o: ['ROW EXCLUSIVE and SHARE', 'ROW EXCLUSIVE and ROW EXCLUSIVE', 'ACCESS SHARE and ACCESS EXCLUSIVE', 'SHARE UPDATE EXCLUSIVE and itself'], a: 1, why: 'Concurrent writers only conflict on the same rows.' },
      { q: 'Two transfers deadlock now and then. Best fix?', o: ['Raise deadlock_timeout', 'Lock rows in a consistent order (e.g. by id) and retry on deadlock errors', 'Use READ UNCOMMITTED', 'Add indexes'], a: 1, why: 'Same order removes the cycle; retries handle the rest.' },
    ]),
    teach('Explain to your team why an innocent-looking ALTER TABLE froze production, using the words lock queue, ACCESS EXCLUSIVE and lock_timeout, and what your migration checklist will say from now on.'),
  ]
},
{
  id: 'm30', n: '30', phase: 6, title: 'Concurrency design patterns', mins: 45,
  sub: 'Patterns that keep concurrent updates correct: atomic updates, version columns, upserts, idempotency, queues and outboxes.',
  learn: ['Optimistic locking', 'Pessimistic locking', 'Atomic updates', 'Read-modify-write races', 'Compare-and-swap', 'Version columns', 'Lost update prevention', 'Concurrent upserts', 'Idempotency keys', 'Database-backed job queues', 'Consistent lock ordering', 'Deadlock retries', 'Serialization failure retries', 'Transactional outbox', 'Distributed transaction limits'],
  setup: ACCT + `
CREATE TABLE prof (id int PRIMARY KEY, profile jsonb NOT NULL, version int NOT NULL DEFAULT 1);
INSERT INTO prof VALUES (1, '{"lang": "en", "tags": []}');`,
  steps: [
    topics([
      ['Optimistic locking', 'Don\'t lock; at write time, check nobody changed the row since you read it (a version or timestamp). If they did, reload and retry. Good when conflicts are rare and the read happens long before the write, such as a form.'],
      ['Pessimistic locking', 'Lock the row when you read it (SELECT ... FOR UPDATE) so nobody can change it until you commit. Good when conflicts are common and the transaction is short.'],
      ['Atomic updates', 'Let the database compute: UPDATE ... SET n = n + 1. No read in the app, so nothing to go stale. The simplest fix whenever it fits.'],
      ['Read-modify-write race', 'Read into the app, change, write back. Two of these interleaved lose one change. The root cause of most lost updates.'],
      ['Compare-and-swap', 'UPDATE ... WHERE id = $1 AND version = $2: the write succeeds only if the row is still what you read. Check the row count.'],
      ['Version columns', 'An integer incremented on every write. SQLAlchemy\'s version_id_col does compare-and-swap for you (Module 32).'],
      ['Preventing lost updates', 'Atomic SQL, compare-and-swap, SELECT FOR UPDATE, or REPEATABLE READ with retries. Pick one per write path and use it consistently.'],
      ['Concurrent upserts', 'INSERT ... ON CONFLICT on a unique key is safe under concurrency: one inserts, the other updates or does nothing. Check-then-insert is not.'],
      ['Idempotency keys', 'The client sends a unique key per logical request; a unique constraint on it makes retries of the same request harmless.'],
      ['Job queues', 'SELECT ... FOR UPDATE SKIP LOCKED LIMIT n lets many workers each grab different jobs without blocking. Mark done in the same transaction.'],
      ['Consistent lock ordering', 'Always lock rows and tables in the same order (by id, by table name) so no cycle, and so no deadlock, can form.'],
      ['Deadlock retries', 'Even with care, deadlocks happen. Catch SQLSTATE 40P01, roll back, retry with a small random delay.'],
      ['Serialization retries', 'Under REPEATABLE READ or SERIALIZABLE, catch 40001 and retry the whole transaction. Keep transactions short so retries are cheap.'],
      ['Transactional outbox', 'To "update the row and publish an event" reliably, insert the event into an outbox table in the same transaction; a separate worker publishes and marks it sent.'],
      ['Distributed transaction limits', 'A transaction can\'t span Postgres and Kafka, or two services. Two-phase commit (PREPARE TRANSACTION) exists but is off by default and fragile. Prefer outboxes, idempotency and reconciliation.'],
    ], html(table(['Pattern', 'How', 'Best when'], [['Atomic SQL', 'SET x = x + 1, jsonb_set(...)', 'The change can be written as an expression'], ['Pessimistic', 'SELECT ... FOR UPDATE, then UPDATE', 'Short transactions, frequent conflicts'], ['Optimistic', 'UPDATE ... WHERE version = $v; check rowcount', 'Long think time, rare conflicts'], ['Upsert', 'INSERT ... ON CONFLICT', 'Create-or-update by a unique key'], ['SKIP LOCKED', 'FOR UPDATE SKIP LOCKED LIMIT n', 'Work queues with many workers']]))),
    { kind: 'try', title: 'The JSONB lost update, and the atomic fix', short: 'JSONB race',
      scene: { type: 'timeline', id: 'jsonb_lost', caption: 'Two services read the profile, each changes a different key in Python and writes the whole document back. A\'s language change is lost.' },
      text: `<p>This is the bug that bites services sharing a JSONB profile. Each writes the whole document, so the later write erases the earlier one's change even though they edited different keys. The recording <i>jsonb_atomic</i> fixes it with jsonb_set in SQL: B waits for A's row lock, then applies its change to A's committed version.</p>`,
      sql: `UPDATE prof SET profile = jsonb_set(profile, '{lang}', '"hi"') WHERE id = 1;
UPDATE prof SET profile = jsonb_set(profile, '{tags}', coalesce(profile -> 'tags', '[]') || '"vip"') WHERE id = 1;
SELECT profile FROM prof WHERE id = 1;`,
      insight: `jsonb_set and || run on the current row version inside the UPDATE, after any row lock wait, so concurrent edits to different keys both survive. Keep the coalesce: jsonb_set returns NULL if the new value is NULL, so on a profile without tags it would wipe the whole document. Building the whole document in Python never does.` },
    { kind: 'try', title: 'Optimistic locking with a version column', short: 'Optimistic',
      scene: { type: 'timeline', id: 'optimistic', caption: 'Both read version 1. A\'s compare-and-swap succeeds (version becomes 2); B\'s matches no row, so B knows to reload.' },
      text: `<p>The UPDATE only succeeds if the version is still the one you read. UPDATE 0 (no rows) is the signal: someone changed it; reload, re-apply the user's change and retry, or show a conflict.</p>`,
      sql: `SELECT profile, version FROM prof WHERE id = 1;
UPDATE prof SET profile = profile || '{"consent": true}', version = version + 1 WHERE id = 1 AND version = 1 RETURNING version;
UPDATE prof SET profile = profile || '{"consent": false}', version = version + 1 WHERE id = 1 AND version = 1 RETURNING version;` },
    { kind: 'try', title: 'Idempotency keys', short: 'Idempotency',
      scene: data(`SELECT * FROM requests ORDER BY created_at`, 'requests'),
      text: `<p>A mobile client times out and resends the same "enroll patient" request. The idempotency key's unique constraint makes the second attempt a no-op, and RETURNING tells you which attempt did the work.</p>`,
      sql: `CREATE TABLE requests (key uuid PRIMARY KEY, result jsonb, created_at timestamptz DEFAULT clock_timestamp());
INSERT INTO requests (key, result) VALUES ('6f1b6c2e-8a51-4e5b-9d0c-2f0f6a9e1a11', '{"enrolled": 42}') ON CONFLICT (key) DO NOTHING RETURNING 'did the work' AS outcome;
INSERT INTO requests (key, result) VALUES ('6f1b6c2e-8a51-4e5b-9d0c-2f0f6a9e1a11', '{"enrolled": 42}') ON CONFLICT (key) DO NOTHING RETURNING 'did the work' AS outcome;
SELECT result AS stored_result_for_the_retry FROM requests WHERE key = '6f1b6c2e-8a51-4e5b-9d0c-2f0f6a9e1a11';`,
      insight: `Do the real work and the key insert in the same transaction, so either both happen or neither does. The second INSERT returned no row: return the stored result instead of doing the work again.` },
    { kind: 'try', title: 'A job queue with SKIP LOCKED', short: 'Job queue',
      scene: { type: 'timeline', id: 'skiplocked', caption: 'Two workers: A takes jobs 1 and 2, B skips them and takes 3 and 4. Nobody waits.' },
      text: `<p>Claim and mark jobs in one statement: the CTE locks up to 2 free jobs, skipping any another worker holds, and the UPDATE marks them taken.</p>`,
      sql: `CREATE TABLE jobs (id int PRIMARY KEY, status text NOT NULL DEFAULT 'queued', taken_at timestamptz);
INSERT INTO jobs (id) SELECT generate_series(1, 6);
WITH next AS (
  SELECT id FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 2 FOR UPDATE SKIP LOCKED
)
UPDATE jobs j SET status = 'running', taken_at = now() FROM next WHERE j.id = next.id RETURNING j.id;`,
      insight: `Index the queue on the condition you poll (a partial index WHERE status = 'queued' stays tiny) and delete or archive finished jobs, or the queue table bloats and polling slows down.` },
    { kind: 'try', title: 'Transactional outbox and the limits of 2PC', short: 'Outbox',
      scene: data(`SELECT * FROM outbox ORDER BY id`, 'outbox'),
      text: `<p>The status change and its event commit together or not at all. A separate publisher reads unsent rows, publishes them, and only then marks them sent. If it crashes in between, it sends them again: at least once, so consumers must be idempotent. Marking them first would lose events in the same crash.</p>
<p>The last statement tries two-phase commit, which is off by default (max_prepared_transactions = 0).</p>`,
      sql: `CREATE TABLE outbox (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, topic text, payload jsonb, sent_at timestamptz);
BEGIN;
UPDATE acct SET balance = balance - 20 WHERE id = 1;
INSERT INTO outbox (topic, payload) VALUES ('balance.changed', '{"acct": 1, "delta": -20}');
COMMIT;
-- the publisher: read a batch and keep it locked
BEGIN;
SELECT id, topic, payload FROM outbox WHERE sent_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED;
-- here the program sends these events and waits for the broker's answer, then marks the ids it sent
UPDATE outbox SET sent_at = now() WHERE id = ANY ('{1}') RETURNING id, sent_at IS NOT NULL AS sent;
COMMIT;
BEGIN;
UPDATE acct SET balance = balance + 1 WHERE id = 2;
PREPARE TRANSACTION 'tx-1';`,
      err: true },
    check([
      { q: 'Two services read the same JSONB profile. Each edits a different key in Python, then both write the whole document back (READ COMMITTED). What happens?', o: ['Both changes survive', 'The later write erases the earlier one\'s change', 'Postgres merges them', 'Deadlock'], a: 1, why: 'Whole-document writes race. Use jsonb_set in SQL, FOR UPDATE, or a version column.' },
      { q: 'Optimistic update: UPDATE ... WHERE id = 7 AND version = 3 reports UPDATE 0. Meaning?', o: ['Row 7 was deleted, always', 'Someone changed (or deleted) the row since you read version 3; reload and retry or report a conflict', 'Success', 'Index missing'], a: 1, why: 'Zero rows matched the version you expected.' },
      { q: 'How do you make sure an event is published if, and only if, a row change commits?', o: ['Publish to Kafka inside the transaction', 'Insert into an outbox table in the same transaction and publish from it afterwards', 'Use a trigger to call HTTP', 'Two-phase commit by default'], a: 1, why: 'The outbox row commits atomically with the change; publishing follows soon after and is retried until done, so consumers may see it twice.' },
    ]),
    teach('Explain how you would stop concurrent services from overwriting each other\'s changes to a patient profile: compare atomic jsonb_set, SELECT FOR UPDATE and a version column, and say which you\'d choose for each write path.'),
  ]
},
];
