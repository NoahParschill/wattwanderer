// Aufräumen und Ausschmücken einer Objektzelle:
//  clean()  hält Strecke und Straßen frei, entfernt doppelte, durchfahrene und schwebende Gebäude
//  roads()  erzeugt die Nachbarstraßen als scharfe Bänder mit Höhen, dazu das Wegenetz für Autos
//  tufts()  streut Gras, Blumen und Büsche neben die Strecke
import { near } from './route.js'; import { toLL } from './geo.js';
const CELL = 1024, R2 = v => Math.round(v * 100) / 100;
const rnd = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
/** Breite der Strecke am Index, wie im Client über 7 Punkte geglättet */
export function routeWidth(r, i) {
  const s = r.surf; if (!s.length) return 3; const at = j => { let a = 0, b = s.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (s[m][0] <= j) a = m; else b = m - 1; } return Math.min(9, s[a][1]); };
  let t = 0; for (let k = -3; k <= 3; k++) t += at(Math.max(0, Math.min(r.n - 1, i + k))); return t / 7;
}
const SMALL = /^(footway|path|steps|bridleway|cycleway|track)$/;
export function inside(x, z, p, s = 2) { let c = false; for (let i = 0, j = p.length - s; i < p.length; j = i, i += s) { const zi = p[i + s - 1], zj = p[j + s - 1]; if ((zi > z) !== (zj > z) && x < (p[j] - p[i]) * (z - zi) / (zj - zi) + p[i]) c = !c; } return c; }
const area = p => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return Math.abs(a / 2); };
const mid = p => { let x = 0, z = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; z += p[i + 1]; } return [x / p.length * 2, z / p.length * 2]; };

/** Raster über alle Straßenachsen der Zelle */
export function roadIndex(list) {
  const G = new Map(), key = (a, b) => a * 1e6 + b, S = 24;
  list.forEach((w, wi) => { for (let i = 0; i + 3 < w.p.length; i += 2) { const s = [w.p[i], w.p[i + 1], w.p[i + 2], w.p[i + 3], w, wi], m = w.w / 2 + 2; for (let a = Math.floor((Math.min(s[0], s[2]) - m) / S); a <= Math.floor((Math.max(s[0], s[2]) + m) / S); a++) for (let b = Math.floor((Math.min(s[1], s[3]) - m) / S); b <= Math.floor((Math.max(s[1], s[3]) + m) / S); b++) { const k = key(a, b); let l = G.get(k); if (!l) G.set(k, l = []); l.push(s); } } });
  /** tiefste Überdeckung am Punkt: [fehlender Abstand, Auswärtsrichtung x, z, Weg] */
  return (x, z, c, skip) => { let best = null; for (const s of G.get(key(Math.floor(x / S), Math.floor(z / S))) || []) { if (skip?.(s[4])) continue; const dx = s[2] - s[0], dz = s[3] - s[1], L = dx * dx + dz * dz || 1e-9, t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / L)), ox = x - s[0] - dx * t, oz = z - s[1] - dz * t, d = Math.hypot(ox, oz), need = s[4].w / 2 + c - d; if (need > 0 && (!best || need > best[0])) { const l = Math.sqrt(L); best = d > .05 ? [need, ox / d, oz / d, s[4]] : [need, -dz / l, dx / l, s[4]]; } } return best; };
}
/** Überdeckung mit der Strecke selbst (Tunnel zählen nicht) */
export function routeHit(r, x, z, c) { const n = near(r, x, z, 14, 2); if (!n) return null; const i = n[2], need = routeWidth(r, i) / 2 + c - n[0]; if (need <= 0) return null; const a = Math.max(0, i - 1), b = Math.min(r.n - 1, i + 1), tx = r.x[b] - r.x[a], tz = r.z[b] - r.z[a], l = Math.hypot(tx, tz) || 1, side = (tx * (z - r.z[i]) - tz * (x - r.x[i])) >= 0 ? 1 : -1; return [need, -tz / l * side, tx / l * side]; }

export function clean(r, c) {
  const st = { verschoben: 0, entfernt: 0, linien: 0, haeuser: 0, doppelt: 0, schwebend: 0 }, road = roadIndex(c.r);
  const free = (o, get, set, cr, cs, small) => { let moved = false; for (let k = 0; k < 6; k++) { const [x, z] = get(o), h = routeHit(r, x, z, cr) || road(x, z, cs, w => small && SMALL.test(w.k)); if (!h) { if (moved) st.verschoben++; return true; } set(o, x + h[1] * (h[0] + .05), z + h[2] * (h[0] + .05)); moved = true; } st.entfernt++; return false; };
  const xy = [o => [o.x, o.z], (o, x, z) => { o.x = R2(x); o.z = R2(z); }], tt = [o => [o[0], o[1]], (o, x, z) => { o[0] = R2(x); o[1] = R2(z); }];
  const CR = { bus: 1.2, bench: .9, lamp: .5, signal: .5, shrine: 1.4, cross: 1, fountain: 1.4, tower: 5, pole: .7, wind: 5 };
  // Poller stehen in Wirklichkeit oft mitten im Radweg: an den Rand damit
  c.p = c.p.filter(o => free(o, ...xy, CR[o.k] ?? .45, CR[o.k] ? CR[o.k] * .7 : .3, true)); c.s = c.s.filter(o => free(o, ...xy, .55, .35, true)); c.t = c.t.filter(o => free(o, ...tt, 1.1, .7, true));
  const F = []; for (const f of c.f) { const w = (f.w || .3) / 2; let run = []; const flush = () => { let L = 0; for (let i = 2; i < run.length; i += 2) L += Math.hypot(run[i] - run[i - 2], run[i + 1] - run[i - 1]); if (L > 1.5) F.push({ ...f, p: run }); run = []; }; let cut = false;
    for (let i = 0; i + 3 < f.p.length; i += 2) { const dx = f.p[i + 2] - f.p[i], dz = f.p[i + 3] - f.p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(dx, dz))); for (let k = i ? 1 : 0; k <= n; k++) { const x = f.p[i] + dx * k / n, z = f.p[i + 1] + dz * k / n; if (routeHit(r, x, z, w + .3) || road(x, z, w + .1)) { cut = true; flush(); } else run.push(R2(x), R2(z)); } } flush(); if (cut) st.linien++; }
  // Zwischenpunkte auf geraden Stücken alle 4 m reichen
  c.f = F.map(f => ({ ...f, p: thin(f.p) }));
  // Gebäudeteile: entweder Umriss oder Teile, nie beides übereinander
  const parts = c.b.filter(b => b.k === 'part'), gone = new Set();
  for (const b of c.b) { if (b.k === 'part') continue; const q = parts.filter(p => { const [x, z] = mid(p.p); return inside(x, z, b.p); }); if (!q.length) continue; const cover = q.filter(p => !p.mh).reduce((s, p) => s + area(p.p), 0); if (cover > area(b.p) * .55) gone.add(b); else q.forEach(p => gone.add(p)); }
  for (const b of c.l || []) for (const o of c.b) { if (gone.has(o)) continue; const [x, z] = mid(o.p); if (b.r.some(p => inside(x, z, p, 3))) gone.add(o); }
  st.doppelt = gone.size; c.b = c.b.filter(b => !gone.has(b));
  for (const b of c.b) if (b.mh) { const [x, z] = mid(b.p); if (!c.b.some(o => o !== b && !o.mh && inside(x, z, o.p))) { delete b.mh; st.schwebend++; } }
  // Häuser, durch die die Strecke führt; knapp überstehende Ecken werden weggerückt
  const hits = (P, s) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of P) for (let i = 0; i < p.length; i += s) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + s - 1]); z1 = Math.max(z1, p[i + s - 1]); }
    const ids = new Set(); for (let a = Math.floor((x0 - 8) / 64); a <= Math.floor((x1 + 8) / 64); a++) for (let b = Math.floor((z0 - 8) / 64); b <= Math.floor((z1 + 8) / 64); b++) for (const i of r.grid.get(a * 1e6 + b) || []) ids.add(i);
    let through = 0, worst = null; for (const i of ids) { if (r.flag[i] || r.x[i] < x0 - 8 || r.x[i] > x1 + 8 || r.z[i] < z0 - 8 || r.z[i] > z1 + 8) continue; if (P.some(p => inside(r.x[i], r.z[i], p, s))) through++; else for (const p of P) for (let k = 0, j = p.length - s; k < p.length; j = k, k += s) { const ax = p[j], az = p[j + s - 1], dx = p[k] - ax, dz = p[k + s - 1] - az, L = dx * dx + dz * dz || 1e-9, t = Math.max(0, Math.min(1, ((r.x[i] - ax) * dx + (r.z[i] - az) * dz) / L)), ox = ax + dx * t - r.x[i], oz = az + dz * t - r.z[i], d = Math.hypot(ox, oz), need = routeWidth(r, i) / 2 + .25 - d; if (need > 0 && (!worst || need > worst[0])) worst = [need, ox / (d || 1), oz / (d || 1)]; } } return [through, worst]; };
  const keep = (P, s, move) => { for (let k = 0; k < 4; k++) { const [t, w] = hits(P(), s); if (t) { st.haeuser++; return false; } if (!w) return true; move(w[1] * (w[0] + .05), w[2] * (w[0] + .05)); st.verschoben++; } return !hits(P(), s)[1] || (st.haeuser++, false); };
  c.b = c.b.filter(b => /^(roof|carport)$/.test(b.k) ? !hits([b.p], 2)[0] : keep(() => [b.p], 2, (dx, dz) => { b.p = b.p.map((v, i) => R2(v + (i % 2 ? dz : dx))); }));
  if (c.l) c.l = c.l.filter(b => keep(() => b.r, 3, (dx, dz) => { for (const q of [b.w, b.r]) for (const p of q) for (let i = 0; i < p.length; i += 3) { p[i] = R2(p[i] + dx); p[i + 2] = R2(p[i + 2] + dz); } }));
  return st;
}
function thin(p) { if (p.length < 6) return p; const o = [p[0], p[1]]; let last = 0; for (let i = 2; i + 3 < p.length; i += 2) { const ax = p[i] - p[last], az = p[i + 1] - p[last + 1], bx = p[i + 2] - p[i], bz = p[i + 3] - p[i + 1], la = Math.hypot(ax, az), lb = Math.hypot(bx, bz); if (la >= 4 || (ax * bx + az * bz) / (la * lb || 1) < .985) { o.push(p[i], p[i + 1]); last = i; } } o.push(p.at(-2), p.at(-1)); return o; }

/** Nachbarstraßen als Bänder; c.rd zum Zeichnen, c.cw als Netz für Autos */
export async function roads(r, ix, iz, c, ground) {
  const x0 = ix * CELL, z0 = iz * CELL, road = roadIndex(c.r), RP = []; for (let i = 0; i < r.n; i += 4) if (r.x[i] > x0 - 320 && r.x[i] < x0 + CELL + 320 && r.z[i] > z0 - 320 && r.z[i] < z0 + CELL + 320) RP.push(r.x[i], r.z[i]);
  const far = (x, z) => { let b = 1e12; for (let i = 0; i < RP.length; i += 2) { const d = (RP[i] - x) ** 2 + (RP[i + 1] - z) ** 2; if (d < b) b = d; } return Math.sqrt(b); };
  const X = [], Z = [], add = (x, z) => (X.push(x), Z.push(z), X.length - 1), rd = [], cw = [];
  const samp = (p, st) => { const o = []; let s = 0; for (let i = 0; i + 3 < p.length; i += 2) { const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], L = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(L / st)); for (let k = i ? 1 : 0; k <= n; k++) o.push({ x: p[i] + dx * k / n, z: p[i + 1] + dz * k / n, s: s + L * k / n }); s += L; }
    for (let i = 0; i < o.length; i++) { const a = o[Math.max(0, i - 1)], b = o[Math.min(o.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; o[i].tx = (b.x - a.x) / l; o[i].tz = (b.z - a.z) / l; } return o; };
  for (const w of c.r) { if (w.k === 'steps' && w.w < 1.5) continue; const P = samp(w.p, 4), total = P.at(-1).s, lim = SMALL.test(w.k) ? 130 : 290; if (!P.some(q => far(q.x, q.z) < lim)) continue;
    const ends = [add(P[0].x, P[0].z), add(P.at(-1).x, P.at(-1).z)], on = q => { const n = near(r, q.x, q.z, 10); return n && n[0] < Math.max(1.6, Math.min(2.4, w.w / 2)) ? n : null; };
    const same = q => { const n = on(q); if (!n) return false; const a = Math.max(0, n[2] - 1), b = Math.min(r.n - 1, n[2] + 1), dx = r.x[b] - r.x[a], dz = r.z[b] - r.z[a]; return Math.abs(dx * q.tx + dz * q.tz) / (Math.hypot(dx, dz) || 1) > .88; };
    for (const q of P) { q.same = same(q); q.in = q.x >= x0 && q.x < x0 + CELL && q.z >= z0 && q.z < z0 + CELL && far(q.x, q.z) < lim; q.g = [add(q.x + q.tz * w.w / 2, q.z - q.tx * w.w / 2), add(q.x, q.z), add(q.x - q.tz * w.w / 2, q.z + q.tx * w.w / 2)]; const h = road(q.x, q.z, .2, o => o === w || SMALL.test(o.k) || o.k === 'service'), cross = h && q.s > .5 && q.s < total - .5 ? 1 : h && (q.s <= w.w || q.s >= total - w.w) && h[3].w >= w.w ? 1 : 0; const n = on(q); q.m = cross || (n && !q.same) ? 0 : 1; }
    w.P = P; w.ends = ends; w.total = total; }
  const h = X.length ? await ground(r, X, Z) : [];
  const deck = (w, q, g) => { if (!w.b) { const n = q.same ? near(r, q.x, q.z, 10) : null; return n ? n[1] + .05 : h[g] + .07; } const t = q.s / (w.total || 1), a = h[w.ends[0]], b = h[w.ends[1]]; return a + (b - a) * t + .07 + (w.lift || 0) * Math.sin(Math.PI * t); };
  for (const w of c.r) if (w.P) { if (w.b) for (const q of w.P) { const n = near(r, q.x, q.z, 7, 1); if (!n || q.same || r.flag[n[2]]) continue; const t = Math.sin(Math.PI * q.s / (w.total || 1)), miss = n[1] + 5.1 - (h[w.ends[0]] + (h[w.ends[1]] - h[w.ends[0]]) * q.s / (w.total || 1)); if (miss > 0) w.lift = Math.max(w.lift || 0, Math.min(9, miss / Math.max(.35, t))); }
    let cur = null; const P = w.P; P.forEach((q, i) => { const use = !q.same && (q.in || P[i - 1]?.in || P[i + 1]?.in); if (!use) { cur = null; return; } if (!cur) rd.push(cur = { w: w.w, s: w.s, k: w.k, b: w.b ? 1 : 0, p: [], m: [] }); cur.p.push(R2(q.x), R2(q.z), ...q.g.map(g => R2(deck(w, q, g))), R2(q.s)); cur.m.push(q.m); if (!q.in) { if (cur.p.length > 6) cur = null; } });
    if (w.m) cw.push({ i: w.i, w: w.w, k: w.k, o: w.o || 0, p: P.flatMap(q => [R2(q.x), R2(q.z), R2(deck(w, q, q.g[1]))]) }); delete w.P; }
  c.rd = rd.filter(q => q.p.length >= 12); c.cw = cw;
}

/** Bewuchsfarbe: Bodenfarbe, aber immer erkennbar grün */
const tint = (c, o, ty) => { const t = ty === 3 ? .8 : .45, p = ty === 3 ? [78, 136, 52] : [126, 176, 76], m = k => Math.max(0, Math.min(255, Math.round(c[o + k] + (p[k] - c[o + k]) * t))); return m(0) << 16 | m(1) << 8 | m(2); };
/** Bewuchs: [x, y, z, Art, Größe, rgb]; Art 0 Gras, 1 hohes Gras, 2 Blumen, 3 Busch */
export async function tufts(r, ix, iz, c, { ground, photoAt, coverAt, toon }) {
  const x0 = ix * CELL, z0 = iz * CELL, road = roadIndex(c.r), C = [], P = [...c.b.map(b => [b.p, 2]), ...(c.l || []).flatMap(b => b.r.map(p => [p, 3]))].map(([p, s]) => { let a = 1e9, b = -1e9, d = 1e9, e = -1e9; for (let i = 0; i < p.length; i += s) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); d = Math.min(d, p[i + s - 1]); e = Math.max(e, p[i + s - 1]); } return [p, s, a - .4, b + .4, d - .4, e + .4]; });
  const wet = roadIndex(c.w.filter(w => !w.a).map(w => ({ ...w, w: w.w + .6 }))), lakes = c.w.filter(w => w.a);
  for (let i = 1; i < r.n - 1; i++) { const x = r.x[i], z = r.z[i]; if (x < x0 || x >= x0 + CELL || z < z0 || z >= z0 + CELL || r.flag[i]) continue; const tx = r.x[i + 1] - r.x[i - 1], tz = r.z[i + 1] - r.z[i - 1], l = Math.hypot(tx, tz); if (!l || l > 30) continue; const w = routeWidth(r, i) / 2;
    for (let k = 0; k < 22; k++) { const a = rnd(i, k * 3 + 1), b = rnd(i, k * 3 + 2), side = k % 2 ? 1 : -1, o = side * (w + .62 + a * a * 13), q = (b - .5) * 6, px = x + tx / l * q - tz / l * o, pz = z + tz / l * q + tx / l * o; if (routeHit(r, px, pz, .5) || road(px, pz, .25) || wet(px, pz, 0)) continue; if (P.some(p => px > p[2] && px < p[3] && pz > p[4] && pz < p[5]) || lakes.some(p => inside(px, pz, p.p))) continue; C.push([px, pz, Math.abs(o) - w, rnd(i, k * 3 + 3)]); } }
  c.g = []; if (!C.length) return; const X = C.map(p => p[0]), Z = C.map(p => p[1]), lo = new Float64Array(C.length), la = new Float64Array(C.length); for (let i = 0; i < C.length; i++) [lo[i], la[i]] = toLL(X[i], Z[i], r.lon0);
  const [h, ph, cl] = await Promise.all([ground(r, X, Z), photoAt(lo, la, .5), coverAt(lo, la, .5)]), raw = Uint8Array.from(ph.rgb), col = toon(Uint8Array.from(ph.rgb), cl, !ph.used.some(u => u !== 's2'));
  C.forEach(([x, z, d, q], i) => { const R = raw[i * 3], G = raw[i * 3 + 1], B = raw[i * 3 + 2], green = G >= R - 6 && G > B + 2, k = cl[i]; if (k === 80 || k === 70 || (k === 60 && !green) || (k === 50 && !(G > R + 7 && G > B + 9))) return; /* in der Stadt nur auf eindeutig grünem Boden */ if (k === 40 && d > 2.5) return; const ty = k === 10 && d > 2.6 && q > .9 ? 3 : q < .1 && k !== 10 ? 2 : d > 1.4 && q > .55 ? 1 : 0; c.g.push(R2(x - x0), R2(h[i]), R2(z - z0), ty, R2(.75 + q * .6), tint(col, i * 3, ty)); });
}
