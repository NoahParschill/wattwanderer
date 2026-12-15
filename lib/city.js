// Innenstadtleben einer Objektzelle:
//  shops()  hängt echte Läden, Cafés und Gasthäuser aus OpenStreetMap an die passende Hauswand  → c.sh
//  parked() stellt parkende Autos neben die Fahrbahn, nie auf Straße, Strecke oder in Häuser     → c.pc
import { near } from './route.js'; import { inside, roadIndex, routeHit, routeWidth } from './detail.js';
const R2 = v => Math.round(v * 100) / 100, rnd = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
/** Grundrisse und Wandfüße aller Gebäude, gerastert */
function walls(c) {
  const S = 16, E = new Map(), F = new Map(), put = (G, x0, z0, x1, z1, v) => { for (let a = Math.floor(x0 / S); a <= Math.floor(x1 / S); a++) for (let b = Math.floor(z0 / S); b <= Math.floor(z1 / S); b++) { const k = a * 1e6 + b; (G.get(k) || G.set(k, []).get(k)).push(v); } };
  const foot = (p, s) => { let a = 1e9, b = -1e9, d = 1e9, e = -1e9; for (let i = 0; i < p.length; i += s) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); d = Math.min(d, p[i + s - 1]); e = Math.max(e, p[i + s - 1]); } put(F, a, d, b, e, [p, s]); };
  const edge = (ax, az, bx, bz) => { const l = Math.hypot(bx - ax, bz - az); if (l < 2.6) return; put(E, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), { ax, az, bx, bz, l, used: [] }); };
  for (const b of c.l || []) { for (const p of b.r) foot(p, 3); for (const w of b.w) for (let i = 0, n = w.length; i < n; i += 3) { const j = (i + 3) % n; if (w[i + 1] < b.y + .4 && w[j + 1] < b.y + .4) edge(w[i], w[i + 2], w[j], w[j + 2]); } }
  for (const b of c.b) { if (b.mh) continue; foot(b.p, 2); for (let i = 0, n = b.p.length; i < n; i += 2) { const j = (i + 2) % n; edge(b.p[i], b.p[i + 1], b.p[j], b.p[j + 1]); } }
  return { in: (x, z) => (F.get(Math.floor(x / S) * 1e6 + Math.floor(z / S)) || []).some(([p, s]) => inside(x, z, p, s)),
    near: (x, z, m) => { const o = new Set(); for (let a = Math.floor((x - m) / S); a <= Math.floor((x + m) / S); a++) for (let b = Math.floor((z - m) / S); b <= Math.floor((z + m) / S); b++) for (const e of E.get(a * 1e6 + b) || []) o.add(e); return o; } };
}
/** Gehwege an bebauten Straßen: je Straßenpunkt 1 = links/rechts Gehweg (nicht über Strecke, Wege oder Häuser) */
export function walks(r, c, ix, iz) { const W = walls(c), road = roadIndex(c.r);
  for (const q of c.rd || []) { if (!/^(residential|living_street|tertiary|secondary|primary|unclassified)$/.test(q.k) || q.b) continue; const n = q.p.length / 6, L = [], R = [];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), tx = q.p[b * 6] - q.p[a * 6], tz = q.p[b * 6 + 1] - q.p[a * 6 + 1], l = Math.hypot(tx, tz) || 1, x = q.p[i * 6], z = q.p[i * 6 + 1];
      for (const [o, A] of [[1, L], [-1, R]]) { const d = q.w / 2 + 1, px = x + tz / l * d * o, pz = z - tx / l * d * o; A.push(!routeHit(r, px, pz, .6) && !road(px, pz, .1, v => v.k === q.k && Math.abs(v.w - q.w) < .01) && !W.in(px, pz) && W.near(px, pz, 22).size ? 1 : 0); } }
    q.sl = L.join(''); q.sr = R.join(''); }
  // auch an der Straße, auf der die Strecke selbst verläuft
  c.wk = []; const kind = i => { const s = r.surf; let a = 0, b = s.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (s[m][0] <= i) a = m; else b = m - 1; } return s[a]?.[3] || ''; }; let cur = null;
  for (let i = 1; i < r.n - 1; i++) { const x = r.x[i], z = r.z[i]; if (Math.floor(x / 1024) !== ix || Math.floor(z / 1024) !== iz) { cur = null; continue; } if (r.flag[i] || !/^(residential|living_street|tertiary|secondary|primary|unclassified)$/.test(kind(i)) || !W.near(x, z, 30).size) { cur = null; continue; }
    const w = routeWidth(r, i), tx = r.x[i + 1] - r.x[i - 1], tz = r.z[i + 1] - r.z[i - 1], l = Math.hypot(tx, tz) || 1, f = o => { const px = x + tz / l * (w / 2 + 1) * o, pz = z - tx / l * (w / 2 + 1) * o; return !W.in(px, pz) && !road(px, pz, .1, v => v.k === kind(i)) && W.near(px, pz, 22).size ? 1 : 0; };
    if (!cur) c.wk.push(cur = { k: 'route', w, p: [], sl: '', sr: '' }); const y = r.y[i]; cur.p.push(x, z, y, y, y, 0); cur.sl += f(1); cur.sr += f(-1); }
  c.wk = c.wk.filter(q => q.p.length >= 12); }
export async function shops(r, c, ground) {
  c.sh = []; c.fs = []; const Q = (c.q || []).filter(s => s.t !== 3), FS = (c.q || []).filter(s => s.t === 3); delete c.q; if (FS.length) { const rd = roadIndex(c.r), h = await ground(r, FS.map(s => s.x), FS.map(s => s.z)); FS.forEach((s, i) => { const k = rd(s.x, s.z, 40); c.fs.push([s.x, R2(h[i]), s.z, k ? R2(Math.atan2(k[1], k[2])) : 0, s.n || '']); }); } if (!Q.length) return; const W = walls(c), road = roadIndex(c.r), out = [];
  for (const s of Q) { if (!near(r, s.x, s.z, 70)) continue; let best = null;
    for (const e of W.near(s.x, s.z, 18)) { const tx = (e.bx - e.ax) / e.l, tz = (e.bz - e.az) / e.l, w = Math.min(e.l - .5, s.t === 2 ? 5.5 : 4.4), u = Math.max(w / 2 + .2, Math.min(e.l - w / 2 - .2, (s.x - e.ax) * tx + (s.z - e.az) * tz)), x = e.ax + tx * u, z = e.az + tz * u, d = Math.hypot(x - s.x, z - s.z); if (d > 18 || e.used.some(q => Math.abs(q[0] - u) < (q[1] + w) / 2 + .3)) continue;
      const a = W.in(x - tz * .5, z + tx * .5), b = W.in(x + tz * .5, z - tx * .5); if (a === b) continue; const g = a ? 1 : -1, nx = tz * g, nz = -tx * g; if (W.in(x + nx * 1.8, z + nz * 1.8)) continue; // Brandwand oder enger Spalt
      const street = routeHit(r, x + nx * 4, z + nz * 4, 5) || road(x + nx * 4, z + nz * 4, 4), score = d + (street ? 0 : 14); if (!best || score < best.score) best = { score, e, u, w, x, z, nx, nz }; }
    if (!best || best.score > 24) continue; const { e, u, w, x, z, nx, nz } = best; e.used.push([u, w]); const hit = (o, m) => routeHit(r, x + nx * o, z + nz * o, m) || road(x + nx * o, z + nz * o, m), car = (o, m) => routeHit(r, x + nx * o, z + nz * o, m) || road(x + nx * o, z + nz * o, m, v => /^(footway|pedestrian|path)$/.test(v.k));
    out.push({ x: R2(x), z: R2(z), nx: R2(nx), nz: R2(nz), w: R2(w), t: s.t, n: s.n, a: hit(.9, .3) ? 0 : 1, o: s.t === 2 && !car(2.4, 1.3) && !W.in(x + nx * 3.4, z + nz * 3.4) ? 1 : 0 }); }
  if (!out.length) return; const h = await ground(r, out.map(s => s.x + s.nx * .4), out.map(s => s.z + s.nz * .4)); out.forEach((s, i) => s.y = R2(h[i])); c.sh = out;
}
const PARK = { residential: .34, living_street: .28, tertiary: .22, unclassified: .16, secondary: .14 };
export async function parked(r, c, ground) {
  c.pc = []; const W = walls(c), road = roadIndex(c.r), L = [], taken = [];
  for (const w of c.r) { const q = PARK[w.k]; if (!q || !w.m || w.b || w.t || w.w < 4.5) continue;
    for (let i = 0; i + 3 < w.p.length; i += 2) { const ax = w.p[i], az = w.p[i + 1], dx = w.p[i + 2] - ax, dz = w.p[i + 3] - az, l = Math.hypot(dx, dz); if (l < 8) continue; const tx = dx / l, tz = dz / l;
      for (let s = 4; s < l - 4; s += 6) for (const g of [1, -1]) { const x = ax + tx * s - tz * g * (w.w / 2 + 1.05), z = az + tz * s + tx * g * (w.w / 2 + 1.05), k = rnd(x, z); if (k > q) continue;
        if (!W.near(x, z, 14).size) continue; // nur entlang bebauter Straßen
        let ok = true; for (const a of [-2.4, 0, 2.4]) for (const b of [-.95, .95]) { const px = x + tx * a - tz * b, pz = z + tz * a + tx * b; if (routeHit(r, px, pz, .9) || road(px, pz, 0) || W.in(px, pz)) ok = false; }
        if (!ok || taken.some(o => Math.hypot(o[0] - x, o[1] - z) < 5.6) || c.t.some(t => Math.hypot(t[0] - x, t[1] - z) < 2.9) || c.p.some(t => Math.hypot(t.x - x, t.z - z) < 2.9) || c.s.some(t => Math.hypot(t.x - x, t.z - z) < 2.9)) continue;
        taken.push([x, z]); L.push([x, z, Math.atan2(tx * g, tz * g) + Math.PI * (k * 97 % 1 > .9 ? 1 : 0), k * 1e4 % 1]); } } }
  if (!L.length) return; const h = await ground(r, L.map(q => q[0]), L.map(q => q[1])); c.pc = L.map((q, i) => [R2(q[0]), R2(h[i] + .04), R2(q[1]), R2(q[2]), R2(q[3])]);
}
