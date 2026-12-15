// Schneidet den Streckenkorridor aus OSM-Auszügen aus und erzeugt Objekt-Rohdaten je 1024-m-Zelle.
import fs from 'node:fs'; import path from 'node:path';
import { openPbf, scan } from './pbf.js'; import { toXZ } from './geo.js'; import { dirOf, near, loadRoute, profile, saveRoute, STEP } from './route.js';
export const CELL = 1024; const M = 256, RAD_M = 620;
const W = { motorway: 10.5, trunk: 9, primary: 8, secondary: 7, tertiary: 6, unclassified: 5, residential: 5.5, living_street: 5, service: 3.5, pedestrian: 5, track: 3, cycleway: 2.6, footway: 1.8, path: 1.4, bridleway: 2, steps: 2, motorway_link: 6, trunk_link: 6, primary_link: 5.5, secondary_link: 5, tertiary_link: 5, road: 5 };
const PAVED = /asphalt|concrete|paved|paving|sett|cobble|chipseal|metal|wood/;
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
export const surfaceOf = t => t.surface ? (/cobble|sett|unhewn/.test(t.surface) ? 'cobble' : /paving/.test(t.surface) ? 'paving' : PAVED.test(t.surface) ? 'asphalt' : /ground|dirt|earth|grass|mud|sand/.test(t.surface) ? 'ground' : 'gravel')
  : t.highway === 'track' ? (t.tracktype === 'grade1' ? 'asphalt' : 'gravel') : /path|bridleway/.test(t.highway) ? 'gravel' : 'asphalt';
// Pkw erlaubt? Die genaueste Angabe zählt (motorcar vor motor_vehicle vor vehicle vor access)
const carOk = t => /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)(_link)?$/.test(t.highway) && !/^(no|private|agricultural|forestry|delivery|permit|customers|emergency|bus|psv)/.test(t.motorcar ?? t.motor_vehicle ?? t.vehicle ?? t.access ?? 'yes') && !/^(driveway|parking_aisle|emergency_access)$/.test(t.service || '');
const roadW = t => Math.min(24, num(t.width) || (num(t.lanes) && /motorway|trunk|primary|secondary|tertiary/.test(t.highway) ? num(t.lanes) * 3.3 + .6 : W[t.highway]) || 3);

export async function extract(id, files, log = console.log) { // files: [{file, cc:'DE'|'AT'|'IT'}]
  const r = loadRoute(id), mask = new Set(), mk = (x, z) => Math.floor(x / M) * 1e6 + Math.floor(z / M), big = new Set(), bk = (x, z) => Math.floor(x / 8192) * 1e6 + Math.floor(z / 8192);
  for (let i = 0; i < r.n; i += 20) for (let a = -RAD_M; a <= RAD_M; a += M / 2) for (let b = -RAD_M; b <= RAD_M; b += M / 2) mask.add(mk(r.x[i] + a, r.z[i] + b));
  for (let i = 0; i < r.n; i += 100) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) big.add(bk(r.x[i] + a * 8192, r.z[i] + b * 8192));
  const cells = new Map(), cell = (x, z) => { const k = Math.floor(x / CELL) + '_' + Math.floor(z / CELL); let c = cells.get(k); if (!c) cells.set(k, c = { b: [], r: [], w: [], f: [], t: [], p: [], s: [], rail: [], pw: [], q: [] }); return c; };
  const q = P => P.flatMap(p => [+(p[0]).toFixed(1), +(p[1]).toFixed(1)]);
  const spread = (kind, P, o) => { const s = new Set(); for (let i = 1; i < P.length; i++) { const L = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]), m = Math.max(1, Math.ceil(L / 200)); for (let k = 0; k <= m; k++) { const t = k / m, x = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, z = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t; for (const dx of [-15, 15]) for (const dz of [-15, 15]) { const c = cell(x + dx, z + dz); if (!s.has(c)) { s.add(c); c[kind].push(o); } } } } };
  const places = [], seen = new Set(), ways = [], dests = [], ccAt = []; let stats = { ways: 0, buildings: 0, trees: 0, signs: 0 };
  for (const { file, cc } of files) {
    const N = new Map(), XZ = []; const pbf = openPbf(file), t0 = Date.now(); const signNodes = new Map();
    // Laden, Gastronomie oder Dienstleister mit Name: 1 Laden, 2 Gastronomie
    const shopOf = t => t.disused || !t.name ? 0 : /^(cafe|restaurant|bar|pub|fast_food|ice_cream|biergarten)$/.test(t.amenity || '') ? 2 : (t.shop && !/^(vacant|no)$/.test(t.shop)) || /^(pharmacy|bank)$/.test(t.amenity || '') ? 1 : 0;
    scan(pbf, {
      node(id, lo, la, t) {
        if (Math.abs(lo - r.lon0) > 6) return; const p = toXZ(lo, la, r.lon0);
        if (t?.place && t.name && /^(city|town|village|hamlet|suburb)$/.test(t.place) && big.has(bk(p[0], p[1]))) places.push({ x: p[0], z: p[1], name: t['name:de'] && cc !== 'IT' ? t['name:de'] : t.name, kind: t.place, cc });
        if (!mask.has(mk(p[0], p[1]))) return; N.set(id, p); if (!t || seen.has('n' + id)) return; seen.add('n' + id);
        const [x, z] = p, c = cell(x, z), pt = (k, o = {}) => c.p.push({ k, x: +x.toFixed(1), z: +z.toFixed(1), ...o }), hw = t.highway;
        if (t.natural === 'tree') { stats.trees++; c.t.push([+x.toFixed(1), +z.toFixed(1), num(t.height) || 0, t.leaf_type === 'needleleaved' ? 1 : 0]); }
        if (t.amenity === 'fuel') c.q.push({ x: +x.toFixed(1), z: +z.toFixed(1), n: (t.brand || t.name || '').slice(0, 24), t: 3 });
        const sh = shopOf(t); if (sh) c.q.push({ x: +x.toFixed(1), z: +z.toFixed(1), n: t.name.slice(0, 40), t: sh });
        const ts = t.traffic_sign || t['traffic_sign:forward'] || t['traffic_sign:backward'] || '';
        if (/city_limit|\b310\b|\b311\b|53[.:]17/.test(ts) || hw === 'city_limit') { stats.signs++; c.s.push({ k: 'town', x, z, name: t.name || t['city_limit:name'] || t['name:city_limit'] || null, dir: num(t.direction ?? t['traffic_sign:direction']), cc, src: 'osm' }); }
        if (t.information === 'guidepost' || hw === 'guidepost') { signNodes.set(id, { x, z }); c.s.push({ k: 'post', id, x, z, name: t.name || null, ele: num(t.ele), cc, src: 'osm' }); }
        if (hw === 'street_lamp') pt('lamp'); else if (hw === 'bus_stop') pt('bus', { name: t.name }); else if (t.amenity === 'bench') pt('bench', { dir: num(t.direction) }); else if (hw === 'traffic_signals') pt('signal');
        else if (t.power === 'tower') pt('tower', { h: num(t.height) || 28 }); else if (t.power === 'pole') pt('pole'); else if (t['generator:source'] === 'wind') pt('wind', { h: num(t['height:hub']) || 90 }); else if (t.historic === 'wayside_cross' || t.historic === 'wayside_shrine') pt(t.historic === 'wayside_cross' ? 'cross' : 'shrine');
        else if (t.amenity === 'fountain' || t.amenity === 'drinking_water') pt('fountain'); else if (t.barrier === 'bollard') pt('bollard');
      },
      way(wid, refs, tf) {
        let any = false; for (const a of refs) if (N.has(a)) { any = true; break; } if (!any) return; const key = 'w' + wid; if (seen.has(key)) return; seen.add(key);
        const t = tf(), P = []; for (const a of refs) { const p = N.get(a); if (p) P.push(p); } if (P.length < 2) return; stats.ways++;
        const closed = refs[0] === refs.at(-1) && P.length === refs.length;
        if ((t.building && t.building !== 'no') || t['building:part']) { if (!closed || P.length < 4) return; let x = 0, z = 0; for (const p of P) { x += p[0]; z += p[1]; } x /= P.length; z /= P.length; stats.buildings++; const sh = shopOf(t); if (sh) cell(x, z).q.push({ x: +x.toFixed(1), z: +z.toFixed(1), n: t.name.slice(0, 40), t: sh });
          cell(x, z).b.push({ p: q(P.slice(0, -1)), h: num(t.height), l: num(t['building:levels']), rl: num(t['roof:levels']), mh: num(t.min_height), rs: t['roof:shape'], c: t['building:colour'], rc: t['roof:colour'], k: t['building:part'] ? 'part' : t.building, name: t.name, am: t.amenity || t.tourism || t.man_made || t.historic, cc }); return; }
        if (t.highway && W[t.highway] && t.area !== 'yes') { const o = { p: q(P), w: +roadW(t).toFixed(1), s: surfaceOf(t), k: t.highway, b: t.bridge && t.bridge !== 'no' ? 1 : 0, t: t.tunnel && t.tunnel !== 'no' ? 1 : 0, c: t.bicycle === 'designated' || t.highway === 'cycleway' ? 1 : 0, i: wid, m: carOk(t) ? 1 : 0 }; if (/^(yes|1|true)$/.test(t.oneway) || /roundabout|circular/.test(t.junction || '') || /^motorway/.test(t.highway)) o.o = 1; else if (t.oneway === '-1') o.o = -1; ways.push(o); if (!o.t) spread('r', P, o);
          for (const d of ['destination', 'destination:forward', 'destination:backward']) if (t[d]) dests.push({ P: d.endsWith('backward') ? P.slice().reverse() : P, text: t[d], ref: t['destination:ref'] || t.ref || '', hw: t.highway, cc }); return; }
        if (t.waterway && !t.tunnel) { const w = num(t.width) || { river: 18, canal: 10, stream: 2.2, ditch: 1.2, drain: 1.5 }[t.waterway]; if (w) spread('w', P, { p: q(P), w }); return; }
        if (t.amenity === 'fuel' && closed) { let x = 0, z = 0; for (const p of P) { x += p[0]; z += p[1]; } x /= P.length; z /= P.length; cell(x, z).q.push({ x: +x.toFixed(1), z: +z.toFixed(1), n: (t.brand || t.name || '').slice(0, 24), t: 3 }); return; }
        if (t.natural === 'water' && closed) { spread('w', P, { p: q(P), a: 1 }); return; }
        if (t.railway && /^(rail|light_rail|tram|narrow_gauge)$/.test(t.railway) && !(t.tunnel === 'yes')) { spread('rail', P, { p: q(P), b: t.bridge ? 1 : 0 }); return; }
        if (t.natural === 'tree_row') { for (let i = 1; i < P.length; i++) { const L = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]), m = Math.max(1, Math.round(L / 8)); for (let k = 0; k < m; k++) { const x = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * k / m, z = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k / m; cell(x, z).t.push([+x.toFixed(1), +z.toFixed(1), num(t.height) || 0, t.leaf_type === 'needleleaved' ? 1 : 0]); } } return; }
        if (/^(fence|wall|hedge|retaining_wall|guard_rail|city_wall)$/.test(t.barrier)) { let x = P[P.length >> 1]; cell(x[0], x[1]).f.push({ p: q(P), k: t.barrier, h: num(t.height) }); return; }
        if (t.power === 'line') { let x = P[0]; for (let i = 1; i < P.length; i++) cell((P[i][0] + P[i - 1][0]) / 2, (P[i][1] + P[i - 1][1]) / 2).pw.push(q([P[i - 1], P[i]])); }
      },
      relation(rid, mf, tf) { const ms = mf(); let hit = null; for (const m of ms) if (m.type === 0 && (m.role === 'sign' || m.role === 'intersection') && N.has(m.id)) { if (!hit || m.role === 'sign') hit = { id: m.id, p: N.get(m.id), role: m.role }; } if (!hit) return; const t = tf(); if (t.type !== 'destination_sign' || !t.destination || seen.has('r' + rid)) return; seen.add('r' + rid);
        const to = ms.find(m => m.role === 'to' && m.type === 0 && N.has(m.id)); cell(hit.p[0], hit.p[1]).s.push({ k: 'dest', id: hit.id, x: hit.p[0], z: hit.p[1], name: t.destination, km: t.distance || null, time: t.time || null, bg: t['colour:back'] || null, fg: t['colour:text'] || null, to: to ? N.get(to.id) : null, cc, src: 'osm' }); }
    }, p => log(`OSM ${cc} ${Math.round(p * 100)} %`));
    pbf.close(); log(`${path.basename(file)} fertig in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${N.size} Knoten`);
  }
  annotate(r, ways); placeSigns(r, cells, places, dests);
  const d = path.join(dirOf(id), 'osm'); await fs.promises.rm(d, { recursive: true, force: true }); await fs.promises.mkdir(d, { recursive: true });
  for (const [k, c] of cells) await fs.promises.writeFile(path.join(d, k + '.json'), JSON.stringify(c, (key, v) => typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(2) : v));
  delete r.grid; delete r.flag; r.osm = true; profile(r); await saveRoute(r); log('Zellen ' + cells.size + ' ' + JSON.stringify(stats) + ` | Brücken ${r.bridges.length}, Tunnel ${r.tunnels.length}, Orte ${r.places.length}`);
}
/** ordnet der Strecke Wege zu: Breite, Belag, Brücke, Tunnel */
function annotate(r, ways) {
  const best = new Float32Array(r.n).fill(99), at = new Int32Array(r.n).fill(-1);
  ways.forEach((w, wi) => { for (let i = 0; i + 3 < w.p.length; i += 2) { const ax = w.p[i], az = w.p[i + 1], dx = w.p[i + 2] - ax, dz = w.p[i + 3] - az, L = Math.hypot(dx, dz); if (!L) continue;
    const s = new Set(); for (let t = 0; t <= L + 6; t += 6) { const u = Math.min(1, t / L), k = near(r, ax + dx * u, az + dz * u, 14); if (k) for (let j = Math.max(0, k[2] - 1); j <= Math.min(r.n - 1, k[2] + 1); j++) s.add(j); }
    for (const j of s) { const u = Math.max(0, Math.min(1, ((r.x[j] - ax) * dx + (r.z[j] - az) * dz) / L / L)), d = Math.hypot(ax + dx * u - r.x[j], az + dz * u - r.z[j]), a = Math.max(0, j - 1), b = Math.min(r.n - 1, j + 1), rx = r.x[b] - r.x[a], rz = r.z[b] - r.z[a], al = Math.abs(rx * dx + rz * dz) / (Math.hypot(rx, rz) || 1) / L, c = d + (1 - al) * 12; if (c < best[j]) { best[j] = c; at[j] = wi; } } } });
  const run = f => { const o = []; let s = -1; for (let i = 0; i <= r.n; i++) { const v = i < r.n && at[i] >= 0 && best[i] < 9 && f(ways[at[i]]); if (v && s < 0) s = i; if (!v && s >= 0) { o.push([s, i - 1]); s = -1; } } return o.reduce((a, b) => { if (a.length && b[0] - a.at(-1)[1] < 3) a.at(-1)[1] = b[1]; else a.push(b); return a; }, []); };
  r.bridges = run(w => w.b && !w.t); r.tunnels = run(w => w.t).filter(t => t[1] > t[0]); r.surf = []; let last = '';
  for (let i = 0; i < r.n; i++) { const w = at[i] >= 0 && best[i] < 9 ? ways[at[i]] : null, v = w ? [Math.max(2, w.w), w.s, w.k] : [2.6, 'asphalt', 'cycleway'], k = v.join(); if (k !== last) { if (r.surf.length && i - r.surf.at(-1)[0] < 3) r.surf.pop(); r.surf.push([i, ...v]); last = k; } }
}
/** Orte entlang der Strecke + Ortstafeln: echte OSM-Tafeln, fehlende Namen ergänzt, sonst am Ortsrand erzeugt */
function placeSigns(r, cells, places, dests) {
  const reach = { city: 5000, town: 2200, village: 900, hamlet: 350, suburb: 900 }, rank = { city: 4, town: 3, village: 2, hamlet: 1, suburb: 1 }, uniq = []; for (const p of places) if (!uniq.some(q => q.name === p.name && Math.hypot(q.x - p.x, q.z - p.z) < 500)) uniq.push(p);
  // dichte Bebauung je 128 m für Ortsränder
  const dens = new Map(), dk = (x, z) => Math.floor(x / 128) * 1e6 + Math.floor(z / 128); for (const c of cells.values()) for (const b of c.b) { const k = dk(b.p[0], b.p[1]); dens.set(k, (dens.get(k) || 0) + 1); }
  const built = (x, z) => { let s = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += dens.get(dk(x + a * 128, z + b * 128)) || 0; return s; };
  const sc = p => i => Math.hypot(p.x - r.x[i], p.z - r.z[i]) / reach[p.kind];
  const placeAt = (x, z, lim = 1) => { let b = null, bs = lim; for (const p of uniq) { if (p.kind === 'suburb') continue; const s = Math.hypot(p.x - x, p.z - z) / reach[p.kind]; if (s < bs) { bs = s; b = p; } } return b; };
  const all = []; for (const c of cells.values()) for (const s of c.s) if (s.k === 'town') all.push([c, s]);
  for (const [c, s] of all) { if (!s.name) { const p = placeAt(s.x, s.z, 1.4); if (p) { s.name = p.name; s.guess = 1; } } const n = near(r, s.x, s.z, 40); if (n) { s.i = n[2]; } }
  r.places = []; let cur = null, cool = 0;
  for (let i = 0; i < r.n; i += 5) { if (cool > 0) { cool--; } const p = built(r.x[i], r.z[i]) >= 6 ? placeAt(r.x[i], r.z[i]) : null; if (p && p !== cur && !cool) { if (r.places.at(-1)?.name !== p.name) { const a = Math.max(0, i - 1), b = Math.min(r.n - 1, i + 1), dx = r.x[b] - r.x[a], dz = r.z[b] - r.z[a], L = Math.hypot(dx, dz) || 1; r.places.push({ i, name: p.name, kind: p.kind, cc: p.cc }); } cur = p; cool = 12; } }
  // Wegweiser an Straßen mit hinterlegten Zielen
  for (const d of dests) { const p = d.P[0], n = near(r, p[0], p[1], 60); if (!n) continue; const c = cells.get(Math.floor(p[0] / CELL) + '_' + Math.floor(p[1] / CELL)); if (!c || c.s.some(s => s.name === d.text && Math.hypot(s.x - p[0], s.z - p[1]) < 60)) continue; c.s.push({ k: 'road', x: p[0], z: p[1], to: d.P[1], name: d.text, ref: d.ref, hw: d.hw, cc: d.cc, src: 'osm' }); }
  // Echte, kartierte Wegweiser-Pfosten an der Strecke ohne hinterlegten Text: nächste Orte mit berechneter Entfernung
  const main = r.places.filter(p => rank[p.kind] >= 2); for (const c of cells.values()) { const withText = new Set(c.s.filter(s => s.k === 'dest').map(s => s.id)); for (const s of c.s) { if (s.k !== 'post' || withText.has(s.id)) continue; const n = near(r, s.x, s.z, 14); if (!n) continue; const i = n[2], nx = main.filter(p => p.i > i + 60).filter((p, k) => k === 0 || rank[p.kind] >= 3).slice(0, 2); if (!nx.length) continue; Object.assign(s, { k: 'route', i, rows: nx.map(p => [p.name, +((p.i - i) * STEP / 1000).toFixed(1)]), src: 'osm-pfosten' }); } }
}
