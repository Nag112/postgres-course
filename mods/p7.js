import { topics, teach, check, stack, boxes, table, html, data, trial } from './h.js';

const code = (id, caption) => ({ type: 'code', id, caption });
const SETUP = `CREATE TABLE sites (id int PRIMARY KEY, name varchar(50) NOT NULL);
CREATE TABLE patients (id int PRIMARY KEY, name varchar(50) NOT NULL, status varchar(20) NOT NULL DEFAULT 'new',
  site_id int NOT NULL REFERENCES sites, profile jsonb NOT NULL DEFAULT '{}', raw jsonb NOT NULL DEFAULT '{}', version int NOT NULL DEFAULT 1);
INSERT INTO sites SELECT g, 'Site ' || g FROM generate_series(1, 3) g;
INSERT INTO patients (id, name, site_id, profile) SELECT i * 10 + j, 'P' || i || j, i, '{"lang": "en", "tags": []}' FROM generate_series(1, 3) i, generate_series(1, 3) j;`;
const FASTAPI = `<pre style="margin:0;background:var(--code);border:1px solid var(--rule);border-radius:10px;padding:10px 12px;font:12.5px/1.5 'IBM Plex Mono',monospace;white-space:pre-wrap">engine = create_async_engine(DSN, pool_size=10, max_overflow=5,
                             pool_pre_ping=True, pool_recycle=1800)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)

async def get_session():
    async with SessionLocal() as session:   # one session per request
        yield session                       # closed (connection returned) after the response

@app.post("/patients/{pid}/enroll")
async def enroll(pid: int, s: AsyncSession = Depends(get_session)):
    async with s.begin():                   # one transaction for the whole unit of work
        p = await s.get(Patient, pid, with_for_update=True)
        p.status = "enrolled"
        s.add(Outbox(topic="patient.enrolled", payload={"id": pid}))
    return {"ok": True}                     # committed here, before the response</pre>`;

export const P7 = [
{
  id: 'm31', n: '31', phase: 7, title: 'SQLAlchemy fundamentals', mins: 35,
  sub: 'Engines, connections and sessions, the unit of work, the identity map and object states.',
  learn: ['Core vs ORM', 'Engine', 'Connection', 'Session', 'Session lifecycle', 'Unit of Work', 'Identity Map', 'Object states', 'Pending, persistent, detached, transient', 'Dirty tracking', 'ORM relationships', 'AsyncSession', 'Async drivers'],
  setup: SETUP,
  steps: [
    topics([
      ['Core vs ORM', 'Core is SQL built from Python objects (select(), insert(), Table) that returns rows. The ORM maps classes to tables and returns objects whose changes it tracks and writes back for you. Both produce the same SQL underneath.'],
      ['Engine', 'create_engine(url) holds the dialect, the driver and a connection pool. Make one per database per process, at start-up.'],
      ['Connection', 'engine.connect() checks a real database connection out of the pool. Returning it to the pool (close) ends any open transaction with a rollback.'],
      ['Session', 'The ORM\'s workspace: it holds objects you loaded or added, tracks their changes, and talks to the database through a connection it borrows when needed.'],
      ['Session lifecycle', 'Create, use for one unit of work (often one request), commit or roll back, close. A session is cheap; don\'t keep one around between requests.'],
      ['Unit of Work', 'The session collects all pending inserts, updates and deletes, orders them by dependencies (parents before children) and sends them in one flush.'],
      ['Identity Map', 'Within one session, each database row is represented by exactly one Python object. Loading the same primary key twice returns the same object, without a second query for get().'],
      ['Object states', 'transient (new, not in a session), pending (added, not flushed), persistent (in the session and the database), detached (was persistent, session closed), deleted.'],
      ['Pending and friends', 'add() makes an object pending; flush() makes it persistent by INSERTing; rollback() returns never-committed pending or persistent objects to transient; close() detaches.'],
      ['Dirty tracking', 'Assigning to a mapped attribute records the old and new value. At flush, only changed columns go into the UPDATE. Mutating a dict or list in place is not an assignment, so it is not noticed (Module 32).'],
      ['Relationships', 'relationship() links classes through foreign keys. Accessing p.site or site.patients loads related rows lazily by default, which is where N+1 queries come from (Module 33).'],
      ['AsyncSession', 'The asyncio version: await s.execute(...). Lazy loading can\'t happen implicitly in async code, so eager loading becomes a necessity, not an optimization.'],
      ['Async drivers', 'asyncpg and psycopg 3 (postgresql+asyncpg://, postgresql+psycopg://). One connection can run only one statement at a time, so one AsyncSession must never be shared by concurrent tasks.'],
    ], code('prelude', 'The models used by every SQLAlchemy example. Each example ran against a real PostgreSQL 16, and the SQL it sent was logged.')),
    { kind: 'try', title: 'Core and ORM say the same thing', short: 'Core vs ORM',
      scene: code('core', 'Core, raw text() and the ORM querying the same table.'),
      text: `<p>On the left, the same question asked three ways from Python. The SQL that reached the server is the same SELECT each time. Here is that SQL, run directly against tables shaped like the models.</p>`,
      sql: `SELECT patients.id, patients.name FROM patients WHERE patients.site_id = 2;
SELECT count(*) FROM patients WHERE site_id = 2;` },
    { kind: 'try', title: 'Object states', short: 'States',
      scene: code('states', 'An object moving from transient to pending to persistent, then back to transient on rollback.'),
      text: `<p>add() only puts the object in the session: no SQL yet. flush() sends the INSERT inside the open transaction. rollback() undoes it, and because the row never committed the object goes back to transient.</p>
<p>The SQL panel on the left shows exactly that: BEGIN (implicit), INSERT, ROLLBACK. The same three statements here leave no row behind.</p>`,
      sql: `BEGIN;
INSERT INTO patients (id, name, site_id) VALUES (99, 'Ravi', 1);
SELECT count(*) AS visible_inside FROM patients WHERE id = 99;
ROLLBACK;
SELECT count(*) AS after_rollback FROM patients WHERE id = 99;` },
    { kind: 'try', title: 'The identity map', short: 'Identity map',
      scene: code('identity', 'Two get() calls and a select() for the same row return the same Python object.'),
      text: `<p>The second s.get(Patient, 12) sends no SQL: the identity map already holds that row's object. A select() does query the database, but the row it returns is matched to the existing object rather than creating a new one.</p>
<p>That is also why a session can serve stale data: an object stays in the map with the values it had when loaded (Module 32 covers refresh and expire).</p>` },
    { kind: 'try', title: 'Unit of work and dirty tracking', short: 'Unit of work',
      scene: code('unit', 'One unit of work: a rename and a new patient, flushed in dependency order inside one transaction.'),
      text: `<p>s.dirty lists changed objects, s.new lists pending ones. At commit the session flushes them in an order that respects foreign keys, then commits once. Below is the same unit of work as SQL.</p>`,
      sql: `BEGIN;
UPDATE sites SET name = 'Site 3 (renamed)' WHERE id = 3;
INSERT INTO patients (id, name, site_id) VALUES (72, 'Unit', 3);
COMMIT;
SELECT p.id, p.name, s.name AS site FROM patients p JOIN sites s ON s.id = p.site_id WHERE p.id = 72;` },
    { kind: 'try', title: 'AsyncSession, one per task', short: 'Async',
      scene: code('async', 'Three concurrent tasks, each with its own AsyncSession, over the psycopg 3 async driver.'),
      text: `<p>asyncio.gather runs three counts concurrently. Each task opens its own AsyncSession, so each gets its own connection from the pool. Sharing one AsyncSession between those tasks would interleave statements on one connection and fail.</p>`,
      insight: `expire_on_commit=False is the usual choice for async web apps: after commit, attribute access would otherwise trigger an implicit reload, which async code can't do.` },
    check([
      { q: 'You call s.add(p) and nothing reaches the database. Why?', o: ['A bug', 'add() only makes p pending; SQL is sent at flush, which happens at commit, before queries (autoflush) or when you call flush()', 'p needs an id', 'The engine is closed'], a: 1, why: 'The unit of work batches changes until a flush.' },
      { q: 'In a new session, p = s.get(Patient, 5) finds a row. While you still hold p, you call s.get(Patient, 5) again. How many SELECTs?', o: ['Two', 'One: the identity map returns the same object the second time', 'Zero', 'Depends on the pool'], a: 1, why: 'get() checks the identity map first.' },
      { q: 'Two asyncio tasks share one AsyncSession. What happens?', o: ['It works, faster', 'They can interleave on one connection and fail; use one session per task', 'It deadlocks Postgres', 'Nothing'], a: 1, why: 'A session (and its connection) is not safe for concurrent use.' },
    ]),
    teach('Explain to a teammate what a SQLAlchemy Session is, using the words unit of work, identity map and the four object states, and why a FastAPI app creates one per request.'),
  ]
},
{
  id: 'm32', n: '32', phase: 7, title: 'SQLAlchemy transaction management', mins: 45,
  sub: 'flush, commit, rollback and refresh; autoflush and autobegin; savepoints, isolation, row locks, version counters, retries and JSONB.',
  learn: ['session.add()', 'session.flush()', 'session.commit()', 'session.rollback()', 'session.refresh()', 'session.expire()', 'Autoflush', 'Autobegin', 'Expire on commit', 'Nested transactions', 'SAVEPOINT handling', 'Transaction context managers', 'Isolation levels', 'Handling integrity errors', 'with_for_update()', 'ORM version counters', 'Retrying failed transactions', 'JSONB mutation tracking', 'MutableDict and nested limits'],
  setup: SETUP,
  steps: [
    topics([
      ['add()', 'Puts an object into the session as pending. No SQL.'],
      ['flush()', 'Sends pending INSERTs, UPDATEs and DELETEs to the database inside the current transaction. Others can\'t see them until commit, but your own queries can, and constraints are checked now.'],
      ['commit()', 'Flushes, then COMMITs. By default it also expires every loaded object, so the next attribute access reloads it from the database.'],
      ['rollback()', 'ROLLBACK, and resets the session\'s objects: pending ones are dropped, loaded ones are expired.'],
      ['refresh()', 'Reloads one object\'s attributes from the database right now (a SELECT), replacing what the identity map held.'],
      ['expire()', 'Marks attributes stale without querying; the next access reloads them. expire_all() does every object.'],
      ['Autoflush', 'Before running a query, the session flushes pending changes so the query sees them. Usually what you want; with no_autoflush you can switch it off for a block.'],
      ['Autobegin', 'The first SQL a session or connection sends starts a transaction (BEGIN (implicit) in the log). There is no autocommit: nothing is saved until commit().'],
      ['Expire on commit', 'expire_on_commit=True (default) makes objects reload after commit, so you never read stale values by accident; set it False when objects are used after commit, as in async apps and API responses.'],
      ['Nested transactions', 'session.begin_nested() emits SAVEPOINT. Its block can fail and roll back to the savepoint while the outer transaction continues.'],
      ['SAVEPOINT handling', 'Use begin_nested() around a write that might violate a constraint, such as an insert-if-absent, so one failure doesn\'t throw away the whole unit of work.'],
      ['Context managers', 'with Session(engine) as s, s.begin(): commits at the end of the block, or rolls back if it raised, and always closes. sessionmaker.begin() does both in one.'],
      ['Isolation levels', 'create_engine(..., isolation_level="REPEATABLE READ") for all connections, or connection.execution_options(isolation_level=...) for one. "AUTOCOMMIT" for commands like VACUUM that can\'t run in a transaction.'],
      ['Integrity errors', 'IntegrityError wraps unique, foreign key and check violations. After one, the session must be rolled back (or rolled back to the savepoint, which begin_nested() does for you) before it can be used again.'],
      ['with_for_update()', 'Adds FOR UPDATE to the SELECT, row-locking what you loaded until commit: pessimistic locking (Module 30). s.get(..., with_for_update=True) works too.'],
      ['Version counters', '__mapper_args__ = {"version_id_col": version} makes every UPDATE include WHERE version = old and bump it; zero rows matched raises StaleDataError. Optimistic locking for free.'],
      ['Retrying transactions', 'Catch OperationalError with SQLSTATE 40001 or 40P01 (or StaleDataError), roll back, and re-run the whole function that did the unit of work, with a small random delay and a retry limit.'],
      ['JSONB mutation tracking', 'A plain JSONB column only notices assignment: p.profile = new_dict. p.profile["k"] = v changes the dict in place and the UPDATE never happens. flag_modified(p, "profile") tells the session.'],
      ['MutableDict limits', 'MutableDict.as_mutable(JSONB) tracks top-level key changes, but not changes nested deeper, like p.profile["tags"].append(...). For nested data use flag_modified, reassign, or SQL jsonb_set.'],
    ], html(table(['Call', 'SQL it sends', 'Visible to others?'], [['add(p)', 'none', 'no'], ['flush()', 'INSERT / UPDATE / DELETE', 'no (until commit)'], ['query (autoflush)', 'flush, then SELECT', 'no'], ['commit()', 'flush, then COMMIT', 'yes'], ['rollback()', 'ROLLBACK', 'nothing was'], ['refresh(p)', 'SELECT', '—'], ['begin_nested()', 'SAVEPOINT', 'no']]))),
    { kind: 'try', title: 'Flush is not commit', short: 'Flush vs commit',
      scene: code('flush_commit', 'A query triggers autoflush, so the new patient is found inside the transaction; rollback makes it disappear.'),
      text: `<p>Autoflush sent the INSERT before the SELECT, so the session's own query found Meera. Nothing was committed; the rollback removed her. A second connection would never have seen her at all.</p>`,
      sql: `BEGIN;
INSERT INTO patients (id, name, site_id) VALUES (50, 'Meera', 1);
SELECT id FROM patients WHERE name = 'Meera';
ROLLBACK;
SELECT count(*) AS meera_after_rollback FROM patients WHERE name = 'Meera';` },
    { kind: 'try', title: 'Expire on commit, and refresh', short: 'Expire and refresh',
      scene: code('refresh', 'Another connection changes the row; the identity map keeps the old value until refresh().'),
      text: `<p>The identity map is a cache. Changes made elsewhere aren't seen until the object is refreshed or expired. The example "expire" shows the other side: after commit, the first attribute access sends a SELECT to reload.</p>`,
      insight: `In a request handler that returns objects after commit, expire_on_commit=False avoids a reload per object. Then make sure you don't rely on values that the database changed (defaults, triggers) without a refresh.` },
    { kind: 'try', title: 'Savepoints for "insert if you can"', short: 'Savepoints',
      scene: code('savepoint', 'The duplicate fails inside begin_nested(); only that part rolls back, and Kiran is committed.'),
      text: `<p>The log shows SAVEPOINT sa_savepoint_1, the failed INSERT, ROLLBACK TO SAVEPOINT, then COMMIT. The same thing in SQL:</p>`,
      sql: `BEGIN;
INSERT INTO patients (id, name, site_id) VALUES (60, 'Kiran', 1);
SAVEPOINT sa_savepoint_1;
INSERT INTO patients (id, name, site_id) VALUES (11, 'Duplicate', 1);`,
      err: true,
      insight: `This page rolls the whole transaction back on error. In a real session you'd run ROLLBACK TO SAVEPOINT sa_savepoint_1 next and keep Kiran, exactly as SQLAlchemy did.` },
    { kind: 'try', title: 'Premature commits', short: 'Premature commit',
      scene: code('premature', 'A helper commits on its own, so a later failure in the same request can\'t undo its write.'),
      text: `<p>A helper that calls commit() breaks the caller's unit of work: its write is permanent even if the rest fails. Helpers should flush at most; the request handler (or a service function) owns the transaction and commits once.</p>`,
      insight: `Rule of thumb: one transaction per unit of work, opened and closed in one place (a with s.begin(): block in the handler or service). Search your code for commit() calls outside those places.` },
    { kind: 'try', title: 'Row locks and version counters', short: 'Locks and versions',
      scene: code('version', 'Two sessions load version 1; the second commit matches 0 rows and raises StaleDataError.'),
      text: `<p>The version_id_col turns every UPDATE into a compare-and-swap: WHERE id = ... AND version = 1. The example <i>forupdate</i> shows the pessimistic alternative: with_for_update() adds FOR UPDATE to the SELECT. Both in SQL:</p>`,
      sql: `BEGIN;
SELECT id, status, version FROM patients WHERE id = 13 FOR UPDATE;
UPDATE patients SET status = 'enrolled', version = version + 1 WHERE id = 13 AND version = 1;
COMMIT;
UPDATE patients SET status = 'withdrawn', version = version + 1 WHERE id = 13 AND version = 1;
SELECT id, status, version FROM patients WHERE id = 13;` },
    { kind: 'try', title: 'Isolation levels and retries', short: 'Retries',
      scene: code('retry', 'A REPEATABLE READ transaction fails with SQLSTATE 40001 and succeeds when the whole function runs again.'),
      text: `<p>The retry loop re-runs the whole unit of work, not just the failed statement: the second attempt reads fresh data. The example <i>isolation</i> shows setting the level per engine and per connection, and AUTOCOMMIT for VACUUM.</p>`,
      insight: `Keep the retried function free of side effects outside the database (emails, HTTP calls), or make them idempotent, because it may run more than once.` },
    { kind: 'try', title: 'JSONB changes SQLAlchemy doesn\'t see', short: 'JSONB tracking',
      scene: code('jsonb', 'A plain JSONB key change and a nested MutableDict change are both silently lost; a top-level MutableDict change is saved.'),
      text: `<p>The first commit sent no UPDATE at all: "changed attributes: []". Changing a plain JSONB dict in place, or a list nested inside a MutableDict, isn't an assignment, so nothing is flagged. The example <i>flag</i> fixes it with flag_modified().</p>
<p>Even when it works, the ORM writes the whole document back, which is the lost-update risk from Module 30. Atomic SQL updates only the key:</p>`,
      sql: `UPDATE patients SET profile = jsonb_set(profile, '{tags}', coalesce(profile -> 'tags', '[]') || '"vip"') WHERE id = 22 RETURNING profile;`,
      insight: `In SQLAlchemy: update(Patient).where(Patient.id == 22).values(profile=func.jsonb_set(Patient.profile, '{tags}', ...)) sends that atomic UPDATE without loading the object. Keep the coalesce: without it, a profile that has no tags would become NULL.` },
    check([
      { q: 'After s.flush(), can another connection see the new row?', o: ['Yes', 'No, it is inside your open transaction until commit', 'Only with READ UNCOMMITTED', 'Only after refresh()'], a: 1, why: 'Flush sends SQL; commit makes it visible.' },
      { q: 'p.profile["lang"] = "hi" on a plain JSONB column, then commit. What happens?', o: ['UPDATE profile', 'Nothing is written: in-place dict changes aren\'t tracked', 'Error', 'The whole row is rewritten'], a: 1, why: 'Use MutableDict, flag_modified, reassignment, or jsonb_set in SQL.' },
      { q: 'A helper function calls session.commit(). Why can that be a bug?', o: ['Commits are slow', 'It ends the caller\'s transaction early, so a later failure can\'t roll back the helper\'s write', 'It closes the engine', 'It disables autoflush'], a: 1, why: 'The unit of work should commit once, at its boundary.' },
    ]),
    teach('Explain flush vs commit, autoflush and expire_on_commit to a teammate, then explain why p.profile["tags"].append("vip") never reached the database and three ways to fix it.'),
  ]
},
{
  id: 'm33', n: '33', phase: 7, title: 'SQLAlchemy performance', mins: 40,
  sub: 'Pools and leaks, lazy vs eager loading, bulk writes, streaming, and the FastAPI session lifecycle.',
  learn: ['Connection pooling', 'Pool size and max overflow', 'Pool timeout', 'Connection recycling', 'Pre-ping', 'Connection leaks', 'Session leaks', 'Lazy loading', 'Eager loading', 'joinedload vs selectinload', 'N+1 queries', 'Bulk operations', 'executemany', 'Streaming results', 'Server-side cursors', 'yield_per', 'ORM overhead vs raw SQL', 'FastAPI session dependency lifecycle', 'Async concurrency and session safety'],
  setup: SETUP,
  steps: [
    topics([
      ['Connection pooling', 'The engine keeps open connections and lends them out, so requests skip connecting and authenticating each time (Module 2).'],
      ['pool_size and max_overflow', 'pool_size connections are kept open; up to max_overflow more are opened under load and closed after. Total per process = pool_size + max_overflow, times your number of processes. Keep that below the server\'s max_connections.'],
      ['pool_timeout', 'How long a request waits for a free connection before raising TimeoutError. Timeouts here usually mean leaks or a pool too small for the concurrency.'],
      ['pool_recycle', 'Replace connections older than N seconds, so proxies, load balancers or the server don\'t kill them first. RDS Proxy and PgBouncer have their own idle limits.'],
      ['pool_pre_ping', 'Test a connection with a cheap ping when it is checked out, and replace it if it died (after a failover, for example).'],
      ['Connection leaks', 'Code that checks out a connection and never returns it. The pool drains until every request waits and times out.'],
      ['Session leaks', 'A session that is never closed keeps its connection, and its open transaction, which also holds back VACUUM (Module 13).'],
      ['Lazy loading', 'site.patients runs a SELECT the first time it is accessed. Fine for one object, a disaster in a loop.'],
      ['Eager loading', 'Tell the query up front which relationships to load: options(selectinload(...)) or joinedload(...).'],
      ['joinedload vs selectinload', 'joinedload adds a LEFT OUTER JOIN to the same query: one round trip, but parent columns repeat per child. selectinload runs a second query WHERE parent_id IN (...): two round trips, no repetition. selectinload is the usual default for collections.'],
      ['N+1 queries', 'One query for the list, then one per item for a relationship. The SQL log shows the same SELECT repeated with different ids.'],
      ['Bulk operations', 'session.execute(insert(Model), [dicts...]) sends rows in batched multi-row INSERTs (insertmanyvalues). update(Model) with a WHERE changes many rows in one statement.'],
      ['executemany', 'The driver call for one statement with many parameter sets. With psycopg 3, SQLAlchemy turns it into batched INSERT ... VALUES (...), (...) statements.'],
      ['Streaming results', 'Fetching a big result in chunks instead of all at once, so memory stays flat.'],
      ['Server-side cursors', 'The rows stay on the server and are fetched as you iterate: execution_options(stream_results=True). The connection is busy until you finish.'],
      ['yield_per', 'execution_options(yield_per=500): stream with a server-side cursor and build ORM objects 500 at a time.'],
      ['ORM overhead vs raw SQL', 'Building objects, tracking changes and the identity map cost CPU per row. For reports and bulk jobs, Core or raw SQL returning tuples is often several times faster.'],
      ['FastAPI session lifecycle', 'A dependency yields one session per request and closes it after the response. The handler owns one transaction (async with s.begin()). See the code on the left.'],
      ['Async concurrency and session safety', 'One AsyncSession per task; never share one across concurrent awaits. Concurrency comes from many sessions on many pooled connections.'],
    ], html(FASTAPI)),
    { kind: 'try', title: 'Pool size, overflow and timeout', short: 'Pool',
      scene: code('pool', 'pool_size=2, max_overflow=1: three checkouts succeed, the fourth waits pool_timeout and fails.'),
      text: `<p>pool.status() shows the pool's state. With 3 connections checked out of a 2 + 1 pool, the next request waits 1 second and raises TimeoutError. On the server, each of those is a backend process in pg_stat_activity.</p>`,
      sql: `SELECT name, setting FROM pg_settings WHERE name IN ('max_connections', 'idle_in_transaction_session_timeout', 'idle_session_timeout') ORDER BY 1;`,
      insight: `Budget: (pool_size + max_overflow) × processes × instances must stay under max_connections, with room for admin and migrations. 4 pods × 4 workers × (10 + 5) = 240 connections.` },
    { kind: 'try', title: 'Leaked sessions drain the pool', short: 'Leaks',
      scene: code('leak', 'Two sessions are never closed; they hold both connections, and the next request times out.'),
      text: `<p>A session that ran a query and wasn't closed keeps its connection and its transaction open. On the server that shows up as "idle in transaction". This query finds them on a real Postgres:</p>`,
      sql: `SELECT pid, application_name, state, now() - state_change AS idle_for, left(query, 40) AS last_query
FROM pg_stat_activity WHERE state = 'idle in transaction' ORDER BY state_change;`,
      insight: `Always use with Session(...) as s: or a FastAPI dependency that closes. Set idle_in_transaction_session_timeout on the server as a safety net.` },
    { kind: 'try', title: 'N+1, selectinload and joinedload', short: 'Eager loading',
      scene: code('nplus1', 'Lazy loading: one SELECT for sites, then one more per site.'),
      text: `<p>Compare the three recordings: <i>nplus1</i> (1 + 3 queries), <i>selectin</i> (2 queries, the second with IN (...)) and <i>joined</i> (1 query with a LEFT OUTER JOIN). With 500 sites, N+1 is 501 round trips. Here are the selectin and joined queries in SQL:</p>`,
      sql: `SELECT sites.id, sites.name FROM sites;
SELECT patients.site_id, patients.id, patients.name FROM patients WHERE patients.site_id IN (1, 2, 3);
SELECT sites.id, sites.name, patients_1.id AS id_1, patients_1.name AS name_1 FROM sites LEFT OUTER JOIN patients AS patients_1 ON sites.id = patients_1.site_id;`,
      insight: `Set lazy="raise" on relationships in hot code paths: any accidental lazy load then raises an error in tests instead of quietly adding queries.` },
    { kind: 'try', title: 'Bulk writes and streaming reads', short: 'Bulk and stream',
      scene: code('bulk', 'insert(Patient) with 500 dicts: SQLAlchemy batches them into multi-row INSERTs.'),
      text: `<p>One statement, batched, instead of 500 add() calls with 500 INSERTs. For reads, <i>stream</i> uses yield_per to walk 510 rows over a server-side cursor 200 at a time. In SQL, a server-side cursor looks like this:</p>`,
      sql: `BEGIN;
DECLARE c CURSOR FOR SELECT id, name FROM patients ORDER BY id;
FETCH 3 FROM c;
FETCH 3 FROM c;
CLOSE c;
COMMIT;`,
      insight: `While a server-side cursor is open, its connection and transaction are busy. Stream inside a short-lived job, not across a slow client response.` },
    { kind: 'try', title: 'One session per request in FastAPI', short: 'FastAPI',
      scene: html(FASTAPI),
      text: `<p>The pattern on the left keeps every rule from this phase: one session per request, closed after it; one transaction per unit of work; the row locked while it changes; the event written to an outbox in the same transaction; pre-ping and recycle on the pool.</p>
<p>The first line only creates the outbox table. The rest is the SQL that handler sends, in order:</p>`,
      sql: `CREATE TABLE outbox (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, topic text NOT NULL, payload jsonb NOT NULL, sent_at timestamptz);
BEGIN;
SELECT id, status, version FROM patients WHERE id = 21 FOR UPDATE;
UPDATE patients SET status = 'enrolled', version = version + 1 WHERE id = 21 AND version = 1;
INSERT INTO outbox (topic, payload) VALUES ('patient.enrolled', '{"id": 21}') RETURNING id, topic, payload;
COMMIT;`,
      insight: `Don't commit in middleware after the response is sent: the client may have been told "ok" for a write that then fails.` },
    check([
      { q: 'Requests start failing with "QueuePool limit … connection timed out" under modest load. First suspect?', o: ['Postgres is slow', 'Sessions or connections that are never closed (leaks), or a pool smaller than the request concurrency', 'Missing indexes', 'TOAST'], a: 1, why: 'The pool ran dry; find who holds connections.' },
      { q: 'Listing 200 sites with their patients makes 201 queries. Fix?', o: ['A bigger pool', 'options(selectinload(Site.patients))', 'yield_per', 'Raw SQL only'], a: 1, why: 'Eager loading fetches all children in one extra query.' },
      { q: 'joinedload on a one-to-many with many children per parent: the downside?', o: ['More queries', 'Parent columns are repeated for every child row, so a lot more data travels', 'It can\'t filter', 'None'], a: 1, why: 'selectinload avoids the row multiplication.' },
    ]),
    teach('Walk a teammate through what happens, from pool checkout to COMMIT, when a FastAPI request enrolls a patient, and name three performance mistakes you\'d look for in that code.'),
  ]
},
];
