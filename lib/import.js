// GPX-Import: Geometrie sofort fahrbar, danach OSM-Korridor der passenden Geofabrik-Auszüge.
import fs from 'node:fs'; import path from 'node:path'; import { ROOT, download } from './tiles.js'; import { buildGeometry, loadRoute, saveRoute, dirOf } from './route.js'; import { toLL } from './geo.js'; import { extract } from './osm.js';
export const jobs = {}; const RAW = path.join(ROOT, 'data', 'raw', 'osm');
const inPoly = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
/** kleinste Geofabrik-Auszüge, die die Strecke abdecken */
export async function pickExtracts(r) {
  const j = JSON.parse(await download('https://download.geofabrik.de/index-v1.json', path.join(ROOT, 'data', 'cache', 'geofabrik-index.json')));
  const F = j.features.filter(f => f.properties.urls?.pbf && f.geometry).map(f => { const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; let a = 0; for (const p of polys) for (let i = 0, R = p[0]; i + 1 < R.length; i++) a += R[i][0] * R[i + 1][1] - R[i + 1][0] * R[i][1]; return { p: f.properties, polys, a: Math.abs(a) }; }).sort((a, b) => a.a - b.a);
  const out = new Map(), cc = {}; for (const f of F) cc[f.p.id] = f; const country = f => { let x = f; while (x) { const c = x.p['iso3166-1:alpha2']; if (c) return c[0]; x = cc[x.p.parent]; } return 'DE'; };
  for (let i = 0; i < r.n; i += 150) { const [lo, la] = toLL(r.x[i], r.z[i], r.lon0); const f = F.find(f => f.polys.some(P => inPoly(lo, la, P[0]))); if (f) out.set(f.p.id, f); }
  return [...out.values()].map(f => ({ url: f.p.urls.pbf, file: path.join(RAW, path.basename(f.p.urls.pbf).replace('-latest', '')), cc: country(f), name: f.p.name }));
}
async function bigDownload(url, file, on) { if (fs.existsSync(file)) return; await fs.promises.mkdir(path.dirname(file), { recursive: true }); const part = file + '.part', r = await fetch(url); if (!r.ok) throw new Error('Kartendownload: HTTP ' + r.status); const tot = +r.headers.get('content-length'); let n = 0; const w = fs.createWriteStream(part); for await (const c of r.body) { n += c.length; if (!w.write(c)) await new Promise(y => w.once('drain', y)); on(n / tot); } await new Promise((y, x) => w.end(e => e ? x(e) : y())); if (tot && n !== tot) throw new Error('Kartendownload abgebrochen'); await fs.promises.rename(part, file); }
export async function importRoute(gpx, name) {
  const base = (name || /<name>\s*(?:<!\[CDATA\[)?([^<\]]+)/.exec(gpx)?.[1] || 'strecke').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'strecke'; let id = base, k = 2; while (fs.existsSync(dirOf(id))) id = base + '-' + k++;
  const job = jobs[id] = { id, name: name || base, text: 'Höhenprofil wird berechnet', p: 0, done: false }; const r = await buildGeometry(id, gpx, { name }); job.name = r.name; job.ready = true;
  (async () => { try { job.text = 'Passende Karte wird gesucht'; const ex = await pickExtracts(r); for (const e of ex) await bigDownload(e.url, e.file, p => { job.text = `Karte „${e.name}“ wird geladen`; job.p = p; }); job.text = 'Häuser, Wege und Schilder werden ausgelesen'; await extract(id, ex, t => { const m = /(\d+) %/.exec(t); if (m) job.p = m[1] / 100; }); for (const d of ['t', 'o']) await fs.promises.rm(path.join(dirOf(id), d), { recursive: true, force: true }); job.text = 'Fertig'; job.p = 1; } catch (e) { job.error = e.message; } job.done = true; })();
  return { id, name: r.name, km: r.km, up: r.up };
}
