// Übersichtskarte einer Strecke fürs Menü: Satellitenbild (Sentinel-2 cloudless) mit Relief, passend auf die Strecke
// skaliert, dazu Strecke, Start/Ziel, Orte, Maßstab und eine kleine Lagekarte (Europa). Wird auf dem Host gebaut und
// gespeichert (data/routes/<id>/map.webp + map.json); der Browser fragt dafür keinen fremden Kartendienst an.
import sharp from 'sharp'; import fs from 'node:fs'; import path from 'node:path';
import { loadRoute, dirOf } from './route.js'; import { toLL, RAD } from './geo.js'; import { photoAt, demAt, save } from './tiles.js';

export const MAP_W = 960, MAP_H = 600; const VER = 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/** Ausschnitt [W, S, O, N] um die Punkte, mit Rand und auf das Seitenverhältnis w:h gebracht (Meter, nicht Grad) */
export function frame(L, w, h, pad = .12, minM = 0) {
  let W = 180, E = -180, S = 90, N = -90; for (const [lo, la] of L) { W = Math.min(W, lo); E = Math.max(E, lo); S = Math.min(S, la); N = Math.max(N, la); }
  const cl = Math.cos((S + N) / 2 * RAD), mx = 111320 * cl, my = 110574; let wm = Math.max((E - W) * mx, minM) * (1 + 2 * pad), hm = Math.max((N - S) * my, minM * h / w) * (1 + 2 * pad);
  if (wm / hm < w / h) wm = hm * w / h; else hm = wm * h / w; const cx = (W + E) / 2, cy = (S + N) / 2;
  return { w: cx - wm / 2 / mx, e: cx + wm / 2 / mx, s: cy - hm / 2 / my, n: cy + hm / 2 / my, mpp: wm / w };
}
const px = (f, w, h, lo, la) => [(lo - f.w) / (f.e - f.w) * w, (f.n - la) / (f.n - f.s) * h];

/** Satellitenbild mit Schummerung (Licht von Nordwest wie auf Landkarten), leicht kräftigere Farben */
async function base(f, w, h, relief = true) {
  const n = w * h, lons = new Float64Array(n), lats = new Float64Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { lons[y * w + x] = f.w + (x + .5) / w * (f.e - f.w); lats[y * w + x] = f.n - (y + .5) / h * (f.n - f.s); }
  const { rgb } = await photoAt(lons, lats, f.mpp), out = Buffer.alloc(n * 3);
  let sh = null; if (relief) { const cl = Math.cos((f.s + f.n) / 2 * RAD), z = clamp(Math.round(Math.log2(40075016 * cl / 256 / f.mpp)), 3, 12), d = await demAt(lons, lats, z), ex = clamp(f.mpp / 60, 1.5, 6); sh = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, a = d[y * w + Math.max(0, x - 1)], b = d[y * w + Math.min(w - 1, x + 1)], c = d[Math.max(0, y - 1) * w + x], e = d[Math.min(h - 1, y + 1) * w + x], nx = (a - b) / 2 / f.mpp * ex, ny = (c - e) / 2 / f.mpp * ex, l = Math.hypot(nx, ny, 1); sh[i] = clamp(.78 + .55 * ((-nx * -.6 + ny * -.6 + .55) / l - .55), .45, 1.25); } }
  for (let i = 0; i < n; i++) { let r = 255 * (rgb[i * 3] / 255) ** .8, g = 255 * (rgb[i * 3 + 1] / 255) ** .8, b = 255 * (rgb[i * 3 + 2] / 255) ** .8; const L = .3 * r + .59 * g + .11 * b, s = sh ? sh[i] : 1; r = (L + (r - L) * 1.25) * s; g = (L + (g - L) * 1.25) * s; b = (L + (b - L) * 1.25) * s; out[i * 3] = clamp(r, 0, 255); out[i * 3 + 1] = clamp(g, 0, 255); out[i * 3 + 2] = clamp(b, 0, 255); }
  return out;
}
const nice = m => { for (const k of [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000]) if (k >= m) return k; return 1e6; };

const busy = new Map();
/** baut die Karte, wenn sie fehlt oder die Strecke neuer ist → { webp, json } (Dateipfade) */
export function routeMap(id) { if (!busy.has(id)) busy.set(id, build(id).finally(() => busy.delete(id))); return busy.get(id); }
async function build(id) {
  const dir = dirOf(id), webp = path.join(dir, 'map.webp'), json = path.join(dir, 'map.json'), src = path.join(dir, 'route.json');
  try { const t = fs.statSync(webp).mtimeMs; if (t > fs.statSync(src).mtimeMs && JSON.parse(fs.readFileSync(json)).v === VER) return { webp, json }; } catch { }
  const r = loadRoute(id), W = MAP_W, H = MAP_H, st = Math.max(1, Math.floor(r.n / 4000)), L = [];
  for (let i = 0; i < r.n; i += st) L.push([...toLL(r.x[i], r.z[i], r.lon0), i]); L.push([...toLL(r.x[r.n - 1], r.z[r.n - 1], r.lon0), r.n - 1]);
  const f = frame(L, W, H, .1, 1500), img = await base(f, W, H), P = L.map(([lo, la, i]) => [...px(f, W, H, lo, la), i]);
  // Strecke: heller Rand, darauf Orange
  const skip = new Set((r.skips || []).map(s => s.at)), segs = [[]]; for (let k = 0; k < P.length; k++) { segs.at(-1).push(P[k]); if (k + 1 < P.length && [...skip].some(a => a > P[k][2] && a <= P[k + 1][2])) segs.push([P[k]]); }
  const d = s => 'M' + s.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L'), line = segs.map((s, k) => `<path d="${d(s)}" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round" stroke-linecap="round" opacity=".9"${k ? '' : ''}/><path d="${d(s)}" fill="none" stroke="#e8552d" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  // Orte: erst Städte, dann Orte; keine Überlappung, höchstens 12
  const lab = [], [sx, sy] = P[0], [ex, ey] = P.at(-1), loop = Math.hypot(sx - ex, sy - ey) < 14, rank = { city: 0, town: 1, village: 2 };
  const pl = [...(r.places || [])].filter(p => p.name && rank[p.kind] != null).sort((a, b) => rank[a.kind] - rank[b.kind] || a.i - b.i);
  const at = i => { const k = Math.min(P.length - 1, Math.round(i / st)); return P[k]; };
  const startName = (r.places || []).find(p => p.i < 200)?.name || 'Start', endName = [...(r.places || [])].reverse().find(p => p.i > r.n - 400)?.name || 'Ziel';
  for (const p of pl) { if (lab.length >= 12) break; if (p.name === startName || p.name === endName) continue; const [x, y] = at(p.i); if (Math.hypot(x - sx, y - sy) < 40 || Math.hypot(x - ex, y - ey) < 40) continue; if (lab.some(q => Math.abs(q.x - x) < 95 && Math.abs(q.y - y) < 26)) continue; lab.push({ x, y, t: p.name, big: p.kind === 'city' }); }
  const text = (x, y, t, size, wt = 600, anchor = 'start') => `<text x="${x}" y="${y}" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-size="${size}" font-weight="${wt}" text-anchor="${anchor}" fill="#1b211d" stroke="#fff" stroke-width="3.5" paint-order="stroke">${esc(t)}</text>`;
  const right = x => x > W - 140, labels = lab.map(q => `<circle cx="${q.x}" cy="${q.y}" r="${q.big ? 4.5 : 3.2}" fill="#fff" stroke="#1b211d" stroke-width="1.6"/>` + text(right(q.x) ? q.x - 8 : q.x + 8, q.y + 5, q.t, q.big ? 19 : 16, q.big ? 600 : 500, right(q.x) ? 'end' : 'start')).join('');
  const flag = (x, y, fill, t) => `<circle cx="${x}" cy="${y}" r="9" fill="${fill}" stroke="#fff" stroke-width="3"/>` + text(right(x) ? x - 14 : x + 14, y - 10, t, 19, 600, right(x) ? 'end' : 'start');
  const marks = loop ? flag(sx, sy, '#2f8f46', `Start und Ziel: ${startName}`) : flag(ex, ey, '#1b211d', `Ziel: ${endName}`) + flag(sx, sy, '#2f8f46', `Start: ${startName}`);
  // Maßstab unten rechts
  const sm = nice(f.mpp * W * .16), sw = sm / f.mpp, scale = `<g transform="translate(${W - 24 - sw},${H - 34})"><rect x="-8" y="-20" width="${sw + 16}" height="36" rx="6" fill="#fff" opacity=".85"/><path d="M0 0H${sw.toFixed(1)}" stroke="#1b211d" stroke-width="4"/><path d="M0 -6V6M${sw.toFixed(1)} -6V6" stroke="#1b211d" stroke-width="2"/>${text(sw / 2, -5, sm >= 1000 ? `${sm / 1000} km` : `${sm} m`, 15, 600, 'middle')}</g>`;
  // Lagekarte: Europa-Ausschnitt, mindestens 1.800 km breit, mit Rahmen um den Kartenausschnitt
  const iw = 220, ih = 150, g = frame([[f.w, f.s], [f.e, f.n]], iw, ih, 0, 1800000), gi = await base(g, iw, ih, false), [ax, ay] = px(g, iw, ih, f.w, f.n), [bx, by] = px(g, iw, ih, f.e, f.s), bw = bx - ax, bh = by - ay;
  const box = bw > 8 ? `<rect x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="none" stroke="#e8552d" stroke-width="2.5"/>` : `<circle cx="${((ax + bx) / 2).toFixed(1)}" cy="${((ay + by) / 2).toFixed(1)}" r="6" fill="#e8552d" stroke="#fff" stroke-width="2"/>`;
  const inset = await sharp(gi, { raw: { width: iw, height: ih, channels: 3 } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${iw}" height="${ih}">${box}<rect x="1" y="1" width="${iw - 2}" height="${ih - 2}" fill="none" stroke="#fff" stroke-width="2"/></svg>`) }]).png().toBuffer();
  const credit = text(W - 8, H - 6, 'Bild: Sentinel-2 cloudless (EOX) · Höhen: AWS Terrain Tiles', 11, 500, 'end');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${line}${labels}${marks}${scale}${credit}</svg>`;
  const out = await sharp(img, { raw: { width: W, height: H, channels: 3 } }).composite([{ input: Buffer.from(svg) }, { input: inset, left: 14, top: H - ih - 14 }]).webp({ quality: 84 }).toBuffer();
  const k = Math.max(1, Math.floor(P.length / 800));
  await save(json, Buffer.from(JSON.stringify({ v: VER, w: W, h: H, step: r.step, pts: P.filter((_, j) => j % k === 0 || j === P.length - 1).map(p => [p[2], Math.round(p[0]), Math.round(p[1])]) })));
  await save(webp, out); return { webp, json };
}
