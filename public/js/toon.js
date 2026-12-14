import * as THREE from 'three'; import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const C = new THREE.Color(); const paint = (g, c) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); C.set(c); const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([C.r, C.g, C.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
export const merge = L => { const g = mergeGeometries(L); g.shared = true; return g; };
export const box = (w, h, d, c, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) => paint(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateZ(rz).rotateY(ry).translate(x, y, z), c);
export const cyl = (a, b, h, s, c, x = 0, y = 0, z = 0, rx = 0, rz = 0) => paint(new THREE.CylinderGeometry(a, b, h, s).rotateX(rx).rotateZ(rz).translate(x, y, z), c);
export const cone = (r, h, s, c, x = 0, y = 0, z = 0) => paint(new THREE.ConeGeometry(r, h, s).translate(x, y, z), c);
export const ico = (r, d, c, x = 0, y = 0, z = 0, sx = 1, sy = 1) => paint(new THREE.IcosahedronGeometry(r, d).scale(sx, sy, sx).translate(x, y, z), c);
const M = {}; export const mat = (dbl = false, smooth = false) => M[dbl + '' + smooth] ??= new THREE.MeshLambertMaterial({ vertexColors: true, side: dbl ? THREE.DoubleSide : THREE.FrontSide, flatShading: !smooth });
const memo = f => { let g; return () => g ??= f(); };
export const G = {
  lamp: memo(() => merge([cyl(.05, .08, 5, 6, '#5a6468', 0, 2.5, 0), box(.1, .1, .9, '#5a6468', 0, 5, .4), box(.24, .1, .5, '#fff2c0', 0, 4.95, .8)])),
  bench: memo(() => merge([box(1.6, .07, .42, '#a8713f', 0, .45, 0), box(1.6, .34, .06, '#a8713f', 0, .74, -.22), box(.08, .45, .4, '#4d5357', -.6, .22, 0), box(.08, .45, .4, '#4d5357', .6, .22, 0)])),
  bus: memo(() => merge([cyl(.04, .04, 2.7, 6, '#8a9296', 0, 1.35, 0), cyl(.3, .3, .05, 16, '#1d7a43', 0, 2.6, 0, Math.PI / 2), cyl(.25, .25, .06, 16, '#ffd21f', 0, 2.6, 0, Math.PI / 2), box(.4, .5, .04, '#f7f7f2', 0, 1.6, 0)])),
  signal: memo(() => merge([cyl(.06, .06, 3, 6, '#5d666b', 0, 1.5, 0), box(.3, .85, .25, '#23292c', 0, 3, 0), ico(.09, 1, '#c8372d', 0, 3.27, .12), ico(.09, 1, '#8a6a1c', 0, 3, .12), ico(.09, 1, '#37b24d', 0, 2.73, .12)])),
  tower: memo(() => { const L = [], c = '#8b969b'; for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const g = new THREE.BoxGeometry(.22, 30, .22); g.rotateZ(x * .075).rotateX(-z * .075).translate(x * 1.5, 15, z * 1.5); L.push(paint(g, c)); } for (let y = 3; y < 28; y += 4) { const w = 5 - y * .15; for (let k = 0; k < 4; k++) L.push(box(w, .12, .12, c, k % 2 ? 0 : 0, y, 0, k * Math.PI / 4)); } L.push(box(13, .35, .35, c, 0, 26, 0), box(9, .3, .3, c, 0, 29, 0)); return merge(L); }),
  pole: memo(() => merge([cyl(.1, .14, 8, 6, '#8a6747', 0, 4, 0), box(1.6, .12, .12, '#6f5238', 0, 7.6, 0)])),
  cross: memo(() => merge([box(.16, 2.9, .12, '#7a5233', 0, 1.45, 0), box(1.1, .14, .12, '#7a5233', 0, 2.2, 0), box(.9, .3, .7, '#a8a49b', 0, .15, 0), box(.75, .08, .5, '#5c3c25', -.32, 2.95, 0, 0, 0, .6), box(.75, .08, .5, '#5c3c25', .32, 2.95, 0, 0, 0, -.6)])),
  shrine: memo(() => merge([box(1.3, 2.1, 1.1, '#f5f0e2', 0, 1.05, 0), box(.7, .9, .05, '#4f7fa6', 0, 1.3, .56), cone(1.15, .9, 4, '#9b4a36', 0, 2.5, 0)])),
  fountain: memo(() => merge([cyl(1.1, 1, .7, 12, '#b3aea4', 0, .35, 0), cyl(.95, .95, .05, 12, '#63b3d9', 0, .7, 0), cyl(.15, .22, 1.5, 8, '#a39e94', 0, .75, 0), ico(.2, 1, '#b3aea4', 0, 1.55, 0)])),
  bollard: memo(() => merge([cyl(.07, .08, .9, 8, '#c9463b', 0, .45, 0), cyl(.075, .078, .16, 8, '#ffffff', 0, .66, 0)])),
  wind: memo(() => { const L = [cyl(1.4, 2.3, 90, 10, '#f2f4f5', 0, 45, 0), box(3, 3, 8, '#e9edef', 0, 91, 1)]; for (let k = 0; k < 3; k++) { const g = new THREE.BoxGeometry(2, 42, .4).translate(0, 21, 5.2).rotateZ(k * 2.094 + .4).translate(0, 91, 0); L.push(paint(g, '#fbfcfc')); } return merge(L); }),
  pier: memo(() => merge([box(1, 1, 1, '#9a958b')])),
  watertower: memo(() => merge([cyl(5.2, 6, 26, 16, '#9c4f3c', 0, 13, 0), cyl(7.6, 5.4, 4, 16, '#8a4434', 0, 28, 0), cyl(7.6, 7.6, 8, 16, '#a85842', 0, 34, 0), cone(8.3, 6, 16, '#4b4f57', 0, 41, 0), cyl(1.4, 1.4, 3, 8, '#e9e2d2', 0, 44.5, 0), cone(1.9, 3, 8, '#4b4f57', 0, 47.5, 0)])),
};
let grad; export const gradient = () => { if (grad) return grad; grad = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat); grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true; return grad; };
export const toonMat = c => new THREE.MeshToonMaterial({ color: c, gradientMap: gradient() });
