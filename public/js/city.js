// Zeichnet Schaufenster, Ladenschilder, Markisen, Cafétische und parkende Autos (Daten aus lib/city.js)
import * as THREE from 'three'; import { box, cyl, cone, merge, mat } from './toon.js'; import { car, COL } from './traffic.js';
const SIGN = ['#23453a', '#7b2727', '#1f3350', '#2b2b2b', '#f3eee2', '#5a3a22', '#e9c43c', '#34566b'], AWN = [[.16, .42, .3], [.66, .16, .14], [.16, .28, .5], [.78, .55, .2]], WHITE = [.93, .91, .86];
const hash = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };
let terraceG; const terrace = () => terraceG ??= merge([cyl(.04, .05, 2.4, 6, '#8d8d8a', 0, 1.2, 0), cone(1.35, .5, 8, '#f1eadb', 0, 2.5, 0), cyl(.38, .38, .04, 10, '#c9b08a', .8, .74, 0), cyl(.04, .05, .72, 5, '#4a4a4a', .8, .37, 0), cyl(.38, .38, .04, 10, '#c9b08a', -.8, .74, 0), cyl(.04, .05, .72, 5, '#4a4a4a', -.8, .37, 0), ...[[1.35, 0], [.35, .45], [-1.35, 0], [-.35, -.45]].flatMap(([x, z]) => [box(.4, .05, .4, '#6e4a30', x, .45, z), box(.06, .45, .4, '#6e4a30', x + Math.sign(x) * .18, .67, z), box(.3, .43, .3, '#54391f', x, .22, z)])]);
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), V = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1);
function instances(g, geo, L) { const m = new THREE.InstancedMesh(geo, mat(), L.length); L.forEach(([x, y, z, a], i) => m.setMatrixAt(i, M.compose(V.set(x, y, z), Q.setFromAxisAngle(UP, a), S))); m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); return m; }
let fuelG; const fuel = () => fuelG ??= merge([box(12, .5, 8, '#f4f4f2', 0, 5.2, 0), box(12.1, .35, 8.1, '#c8282a', 0, 4.95, 0), ...[[-5, -3], [5, -3], [-5, 3], [5, 3]].map(([x, z]) => box(.35, 4.8, .35, '#d9d9d6', x, 2.4, z)), ...[-2.5, 2.5].flatMap(x => [box(1.6, .25, 1, '#bdbdb8', x, .12, 0), box(.7, 1.7, .45, '#e8e6e0', x, 1.05, 0), box(.72, .3, .47, '#c8282a', x, 1.75, 0)]), box(.4, 6, .4, '#9a9a96', 8.5, 3, 4.5), box(1.8, 1.2, .3, '#c8282a', 8.5, 6.5, 4.5)]);
/** Gehwege: graue Bänder mit Bordstein neben bebauten Straßen */
function walksMesh(g, L, x0, z0) { const P = [], C = [], K = [.52, .51, .49], T = [.61, .60, .58], q4 = (a, b, d, e, col) => { for (const p of [a, b, d, a, d, e]) { P.push(...p); C.push(...col); } };
  for (const q of L) { if (!q.sl) continue; const n = q.p.length / 6, pt = i => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), tx = q.p[b * 6] - q.p[a * 6], tz = q.p[b * 6 + 1] - q.p[a * 6 + 1], l = Math.hypot(tx, tz) || 1; return [q.p[i * 6] - x0, q.p[i * 6 + 1] - z0, tz / l, -tx / l]; };
    for (const [o, f, yi] of [[1, q.sl, 2], [-1, q.sr, 4]]) for (let i = 0; i + 1 < n; i++) { if (f[i] !== '1' || f[i + 1] !== '1') continue; const A = pt(i), B = pt(i + 1), at = (p, d, y) => [p[0] + p[2] * d * o, y, p[1] + p[3] * d * o], ya = q.p[i * 6 + yi], yb = q.p[i * 6 + 6 + yi], w = q.w / 2;
      q4(at(A, w, ya + .02), at(B, w, yb + .02), at(B, w, yb + .14), at(A, w, ya + .14), K); q4(at(A, w, ya + .14), at(B, w, yb + .14), at(B, w + 1.9, yb + .14), at(A, w + 1.9, ya + .14), T); } }
  if (!P.length) return; const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(C.map(v => v ** 2.2), 3)); ge.computeVertexNormals(); const m = new THREE.Mesh(ge, mat(true)); m.receiveShadow = true; g.add(m); }
// Die Objektzellen enden am zweiten und vorletzten GPX-Punkt.
// Nur vorhandene Gehwege einer geschlossenen Runde miteinander verbinden.
export function loopWalks(r, runs, profile) {
  const end = r.n - 2;
  const startRun = runs.find(q => q.p[0] === r.x[1] && q.p[1] === r.z[1]);
  const endRun = runs.find(q => q.p.at(-6) === r.x[end] && q.p.at(-5) === r.z[end]);
  if (!startRun || !endRun || r.flag[0] || r.flag[end]) return [];
  const sl = startRun.sl[0] === '1' && endRun.sl.at(-1) === '1' ? '1111' : '0000';
  const sr = startRun.sr[0] === '1' && endRun.sr.at(-1) === '1' ? '1111' : '0000';
  if (sl === '0000' && sr === '0000') return [];
  const p = [end, end + 1, 0, 1].flatMap(i => [r.x[i], r.z[i], r.y[i], r.y[i], r.y[i], 0]);
  return [{ p, sl, sr, w: profile.smoothW(0) }];
}

export function cityLife(g, c, x0, z0, world) {
  const runs = c.wk || [];
  const join = world?.loop ? loopWalks(world.r, runs, world.profile) : [];
  walksMesh(g, [...(c.rd || []), ...runs, ...join], x0, z0); if (c.fs?.length) instances(g, fuel(), c.fs.map(([x, y, z, a]) => [x - x0, y, z - z0, a]));
  // Kilometerweite Instanzgruppen zeichneten selbst verdeckte Autos im Schattenpass.
  const parking = new Map();
  for (const [x, y, z, angle, seed] of c.pc || []) {
    const type = seed > .9 ? 2 : seed > .45 ? 1 : 0;
    const color = COL[(Math.floor(seed * 997) % 5) * 2];
    const ix = Math.floor(x / 160), iz = Math.floor(z / 160);
    const key = [ix, iz, type, color].join('/');
    if (!parking.has(key)) parking.set(key, { x: ix * 160 + 80, z: iz * 160 + 80, type, color, list: [] });
    parking.get(key).list.push([x - x0, y, z - z0, angle]);
  }
  g.userData.parking = [...parking.values()];
  const L = c.sh || []; if (!L.length) return; const P = [], C = [], TP = [], TU = [], cut = L.slice(0, 256), rows = Math.max(1, Math.ceil(cut.length / 4)), cv = document.createElement('canvas'); cv.width = 1024; cv.height = rows * 40; const ctx = cv.getContext('2d'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  cut.forEach((s, i) => { const h = hash(s.x, s.z), rx = s.nz, rz = -s.nx, X = s.x - x0, Z = s.z - z0, at = (u, y, o) => [X + rx * u + s.nx * o, s.y + y, Z + rz * u + s.nz * o], quad = (a, b, d, e, col) => { for (const p of [a, b, d, a, d, e]) { P.push(...p); C.push(...col); } }, pane = (u0, u1, y0, y1, o, col) => quad(at(u0, y0, o), at(u1, y0, o), at(u1, y1, o), at(u0, y1, o), col);
    const w = s.w / 2, door = h > .5 ? 1 : -1, d0 = door > 0 ? w - 1.15 : -w + .1, d1 = d0 + 1.05, g0 = door > 0 ? -w + .15 : -w + 1.3, g1 = door > 0 ? w - 1.3 : w - .15, frame = h > .6 ? [.2, .2, .2] : h > .3 ? [.4, .27, .16] : [.8, .78, .72];
    pane(-w, w, -.3, 2.62, .05, frame); pane(d0, d1, .02, 2.3, .08, [.24, .32, .37]); pane(d0 + .12, d1 - .12, .4, 2.15, .1, [.42, .56, .62]); if (g1 - g0 > .5) { pane(g0, g1, .45, 2.35, .08, [.3, .42, .48]); pane(g0, g1, .45, .95, .1, [.62, .52, .36]); pane(g0 + .1, g0 + (g1 - g0) * .4, 1.5, 2.25, .1, [.52, .66, .71]); const m = (g0 + g1) / 2; pane(m - .04, m + .04, .45, 2.35, .12, frame); }
    const col = AWN[Math.floor(h * 37) % 4]; if (s.a && h * 11 % 1 < .62) { const n = Math.max(4, Math.round(s.w / .45)); for (let k = 0; k < n; k++) { const a = -w + s.w * k / n, b = -w + s.w * (k + 1) / n, q = k % 2 ? WHITE : col; quad(at(a, 2.28, 1), at(b, 2.28, 1), at(b, 2.72, .08), at(a, 2.72, .08), q); pane(a, b, 2.08, 2.28, 1, q); } }
    if (s.n) { const bg = SIGN[Math.floor(h * 71) % SIGN.length], cx = i % 4 * 256, cy = (i >> 2) * 40; ctx.fillStyle = bg; ctx.fillRect(cx, cy, 256, 40); ctx.fillStyle = /f3|e9/.test(bg.slice(1, 3)) ? '#222' : '#fbf6e8'; let f = 27; do ctx.font = `600 ${f}px "Barlow Semi Condensed", "Barlow Condensed", Arial, sans-serif`; while (ctx.measureText(s.n).width > 240 && --f > 11); ctx.fillText(s.n, cx + 128, cy + 21, 244);
      const sw = Math.min(w, 2.1), u0 = cx / 1024, u1 = (cx + 256) / 1024, v1 = 1 - cy / cv.height, v0 = 1 - (cy + 40) / cv.height, A = at(-sw, 2.78, .14), B = at(sw, 2.78, .14), D = at(sw, 3.34, .14), E = at(-sw, 3.34, .14); for (const [p, u, v] of [[A, u0, v0], [B, u1, v0], [D, u1, v1], [A, u0, v0], [D, u1, v1], [E, u0, v1]]) { TP.push(...p); TU.push(u, v); } } });
  const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(C.map(v => v ** 2.2), 3)); ge.computeVertexNormals(); const m = new THREE.Mesh(ge, mat(true)); m.receiveShadow = true; g.add(m);
  if (TP.length) { const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(TP, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(TU, 2)); tg.computeVertexNormals(); g.add(new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ map: tx }))); }
  const T = L.filter(s => s.o); if (T.length) instances(g, terrace(), T.map(s => [s.x + s.nx * 2.3 - x0, s.y, s.z + s.nz * 2.3 - z0, Math.atan2(s.nx, s.nz)]));
}

export function showParked(g, cx, cz, lod) {
  for (const p of g.userData.parking) {
    const d = Math.hypot(Math.max(0, Math.abs(p.x - cx) - 80), Math.max(0, Math.abs(p.z - cz) - 80));
    if (d > 260 * lod + (p.mesh?.visible ? 30 : 0)) {
      if (p.mesh) p.mesh.visible = false;
      continue;
    }
    p.mesh ??= instances(g, car(p.type, p.color), p.list);
    p.mesh.visible = true;
    p.mesh.castShadow = d < 130;
  }
}
