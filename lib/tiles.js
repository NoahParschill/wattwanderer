// Lädt offene Geodaten-Kacheln (Höhen, Luftbild, Landbedeckung) mit Platten-Cache und tastet sie ab.
import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp'; import { fromUrl } from 'geotiff';
import { RAD } from './geo.js';
sharp.cache(false); sharp.concurrency(2);
export const ROOT = path.resolve(import.meta.dirname, '..'), CACHE = path.join(ROOT, 'data', 'cache');
const MW = 20037508.342789244;

let active = 0; const queue = [];
async function slot() { if (active >= 6) await new Promise(r => queue.push(r)); active++; }
const free = () => { active--; queue.shift()?.(); };
export async function download(url, file, { allowMissing = false } = {}) {
  if (fs.existsSync(file)) { const b = await fs.promises.readFile(file); return b.length ? b : null; }
  await slot();
  try {
    for (let t = 0; ; t++) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(40000), headers: { 'User-Agent': 'Radwelt/0.1 (private indoor cycling app)' } });
        if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); if (/xml|html/.test(r.headers.get('content-type') || '')) throw new Error('Keine Bilddaten: ' + b.toString('utf8', 0, 150)); await save(file, b); return b; }
        if (allowMissing && (r.status === 404 || r.status === 400 || r.status === 403)) { await save(file, Buffer.alloc(0)); return null; }
        throw new Error(`HTTP ${r.status} ${url}`);
      } catch (e) { if (t >= 3) throw e; await new Promise(r => setTimeout(r, 800 * 2 ** t)); }
    }
  } finally { free(); }
}
export async function save(file, b) { await fs.promises.mkdir(path.dirname(file), { recursive: true }); const t = file + '.' + process.pid + Math.random().toString(36).slice(2) + '.tmp'; await fs.promises.writeFile(t, b); await fs.promises.rename(t, file).catch(async e => { await fs.promises.rm(t, { force: true }); if (!fs.existsSync(file)) throw e; }); }

class LRU { constructor(n) { this.n = n; this.m = new Map(); } get(k, f) { let v = this.m.get(k); if (v) { this.m.delete(k); this.m.set(k, v); return v; } v = f(); this.m.set(k, v); v.catch?.(() => this.m.delete(k)); if (this.m.size > this.n) this.m.delete(this.m.keys().next().value); return v; } }
const decoded = new LRU(260);

const wms = (base, layer, srs = 'EPSG:3857') => (z, x, y) => { const s = 2 * MW / 2 ** z, a = -MW + x * s, b = MW - (y + 1) * s; return `${base}SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${layer}&STYLES=&SRS=${srs}&BBOX=${a},${b},${a + s},${b + s}&WIDTH=512&HEIGHT=512&FORMAT=image/jpeg`; };
export const SRC = {
  dem: { url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, px: 256, ext: 'png', max: 14 },
  nrw: { url: wms('https://www.wms.nrw.de/geobasis/wms_nw_dop?', 'nw_dop_rgb'), px: 512, ext: 'jpg', max: 19, box: [5.8, 50.3, 9.5, 52.6], by: 'Geobasis NRW (dl-de/zero-2-0)' },
  bayern: { url: wms('https://geoservices.bayern.de/od/wms/dop/v1/dop20?', 'by_dop20c'), px: 512, ext: 'jpg', max: 18, box: [8.9, 47.2, 13.9, 50.6], by: 'Bayerische Vermessungsverwaltung (CC BY 4.0)' },
  austria: { url: (z, x, y) => `https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/${z}/${y}/${x}.jpeg`, px: 256, ext: 'jpg', max: 18, box: [9.4, 46.3, 17.3, 49.1], by: 'basemap.at (CC BY 4.0)' },
  italia: { url: (z, x, y) => { const n = 2 ** z, lo = x => x / n * 360 - 180, la = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD; return `http://wms.pcn.minambiente.it/ogc?map=/ms_ogc/WMS_v1.3/raster/ortofoto_colore_12.map&SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=OI.ORTOIMMAGINI.2012.33&STYLES=&SRS=EPSG:4326&BBOX=${lo(x)},${la(y + 1)},${lo(x + 1)},${la(y)}&WIDTH=512&HEIGHT=512&FORMAT=image/jpeg`; }, px: 512, ext: 'jpg', max: 18, box: [12.2, 45.4, 13.95, 46.7], by: 'Geoportale Nazionale, MASE (Ortofoto 2012)' },
  s2: { url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`, px: 256, ext: 'jpg', max: 14, by: 'Sentinel-2 cloudless 2016 – EOX (CC BY 4.0)' },
};
function tile(src, z, x, y) {
  return decoded.get(`${src}/${z}/${x}/${y}`, async () => {
    const s = SRC[src], b = await download(s.url(z, x, y), path.join(CACHE, src, `${z}/${x}/${y}.${s.ext}`), { allowMissing: true });
    if (!b) return null;
    try { const { data, info } = await sharp(b).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }); return info.channels === 3 ? { d: data, n: info.width } : null; } catch { return null; }
  });
}
const mx = (lon, n) => (lon + 180) / 360 * n, my = (lat, n) => (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2 * n;
async function loadFor(src, z, lons, lats) { // Kacheln für alle Punkte vorladen
  const n = 2 ** z, T = new Map(), P = []; for (let i = 0; i < lons.length; i++) { const x = Math.floor(mx(lons[i], n)), y = Math.floor(my(lats[i], n)), k = x * 4194304 + y; if (!T.has(k)) { T.set(k, null); P.push(tile(src, z, x, y).then(t => T.set(k, t))); } }
  await Promise.all(P); return T;
}
/** Höhen in m an beliebigen Punkten, bilinear */
export async function demAt(lons, lats, z) {
  const n = 2 ** z * 256, T = new Map(), need = [];
  const want = (x, y) => { const k = (x >> 8) * 4194304 + (y >> 8); if (!T.has(k)) { T.set(k, null); need.push(tile('dem', z, x >> 8, y >> 8).then(t => T.set(k, t))); } };
  for (let i = 0; i < lons.length; i++) { const x = Math.floor(mx(lons[i], n) - .5), y = Math.floor(my(lats[i], n) - .5); want(x, y); want(x + 1, y + 1); want(x + 1, y); want(x, y + 1); }
  await Promise.all(need);
  const g = (x, y) => { const t = T.get((x >> 8) * 4194304 + (y >> 8)); if (!t) return 0; const o = ((y & 255) * 256 + (x & 255)) * 3; return t.d[o] * 256 + t.d[o + 1] + t.d[o + 2] / 256 - 32768; };
  const out = new Float32Array(lons.length);
  for (let i = 0; i < lons.length; i++) { const fx = mx(lons[i], n) - .5, fy = my(lats[i], n) - .5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y; out[i] = (g(x, y) * (1 - u) + g(x + 1, y) * u) * (1 - v) + (g(x, y + 1) * (1 - u) + g(x + 1, y + 1) * u) * v; }
  return out;
}
/** Luftbildfarben (RGB). Amtliche Quellen zuerst, Lücken füllt Sentinel-2. */
export async function photoAt(lons, lats, mpp) {
  const n = lons.length, out = new Uint8Array(n * 3), done = new Uint8Array(n), cl = Math.cos(lats[n >> 1] * RAD);
  let left = n; const used = new Set();
  const order = mpp < 6 ? ['nrw', 'bayern', 'austria', 'italia', 's2'] : ['s2'];
  for (const src of order) { if (!left) break; const s = SRC[src];
    if (s.box && !(lons[0] < s.box[2] && lons[n - 1] > s.box[0] && lats[0] > s.box[1] && lats[n - 1] < s.box[3])) continue;
    const z = Math.min(s.max, Math.max(1, Math.ceil(Math.log2(40075016 * cl / s.px / mpp) - .25)));
    let T; try { T = await loadFor(src, z, lons, lats); } catch (e) { console.warn('Luftbild', src, e.message); continue; }
    const N = 2 ** z;
    for (let i = 0; i < n; i++) { if (done[i]) continue; const fx = mx(lons[i], N), fy = my(lats[i], N), x = Math.floor(fx), y = Math.floor(fy), t = T.get(x * 4194304 + y); if (!t) continue;
      const o = (Math.min(t.n - 1, (fy - y) * t.n | 0) * t.n + Math.min(t.n - 1, (fx - x) * t.n | 0)) * 3, r = t.d[o], g = t.d[o + 1], b = t.d[o + 2];
      if (src !== 's2' && ((r > 251 && g > 251 && b > 251) || (r < 3 && g < 3 && b < 3 && src !== 'austria'))) continue; out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b; done[i] = 1; left--; used.add(src); }
  }
  return { rgb: out, used: [...used] };
}
// ESA WorldCover 2021 (10 m): Klassen 10 Wald,20 Busch,30 Wiese,40 Acker,50 Bebauung,60 Fels,70 Schnee,80 Wasser,90 Moor
const tiffs = new LRU(6), lcBlocks = new LRU(120);
const lcName = (la, lo) => `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
function lcBlock(la, lo, lv, bx, by) { // Blöcke 1024 px je Übersichtsstufe
  const nm = lcName(la, lo), f = path.join(CACHE, 'lc', `${nm}_${lv}_${bx}_${by}.png`);
  return lcBlocks.get(f, async () => {
    if (fs.existsSync(f)) return sharp(f).extractChannel(0).raw().toBuffer();
    const N = 36000 >> lv, d = Buffer.alloc(1024 * 1024);
    await slot();
    try {
      const t = await tiffs.get(nm, () => fromUrl(`https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${nm}_Map.tif`)).catch(() => null);
      if (t) { const im = await t.getImage(lv), x1 = Math.min(N, (bx + 1) * 1024), y1 = Math.min(N, (by + 1) * 1024), w = x1 - bx * 1024, h = y1 - by * 1024;
        const a = (await im.readRasters({ window: [bx * 1024, by * 1024, x1, y1], samples: [0] }))[0]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * 1024 + x] = a[y * w + x]; }
    } finally { free(); }
    await save(f, await sharp(d, { raw: { width: 1024, height: 1024, channels: 1 } }).png().toBuffer()); return d;
  });
}
export async function coverAt(lons, lats, mpp) {
  const lv = Math.max(0, Math.min(5, Math.floor(Math.log2(mpp / 8)))), N = 36000 >> lv, T = new Map(), P = [], key = new Int32Array(lons.length * 2), ks = [];
  for (let i = 0; i < lons.length; i++) { const la = Math.floor(lats[i] / 3) * 3, lo = Math.floor(lons[i] / 3) * 3, px = Math.min(N - 1, (lons[i] - lo) / 3 * N | 0), py = Math.min(N - 1, (la + 3 - lats[i]) / 3 * N | 0);
    const k = `${la},${lo},${px >> 10},${py >> 10}`; if (!T.has(k)) { T.set(k, null); P.push(lcBlock(la, lo, lv, px >> 10, py >> 10).then(b => T.set(k, b))); } ks.push(k); key[i * 2] = px & 1023; key[i * 2 + 1] = py & 1023; }
  await Promise.all(P); const out = new Uint8Array(lons.length); for (let i = 0; i < out.length; i++) out[i] = T.get(ks[i])[key[i * 2 + 1] * 1024 + key[i * 2]]; return out;
}
