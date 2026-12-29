// Helpers shared by the module files.
export const topics = (items, scene, intro = '') => ({
  kind: 'topics', title: 'Everything in this module', short: 'Topic map', scene,
  text: `${intro}<dl class="topics">${items.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl>` });
export const teach = (prompt, scene) => ({ kind: 'teach', title: 'Teach it back', short: 'Teach', prompt,
  scene: scene || { type: 'html', html: `<div class="htmlsc"><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p><p class="small">Copy it to Claude in the chat and ask for a strict mark.</p></div>` } });
export const check = (qs, scene) => ({ kind: 'check', title: 'Check yourself', short: 'Check', qs,
  scene: scene || { type: 'html', html: `<div class="htmlsc"><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>` } });
export const stack = (rows, hi = []) => `<div class="stack">${rows.map(([b, s], i) => `${i ? '<div class="arrow">↓</div>' : ''}<div class="${hi.includes(i) ? 'hi' : ''}"><b>${b}</b><span>${s}</span></div>`).join('')}</div>`;
export const boxes = items => `<div class="boxes">${items.map(([b, s]) => `<div><b>${b}</b>${s}</div>`).join('')}</div>`;
export const table = (head, rows, cls = []) => `<div class="tw" style="border:0"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r, ri) => `<tr>${r.map((c, ci) => `<td class="${(cls[ri] || [])[ci] || ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
export const html = (h) => ({ type: 'html', html: h });
export const data = (sql, title, caption) => ({ type: 'data', items: Array.isArray(sql) ? sql.map(([s, t]) => ({ sql: s, title: t })) : [{ sql, title }], caption });

// A small clinical-trial style schema reused by many modules. Values are generated, never random,
// so every run gives the same numbers.
export const trial = ({ patients = 2000, appts = 0, profiles = false } = {}) => `
CREATE TABLE sites (id int PRIMARY KEY, name text NOT NULL, region text NOT NULL, tz text NOT NULL);
INSERT INTO sites SELECT g, 'Site ' || g, (ARRAY['us-east','us-west','eu','apac'])[1 + g % 4],
  (ARRAY['America/New_York','America/Los_Angeles','Europe/Berlin','Asia/Kolkata'])[1 + g % 4] FROM generate_series(1, 40) g;
CREATE TABLE studies (id int PRIMARY KEY, code text NOT NULL UNIQUE, phase int NOT NULL, active bool NOT NULL);
INSERT INTO studies SELECT g, 'ST-' || lpad(g::text, 3, '0'), 1 + g % 3, g % 5 <> 0 FROM generate_series(1, 25) g;
CREATE TABLE patients (id bigint PRIMARY KEY, site_id int NOT NULL REFERENCES sites, study_id int NOT NULL REFERENCES studies,
  first_name text NOT NULL, last_name text NOT NULL, email text, phone text, status text, created_at timestamptz NOT NULL${profiles ? ', profile jsonb' : ''});
INSERT INTO patients SELECT g, 1 + (g * 7) % 40, 1 + (g * 13) % 25,
  (ARRAY['Asha','Ravi','Meera','Kiran','Arjun','Priya','Dev','Anita','Sam','Lena','Omar','Yuki'])[1 + g % 12],
  (ARRAY['Rao','Iyer','Shah','Khan','Patel','Singh','Reddy','Nair','Das','Gupta','Lopez','Kim','Chen','Brown'])[1 + (g * 5) % 14],
  CASE WHEN g % 17 = 0 THEN NULL ELSE 'user' || g || '@' || (ARRAY['gmail.com','yahoo.com','outlook.com','example.org'])[1 + g % 4] END,
  '+1 (555) ' || lpad((g % 1000)::text, 3, '0') || '-' || lpad((g % 7919)::text, 4, '0'),
  CASE WHEN g % 100 < 55 THEN 'completed' WHEN g % 100 < 75 THEN 'Active-Enrollment' WHEN g % 100 < 85 THEN 'screening'
       WHEN g % 100 < 92 THEN 'active_enrollment' WHEN g % 100 < 98 THEN 'Withdrawn' ELSE NULL END,
  timestamptz '2025-01-01 00:00+00' + g * interval '23 minutes'${profiles ? `,
  jsonb_build_object('lang', (ARRAY['en','hi','es','ta'])[1 + g % 4], 'consent', g % 9 <> 0, 'tags', CASE WHEN g % 10 = 0 THEN '["vip"]'::jsonb ELSE '[]'::jsonb END,
    'history', (SELECT jsonb_agg(jsonb_build_object('visit', v, 'note', 'Visit note ' || v || ' for patient ' || g)) FROM generate_series(1, 1 + g % 4) v))` : ''}
FROM generate_series(1, ${patients}) g;
${appts ? `CREATE TABLE appointments (id bigint PRIMARY KEY, patient_id bigint NOT NULL REFERENCES patients, at timestamptz NOT NULL, kind text NOT NULL);
INSERT INTO appointments SELECT g, 1 + (g * 31) % ${patients}, timestamptz '2025-02-01 00:00+00' + g * interval '17 minutes',
  (ARRAY['screening','baseline','follow-up','follow-up','follow-up'])[1 + g % 5] FROM generate_series(1, ${appts}) g;` : ''}
SELECT pg_stat_force_next_flush();
ANALYZE;`;
