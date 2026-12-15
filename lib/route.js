// GPX → Streckendatei: glätten, gleichmäßig abtasten, Höhen, Brücken/Tunnel, Abschnittswechsel.
import fs from 'node:fs'; import path from 'node:path';
import { ROOT, demAt } from './tiles.js'; import { toXZ, toLL, dist, readGpx } from './geo.js';
export const STEP = 6;
export const dirOf = id => path.join(ROOT, 'data', 'routes', id);
function gauss(a, sig) { const r = Math.ceil(sig * 2.5), k = []; let s = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / 2 / sig / sig); k.push(v); s += v; } const n = a.length, o = new Float64Array(n); for (let i = 0; i < n; i++) { let v = 0; for (let j = -r; j <= r; j++) v += a[Math.max(0, Math.min(n - 1, i + j))] * k[j + r]; o[i] = v / s; } return o; }
function resample(P, st) { const X = [], Z = []; let acc = 0; X.push(P[0][0]); Z.push(P[0][1]); for (let i = 1; i < P.length; i++) { const [ax, az] = P[i - 1], [bx, bz] = P[i], L = Math.hypot(bx - ax, bz - az); let t = st - acc; while (t <= L) { X.push(ax + (bx - ax) * t / L); Z.push(az + (bz - az) * t / L); t += st; } acc = (acc + L) % st; } return [X, Z]; }
function splitGaps(pts) { const s = [[pts[0]]]; for (let i = 1; i < pts.length; i++) { if (dist(pts[i - 1], pts[i]) > 2500) s.push([]); s.at(-1).push(pts[i]); } return s.filter(x => x.length > 1); }
export async function buildGeometry(id, gpxText, meta = {}) {
  const g = readGpx(gpxText); if (g.pts.length < 2) throw new Error('Die GPX-Datei enthält keine Streckenpunkte.');
  const lons = g.pts.map(p => p[0]), lon0 = +(((Math.min(...minmax(lons)) + Math.max(...minmax(lons))) / 2).toFixed(4));
  const X = [], Z = [], skips = [];
  for (const seg of splitGaps(g.pts)) {
    const P = []; for (const p of seg) { const q = toXZ(p[0], p[1], lon0); if (!P.length || Math.hypot(q[0] - P.at(-1)[0], q[1] - P.at(-1)[1]) > .5) P.push(q); }
    let [x, z] = resample(P, 2); if (x.length < 10) continue; x = gauss(x, 2); z = gauss(z, 2);
    const [rx, rz] = resample(Array.from(x, (v, i) => [v, z[i]]), STEP);
    if (X.length) skips.push({ at: X.length, name: meta.skipNames?.[skips.length] || 'Transfer' });
    for (let i = 0; i < rx.length; i++) { X.push(rx[i]); Z.push(rz[i]); }
  }
  const n = X.length; if (n < 20) throw new Error('Die Strecke ist zu kurz.');
  const lo = new Float64Array(n), la = new Float64Array(n); for (let i = 0; i < n; i++) [lo[i], la[i]] = toLL(X[i], Z[i], lon0);
  const raw = new Float32Array(n); for (let i = 0; i < n; i += 3000) raw.set(await demAt(lo.subarray(i, i + 3000), la.subarray(i, i + 3000), 14), i);
  const r = { id, name: meta.name || g.name, lon0, step: STEP, n, x: X.map(v => +v.toFixed(2)), z: Z.map(v => +v.toFixed(2)), raw: Array.from(raw, v => +v.toFixed(2)), skips, bridges: [], tunnels: [], surf: [], places: [], credits: [] };
  profile(r); await saveRoute(r); return r;
}
const minmax = a => { let i = Infinity, x = -Infinity; for (const v of a) { if (v < i) i = v; if (v > x) x = v; } return [i, x]; };
/** Höhenprofil: Brücken/Tunnel linear überspannen, glätten, unrealistische Steigungen abbauen */
export function profile(r) {
  const n = r.n, y = Float64Array.from(r.raw); const cuts = [0, ...r.skips.map(s => s.at), n];
  for (let c = 0; c + 1 < cuts.length; c++) { const a = cuts[c], b = cuts[c + 1];
    for (const [f, t] of [...r.bridges, ...r.tunnels]) { if (f < a || t >= b) continue; const p = Math.max(a, f - 2), q = Math.min(b - 1, t + 2); for (let i = p; i <= q; i++) y[i] = y[p] + (y[q] - y[p]) * (i - p) / (q - p || 1); }
    let s = y.slice(a, b); const m = s.slice(); for (let i = 3; i < s.length - 3; i++) m[i] = [...s.slice(i - 3, i + 4)].sort((u, v) => u - v)[3];
    s = gauss(m, 11); if (r.fine) { const s2 = gauss(m, 34), ok = i => r.fine.some(([u, v]) => i >= u && i <= v); for (let i = 0; i < s.length; i++) if (!ok(a + i)) s[i] = s2[i]; } /* außerhalb amtlicher 1-m-Höhen */ const mx = .13 * STEP; // max. 13 %
    for (let k = 0; k < 60; k++) { let hit = false; for (let i = 1; i < s.length; i++) { const d = s[i] - s[i - 1]; if (Math.abs(d) > mx) { const e = (Math.abs(d) - mx) / 2 * Math.sign(d); s[i] -= e; s[i - 1] += e; hit = true; } } if (!hit) break; }
    y.set(gauss(s, 5), a); }
  r.y = Array.from(y, v => +v.toFixed(2)); let up = 0, ref = r.y[0]; for (let i = 1; i < n; i++) { if (r.skips.some(s => s.at === i)) ref = r.y[i]; const d = r.y[i] - ref; if (d > 3) { up += d; ref = r.y[i]; } else if (d < -3) ref = r.y[i]; } r.up = Math.round(up); r.km = +(n * STEP / 1000).toFixed(1);
}
export async function saveRoute(r) { await fs.promises.mkdir(dirOf(r.id), { recursive: true }); await fs.promises.writeFile(path.join(dirOf(r.id), 'route.json'), JSON.stringify(r)); }
const loaded = new Map();
export function loadRoute(id) { // mit räumlichem Index
  if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error('Ungültige Strecke'); const f = path.join(dirOf(id), 'route.json'), mt = fs.statSync(f).mtimeMs, c = loaded.get(id); if (c?.mt === mt) return c.r;
  const r = JSON.parse(fs.readFileSync(f)); r.grid = new Map(); r.flag = new Uint8Array(r.n);
  for (const [a, b] of r.bridges) r.flag.fill(1, a, b + 1); for (const [a, b] of r.tunnels) r.flag.fill(2, a, b + 1);
  for (let i = 0; i < r.n; i++) { const k = gk(r.x[i], r.z[i]); let l = r.grid.get(k); if (!l) r.grid.set(k, l = []); l.push(i); }
  loaded.set(id, { mt, r }); return r;
}
const G = 64, gk = (x, z) => Math.floor(x / G) * 1e6 + Math.floor(z / G);
/** nächster Streckenpunkt im Umkreis (max 64 m): [Abstand, Höhe, Index] oder null */
export function near(r, x, z, max = 64, skip = 0) { let bd = max * max, bi = -1; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = r.grid.get(gk(x + a * G, z + b * G)); if (l) for (const i of l) { if (skip && r.flag[i] & skip) continue; const d = (r.x[i] - x) ** 2 + (r.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } } }
  if (bi < 0) return null; let best = Math.sqrt(bd), y = r.y[bi]; // auf Segmente verfeinern
  for (const [i, j] of [[bi - 1, bi], [bi, bi + 1]]) { if (i < 0 || j >= r.n) continue; const dx = r.x[j] - r.x[i], dz = r.z[j] - r.z[i], L = dx * dx + dz * dz; if (L > 400 || !L) continue; const t = ((x - r.x[i]) * dx + (z - r.z[i]) * dz) / L; if (t < 0 || t > 1) continue; const d = Math.hypot(r.x[i] + dx * t - x, r.z[i] + dz * t - z); if (d <= best) { best = d; y = r.y[i] + (r.y[j] - r.y[i]) * t; } }
  return [best, y, bi]; }
