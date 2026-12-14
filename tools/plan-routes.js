// Plant die mitgelieferten Strecken über brouter.de (freier Fahrrad-Router auf OSM-Basis) und speichert GPX.
import fs from 'node:fs';
import { writeGpx, dist } from '../lib/geo.js';
export async function route(pts, profile = 'trekking') {
  for (let t = 0; ; t++) {
    const r = await fetch(`https://brouter.de/brouter?lonlats=${pts.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)).join('|')}&profile=${profile}&alternativeidx=0&format=geojson`);
    const s = await r.text(); if (r.ok && s[0] === '{') { const f = JSON.parse(s).features[0]; return { line: f.geometry.coordinates, km: f.properties['track-length'] / 1000, up: +f.properties['filtered ascend'], msg: f.properties.messages }; }
    if (t > 3) throw new Error('BRouter: ' + s.slice(0, 200)); await new Promise(r => setTimeout(r, 4000 * (t + 1)));
  }
}
export async function long(pts, profile) { let line = [], km = 0, up = 0, msg = []; for (let i = 0; i + 1 < pts.length; i++) { const r = await route([pts[i], pts[i + 1]], profile); console.log(`  ${i}→${i + 1}: ${r.km.toFixed(1)} km (Luftlinie ${(dist(pts[i], pts[i + 1]) / 1000).toFixed(1)}), ${r.up} hm`); line.push(...(i ? r.line.slice(1) : r.line)); km += r.km; up += r.up; msg.push(...r.msg.slice(1)); } return { line, km, up, msg }; }
const A = [[11.5755, 48.1372], [11.6325, 48.1010], [11.7800, 47.9700], [11.8430, 47.9070], [12.0100, 47.8630], [12.1280, 47.8560], [12.2300, 47.8650], [12.3650, 47.8590], [12.3780, 47.8230], [12.4560, 47.7790], [12.6420, 47.8220], [12.6430, 47.8680], [12.8190, 47.8500], [12.9150, 47.7670], [13.0440, 47.8000],
  [13.1000, 47.6830], [13.1670, 47.5980], [13.1900, 47.4760], [13.2200, 47.4170], [13.2040, 47.3490], [13.1510, 47.3190], [13.1030, 47.2400], [13.1010, 47.1720], [13.1340, 47.1150], [13.1147, 47.0868]];
const B = [[13.1700, 46.9880], [13.2030, 46.9350], [13.3750, 46.8370], [13.4950, 46.7980], [13.8500, 46.6130], [13.7100, 46.5500], [13.5850, 46.5050], [13.3050, 46.5050], [13.3100, 46.4100], [13.1400, 46.3330], [13.1400, 46.2750], [13.2360, 46.0630], [13.3100, 45.9050], [13.3700, 45.7700], [13.3880, 45.6770]];
if (process.argv[2] === 'alpe-adria') {
  const a = await long(A), b = await long(B);
  fs.writeFileSync('data/gpx/alpe-adria.gpx', writeGpx('Alpe Adria: München – Grado', [a.line, b.line]));
  console.log('Teil 1', a.km.toFixed(0), 'km', a.up, 'hm | Teil 2', b.km.toFixed(0), 'km', b.up, 'hm');
}
