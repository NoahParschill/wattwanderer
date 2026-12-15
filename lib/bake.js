// Berechnet Geländekacheln (Höhen, Cartoon-Bodentextur, Bäume) und Objektzellen (Gebäude, Schilder …).
import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp';
import { demAt, photoAt, coverAt, save } from './tiles.js'; import { toLL } from './geo.js'; import { loadRoute, near, dirOf } from './route.js'; import { clean, roads, tufts, inside } from './detail.js'; import { shops, parked, walks } from './city.js'; import { lod2Cell, treeCell, officialHeights } from './official.js';
export const SIZES = [256, 1024, 4096, 16384, 65536];
const GRID = { 256: 65, 1024: 65, /* Berge im Mittelgrund: 32 m bzw. 85 m Gitter (Uint16-Index erlaubt höchstens 65535 Punkte) */ 4096: 129, 16384: 193, 65536: 97 }, TEX = { 256: 512, /* Überlagerung in doppelter Auflösung */ 1024: 512, 4096: 512, 16384: 768, 65536: 768 }, ZDEM = { 256: 14, 1024: 13, 4096: 13, 16384: 12, 65536: 9 };
const PAL = { 0: [70, 150, 190], 10: [66, 128, 62], 20: [128, 160, 84], 30: [134, 186, 84], 40: [196, 190, 104], 50: [186, 176, 164], 60: [176, 166, 154], 70: [246, 250, 255], 80: [66, 150, 196], 90: [112, 158, 96], 95: [80, 130, 80], 100: [152, 160, 112] };
const ROADC = { asphalt: '#8f939c', gravel: '#d6c6a2', ground: '#b99f74', paving: '#bdb6ad', cobble: '#a59c92' };
const sm = t => t * t * (3 - 2 * t), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const hash = (x, y) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const widthAt = (r, i) => { let w = 3; for (const s of r.surf) { if (s[0] > i) break; w = s[1]; } return w; };
/** Geländehöhe inkl. eingeebneter Trasse */
export async function ground(r, X, Z, zd = 14, flat = 4.5) {
  const lo = new Float64Array(X.length), la = new Float64Array(X.length); for (let i = 0; i < X.length; i++) [lo[i], la[i]] = toLL(X[i], Z[i], r.lon0);
  const h = await demAt(lo, la, zd); if (zd >= 13 && (r.region === 'nrw' || r.official)) { const o = await officialHeights(lo, la); for (let i = 0; i < h.length; i++) if (!Number.isNaN(o[i])) h[i] = o[i]; }
  for (let i = 0; i < h.length; i++) { const k = near(r, X[i], Z[i], 46, 3); if (!k) continue; const w = Math.min(4, widthAt(r, k[2]) / 2) + flat, t = clamp((k[0] - w) / 30, 0, 1); h[i] = (k[1] - .14) * (1 - sm(t)) + h[i] * sm(t); }
  return h;
}
export function readCell(r, cx, cz) { r.cells ??= new Map(); const k = cx + '_' + cz; if (r.cells.has(k)) return r.cells.get(k); let c = null; try { c = JSON.parse(fs.readFileSync(path.join(dirOf(r.id), 'osm', k + '.json'))); } catch { } r.cells.set(k, c); if (r.cells.size > 40) r.cells.delete(r.cells.keys().next().value); return c; }
function cellsFor(r, size, ix, iz) { if (size > 1024) return []; const x = Math.floor(ix * size / 1024), z = Math.floor(iz * size / 1024); return [readCell(r, x, z)].filter(Boolean); }
function overlay(r, size, ix, iz, n, mask) {
  const x0 = ix * size, z0 = iz * size, k = n / size, P = p => { let s = ''; for (let i = 0; i < p.length; i += 2) s += `${((p[i] - x0) * k).toFixed(1)},${((p[i + 1] - z0) * k).toFixed(1)} `; return s; };
  const ln = (p, w, c, x = '') => `<polyline points="${P(p)}" fill="none" stroke="${c}" stroke-width="${Math.max(.6, w * k).toFixed(1)}" stroke-linejoin="round" stroke-linecap="round" ${x}/>`; let a = '', b = '', c = '', d = '';
  for (const o of cellsFor(r, size, ix, iz)) {
    for (const w of o.w) a += w.a ? `<polygon points="${P(w.p)}" fill="${mask ? '#fff' : '#4aa3cf'}" fill-opacity="${mask ? 1 : .8}"/>` : ln(w.p, w.w + (mask ? 1 : 0), mask ? '#fff' : '#4aa3cf', mask ? '' : 'stroke-opacity=".8"');
    for (const w of o.r) { const A = Math.max(w.w, 1.2); if (mask) { b += ln(w.p, A + 3, '#fff'); continue; } if (size > 256 && A < 2.5) continue; if (size === 256) { if (!w.b) c += ln(w.p, A - .3, ROADC[w.s] || '#999'); continue; } const main = /motorway|trunk|primary|secondary|tertiary/.test(w.k); b += ln(w.p, A + (w.s === 'asphalt' ? .7 : .4), w.s === 'asphalt' ? '#c9ccd0' : '#a8966f'); c += ln(w.p, A, w.k === 'cycleway' && r.id.length < 0 ? '#b55' : ROADC[w.s] || '#999'); if (main && size === 256) d += ln(w.p, .16, '#f4f4f0', `stroke-dasharray="${4 * k} ${6 * k}"`); }
    for (const w of o.rail) { if (mask) { b += ln(w.p, 6, '#fff'); continue; } b += ln(w.p, 4.2, '#9b8f84'); if (size === 256) c += ln(w.p, 2.4, '#6e5848', `stroke-dasharray="${.3 * k} ${.6 * k}"`) + ln(w.p, 1.5, '#6a6a70') + ln(w.p, 1.2, '#8a7a6c'); }
    if (mask) for (const h of o.b) a += `<polygon points="${P(h.p)}" fill="#fff" stroke="#fff" stroke-width="${2.5 * k}"/>`;
  }
  if (!mask && size <= 1024) { const lakes = cellsFor(r, size, ix, iz).flatMap(o => o.w.filter(w => w.a)); if (lakes.length) { let run = []; const flush = () => { if (run.length > 4) a += ln(run, 13, '#86a85c'); run = []; }; for (let i = 0; i < r.n; i++) { const x = r.x[i], z = r.z[i]; if (x < x0 - 40 || x > x0 + size + 40 || z < z0 - 40 || z > z0 + size + 40 || r.flag[i]) { flush(); continue; } if (lakes.some(w => inside(x, z, w.p))) run.push(x, z); else flush(); } flush(); } } // Dämme: die Strecke liegt nie im Wasser
  const R = []; for (let i = 0; i < r.n; i++) { if (r.x[i] > x0 - 40 && r.x[i] < x0 + size + 40 && r.z[i] > z0 - 40 && r.z[i] < z0 + size + 40 && r.flag[i] !== 2 && (size > 256 || !r.flag[i])) { const l = R.at(-1); if (l && l.e === i - 1) { l.p.push(r.x[i], r.z[i]); l.e = i; } else R.push({ e: i, p: [r.x[i], r.z[i]], w: widthAt(r, i) }); } }
  for (const l of R) if (l.p.length > 2) c += mask ? ln(l.p, l.w + 3.4, '#fff') : size <= 1024 ? ln(l.p, size === 256 ? l.w - .3 : l.w + .5, '#8f939c') : '';
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}">${mask ? `<rect width="${n}" height="${n}" fill="#000"/>` : ''}${a}${b}${c}${d}</svg>`);
}
/** Foto → Cartoon: kräftigere, hellere, leicht gestufte Farben, zur Landbedeckungs-Palette hingezogen */
function toon(rgb, cls, far, shade) {
  const n = rgb.length / 3; for (let i = 0; i < n; i++) { let r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    if (far) { r = 255 * (r / 255) ** .62; g = 255 * (g / 255) ** .62; b = 255 * (b / 255) ** .62; } else { r = 255 * (r / 255) ** .82; g = 255 * (g / 255) ** .82; b = 255 * (b / 255) ** .84; }
    let L = .3 * r + .59 * g + .11 * b; const town = cls[i] === 50, green = town ? g > r + 2 && g > b + 3 : g >= r - 4 && g > b, s = green ? 1.75 : town ? .85 : 1.35; /* Pflaster im Baumschatten nicht grün einfärben */ r = L + (r - L) * s; g = L + (g - L) * s + (green ? 8 : 0); b = L + (b - L) * s;
    const p = PAL[cls[i]] || PAL[30], pl = .3 * p[0] + .59 * p[1] + .11 * p[2], Lq = L * .55 + Math.round(L / 22) * 22 * .45, m = clamp(Lq / pl, .62, 1.3), t = town ? (green ? .12 : .22) : cls[i] === 80 ? .75 : cls[i] === 70 ? .5 : far ? .42 : .3, sh = shade ? shade[i] : 1;
    rgb[i * 3] = clamp((r + (p[0] * m - r) * t) * sh, 0, 255); rgb[i * 3 + 1] = clamp((g + (p[1] * m - g) * t) * sh, 0, 255); rgb[i * 3 + 2] = clamp((b + (p[2] * m - b) * t) * sh, 0, 255); }
  return rgb;
}
export async function bakeTile(id, size, ix, iz) {
  const base = path.join(dirOf(id), 't', String(size), `${ix}_${iz}`); if (fs.existsSync(base + '.bin') && fs.existsSync(base + '.webp')) return base;
  if (!GRID[size]) throw new Error('size'); const r = loadRoute(id), x0 = ix * size, z0 = iz * size, N = GRID[size], T = TEX[size];
  { const [lo, la] = toLL(x0, z0, r.lon0); if (Math.abs(la) > 80 || !(Math.abs(lo) < 180)) throw new Error('Außerhalb'); }
  const X = new Float64Array(N * N), Z = new Float64Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { X[j * N + i] = x0 + i * size / (N - 1); Z[j * N + i] = z0 + j * size / (N - 1); }
  const pts = (n, f = .5) => { const a = new Float64Array(n * n), b = new Float64Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const p = toLL(x0 + (i + f) * size / n, z0 + (j + f) * size / n, r.lon0); a[j * n + i] = p[0]; b[j * n + i] = p[1]; } return [a, b]; };
  const [lo, la] = pts(T), far = size > 1024;
  const [h, photo, cls] = await Promise.all([far ? ground(r, X, Z, ZDEM[size], -3) : ground(r, X, Z, ZDEM[size], size === 256 ? 4.5 : 14), photoAt(lo, la, size / T), coverAt(lo, la, size / T)]);
  let shade = null, slope = null, dem = null; if (far) { // Schummerung in Texturauflösung, Sonne aus Südost wie im Satellitenbild
    const d = await demAt(lo, la, Math.min(14, ZDEM[size] + 1)), st = size / T; shade = new Float32Array(T * T); slope = new Float32Array(T * T); dem = d; for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) { const a = d[j * T + Math.max(0, i - 1)], b = d[j * T + Math.min(T - 1, i + 1)], c = d[Math.max(0, j - 1) * T + i], e = d[Math.min(T - 1, j + 1) * T + i], nx = (a - b) / 2 / st, nz = (c - e) / 2 / st, l = Math.hypot(nx, 1, nz); slope[j * T + i] = Math.hypot(nx, nz); shade[j * T + i] = .72 + .42 * Math.max(-.25, (nx * .42 + .72 + nz * .55) / l); } }
  const med = await sharp(Buffer.from(photo.rgb), { raw: { width: T, height: T, channels: 3 } }).median(size === 256 ? 5 : 3).raw().toBuffer();
  if (size <= 1024) { // Dämme: Wasser aus der Landbedeckung direkt neben der Strecke wird Böschung (nicht auf Brücken)
    const px = size / T; for (let i = 0; i < r.n; i += 1) { if (r.flag[i]) continue; const x = r.x[i] - x0, z = r.z[i] - z0, R = widthAt(r, i) / 2 + 5.5; if (x < -R || z < -R || x > size + R || z > size + R) continue;
      for (let v = Math.max(0, Math.floor((z - R) / px)); v <= Math.min(T - 1, Math.floor((z + R) / px)); v++) for (let u = Math.max(0, Math.floor((x - R) / px)); u <= Math.min(T - 1, Math.floor((x + R) / px)); u++) { const k = v * T + u; if (cls[k] !== 80 || ((u + .5) * px - x) ** 2 + ((v + .5) * px - z) ** 2 > R * R) continue; cls[k] = 30; med[k * 3] = 112; med[k * 3 + 1] = 142; med[k * 3 + 2] = 78; } } }
  const col = toon(Uint8Array.from(med), cls, !photo.used.some(u => u !== 's2'), shade);
  if (slope) { // Fels: steile Hänge ohne kräftiges Grün (Neigung aus dem Höhenmodell), mit Schichtbändern entlang der Höhenlinien
    const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    // Höhendaten liegen außerhalb Bayerns gestuft vor: Neigung und Höhe vorher glätten, sonst entstehen eckige Streifenflecken
    const blur = (a, R, n = 2) => { let s = Float32Array.from(a), t = new Float32Array(a.length); for (let p = 0; p < n; p++) for (const [dx, dy] of [[1, 0], [0, 1]]) { for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) { let v = 0, c = 0; for (let k = -R; k <= R; k++) { const x = i + dx * k, y = j + dy * k; if (x < 0 || y < 0 || x >= T || y >= T) continue; v += s[y * T + x]; c++; } t[j * T + i] = v / c; } [s, t] = [t, s]; } return s; };
    slope = blur(slope, 3); dem = blur(dem, 2);
    for (let i = 0; i < T * T; i++) { const c = cls[i]; if (c === 80 || c === 70) continue; const s = slope[i], ge = med[i * 3 + 1] - Math.max(med[i * 3], med[i * 3 + 2]); let k = sm(.75, 1.2, s) * (c === 60 || c === 100 ? 1 : ge < 8 ? .8 : sm(1.3, 1.8, s) * .7); if (k <= 0) continue;
      const v = shade[i] * (.95 + .07 * Math.sin(dem[i] / 14 * Math.PI)) * (.9 + .2 * med[i * 3 + 1] / 255); k *= .8; col[i * 3] = clamp(col[i * 3] + (150 * v - col[i * 3]) * k, 0, 255); col[i * 3 + 1] = clamp(col[i * 3 + 1] + (146 * v - col[i * 3 + 1]) * k, 0, 255); col[i * 3 + 2] = clamp(col[i * 3 + 2] + (138 * v - col[i * 3 + 2]) * k, 0, 255); } }
  // Graue Flecken in Wiesen: Luftbild und Karte liegen oft 1–3 m auseinander, dann steht die Straße doppelt da.
  // Asphaltfarbene Pixel ohne kartierte Straße werden dort durch die umgebende Bodenfarbe ersetzt.
  if (!far) { const G = [0, 0, 0]; let n = 0; const grey = i => { const a = med[i * 3], b = med[i * 3 + 1], c = med[i * 3 + 2]; return b < Math.max(a, c) + 7 && Math.max(a, b, c) - Math.min(a, b, c) < 30 && b > 58; }, veg = i => cls[i] === 10 || cls[i] === 20 || cls[i] === 30 || cls[i] === 40 || cls[i] === 90; for (let i = 0; i < T * T; i++) if (veg(i) && !grey(i)) { for (let k = 0; k < 3; k++) G[k] += col[i * 3 + k]; n++; } const b0 = n > 200 ? G.map(v => v / n) : PAL[30];
    for (let i = 0; i < T * T; i++) if (veg(i) && grey(i)) { const v = .9 + .2 * hash(i % T, i / T | 0), p = PAL[30]; for (let k = 0; k < 3; k++) col[i * 3 + k] = clamp((b0[k] * .6 + p[k] * .4) * v * .9 + col[i * 3 + k] * .1, 0, 255); } }
  // Wohngebiete: braune, fleckige Vorgärten im Luftbild werden ruhiger Rasen (Straßen und Pflaster bleiben)
  if (!far) for (let i = 0; i < T * T; i++) { if (cls[i] !== 50) continue; const R = med[i * 3], G = med[i * 3 + 1], B = med[i * 3 + 2], grey = Math.max(R, G, B) - Math.min(R, G, B) < 22; if (grey || R < G - 4 || R + G + B < 120) continue; const v = .92 + .16 * hash(i % T, i / T | 0); col[i * 3] = clamp(col[i * 3] * .35 + 118 * .65 * v, 0, 255); col[i * 3 + 1] = clamp(col[i * 3 + 1] * .35 + 160 * .65 * v, 0, 255); col[i * 3 + 2] = clamp(col[i * 3 + 2] * .35 + 82 * .65 * v, 0, 255); }
  let im = sharp(Buffer.from(col), { raw: { width: T, height: T, channels: 3 } }); if (!far) { const K = size === 256 ? 2 * T : T; if (K !== T) im = sharp(await im.resize(K, K, { kernel: 'cubic' }).png({ compressionLevel: 1 }).toBuffer()); im = sharp(await im.composite([{ input: overlay(r, size, ix, iz, K, false) }]).png({ compressionLevel: 1 }).toBuffer()); }
  const px = (x, z) => (Math.min(T - 1, Math.max(0, z / size * T | 0)) * T + Math.min(T - 1, Math.max(0, x / size * T | 0))) * 3;
  const tex = await im.webp({ quality: far ? 86 : 80 }).toBuffer(); const trees = [];
  if (!far) { // Bäume: Landbedeckung + dunkles Grün im Luftbild, nie auf Straßen/Gebäuden
    const m = await sharp(overlay(r, size, ix, iz, 256, true)).extractChannel(0).raw().toBuffer(), st = size === 256 ? 5.6 : 21, g = Math.floor(size / st), s2 = photo.used.every(u => u === 's2');
    const tc = treeCell(id, Math.floor(x0 / 1024), Math.floor(z0 / 1024)), known = (x, z) => tc?.cov && tc.cov[Math.floor((z0 + z) / 64) & 15] >> (Math.floor((x0 + x) / 64) & 15) & 1; if (tc) tc.t.forEach((t, i) => { const x = t[0] - x0, z = t[1] - z0; if (x < 0 || z < 0 || x >= size || z >= size || (size > 256 && i % 5)) return; const k = near(r, t[0], t[1], 12); if (k && k[0] < widthAt(r, k[2]) / 2 + .6) return; const o = px(x, z), L = .3 * med[o] + .59 * med[o + 1] + .11 * med[o + 2]; trees.push([x, z, Math.min(45, t[2]), t[2] > 9 && t[3] < t[2] * .17 && L < 70 ? 1 : 0, o, t[3]]); });
    const alt = h.reduce((a, b) => a + b, 0) / h.length, [, la0] = toLL(x0, z0, r.lon0);
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) { const q = hash(ix * 1000 + i, iz * 1000 + j), q2 = hash(iz * 999 + j, ix * 777 + i), x = (i + .15 + .7 * q) * st, z = (j + .15 + .7 * q2) * st, px = Math.min(T - 1, x / size * T | 0), py = Math.min(T - 1, z / size * T | 0), o = (py * T + px) * 3; if (known(x, z)) continue; if (m[(z / size * 256 | 0) * 256 + (x / size * 256 | 0)] > 60) continue;
      const R = med[o], G = med[o + 1], B = med[o + 2], L = .3 * R + .59 * G + .11 * B, c = cls[py * T + px], leafy = G >= R - 6 && G >= B - 4; let tree = false;
      if (c === 10) tree = s2 || L < 118 && (leafy || L < 75); else if (!s2 && size === 256) tree = (c === 30 || c === 50 || c === 20 || c === 40) && leafy && L < (c === 50 ? 72 : 66) && G > B + 4 && q2 < .6; if (!tree) continue;
      const cold = clamp((alt - 450) / 900, 0, 1) * .75 + (la0 > 46.6 && la0 < 49 ? .25 : .06), con = q * .6 + (L < 60 ? 0 : .25) < cold, ty = con ? 1 : la0 < 46.35 && alt < 200 && q2 > .9 ? 3 : 0;
      const ht = ty === 1 ? 11 + q2 * 15 : ty === 3 ? 9 + q2 * 6 : c === 10 ? 9 + q2 * 12 : 5 + q2 * 7; trees.push([x, z, ht, ty, o]); }
  }
  const tb = Buffer.alloc(trees.length * 10); trees.forEach(([x, z, ht, ty, o, cr = 0], i) => { tb[i * 10 + 9] = Math.min(255, cr * 10); tb.writeUInt16LE(Math.round(x / size * 65535), i * 10); tb.writeUInt16LE(Math.round(z / size * 65535), i * 10 + 2); tb[i * 10 + 4] = Math.round(ht * 5); tb[i * 10 + 5] = ty; tb[i * 10 + 6] = col[o]; tb[i * 10 + 7] = col[o + 1]; tb[i * 10 + 8] = col[o + 2]; });
  const head = Buffer.alloc(8); head.writeUInt32LE(N, 0); head.writeUInt32LE(trees.length, 4);
  await save(base + '.webp', tex); await save(base + '.bin', Buffer.concat([head, Buffer.from(h.buffer, h.byteOffset, h.byteLength), tb])); return base;
}
/** Objektzelle (1024 m): Gebäude mit Sockelhöhe und Dachfarbe aus dem Luftbild, Schilder, Laternen … */
export async function bakeCell(id, ix, iz) {
  const file = path.join(dirOf(id), 'o', `${ix}_${iz}.json`); const cached = fs.statSync(file, { throwIfNoEntry: false });
  if (cached && cached.mtimeMs >= (fs.statSync(path.join(dirOf(id), 'scan.json'), { throwIfNoEntry: false })?.mtimeMs ?? 0)) return file;
  const r = loadRoute(id), c = structuredClone(readCell(r, ix, iz)); if (!c) return null;
  const L = lod2Cell(id, ix, iz); const X = [], Z = [], add = (x, z) => (X.push(x), Z.push(z), X.length - 1);
  if (L) mergeLod2(c, L); const sc = scanOf(r), here = (x, z) => Math.floor(x / 1024) === ix && Math.floor(z / 1024) === iz; if (sc) { for (const l of sc.lines || []) if (here(l.p[0], l.p[1]) && !(L && l.k === 'hedge')) c.f.push({ p: l.p, k: l.k, h: l.h }); if (!L) for (const t of sc.trees || []) if (here(t[0], t[1]) && !c.t.some(o => Math.hypot(o[0] - t[0], o[1] - t[1]) < 3)) c.t.push([t[0], t[1], t[2], t[3] | 0]); for (const s of sc.signs || []) if (here(s.x, s.z) && (s.conf ?? 1) >= .6) { const name = (s.text || []).join(' ').trim(); if (!name) continue; if (s.k === 'town') { if (s.end) continue; /* Rückseite bzw. Ortsende, kein Eingangsschild */ const old = c.s.find(o => o.k === 'town' && o.name === name && Math.hypot(o.x - s.x, o.z - s.z) < 45); if (old) Object.assign(old, { x: s.x, z: s.z, az: s.az }); else c.s.push({ k: 'town', x: s.x, z: s.z, name, az: s.az, cc: s.cc || ccAt(r, s.x, s.z), src: 'foto' }); } else if (!c.s.some(o => /dest|road/.test(o.k) && Math.hypot(o.x - s.x, o.z - s.z) < 12)) c.s.push({ k: 'board', x: s.x, z: s.z, az: s.az, rows: s.text, bg: s.bg, fg: s.fg, src: 'foto' }); } } const tc = treeCell(id, ix, iz); if (tc?.hedges?.length) { c.f = c.f.filter(f => f.k !== 'hedge'); for (const h of tc.hedges) c.f.push({ p: h.p, k: 'hedge', h: h.h, w: h.w }); c.t = []; }
  c.st = clean(r, c); await shops(r, c, ground); await parked(r, c, ground); await roads(r, ix, iz, c, ground); walks(r, c, ix, iz); await tufts(r, ix, iz, c, { ground, photoAt, coverAt, toon });
  for (const b of c.l || []) { let cx = 0, cz = 0, n = 0; for (const w of b.r) for (let i = 0; i < w.length; i += 3) { cx += w[i]; cz += w[i + 2]; n++; } b.cx = cx / n; b.cz = cz / n; b.i0 = add(b.cx, b.cz); b.j = []; for (const w of b.w) for (let i = 0; i < w.length && b.j.length < 40; i += 3) if (w[i + 1] < b.y + .3) b.j.push(add(w[i], w[i + 2])); }
  for (const b of c.b) { b.i0 = X.length; let cx = 0, cz = 0; for (let i = 0; i < b.p.length; i += 2) { add(b.p[i], b.p[i + 1]); cx += b.p[i]; cz += b.p[i + 1]; } b.i1 = X.length; const n = b.p.length / 2; b.cx = cx / n; b.cz = cz / n; }
  for (const k of ['p', 's']) for (const o of c[k]) o.i0 = add(o.x, o.z); c.t = c.t.map(t => [...t, add(t[0], t[1])]);
  for (const f of c.f) { f.i0 = X.length; for (let i = 0; i < f.p.length; i += 2) add(f.p[i], f.p[i + 1]); } c.pw = c.pw.map(p => [p, add(p[0], p[1]), add(p[2], p[3])]);
  const h = X.length ? await ground(r, X, Z) : []; const R1 = v => +v.toFixed(2);
  applyFacades(r, c);
  for (const b of c.l || []) { const g = b.j.length ? b.j.map(i => h[i]) : [h[b.i0]], m = g.reduce((s, v) => s + v, 0) / g.length; b.s = R1(m - b.y); b.e = R1(Math.max(.7, m - Math.min(...g) + .4)); delete b.i0; delete b.j; } const all = [...c.b, ...(c.l || [])];
  if (all.length) { const lo = [], la = []; for (const b of all) for (const [u, v] of [[0, 0], [2, 1], [-2, -1], [1, -2], [-1, 2]]) { const p = toLL(b.cx + u, b.cz + v, r.lon0); lo.push(p[0]); la.push(p[1]); }
    const ph = await photoAt(lo, la, .5), fine = ph.used.some(u => u !== 's2'); all.forEach((b, i) => { if (!fine) return; const m = [0, 1, 2].map(k => { const a = [0, 1, 2, 3, 4].map(j => ph.rgb[(i * 5 + j) * 3 + k]).sort((x, y) => x - y); return a[2]; }); const L = .3 * m[0] + .59 * m[1] + .11 * m[2]; b.ph = m.map(v => clamp(Math.round((L + (v - L) * 1.6) * 1.12 + 10), 25, 250)); }); }
  for (const b of c.b) { let lo = Infinity, hi = -Infinity; for (let i = b.i0; i < b.i1; i++) { lo = Math.min(lo, h[i]); hi = Math.max(hi, h[i]); } b.y = R1(lo); b.dy = R1(hi - lo); delete b.i0; delete b.i1; delete b.cx; delete b.cz; for (const k in b) if (b[k] == null) delete b[k]; }
  for (const b of c.l || []) { delete b.cx; delete b.cz; }
  for (const k of ['p', 's']) for (const o of c[k]) { o.y = R1(h[o.i0]); delete o.i0; if (k === 's') { const n = near(r, o.x, o.z, 60); if (n) { o.i ??= n[2]; o.d = R1(n[0]); } } } c.t = c.t.map(t => [t[0], t[1], t[2], t[3], R1(h[t[4]])]); for (const f of c.f) { f.y = []; for (let i = 0; i < f.p.length / 2; i++) f.y.push(R1(h[f.i0 + i])); delete f.i0; } c.pw = c.pw.map(([p, a, b]) => [...p, R1(h[a]), R1(h[b])]);
  delete c.r; delete c.w; delete c.rail; await save(file, Buffer.from(JSON.stringify(c))); r.cells.delete(ix + '_' + iz); return file;
}
/** amtliche LoD2-Gebäude übernehmen; OSM liefert Name/Nutzung/Farbe, nicht abgedeckte OSM-Gebäude bleiben */
function mergeLod2(c, L) {
  const mid = p => { let x = 0, z = 0; const n = p.length / 2; for (let i = 0; i < p.length; i += 2) { x += p[i]; z += p[i + 1]; } return [x / n, z / n]; }, G = new Map(), k = (x, z) => Math.floor(x / 16) + '_' + Math.floor(z / 16);
  const inside = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > z) !== (p[j + 1] > z) && x < (p[j] - p[i]) * (z - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
  c.l = L.b; for (const b of c.l) { let x = 0, z = 0, n = 0; for (const w of b.r) for (let i = 0; i < w.length; i += 3) { x += w[i]; z += w[i + 2]; n++; } const q = k(x / n, z / n); (G.get(q) || G.set(q, []).get(q)).push([x / n, z / n, b]); delete b.f; }
  c.b = c.b.filter(o => { const [x, z] = mid(o.p); let hit = null, bd = 144; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const g of G.get((Math.floor(x / 16) + a) + '_' + (Math.floor(z / 16) + b)) || []) { const d = (g[0] - x) ** 2 + (g[1] - z) ** 2; if (d < bd || inside(g[0], g[1], o.p)) { bd = d; hit = g[2]; } } if (hit) { for (const q of ['c', 'am', 'name', 'cc']) if (o[q] != null) hit[q] = o[q]; hit.ok = o.k; } return !hit; });
}
// Ergebnisse der Straßenfoto-Auswertung (scan.json)
function scanOf(r) { const f = path.join(dirOf(r.id), 'scan.json'); let m; try { m = fs.statSync(f).mtimeMs; } catch { return null; } if (r.scan?.m !== m) r.scan = { m, d: JSON.parse(fs.readFileSync(f)) }; return r.scan.d; }
function ccAt(r, x, z) { let b = 'DE', bd = Infinity; for (const p of r.places) { const d = (r.x[p.i] - x) ** 2 + (r.z[p.i] - z) ** 2; if (d < bd) { bd = d; b = p.cc; } } return b; }
/** gemessene Fassadenfarben dem nächstgelegenen Gebäude zuordnen */
function applyFacades(r, c) { const F = scanOf(r)?.facades; if (!F?.length) return; const hit = new Map(), all = []; for (const b of c.b) all.push([b, b.p, 2]); for (const b of c.l || []) all.push([b, b.w.flat(), 3]);
  for (const [b, p, s] of all) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < p.length; i += s) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + s - 1]); z1 = Math.max(z1, p[i + s - 1]); } for (const f of F) { if (f[0] < x0 - 2.5 || f[0] > x1 + 2.5 || f[1] < z0 - 2.5 || f[1] > z1 + 2.5) continue; const d = Math.hypot(f[0] - (x0 + x1) / 2, f[1] - (z0 + z1) / 2) / Math.max(4, Math.hypot(x1 - x0, z1 - z0)); const o = hit.get(f); if (!o || d < o[1]) hit.set(f, [b, d]); } }
  const g = new Map(); for (const [f, [b]] of hit) (g.get(b) || g.set(b, []).get(b)).push(f); for (const [b, L] of g) b.fc = sunlit([2, 3, 4].map(k => { const a = L.map(f => f[k]).sort((x, y) => x - y); return a[a.length >> 1] * 1.12 + 12; })); }
/** Fassaden im Schatten sind auf Fotos dunkel und blaustichig: aufhellen, Blaustich mildern, Farbton behalten */
function sunlit(c) { const L = .3 * c[0] + .59 * c[1] + .11 * c[2], k = L < 165 ? (165 - (165 - L) * .3) / Math.max(L, 1) : 1, shade = Math.min(1, Math.max(0, (150 - L) / 70)); let [r, g, b] = c.map(v => v * k); const cast = Math.max(0, b - r) * shade; r += cast * .7; b -= cast * .5; const m = (r + g + b) / 3; return [r, g, b].map(v => Math.max(0, Math.min(245, Math.round(m + (v - m) * 1.15)))); }

// Das Grundgitter enthält keine Bäume im Sicherheitsabstand der Strecke.
// Kronenmittelpunkte am Wegrand sind keine Stammpositionen. Die hohen
// Exemplare separat ergänzen, ohne alte Höhen- und Bildkacheln neu zu bauen.
export function roadsideTrees(r, list, ix, iz) {
  const extra = [];
  for (const [x, z, height, radius] of list) {
    if (Math.floor(x / 256) !== ix || Math.floor(z / 256) !== iz || !(height >= 10 && radius >= 1.8)) continue;
    const hit = near(r, x, z, 12);
    if (!hit || r.flag[hit[2]]) continue;
    const [distance, , i] = hit, half = widthAt(r, i) / 2;
    if (distance < Math.max(.4, half - .55) || distance >= half + .6) continue;
    const tree = Buffer.alloc(10);
    tree.writeUInt16LE(Math.round((x / 256 - ix) * 65535), 0);
    tree.writeUInt16LE(Math.round((z / 256 - iz) * 65535), 2);
    tree[4] = Math.round(Math.min(45, height) * 5);
    tree.set([0, 71, 103, 47, Math.min(255, Math.round(radius * 10))], 5);
    extra.push(tree);
  }
  return extra;
}

const noExtraTrees = new Map();
export async function tileFiles(id, size, ix, iz) {
  const base = await bakeTile(id, size, ix, iz);
  const files = { bin: base + '.bin', webp: base + '.webp' };
  if (size !== 256) return files;
  const cx = Math.floor(ix / 4), cz = Math.floor(iz / 4);
  const source = path.join(dirOf(id), 'trees', cx + '_' + cz + '.json');
  const trees = fs.statSync(source, { throwIfNoEntry: false });
  if (!trees) return files;
  const target = base + '.canopy.bin';
  const cached = fs.statSync(target, { throwIfNoEntry: false });
  const changed = Math.max(trees.mtimeMs, fs.statSync(files.bin).mtimeMs, fs.statSync(path.join(dirOf(id), 'route.json')).mtimeMs);
  if (cached && cached.mtimeMs >= changed) return { ...files, bin: target };
  if (noExtraTrees.get(base) === changed) return files;
  const extra = roadsideTrees(loadRoute(id), treeCell(id, cx, cz)?.t || [], ix, iz);
  if (!extra.length) {
    if (noExtraTrees.size >= 4096) noExtraTrees.clear();
    noExtraTrees.set(base, changed);
    return files;
  }
  const data = await fs.promises.readFile(files.bin);
  data.writeUInt32LE(data.readUInt32LE(4) + extra.length, 4);
  await save(target, Buffer.concat([data, ...extra]));
  return { ...files, bin: target };
}
