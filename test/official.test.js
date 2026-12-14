// Läuft ohne Netz: Geometrie, Baumerkennung; vorhandene Daten der Strecke 'test' werden zusätzlich geprüft.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { parseBuilding, readGml, kindOf, toUtm, fromUtm, findTrees, findHedges, tilesNear, officialHeights, lod2Cell, treeCell } from '../lib/official.js';
import { toXZ, toLL } from '../lib/geo.js'; import { dirOf } from '../lib/route.js';

const poly = (kind, ...rings) => `<bldg:boundedBy><bldg:${kind}Surface gml:id="x"><gml:Polygon>${rings.map((r, i) => { const t = i ? 'interior' : 'exterior'; return `<gml:${t}><gml:LinearRing><gml:posList>${[...r, r[0]].flat().join(' ')}</gml:posList></gml:LinearRing></gml:${t}>`; }).join('')}</gml:Polygon></bldg:${kind}Surface></bldg:boundedBy>`;
const E = 356000, N = 5646000, P = (x, y, z) => [E + x, N + y, 30 + z];
/** Quader 10×8×5 m, außen gegen den Uhrzeigersinn */
function box(flip, hole) {
  const a = [P(0, 0, 0), P(10, 0, 0), P(10, 8, 0), P(0, 8, 0)], b = a.map(p => [p[0], p[1], 35]), f = r => flip ? r.slice().reverse() : r;
  const walls = a.map((p, i) => { const j = (i + 1) % 4; return poly('Wall', f([p, a[j], b[j], b[i]])); }), h = hole ? [f([P(3, 3, 5), P(3, 5, 5), P(5, 5, 5), P(5, 3, 5)])] : [];
  return `<bldg:Building gml:id="B1"><bldg:function>31001_2463</bldg:function><bldg:roofType>1000</bldg:roofType>${poly('Ground', f(a.slice().reverse()))}${walls.join('')}${poly('Roof', f(b), ...h)}</bldg:Building>`;
}
const normal = p => { let x = 0, y = 0, z = 0; for (let i = 3; i + 5 < p.length; i += 3) { const a = [p[i] - p[0], p[i + 1] - p[1], p[i + 2] - p[2]], b = [p[i + 3] - p[0], p[i + 4] - p[1], p[i + 5] - p[2]]; x += a[1] * b[2] - a[2] * b[1]; y += a[2] * b[0] - a[0] * b[2]; z += a[0] * b[1] - a[1] * b[0]; } return [x / 2, y / 2, z / 2]; };

test('Gebäude: Maße, Nutzung, Flächen zeigen nach außen – auch bei falsch orientierter Quelle', () => {
  for (const flip of [false, true]) {
    const b = parseBuilding(box(flip), 6.95); assert.equal(b.y, 30); assert.equal(b.h, 5); assert.equal(b.k, 'garage'); assert.equal(b.rt, 1000); assert.equal(b.w.length, 4); assert.equal(b.r.length, 1);
    const n = normal(b.r[0]); assert.ok(n[1] > 79 && n[1] < 81, 'Dachnormale oben: ' + n);
    for (const w of b.w) { const m = normal(w); let x = 0, z = 0; for (let i = 0; i < 12; i += 3) { x += w[i] / 4; z += w[i + 2] / 4; } assert.ok(m[0] * (x - b.c[0]) + m[2] * (z - b.c[1]) > 0, 'Wand zeigt nach innen'); }
  }
});
test('Dach mit Loch wird lückenlos trianguliert', () => { const b = parseBuilding(box(false, true), 6.95), A = b.r.reduce((s, p) => s + normal(p)[1], 0); assert.ok(b.r.length > 4); assert.ok(Math.abs(A - 76) < .5, 'Fläche ' + A); });
test('GML wird über Blockgrenzen hinweg gelesen, mit und ohne Namensraum', async () => {
  const f = path.join(os.tmpdir(), `radwelt-${process.pid}.gml`); fs.writeFileSync(f, '<CityModel>' + Array.from({ length: 1500 }, (_, i) => { const t = i % 2 ? 'core:cityObjectMember' : 'cityObjectMember'; return `<${t}>${box(false)}</${t}>`; }).join('\n') + '</CityModel>');
  try { assert.ok(fs.statSync(f).size > 2 << 20); let n = 0; await readGml(f, 6.95, () => n++); assert.equal(n, 1500); } finally { fs.rmSync(f); }
});
test('Nutzungsarten', () => { assert.equal(kindOf('31001_3041'), 'church'); assert.equal(kindOf('31001_1000'), 'residential'); assert.equal(kindOf('31001_2000'), 'building'); assert.equal(kindOf(''), 'building'); });
test('UTM hin und zurück; Kachelwahl', () => {
  const [lo, la] = fromUtm(356500, 5646500), [e, n] = toUtm(lo, la); assert.ok(Math.hypot(e - 356500, n - 5646500) < .001); const [x, z] = toXZ(lo, la, 6.95), r = { n: 1, step: 6, lon0: 6.95, x: [x], z: [z] };
  assert.deepEqual(tilesNear(r, 400, 1), ['356_5646']); assert.equal(tilesNear(r, 501, 1).length, 5); assert.deepEqual(tilesNear(r, 400, 2), ['356_5646']);
});
test('Bäume und Hecken im künstlichen nDOM', () => {
  const w = 200, H = new Float32Array(w * w), B = new Uint8Array(w * w), T = [[50, 50, 12, 4], [120, 60, 8, 2.5], [150, 150, 18, 5]]; let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) for (const [a, b, h, r] of T) { const d = Math.hypot(x - a, y - b) / 2 / r; if (d < 1) H[y * w + x] = h * (1 - .6 * d * d) + rnd() * .6; }
  for (let y = 90; y < 94; y++) for (let x = 20; x < 80; x++) H[y * w + x] = 1.8; for (let y = 120; y < 160; y++) for (let x = 20; x < 60; x++) H[y * w + x] = 6; // Hecke; glattes Dach
  const t = findTrees(H, w, w, B), h = findHedges(H, w, w, B); assert.equal(t.length, 3);
  for (const [a, b, hh, r] of T) { const q = t.find(q => Math.hypot(q.x - a, q.y - b) < 2); assert.ok(q, 'Baum fehlt'); assert.ok(Math.abs(q.h - hh) < 1); assert.ok(Math.abs(q.r - r) < 1); }
  assert.equal(h.length, 1); assert.ok(Math.abs(h[0].h - 1.8) < .1); assert.ok(Math.hypot(h[0].p[0][0] - h[0].p.at(-1)[0], h[0].p[0][1] - h[0].p.at(-1)[1]) > 50);
});
test('Höhen außerhalb der Abdeckung sind NaN', async () => { const h = await officialHeights([12.7, 6.0], [47.9, 10]); assert.ok(Number.isNaN(h[0]) && Number.isNaN(h[1])); });

const dir = path.join(dirOf('test'), 'lod2'), have = fs.existsSync(dir) && fs.existsSync(path.join(dirOf('test'), 'trees'));
test('Strecke test: Gebäude liegen auf dem DGM, Bäume nicht in Gebäuden', { skip: !have && 'keine Daten' }, async () => {
  const r = JSON.parse(fs.readFileSync(path.join(dirOf('test'), 'route.json'))), ix = Math.floor(r.x[0] / 1024), iz = Math.floor(r.z[0] / 1024), L = lod2Cell('test', ix, iz), T = treeCell('test', ix, iz);
  assert.ok(L.b.length > 100 && T.t.length > 100 && T.covered); assert.equal(L.cov.length, 16); assert.equal(lod2Cell('test', 9999, 0), null);
  const ll = L.b.map(b => toLL(b.r[0][0], b.r[0][2], r.lon0)), h = await officialHeights(ll.map(p => p[0]), ll.map(p => p[1])), d = L.b.map((b, i) => Math.abs(b.y - h[i])).filter(v => v === v).sort((a, b) => a - b);
  assert.ok(d.length > 100 && d[d.length >> 1] < .5, 'Median ' + d[d.length >> 1]);
  const inside = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 3; i < p.length; j = i, i += 3) if ((p[i + 2] > z) !== (p[j + 2] > z) && x < (p[j] - p[i]) * (z - p[i + 2]) / (p[j + 2] - p[i + 2]) + p[i]) c = !c; return c; };
  let hit = 0; for (const t of T.t) if (L.b.some(b => b.r.some(p => Math.abs(p[0] - t[0]) < 80 && Math.abs(p[2] - t[1]) < 80 && inside(t[0], t[1], p)))) hit++; assert.ok(hit < T.t.length * .02, hit + ' Bäume in Gebäuden');
});
