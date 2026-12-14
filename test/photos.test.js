import test from 'node:test'; import assert from 'node:assert/strict';
import * as P from '../lib/photos.js';
const near = (a, b, e = .05) => assert.ok(Math.abs(a - b) <= e, `${a} ≉ ${b}`), { K } = P;
const pin = (az = 0, o = {}) => P.makeCam({ w: 800, h: 600, f: .8, az, H: 1.5, ...o });

test('Drehung nach OpenSfM ergibt Mapillarys Himmelsrichtung (echte Werte)', () => {
  for (const [rotation, az] of [[[1.3614160498006, -.59651724718019, .49625807003], 41.1713], [[.66816164540147, -1.8111702013665, 1.8111702013665], 139.5008], [[1.3919397981668, -.62550748575374, .70625981360373], 49.3388], [[.86716080551279, 1.8872965852312, -1.565689379841], 229.3936]]) near(P.makeCam({ w: 4, h: 3, rotation }).az, az, .01);
});
test('ray und project sind zueinander invers', () => {
  for (const c of [pin(123, { k1: .03, k2: -.05 }), pin(10, { type: 'fisheye', k1: -.02 }), P.makeCam({ type: 'spherical', w: 2, h: 1, az: 77 }), P.makeCam({ w: 1600, h: 900, f: .6, rotation: [1.39, -.62, .7] })]) for (const [u, v] of [[.5, .5], [.2, .7], [.85, .3]]) { const q = P.project(c, P.ray(c, u, v)); near(q[0], u, 1e-3); near(q[1], v, 1e-3); }
});
test('Bodenkontakt und Höhe', () => {
  const c = pin(90), q = P.project(c, [10, 0, -1.5]), g = P.groundHit(c, ...q); near(g.d, 10); near(g.dx, 10); near(g.dz, 0);
  const t = P.project(c, [10, 0, 3.5]); near(P.heightAt(c, ...t, 10), 5); assert.equal(P.groundHit(c, .5, .3), null);
  const n = P.groundHit(pin(0), ...P.project(pin(0), [0, 8, -1.5])); near(n.dz, -8); // Nord = -z
});
test('Panorama: Bildmitte zeigt in Blickrichtung', () => { const c = P.makeCam({ type: 'spherical', w: 2, h: 1, az: 90 }); near(P.ray(c, .5, .5)[0], 1, 1e-6); near(P.bearing(c, .75, .5), 180, 1e-6); assert.equal(c.H, 2.2); });
test('MVT-Umriss einer echten Mapillary-Antwort', () => {
  const r = P.decodeMvt('GjZ4AgoGbXB5LW9yKIAgEicIARgDIiEJ+hiGJGoIBAQHJgQAfAMQCwEBBREFCwkRBwEHAl8EAw8='); assert.equal(r.length, 1); const b = P.bboxOf(r); assert.ok(b[0] > .3 && b[2] < .5 && b[1] > .5 && b[3] < .7); assert.throws(() => P.decodeMvt('GjZ4AgoG'));
});
test('Flächen füllen: gerade-ungerade mit Loch', () => { const m = P.fillRings(new Uint8Array(100), 10, 10, [[[0, 0], [1, 0], [1, 1], [0, 1]], [[.3, .3], [.7, .3], [.7, .7], [.3, .7]]], 5); assert.equal(m.filter(v => v === 5).length, 84); assert.equal(m[55], 0); });
test('Klassen', () => { for (const [v, k] of [['construction--structure--building', K.building], ['nature--vegetation', K.veg], ['construction--flat--road', K.paved], ['construction--barrier--fence', K.fence], ['object--support--utility-pole', K.pole], ['object--traffic-sign--front', K.sign], ['object--vehicle--car', K.other], ['nature--terrain', K.terrain], ['void--unlabeled', K.none]]) assert.equal(P.classOf(v), k, v); });

const scene = (c, w, h, f) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = f(P.ray(c, (x + .5) / w, (y + .5) / h)); return m; };
const flat = (n, c) => Buffer.from(Array.from({ length: n * 3 }, (_, i) => c[i % 3]));
test('Wand quer vor der Kamera wird Fassade in richtiger Entfernung und Farbe', () => {
  const c = pin(0), w = 400, h = 300, m = scene(c, w, h, ([e, n, o]) => { const z = 1.5 + o * 12 / n; return o < 0 && -1.5 / o * n < 12 ? K.paved : z < 7 ? K.building : K.sky; });
  const r = P.analyse(c, m, flat(w * h, [200, 150, 90]), w, h, 100, 50); assert.ok(r.facades.length >= 3); for (const f of r.facades) { near(f[1], 38, .6); assert.deepEqual(f.slice(2, 5), [200, 150, 90]); }
});
test('einzelner Baum: Standort und Höhe', () => {
  const c = pin(0), w = 400, h = 300, m = scene(c, w, h, ([e, n, o]) => { const t = 15 / n, x = e * t, z = 1.5 + o * t; if (Math.hypot(x, z - 6) < 2.5 || Math.abs(x) < .25 && z > 0 && z < 6) return K.veg; return o < 0 ? K.terrain : K.sky; });
  const r = P.analyse(c, m, flat(w * h, [60, 110, 50]), w, h, 0, 0); assert.equal(r.trees.length, 1); near(r.trees[0][0], 0, .5); near(r.trees[0][1], -15, .9); near(r.trees[0][2], 8.5, .7);
});
test('Gipfel trennen', () => { const top = [9, 5, 2, 5, 9, 5, 3, 6, 9, -1, -1, 4, 4]; assert.deepEqual(P.splitPeaks(top, 3).map(p => p[2]), [2, 6, 11]); assert.equal(P.splitPeaks([5, 4, 5, 4, 5], 3).length, 1); });
test('Linien trennen an Tiefensprüngen', () => { const p = Array.from({ length: 20 }, (_, i) => ({ x: i, dx: i, dz: i < 10 ? 0 : 9 })); assert.equal(P.chain(p).length, 2); });
test('Blickrichtung: Straße geradeaus passt, quer nicht', () => {
  const w = 400, h = 300, c = pin(0), m = scene(c, w, h, ([e, n, o]) => o < 0 ? Math.abs(e * -1.5 / o) < 2 ? K.paved : K.building : K.sky); const pts = az => [6, 10, 14, 18].map(d => [Math.sin(az) * d, -Math.cos(az) * d]);
  assert.equal(P.roadFit(c, m, w, h, pts(0)), 1); assert.ok(P.roadFit(c, m, w, h, pts(.35)) < .5); assert.equal(P.roadFit(c, m, w, h, pts(Math.PI)), null);
});
test('Einschneiden aus Fotos', () => {
  const S = [10, -20], b = (x, z) => ({ x, z, b: (Math.atan2(S[0] - x, z - S[1]) * 180 / Math.PI + 360) % 360 }); const t = P.triangulate([b(0, 0), b(3, -10), b(-4, 4)]); near(t.x, 10, 1e-6); near(t.z, -20, 1e-6); near(t.err, 0, 1e-6);
  assert.equal(P.triangulate([b(0, 0)]), null); assert.equal(P.triangulate([b(0, 0), b(1, -2)]), null, 'zu spitzer Schnitt'); assert.equal(P.triangulate([b(0, 0), { x: 3, z: 0, b: 200 }]), null, 'hinter der Kamera');
});
test('Blickausschnitt aus Panorama', () => { const W = 360, H = 180, rgb = Buffer.alloc(W * H * 3); for (let i = 0; i < W * H; i++) rgb[i * 3] = (i % W) / 2; const c = P.makeCam({ type: 'spherical', w: 2, h: 1, az: 0 }), o = P.viewCrop(c, rgb, W, H, 90, 48, 30); near(o[(15 * 48 + 24) * 3], 135, 2); });
test('Entzerrung bildet Ecken ab', () => { const q = [[1, 2], [9, 1], [10, 8], [2, 6]], f = P.homography(q); [[0, 0], [1, 0], [1, 1], [0, 1]].forEach((p, i) => { const r = f(...p); near(r[0], q[i][0], 1e-9); near(r[1], q[i][1], 1e-9); }); assert.deepEqual(P.quadOf([[5, 1], [1, 2], [9, 1], [10, 8], [2, 6]]), q); });
test('Ortsnamen: unscharf, aber keine Verwechslung', () => {
  const N = ['Bad Hofgastein', 'Kufstein', 'St. Veit', 'Au', 'Werfen', 'Golling', 'Staudach'].map(name => ({ name }));
  assert.equal(P.matchName('Bad Hofqastein', N).name, 'Bad Hofgastein'); assert.equal(P.matchName('Sankt Veit', N).name, 'St. Veit'); assert.equal(P.matchName('Kufsteiner', N), null); assert.equal(P.matchName('Rosenheimer', [{ name: 'Rosenheim' }]), null); assert.equal(P.matchName('Au', N), null); assert.equal(P.matchName('Parkplatz', [{ name: 'Parkplatz' }]), null);
  assert.equal(P.matchName('Altenbura', [{ name: 'Altenburg' }, { name: 'Altenbure' }]), null, 'mehrdeutig');
});
const ocr = s => [{ words: s.split(' ').map(t => ({ t, c: 92 })) }];
test('Schildzeilen und Art', () => {
  const N = [{ name: 'Villach' }, { name: 'Kufstein' }], r = P.readLines(ocr('Villach 9 km'), N); assert.equal(r[0].name, 'Villach'); assert.equal(r[0].km, '9'); assert.equal(P.readLines(ocr('Kufstein Straße'), N).length, 0); assert.equal(P.readLines([{ words: [{ t: 'Kufstein', c: 30 }] }], N).length, 0);
  const y = { bgName: 'yellow', fgName: 'black' }, w = { bgName: 'white', frame: 'blue', fgName: 'black' }, one = P.readLines(ocr('Kufstein'), N); assert.equal(P.signKind(one, y, 1.5, 'DE', true), 'town'); assert.equal(P.signKind(one, y, 1.5, 'DE', false), 'dest'); assert.equal(P.signKind(r, y, 1.5, 'DE', true), 'dest'); assert.equal(P.signKind(one, w, 2, 'AT', true), 'town'); assert.equal(P.signKind(one, w, 2, 'DE', true), 'dest');
});
test('Farbnamen', () => { assert.equal(P.hueName([240, 190, 20]), 'yellow'); assert.equal(P.hueName([235, 235, 230]), 'white'); assert.equal(P.hueName([20, 60, 160]), 'blue'); assert.equal(P.hueName([10, 110, 60]), 'green'); });
test('Nachbarfotos: Dubletten verschmelzen', () => {
  const s = { k: 'town', x: 0, z: 0, az: 10, text: ['Kufstein'], conf: .9, n: 1 }, e = { facades: [], trees: [], lines: [], poles: [], signs: [] };
  const m = P.merge([{ ...e, trees: [[0, 0, 10, 0, 1, 1, 1]], signs: [s], lines: [{ k: 'fence', p: [0, 0, 5, 0], h: 1 }], facades: [[0, 0, 100, 0, 0, 1]] }, { ...e, trees: [[2, 0, 12, 0, 1, 1, 1], [20, 0, 5, 1, 1, 1, 1]], signs: [{ ...s, x: 4 }, { ...s, az: 190 }], lines: [{ k: 'fence', p: [0, .5, 5, .5], h: 1 }], facades: [[1, 0, 200, 0, 0, 1]] }]);
  assert.equal(m.trees.length, 2); assert.equal(m.trees[0][2], 11); assert.equal(m.signs.length, 2); assert.equal(m.signs[0].x, 2); assert.equal(m.lines.length, 1); assert.deepEqual(m.facades[0].slice(2), [150, 0, 0, 2]);
});
test('Schriftbild: Rahmen und roter Strich verschwinden, Buchstaben bleiben', () => {
  const w = 300, h = 200, rgb = Buffer.alloc(w * h * 3), put = (x, y, c) => { for (let k = 0; k < 3; k++) rgb[(y * w + x) * 3 + k] = c[k]; }; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, x < 5 || y < 5 || x >= w - 5 || y >= h - 5 ? [20, 20, 20] : x >= 100 && x < 112 && y >= 70 && y < 130 ? [25, 22, 20] : Math.abs(y - (190 - x * .6)) < 9 ? [190, 30, 30] : [230, 180, 20]);
  const c = P.signColours({ rgb, w, h }), o = P.binarise({ rgb, w, h }, c); assert.equal(c.bgName, 'yellow'); assert.ok(c.strike); assert.equal(o.data[85 * w + 105], 0); assert.equal(o.data[(190 - 24) * w + 40], 255); assert.equal(o.data[2 * w + 150], 255);
});
test('mehrere Lesungen stützen sich', () => { const u = P.uniteHits([[{ name: 'Werfen', km: null, conf: .7 }], [{ name: 'Werfen', km: '2', conf: .7 }], []]); assert.equal(u.length, 1); assert.ok(u[0].conf > .85); assert.equal(u[0].km, '2'); });
test('Krone über der Kamera ergibt keine Riesenhöhe', () => {
  const c = P.makeCam({ type: 'spherical', w: 2, h: 1, az: 0 }), w = 400, h = 200, m = scene(c, w, h, ([e, n, o]) => { const el = o / Math.hypot(e, n), a = Math.atan2(e, n); if (Math.abs(a) < .6 && el > .3 && el < 4 || Math.abs(a) < .03 && el > -2.2 / 8 && el <= .3) return K.veg; return o < 0 ? K.terrain : K.sky; });
  const r = P.analyse(c, m, flat(w * h, [60, 110, 50]), w, h, 0, 0); assert.ok(r.trees.length >= 1); near(r.trees[0][1], -8, .8); assert.ok(r.trees[0][2] < 14);
});
