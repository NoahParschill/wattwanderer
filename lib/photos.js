// Straßenfotos → Weltdaten. Reine Geometrie-/Textfunktionen (getestet) und die Segmentierungsquellen.
// Segmentierung: lokales SegFormer-Modell (data/raw/model/segformer-b0.onnx), verfeinert durch die Umrisse, die
// Mapillary zu vielen Bildern selbst liefert (/<bild>/detections). Fehlt das Modell, reichen diese allein.
import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp';
import { ROOT } from './tiles.js'; import { RAD } from './geo.js';
export const MODEL = path.join(ROOT, 'data', 'raw', 'model', 'segformer-b0.onnx');
/** Klassen der Maske */
export const K = { none: 0, paved: 1, building: 2, veg: 3, fence: 4, wall: 5, pole: 6, sky: 7, sign: 8, other: 9, terrain: 10 };
const median = a => { if (!a.length) return 0; const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const angDiff = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

// ---------- Mapillary-Umrisse (Base64 → Mapbox Vector Tile → Ringe 0..1, y nach unten)
export function decodeMvt(b64) {
  const b = Buffer.from(b64, 'base64'), rings = []; let ext = 4096;
  const vi = p => { let v = 0, s = 1, c; do { if (p.i >= b.length) throw new Error('MVT abgeschnitten'); c = b[p.i++]; v += (c & 127) * s; s *= 128; } while (c & 128); return v; };
  const msg = (a, e, f) => { const p = { i: a }; while (p.i < e) { const t = vi(p), w = t & 7, k = t >>> 3; if (w === 2) { const l = vi(p); f(k, p.i, p.i + l); p.i += l; } else if (w === 0) f(k, vi(p)); else p.i += w === 5 ? 4 : 8; } };
  msg(0, b.length, (k, a, e) => { if (k !== 3) return; msg(a, e, (k, a, e) => { if (k === 5) ext = a; if (k === 2) msg(a, e, (k, a, e) => { if (k !== 4) return; const p = { i: a }; let x = 0, y = 0, r;
    while (p.i < e) { const c = vi(p), n = c >>> 3, op = c & 7; if (op === 7) continue; for (let i = 0; i < n; i++) { const u = vi(p), v = vi(p); x += (u >>> 1) ^ -(u & 1); y += (v >>> 1) ^ -(v & 1); if (op === 1) rings.push(r = []); r.push([x, y]); } } }); }); });
  return rings.map(r => r.map(q => [q[0] / ext, q[1] / ext]));
}
export const bboxOf = rings => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const r of rings) for (const [x, y] of r) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return [a, b, c, d]; };
export function fillRings(mask, w, h, rings, id) { // gerade-ungerade, Pixelmitten
  const [, y0, , y1] = bboxOf(rings);
  for (let y = Math.max(0, Math.floor(y0 * h - .5)); y <= Math.min(h - 1, Math.ceil(y1 * h)); y++) { const c = (y + .5) / h, X = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [ax, ay] = r[j], [bx, by] = r[i]; if ((ay > c) !== (by > c)) X.push(ax + (bx - ax) * (c - ay) / (by - ay)); }
    X.sort((a, b) => a - b); for (let i = 0; i + 1 < X.length; i += 2) for (let x = Math.max(0, Math.ceil(X[i] * w - .5)); x <= Math.min(w - 1, X[i + 1] * w - .5); x++) mask[y * w + x] = id; }
  return mask;
}
export function classOf(v) {
  if (/^nature--vegetation/.test(v)) return K.veg; if (/^nature--sky/.test(v)) return K.sky; if (/structure--building/.test(v)) return K.building;
  if (/barrier--(fence|guard-rail)/.test(v)) return K.fence; if (/barrier--(wall|concrete-block)/.test(v)) return K.wall;
  if (/object--support--(pole|utility-pole)|object--street-light/.test(v)) return K.pole;
  if (/^construction--(flat|barrier--curb)|^marking--/.test(v)) return K.paved; if (/^nature--(terrain|sand|snow)/.test(v)) return K.terrain;
  if (/traffic-sign|^(regulatory|warning|information|complementary)--|object--(sign|banner)/.test(v)) return K.sign;
  if (/^(object|human|animal|construction)--|ego-vehicle/.test(v)) return K.other; return K.none;
}
export function detectionMask(dets, w, h) { // große Flächen zuerst, Kleines obenauf
  const m = new Uint8Array(w * h), L = dets.map(d => ({ c: classOf(d.value), rings: d.rings ?? decodeMvt(d.geometry) })).filter(d => d.c && d.rings.length);
  for (const d of L) { const b = bboxOf(d.rings); d.a = (b[2] - b[0]) * (b[3] - b[1]); } L.sort((a, b) => b.a - a.a); for (const d of L) fillRings(m, w, h, d.rings, d.c); return m;
}

// ---------- Kamera. Drehung wie OpenSfM: Winkel-Achse Welt(Ost,Nord,Oben) → Kamera(rechts,unten,vorn)
export function rotMatrix([x, y, z]) { const t = Math.hypot(x, y, z); if (t < 1e-9) return [1, 0, 0, 0, 1, 0, 0, 0, 1]; x /= t; y /= t; z /= t; const c = Math.cos(t), s = Math.sin(t), q = 1 - c; return [c + x * x * q, x * y * q - z * s, x * z * q + y * s, y * x * q + z * s, c + y * y * q, y * z * q - x * s, z * x * q - y * s, z * y * q + x * s, c + z * z * q]; }
/** aufrechte Kamera aus Himmelsrichtung */
export const levelMatrix = az => { const s = Math.sin(az * RAD), c = Math.cos(az * RAD); return [c, -s, 0, 0, 0, -1, s, c, 0]; };
export function makeCam({ type = 'perspective', w, h, f = .85, k1 = 0, k2 = 0, rotation, az, H }) {
  const M = rotation ? rotMatrix(rotation) : levelMatrix(az), cam = { type, w, h, f, k1, k2, M, H: H ?? (/equirect|spherical/.test(type) ? 2.2 : 1.5) };
  cam.pano = /equirect|spherical/.test(type); cam.az = (Math.atan2(M[6], M[7]) / RAD + 360) % 360; cam.pitch = Math.asin(clamp(M[8], -1, 1)) / RAD; cam.roll = Math.asin(clamp(M[2], -1, 1)) / RAD; return cam;
}
/** Bildpunkt (0..1) → Einheitsvektor [Ost, Nord, Oben] */
export function ray(cam, u, v) {
  let x, y, z; if (cam.pano) { const lo = (u - .5) * 2 * Math.PI, la = (.5 - v) * Math.PI; x = Math.cos(la) * Math.sin(lo); y = -Math.sin(la); z = Math.cos(la) * Math.cos(lo); }
  else { const s = Math.max(cam.w, cam.h), px = (u - .5) * cam.w / s / cam.f, py = (v - .5) * cam.h / s / cam.f, rd = Math.hypot(px, py); let r = rd; for (let i = 0; i < 8; i++) r = rd / Math.max(.3, 1 + cam.k1 * r * r + cam.k2 * r ** 4);
    if (cam.type === 'fisheye') { const q = rd ? Math.sin(r) / rd : 1; x = px * q; y = py * q; z = Math.cos(r); } else { const q = rd ? r / rd : 1; x = px * q; y = py * q; z = 1; } }
  const L = Math.hypot(x, y, z), M = cam.M; return [(M[0] * x + M[3] * y + M[6] * z) / L, (M[1] * x + M[4] * y + M[7] * z) / L, (M[2] * x + M[5] * y + M[8] * z) / L];
}
/** Weltvektor → Bildpunkt (0..1) oder null */
export function project(cam, [e, n, o]) {
  const M = cam.M, x = M[0] * e + M[1] * n + M[2] * o, y = M[3] * e + M[4] * n + M[5] * o, z = M[6] * e + M[7] * n + M[8] * o;
  if (cam.pano) return [.5 + Math.atan2(x, z) / 2 / Math.PI, .5 + Math.atan2(y, Math.hypot(x, z)) / Math.PI]; if (z <= .05) return null;
  let px = x / z, py = y / z; const r0 = Math.hypot(px, py), r = cam.type === 'fisheye' ? Math.atan(r0) : r0, q = (r0 ? r / r0 : 1) * (1 + cam.k1 * r * r + cam.k2 * r ** 4), s = Math.max(cam.w, cam.h);
  const u = .5 + px * q * cam.f * s / cam.w, v = .5 + py * q * cam.f * s / cam.h; return u >= 0 && u < 1 && v >= 0 && v < 1 ? [u, v] : null;
}
/** Bodenkontakt: Strahl trifft die Ebene H unter der Kamera → {d, dx, dz} (Welt: x=Ost, z=Süd) */
export function groundHit(cam, u, v, max = 60) { const [e, n, o] = ray(cam, u, v); if (o > -.004) return null; const t = cam.H / -o, d = t * Math.hypot(e, n); return d > max ? null : { d, dx: e * t, dz: -n * t }; }
/** Höhe über Boden eines Punkts, der im waagrechten Abstand d unter (u,v) erscheint */
export function heightAt(cam, u, v, d) { const [e, n, o] = ray(cam, u, v); return cam.H + d * o / Math.hypot(e, n); }
/** Peilung (Grad, 0 = Nord) eines Bildpunkts */
export const bearing = (cam, u, v) => { const [e, n] = ray(cam, u, v); return (Math.atan2(e, n) / RAD + 360) % 360; };
/** Schnittpunkt von Peilungen [{x,z,b}] nach kleinsten Quadraten → {x,z,err (m),n,angle} oder null. Braucht 2 Standorte und ≥8° Schnittwinkel. */
export function triangulate(L) {
  if (L.length < 2) return null; let a = 0, b = 0, c = 0, p = 0, q = 0, ang = 0; for (const o of L) { const dx = Math.sin(o.b * RAD), dz = -Math.cos(o.b * RAD), nx = -dz, nz = dx, k = nx * o.x + nz * o.z; a += nx * nx; b += nx * nz; c += nz * nz; p += nx * k; q += nz * k; }
  for (const o of L) for (const u of L) if (Math.hypot(o.x - u.x, o.z - u.z) > 1.5) { const d = angDiff(o.b, u.b); ang = Math.max(ang, Math.min(d, 180 - d)); } if (ang < 8) return null;
  const D = a * c - b * b, x = (c * p - b * q) / D, z = (a * q - b * p) / D; let err = 0; for (const o of L) { const dx = Math.sin(o.b * RAD), dz = -Math.cos(o.b * RAD), t = (x - o.x) * dx + (z - o.z) * dz; if (t < 1 || t > 60) return null; err = Math.max(err, Math.abs((x - o.x) * -dz + (z - o.z) * dx)); }
  return { x, z, err, n: L.length, angle: ang };
}
/** Ausschnitt in Blickrichtung az aus einem Panorama (RGB roh) */
export function viewCrop(cam, rgb, W, H, az, w = 480, h = 300, fov = 78) {
  const out = Buffer.alloc(w * h * 3), M = levelMatrix(az), t = Math.tan(fov / 2 * RAD); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = ((x + .5) / w * 2 - 1) * t, b = ((y + .5) / h * 2 - 1) * t * h / w + .06, q = project(cam, [M[0] * a + M[3] * b + M[6], M[1] * a + M[4] * b + M[7], M[2] * a + M[5] * b + M[8]]); if (!q) continue;
    const fx = q[0] * W - .5, fy = clamp(q[1] * H - .5, 0, H - 1.01), x0 = Math.floor(fx), y0 = fy | 0, u = fx - x0, v = fy - y0, i = (x0 + W) % W, j = (x0 + 1) % W; for (let k = 0; k < 3; k++) out[(y * w + x) * 3 + k] = (rgb[(y0 * W + i) * 3 + k] * (1 - u) + rgb[(y0 * W + j) * 3 + k] * u) * (1 - v) + (rgb[((y0 + 1) * W + i) * 3 + k] * (1 - u) + rgb[((y0 + 1) * W + j) * 3 + k] * u) * v; }
  return out;
}
/** Anteil der erwarteten Streckenpunkte, die auf Fahrbahn/Weg fallen: prüft die Blickrichtung. null = nicht prüfbar */
export function roadFit(cam, mask, mw, mh, pts) { // pts: [dx,dz] relativ zur Kamera
  let n = 0, hit = 0; for (const [dx, dz] of pts) { const q = project(cam, [dx, -dz, -cam.H]); if (!q) continue; const c = mask[(q[1] * mh | 0) * mw + (q[0] * mw | 0)]; if (c === K.other || c === K.none) continue; n++; if (c === K.paved) hit++; else if (c === K.terrain) hit += .4; }
  return n < 3 ? null : hit / n;
}

// ---------- Maske → Objekte
const isGround = c => c === K.paved || c === K.terrain;
const DIST = cam => cam.pano ? 35 : 25;
function contact(cam, mask, w, h, x, cls, gap) { // unterster Klassenpixel der Spalte mit Boden darunter
  for (let y = h - 2; y > 0; y--) { if (mask[y * w + x] !== cls) continue; for (let g = 1; g <= gap && y + g < h; g++) { const c = mask[(y + g) * w + x]; if (isGround(c)) { const q = groundHit(cam, (x + .5) / w, (y + 1) / h, DIST(cam)); return q && q.d > (cam.pano ? 2 : 4.5) ? { x, y, ...q } : null; /* näher = Motorhaube */ } if (c && c !== cls) return null; } return null; }
  return null;
}
function topOf(mask, w, x, y, cls) { let miss = 0, t = y; for (let k = y; k >= 0 && miss < 5; k--) if (mask[k * w + x] === cls) { t = k; miss = 0; } else miss++; return t; }
function colour(rgb, mask, w, x0, x1, y0, y1, cls) { // robuster Median ohne Schatten-/Glanzränder
  const P = []; const sx = Math.max(1, (x1 - x0) >> 5), sy = Math.max(1, (y1 - y0) >> 5); for (let y = y0; y <= y1; y += sy) for (let x = x0; x <= x1; x += sx) { const o = y * w + x; if (mask[o] === cls) P.push([rgb[o * 3], rgb[o * 3 + 1], rgb[o * 3 + 2]]); }
  if (P.length < 8) return null; P.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]); const m = P.slice(P.length * .35 | 0, Math.ceil(P.length * .9)); return [0, 1, 2].map(k => Math.round(median(m.map(p => p[k]))));
}
/** Zerlegt eine Silhouette (Oberkante je Spalte, kleiner = höher, -1 = leer) in Gipfel [von, bis, gipfel] */
export function splitPeaks(top, minProm) {
  const out = []; let a = 0; const n = top.length;
  while (a < n) { if (top[a] < 0) { a++; continue; } let b = a; while (b + 1 < n && top[b + 1] >= 0) b++;
    let s = a, peak = a, valley = -1; for (let i = a; i <= b; i++) { if (valley < 0) { if (top[i] < top[peak]) peak = i; else if (top[i] - top[peak] >= minProm) valley = i; }
      else { if (top[i] > top[valley]) valley = i; else if (top[valley] - top[i] >= minProm) { out.push([s, valley, peak]); s = valley; peak = i; valley = -1; } } }
    out.push([s, b, peak]); a = b + 1; }
  return out;
}
/** Linien aus Kontaktpunkten: trennt bei Tiefensprüngen, dünnt aus */
export function chain(pts, jump = 2.5, minLen = 2.5) {
  const runs = []; let r = []; for (const p of pts) { const l = r.at(-1); if (l && (p.x - l.x > 12 || Math.hypot(p.dx - l.dx, p.dz - l.dz) > jump)) { runs.push(r); r = []; } r.push(p); } runs.push(r);
  return runs.map(r => { const o = []; for (const p of r) if (!o.length || Math.hypot(p.dx - o.at(-1).dx, p.dz - o.at(-1).dz) >= 1.5) o.push(p); const e = r.at(-1); if (e && o.at(-1) !== e) o.push(e); return o; }).filter(o => { let L = 0; for (let i = 1; i < o.length; i++) L += Math.hypot(o[i].dx - o[i - 1].dx, o[i].dz - o[i - 1].dz); return o.length > 1 && L >= minLen; });
}
/** Maske + Farben + Kamera an Weltpunkt (X,Z) → Bäume, Fassaden, Linien, Masten */
export function analyse(cam, mask, rgb, w, h, X, Z) {
  const out = { facades: [], trees: [], lines: [], poles: [] }, R = v => +v.toFixed(1), gap = Math.max(3, h / 90 | 0);
  const col = cls => { const a = []; for (let x = 0; x < w; x++) { const c = contact(cam, mask, w, h, x, cls, gap); if (c) { c.t = topOf(mask, w, x, c.y, cls); if (mask[Math.max(0, c.t - 3) * w + x] === K.paved) continue; /* Fleck auf der Fahrbahn */ c.h = heightAt(cam, (x + .5) / w, c.t / h, c.d); a.push(c); } } return a; };
  // Fassaden: alle ~2,5 m ein Farbpunkt
  let bin = []; const flush = () => { if (bin.length >= 4 && median(bin.map(c => c.h)) > 2.2) { const c = colour(rgb, mask, w, bin[0].x, bin.at(-1).x, Math.min(...bin.map(c => c.t)), Math.max(...bin.map(c => c.y)), K.building); if (c) out.facades.push([R(X + median(bin.map(c => c.dx))), R(Z + median(bin.map(c => c.dz))), ...c, 1]); } bin = []; };
  for (const c of col(K.building)) { const a = bin[0], l = bin.at(-1); if (a && (c.x - l.x > 4 || Math.hypot(c.dx - a.dx, c.dz - a.dz) > 2.5 || Math.hypot(c.dx - l.dx, c.dz - l.dz) > 1.5)) flush(); bin.push(c); } flush();
  for (const [cls, k, lim] of [[K.fence, 'fence', 3], [K.wall, 'wall', 5]]) for (const o of chain(col(cls))) { const H = median(o.map(c => c.h)); if (H > .3 && H < lim) out.lines.push({ k, p: o.flatMap(c => [R(X + c.dx), R(Z + c.dz)]), h: R(H) }); }
  // Vegetation: niedrige durchgehende Bänder = Hecke, sonst je Gipfel ein Baum
  const veg = col(K.veg), low = veg.filter(c => c.h > .7 && c.h < 2.6), used = new Set();
  for (const o of chain(low, 1.2, 5)) { const H = o.map(c => c.h), m = median(H); if (median(H.map(v => Math.abs(v - m))) > .3) continue; out.lines.push({ k: 'hedge', p: o.flatMap(c => [R(X + c.dx), R(Z + c.dz)]), h: R(m) }); for (const c of low) if (c.x >= o[0].x && c.x <= o.at(-1).x) used.add(c.x); }
  const top = new Int32Array(w).fill(-1), by = new Map(veg.map(c => [c.x, c])); for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (mask[y * w + x] === K.veg) { top[x] = y; break; }
  const solid = (x, y) => { let n = 0; for (let k = top[x]; k <= y; k++) if (mask[k * w + x] === K.veg) n++; return n > (y - top[x]) * .55; }; // Krone und Fuß hängen zusammen
  const sm = top.map((v, x) => { if (v < 0) return -1; let s = 0, n = 0; for (let k = -2; k <= 2; k++) if (top[x + k] >= 0) { s += top[x + k]; n++; } return s / n; });
  for (const [a, b, p] of splitPeaks(sm, h * .025)) { let c = null; for (let x = a; x <= b; x++) { const q = by.get(x); if (q && !used.has(x) && solid(x, q.y) && (!c || q.d < c.d)) c = q; } if (!c || top[p] <= 1 && !cam.pano && c.d > 18) continue;
    const roof = d => cam.pano ? cam.H + d * 1.3 : 99, H = Math.min(roof(c.d), heightAt(cam, (p + .5) / w, top[p] / h, c.d)), /* Krone ragt über die Kamera: Winkel über ~52° sagt nichts über die Höhe */ wide = (b - a + 1) / w * (cam.pano ? 2 * Math.PI : Math.max(cam.w, cam.h) === cam.w ? 1 / cam.f : cam.w / cam.h / cam.f) * c.d; if (H < 2.6 || H > 38 || wide < .8) continue;
    const rgbv = colour(rgb, mask, w, a, b, top[p], c.y, K.veg); if (!rgbv) continue; const span = y => { let n = 0; for (let x = a; x <= b; x++) if (mask[(y | 0) * w + x] === K.veg) n++; return n; }, hi = c.y - top[p], narrow = span(top[p] + hi * .2) / (span(top[p] + hi * .65) || 1);
    const conifer = narrow < .42 && wide < H * .75 && rgbv[0] + rgbv[1] + rgbv[2] < 270 ? 1 : 0, N = clamp(Math.round(wide / Math.max(4, H * .6)), 1, 4);
    if (N === 1) out.trees.push([R(X + c.dx), R(Z + c.dz), R(H), conifer, ...rgbv]);
    else { const done = []; for (let k = 0; k < N; k++) { let q = null; const s = a + (b - a) * k / N, e = a + (b - a) * (k + 1) / N; for (let x = Math.ceil(s); x <= e; x++) { const g = by.get(x); if (g && !used.has(x) && solid(x, g.y) && (!q || g.d < q.d)) q = g; } if (!q || done.some(o => Math.hypot(o.dx - q.dx, o.dz - q.dz) < 2.5)) continue; let t = h; for (let x = Math.ceil(s); x <= e; x++) if (top[x] >= 0) t = Math.min(t, top[x]); const g = Math.min(roof(q.d), heightAt(cam, (q.x + .5) / w, t / h, q.d)); if (g >= 2.6 && g < 38) { done.push(q); out.trees.push([R(X + q.dx), R(Z + q.dz), R(g), conifer, ...rgbv]); } } } }
  return out;
}
/** Masten direkt aus den Umrissen (schlank, steht auf Boden) */
export function polesFrom(cam, dets, mask, w, h, X, Z) {
  const o = []; for (const d of dets) { if (classOf(d.value) !== K.pole) continue; const r = d.rings ?? decodeMvt(d.geometry); if (!r.length) continue; const [x0, y0, x1, y1] = bboxOf(r); if (y1 > .985 || (y1 - y0) * cam.h < 3 * (x1 - x0) * cam.w && !/street-light/.test(d.value)) continue;
    let foot = null; for (const q of r) for (const p of q) if (!foot || p[1] > foot[1]) foot = p; const px = clamp(foot[0] * w | 0, 0, w - 1), py = foot[1] * h | 0; let ok = false; for (let g = 0; g <= h / 60 + 2 && py + g < h; g++) if (isGround(mask[(py + g) * w + px])) ok = true; if (!ok) continue;
    const g = groundHit(cam, foot[0], foot[1], DIST(cam)); if (!g || g.d < 2) continue; const H = heightAt(cam, foot[0], y0, g.d); if (H < 2.8 || H > 16) continue; o.push([+(X + g.dx).toFixed(1), +(Z + g.dz).toFixed(1), +H.toFixed(1)]); }
  return o;
}

// ---------- Zusammenführen benachbarter Fotos
const grid = s => { const m = new Map(), k = (x, z) => Math.floor(x / s) + '_' + Math.floor(z / s); return { near(x, z, d, f = () => true) { let b = null, bd = d; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of m.get(k(x + i * s, z + j * s)) || []) { const e = Math.hypot(o.x - x, o.z - z); if (e <= bd && f(o)) { bd = e; b = o; } } return b; }, add(o) { const q = k(o.x, o.z); m.has(q) ? m.get(q).push(o) : m.set(q, [o]); } }; };
export function merge(parts) {
  const out = { facades: [], trees: [], lines: [], poles: [], signs: [] }, r1 = v => +v.toFixed(1);
  const fold = (key, s, d, same, mix) => { const g = grid(s); for (const p of parts) for (const v of p[key]) { const o = g.near(v[0], v[1], d, q => same(q.v, v)); if (o) { o.n++; mix(o.v, v, o.n); } else { const q = { x: v[0], z: v[1], v: [...v], n: 1 }; g.add(q); out[key].push(q.v); } } };
  fold('trees', 4, 3, () => true, (a, b, n) => { for (const i of [2, 4, 5, 6]) a[i] = i === 2 ? r1(a[i] + (b[i] - a[i]) / n) : Math.round(a[i] + (b[i] - a[i]) / n); });
  fold('poles', 5, 4.5, () => true, (a, b) => { a[2] = r1(Math.max(a[2], b[2])); });
  fold('facades', 3, 2, () => true, (a, b) => { const n = a[5] + b[5]; for (const i of [2, 3, 4]) a[i] = Math.round((a[i] * a[5] + b[i] * b[5]) / n); a[5] = n; });
  const L = grid(3); for (const p of parts) for (const l of p.lines) { let q = []; const add = () => { if (q.length >= 4) out.lines.push({ k: l.k, p: q, h: l.h }); q = []; }, fresh = []; for (let i = 0; i < l.p.length; i += 2) { const x = l.p[i], z = l.p[i + 1]; if (L.near(x, z, 2, o => o.k === l.k)) add(); else { q.push(x, z); fresh.push({ x, z, k: l.k }); } } add(); fresh.forEach(o => L.add(o)); }
  for (const s of parts.flatMap(p => p.signs).sort((a, b) => (b.end || 0) - (a.end || 0) || b.conf - a.conf)) { const e = out.signs.find(o => o.end && Math.hypot(o.x - s.x, o.z - s.z) < 8 && angDiff(o.az, s.az) < 50 && hueOf(o.bg) === 'yellow' && hueOf(s.bg) === 'yellow'); if (e) { for (const t of s.text) if (!e.text.some(u => bare(u) === bare(t))) e.text.unshift(t); e.n = (e.n || 1) + (s.n || 1); continue; } // Ortsende: gleiche Tafel nennt auch den nächsten Ort
    const o = out.signs.find(o => Math.hypot(o.x - s.x, o.z - s.z) < 15 && angDiff(o.az, s.az) < 70 && !o.end === !s.end && s.text.some(t => o.text.some(u => bare(u) === bare(t)))); if (!o) { out.signs.push({ ...s, text: [...s.text] }); continue; } const a = o.n || 1, b = s.n || 1; o.x = r1((o.x * a + s.x * b) / (a + b)); o.z = r1((o.z * a + s.z * b) / (a + b)); o.n = a + b; if (o.k === s.k) o.conf = +(1 - (1 - o.conf) * (1 - s.conf * .5)).toFixed(2); }
  return out;
}

// ---------- Schilder: Entzerren, Farben, Text
/** vier Ecken eines (annähernd viereckigen) Umrisses: lo, ro, ru, lu */
export function quadOf(ring) { const pick = f => ring.reduce((a, b) => f(b) < f(a) ? b : a); return [pick(p => p[0] + p[1]), pick(p => p[1] - p[0]), pick(p => -p[0] - p[1]), pick(p => p[0] - p[1])]; }
const areaOf = p => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return Math.abs(s) / 2; };
/** projektive Abbildung Einheitsquadrat → Viereck */
export function homography([a, b, c, d]) { const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], x1 = b[0] - c[0], x2 = d[0] - c[0], y1 = b[1] - c[1], y2 = d[1] - c[1], D = x1 * y2 - x2 * y1, g = D ? (sx * y2 - x2 * sy) / D : 0, k = D ? (x1 * sy - sx * y1) / D : 0; const A = b[0] - a[0] + g * b[0], B = d[0] - a[0] + k * d[0], E = b[1] - a[1] + g * b[1], F = d[1] - a[1] + k * d[1]; return (u, v) => { const q = g * u + k * v + 1; return [(A * u + B * v + a[0]) / q, (E * u + F * v + a[1]) / q]; }; }
/** schneidet ein Schild aus der Originaldatei und richtet es rechteckig aus → {rgb,w,h,px} */
export async function cropSign(file, W, H, rings) {
  const ring = rings.reduce((a, b) => areaOf(a) > areaOf(b) ? a : b).map(p => [p[0] * W, p[1] * H]), bb = bboxOf([ring]), m = 4, x0 = clamp(Math.floor(bb[0]) - m, 0, W - 2), y0 = clamp(Math.floor(bb[1]) - m, 0, H - 2), cw = clamp(Math.ceil(bb[2]) + m - x0, 1, W - x0), ch = clamp(Math.ceil(bb[3]) + m - y0, 1, H - y0);
  const src = await sharp(file).rotate().extract({ left: x0, top: y0, width: cw, height: ch }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  let q = quadOf(ring); const fill = areaOf(q) / areaOf(ring); if (!(fill > .85 && fill < 1.18)) q = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]];
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), ww = (len(q[0], q[1]) + len(q[3], q[2])) / 2, hh = (len(q[0], q[3]) + len(q[1], q[2])) / 2, s = clamp(900 / ww, 1, 5), w = Math.max(16, Math.round(Math.min(1600, ww * s))), h = Math.max(16, Math.round(hh * w / ww)), f = homography(q.map(p => [p[0] - x0, p[1] - y0])), rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [a, b] = f((x + .5) / w, (y + .5) / h), fx = clamp(a - .5, 0, cw - 1.001), fy = clamp(b - .5, 0, ch - 1.001), ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, o = (iy * cw + ix) * 3, r = ix + 1 < cw ? 3 : 0, d = iy + 1 < ch ? cw * 3 : 0; for (let k = 0; k < 3; k++) rgb[(y * w + x) * 3 + k] = (src[o + k] * (1 - u) + src[o + r + k] * u) * (1 - v) + (src[o + d + k] * (1 - u) + src[o + d + r + k] * u) * v; }
  return { rgb, w, h, px: hh, wide: ww };
}
const hex = c => '#' + c.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export const hueName = ([r, g, b]) => { const M = Math.max(r, g, b), m = Math.min(r, g, b), s = M ? (M - m) / M : 0; if (s < .25) return M > 135 ? 'white' : M < 70 ? 'black' : 'grey'; const d = M - m, H = (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; return H < 18 || H > 335 ? 'red' : H < 33 ? 'brown' : H < 72 ? 'yellow' : H < 170 ? 'green' : H < 265 ? 'blue' : 'other'; };
const hueOf = h => h ? hueName([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))) : '';
/** Grund- und Schriftfarbe; frame = Farbe des Rands */
export function signColours({ rgb, w, h }) {
  const hist = new Map(), px = (x, y) => { const o = (y * w + x) * 3; return [rgb[o], rgb[o + 1], rgb[o + 2]]; }, P = []; for (let y = h * .12 | 0; y < h * .88; y += 2) for (let x = w * .06 | 0; x < w * .94; x += 2) { const c = px(x, y), k = (c[0] >> 5) * 64 + (c[1] >> 5) * 8 + (c[2] >> 5); P.push(c); hist.set(k, (hist.get(k) || 0) + 1); }
  const best = [...hist].sort((a, b) => b[1] - a[1])[0][0], mid = [best >> 6, best >> 3 & 7, best & 7].map(v => v * 32 + 16), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), med = L => [0, 1, 2].map(k => median(L.map(p => p[k]))), bg = med(P.filter(p => dist(p, mid) < 45)), far = P.map(p => dist(p, bg)).sort((a, b) => a - b), lim = far[far.length * .97 | 0] * .7, ink = P.filter(p => dist(p, bg) >= lim), F = []; for (let x = w * .1 | 0; x < w * .9; x += 2) F.push(px(x, h * .035 | 0), px(x, h * .965 | 0));
  const raw = [...bg], fg = med(ink.length ? ink : P), red = P.filter(c => c[0] > 70 && c[1] < c[0] * .48 && c[2] < c[0] * .55).length / P.length, top = Math.max(...bg), sum = c => c[0] + c[1] + c[2];
  if (sum(fg) < sum(bg) && top > 70 && top < 235 && /yellow|white|grey/.test(hueName(bg))) for (let k = 0; k < 3; k++) bg[k] *= 235 / top; // helle Schilder im Schatten: Belichtung ausgleichen
  return { raw, strike: hueName(bg) === 'yellow' && red > .035, // roter Schrägstrich = Ortsende
    bg: hex(bg), fg: hex(fg), bgName: hueName(bg), fgName: hueName(fg), frame: hueName(med(F)) };
}
/** Schrift eines Schilds als Schwarzweißbild: roten Schrägstrich tilgen, örtlicher Schwellwert, Rahmen und Linien entfernen */
export function binarise({ rgb, w, h }, col) {
  const n = w * h, g = new Float32Array(n), yellow = col.bgName === 'yellow', raw = col.raw?.[0] ?? 200, bg = [1, 3, 5].map(i => parseInt(col.bg.slice(i, i + 2), 16)), dark = .3 * bg[0] + .59 * bg[1] + .11 * bg[2] < 110 && !yellow, redInk = /red|brown/.test(col.fgName) && !yellow;
  for (let i = 0; i < n; i++) { const r = rgb[i * 3], a = rgb[i * 3 + 1], b = rgb[i * 3 + 2]; let v = yellow ? r : redInk ? a : .3 * r + .59 * a + .11 * b; if (yellow && r > raw * .6 && a < r * .52) v = Math.max(v, raw); g[i] = dark ? 255 - v : v; }
  const I = new Float64Array((w + 1) * (h + 1)); for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  const R = Math.max(8, Math.round(Math.min(w, h) / 7)), q = Math.max(1, Math.round(w / 300)), o = Buffer.alloc(n, 255), box = (x, y, R) => { const a = Math.max(0, x - R), b = Math.max(0, y - R), c = Math.min(w, x + R + 1), d = Math.min(h, y + R + 1); return (I[d * (w + 1) + c] - I[b * (w + 1) + c] - I[d * (w + 1) + a] + I[b * (w + 1) + a]) / (c - a) / (d - b); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (box(x, y, q) < box(x, y, R) * .88 - 2) o[y * w + x] = 0;
  const seen = new Uint8Array(n), st = []; for (let i = 0; i < n; i++) { if (o[i] || seen[i]) continue; const c = []; st.push(i); seen[i] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0; while (st.length) { const p = st.pop(), x = p % w, y = p / w | 0; c.push(p); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const t of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y ? p - w : -1, y < h - 1 ? p + w : -1]) if (t >= 0 && !o[t] && !seen[t]) { seen[t] = 1; st.push(t); } }
    const W = x1 - x0 + 1, H = y1 - y0 + 1, edge = x0 < w * .015 || x1 > w * .985 || y0 < h * .02 || y1 > h * .98; if (H < h * .035 || W > w * .7 || H > h * .8 || W > H * 7 || edge && (W > w * .3 || H > h * .35 || W < w * .03)) for (const p of c) o[p] = 255; }
  return { data: o, w, h };
}
export const bare = s => String(s).toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\bsankt\b/g, 'st').replace(/\d+([.,]\d+)?\s*km\b/g, '').replace(/[^a-z]/g, '');
export function lev(a, b) { let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; }
const GENERIC = new Set('zentrum centro bahnhof stazione parkplatz sportplatz friedhof radweg ciclabile kirche schule rathaus hotel gasthof restaurant strasse strada nord sud ost west umleitung'.split(' '));
/** beste Übereinstimmung einer Wortfolge mit echten Ortsnamen: {name, score} oder null. Kurze Namen müssen exakt passen. */
export function matchName(text, names) {
  const t = bare(text); if (t.length < 3 || GENERIC.has(t)) return null; let b = null, second = 0;
  for (const n of names) { const q = n.key ?? bare(n.name); if (q.length < 3 || Math.abs(q.length - t.length) > 3) continue; if (t !== q && /^e[rn]?$/.test(t.slice(q.length)) && t.startsWith(q)) return null; /* „Kufsteiner …“ = Straßenname */ const e = lev(t, q), s = 1 - e / Math.max(q.length, t.length); if (q.length < 6 ? e > 0 : s < .84) continue; if (!b || s > b.score) { if (b && bare(b.name) !== q) second = b.score; b = { name: n.name, score: s, ref: n }; } else if (q !== bare(b.name)) second = Math.max(second, s); }
  return b && (b.score === 1 || b.score - second > .04) ? b : null; // mehrdeutig = verwerfen
}
/** OCR-Zeilen [{words:[{t,c}]}] → bestätigte Schildzeilen */
export function readLines(lines, names, minConf = 60) {
  const out = []; for (const l of lines) { const W = l.words.filter(w => /[\p{L}\d]/u.test(w.t)); let i = 0;
    while (i < W.length) { let hit = null; for (let n = Math.min(5, W.length - i); n > 0 && !hit; n--) { const s = W.slice(i, i + n), c = s.reduce((a, w) => a + w.c * w.t.length, 0) / s.reduce((a, w) => a + w.t.length, 0); if (!/^\p{L}/u.test(s[0].t) || s.some(w => /\d/.test(w.t))) continue; const m = matchName(s.map(w => w.t).join(' '), names), sure = m && m.score === 1 && bare(m.name).length > 4 && m.ref.close; /* buchstabengenau und Ort liegt gleich hier */ if (sure) hit = { ...m, n, c: Math.max(c, 78) }; else if (m && m.ref.close && m.score >= .84) hit = { ...m, n, c: Math.max(c, 65) }; else if (m && c >= (bare(m.name).length < 6 ? Math.max(80, minConf) : minConf)) hit = { ...m, n, c }; }
      if (!hit) { i++; continue; } i += hit.n; if (/^(str|gasse|weg$|platz|allee|ring$)/i.test(W[i]?.t || '')) continue; /* Straßenname */ let km = null; const r = W.slice(i, i + 2), s = r.map(w => w.t).join(' '), k = /^(\d{1,3}(?:[.,]\d)?)\s*(km)?\b/i.exec(s); if (k && r[0].c >= 75 && !/^0\d/.test(k[1])) { km = k[1]; i++; }
      out.push({ name: hit.name, ref: hit.ref, km, conf: hit.score * hit.c / 100 }); } }
  return out;
}
/** mehrere Lesungen eines Bilds vereinen; reihenfolge der ausführlichsten Lesung */
export function uniteHits(L) { const A = [...L].sort((a, b) => b.length - a.length)[0] || [], out = []; for (const h of [...A, ...L.flat()]) { const o = out.find(o => bare(o.name) === bare(h.name)); if (o) { o.km ??= h.km; continue; } const k = L.map(l => l.find(q => bare(q.name) === bare(h.name))?.conf || 0); out.push({ ...h, conf: 1 - k.reduce((s, c) => s * (1 - c * .9), 1) }); } return out; }
/** Ortstafel oder Wegweiser? cc = Land, hits aus readLines, total = Zahl der OCR-Wörter mit ≥3 Buchstaben */
export function signKind(hits, col, aspect, cc, local, value = '') {
  if (hits.length === 1 && hits[0].km == null && local && aspect > 1 && aspect < 4.2 && !/direction|bicycle/.test(value)) {
    if (cc === 'DE' && col.bgName === 'yellow') return 'town'; if (cc === 'AT' && col.bgName === 'white' && col.frame === 'blue') return 'town'; if (cc === 'IT' && col.bgName === 'white' && col.fgName !== 'white') return 'town'; }
  return 'dest';
}

// ---------- SegFormer (Cityscapes) – nur wenn die Modelldatei vorhanden ist
const CITY = [K.paved, K.paved, K.building, K.wall, K.fence, K.pole, K.sign, K.sign, K.veg, K.terrain, K.sky, ...Array(8).fill(K.other)];
let seg; export const hasModel = () => { try { return fs.statSync(MODEL).size > 1e6; } catch { return false; } };
async function runSeg(s, rgb, w, h) {
  const t = new Float32Array(w * h * 3), M = [.485, .456, .406], S = [.229, .224, .225]; for (let k = 0; k < 3; k++) for (let i = 0; i < w * h; i++) t[k * w * h + i] = (rgb[i * 3 + k] / 255 - M[k]) / S[k];
  const r = Object.values(await s.run({ [s.inputNames[0]]: new seg.ort.Tensor('float32', t, [1, 3, h, w]) }))[0], [, C, oh, ow] = r.dims, a = new Uint8Array(ow * oh), d = r.data; for (let i = 0; i < ow * oh; i++) { let b = 0; for (let c = 1; c < C; c++) if (d[c * ow * oh + i] > d[b * ow * oh + i]) b = c; a[i] = CITY[b] ?? K.none; } return { a, ow, oh };
}
/** lädt das Modell, misst DirectML gegen CPU und nimmt das schnellere, sofern die Ergebnisse übereinstimmen */
export async function loadSeg(sample, log = console.log) {
  if (seg) return seg; const ort = (await import('onnxruntime-node')).default; seg = { ort }; const t = {}, res = {}, S = {};
  for (const ep of ['cpu', 'dml']) try { S[ep] = await ort.InferenceSession.create(MODEL, { executionProviders: [ep], ...(process.env.SCAN_THREADS && { intraOpNumThreads: +process.env.SCAN_THREADS }) }); /* parallele Prozesse teilen sich die Kerne */ await runSeg(S[ep], sample.rgb, sample.w, sample.h); const a = performance.now(); res[ep] = await runSeg(S[ep], sample.rgb, sample.w, sample.h); t[ep] = performance.now() - a; } catch (e) { log(`SegFormer ${ep}: ${e.message}`); }
  let same = 0; if (res.dml && res.cpu) { for (let i = 0; i < res.cpu.a.length; i++) same += res.cpu.a[i] === res.dml.a[i]; same /= res.cpu.a.length; } seg.ep = res.dml && (!res.cpu || same > .97 && t.dml < t.cpu) ? 'dml' : 'cpu'; seg.s = S[seg.ep]; await S[seg.ep === 'dml' ? 'cpu' : 'dml']?.release?.(); if (!seg.s) { seg = undefined; throw new Error('SegFormer nicht ladbar'); } log(`SegFormer: ${seg.ep} (cpu ${t.cpu | 0} ms, dml ${t.dml | 0} ms, gleich ${(same * 100).toFixed(1)} %)`); return seg;
}
/** Maske w×h aus dem Modell (Quellbild W×H); Panoramen: ±45° Höhe in sechs überlappenden 90°-Fenstern */
export async function segformerMask(rgb, W, H, w, h, pano, log) {
  const iw = pano ? 768 : 1024, ih = 768, out = new Uint8Array(w * h), img = () => sharp(rgb, { raw: { width: W, height: H, channels: 3 } });
  const seg1 = async b => { const s = await loadSeg({ rgb: b, w: iw, h: ih }, log); return runSeg(s.s, b, iw, ih); };
  if (!pano) { const { a, ow, oh } = await seg1(await img().resize(iw, ih, { fit: 'fill' }).raw().toBuffer()); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = a[(y * oh / h | 0) * ow + (x * ow / w | 0)]; return out; }
  const tw = W >> 2, th = H >> 1, y0 = H >> 2, tile = Buffer.alloc(tw * th * 3);
  for (let k = 0; k < 6; k++) { const x0 = Math.round(W * k / 6 - tw / 2 + W); for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) { const o = ((y0 + y) * W + (x0 + x) % W) * 3, p = (y * tw + x) * 3; tile[p] = rgb[o]; tile[p + 1] = rgb[o + 1]; tile[p + 2] = rgb[o + 2]; }
    const { a, ow, oh } = await seg1(await sharp(tile, { raw: { width: tw, height: th, channels: 3 } }).resize(iw, ih, { fit: 'fill' }).raw().toBuffer());
    for (let y = h >> 2; y < h * 3 >> 2; y++) for (let x = 0; x < w; x++) { if (Math.round(x / w * 6) % 6 !== k) continue; const d = ((x / w - k / 6 + 1.5) % 1) - .5; out[y * w + x] = a[((y / h - .25) * 2 * oh | 0) * ow + ((d + .125) * 4 * ow | 0)]; } }
  return out;
}
