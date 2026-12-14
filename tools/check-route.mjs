// Abnahmeprüfung einer Strecke: node tools/check-route.mjs <id> [vonKm] [bisKm]
// Baut jede Objektzelle und meldet alles, was auf der Fahrbahn steht, schwebt oder kaputt ist.
import fs from 'node:fs'; import { loadRoute, near, dirOf } from '../lib/route.js'; import { bakeCell } from '../lib/bake.js'; import { routeHit, inside } from '../lib/detail.js';
const [id, a = 0, b = 1e6] = process.argv.slice(2), r = loadRoute(id), cells = new Set(), sum = {}, bad = {}, ex = [];
const add = (k, n = 1) => bad[k] = (bad[k] || 0) + n, note = (k, x, z) => { add(k); const n = near(r, x, z, 60); if (ex.length < 25) ex.push(`${k} bei km ${n ? (n[2] * r.step / 1000).toFixed(2) : '?'}`); };
for (let i = Math.floor(a * 1000 / r.step); i < Math.min(r.n, b * 1000 / r.step); i++) cells.add(Math.floor(r.x[i] / 1024) + '_' + Math.floor(r.z[i] / 1024));
let done = 0; const t0 = Date.now(); for (const k of cells) { const [ix, iz] = k.split('_').map(Number); if (!fs.existsSync(`${dirOf(id)}/osm/${k}.json`)) continue; const f = await bakeCell(id, ix, iz); if (!f) continue; const c = JSON.parse(fs.readFileSync(f)); for (const q in c.st || {}) sum[q] = (sum[q] || 0) + c.st[q];
  for (const o of [...c.p, ...c.s]) if (routeHit(r, o.x, o.z, .1)) note('Objekt auf der Fahrbahn: ' + o.k, o.x, o.z);
  for (const t of c.t) if (routeHit(r, t[0], t[1], .3)) note('Baum auf der Fahrbahn', t[0], t[1]);
  for (const l of c.f) for (let i = 0; i + 3 < l.p.length; i += 2) if (routeHit(r, (l.p[i] + l.p[i + 2]) / 2, (l.p[i + 1] + l.p[i + 3]) / 2, 0)) { note('Zaun oder Hecke quer: ' + l.k, l.p[i], l.p[i + 1]); break; }
  const B = [...c.b.filter(b => !/^(roof|carport)$/.test(b.k)).map(b => [[b.p], 2, b]), ...(c.l || []).map(b => [b.r, 3, b])];
  for (const [P, s, q] of B) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, ok = true; for (const p of P) for (let i = 0; i < p.length; i += s) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + s - 1]); z1 = Math.max(z1, p[i + s - 1]); if (!p.slice(i, i + s).every(Number.isFinite)) ok = false; } if (!ok) note('Haus mit ungültigen Punkten', x0, z0); if (Math.max(x1 - x0, z1 - z0) > 700) note('Haus unglaubwürdig groß', x0, z0);
    for (let u = Math.floor(x0 / 64); u <= Math.floor(x1 / 64); u++) for (let v = Math.floor(z0 / 64); v <= Math.floor(z1 / 64); v++) for (const i of r.grid.get(u * 1e6 + v) || []) if (!r.flag[i] && P.some(p => inside(r.x[i], r.z[i], p, s))) { note('Haus auf der Fahrbahn', r.x[i], r.z[i]); u = v = 1e9; break; }
    if (s === 3 && !q.w.length) note('Dach ohne Wände', x0, z0); if (s === 3 && Math.abs(q.s) > 12) note('Haus weit über oder unter dem Gelände', x0, z0); if (s === 2 && q.mh) add('Gebäudeteil auf anderem Gebäude (in Ordnung)'); }
  for (const w of c.rd) for (let i = 0; i < w.p.length; i++) if (!Number.isFinite(w.p[i])) { note('Straße mit Lücke', w.p[0], w.p[1]); break; }
  add('geprüfte Häuser', B.length); if (++done % 25 === 0) console.log(`${done}/${cells.size} ${((Date.now() - t0) / 60000).toFixed(1)} min`); }
console.log('Bereinigt', JSON.stringify(sum)); console.log('Ergebnis', JSON.stringify(bad, null, 1)); console.log(ex.join('\n')); process.exit(0);
