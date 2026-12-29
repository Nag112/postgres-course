import { LESSONS, PHASES } from './course.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KIND = { concept: 'Concept', topics: 'Topic map', try: 'Try it', check: 'Check', teach: 'Teach it back' };
const SIZES = { 'pglite.wasm': 9465583, 'pglite.data': 6298042, 'initdb.wasm': 299102 };
// PGlite (Postgres compiled to WebAssembly) is loaded from the jsDelivr CDN, pinned to one version.
const PGL = window.__PGL || 'https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.6.1/dist/';
let mode = 'starting'; // starting | live | replay
let REC = null; const RECORD = !!window.__RECORD; const recBuf = { scenes: {}, runs: {} };
let recKey = '';
const enc = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? { $b: Array.from(x, b => b.toString(16).padStart(2, '0')).join('') } : x));
const dec = v => JSON.parse(JSON.stringify(v), (k, x) => x && typeof x === 'object' && typeof x.$b === 'string' ? Uint8Array.from(x.$b.match(/../g) || [], h => parseInt(h, 16)) : x);

let db = null, dbErr = null, busy = false, renderTok = 0, lastLesson = null;
const prepared = {}, edits = {}, answers = {}, view = {}, ran = {};
let cur = { tab: 'learn', li: 0, si: 0 };

// ---------- saved progress (this browser only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('pgdisk.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pgdisk.' + k, JSON.stringify(v)); } catch {} }
};
let seen = store.get('seen', {});
let drafts = store.get('drafts', {});

// ---------- colours resolved from CSS ----------
let C = {};
function readColours() {
  const probe = document.createElement('i'); document.body.appendChild(probe);
  for (const k of ['teal', 'gold', 'blue', 'red', 'free', 'pad', 'mute', 'ink', 'panel', 'rule', 'bg', 'teal2']) {
    probe.style.color = `var(--${k})`; C[k] = getComputedStyle(probe).color;
  }
  probe.remove();
}
const alpha = (rgb, a) => rgb.replace(/^rgb\(([^)]+)\)$/, `rgba($1,${a})`);

// ---------- Postgres in the browser ----------
async function fetchBytes(name, onBytes) {
  const res = await fetch(PGL + name);
  if (!res.ok) throw new Error(name + ': ' + res.status);
  const reader = res.body.getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(value.length); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
async function boot() {
  const total = Object.values(SIZES).reduce((a, b) => a + b, 0); let got = 0;
  const tick = d => { got += d; const pct = Math.min(100, got / total * 100);
    const bar = $('loadBar'); if (bar) bar.style.width = pct + '%';
    const t = $('loadTxt'); if (t) t.textContent = `${(got / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB`;
    $('dbtext').textContent = `Downloading Postgres… ${Math.round(pct)}%`; };
  try {
    const [mod, wasm, data, initdb, pi, pb, pv, pw, ptg, pbg, pci, pss] = await Promise.all([
      import(PGL + 'index.js'), fetchBytes('pglite.wasm', tick), fetchBytes('pglite.data', tick), fetchBytes('initdb.wasm', tick),
      import(PGL + 'contrib/pageinspect.js'), import(PGL + 'contrib/pg_buffercache.js'),
      import(PGL + 'contrib/pg_visibility.js'), import(PGL + 'contrib/pg_walinspect.js'),
      import(PGL + 'contrib/pg_trgm.js'), import(PGL + 'contrib/btree_gist.js'), import(PGL + 'contrib/citext.js'), import(PGL + 'contrib/pg_stat_statements.js')]);
    $('dbtext').textContent = 'Starting Postgres…'; const t = $('loadTxt'); if (t) t.textContent = 'Running initdb, creating a fresh cluster…';
    const [pgliteWasmModule, initdbWasmModule] = await Promise.all([WebAssembly.compile(wasm), WebAssembly.compile(initdb)]);
    db = await mod.PGlite.create({ pgliteWasmModule, initdbWasmModule, fsBundle: new Blob([data]), parsers: { 1082: v => v, 1114: v => v, 1184: v => v },
      extensions: { pageinspect: pi.pageinspect, pg_buffercache: pb.pg_buffercache, pg_visibility: pv.pg_visibility, pg_walinspect: pw.pg_walinspect,
        pg_trgm: ptg.pg_trgm, btree_gist: pbg.btree_gist, citext: pci.citext, pg_stat_statements: pss.pg_stat_statements } });
    for (const s of split(BOOT_SQL)) await db.exec(s);
    const v = (await db.query(`select split_part(version(), ' ', 2) v`)).rows[0].v;
    mode = 'live'; $('dbpill').className = 'dbpill ready'; $('dbtext').textContent = `PostgreSQL ${v} running in this page`;
  } catch (e) {
    dbErr = e; console.error(e);
    try { REC = await (await fetch('./recorded.json')).json(); mode = 'replay'; $('dbpill').className = 'dbpill'; $('dbtext').textContent = 'Showing recorded results from a real run'; }
    catch { $('dbpill').className = 'dbpill err'; $('dbtext').textContent = 'Postgres could not start here'; }
  }
  route();
}
const BOOT_SQL = `
CREATE EXTENSION IF NOT EXISTS pageinspect;
CREATE EXTENSION IF NOT EXISTS pg_buffercache;
CREATE EXTENSION IF NOT EXISTS pg_visibility;
CREATE EXTENSION IF NOT EXISTS pg_walinspect;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
CREATE OR REPLACE FUNCTION public.mark_wal() RETURNS pg_lsn LANGUAGE sql AS
$$ SELECT set_config('lab.mark', pg_current_wal_lsn()::text, false)::pg_lsn $$;
CREATE OR REPLACE FUNCTION public.wal_since_mark() RETURNS TABLE (start_lsn pg_lsn, end_lsn pg_lsn, resource_manager text,
  record_type text, record_length int, main_data_length int, fpi_length int, description text, block_ref text) LANGUAGE plpgsql AS $$
DECLARE m pg_lsn := nullif(current_setting('lab.mark', true), '')::pg_lsn; e pg_lsn := pg_current_wal_lsn();
BEGIN
  IF m IS NULL OR m >= e THEN RETURN; END IF;
  RETURN QUERY SELECT r.start_lsn, r.end_lsn, r.resource_manager, r.record_type, r.record_length, r.main_data_length,
    r.fpi_length, r.description, r.block_ref FROM pg_get_wal_records_info(m, e) r;
END $$;
CREATE OR REPLACE FUNCTION public.toast_chunks(rel regclass) RETURNS TABLE (chunk_id oid, chunk_seq int, bytes int) LANGUAGE plpgsql AS $$
DECLARE t regclass := (SELECT nullif(reltoastrelid, 0)::regclass FROM pg_class WHERE oid = rel);
BEGIN
  IF t IS NULL THEN RETURN; END IF;
  RETURN QUERY EXECUTE format('SELECT chunk_id, chunk_seq, length(chunk_data) FROM %s ORDER BY 1, 2', t);
END $$;
CREATE OR REPLACE FUNCTION public.bench(q text, n int DEFAULT 50, reps int DEFAULT 1) RETURNS TABLE (runs int, median_ms numeric, p95_ms numeric, p99_ms numeric, max_ms numeric) LANGUAGE plpgsql AS $$
DECLARE t timestamptz; d float8[] := '{}'; i int; j int;
BEGIN
  FOR i IN 1..n LOOP t := clock_timestamp(); FOR j IN 1..reps LOOP EXECUTE q; END LOOP; d := d || extract(epoch FROM clock_timestamp() - t)::float8 * 1000 / reps; END LOOP;
  RETURN QUERY SELECT n, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x)::numeric, 3), round(percentile_cont(0.95) WITHIN GROUP (ORDER BY x)::numeric, 3),
    round(percentile_cont(0.99) WITHIN GROUP (ORDER BY x)::numeric, 3), round(max(x)::numeric, 3) FROM unnest(d) x;
END $$;
CREATE SCHEMA IF NOT EXISTS play;`;

// split a script into statements, respecting quotes, dollar quotes and comments
function split(sql) {
  const out = []; let cur = '', i = 0, q = null;
  while (i < sql.length) {
    const c = sql[i], n = sql[i + 1];
    if (q === '--') { cur += c; if (c === '\n') q = null; i++; continue; }
    if (q === '/*') { cur += c; if (c === '*' && n === '/') { cur += n; i += 2; q = null; continue; } i++; continue; }
    if (q === "'" || q === '"') { cur += c; if (c === q) { if (n === q) { cur += n; i += 2; continue; } q = null; } i++; continue; }
    if (q && q.startsWith('$')) { if (sql.startsWith(q, i)) { cur += q; i += q.length; q = null; continue; } cur += c; i++; continue; }
    if (c === '-' && n === '-') { q = '--'; cur += c; i++; continue; }
    if (c === '/' && n === '*') { q = '/*'; cur += c; i++; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; i++; continue; }
    if (c === '$') { const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i)); if (m) { q = m[0]; cur += q; i += q.length; continue; } }
    if (c === ';') { if (cur.replace(/--[^\n]*/g, '').trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.replace(/--[^\n]*/g, '').trim()) out.push(cur.trim());
  return out;
}

async function setPath(schema) { if (mode === 'live') await db.exec(`SET search_path TO ${schema}, public`); }
async function q(sql, params = []) {
  const k = sql + '\u0001' + JSON.stringify(params);
  if (mode === 'replay') { const hit = REC.scenes[recKey]?.[k]; if (!hit) throw new Error('NOTREC'); return dec(hit); }
  const rows = (await db.query(sql, params)).rows;
  if (RECORD && recKey) (recBuf.scenes[recKey] ||= {})[k] = enc(rows);
  return rows;
}

async function prepare(lesson, force) {
  if (mode === 'replay') { if (force) ran[lesson.id] = new Set(); else ran[lesson.id] ||= new Set(); return; }
  if (lastLesson !== lesson.id) { await db.exec('RESET ALL'); lastLesson = lesson.id; }
  if (prepared[lesson.id] && !force) { await setPath(lesson.id); return; }
  await db.exec(`DROP SCHEMA IF EXISTS ${lesson.id} CASCADE`);
  await db.exec(`CREATE SCHEMA ${lesson.id}`);
  await setPath(lesson.id);
  for (const s of split(lesson.setup || '')) await db.exec(s);
  prepared[lesson.id] = true; ran[lesson.id] = new Set();
}
// run the SQL of earlier steps that haven't run yet, so the tables match the step you're on
async function catchUp(L, si) {
  if (mode === 'replay') return;
  const done = ran[L.id] ||= new Set();
  for (let i = 0; i < si; i++) { const st = L.steps[i]; if (!st.sql || done.has(i)) continue;
    done.add(i); await runScript(edits[`${L.id}-s${i + 1}`] ?? st.sql, L.id, st.keepGoing); }
  await setPath(L.id);
}

async function runScript(sql, schema, keepGoing) {
  await setPath(schema);
  const results = []; let failed = false;
  for (const s of split(sql)) {
    try {
      const r = await db.exec(s); const last = r[r.length - 1] || {};
      results.push({ sql: s, fields: last.fields || [], rows: last.rows || [], n: last.affectedRows });
    } catch (e) { results.push({ sql: s, err: e.message || String(e) }); failed = true; if (!keepGoing) break; }
  }
  // an error inside BEGIN leaves the session in an aborted transaction; end it so later steps work
  if (failed) { try { await db.exec('ROLLBACK'); } catch {} await setPath(schema); }
  return results;
}

function fmt(v) {
  if (v === null || v === undefined) return '<span style="color:var(--mute)">NULL</span>';
  if (v instanceof Uint8Array) { const h = Array.from(v.slice(0, 64), b => b.toString(16).padStart(2, '0')).join(''); return esc('\\x' + h + (v.length > 64 ? '…' : '')); }
  if (Array.isArray(v)) return esc('{' + v.map(x => x === null ? 'NULL' : String(x)).join(',') + '}');
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (v instanceof Date) return esc(v.toISOString());
  if (typeof v === 'object') return esc(JSON.stringify(v, (k, x) => typeof x === 'bigint' ? x.toString() : x));
  return esc(String(v));
}
function showResults(el, results) {
  el.innerHTML = results.map(r => {
    const head = `<div class="q">${esc(r.sql.length > 220 ? r.sql.slice(0, 220) + '…' : r.sql)}</div>`;
    if (r.err) return `<div class="res err">${head}<div class="msg">ERROR: ${esc(r.err)}</div></div>`;
    if (!r.fields.length) return `<div class="res">${head}<div class="msg">OK${r.n ? ` · ${r.n} row${r.n === 1 ? '' : 's'}` : ''}</div></div>`;
    const cols = r.fields.map(f => f.name); const rows = r.rows.slice(0, 60);
    return `<div class="res">${head}<div class="scroll"><table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      rows.map(row => `<tr>${cols.map(c => `<td>${fmt(row[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${
      r.rows.length > 60 ? `<div class="msg small">${r.rows.length - 60} more rows not shown</div>` : ''}${
      !r.rows.length ? '<div class="msg small">(0 rows)</div>' : ''}</div>`;
  }).join('');
}

// ---------- page bytes: parse in the browser ----------
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const hex = (b, o, n) => Array.from(b.slice(o, o + n), x => x.toString(16).padStart(2, '0'));
function parsePage(raw, heap = true) {
  const h = { lsn: `${u32(raw, 0).toString(16).toUpperCase()}/${u32(raw, 4).toString(16).toUpperCase()}`, checksum: u16(raw, 8), flags: u16(raw, 10),
    lower: u16(raw, 12), upper: u16(raw, 14), special: u16(raw, 16), psv: u16(raw, 18), prune: u32(raw, 20) };
  const items = [];
  for (let i = 0, o = 24; o + 4 <= h.lower && i < 2000; i++, o += 4) {
    const w = u32(raw, o); const it = { lp: i + 1, off: w & 0x7fff, flags: (w >>> 15) & 3, len: (w >>> 17) & 0x7fff };
    if (heap && it.flags === 1 && it.len >= 23 && it.off + 23 <= 8192) {
      const t = it.off; Object.assign(it, { xmin: u32(raw, t), xmax: u32(raw, t + 4), cid: u32(raw, t + 8),
        ctid: `(${(u16(raw, t + 12) << 16) | u16(raw, t + 14)},${u16(raw, t + 16)})`, im2: u16(raw, t + 18), im: u16(raw, t + 20), hoff: raw[t + 22] });
      it.old = it.xmax !== 0 && !(it.im & 0x0800);
    }
    items.push(it);
  }
  return { h, items };
}
const IM = [[0x0001, 'HASNULL'], [0x0002, 'HASVARWIDTH'], [0x0004, 'HASEXTERNAL'], [0x0100, 'XMIN_COMMITTED'], [0x0200, 'XMIN_INVALID'],
  [0x0400, 'XMAX_COMMITTED'], [0x0800, 'XMAX_INVALID'], [0x0080, 'XMAX_LOCK_ONLY'], [0x2000, 'UPDATED']];
const IM2 = [[0x2000, 'KEYS_UPDATED'], [0x4000, 'HOT_UPDATED'], [0x8000, 'HEAP_ONLY_TUPLE']];
const flagNames = (im, im2) => [...IM.filter(([b]) => im & b).map(x => x[1]), ...IM2.filter(([b]) => im2 & b).map(x => x[1])];
const HDR = [[0, 8, 'pd_lsn'], [8, 2, 'pd_checksum'], [10, 2, 'pd_flags'], [12, 2, 'pd_lower'], [14, 2, 'pd_upper'], [16, 2, 'pd_special'], [18, 2, 'pd_pagesize_version'], [20, 4, 'pd_prune_xid']];
const THDR = [[0, 4, 't_xmin'], [4, 4, 't_xmax'], [8, 4, 't_cid'], [12, 6, 't_ctid'], [18, 2, 't_infomask2'], [20, 2, 't_infomask'], [22, 1, 't_hoff']];

async function relInfo(rel) {
  const r = await q(`SELECT c.oid::int AS oid, c.relkind::text AS kind, c.relfilenode::int AS rfn, pg_relation_size(c.oid)::int8 AS size
    FROM pg_class c WHERE c.oid = to_regclass($1)`, [rel]);
  return r[0] || null;
}
async function rawPage(rel, blk) { return (await q(`SELECT get_raw_page($1, $2) AS r`, [rel, blk]))[0].r; }
async function attrs(rel) {
  return q(`SELECT attname::text AS name, attlen::int AS len, attalign::text AS al, format_type(atttypid, atttypmod) AS type
    FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped ORDER BY attnum`, [rel]);
}
// split a heap tuple into header, bitmap, padding and columns
function decodeTuple(raw, it, atts) {
  const t = raw.slice(it.off, it.off + it.len), parts = [];
  for (const [o, n, name] of THDR) {
    let v = '';
    if (name === 't_ctid') v = it.ctid; else if (n === 4) v = u32(t, o); else if (n === 2) v = u16(t, o); else v = t[o];
    if (name === 't_infomask2') v = `${v & 0x7ff} cols${(v & 0xe000) ? ' + flags' : ''}`;
    if (name === 't_infomask') v = '0x' + u16(t, o).toString(16).padStart(4, '0');
    parts.push({ cls: 'h', name, bytes: hex(t, o, n), val: String(v), start: o });
  }
  const natts = it.im2 & 0x7ff, hasNull = it.im & 1, hoff = it.hoff;
  let bits = null;
  if (hasNull) { const nb = Math.ceil(natts / 8); bits = t.slice(23, 23 + nb);
    parts.push({ cls: 'b', name: 'null bitmap', bytes: hex(t, 23, nb), val: Array.from({ length: natts }, (_, i) => (bits[i >> 3] >> (i & 7)) & 1).join(''), start: 23 });
    if (23 + nb < hoff) parts.push({ cls: 'p', name: 'padding', bytes: hex(t, 23 + nb, hoff - 23 - nb), val: '', start: 23 + nb });
  } else if (hoff > 23) parts.push({ cls: 'p', name: 'padding', bytes: hex(t, 23, hoff - 23), val: '', start: 23 });
  let off = hoff;
  const alignOf = a => ({ c: 1, s: 2, i: 4, d: 8 }[a] || 1);
  const isNull = i => bits && !((bits[i >> 3] >> (i & 7)) & 1);
  (atts || []).slice(0, natts).forEach((a, i) => {
    if (off >= t.length) return;
    if (isNull(i)) { parts.push({ cls: 'd', name: a.name, bytes: [], val: 'NULL (no bytes)', start: off }); return; }
    let len, val;
    const pad = to => { if (to > off) { parts.push({ cls: 'p', name: 'padding', bytes: hex(t, off, to - off), val: '', start: off }); off = to; } };
    if (a.len > 0) {
      const al = alignOf(a.al); pad(Math.ceil(off / al) * al); len = a.len;
      if (a.type === 'boolean') val = t[off] ? 'true' : 'false';
      else if (len === 2) val = String((u16(t, off) << 16) >> 16);
      else if (len === 4 && /integer|oid/.test(a.type)) val = String(u32(t, off) | 0);
      else if (len === 8 && a.type === 'bigint') { let x = 0n; for (let k = 7; k >= 0; k--) x = (x << 8n) | BigInt(t[off + k]); val = String(BigInt.asIntN(64, x)); }
      else val = '';
    } else if (a.len === -1) {
      const b0 = t[off];
      if (b0 === 0x01) { len = 18; const vid = u32(t, off + 10); val = `TOAST pointer → value ${vid}, ${u32(t, off + 2)} bytes`; }
      else if (b0 & 1) { len = b0 >> 1; val = '"' + new TextDecoder().decode(t.slice(off + 1, off + len)) + '"'; }
      else { pad(Math.ceil(off / 4) * 4); const w = u32(t, off); len = w >>> 2; const comp = (w & 3) === 2;
        val = comp ? `compressed, ${len} bytes` : '"' + new TextDecoder().decode(t.slice(off + 4, off + Math.min(len, 60))) + (len > 60 ? '…' : '') + '"'; }
    } else { len = t.length - off; val = ''; }
    parts.push({ cls: 'd', name: a.name, bytes: hex(t, off, Math.min(len, t.length - off)), val, start: off });
    off += len;
  });
  if (off < t.length && atts) parts.push({ cls: 'd', name: 'rest', bytes: hex(t, off, t.length - off), val: '', start: off });
  return parts;
}
function stripHTML(parts, title) {
  return `${title ? `<div class="small">${title}</div>` : ''}<div class="strip">${parts.map(p => `<div class="fld ${p.cls}"><span class="nm">${esc(p.name)}${p.bytes.length ? ` · ${p.bytes.length} B` : ''}</span>
    <span class="bs">${p.bytes.slice(0, 40).map(b => `<u>${b}</u>`).join('')}${p.bytes.length > 40 ? '<u>…</u>' : ''}</span>${p.val ? `<span class="vl">${esc(p.val)}</span>` : ''}</div>`).join('')}</div>`;
}

// ---------- scenes ----------
const SCENES = {};
const none = (host, msg) => { host.innerHTML = `<p class="empty">${msg}</p>`; };

SCENES.files = async (host, p) => {
  const info = await relInfo(p.rel);
  if (!info) return none(host, `There is no table called <code>${esc(p.rel)}</code> yet. Run this step's SQL.`);
  const r = (await q(`SELECT pg_relation_filepath($1) fp, current_setting('data_directory') dd, pg_relation_size($1,'fsm')::int8 fsm,
    pg_relation_size($1,'vm')::int8 vm, (SELECT oid::int FROM pg_database WHERE datname = current_database()) dboid`, [p.rel]))[0];
  const pages = Math.floor(info.size / 8192), show = Math.min(pages, 48);
  const hdrs = show ? await q(`SELECT b::int AS b, h.lower, h.upper FROM generate_series(0, $2 - 1) b, LATERAL page_header(get_raw_page($1, b::int)) h`, [p.rel, show]) : [];
  const f = r.fp.split('/').pop(), hl = p.hl;
  const kb = n => n >= 1024 ? `${(n / 1024).toFixed(n % 1024 ? 1 : 0)} KB` : `${n} B`;
  host.innerHTML = `
  <div class="facts"><span>Table</span><b>${esc(p.rel)}</b><span>OID</span><b>${info.oid}</b><span>relfilenode</span><b>${info.rfn}</b><span>Size</span><b>${info.size.toLocaleString()} bytes = ${pages} page${pages === 1 ? '' : 's'}</b></div>
  <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:18px;align-items:start" class="filesg">
    <pre style="margin:0;font:13.5px/1.7 'IBM Plex Mono',monospace;background:var(--panel);border-radius:10px;padding:12px 14px">${esc(r.dd)}/
└─ base/
   └─ <b style="color:var(--teal)">${r.dboid}/</b>      <span style="color:var(--mute)">this database's OID</span>
      ├─ <b style="color:var(--teal)">${f}</b>  <span style="color:var(--mute)">${kb(info.size)}, main fork</span>
      <span style="${hl === 'forks' ? 'background:var(--teal2);' : ''}">├─ ${f}_fsm  <span style="color:var(--mute)">${r.fsm ? kb(r.fsm) : 'not made yet'}</span></span>
      <span style="${hl === 'forks' ? 'background:var(--teal2);' : ''}">└─ ${f}_vm   <span style="color:var(--mute)">${r.vm ? kb(r.vm) : 'not made yet'}</span></span></pre>
    <div>
      <div class="small" style="margin-bottom:8px">The file <b>${f}</b>, one box per 8 KB page. The fill shows how much of each page is used.</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${pages === 0 ? '<div class="empty" style="margin:20px 0">0 bytes: no pages yet.</div>' :
        hdrs.map(h => { const used = Math.round((8192 - (h.upper - h.lower)) / 8192 * 100), rows = (h.lower - 24) / 4;
          return `<div title="Page ${h.b}: ${rows} line pointers, ${h.upper - h.lower} bytes free" style="width:54px;height:66px;border:1px solid var(--rule);border-radius:6px;position:relative;overflow:hidden;background:var(--free)">
            <div style="position:absolute;inset:auto 0 0 0;height:${used}%;background:var(--blue);opacity:.85;transition:height .5s"></div>
            <span style="position:absolute;top:3px;left:5px;font:600 11px Inter;color:var(--ink)">${h.b}</span>
            <span style="position:absolute;bottom:3px;left:5px;font:500 11px 'IBM Plex Mono';color:light-dark(#fff,#04191a)">${rows}</span></div>`; }).join('')}
        ${pages > show ? `<div class="small" style="align-self:center">+ ${pages - show} more</div>` : ''}</div>
      <div class="small" style="margin-top:10px">The number at the bottom of each page is its line pointer count. Page N starts at byte N × 8192 of the file.</div>
    </div>
  </div>`;
};

SCENES.page = async (host, p, key) => {
  const st = view[key] ||= {};
  const rel = st.rel || p.rel; let blk = st.blk ?? p.blk ?? 0;
  const info = await relInfo(rel);
  if (!info) return none(host, `There is no table called <code>${esc(rel)}</code> yet. Run this step's SQL.`);
  const n = Math.max(1, Math.floor(info.size / 8192)); if (blk >= n) blk = n - 1;
  if (!info.size) return none(host, `<code>${esc(rel)}</code> has no pages yet.`);
  const rels = await q(`SELECT relname::text AS r FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind IN ('r','i','t','m') ORDER BY 1`);
  const raw = await rawPage(rel, blk), heap = info.kind !== 'i';
  const pg = parsePage(raw, heap), H = pg.h;
  const atts = heap ? await attrs(rel) : null;
  // classify every byte
  const kind = new Uint8Array(8192), owner = new Int16Array(8192).fill(-1);
  for (let i = 0; i < 24; i++) kind[i] = 0;
  for (let i = 24; i < H.lower; i++) { kind[i] = 1; owner[i] = (i - 24) >> 2; }
  for (let i = H.lower; i < 8192; i++) kind[i] = i >= H.special ? 6 : (i < H.upper ? 2 : 5);
  pg.items.forEach((it, idx) => { if (it.flags !== 1 && it.flags !== 3 || !it.len) return;
    for (let i = it.off; i < it.off + it.len && i < 8192; i++) { owner[i] = idx; kind[i] = (heap && i - it.off < (it.hoff || 24)) ? (it.old ? 7 : 3) : (it.old ? 8 : 4); } });
  const sel = st.lp ?? p.lp ?? null;
  host.innerHTML = `<div class="stool">
      <label>Relation <select id="pgRel">${rels.map(r => `<option ${r.r === rel ? 'selected' : ''}>${esc(r.r)}</option>`).join('')}</select></label>
      <span>Page</span><button id="pgPrev" aria-label="Previous page">‹</button><b style="font:500 14px 'IBM Plex Mono';color:var(--ink)">${blk} of ${n - 1}</b><button id="pgNext" aria-label="Next page">›</button>
      <span class="small">${heap ? 'heap page' : 'index page'} · click a part to decode it</span></div>
    <div class="facts"><span>pd_lower</span><b>${H.lower}</b><span>pd_upper</span><b>${H.upper}</b><span>free</span><b>${H.upper - H.lower} B</b><span>items</span><b>${pg.items.length}</b><span>pd_lsn</span><b>${H.lsn}</b><span>checksum</span><b>${H.checksum}</b></div>
    <canvas class="bytes" id="pgCanvas" aria-label="The 8192 bytes of page ${blk}, coloured by what they hold"></canvas>
    <div class="keyrow"><span><i style="background:${C.teal}"></i>Page header</span><span><i style="background:${C.gold}"></i>Line pointers</span><span><i style="background:${C.free};outline:1px solid ${C.rule}"></i>Free space</span><span><i style="background:${C.blue}"></i>Tuple header</span><span><i style="background:${alpha(C.blue, .5)}"></i>Tuple data</span><span><i style="background:${C.red}"></i>Old version</span><span><i style="background:${C.pad}"></i>Alignment padding</span>${heap ? '' : `<span><i style="background:${C.mute}"></i>Special space</span>`}</div>
    <div class="hover" id="pgHover">Hover a square to read its byte. 128 bytes per row, 64 rows.</div>
    <div id="pgDetail"></div>`;
  const cv = $('pgCanvas'), ctx = cv.getContext('2d');
  const draw = () => {
    const w = cv.clientWidth, cell = w / 128, dpr = devicePixelRatio || 1;
    cv.height = Math.round(cell * 64 * dpr); cv.width = Math.round(w * dpr); cv.style.height = (cell * 64) + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dim = k => p.hl === 'header' ? k !== 0 : p.hl === 'lp' ? k !== 1 : p.hl === 'tuples' ? !(k === 3 || k === 4 || k === 5 || k === 7 || k === 8) : false;
    for (let i = 0; i < 8192; i++) {
      const k = kind[i], o = owner[i]; let col;
      if (k === 0) col = C.teal; else if (k === 1) { const it = pg.items[o]; col = it && it.flags === 0 ? alpha(C.gold, .35) : (o % 2 ? C.gold : alpha(C.gold, .78)); }
      else if (k === 2) col = C.free; else if (k === 3) col = o % 2 ? C.blue : alpha(C.blue, .82); else if (k === 4) col = o % 2 ? alpha(C.blue, .55) : alpha(C.blue, .4);
      else if (k === 5) col = C.pad; else if (k === 6) col = C.mute; else if (k === 7) col = C.red; else col = alpha(C.red, .45);
      ctx.globalAlpha = dim(k) ? .25 : 1; ctx.fillStyle = col;
      const x = (i % 128) * cell, y = Math.floor(i / 128) * cell, g = cell > 4 ? .6 : 0;
      ctx.fillRect(x, y, cell - g, cell - g);
    }
    ctx.globalAlpha = 1;
    if (sel !== null && pg.items[sel - 1]) { const it = pg.items[sel - 1]; ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
      for (const [a, b] of [[it.off, it.off + it.len], [24 + (sel - 1) * 4, 28 + (sel - 1) * 4]]) for (let i = a; i < b; i++) { const x = (i % 128) * cell, y = Math.floor(i / 128) * cell; ctx.strokeRect(x + .5, y + .5, cell - 1.5, cell - 1.5); } }
  };
  new ResizeObserver(draw).observe(cv);
  const at = e => { const r = cv.getBoundingClientRect(), cell = r.width / 128; const i = Math.floor((e.clientY - r.top) / cell) * 128 + Math.floor((e.clientX - r.left) / cell); return i >= 0 && i < 8192 ? i : -1; };
  const describe = i => {
    const k = kind[i], o = owner[i], b = raw[i].toString(16).padStart(2, '0');
    let what = '';
    if (k === 0) { const f = HDR.find(([s, n]) => i >= s && i < s + n); what = `page header, ${f[2]}`; }
    else if (k === 1) { const it = pg.items[o]; what = `line pointer ${o + 1}: lp_off ${it.off}, lp_flags ${it.flags}, lp_len ${it.len}`; }
    else if (k === 2) what = 'free space'; else if (k === 5) what = 'alignment padding (or a freed tuple)'; else if (k === 6) what = 'special space (index data)';
    else { const it = pg.items[o], rel_ = i - it.off; const f = heap && THDR.find(([s, n]) => rel_ >= s && rel_ < s + n);
      what = `tuple ${it.lp}${it.old ? ' (old version)' : ''}, byte ${rel_} of ${it.len}${f ? ': ' + f[2] : (heap && rel_ < it.hoff ? ': null bitmap / padding' : ': column data')}`; }
    return `byte ${i} · 0x${b}${raw[i] >= 32 && raw[i] < 127 ? ` '${String.fromCharCode(raw[i])}'` : ''} · ${what}`;
  };
  cv.onmousemove = e => { const i = at(e); if (i >= 0) $('pgHover').textContent = describe(i); };
  const detail = async (i) => {
    const k = kind[i], o = owner[i], el = $('pgDetail');
    if (k === 0) el.innerHTML = stripHTML(HDR.map(([s, n, name]) => ({ cls: 'h', name, bytes: hex(raw, s, n),
      val: name === 'pd_lsn' ? H.lsn : name === 'pd_pagesize_version' ? `${H.psv & 0xff00} bytes, version ${H.psv & 0xff}` : String(n === 4 ? u32(raw, s) : u16(raw, s)) })), 'The 24-byte page header, decoded');
    else if (k === 1) { const it = pg.items[o]; el.innerHTML = stripHTML([{ cls: 'b', name: `line pointer ${it.lp}`, bytes: hex(raw, 24 + o * 4, 4),
      val: `lp_off ${it.off} · lp_flags ${it.flags} (${['unused', 'normal', 'redirect', 'dead'][it.flags]}) · lp_len ${it.len}` }],
      `Read the 4 bytes as one little-endian number: the low 15 bits are lp_off, the next 2 are lp_flags, the top 15 are lp_len.`); }
    else if ((k === 3 || k === 4 || k === 7 || k === 8) && heap) { st.lp = o + 1; await renderScene(); }
    else el.innerHTML = '';
  };
  cv.onclick = e => { const i = at(e); if (i >= 0) detail(i); };
  $('pgRel').onchange = e => { st.rel = e.target.value; st.blk = 0; st.lp = null; renderScene(); };
  $('pgPrev').onclick = () => { if (blk > 0) { st.blk = blk - 1; st.lp = null; renderScene(); } };
  $('pgNext').onclick = () => { if (blk < n - 1) { st.blk = blk + 1; st.lp = null; renderScene(); } };
  if (sel && pg.items[sel - 1] && heap && pg.items[sel - 1].flags === 1) {
    $('pgDetail').innerHTML = stripHTML(decodeTuple(raw, pg.items[sel - 1], atts), `Tuple ${sel}, byte by byte (${pg.items[sel - 1].len} bytes starting at offset ${pg.items[sel - 1].off})`);
  } else if (p.hl === 'header') detail(0);
};

SCENES.tuple = async (host, p) => {
  const rels = p.rels || [p.rel]; let html = '';
  for (const rel of rels) {
    const info = await relInfo(rel);
    if (!info || !info.size) { html += `<p class="empty">No rows in <code>${esc(rel)}</code> yet.</p>`; continue; }
    const raw = await rawPage(rel, 0), pg = parsePage(raw), atts = await attrs(rel);
    const live = pg.items.filter(i => i.flags === 1);
    const pick = live.find(i => i.lp === p.lp) || live[0];
    if (!pick) { html += `<p class="empty">No tuples on page 0 of ${esc(rel)}.</p>`; continue; }
    const tabs = live.slice(0, 12).map(i => `<button data-rel="${esc(rel)}" data-lp="${i.lp}" class="tl" style="min-height:36px;border:1px solid ${i.lp === pick.lp ? 'var(--teal)' : 'var(--rule)'};border-radius:8px;background:${i.lp === pick.lp ? 'var(--teal2)' : 'var(--bg)'};padding:0 10px">item ${i.lp}</button>`).join('');
    const flags = flagNames(pick.im, pick.im2);
    html += `<div style="display:flex;flex-direction:column;gap:10px;padding-bottom:12px;border-bottom:1px solid var(--rule)">
      <div class="stool"><b style="color:var(--ink);font:600 15px Inter">${esc(rel)}</b><span>(${atts.map(a => esc(a.name + ' ' + a.type)).join(', ')})</span>${tabs}</div>
      <div class="facts"><span>ctid</span><b>(0,${pick.lp})</b><span>lp_len</span><b>${pick.len} B</b><span>takes on the page</span><b>${Math.ceil(pick.len / 8) * 8 + 4} B</b><span>t_xmin</span><b>${pick.xmin}</b><span>t_xmax</span><b>${pick.xmax}</b></div>
      ${stripHTML(decodeTuple(raw, pick, atts))}
      <div class="small">Flags set: ${flags.length ? flags.map(f => `<code>${f}</code>`).join(' ') : 'none'}</div></div>`;
  }
  host.innerHTML = html + `<div class="small">Teal: tuple header (23 bytes). Gold: null bitmap. Dashed: alignment padding. Blue: your columns, decoded underneath.</div>`;
  host.querySelectorAll('.tl').forEach(b => b.onclick = () => { p.lp = +b.dataset.lp; renderScene(); });
};

function pageBar(pg) {
  const H = pg.h, seg = (w, bg, label) => w > 0 ? `<div title="${label}" style="flex:${w};background:${bg};min-width:2px"></div>` : '';
  const tuples = pg.items.filter(i => i.len && (i.flags === 1 || i.flags === 3)).sort((a, b) => a.off - b.off);
  let x = H.upper, parts = '';
  for (const t of tuples) { if (t.off > x) parts += seg(t.off - x, C.pad, 'padding'); parts += seg(t.len, t.old ? C.red : C.blue, `tuple ${t.lp}`); x = t.off + t.len; }
  if (x < H.special) parts += seg(H.special - x, C.pad, 'padding');
  return `<div style="display:flex;height:22px;border-radius:6px;overflow:hidden;border:1px solid var(--rule)" aria-label="Page layout">${seg(24, C.teal, 'header')}${seg(H.lower - 24, C.gold, 'line pointers')}${seg(H.upper - H.lower, C.free, 'free space')}${parts}</div>
  <div class="small">The whole 8 KB page in one bar: header, line pointers, free space, then tuples (red ones are old versions).</div>`;
}

SCENES.mvcc = async (host, p) => {
  const info = await relInfo(p.rel);
  if (!info || !info.size) return none(host, `<code>${esc(p.rel)}</code> has no pages yet. Run this step's SQL.`);
  const raw = await rawPage(p.rel, 0), pg = parsePage(raw), atts = await attrs(p.rel);
  let idx = [], vm = null;
  try { idx = p.idx ? await q(`SELECT itemoffset, ctid::text AS ctid FROM bt_page_items($1::text, 1)`, [p.idx]) : []; } catch {}
  try { vm = (await q(`SELECT all_visible, all_frozen FROM pg_visibility_map($1) WHERE blkno = 0`, [p.rel]))[0]; } catch {}
  const xid = (await q(`SELECT pg_current_xact_id()::text AS x`))[0].x;
  const cards = pg.items.map(it => {
    let tag, cls = '';
    if (it.flags === 0) { tag = 'unused'; cls = 'free'; }
    else if (it.flags === 2) { tag = `redirect → ${it.off}`; cls = 'redir'; }
    else if (it.flags === 3) { tag = 'dead'; cls = 'old'; }
    else if (it.old) { tag = it.im2 & 0x4000 ? 'old version, HOT' : (it.ctid === `(0,${it.lp})` ? 'deleted' : 'old version'); cls = 'old'; }
    else tag = (it.im & 0x0300) === 0x0300 ? 'live, frozen' : (it.im2 & 0x8000 ? 'live, heap-only' : 'live');
    const parts = it.flags === 1 ? decodeTuple(raw, it, atts).filter(x => x.cls === 'd').map(x => `${x.name} = ${x.val}`).join(', ') : '';
    return `<div class="card ${cls}"><h4><span>item ${it.lp}</span><span class="tag">${tag}</span></h4>${it.flags === 1 ? `<dl>
      <dt>t_xmin</dt><dd>${it.xmin}</dd><dt>t_xmax</dt><dd>${it.xmax || 0}</dd><dt>t_ctid</dt><dd>${it.ctid}${it.ctid !== `(0,${it.lp})` ? ' ←next' : ''}</dd><dt>data</dt><dd>${esc(parts)}</dd></dl>` :
      `<div class="small">${it.flags === 2 ? `Points to item ${it.off}, the live end of the HOT chain.` : it.flags === 0 ? 'Free for a new tuple.' : 'Tuple removed, slot not reused yet.'}</div>`}</div>`;
  }).join('');
  host.innerHTML = `<div class="facts"><span>Table</span><b>${esc(p.rel)}</b><span>page</span><b>0</b><span>tuples</span><b>${pg.items.length}</b><span>next transaction</span><b>${xid}</b>${vm ? `<span>visibility map</span><b>${vm.all_visible ? 'all visible' : 'not all visible'}${vm.all_frozen ? ', all frozen' : ''}</b>` : ''}</div>
    ${pageBar(pg)}
    ${idx.length ? `<div class="idxrow">Index <b>${esc(p.idx)}</b> entries point to: ${idx.map(i => `<b>${i.ctid}</b>`).join(' ')}</div>` : ''}
    <div class="cards">${cards || '<p class="empty">Page 0 is empty.</p>'}</div>`;
};

SCENES.toast = async (host, p) => {
  const info = await relInfo(p.rel);
  if (!info) return none(host, 'Run this step\'s SQL to make the table.');
  if (!info.size) return none(host, `<code>${esc(p.rel)}</code> is empty. The next step inserts three rows.`);
  const raw = await rawPage(p.rel, 0), pg = parsePage(raw), atts = await attrs(p.rel);
  const chunks = await q(`SELECT chunk_id::int AS id, chunk_seq AS s, bytes FROM toast_chunks($1)`, [p.rel]);
  const groups = {}; chunks.forEach(c => (groups[c.id] ||= []).push(c));
  const rows = pg.items.filter(i => i.flags === 1 && !i.old).map(it => {
    const cols = decodeTuple(raw, it, atts).filter(x => x.cls === 'd');
    const body = cols.find(x => x.name === (p.col || 'body')), id = cols.find(x => x.name === 'id');
    const m = body && /value (\d+)/.exec(body.val);
    return { lp: it.lp, len: it.len, id: id ? id.val : '?', vid: m ? +m[1] : null, desc: body ? body.val : '' };
  });
  const maxLen = Math.max(200, ...rows.map(r => r.len));
  host.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px" class="filesg">
    <div><div class="small" style="margin-bottom:6px"><b style="color:var(--ink)">Heap page 0</b> of ${esc(p.rel)}: each bar is one row's tuple, to scale</div>
      ${rows.map(r => `<div style="margin:8px 0"><div class="small">id ${esc(r.id)} · ${r.len} bytes${r.vid ? ' · holds a TOAST pointer' : ''}</div>
        <div style="height:16px;width:${Math.max(4, r.len / maxLen * 100)}%;background:${r.vid ? C.gold : C.blue};border-radius:4px"></div>
        <div class="small" style="font-family:'IBM Plex Mono';font-size:12px;overflow-wrap:anywhere">${esc(r.desc.length > 44 ? r.desc.slice(0, 44) + '…' : r.desc)}</div></div>`).join('')}</div>
    <div><div class="small" style="margin-bottom:6px"><b style="color:var(--ink)">TOAST table</b>: one stack per out-of-line value, one block per chunk</div>
      ${Object.keys(groups).length ? Object.entries(groups).map(([vid, cs]) => { const row = rows.find(r => r.vid === +vid);
        return `<div style="margin:8px 0"><div class="small">chunk_id ${vid}${row ? ` ← row id ${esc(row.id)}` : ' (an older version)'} · ${cs.length} chunks · ${cs.reduce((a, c) => a + c.bytes, 0).toLocaleString()} bytes</div>
        <div style="display:flex;gap:3px;flex-wrap:wrap">${cs.map(c => `<div title="chunk_seq ${c.s}: ${c.bytes} bytes" style="height:26px;width:${Math.max(10, c.bytes / 1996 * 52)}px;background:${C.gold};opacity:${.55 + .45 * (c.s % 2)};border-radius:3px;font:500 10px 'IBM Plex Mono';color:light-dark(#fff,#04191a);display:grid;place-items:center">${c.s}</div>`).join('')}</div></div>`; }).join('') :
        '<p class="small">No chunks yet: every value still fits in its row.</p>'}</div></div>
    <div class="small">A full chunk is 1996 bytes. The gold rows on the heap page are 18-byte pointers, not the values.</div>`;
};

SCENES.buffers = async (host, p) => {
  const info = await relInfo(p.rel);
  const r = (await q(`SELECT string_agg(CASE WHEN relfilenode IS NULL THEN '0' WHEN relfilenode = pg_relation_filenode(to_regclass($1)) THEN (CASE WHEN isdirty THEN '3' ELSE '2' END)
      ELSE (CASE WHEN isdirty THEN '4' ELSE '1' END) END, '' ORDER BY bufferid) s, string_agg(coalesce(usagecount, 0)::text, '' ORDER BY bufferid) u FROM pg_buffercache`, [p.rel]))[0];
  const s = r.s, u = r.u, N = s.length, cnt = [0, 0, 0, 0, 0]; for (const ch of s) cnt[+ch]++;
  const cols = 128, rowsN = Math.ceil(N / cols);
  host.innerHTML = `<div class="facts"><span>buffers</span><b>${N.toLocaleString()} × 8 KB</b><span>empty</span><b>${cnt[0].toLocaleString()}</b><span>${esc(p.rel)} pages</span><b>${(cnt[2] + cnt[3]).toLocaleString()}</b><span>of them dirty</span><b>${cnt[3].toLocaleString()}</b><span>other pages</span><b>${(cnt[1] + cnt[4]).toLocaleString()}</b></div>
    <canvas class="bytes" id="bufCanvas" aria-label="Every buffer in shared buffers, coloured by what it holds"></canvas>
    <div class="keyrow"><span><i style="background:${C.free};outline:1px solid ${C.rule}"></i>Empty</span><span><i style="background:${alpha(C.mute, .45)}"></i>Other pages</span><span><i style="background:${C.teal}"></i>${esc(p.rel)}, clean</span><span><i style="background:${C.red}"></i>Dirty</span>${p.hl === 'usage' ? '<span>Shading: usage count 1 (pale) to 5 (solid)</span>' : ''}</div>
    <div class="hover" id="bufHover">Hover a square to see one buffer.${info ? '' : ' (The table isn\'t made yet.)'}</div>`;
  const cv = $('bufCanvas'), ctx = cv.getContext('2d');
  const draw = () => { const w = cv.clientWidth, cell = w / cols, dpr = devicePixelRatio || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(cell * rowsN * dpr); cv.style.height = cell * rowsN + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < N; i++) { const k = +s[i], uc = +u[i]; let c = [C.free, alpha(C.mute, .45), C.teal, C.red, alpha(C.red, .55)][k];
      if (p.hl === 'usage' && (k === 2 || k === 3)) c = alpha(k === 3 ? C.red : C.teal, .2 + .16 * uc);
      ctx.fillStyle = c; ctx.fillRect((i % cols) * cell, Math.floor(i / cols) * cell, cell - (cell > 4 ? .6 : 0), cell - (cell > 4 ? .6 : 0)); } };
  new ResizeObserver(draw).observe(cv);
  cv.onmousemove = e => { const b = cv.getBoundingClientRect(), cell = b.width / cols, i = Math.floor((e.clientY - b.top) / cell) * cols + Math.floor((e.clientX - b.left) / cell);
    if (i >= 0 && i < N) $('bufHover').textContent = `buffer ${i + 1} · ${['empty', 'another relation, clean', p.rel + ', clean', p.rel + ', dirty', 'another relation, dirty'][+s[i]]} · usage count ${u[i]}`; };
};

SCENES.wal = async (host, p) => {
  const cur = (await q(`SELECT pg_current_wal_lsn()::text AS l, pg_walfile_name(pg_current_wal_lsn()) AS f, nullif(current_setting('lab.mark', true), '') AS m,
    (SELECT redo_lsn::text FROM pg_control_checkpoint()) AS redo`))[0];
  let recs = [];
  if (cur.m) recs = await q(`SELECT start_lsn::text AS s, resource_manager AS rm, record_type AS t, record_length AS len, fpi_length AS fpi, block_ref AS br FROM wal_since_mark()`);
  const colour = rm => rm === 'Heap' || rm === 'Heap2' ? C.blue : rm === 'Transaction' ? C.teal : rm === 'Btree' ? C.gold : rm === 'XLOG' ? C.red : C.mute;
  const blocks = recs.slice(-60).map(r => { const w = Math.max(56, Math.min(260, Math.sqrt(r.len) * 9)), f = r.len ? r.fpi / r.len : 0;
    return `<div title="${esc(r.s)} · ${esc(r.rm)} ${esc(r.t)} · ${r.len} bytes${r.fpi ? `, ${r.fpi} of them a full-page image` : ''}" style="width:${w}px;border-radius:8px;overflow:hidden;border:1px solid var(--rule)">
      <div style="height:30px;display:flex"><div style="flex:${1 - f};background:${colour(r.rm)}"></div>${r.fpi ? `<div style="flex:${f};background:repeating-linear-gradient(45deg,${colour(r.rm)} 0 4px,${C.bg} 4px 7px)"></div>` : ''}</div>
      <div style="padding:4px 6px;font:500 11.5px/1.3 'IBM Plex Mono'">${esc(r.t)}<br><span style="color:var(--mute)">${r.len} B${r.fpi ? ` · FPI ${r.fpi}` : ''}</span></div></div>`; }).join('<span aria-hidden="true" style="align-self:center;color:var(--mute)">›</span>');
  host.innerHTML = `<div class="facts"><span>current LSN</span><b>${cur.l}</b><span>segment file</span><b>pg_wal/${cur.f}</b><span>last redo point</span><b>${cur.redo}</b>${cur.m ? `<span>your mark</span><b>${cur.m}</b>` : ''}</div>
    <svg class="dia" viewBox="0 0 800 70" role="img" aria-label="The WAL as one growing line, from the redo point to the current end">
      <rect x="10" y="26" width="780" height="18" rx="9" fill="${C.free}" stroke="${C.rule}"/><rect x="10" y="26" width="560" height="18" rx="9" fill="${alpha(C.teal, .25)}"/>
      <line x1="160" x2="160" y1="16" y2="54" stroke="${p.hl === 'redo' ? C.red : C.mute}" stroke-width="2"/><text x="160" y="12" text-anchor="middle" class="m" font-size="12">redo point ${esc(cur.redo)}</text>
      <line x1="570" x2="570" y1="16" y2="54" stroke="${C.teal}" stroke-width="2"/><text x="570" y="66" text-anchor="middle" font-size="12">current end ${esc(cur.l)}</text>
      <text x="365" y="40" text-anchor="middle" font-size="12">${p.hl === 'redo' ? 'replayed after a crash' : 'WAL written since the last checkpoint'}</text></svg>
    ${recs.length ? `<div class="small">${recs.length} record${recs.length === 1 ? '' : 's'} since your mark, oldest first. Striped part = full-page image.</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:stretch">${blocks}</div>
      <div class="keyrow"><span><i style="background:${C.blue}"></i>Heap</span><span><i style="background:${C.teal}"></i>Transaction</span><span><i style="background:${C.gold}"></i>B-tree</span><span><i style="background:${C.red}"></i>XLOG (checkpoints, hint-bit images)</span></div>` :
      `<p class="empty">Run this step's SQL: it marks the current LSN, makes changes, and the records written since the mark appear here.</p>`}`;
};

SCENES.btree = async (host, p) => {
  const info = await relInfo(p.idx);
  if (!info) return none(host, `There is no index <code>${esc(p.idx)}</code> yet. Run this step's SQL.`);
  const meta = (await q(`SELECT root, level FROM bt_metap($1::text)`, [p.idx]))[0];
  const stats = await q(`SELECT s.blkno::int AS b, s.type::text AS t, s.live_items AS n, s.btpo_next::int AS nx, s.btpo_level AS lv FROM generate_series(1, pg_relation_size($1::regclass) / 8192 - 1) g, LATERAL bt_page_stats($1::text, g::int) s`, [p.idx]);
  const rootItems = await q(`SELECT itemoffset AS o, ctid::text AS c, data FROM bt_page_items($1::text, $2::int)`, [p.idx, meta.root]);
  const ktype = (await q(`SELECT format_type(atttypid, atttypmod) AS t FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum = 1`, [p.idx]))[0]?.t || '';
  const isText = /text|char/.test(ktype);
  const dec = d => { if (!d) return null; const b = d.split(' ').map(x => parseInt(x, 16));
    if (isText) return b[0] & 1 ? new TextDecoder().decode(new Uint8Array(b.slice(1, b[0] >> 1))) : '…';
    if (/bigint/.test(ktype)) { let x = 0n; for (let k = 7; k >= 0; k--) x = (x << 8n) | BigInt(b[k] || 0); return String(BigInt.asIntN(64, x)); }
    return String((b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24)); };
  const leaves = meta.level === 0 ? [{ b: meta.root, from: '−∞' }] : rootItems.map((r, i) => ({ b: +r.c.slice(1).split(',')[0], from: i === 0 ? '−∞' : dec(r.data) }));
  const byB = Object.fromEntries(stats.map(s => [s.b, s]));
  let path = null, heap = null;
  if (p.key != null && meta.level === 1 && !isText) { const k = +p.key; let pick = leaves[0];
    for (const l of leaves) if (l.from !== '−∞' && +l.from <= k) pick = l; path = pick.b;
    try { const it = await q(`SELECT ctid::text AS c, data FROM bt_page_items($1::text, $2::int)`, [p.idx, path]); const hit = it.find(x => dec(x.data) === String(k)); if (hit) heap = hit.c; } catch {} }
  const W = 800, n = leaves.length, perRow = Math.min(n, 14), rowsN = Math.ceil(n / perRow), lw = (W - 40) / perRow - 6, top = 120;
  const pos = i => ({ x: 20 + (i % perRow) * (lw + 6), y: top + Math.floor(i / perRow) * 66 });
  const H = top + rowsN * 66 + (heap ? 60 : 10);
  const svg = `<svg class="dia" viewBox="0 0 ${W} ${H}" role="img" aria-label="The B-tree: metapage, root and leaf pages">
    <rect x="20" y="14" width="120" height="44" rx="8" fill="${C.panel}" stroke="${C.rule}"/><text x="80" y="33" text-anchor="middle" font-size="13" font-weight="600">metapage</text><text x="80" y="50" text-anchor="middle" font-size="11" class="m">block 0 · root = ${meta.root}</text>
    <line x1="140" y1="36" x2="300" y2="36" stroke="${C.mute}" stroke-dasharray="4 3"/>
    <rect x="300" y="10" width="200" height="54" rx="8" fill="${alpha(C.teal, .16)}" stroke="${C.teal}" stroke-width="1.5"/><text x="400" y="32" text-anchor="middle" font-size="14" font-weight="600">root · block ${meta.root}</text><text x="400" y="52" text-anchor="middle" font-size="11.5" class="m">${meta.level === 0 ? 'also the only leaf' : `${rootItems.length} downlinks · level ${meta.level}`}</text>
    ${leaves.map((l, i) => { const { x, y } = pos(i), on = path === l.b; return `<line x1="400" y1="64" x2="${x + lw / 2}" y2="${y}" stroke="${on ? C.teal : alpha(C.mute, .35)}" stroke-width="${on ? 2.5 : 1}"/>`; }).join('')}
    ${leaves.map((l, i) => { const { x, y } = pos(i), s = byB[l.b] || {}, on = path === l.b; return `<g><title>block ${l.b}: keys from ${l.from}, ${s.n ?? '?'} items${s.nx ? `, right link → ${s.nx}` : ''}</title>
      <rect x="${x}" y="${y}" width="${lw}" height="48" rx="6" fill="${on ? alpha(C.teal, .25) : C.panel}" stroke="${on ? C.teal : C.rule}" stroke-width="${on ? 2 : 1}"/>
      <text x="${x + lw / 2}" y="${y + 19}" text-anchor="middle" font-size="11.5" font-weight="600">${l.b}</text><text x="${x + lw / 2}" y="${y + 36}" text-anchor="middle" font-size="10" class="m">${esc(String(l.from).slice(0, 7))}</text></g>`; }).join('')}
    ${heap ? (() => { const i = leaves.findIndex(l => l.b === path), { x, y } = pos(i); return `<line x1="${x + lw / 2}" y1="${y + 48}" x2="400" y2="${H - 44}" stroke="${C.blue}" stroke-width="2.5"/>
      <rect x="300" y="${H - 44}" width="200" height="36" rx="8" fill="${alpha(C.blue, .18)}" stroke="${C.blue}"/><text x="400" y="${H - 21}" text-anchor="middle" font-size="13" font-weight="600">heap tuple ${heap}</text>`; })() : ''}
  </svg>`;
  host.innerHTML = `<div class="facts"><span>Index</span><b>${esc(p.idx)}</b><span>pages</span><b>${Math.floor(info.size / 8192)}</b><span>levels</span><b>${meta.level + 1}</b>${p.key != null ? `<span>lookup</span><b>key ${esc(p.key)}</b>` : ''}</div>${svg}
    <div class="small">Each small box is a leaf page: its block number, and the first key it may hold. Hover for its item count and right link.</div>`;
};

SCENES.layers = async (host, p) => {
  const L = [['Your query', 'a backend process changes a page'], ['Shared buffers', 'Postgres\'s own cache of 8 KB pages'], ['OS page cache', 'write() copies the page here'],
    ['Drive write cache', 'fsync() pushes it to the drive'], ['Storage media', '4 KB blocks, written sector by sector']];
  const notes = ['', 'Dirty pages wait here for a checkpoint.', 'The same page can be cached here and in shared buffers: double buffering.',
    'A drive may say "done" while the data is only in its cache. Battery-backed caches make that safe.', 'An 8 KB page is two 4 KB blocks. A crash between them leaves a torn page.'];
  const W = 800, h = 64;
  host.innerHTML = `<svg class="dia" viewBox="0 0 ${W} ${L.length * (h + 22) + 20}" role="img" aria-label="The layers between Postgres and the disk">
    ${L.map(([a, b], i) => { const y = 10 + i * (h + 22), on = p.hl === i || p.hl === 0 && false; const hi = p.hl === i;
      return `<g><rect x="40" y="${y}" width="440" height="${h}" rx="10" fill="${hi ? alpha(C.teal, .18) : C.panel}" stroke="${hi ? C.teal : C.rule}" stroke-width="${hi ? 2 : 1}"/>
      <text x="62" y="${y + 28}" font-size="17" font-weight="600">${a}</text><text x="62" y="${y + 49}" font-size="13" class="m">${b}</text>
      ${i === 4 ? `<rect x="330" y="${y + 14}" width="64" height="36" rx="4" fill="${C.blue}"/><rect x="398" y="${y + 14}" width="64" height="36" rx="4" fill="${p.hl === 4 ? C.red : C.blue}"/>
        <text x="362" y="${y + 37}" text-anchor="middle" font-size="11" fill="#fff" style="fill:#fff">4 KB new</text><text x="430" y="${y + 37}" text-anchor="middle" font-size="11" style="fill:#fff">4 KB ${p.hl === 4 ? 'old!' : 'new'}</text>` : ''}
      ${i < L.length - 1 ? `<line x1="260" y1="${y + h}" x2="260" y2="${y + h + 22}" stroke="${C.mute}" stroke-width="1.5"/><text x="272" y="${y + h + 16}" font-size="12" class="m">${['change in memory', 'write()', 'fsync()', 'the drive writes'][i]}</text>` : ''}
      ${hi && notes[i] ? `<foreignObject x="500" y="${y}" width="290" height="${h + 10}"><div xmlns="http://www.w3.org/1999/xhtml" style="font:14px/1.4 Inter;color:var(--ink)">${notes[i]}</div></foreignObject>` : ''}</g>`; }).join('')}
  </svg>`;
};

SCENES.trace = async (host, p) => {
  const B = [['Client', 'UPDATE …', 20, 30], ['B-tree index', 'root → leaf → (0,1)', 220, 30], ['Shared buffers', 'heap page 0, pinned', 420, 30], ['Tuple versions', 'old xmax set, new tuple', 620, 30],
    ['WAL buffers', 'HOT_UPDATE + page image', 420, 170], ['pg_wal on disk', 'COMMIT, fdatasync()', 220, 170], ['pg_xact', 'transaction committed', 20, 170], ['Data file', 'checkpoint writes the page', 620, 170]];
  const lit = { 0: [0, 1], 1: [2], 2: [2, 3], 3: [4], 4: [5, 6, 0], 5: [7] }[p.hl] || (p.hl === -1 ? [0, 1, 2, 3, 4, 5, 6, 7] : []);
  const steps = ['Find the row', 'Bring the page into memory', 'Write the new version', 'Log it', 'COMMIT', 'Later: checkpoint and cleanup'];
  host.innerHTML = `<svg class="dia" viewBox="0 0 800 270" role="img" aria-label="Where one UPDATE goes, step by step">
    ${[[0, 1], [1, 2], [2, 3], [2, 4], [4, 5], [5, 6], [3, 7]].map(([a, b]) => { const A = B[a], Z = B[b]; return `<line x1="${A[2] + 80}" y1="${A[3] + 32}" x2="${Z[2] + 80}" y2="${Z[3] + 32}" stroke="${lit.includes(a) && lit.includes(b) ? C.teal : alpha(C.mute, .4)}" stroke-width="2"/>`; }).join('')}
    ${B.map(([a, b, x, y], i) => { const on = lit.includes(i); return `<g><rect x="${x}" y="${y}" width="160" height="64" rx="10" fill="${on ? alpha(C.teal, .2) : C.panel}" stroke="${on ? C.teal : C.rule}" stroke-width="${on ? 2 : 1}"/>
      <text x="${x + 14}" y="${y + 27}" font-size="15" font-weight="600">${a}</text><text x="${x + 14}" y="${y + 47}" font-size="12" class="m">${b}</text></g>`; }).join('')}
    <text x="20" y="262" font-size="14">${p.hl >= 0 ? `Step ${p.hl + 1} of 6: ${steps[p.hl]}` : 'All six steps, from the client to the platter'}</text></svg>`;
};


// ---------- scenes added for the 50-module course ----------
const cell = v => v === null || v === undefined ? '<span class="nul">NULL</span>' : fmt(v);
function grid(rows, max = 40) {
  if (!rows.length) return '<p class="small">(no rows)</p>';
  const cols = Object.keys(rows[0]);
  return `<div class="tw"><table class="dg"><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, max).map(r => `<tr>${cols.map(c => `<td>${cell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length > max ? `<p class="small">${rows.length - max} more rows not shown.</p>` : ''}`;
}
// one or more queries shown as tables; each item is {sql, title}
SCENES.data = async (host, p) => {
  const items = p.items || [{ sql: p.sql, title: p.title }];
  let html = p.caption ? `<p class="cap">${p.caption}</p>` : '';
  for (const it of items) {
    try { const rows = await q(it.sql); html += `${it.title ? `<h4 class="gh">${esc(it.title)}</h4>` : ''}${grid(rows, it.max || 40)}`; }
    catch (e) { if (e.message === 'NOTREC') throw e; html += `${it.title ? `<h4 class="gh">${esc(it.title)}</h4>` : ''}<p class="empty">${/does not exist/.test(e.message) ? 'Run this step\'s SQL first.' : esc(e.message)}</p>`; }
  }
  host.innerHTML = `<div class="datasc">${html}</div>`;
};
// static HTML: diagrams, matrices and comparison tables written into the lesson
SCENES.html = async (host, p) => { host.innerHTML = `<div class="htmlsc">${p.html}</div>`; };

// EXPLAIN (ANALYZE, BUFFERS) drawn as a tree. The query is p.sql, or the last statement of the step's SQL.
function planNode(n, depth) {
  const est = n['Plan Rows'], act = n['Actual Rows'], loops = n['Actual Loops'] ?? 1;
  const ratio = act === undefined ? 1 : Math.max((act || 0.5) / (est || 0.5), (est || 0.5) / (act || 0.5));
  const name = [n['Parallel Aware'] ? 'Parallel ' : '', n['Node Type'], n['Join Type'] && n['Join Type'] !== 'Inner' ? ` (${n['Join Type']})` : '', n['Strategy'] && !/Plain/.test(n['Strategy']) && n['Node Type'] === 'Aggregate' ? ` · ${n['Strategy']}` : ''].join('');
  const on = n['Relation Name'] ? ` on <b>${esc(n['Relation Name'])}</b>${n['Alias'] && n['Alias'] !== n['Relation Name'] ? ' ' + esc(n['Alias']) : ''}` : n['CTE Name'] ? ` <b>${esc(n['CTE Name'])}</b>` : '';
  const idx = n['Index Name'] ? ` using <b>${esc(n['Index Name'])}</b>` : '';
  const facts = [];
  for (const k of ['Index Cond', 'Recheck Cond', 'Hash Cond', 'Merge Cond', 'Join Filter', 'Filter', 'Sort Key', 'Group Key', 'Presorted Key', 'Cache Key', 'One-Time Filter', 'TID Cond', 'Subplan Name'])
    if (n[k]) facts.push(`<span class="k">${k}</span> ${esc(Array.isArray(n[k]) ? n[k].join(', ') : n[k])}`);
  for (const k of ['Index Searches', 'Rows Removed by Filter', 'Rows Removed by Index Recheck', 'Rows Removed by Join Filter', 'Heap Fetches', 'Exact Heap Blocks', 'Lossy Heap Blocks', 'Cache Hits', 'Cache Misses', 'Cache Evictions', 'Sort Method', 'Sort Space Used', 'Sort Space Type', 'Hash Batches', 'Peak Memory Usage', 'Workers Planned', 'Subplans Removed', 'Full-sort Groups'])
    if (n[k] !== undefined && n[k] !== 0 || (k === 'Heap Fetches' && n[k] === 0)) facts.push(`<span class="k">${k}</span> ${esc(typeof n[k] === 'object' ? JSON.stringify(n[k]) : n[k])}${k === 'Sort Space Used' || k === 'Peak Memory Usage' ? ' kB' : ''}`);
  const hit = n['Shared Hit Blocks'], rd = n['Shared Read Blocks'], tmp = (n['Temp Read Blocks'] || 0) + (n['Temp Written Blocks'] || 0);
  const buf = hit !== undefined && (hit || rd || tmp) ? `<span class="k">Buffers</span> hit ${hit}${rd ? `, read ${rd}` : ''}${tmp ? `, temp ${tmp}` : ''}` : '';
  if (buf) facts.push(buf);
  const rows = act === undefined ? `est. ${est} rows` : `<span class="${ratio >= 10 ? 'bad' : ''}">est. ${est} · actual ${act}${loops > 1 ? ` × ${loops} loops` : ''}</span>`;
  const time = n['Actual Total Time'] !== undefined ? `${n['Actual Total Time'].toFixed(3)} ms` : `cost ${n['Startup Cost']}..${n['Total Cost']}`;
  return `<li class="pn${n['Node Type'] === 'Seq Scan' ? ' seq' : ''}"><div class="pb"><div class="pt">${esc(name)}${on}${idx}</div>
    <div class="pm">${rows}<span>${time}</span>${act !== undefined ? `<span class="c">cost ${n['Startup Cost']}..${n['Total Cost']}</span>` : ''}</div>
    ${facts.length ? `<div class="pf">${facts.join('<br>')}</div>` : ''}</div>
    ${n.Plans ? `<ul>${n.Plans.map(c => planNode(c, depth + 1)).join('')}</ul>` : ''}</li>`;
}
SCENES.plan = async (host, p, key) => {
  const L = LESSONS[cur.li], S = L.steps[cur.si];
  let sql = p.sql; if (!sql) { const all = split(edits[key] ?? S.sql ?? ''); sql = all[all.length - 1] || ''; }
  sql = sql.replace(/^\s*EXPLAIN\s*(\([^)]*\))?\s*/i, '');
  const opts = p.analyze === false ? 'FORMAT JSON' : 'ANALYZE, BUFFERS, FORMAT JSON';
  let rows; try { rows = await q(`EXPLAIN (${opts}${p.settings ? ', SETTINGS' : ''}) ${sql}`); }
  catch (e) { if (e.message === 'NOTREC') throw e; return none(host, /does not exist/.test(e.message) ? 'Run this step\'s SQL first, then the plan appears here.' : `This statement has no plan to draw: ${esc(e.message)}`); }
  let j = rows[0]['QUERY PLAN']; if (typeof j === 'string') j = JSON.parse(j); j = j[0];
  host.innerHTML = `<div class="plansc">${p.caption ? `<p class="cap">${p.caption}</p>` : ''}
    <div class="facts"><span>Query</span><b class="mono">${esc(sql.replace(/\s+/g, ' ').slice(0, 150))}${sql.length > 150 ? '…' : ''}</b>
    ${j['Planning Time'] !== undefined ? `<span>Planning</span><b>${j['Planning Time'].toFixed(3)} ms</b><span>Execution</span><b>${j['Execution Time'].toFixed(3)} ms</b>` : ''}</div>
    <ul class="ptree">${planNode(j.Plan, 0)}</ul>
    <p class="small">Read it from the bottom up: each node feeds its parent. Rows in red are off by 10× or more from the planner's estimate.${p.analyze === false ? ' This plan was not run (no ANALYZE).' : ''}</p></div>`;
};
// what ANALYZE knows about one column
SCENES.stats = async (host, p) => {
  const r = (await q(`SELECT null_frac::float8 nf, avg_width aw, n_distinct::float8 nd, correlation::float8 co, most_common_vals::text mcv, most_common_freqs::text mcf, histogram_bounds::text hb
    FROM pg_stats WHERE schemaname = current_schema() AND tablename = $1 AND attname = $2`, [p.rel, p.col]))[0];
  if (!r) return none(host, `No statistics for <code>${esc(p.rel)}.${esc(p.col)}</code> yet. Run this step's SQL, which runs ANALYZE.`);
  const arr = t => !t ? [] : t.replace(/^\{|\}$/g, '').match(/("([^"\\]|\\.)*"|[^,]+)/g)?.map(x => x.replace(/^"|"$/g, '')) || [];
  const mv = arr(r.mcv), mf = arr(r.mcf).map(Number), hb = arr(r.hb), max = Math.max(...mf, 0.0001);
  host.innerHTML = `<div class="statsc"><div class="facts"><span>Column</span><b>${esc(p.rel)}.${esc(p.col)}</b><span>null_frac</span><b>${+r.nf.toFixed(4)}</b><span>n_distinct</span><b>${r.nd}${r.nd < 0 ? ` (that is ${Math.round(-r.nd * 100)}% of rows: grows with the table)` : ''}</b><span>correlation</span><b>${r.co == null ? '—' : +r.co.toFixed(3)}</b><span>avg_width</span><b>${r.aw} bytes</b></div>
    <h4 class="gh">Most common values (${mv.length})</h4>${mv.length ? `<div class="mcv">${mv.slice(0, 20).map((v, i) => `<div><span class="v">${esc(v)}</span><span class="bar" style="width:${mf[i] / max * 100}%"></span><span class="f">${(mf[i] * 100).toFixed(1)}%</span></div>`).join('')}</div>` : '<p class="small">None: no value is common enough to list.</p>'}
    ${hb.length ? `<h4 class="gh">Histogram (${hb.length - 1} buckets, each holding about the same number of rows)</h4>` : '<h4 class="gh">Histogram</h4>'}${hb.length ? `<div class="hist">${hb.slice(0, 101).map(v => `<span title="${esc(v)}"></span>`).join('')}</div><p class="small">From ${esc(hb[0])} to ${esc(hb.at(-1))}. Values in the list of most common values are left out of the histogram.</p>` : '<p class="small">No histogram: every value fits in the list of most common values.</p>'}</div>`;
};
// two sessions on a real PostgreSQL 16, recorded in sessions.json
let SESS = null, SQLA = null;
const getJSON = async (f) => (await fetch(f)).json();
SCENES.timeline = async (host, p) => {
  SESS ||= await getJSON('./sessions.json'); const log = SESS[p.id];
  if (!log) return none(host, 'This recording is missing.');
  const rows = log.map((e, i) => {
    const out = e.out || ''; const err = /^ERROR/m.test(out);
    const body = `<div class="ev${err ? ' err' : ''}${e.wait ? ' wait' : ''}"><code>${esc(e.sql)}</code>${e.wait ? `<span class="tag">waits${e.released_by !== undefined ? `, until step ${e.released_by + 1}` : ''}</span>` : ''}<pre>${esc(out.length > 600 ? out.slice(0, 600) + '\n…' : out)}</pre></div>`;
    return `<tr><td class="no">${i + 1}</td><td>${e.s === 'A' ? body : ''}</td><td>${e.s === 'B' ? body : ''}</td></tr>`; }).join('');
  host.innerHTML = `<div class="tlsc">${p.caption ? `<p class="cap">${p.caption}</p>` : ''}<table class="tl"><thead><tr><th></th><th>Session A</th><th>Session B</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="small">Recorded on a real PostgreSQL 16 server with two connections, because the Postgres in this page has only one. Time runs downward.</p></div>`;
};
// SQLAlchemy 2.0 code and the SQL it sent, recorded against a real PostgreSQL 16
SCENES.code = async (host, p) => {
  SQLA ||= await getJSON('./sqla.json');
  if (p.id === 'prelude') { host.innerHTML = `<div class="codesc">${p.caption ? `<p class="cap">${p.caption}</p>` : ''}<h4 class="gh">models.py: used by every example in Phase 7</h4><pre class="py">${esc(SQLA.prelude)}</pre></div>`; return; }
  const ex = SQLA.ex[p.id];
  if (!ex) return none(host, 'This recording is missing.');
  const sql = ex.sql.map(l => l.replace(/\s+/g, ' ').trim()).map(l => l.length > 260 ? l.slice(0, 260) + '…' : l);
  host.innerHTML = `<div class="codesc">${p.caption ? `<p class="cap">${p.caption}</p>` : ''}<div class="cg"><div><h4 class="gh">Python</h4><pre class="py">${esc(ex.code)}</pre>
    ${ex.printed ? `<h4 class="gh">It printed</h4><pre>${esc(ex.printed)}</pre>` : ''}</div>
    <div><h4 class="gh">SQL that reached Postgres</h4><ol class="sqll">${sql.map(l => `<li class="${/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/.test(l) ? 'tx' : ''}">${esc(l)}</li>`).join('')}</ol></div></div>
    <p class="small">Run with SQLAlchemy 2.0 and psycopg 3 against a real PostgreSQL 16, with SQL logging on. The models are in step 1 of Module 31.</p></div>`;
};

// ---------- UI ----------
function lessonDone(l) { const s = seen[l.id] || []; return s.length >= l.steps.length; }
function renderSide() {
  const open = LESSONS[cur.li].phase;
  $('lessonList').innerHTML = PHASES.map(ph => { const ls = LESSONS.map((l, i) => [l, i]).filter(([l]) => l.phase === ph.n);
    const d = ls.filter(([l]) => lessonDone(l)).length;
    return `<li class="ph"><details ${ph.n === open ? 'open' : ''}><summary><span class="pn">Phase ${ph.n}</span><span class="pt">${esc(ph.title)}</span><span class="cnt">${d}/${ls.length}</span></summary><ol>${ls.map(([l, i]) => { const s = (seen[l.id] || []).length;
      return `<li><a href="#${l.id}-s1" aria-current="${i === cur.li}" class="${lessonDone(l) ? 'done' : ''}${l.deep ? ' deep' : ''}"><span class="no">${lessonDone(l) ? '✓' : esc(l.n)}</span><span>${esc(l.title)}</span><span class="cnt">${s}/${l.steps.length}</span></a></li>`; }).join('')}</ol></details></li>`; }).join('');
  const done = LESSONS.filter(lessonDone).length; $('progTxt').textContent = `${done} / ${LESSONS.length}`; $('progBar').style.width = done / LESSONS.length * 100 + '%';
}
function stepKey() { return `${LESSONS[cur.li].id}-s${cur.si + 1}`; }
$('allPh')?.addEventListener('click', e => { const on = $('lessonList').classList.toggle('all'); e.currentTarget.setAttribute('aria-expanded', on); e.currentTarget.textContent = on ? 'This phase' : 'All phases'; });
const IDX = Object.fromEntries(LESSONS.map((l, i) => [l.id, i]));
function renderStep() {
  const L = LESSONS[cur.li], S = L.steps[cur.si];
  (seen[L.id] ||= []); if (!seen[L.id].includes(cur.si)) { seen[L.id].push(cur.si); store.set('seen', seen); }
  $('lTitle').textContent = L.title; $('lSub').textContent = L.sub; $('lMeta').textContent = `${L.deep ? 'Deep dive' : 'Module'} ${L.n} · Phase ${L.phase}: ${PHASES[L.phase - 1].title} · about ${L.mins} min`; $('lName').textContent = L.title;
  $('stepNo').textContent = `Step ${cur.si + 1} of ${L.steps.length}`; $('stepKind').textContent = KIND[S.kind]; $('stepKind').className = 'kind ' + S.kind; $('stepTitle').textContent = S.title;
  const key = stepKey(); let html = S.text ? `<div class="txt">${S.text}</div>` : '';
  if (S.sql) html += `<div class="ed"><textarea id="sql" spellcheck="false" aria-label="SQL for this step">${esc(edits[key] ?? S.sql)}</textarea>
    <div class="row"><button class="btn go" id="run">${mode === 'replay' ? 'Show the result' : 'Run'}</button><button class="btn" id="resetSql">Reset SQL</button><button class="btn" id="resetLesson">Reset lesson</button></div>
    <div class="small">Each statement runs on its own, as in psql. Ctrl or Cmd + Enter runs it.</div><div class="out" id="out"></div></div>`;
  if (S.insight) html += `<div class="insight"><b>Insight.</b> ${S.insight}</div>`;
  if (S.note) html += `<div class="note">${S.note}</div>`;
  if (S.kind === 'check') html += S.qs.map((x, qi) => { const a = answers[`${key}-${qi}`];
    return `<div class="mcq" data-q="${qi}"><p>${esc(x.q)}</p>${x.o.map((o, oi) => `<button data-o="${oi}" class="${a === undefined ? '' : oi === x.a ? 'right' : oi === a ? 'wrong' : ''}">${esc(o)}</button>`).join('')}
      ${a !== undefined ? `<p class="why">${a === x.a ? 'Right. ' : 'Not quite. '}${esc(x.why)}</p>` : ''}</div>`; }).join('');
  if (S.kind === 'teach') html += `<div class="teach ed"><div class="txt"><p>${esc(S.prompt)}</p></div>
    <textarea id="teachTxt" aria-label="Your explanation">${esc(drafts[L.id] || '')}</textarea>
    <div class="row"><button class="btn" id="copyTeach">Copy</button><button class="btn go" id="sendTeach" hidden>Send to Claude to mark</button></div>
    <p class="small" id="teachNote">Paste it to Claude in the chat and ask for a mark, the way a strict teacher would.</p></div>`;
  $('stepBody').innerHTML = html;
  $('learnBox').innerHTML = `<h3><span>You'll learn</span><span class="small">${L.learn.length}</span></h3><ul>${L.learn.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  $('dots').innerHTML = L.steps.map((s, i) => `<a href="#${L.id}-s${i + 1}" ${i === cur.si ? 'aria-current="step"' : ''} class="${(seen[L.id] || []).includes(i) ? 'done' : ''}" aria-label="Step ${i + 1}: ${esc(s.title)}">${i + 1}<span class="t">${esc(s.short || s.title)}</span></a>`).join('');
  $('prev').disabled = cur.li === 0 && cur.si === 0;
  $('next').textContent = cur.si === L.steps.length - 1 ? (cur.li === LESSONS.length - 1 ? 'Finish' : 'Next module') : 'Next';
  // wire
  const ta = $('sql');
  if (ta) { ta.oninput = () => { edits[key] = ta.value; snap(); }; ta.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } };
    $('run').onclick = run; $('resetSql').onclick = () => { delete edits[key]; ta.value = S.sql; snap(); };
    $('resetLesson').onclick = async () => { if (mode === 'replay') { ran[L.id] = new Set(); $('out').innerHTML = ''; renderScene(); return; } if (!db || busy) return; busy = true; $('out').innerHTML = '<p class="small">Resetting this lesson\'s tables…</p>';
      try { await prepare(L, true); Object.keys(view).forEach(k => k.startsWith(L.id + '-') && delete view[k]); $('out').innerHTML = '<p class="small">Fresh tables, as at the start of the lesson.</p>'; } catch (e) { $('out').innerHTML = `<p class="small">${esc(e.message)}</p>`; }
      busy = false; renderScene(); }; }
  document.querySelectorAll('.mcq button').forEach(b => b.onclick = () => { const qi = +b.closest('.mcq').dataset.q; answers[`${key}-${qi}`] = +b.dataset.o; renderStep(); });
  const tt = $('teachTxt');
  if (tt) { tt.oninput = () => { drafts[L.id] = tt.value; store.set('drafts', drafts); snap(); };
    $('copyTeach').onclick = () => navigator.clipboard.writeText(`Module ${L.n} teach-back, "${L.title}":\n\n${tt.value}`).then(() => $('teachNote').textContent = 'Copied. Paste it to Claude in the chat.', () => $('teachNote').textContent = 'Copy didn\'t work here. Select the text and copy it.');
    wireSend(L, tt); }
  renderSide();
}
function wireSend(L, tt) {
  const btn = $('sendTeach'); if (!btn || !window.claude?.use) return;
  window.claude.use('room').then(async room => {
    const can = await room?.canSendToClaudeSession?.().catch(() => 'off'); btn.hidden = can !== 'available';
    const deliver = 'userActivation' in MessageEvent.prototype ? 'send' : 'stage';
    btn.onclick = () => { $('teachNote').textContent = '';
      room.sendToClaudeSession({ module: L.n, title: L.title, prompt: L.steps.at(-1).prompt, myAnswer: tt.value, ask: 'Please mark my teach-back like a strict teacher.' }, { deliver })
        .then(() => { $('teachNote').textContent = 'Check the channel.'; }).catch(() => { $('teachNote').textContent = 'This may not have reached Claude.'; }); };
  }).catch(() => {});
}
async function run() {
  if (mode === 'replay') { const L = LESSONS[cur.li], r = REC.runs[stepKey()];
    if (r) { showResults($('out'), dec(r)); $('out').insertAdjacentHTML('afterbegin', '<p class="note">These are the recorded results of this exact SQL from a real run, because live Postgres couldn\'t start in this browser. Edits to the SQL can\'t run here.</p>'); (ran[L.id] ||= new Set()).add(cur.si); renderScene(); }
    else $('out').innerHTML = '<p class="small">No recorded result for this step.</p>'; return; }
  if (!db) { $('out').innerHTML = `<p class="small">${dbErr ? 'Postgres could not start in this browser.' : 'Postgres is still starting. It runs as soon as it\'s ready.'}</p>`; return; }
  if (busy) return; busy = true; const L = LESSONS[cur.li], S = L.steps[cur.si]; $('run').disabled = true; $('out').innerHTML = '<p class="small">Running…</p>';
  try { await prepare(L); await catchUp(L, cur.si); const sql = $('sql').value; const res = await runScript(sql, L.id, S.keepGoing); ran[L.id].add(cur.si); if (RECORD) recBuf.runs[stepKey()] = enc(res); showResults($('out'), res);
    if (S.keyFromSql) { const m = /id\s*=\s*(\d+)/i.exec(sql); if (m) S.scene.key = +m[1]; } }
  catch (e) { $('out').innerHTML = `<div class="res err"><div class="msg">${esc(e.message)}</div></div>`; }
  busy = false; const r = $('run'); if (r) r.disabled = false; renderScene();
}
async function renderScene() {
  const host = $('scene'); const tok = ++renderTok;
  if (mode === 'replay') { const L = LESSONS[cur.li], S = L.steps[cur.si]; recKey = `${stepKey()}|${(ran[L.id] || new Set()).has(cur.si) ? 'after' : 'before'}`;
    if (!REC.scenes[recKey]) recKey = `${stepKey()}|after`;
    try { const tmp = document.createElement('div'); tmp.style.display = 'contents'; host.replaceChildren(tmp); await SCENES[S.scene.type](tmp, S.scene, stepKey()); }
    catch (e) { host.innerHTML = `<p class="empty">${e.message === 'NOTREC' ? 'Exploring other pages needs live Postgres, which couldn\'t start in this browser. Step back to the page this step shows.' : esc(e.message)}</p>`; }
    return; }
  if (!db) { if (dbErr) host.innerHTML = `<div class="loadbox"><p>Postgres couldn't start in this browser (${esc(dbErr.message || dbErr)}).</p><p class="small">The lessons still read well, and the Reference tab has every exercise with my real results. A recent desktop Chrome, Edge, Firefox or Safari should run it.</p></div>`; return; }
  const L = LESSONS[cur.li], S = L.steps[cur.si];
  try { await prepare(L); if (!busy) { busy = true; try { await catchUp(L, cur.si); } finally { busy = false; } } if (tok !== renderTok) return;
    recKey = `${stepKey()}|${ran[L.id]?.has(cur.si) ? 'after' : 'before'}`;
    const tmp = document.createElement('div'); tmp.style.display = 'contents';
    host.replaceChildren(tmp); await SCENES[S.scene.type](tmp, S.scene, stepKey()); window.__sceneSeq = (window.__sceneSeq || 0) + 1; }
  catch (e) { if (tok === renderTok) host.innerHTML = `<p class="empty">Couldn't draw this: ${esc(e.message)}</p>`; console.error(e); }
}

// ---------- playground ----------
async function playRun() {
  const out = $('playOut'); if (!db) { out.innerHTML = `<p class="small">${mode === 'replay' ? 'The playground needs live Postgres, which couldn\'t start in this browser.' : 'Postgres is still starting.'}</p>`; return; }
  if (busy) return; busy = true; $('playRun').disabled = true; out.innerHTML = '<p class="small">Running…</p>';
  try { showResults(out, await runScript($('playSql').value, 'play')); } catch (e) { out.innerHTML = esc(e.message); }
  busy = false; $('playRun').disabled = false; playScene();
}
async function playScene() {
  const host = $('playScene'); if (mode === 'replay') { host.innerHTML = '<p class="empty">The playground needs live Postgres, which couldn\'t start in this browser.</p>'; return; }
  if (!db) { host.innerHTML = '<p class="empty">Waiting for Postgres…</p>'; return; }
  await setPath('play');
  const rels = await q(`SELECT relname::text AS r FROM pg_class WHERE relnamespace = 'play'::regnamespace AND relkind IN ('r','i') AND pg_relation_size(oid) > 0 ORDER BY relkind DESC, 1`);
  if (!rels.length) { host.innerHTML = '<p class="empty">Make a table with at least one row, and its pages appear here.</p>'; return; }
  const st = view['play'] ||= {}; if (!st.rel || !rels.some(r => r.r === st.rel)) st.rel = rels[0].r;
  const tmp = document.createElement('div'); tmp.style.display = 'contents'; host.replaceChildren(tmp);
  const save = cur.tab; await SCENES.page(tmp, { rel: st.rel, blk: 0 }, 'play');
}

// ---------- reference ----------
let refLoaded = false;
async function loadRef() {
  if (refLoaded) return; refLoaded = true;
  try { const data = await (await fetch('./reference.json')).json();
    $('refLinks').innerHTML = data.map((d, i) => `<a href="#reference" data-i="${i}">${esc(d.short)}</a>`).join('');
    $('refBody').innerHTML = data.map((d, i) => `<article id="ref-${i}">${d.html}</article>`).join('');
    $('refLinks').querySelectorAll('a').forEach(a => a.onclick = e => { e.preventDefault(); document.getElementById('ref-' + a.dataset.i).scrollIntoView(); });
  } catch (e) { $('refBody').innerHTML = `<p>Couldn't load the reference: ${esc(e.message)}</p>`; }
}

// ---------- routing ----------
function route() {
  const h = location.hash.slice(1);
  let tab = 'learn';
  if (h === 'playground') tab = 'play'; else if (h === 'reference') tab = 'ref';
  else { const m = /^([a-z]+\d+)-s(\d+)$/.exec(h); if (m && IDX[m[1]] !== undefined) { const li = IDX[m[1]]; cur.li = li; cur.si = Math.min(LESSONS[li].steps.length, Math.max(1, +m[2])) - 1; } }
  cur.tab = tab;
  for (const [id, t] of [['learn', 'learn'], ['play', 'play'], ['ref', 'ref']]) $(id).classList.toggle('on', t === tab);
  document.querySelectorAll('nav.tabs a').forEach(a => a.toggleAttribute('aria-current', a.dataset.tab === tab) || a.dataset.tab === tab && a.setAttribute('aria-current', 'page'));
  document.querySelectorAll('nav.tabs a').forEach(a => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (tab === 'learn') { renderStep(); renderScene(); }
  if (tab === 'play') playScene();
  if (tab === 'ref') loadRef();
  snap();
}
function go(d) {
  const L = LESSONS[cur.li]; let li = cur.li, si = cur.si + d;
  if (si >= L.steps.length) { if (li < LESSONS.length - 1) { li++; si = 0; } else si = L.steps.length - 1; }
  if (si < 0) { if (li > 0) { li--; si = LESSONS[li].steps.length - 1; } else si = 0; }
  location.hash = `${LESSONS[li].id}-s${si + 1}`;
}
function snap() { window.claude?.hot?.snapshot?.(() => ({ edits, play: $('playSql').value })); }

{
  readColours();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { readColours(); if (cur.tab === 'learn') renderScene(); });
  new MutationObserver(() => { readColours(); if (db && cur.tab === 'learn') renderScene(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  $('prev').onclick = () => go(-1); $('next').onclick = () => go(1);
  addEventListener('keydown', e => { if (/TEXTAREA|INPUT|SELECT/.test(document.activeElement?.tagName) || cur.tab !== 'learn') return;
    if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); });
  addEventListener('hashchange', route);
  $('playRun').onclick = playRun;
  $('playSql').onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); playRun(); } };
  $('playSql').oninput = snap;
  $('playReset').onclick = async () => { if (!db || busy) return; busy = true; await db.exec('DROP SCHEMA IF EXISTS play CASCADE'); await db.exec('CREATE SCHEMA play'); delete view.play; busy = false; $('playOut').innerHTML = '<p class="small">The playground is empty again.</p>'; playScene(); };
  const start = d => { if (d?.edits) Object.assign(edits, d.edits); if (d?.play) $('playSql').value = d.play; if (!location.hash) history.replaceState(null, '', `#${LESSONS[0].id}-s1`); route(); boot(); };
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}

window.__dump = () => JSON.stringify(recBuf);
