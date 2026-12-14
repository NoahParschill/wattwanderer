// Amtliche offene Geodaten: LoD2-Gebäude (NRW, Bayern), Baumhöhen aus nDOM50 und Gelände DGM1 (NRW).
// Quellen: Geobasis NRW (dl-de/zero-2-0), Bayerische Vermessungsverwaltung (CC BY 4.0). Alles EPSG:25832, Höhen DHHN2016.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import earcut from 'earcut'; import { fromArrayBuffer } from 'geotiff';
import { ROOT } from './tiles.js'; import { toXZ, toLL } from './geo.js'; import { dirOf, loadRoute } from './route.js';
const p4 = createRequire(import.meta.url)('proj4'), proj4 = p4.default || p4;
const utm = proj4('WGS84', '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs');
export const toUtm = (lon, lat) => utm.forward([lon, lat]), fromUtm = (e, n) => utm.inverse([e, n]);
const CELL = 1024, BLK = 64, RAW = path.join(ROOT, 'data', 'raw'), DGM = path.join(RAW, 'dgm1'), WORK = path.join(ROOT, 'data', 'cache', 'official');
export const REACH = { lod2: 500, trees: 300, dgm: 600 }, KEEP = 1000; // Kachelauswahl je Produkt; Objekte weiter als KEEP m von der Strecke entfallen
const NRW = 'https://www.opengeodata.nrw.de/produkte/geobasis/', BY = 'https://download1.bayernwolke.de/a/lod2/citygml/';
const IDX = { lod2: '3dg/lod2_gml/lod2_gml/', trees: 'hm/ndom50_tiff/ndom50_tiff/', dgm: 'hm/dgm1_tiff/dgm1_tiff/' };
const UA = { 'User-Agent': 'Radwelt/0.1 (private indoor cycling app)', 'Accept-Encoding': 'identity' };
const wait = ms => new Promise(r => setTimeout(r, ms)), r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;
function put(f, s) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, s); fs.renameSync(t, f); }
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

// ---------- Laden ----------
/** Lädt in eine Datei, setzt abgebrochene Ladevorgänge fort. false = Kachel gibt es nicht. */
export async function fetchFile(url, file) {
  if (fs.existsSync(file)) return true;
  await fs.promises.mkdir(path.dirname(file), { recursive: true }); const part = file + '.part';
  for (let t = 0; ; t++) {
    const had = fs.existsSync(part) ? fs.statSync(part).size : 0, ac = new AbortController(); let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error('Zeitüberschreitung')), 60000); };
    try {
      alive(); const r = await fetch(url, { signal: ac.signal, headers: had ? { ...UA, Range: `bytes=${had}-` } : UA });
      if (r.status === 404) { await r.body?.cancel(); return false; }
      if (r.status === 416) { await r.body?.cancel(); fs.rmSync(part, { force: true }); throw new Error('HTTP 416'); }
      if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
      const len = +r.headers.get('content-length') || 0, fh = await fs.promises.open(part, r.status === 206 ? 'a' : 'w'); let got = 0;
      try { for await (const b of r.body) { alive(); await fh.writeFile(b); got += b.length; } } finally { await fh.close(); }
      if (len && got !== len) throw new Error('Unvollständig geladen: ' + url);
      fs.renameSync(part, file); return true;
    } catch (e) { if (t >= 5) throw e; await wait(1000 * 2 ** t); } finally { clearTimeout(timer); }
  }
}
async function nrwIndex(kind) { // "E_N" → {name,size}, jeweils neuester Jahrgang; wöchentlich aufgefrischt
  const f = path.join(WORK, `index-${kind}.json`); if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs > 7 * 864e5) fs.rmSync(f);
  if (!await fetchFile(NRW + IDX[kind] + 'index.json', f)) throw new Error('Kachelverzeichnis fehlt: ' + kind);
  const m = new Map();
  for (const d of json(f).datasets) for (const { name, size } of d.files) {
    const k = /_?32_?(\d{3})_(\d{4})_1_nw(?:_(\d{4}))?\./i.exec(name); if (!k) continue;
    const id = k[1] + '_' + k[2], y = +k[3] || 0, o = m.get(id); if (!o || y > o.y) m.set(id, { name, size: +size, y });
  }
  return m;
}
/** Kacheln (km-Raster, Kantenlänge in km) im Umkreis der Strecke, optional nur Streckenkilometer [a,b] */
export function tilesNear(r, reach, size, km) {
  const s = new Set(), D = size * 1000, a = km ? Math.max(0, Math.floor(km[0] * 1000 / r.step)) : 0, b = km ? Math.min(r.n, Math.ceil(km[1] * 1000 / r.step) + 1) : r.n;
  const add = i => { const [e, n] = toUtm(...toLL(r.x[i], r.z[i], r.lon0));
    for (let x = Math.floor((e - reach) / D); x * D <= e + reach; x++) for (let y = Math.floor((n - reach) / D); y * D <= n + reach; y++) {
      const dx = Math.max(x * D - e, 0, e - (x + 1) * D), dy = Math.max(y * D - n, 0, n - (y + 1) * D); if (dx * dx + dy * dy <= reach * reach) s.add(x * size + '_' + y * size); } };
  for (let i = a; i < b; i += 5) add(i); if (b > a) add(b - 1); return [...s];
}
/** Was wäre zu laden? → [{kind, key, url, size, km, done}] */
export async function plan(id, { only = ['lod2', 'trees', 'dgm'], km, tiles, sizes = false } = {}) {
  const r = loadRoute(id), out = [], want = k => !tiles || tiles.includes(k);
  const inBox = (a, b, c, d) => { for (let i = 0; i < r.n; i += 50) { const [lo, la] = toLL(r.x[i], r.z[i], r.lon0); if (lo > a && lo < c && la > b && la < d) return true; } return false; };
  const nrw = inBox(5.8, 50.2, 9.6, 52.7), by = inBox(8.8, 47.1, 14, 50.7);
  for (const kind of ['lod2', 'trees', 'dgm']) { if (!only.includes(kind)) continue;
    if (nrw) { const ix = await nrwIndex(kind); for (const k of tilesNear(r, REACH[kind], 1, km)) { const f = ix.get(k); if (f && want(k)) out.push({ kind, key: k, km: 1, land: 'nw', name: f.name, url: NRW + IDX[kind] + f.name, size: f.size }); } }
    if (by && kind === 'lod2') for (const k of tilesNear(r, REACH.lod2, 2, km)) { const [e, n] = k.split('_').map(Number), [lo, la] = fromUtm(e * 1000 + 1000, n * 1000 + 1000); if (lo > 8.8 && lo < 14 && la > 47.1 && la < 50.7 && want(k)) out.push({ kind, key: k, km: 2, land: 'by', name: k + '.gml', url: BY + k + '.gml', size: 0 }); }
    if (by && kind === 'dgm') for (const k of tilesNear(r, REACH.dgm, 1, km)) { const [e, n] = k.split('_').map(Number), [lo, la] = fromUtm(e * 1000 + 500, n * 1000 + 500); if (lo > 8.8 && lo < 13.2 && la > 47.1 && la < 50.7 && want(k)) out.push({ kind, key: k, km: 1, land: 'by', name: `dgm1_32_${k}_1_by.tif`, url: BY.replace('lod2/citygml', 'dgm/dgm1') + k + '.tif', size: 0 }); }
  }
  for (const t of out) t.done = fs.existsSync(t.kind === 'dgm' ? path.join(DGM, t.name) : doneFile(r, t));
  if (sizes) await pool(out.filter(t => !t.size && !t.done), 2, async t => {
    for (let i = 0; ; i++) try {
      const h = await fetch(t.url, { method: 'HEAD', headers: UA, signal: AbortSignal.timeout(20000) }); if (!h.ok && h.status !== 404) throw new Error('HTTP ' + h.status);
      t.size = h.ok ? +h.headers.get('content-length') : 0; t.missing = h.status === 404; return;
    } catch (e) { if (i >= 3) throw e; await wait(1000 << i); } });
  return out;
}
async function pool(list, n, f) { const q = list.slice(); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()); })); }

// ---------- Zwischenstände je Kachel, Zusammenbau je Zelle ----------
const workDir = r => path.join(WORK, `${r.id}_${r.lon0}`); // Weltkoordinaten hängen an lon0
const doneFile = (r, t) => path.join(workDir(r), t.kind, `${t.land}_${t.key}.done`);
const ck = (x, z) => Math.floor(x / CELL) + '_' + Math.floor(z / CELL), bk = (x, z) => Math.floor(x / BLK) * 1e6 + Math.floor(z / BLK);
function nearBlocks(r) {
  const s = new Set(), m = Math.ceil(KEEP / BLK);
  for (let i = 0; i < r.n; i += 10) { const X = Math.floor(r.x[i] / BLK), Z = Math.floor(r.z[i] / BLK); for (let a = -m; a <= m; a++) for (let b = -m; b <= m; b++) if (a * a + b * b <= m * m) s.add((X + a) * 1e6 + Z + b); }
  return s;
}
/** 64-m-Blöcke, deren Mitte in der Kachel liegt: je Zelle 16 Zeilen (z) mit 16 Bit (x) */
function coverage(r, t, near) {
  const c = new Map(), [E, N] = t.key.split('_').map(v => v * 1000), S = t.km * 1000; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [a, b] of [[0, 0], [S, 0], [0, S], [S, S]]) { const [x, z] = toXZ(...fromUtm(E + a, N + b), r.lon0); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (let i = Math.floor(x0 / BLK); i <= x1 / BLK; i++) for (let j = Math.floor(z0 / BLK); j <= z1 / BLK; j++) {
    if (!near.has(i * 1e6 + j)) continue; const x = (i + .5) * BLK, z = (j + .5) * BLK, [e, n] = toUtm(...toLL(x, z, r.lon0)); if (e < E || n < N || e >= E + S || n >= N + S) continue;
    const k = ck(x, z); let m = c.get(k); if (!m) c.set(k, m = new Array(16).fill(0)); m[j & 15] |= 1 << (i & 15);
  }
  return c;
}
function finish(r, t, cells, cov) { // synchron, damit parallele Kacheln sich nicht in die Quere kommen
  const d = path.join(workDir(r), t.kind), keys = new Set([...cells.keys(), ...cov.keys()]);
  for (const k of keys) put(path.join(d, `${k}@${t.land}_${t.key}.json`), JSON.stringify({ o: cells.get(k) || null, cov: cov.get(k) || null }));
  const all = keys.size ? fs.readdirSync(d) : []; for (const k of keys) merge(r, t.kind, k, all.filter(f => f.startsWith(k + '@') && f.endsWith('.json')).map(f => json(path.join(d, f))));
  put(doneFile(r, t), '');
}
function merge(r, kind, key, parts) {
  const cov = new Array(16).fill(0); for (const p of parts) if (p.cov) for (let i = 0; i < 16; i++) cov[i] |= p.cov[i]; let o;
  if (kind === 'lod2') { const seen = new Set(), b = []; for (const p of parts) for (const { id, ...g } of p.o || []) { if (id && seen.has(id)) continue; seen.add(id); b.push(g); } o = { b, cov }; }
  else { // an Kachelkanten doppelt erkannte Kronen zusammenfassen (q[4] = Herkunftskachel, nur bei Randkronen)
    const T = parts.flatMap(p => p.o?.t || []).sort((a, b) => b[2] - a[2]), E = [], t = [];
    for (const q of T) { if (q[4]) { const p = E.find(p => p[4] !== q[4] && Math.hypot(p[0] - q[0], p[1] - q[1]) < Math.max(p[3], q[3])); if (p) { p[3] = Math.max(p[3], q[3]); continue; } E.push(q); } t.push(q); }
    o = { t: t.map(q => q.slice(0, 4)), covered: true, cov, hedges: parts.flatMap(p => p.o?.hedges || []) };
  }
  put(path.join(dirOf(r.id), kind, key + '.json'), JSON.stringify(o));
}
/** {b:[{y,w,r,f,k,rt,h}], cov} – k grobe Nutzung, rt Dachform (ALKIS: 1000 flach, 3100 Sattel, 3200 Walm …), cov 64-m-Abdeckung (Bit ix von Zeile iz) */
export const lod2Cell = (id, ix, iz) => json(path.join(dirOf(id), 'lod2', `${ix}_${iz}.json`));
/** {t:[[x,z,Höhe,Kronenradius]], covered, cov, hedges:[{p,h,w}]} */
export const treeCell = (id, ix, iz) => json(path.join(dirOf(id), 'trees', `${ix}_${iz}.json`));

// ---------- CityGML ----------
/** ALKIS-Gebäudefunktion (31001_xxxx) bzw. Bauwerk (51xxx) grob eingeordnet */
export function kindOf(f) { // 31001_2000 ist in Bayern Sammelcode für Nebengebäude → 'building'
  const m = /(\d{5})_(\d+)/.exec(f || ''); if (!m) return 'building'; const c = +m[2];
  if (m[1] !== '31001') return m[1] === '51001' ? 'tower' : m[1] === '51009' ? 'roof' : 'structure';
  if (c >= 1000 && c < 2000) return c === 1313 ? 'shed' : 'residential'; if (c === 2461 || c === 2462) return 'parking'; if (c >= 2460 && c < 2470) return 'garage';
  if (c >= 2740 && c < 2745) return 'greenhouse'; if (c >= 2700 && c < 2740) return 'farm'; if (c >= 2100 && c < 2200) return 'industrial'; if (c >= 2500 && c < 2700) return 'service';
  if (c > 2000 && c < 3000) return 'commercial'; if (c >= 3040 && c < 3050) return 'church'; if (c >= 3000 && c < 4000) return 'public'; return 'building';
}
const normal = p => { // Newell; Länge = Fläche
  let x = 0, y = 0, z = 0; const [ox, oy, oz] = p;
  for (let i = 0, n = p.length, j = n - 3; i < n; j = i, i += 3) { const ax = p[j] - ox, ay = p[j + 1] - oy, az = p[j + 2] - oz, bx = p[i] - ox, by = p[i + 1] - oy, bz = p[i + 2] - oz; x += ay * bz - az * by; y += az * bx - ax * bz; z += ax * by - ay * bx; }
  return [x / 2, y / 2, z / 2];
};
function clean(p) { // doppelte und auf 1 cm kollineare Punkte raus
  for (let again = true; again && p.length >= 9;) { again = false;
    for (let i = 0; i < p.length && p.length >= 9; i += 3) {
      const n = p.length, a = (i + n - 3) % n, b = (i + 3) % n, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[i] - p[a], vy = p[i + 1] - p[a + 1], vz = p[i + 2] - p[a + 2];
      const L = Math.hypot(ux, uy, uz), d = L < .005 ? 0 : Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / L;
      if (Math.hypot(vx, vy, vz) < .005 || d < .01) { p.splice(i, 3); i -= 3; again = true; } } }
  return p.length >= 9 ? p : null;
}
function holes(rings) { // Flächen mit Löchern als Dreiecke
  const N = normal(rings[0]), A = N.map(Math.abs), k = A[0] > A[1] && A[0] > A[2] ? [1, 2] : A[1] > A[2] ? [0, 2] : [0, 1], P = rings.flat(), v = [], h = []; let n = 0;
  for (let i = 0; i < P.length; i += 3) v.push(P[i + k[0]], P[i + k[1]]); for (const r of rings.slice(0, -1)) h.push(n += r.length / 3);
  const t = earcut(v, h), o = [];
  for (let i = 0; i < t.length; i += 3) { const q = j => P.slice(t[i + j] * 3, t[i + j] * 3 + 3), a = [...q(0), ...q(1), ...q(2)], m = normal(a); o.push(m[0] * N[0] + m[1] * N[1] + m[2] * N[2] < 0 ? [...q(0), ...q(2), ...q(1)] : a); }
  return o;
}
const reverse = p => { const q = []; for (let i = p.length - 3; i >= 0; i -= 3) q.push(p[i], p[i + 1], p[i + 2]); return q; };
/** Ein <Building> (samt Gebäudeteilen) → {id,y,w,r,f,k,rt,h,c:[x,z]} oder null */
export function parseBuilding(s, lon0) {
  const tag = n => new RegExp(`<(?:\\w+:)?${n}\\b[^>]*>([^<]*)<`).exec(s)?.[1].trim(), polys = []; let gy = Infinity, top = -Infinity, lo = Infinity, vol = 0, o = null;
  for (const m of s.matchAll(/<(?:\w+:)?(Wall|Roof|Ground|Closure|OuterFloor|OuterCeiling)Surface\b[\s\S]*?<\/(?:\w+:)?\1Surface>/g)) for (const pg of m[0].matchAll(/<(?:\w+:)?Polygon\b[\s\S]*?<\/(?:\w+:)?Polygon>/g)) {
    const rings = [];
    for (const q of pg[0].matchAll(/<(?:\w+:)?LinearRing\b[^>]*>([\s\S]*?)<\/(?:\w+:)?LinearRing>/g)) {
      const v = q[1].replace(/<[^>]*>/g, ' ').trim().split(/\s+/).map(Number); if (v.length < 12 || v.length % 3 || v.some(Number.isNaN)) continue;
      const p = []; for (let i = 0; i < v.length - 3; i += 3) { const [x, z] = toXZ(...fromUtm(v[i], v[i + 1]), lon0); p.push(r2(x), r2(v[i + 2]), r2(z)); lo = Math.min(lo, v[i + 2]); top = Math.max(top, v[i + 2]); if (m[1] === 'Ground') gy = Math.min(gy, v[i + 2]); }
      rings.push(p);
    }
    if (!rings.length) continue; o ??= rings[0].slice(0, 3); for (const p of rings) { const n = normal(p); vol += (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2]; }
    polys.push([m[1], rings]);
  }
  const w = [], r = []; let ax = 0, az = 0, aa = 0;
  for (const [k, rings] of polys) { if (k === 'Ground' || k === 'Closure') continue;
    const L = rings.map(clean); if (!L[0]) continue; const R = L.filter(Boolean);
    for (const p of R.length > 1 ? holes(R) : R) { const n = normal(p); if (Math.hypot(...n) < .02) continue; (k === 'Roof' ? r : w).push(vol < 0 ? reverse(p) : p); // Quelle falsch orientiert → drehen
      if (k === 'Roof') { const f = Math.abs(n[1]) + 1e-6; let x = 0, z = 0; for (let i = 0; i < p.length; i += 3) { x += p[i]; z += p[i + 2]; } ax += x / p.length * 3 * f; az += z / p.length * 3 * f; aa += f; } }
  }
  if (!aa) return null; if (!Number.isFinite(gy)) gy = lo; const f = tag('function') || '';
  return { id: /\bid="([^"]+)"/.exec(s)?.[1], y: r2(gy), w, r, f, k: kindOf(f), rt: +tag('roofType') || 0, h: r2(top - gy), c: [ax / aa, az / aa] };
}
/** CityGML-Datei stückweise lesen, immer nur ein Objekt auswerten */
export async function readGml(file, lon0, cb) {
  let s = '', from = 0; const end = /<\/(?:\w+:)?cityObjectMember>/g;
  for await (const c of fs.createReadStream(file, { encoding: 'latin1', highWaterMark: 1 << 20 })) {
    s += c; let a = 0; end.lastIndex = from;
    for (let m; (m = end.exec(s));) { const t = s.slice(a, m.index); a = end.lastIndex; const i = t.search(/<(?:\w+:)?Building\b/); if (i >= 0) { const b = parseBuilding(t.slice(i), lon0); if (b) cb(b); } }
    s = s.slice(a); from = Math.max(0, s.length - 40);
  }
}
async function convertLod2(r, t, file, near) {
  const cells = new Map(); let n = 0;
  await readGml(file, r.lon0, ({ c, ...o }) => { if (!near.has(bk(...c))) return; const k = ck(...c); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(o); n++; });
  finish(r, t, cells, coverage(r, t, near)); return n + ' Gebäude';
}

// ---------- nDOM50 → Bäume und Hecken ----------
function blur(a, w, h, rad) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 1 / (2 * rad + 1);
  for (let y = 0; y < h; y++) { const q = y * w; for (let x = 0; x < w; x++) { let s = 0; for (let i = -rad; i <= rad; i++) s += a[q + Math.min(w - 1, Math.max(0, x + i))]; t[q + x] = s * k; } }
  for (let y = 0; y < h; y++) for (let i = -rad; i <= rad; i++) { const q = Math.min(h - 1, Math.max(0, y + i)) * w, p = y * w; for (let x = 0; x < w; x++) o[p + x] += t[q + x] * k; }
  return o;
}
function edgeDist(m, w, h) { // Abstand (Pixel, Chamfer) zum nächsten Pixel außerhalb der Maske
  const d = new Float32Array(m.length), D = Math.SQRT2; for (let i = 0; i < d.length; i++) d[i] = m[i] ? 1e3 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let v = d[i]; if (!v) continue; if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + D); if (x < w - 1) v = Math.min(v, d[i - w + 1] + D); } d[i] = v; }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; let v = d[i]; if (!v) continue; if (x < w - 1) v = Math.min(v, d[i + 1] + 1); if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x < w - 1) v = Math.min(v, d[i + w + 1] + D); if (x) v = Math.min(v, d[i + w - 1] + D); } d[i] = v; }
  return d;
}
function fill(m, w, h, p) { // Polygon [x,y,…] in Pixeln
  let a = Infinity, b = -Infinity; for (let i = 1; i < p.length; i += 2) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); }
  for (let y = Math.max(0, Math.floor(a)); y <= Math.min(h - 1, Math.floor(b)); y++) { const X = [], c = y + .5;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > c) !== (p[j + 1] > c)) X.push(p[i] + (c - p[i + 1]) / (p[j + 1] - p[i + 1]) * (p[j] - p[i]));
    X.sort((u, v) => u - v); for (let i = 0; i + 1 < X.length; i += 2) m.fill(1, y * w + Math.max(0, Math.min(w, Math.round(X[i]))), y * w + Math.max(0, Math.min(w, Math.round(X[i + 1])))); }
}
/** H: Objekthöhen (m), w×h Pixel zu px Metern, B: Sperrmaske (Gebäude). Ergebnis in Pixelkoordinaten, Radien in m. */
export function findTrees(H, w, h, B, px = .5) {
  const n = w * h, S = blur(blur(H, w, h, 2), w, h, 1), V = new Uint8Array(n); let cnt = 0; for (let i = 0; i < n; i++) if (S[i] >= 2 && !B[i]) { V[i] = 1; cnt++; }
  const D = edgeDist(V, w, h), lab = new Int32Array(n), P = [null], G = new Map(), gs = 16, root = a => { while (P[a].up) a = P[a].up; return a; };
  const bins = new Uint32Array(7002), q = i => 7000 - Math.min(7000, S[i] * 100 | 0), ord = new Uint32Array(cnt); for (let i = 0; i < n; i++) if (V[i]) bins[q(i) + 1]++; for (let i = 1; i < bins.length; i++) bins[i] += bins[i - 1]; for (let i = 0; i < n; i++) if (V[i]) ord[bins[q(i)]++] = i;
  const win = v => (1.3 + .09 * v) / px; // übliche Kronenradien nach Baumhöhe
  const join = (a, b, s) => { const A = P[a], C = P[b], lo = A.s < C.s ? a : b, hi = lo === a ? b : a; if (P[lo].s - s < .05 * P[lo].s && Math.hypot(A.x - C.x, A.y - C.y) < 1.6 * win(P[hi].s)) P[lo].up = hi; }; // kaum eingeschnürte Doppelgipfel = eine Krone
  for (let oi = 0; oi < cnt; oi++) { // von oben nach unten fluten
    const i = ord[oi], x = i % w, y = (i - x) / w, s = S[i]; let best = 0, bs = -1;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (!lab[j]) continue;
      const l = root(lab[j]); if (best && l !== root(best)) join(l, root(best), s); if (S[j] > bs) { bs = S[j]; best = l; } }
    if (best) best = root(best);
    else { if (s < 3) continue; const g = Math.ceil(win(s) / gs), X = x / gs | 0, Y = y / gs | 0; let bd = win(s);
      for (let b = -g; b <= g; b++) for (let a = -g; a <= g; a++) for (const k of G.get((X + a) * 1e5 + Y + b) || []) { const d = Math.hypot(P[k].x - x, P[k].y - y); if (d < bd) { bd = d; best = root(k); } }
      if (!best) { best = P.length; P.push({ x, y, s, up: 0, a: 0, sx: 0, sy: 0, top: 0, d: 0, ro: 0, e: 0, b: 0 }); const k = X * 1e5 + Y; if (!G.has(k)) G.set(k, []); G.get(k).push(best); } }
    lab[i] = best;
  }
  for (let i = 0; i < n; i++) { if (!lab[i]) continue; const t = P[root(lab[i])]; if (S[i] < Math.max(2, .4 * t.s)) continue; const x = i % w, y = (i - x) / w;
    t.a++; t.sx += x; t.sy += y; t.top = Math.max(t.top, Math.min(H[i], t.s + 1.5)); t.d = Math.max(t.d, D[i]); if (D[i] >= 2) { if (Math.abs(H[i] - S[i]) < .03) t.ro++; t.e++; } if (!x || !y || x === w - 1 || y === h - 1) t.b = 1; }
  const out = [];
  for (let i = 1; i < P.length; i++) { const t = P[i]; if (t.up || !t.a) continue; const flat = t.e ? t.ro / t.e : 1, r = Math.sqrt(t.a * px * px / Math.PI);
    if (t.d * px < 1 || r < .9 || t.top < 3 || flat > .25) continue; // Masten, Leitungen, Mauerreste, glatte Dächer
    out.push({ x: (t.x + t.sx / t.a) / 2 + .5, y: (t.y + t.sy / t.a) / 2 + .5, h: t.top, r: Math.min(r, 11), flat, edge: !!t.b }); }
  return out;
}
/** Hecken: schmale (≤ 4,4 m), lange Streifen von 1–3,4 m Höhe, abseits von Kronen und Gebäuden */
export function findHedges(H, w, h, B, px = .5) {
  const n = w * h, M = new Uint8Array(n), lowOnly = new Uint8Array(n); for (let i = 0; i < n; i++) lowOnly[i] = H[i] > 3.4 ? 0 : 1;
  const dh = edgeDist(lowOnly, w, h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (H[i] >= 1 && H[i] <= 3.4 && !B[i] && dh[i] > 2 / px) M[i] = 1; }
  const D = edgeDist(M, w, h), thin = new Uint8Array(n); for (let i = 0; i < n; i++) thin[i] = D[i] > 2.2 / px ? 0 : 1;
  const od = edgeDist(thin, w, h); let L = []; for (let i = 0; i < n; i++) if (M[i]) { if (od[i] <= 3.2 / px) M[i] = 0; else L.push(i); } // breite Flächen raus
  const nb = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1], ox = [0, 1, 1, 1, 0, -1, -1, -1], oy = [-1, -1, 0, 1, 1, 1, 0, -1], p = new Uint8Array(8);
  for (let go = true; go;) { go = false; for (const ph of [0, 1]) { const del = []; // Skelett nach Zhang-Suen
    for (const i of L) { let a = 0, s = 0; for (let k = 0; k < 8; k++) s += p[k] = M[i + nb[k]]; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++; if (s < 2 || s > 6 || a !== 1) continue;
      if (ph ? p[0] & p[2] & p[6] || p[0] & p[4] & p[6] : p[0] & p[2] & p[4] || p[2] & p[4] & p[6]) continue; del.push(i); }
    for (const i of del) M[i] = 0; if (del.length) { go = true; L = L.filter(i => M[i]); } } }
  const deg = i => { let s = 0; for (const o of nb) s += M[i + o]; return s; }, out = [];
  const walk = a => { const c = [a]; M[a] = 0; for (let i = a, dx = 0, dy = 0; ;) { let b = -1, bs = -9; for (let k = 0; k < 8; k++) if (M[i + nb[k]]) { const s = (ox[k] * dx + oy[k] * dy) / Math.hypot(ox[k], oy[k]); if (s > bs) { bs = s; b = i + nb[k]; } } if (b < 0) return c; M[b] = 0; c.push(b); i = b; const j = c[Math.max(0, c.length - 6)]; dx = i % w - j % w; dy = (i / w | 0) - (j / w | 0); } };
  const emit = c => { let len = 0, s = 0, wd = 0; c.forEach((i, k) => { s += H[i]; wd += D[i]; if (k) len += (i - c[k - 1]) % w && Math.abs(i - c[k - 1]) > 1 ? Math.SQRT2 * px : px; }); const width = 2 * wd / c.length * px;
    if (len < 6 || len < 3 * width || s / c.length < 1.1) return; const q = simplify(c.map(i => [i % w + .5, (i / w | 0) + .5]), 1.2); if (len / (q.length - 1) < 4) return; // zerzaust = Gestrüpp
    out.push({ p: q, h: s / c.length, w: width }); };
  for (const i of L) if (M[i] && deg(i) === 1) emit(walk(i)); for (const i of L) if (M[i]) emit(walk(i)); return out;
}
function simplify(p, e) { // Douglas-Peucker
  if (p.length < 3) return p; const a = p[0], b = p.at(-1), L = Math.hypot(b[0] - a[0], b[1] - a[1]); let m = 0, k = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = L < 1 ? Math.hypot(p[i][0] - a[0], p[i][1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / L; if (d > m) { m = d; k = i; } }
  return m <= e ? [a, b] : [...simplify(p.slice(0, k + 1), e).slice(0, -1), ...simplify(p.slice(k), e)];
}
export async function readTif(file) {
  const b = await fs.promises.readFile(file), t = await fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), im = await t.getImage(), [d] = await im.readRasters(), [ox, oy] = im.getOrigin(), [px] = im.getResolution();
  return { d, w: im.getWidth(), h: im.getHeight(), ox, oy, px, nd: im.getGDALNoData() };
}
/** Sperrmaske einer Kachel: LoD2-Dachflächen und OSM-Umrisse, je + 1 m */
export function buildingMask(r, g) {
  const m = new Uint8Array(g.w * g.h), keys = new Set(), pix = (x, z) => { const [e, n] = toUtm(...toLL(x, z, r.lon0)); return [(e - g.ox) / g.px, (g.oy - n) / g.px]; };
  for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) { const [x, z] = toXZ(...fromUtm(g.ox + g.w * g.px * a / 4, g.oy - g.h * g.px * b / 4), r.lon0); for (const dx of [-60, 60]) for (const dz of [-60, 60]) keys.add(ck(x + dx, z + dz)); }
  for (const k of keys) { const [ix, iz] = k.split('_').map(Number);
    for (const b of lod2Cell(r.id, ix, iz)?.b || []) for (const p of b.r) { const q = []; for (let i = 0; i < p.length; i += 3) q.push(...pix(p[i], p[i + 2])); fill(m, g.w, g.h, q); }
    for (const b of json(path.join(dirOf(r.id), 'osm', k + '.json'))?.b || []) { const q = []; for (let i = 0; i < b.p.length; i += 2) q.push(...pix(b.p[i], b.p[i + 1])); fill(m, g.w, g.h, q); } }
  const free = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) free[i] = m[i] ? 0 : 1; const d = edgeDist(free, g.w, g.h); for (let i = 0; i < m.length; i++) m[i] = d[i] <= 1 / g.px ? 1 : 0; return m;
}
async function convertTrees(r, t, file, near) {
  const g = await readTif(file), H = new Float32Array(g.w * g.h); for (let i = 0; i < H.length; i++) { const v = g.d[i]; H[i] = v > 0 && v < 70 ? v : 0; } g.d = null;
  const B = buildingMask(r, g), W = (x, y) => toXZ(...fromUtm(g.ox + x * g.px, g.oy - y * g.px), r.lon0), cells = new Map(), cell = (x, z) => { const k = ck(x, z); let c = cells.get(k); if (!c) cells.set(k, c = { t: [], hedges: [] }); return c; }; let nt = 0, nh = 0;
  for (const q of findTrees(H, g.w, g.h, B, g.px)) { const [x, z] = W(q.x, q.y); if (!near.has(bk(x, z))) continue; nt++; const o = [r2(x), r2(z), r1(q.h), r1(q.r)]; if (q.edge) o.push(t.key); cell(x, z).t.push(o); }
  for (const q of findHedges(H, g.w, g.h, B, g.px)) { const p = q.p.map(v => W(...v)), m = p[p.length >> 1]; if (!near.has(bk(...m))) continue; nh++; cell(...m).hedges.push({ p: p.flat().map(r2), h: r1(q.h), w: r1(q.w) }); }
  finish(r, t, cells, coverage(r, t, near)); return `${nt} Bäume, ${nh} Hecken`;
}

// ---------- DGM1 ----------
const MAXD = 24, grids = new Map(); let files = null, seenAt = 0; // 24 Kacheln ≈ 96 MB
function dgmFiles() {
  if (files && Date.now() - seenAt < 5000) return files; seenAt = Date.now(); const m = new Map();
  try { for (const f of fs.readdirSync(DGM)) { const k = /^dgm1_32_?(\d{3})_(\d{4})_1_(?:nw|by).*\.tif$/i.exec(f); if (k) { const key = k[1] * 10000 + +k[2], o = m.get(key); if (!o || f > o) m.set(key, f); } } } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return files = m;
}
function grid(k, f) { let g = grids.get(k); if (g) { grids.delete(k); grids.set(k, g); return g; } g = readTif(path.join(DGM, f)); grids.set(k, g); g.catch(() => grids.delete(k)); if (grids.size > MAXD) grids.delete(grids.keys().next().value); return g; }
/** Amtliche Geländehöhe (DHHN2016, m), bilinear; NaN ohne Abdeckung */
export async function officialHeights(lons, lats) {
  const n = lons.length, out = new Float32Array(n).fill(NaN), F = dgmFiles(); if (!F.size) return out;
  const E = new Float64Array(n).fill(NaN), N = new Float64Array(n), T = new Map(), P = [], key = (e, l) => Math.floor(e / 1000) * 10000 + Math.floor(l / 1000);
  for (let i = 0; i < n; i++) { if (!(lons[i] > 5.7 && lons[i] < 13.3 && lats[i] > 47.1 && lats[i] < 52.7)) continue; const p = toUtm(lons[i], lats[i]); E[i] = p[0]; N[i] = p[1];
    for (const a of [-.5, .5]) for (const b of [-.5, .5]) { const k = key(p[0] + a, p[1] + b); if (!T.has(k)) { T.set(k, null); const f = F.get(k); if (f) P.push(grid(k, f).then(g => T.set(k, g))); } } }
  await Promise.all(P);
  const at = (c, l) => { const g = T.get(key(c, l)); if (!g) return NaN; const x = Math.floor(c + .5 - g.ox), y = Math.floor(g.oy - l - .5); if (x < 0 || y < 0 || x >= g.w || y >= g.h) return NaN; const v = g.d[y * g.w + x]; return v === g.nd || !(v > -500 && v < 5000) ? NaN : v; }; // Pixel (c,l) hat seine Mitte bei +0,5
  for (let i = 0; i < n; i++) { if (E[i] !== E[i]) continue; const x = E[i] - .5, y = N[i] - .5, c = Math.floor(x), l = Math.floor(y), u = x - c, v = y - l; let s = 0, w = 0;
    for (let k = 0; k < 4; k++) { const a = k & 1, b = k >> 1, q = (a ? u : 1 - u) * (b ? v : 1 - v), z = at(c + a, l + b); if (z === z) { s += z * q; w += q; } } if (w > .25) out[i] = s / w; }
  return out;
}

// ---------- Ablauf ----------
/** Lädt und wandelt alles um; beliebig oft fortsetzbar. */
export async function fetchOfficial(id, { only, km, tiles, log = console.log } = {}) {
  const r = loadRoute(id), all = await plan(id, { only, km, tiles }), near = nearBlocks(r); let bytes = 0; const t0 = Date.now();
  for (const kind of ['lod2', 'trees', 'dgm']) { const L = all.filter(t => t.kind === kind), todo = L.filter(t => !t.done); if (!L.length) continue; log(`${kind}: ${L.length} Kacheln, ${todo.length} offen`); let i = L.length - todo.length;
    await pool(todo, 2, async t => {
      const f = kind === 'dgm' ? path.join(DGM, t.name) : path.join(RAW, kind, t.name), a = Date.now(), ok = await fetchFile(t.url, f), b = Date.now(), size = ok ? fs.statSync(f).size : 0; let msg = ok ? 'ok' : 'nicht vorhanden'; bytes += size;
      if (kind !== 'dgm') { if (ok) { msg = await (kind === 'lod2' ? convertLod2 : convertTrees)(r, t, f, near); fs.rmSync(f); } else put(doneFile(r, t), ''); }
      log(`${kind} ${++i}/${L.length} ${t.key} ${(size / 1e6).toFixed(1)} MB, Laden ${((b - a) / 1000).toFixed(1)} s, Umwandeln ${((Date.now() - b) / 1000).toFixed(1)} s: ${msg}`); }); }
  seenAt = 0; return { tiles: all.length, mb: +(bytes / 1e6).toFixed(1), s: +((Date.now() - t0) / 1000).toFixed(1) };
}
