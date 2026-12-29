# Postgres from the disk up

A free, interactive PostgreSQL course: 60 modules in 12 phases, from SQL foundations to storage internals, indexing, the query planner, MVCC and locking, vacuum, replication, production practice and ten concepts for senior engineers, such as tail latency, backpressure, idempotency keys and the outbox pattern.

**Start here: https://nag112.github.io/postgres-course/**

A real PostgreSQL runs inside the page, so there is nothing to install and no account to make. Run and edit the SQL, watch pages drawn byte by byte, read live query plans, and step through recorded two-session locking examples.

- The first visit downloads about 16 MB, and the database takes a moment to start. A recent desktop browser works best.
- Everything stays in your browser. Your progress is saved there; the database itself starts fresh on every visit.
- All patients, names and email addresses in the examples are made up.

## Run it on your own computer

Browsers block the course's modules when it is opened straight from a file, so it needs a small local server:

```bash
git clone https://github.com/Nag112/postgres-course.git
cd postgres-course
python3 -m http.server 8765
```

Then open http://localhost:8765. On a Mac you can double-click `Start course.command` instead.

## Credits

The in-browser database is [PGlite](https://github.com/electric-sql/pglite) 0.6.1 by ElectricSQL, unmodified, in [`pglite/`](pglite/) under the [Apache License 2.0](pglite/LICENSE). It is built from [PostgreSQL](https://www.postgresql.org/about/licence/), which has its own license.
