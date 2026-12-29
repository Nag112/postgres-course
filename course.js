import { LESSONS as DEEP } from './lessons.js';
import { P1 } from './mods/p1.js'; import { P2 } from './mods/p2.js'; import { P3 } from './mods/p3.js';
import { P4 } from './mods/p4.js'; import { P5 } from './mods/p5.js'; import { P6 } from './mods/p6.js';
import { P7 } from './mods/p7.js'; import { P8 } from './mods/p8.js'; import { P9 } from './mods/p9.js';
import { P10 } from './mods/p10.js'; import { P11 } from './mods/p11.js'; import { P12 } from './mods/p12.js';

export const PHASES = [
  'Foundations', 'Advanced SQL', 'Storage internals', 'Indexing', 'Query planner and performance',
  'Transactions, locking and concurrency', 'Python and SQLAlchemy', 'Vacuum, maintenance and observability',
  'Advanced database architecture', 'Infrastructure and Aurora', 'Production capstone',
  'Ten concepts for senior engineers',
].map((title, i) => ({ n: i + 1, title }));

const d = id => DEEP.find(l => l.id === id);
const deep = (id, phase, n) => ({ ...d(id), phase, n, deep: true });
// Deep dives sit right after the module they go deeper on.
const AFTER = {
  m12: [deep('l1', 3, '12a'), deep('l2', 3, '12b'), deep('l3', 3, '12c')],
  m13: [deep('l4', 3, '13a')],
  m15: [deep('l5', 3, '15a')],
  m17: [deep('l8', 4, '17a')],
  m42: [deep('l6', 10, '42a'), deep('l9', 10, '42b')],
  m43: [deep('l7', 10, '43a')],
  m50: [deep('l10', 11, '50a')],
};
export const LESSONS = [...P1, ...P2, ...P3, ...P4, ...P5, ...P6, ...P7, ...P8, ...P9, ...P10, ...P11, ...P12]
  .flatMap(m => [m, ...(AFTER[m.id] || [])]);
