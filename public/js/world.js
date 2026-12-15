// Welt: LOD-Gelände bis zum Horizont, Wälder, Häuser, Straße, Brücken, Tunnel
import { RoadProfile } from './util.js';
import * as THREE from 'three'; import { buildSign } from './signs.js'; import { G, mat, merge, box, cyl, cone, ico } from './toon.js'; import { cityLife, showParked } from './city.js';
const SPLIT = { 65536: 46000, 16384: 11000, 4096: 1250, 1024: 260 };
const W = [new Worker('/js/worker.js', { type: 'module' }), new Worker('/js/worker.js', { type: 'module' }), new Worker('/js/worker.js', { type: 'module' })]; let seq = 0, wi = 0; const wait = new Map(); for (const w of W) w.onmessage = e => { const p = wait.get(e.data.n); wait.delete(e.data.n); e.data.err ? p[1](new Error(e.data.err)) : p[0](e.data.r); };
const ask = m => new Promise((y, n) => { const i = ++seq; wait.set(i, [y, n]); W[wi++ % W.length].postMessage({ n: i, ...m }); });
const loader = new THREE.ImageBitmapLoader(); loader.setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
// --- gemeinsamer Dunst (Luftperspektive) statt Standardnebel ---
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n uniform vec3 fogColor; varying float vFogDepth; uniform float fogNear; uniform float fogFar;\n#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG\n float hz = 1.0 - exp(-vFogDepth / fogFar); gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(vec3(.40,.60,.84), fogColor, smoothstep(.35,1.0,hz)), hz * .93);\n#endif`;
export const tunnelU = { pts: { value: Array.from({ length: 24 }, () => new THREE.Vector4(0, 0, 0, 0)) }, n: { value: 0 } };
function groundMat(tex, far) {
  const m = far ? new THREE.MeshBasicMaterial({ map: tex }) : new THREE.MeshLambertMaterial({ map: tex });
  m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <project_vertex>', `vec4 wP = modelMatrix * vec4(transformed, 1.0); vW = wP.xyz; float dd = distance(wP.xz, cameraPosition.xz); wP.y -= dd * dd / 14650000.0; vec4 mvPosition = viewMatrix * wP; gl_Position = projectionMatrix * mvPosition;`);
    /* Waldflächen: Baumkronen als Zellmuster in Weltkoordinaten, scharf in jeder Entfernung, ausgeblendet wo sie flimmern würden */ s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n { float mpp = length(fwidth(vW.xz)), k = smoothstep(.02, .08, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * (1. - smoothstep(1.2, 3.5, mpp)) * smoothstep(40., 90., distance(vW, cameraPosition)); if (k > 0.) { vec2 p = vW.xz / 7., ip = floor(p), fp = fract(p), mo = vec2(0.); float md = 9.; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 o = vec2(float(i), float(j)), q = o + vec2(crh(ip + o), crh(ip + o + 17.3)) * .8 + .1 - fp; float dd = dot(q, q); if (dd < md) { md = dd; mo = q; } } float lit = mix(.7, 1.1, 1. - smoothstep(.12, .75, md)) - dot(mo, vec2(.7, .7)) * .3; diffuseColor.rgb *= mix(1., lit, k * .9); } }').replace('#include <common>', '#include <common>\n float crh(vec2 p){ return fract(sin(dot(mod(p, 4096.), vec2(27.619, 57.583))) * 43758.5453); }' + (far ? '\nvarying vec3 vW;' : ''));
    if (!far) { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n { float dz = distance(vW, cameraPosition), fd = 1. - smoothstep(12., 70., dz); if (fd > 0.) { vec2 g = vMapUv * 256.; float a = gh(floor(g * 9.)), b = gh(floor(g * vec2(31., 17.))), c = gh(floor(g * 2.3) + 5.); float gr = smoothstep(.0, .09, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)); diffuseColor.rgb *= (1. - .32 * gr) * (1. + fd * ((a - .5) * mix(.05, .16, gr) + (b - .5) * mix(.05, .26, gr) + (c - .5) * .07)); } }`).replace('#include <common>', '#include <common>\n float gh(vec2 p){ return fract(sin(dot(mod(p, 4096.), vec2(12.9898,78.233))) * 43758.5453); }'); s.uniforms.tP = tunnelU.pts; s.uniforms.tN = tunnelU.n; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform vec4 tP[24]; uniform int tN;').replace('void main() {', 'void main() {\n for (int i = 0; i < 24; i++) { if (i >= tN) break; if (distance(vW.xz, tP[i].xz) < tP[i].w && vW.y > tP[i].y - .3 && vW.y < tP[i].y + 4.6) discard; }'); } };
  m.customProgramCacheKey = () => far ? 'gf2' : 'gn2'; return m;
}
// --- Hausmaterial: Fenster/Türen prozedural aus Atlas ---
let houseMat; function houses() { if (houseMat) return houseMat; const S = 256, c = document.createElement('canvas'); c.width = S * 4; c.height = S; const g = c.getContext('2d'); const win = (x, w, h, y, sh) => { g.fillStyle = '#fdfaf2'; g.fillRect(x + S / 2 - w / 2 - 9, y - 9, w + 18, h + 20); g.fillStyle = '#4d6f8c'; g.fillRect(x + S / 2 - w / 2, y, w, h); const q = g.createLinearGradient(x, y, x + w, y + h); q.addColorStop(0, '#a9cfe4'); q.addColorStop(.5, '#6f9ab8'); q.addColorStop(1, '#456783'); g.fillStyle = q; g.fillRect(x + S / 2 - w / 2, y, w, h); g.fillStyle = '#fdfaf2'; g.fillRect(x + S / 2 - 4, y, 8, h); g.fillRect(x + S / 2 - w / 2, y + h * .34, w, 7); if (sh) { g.fillStyle = sh; g.fillRect(x + S / 2 - w / 2 - 46, y - 6, 36, h + 12); g.fillRect(x + S / 2 + w / 2 + 10, y - 6, 36, h + 12); } };
  win(0, 92, 116, 66); win(S, 84, 120, 62, '#4f7a4c'); g.fillStyle = '#6b4a32'; g.fillRect(2 * S + 78, 50, 100, 206); g.fillStyle = '#8b6443'; g.fillRect(2 * S + 88, 62, 80, 80); g.fillStyle = '#bcd9e6'; g.fillRect(2 * S + 98, 72, 60, 44); g.fillStyle = '#5d666d'; g.fillRect(3 * S + 20, 60, 216, 62); g.fillStyle = '#9fc2d4'; for (let i = 0; i < 4; i++) g.fillRect(3 * S + 26 + i * 53, 66, 46, 50);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = true; t.anisotropy = 4;
  houseMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); houseMat.onBeforeCompile = s => { s.uniforms.at = { value: t }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float kind; varying float vK; varying vec2 vB;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = kind; vB = uv; if (kind == 2. && length(normal.xz) > .05) { vec2 dir = normalize(normal.xz); vB = vec2(dot(position.xz, vec2(-dir.y, dir.x)), dot(position.xz, dir)); }'); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vK; varying vec2 vB; uniform sampler2D at; float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }`).replace('#include <color_fragment>', `#include <color_fragment>
   vec2 cB = floor(vB), fB = fract(vB); int code = int(vK + .5), k = code % 10, floors = code / 10; vec2 gx = dFdx(vB) * vec2(.25, 1.), gy = dFdy(vB) * vec2(.25, 1.);
   if (k == 0 || k == 3 || k == 6) { if (vB.y > .02 && (floors == 0 || vB.y < float(floors))) { float rn = h2(cB), house = h2(vec2(floor(vB.x / 64.), 3.)); // Mauerwerk nur an rötlichen Fassaden im Nahbereich.
     float nearWall = 1. - smoothstep(18., 55., vViewPosition.z);
     if (nearWall > 0. && diffuseColor.r > diffuseColor.g * 1.45 && k != 3) {
       vec2 p = vB * vec2(12., 36.);
       p.x += mod(floor(p.y), 2.) * .5;
       vec2 edge = abs(fract(p) - .5);
       float grout = smoothstep(.44, .49, max(edge.x, edge.y));
       diffuseColor.rgb *= 1. + nearWall * (.14 * (h2(floor(p)) - .5) + .21 * grout);
     }
     float col = k == 3 ? 3. : (cB.y < .5 && rn < .16) ? 2. : (k == 0 && house > .84 ? 1. : 0.); bool blank = k == 3 ? (cB.y < .5 && rn < .5) : rn > .9; if (!blank) { vec4 a = textureGrad(at, vec2((col + clamp(fB.x, .01, .99)) * .25, fB.y), gx, gy); float shade = .62 + .35 * h2(cB + 42.);
       diffuseColor.rgb = mix(diffuseColor.rgb, a.rgb * shade, a.a); } } diffuseColor.rgb *= .66 + .34 * smoothstep(0., .33, vB.y);
     if (floors > 0) diffuseColor.rgb *= .78 + .22 * smoothstep(0., .15, abs(float(floors) - vB.y)); if (k == 6) { if (vB.y < 1.) diffuseColor.rgb *= .9; if (vB.y > .5 && (fB.y < .045 || fB.y > .975)) diffuseColor.rgb = min(diffuseColor.rgb * 1.22, vec3(.95)); } }
   else if (k == 2) {
     // Kleine Tonunterschiede im Dachmaterial verschwinden in der Ferne.
     float fade = 1. - smoothstep(25., 105., vViewPosition.z);
     vec2 tile = vB * vec2(4.5, 3.2);
     vec2 line = abs(fract(tile) - .5) / max(fwidth(tile), vec2(.001));
     diffuseColor.rgb *= 1. - fade * .14 * (1. - smoothstep(.0, .7, min(line.x,line.y)));
   } else if (k == 5) { diffuseColor.rgb *= vB.y < -100. ? 1. : 1.; }`); }; return houseMat; }
// --- Bäume ---
// Rindenfarbe: Rotwert > 1.5 markiert Stamm-Ecken, damit die Laubfarbe der Instanz sie nicht einfärbt
const bark = g => { const c = g.attributes.color; for (let i = 0; i < c.count; i++) c.setXYZ(i, 2, 1, 1); return g; };
// Krone aus vielen kleinen Laubballen; Normalen zeigen vom Kronenkern weg (weiche Schattierung), unten dunkler als oben
const crown = (n, det, r0, cy, ry, rr) => { const L = []; for (let i = 0; i < n; i++) { const t = (i + .5) / n, y = 1 - 2 * t, a = i * 2.39996, q = Math.sqrt(1 - y * y), j = .8 + .4 * Math.abs(Math.sin(i * 12.9)); L.push(ico(r0 * j, det, '#ffffff', Math.cos(a) * q * rr, cy + y * ry, Math.sin(a) * q * rr, 1, .86)); }
  L.push(ico(rr * .95, 0, '#ffffff', 0, cy, 0, 1, ry / rr)); const g = merge(L), p = g.attributes.position, m = g.attributes.normal, c = g.attributes.color, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = Math.max(0, Math.min(1, (y - cy + ry + r0) / (2 * (ry + r0)))), s = (.56 + .48 * k) * (.93 + .14 * Math.abs(Math.sin(x * 37 + y * 23 + z * 41))); v.set(x / (rr + r0), (y - cy) / (ry + r0) + .12, z / (rr + r0)).normalize(); m.setXYZ(i, v.x, v.y, v.z); c.setXYZ(i, s, s, s); } return g; };
const treeG = {}; function treeGeos() { if (treeG.n) return treeG; const T = '#ffffff';
  const leafHi = merge([bark(cyl(.011, .022, .5, 7, T, 0, .23, 0)), bark(cyl(.005, .01, .24, 5, T, .06, .45, .02, 0, -.5)), bark(cyl(.005, .01, .24, 5, T, -.06, .46, -.02, 0, .5)), crown(10, 1, .15, .67, .19, .22)]), leafLo = merge([crown(5, 0, .19, .67, .15, .16), bark(cyl(.012, .022, .45, 3, T, 0, .2, 0))]);
  const conHi = merge([bark(cyl(.014, .022, .22, 6, T, 0, .1, 0)), cone(.24, .42, 8, '#c9c9c9', 0, .34, 0), cone(.19, .38, 8, '#e2e2e2', 0, .55, 0), cone(.13, .36, 8, '#ffffff', 0, .8, 0)]), conLo = merge([cone(.22, .9, 5, '#e4e4e4', 0, .55, 0)]), cyp = merge([bark(cyl(.03, .03, .1, 5, T, 0, .05, 0)), ico(.1, 1, '#dddddd', 0, .52, 0, 1, 4.7)]);
  const distant = merge([ico(.36, 0, '#e6e6e6', 0, .66, 0, 1, .95), bark(cyl(.012, .022, .45, 3, T, 0, .2, 0))]);
  const slender = ico(.1, 0, '#dddddd', 0, .52, 0, 1, 4.7);
  return Object.assign(treeG, { distant: [distant, conLo, distant, slender], n: 1, hi: [leafHi, conHi, leafHi, cyp], lo: [leafLo, conLo, leafLo, slender] }); }
const AHEAD = { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, 1, 0)) }; // nächste Streckenpunkte im Blickraum, w = Wegbreite
// Mipmaps mitteln das Laubmuster auf Distanz, die Textur bleibt am Baum verankert.
function foliageTexture() {
  const size = 128, data = new Uint8Array(size * size);
  let seed = 1349;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
const foliage = foliageTexture();
const WIND = { value: 0 }; export const wind = WIND; const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true }); treeMat.onBeforeCompile = s => { s.uniforms.uT = WIND; s.uniforms.uA = AHEAD; s.uniforms.leaves = { value: foliage }; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uA[12]; uniform sampler2D leaves; varying vec3 vLeaf; varying float vFar;'); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT; varying vec3 vLeaf; varying float vFar;').replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\n vec3 local = mat3(instanceMatrix) * position; vLeaf = color.r > 1.5 ? vec3((local.x + local.z * .72) * 4., local.y * .38, 0.) : vec3(local.xz + local.y * vec2(.62, .83), 1.); float ph = instanceMatrix[3].x * .13 + instanceMatrix[3].z * .17; float sw = sin(uT * 1.3 + ph) * .012 + sin(uT * 2.9 + ph * 2.) * .005; /* Fernmodus: Kronen breiter (geschlossenes Kronendach), Stämme werden dunkles Unterholz */ vFar = smoothstep(30., 85., distance((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz, cameraPosition)); if (color.r < 1.5) transformed.xz *= 1. + .3 * vFar; else vColor.rgb = mix(vColor.rgb, vec3(.09, .14, .06), vFar); transformed.x += sw * position.y * position.y; transformed.z += sw * .6 * position.y;\n#endif').replace('#include <color_vertex>', '#include <color_vertex>\n vFar = 0.; if (color.r > 1.5) vColor.rgb = vec3(.095, .071, .051);'); /* Laub zwischen Kamera und Fahrer wird gerastert ausgeblendet */ s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n if (vLeaf.z > .5) diffuseColor.rgb *= 1. - .12 * vFar;\n { float leaf = texture2D(leaves, vLeaf.xy * .115).r * .26 + texture2D(leaves, vLeaf.xy * .031).r * .22; diffuseColor.rgb *= 1. + (leaf - .24) * mix(2.4, 1., vLeaf.z) * (1. - smoothstep(25., 110., vViewPosition.z)); float dz = vViewPosition.z, ax = length(vViewPosition.xy), k = (1. - smoothstep(7., 9., dz)) * (1. - smoothstep(.85, 1.65, ax)); if (dz < 120.) for (int i = 0; i < 12; i++) { float D = length(uA[i].xyz); if (uA[i].w <= 0.) continue; vec3 u = uA[i].xyz / D; float t = dot(vViewPosition, u); if (t > 0. && t < D - 2.5) { float rr = min(uA[i].w, 1.5) * t / D + .12; k = max(k, .86 * (1. - smoothstep(rr, rr * 1.45, length(vViewPosition - u * t)))); } } vec2 q = mod(floor(gl_FragCoord.xy), 4.); float d4 = fract((q.x * 5. + q.y * 7. + mod(q.x * q.y, 3.) * 3.) / 16. + .03); if (k > d4 + .02) discard; }'); };
// Gras, Blumen, Büsche
const blades = (n, h, sp, fl = 0) => { const P = [], C = [], N = []; for (let i = 0; i < n; i++) { const a = i * 2.4, r = sp * (.25 + .75 * ((i * .618) % 1)), x = Math.cos(a) * r, z = Math.sin(a) * r, t = a + 1.2, w = .018 + h * .035, H = h * (.65 + .5 * ((i * .37) % 1)), lx = x + Math.cos(a) * H * .3, lz = z + Math.sin(a) * H * .3; P.push(x - Math.cos(t) * w, -.04, z - Math.sin(t) * w, x + Math.cos(t) * w, -.04, z + Math.sin(t) * w, lx, H, lz); C.push(.62, .62, .62, .62, .62, .62, 1.12, 1.12, 1.12); if (i < fl) { const q = .045; for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) for (const k of [a, b, c]) { P.push(lx + [-q, q, q, -q][k], H + .01 + [0, .02, 0, .02][k], lz + [-q, -q, q, q][k]); C.push(2, 1, 1); } } } for (let i = 0; i < P.length / 3; i++) N.push(0, 1, 0); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.shared = true; return g; };
const hedgeLo = ico(.54, 0, '#eeeeee', 0, .49, 0);
let floraG; const flora = () => { if (floraG) return floraG; const b = crown(6, 0, .3, .5, .26, .3); return floraG = [blades(11, .2, .34), blades(13, .46, .3), blades(10, .26, .34, 5), b]; };
const grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); grassMat.onBeforeCompile = s => { s.uniforms.uT = WIND; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <begin_vertex>', '#include <begin_vertex>\n float ph = instanceMatrix[3].x * .5 + instanceMatrix[3].z * .7; transformed.x += max(0., position.y) * (sin(uT * 2.1 + ph) * .12 + sin(uT * 4.7 + ph * 1.7) * .05);').replace('#include <color_vertex>', '#include <color_vertex>\n if (color.r > 1.5) { float q = fract(instanceMatrix[3].x * 3.71 + instanceMatrix[3].z * 1.93); vColor.rgb = q < .4 ? vec3(.95,.95,.9) : q < .72 ? vec3(.95,.72,.08) : q < .88 ? vec3(.42,.2,.6) : vec3(.8,.12,.1); }').replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n transformedNormal = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);'); s.fragmentShader = s.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;').replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); };
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S3 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), CC = new THREE.Color();
function plant(list, far, hi, distant = far) { const g = treeGeos(), out = []; for (let ty = 0; ty < 4; ty++) { const L = []; for (let i = 0; i < list.length; i += 9) if ((list[i + 4] | 0) === ty) L.push(i); if (!L.length) continue; const m = new THREE.InstancedMesh((hi ? g.hi : distant ? g.distant : g.lo)[ty], treeMat, L.length); L.forEach((i, k) => { const h = list[i + 3] * (far ? 1.15 : 1), a = (list[i] * 7.13 + list[i + 2] * 3.7) % 6.28, cr = list[i + 8], w = cr && !far ? Math.min(h * 1.1, Math.max(h * .23, cr * 2 / (ty === 1 ? .48 : .72))) : h * (far ? 1.9 : ty === 3 ? 1 : .82 + .3 * Math.abs(Math.sin(a * 5))); M4.compose(V.set(list[i], list[i + 1] - .15, list[i + 2]), Q.setFromAxisAngle(UP, a), S3.set(w, h, w)); m.setMatrixAt(k, M4);
      CC.setRGB(list[i + 5], list[i + 6], list[i + 7], THREE.SRGBColorSpace); const l = Math.max(CC.r, CC.g, CC.b, .02), t = .23 + .09 * Math.sin(a * 9), base = ty === 1 ? [.045, .115, .063] : ty === 3 ? [.05, .13, .06] : [.095 + .038 * Math.sin(a * 3), .21 + .045 * Math.sin(a * 9), .048]; CC.setRGB(base[0] * (1 - t) + CC.r / l * .17 * t, base[1] * (1 - t) + CC.g / l * .21 * t, base[2] * (1 - t) + CC.b / l * .1 * t); m.setColorAt(k, CC); }); m.castShadow = !!hi; m.receiveShadow = !far; m.computeBoundingSphere(); out.push(m); } return out; }
export class World {
  constructor(near, far, route, q) { Object.assign(this, { near, far, r: route, q, o: new THREE.Vector3(), tiles: new Map(), cells: new Map(), busy: 0, objs: new THREE.Group(), road: new Map(), show: new Set() }); this.profile = new RoadProfile(route);
    const dx = route.x[0] - route.x.at(-1), dz = route.z[0] - route.z.at(-1);
    const gap = Math.hypot(dx, dz);
    this.loop = gap < 2 * route.step && Math.abs(route.y[0] - route.y.at(-1)) < 1 &&
      (gap < .2 || [0, route.n - 1].every(i => {
        const [tx, tz] = this.frame(i);
        return (tx * dx + tz * dz) > .5 * gap;
      })); near.add(this.objs); this.base = `/r/${route.id}`; this.ver = route.osm ? 1 : 0; }
  dispose() { for (const t of this.tiles.values()) this.drop(t); this.tiles.clear(); for (const c of this.cells.values()) if (c.g) this.kill(c.g); this.cells.clear(); for (const g of this.road.values()) this.kill(g); this.road.clear(); this.near.remove(this.objs); this.dead = true; }
  kill(g) { g.parent?.remove(g); g.traverse(m => { if (m.isInstancedMesh) m.dispose(); else if (m.geometry && !m.geometry.shared) m.geometry.dispose(); if (m.userData.ownMat) { m.material.map?.dispose(); m.material.dispose(); } }); }
  drop(t) { if (t.m) { t.m.parent?.remove(t.m); t.m.geometry.dispose(); t.m.material.map?.source?.data?.close?.(); t.m.material.map?.dispose(); t.m.material.dispose(); } for (const k of ['hi', 'lo', 'distant']) t[k]?.forEach(m => { m.parent?.remove(m); m.dispose(); }); t.ch?.forEach(c => { for (const k of ['hi', 'lo']) c[k]?.forEach(m => { m.parent?.remove(m); m.dispose(); }); }); t.gone = true; }
  place(obj, x, y, z) { obj.userData.abs = [x, y, z]; obj.position.set(x - this.o.x, y, z - this.o.z); }
  rebase(x, z) { const n = new THREE.Vector3(Math.round(x / 512) * 512, 0, Math.round(z / 512) * 512); if (n.equals(this.o)) return; this.o.copy(n); const f = g => { for (const c of g.children) if (c.userData.abs) this.place(c, ...c.userData.abs); }; f(this.near); f(this.far); f(this.objs); }
  key(s, x, z) { return s + '/' + x + '_' + z; }
  async load(s, ix, iz, pr) { const k = this.key(s, ix, iz); if (this.tiles.has(k)) return; const t = { s, ix, iz, k, state: 0, used: performance.now() }; this.tiles.set(k, t); this.busy++;
    try { const u = `${this.base}/t/${s}/${ix}_${iz}`; const g = await ask({ k: 'tile', url: u + (s === 256 ? '.bin?canopy=1' : '.bin'), size: s }); const bm = await loader.loadAsync(u + '.webp'); if (this.dead || t.gone) { bm.close?.(); return; }
      const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.BufferAttribute(g.pos, 3)); ge.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3)); ge.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2)); ge.setIndex(new THREE.BufferAttribute(g.idx, 1));
      t.full = g.full;
      t.threshold = Math.max(420, g.error * 650);
      ge.setDrawRange(0, t.full); ge.boundingSphere = new THREE.Sphere(new THREE.Vector3(s / 2, (g.lo + g.hi) / 2 - (s > 4096 ? 400 : 0), s / 2), Math.hypot(s * .71, (g.hi - g.lo) / 2 + s * .04 + (s > 4096 ? 800 : 5)));
      const tx = new THREE.Texture(bm); tx.flipY = false; tx.colorSpace = THREE.SRGBColorSpace; tx.generateMipmaps = true; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.anisotropy = s <= 1024 ? 8 : 4; tx.needsUpdate = true; const far = s > 1024; t.m = new THREE.Mesh(ge, groundMat(tx, far)); t.m.receiveShadow = !far; t.m.visible = false; this.place(t.m, ix * s, 0, iz * s); (far ? this.far : this.near).add(t.m); t.h = g.h; t.N = g.N; t.trees = this.clearView(g.trees, ix * s, iz * s); t.state = 1;
    } catch (e) { t.state = 2; t.retry = performance.now() + 15000; } finally { this.busy--; } }
  /** Kronen aus dem Lichtraum der Strecke halten: [dx, y, dz, Höhe, Art, r, g, b, Kronenradius] */
  clearView(L, x0, z0) { if (!L?.length) return L; const r = this.r; if (!this.ix) { this.ix = new Map(); for (let i = 0; i < r.n; i++) { if (r.flag[i] === 2) continue; const k = (Math.floor(r.x[i] / 32)) + '_' + Math.floor(r.z[i] / 32); (this.ix.get(k) || this.ix.set(k, []).get(k)).push(i); } } const out = Array.from(L), keep = [];
    for (let a = 0; a < out.length; a += 9) { const x = x0 + out[a], z = z0 + out[a + 2], cx = Math.floor(x / 32), cz = Math.floor(z / 32); let bd = 256, bi = -1; for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) for (const i of this.ix.get((cx + p) + '_' + (cz + q)) || []) { const d = (r.x[i] - x) ** 2 + (r.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
      if (bi >= 0) {
        // Senkrecht zur Wegachse versetzen, nicht radial vom nächsten GPX-Punkt.
        let dx = x - r.x[bi], dz = z - r.z[bi];
        for (const j of [bi - 1, bi + 1]) {
          if (j < 0 || j >= r.n || r.skipAt.has(Math.max(bi, j))) continue;
          const vx = r.x[j] - r.x[bi], vz = r.z[j] - r.z[bi], l2 = vx * vx + vz * vz;
          if (!l2 || l2 > 400) continue;
          const t = Math.min(1, Math.max(0, ((x - r.x[bi]) * vx + (z - r.z[bi]) * vz) / l2));
          const ex = x - r.x[bi] - t * vx, ez = z - r.z[bi] - t * vz;
          if (ex * ex + ez * ez < bd) { dx = ex; dz = ez; bd = ex * ex + ez * ez; }
        }
        let h = out[a + 3]; const ty = out[a + 4] | 0, d = Math.sqrt(bd), W = this.smoothW(bi) / 2, clear = W + .25, rad = out[a + 8] || h * (ty === 1 ? .24 : ty === 3 ? .1 : .36);
        if (d < clear + .9) { const m = clear + .9 - d, l = d || 1; if (d < .001) continue; out[a] += dx / l * m; out[a + 2] += dz / l * m; } const room = Math.max(.9, d - clear);
        if (rad > room && (ty === 1 || ty === 3 || out[a + 1] + h * .30 < r.y[bi] + 3.2)) { const nr = Math.max(room, ty === 1 ? h * .1 : h * .13); if (nr > room) h = Math.max(3.5, room / (ty === 1 ? .1 : .13)); out[a + 3] = h; out[a + 8] = Math.min(nr, room); } }
      for (let k = 0; k < 9; k++) keep.push(out[a + k]); } return keep; }
  /** Streckenverlauf voraus in den Blickraum rechnen (für das Ausblenden von Laub) */
  aim(cam, i) { const r = this.r, v = new THREE.Vector3(); for (let k = 0; k < 12; k++) { const j = i + 2 + Math.round(k * 1.6 + k * k * .07), u = AHEAD.value[k]; if (j >= r.n || Math.hypot(r.x[j] - r.x[i], r.z[j] - r.z[i]) > 400 || r.flag[j] === 2) { u.w = 0; continue; } v.set(r.x[j] - this.o.x, r.y[j] + .4, r.z[j] - this.o.z).applyMatrix4(cam.matrixWorldInverse); u.set(-v.x, -v.y, -v.z, v.z < -3 ? this.smoothW(j) / 2 + 1 : 0); } }
  heightAt(x, z) { for (const s of [256, 1024, 4096, 16384]) { const t = this.tiles.get(this.key(s, Math.floor(x / s), Math.floor(z / s))); if (t?.h) { const st = s / (t.N - 1), fx = Math.min(t.N - 1.001, (x - t.ix * s) / st), fz = Math.min(t.N - 1.001, (z - t.iz * s) / st), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, h = t.h, n = t.N; return (h[j * n + i] * (1 - u) + h[j * n + i + 1] * u) * (1 - v) + (h[(j + 1) * n + i] * (1 - u) + h[(j + 1) * n + i + 1] * u) * v; } } return null; }
  update(cx, cz, now) { // cx/cz absolute Kameraposition
    if (Math.hypot(cx - this.o.x, cz - this.o.z) > 1500) this.rebase(cx, cz); const show = new Set(), want = []; const q = this.q.lod; let pending = 0;
    const D = (s, x, z) => Math.hypot(Math.max(x * s - cx, 0, cx - (x + 1) * s), Math.max(z * s - cz, 0, cz - (z + 1) * s));
    const visit = (s, x, z) => { const d = D(s, x, z), t = this.tiles.get(this.key(s, x, z)); if (t) t.used = now; if (SPLIT[s] && d < SPLIT[s] * q) { const c = s / 4; let ok = true; const kids = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const a = x * 4 + i, b = z * 4 + j, kt = this.tiles.get(this.key(c, a, b)); kids.push([c, a, b]); if (!kt) { want.push([c, a, b, D(c, a, b) + c * .5]); ok = false; } else { kt.used = now; if (kt.state === 0) ok = false; if (kt.state === 2) ok = false; } } if (ok) { for (const k of kids) visit(...k); return true; } if (!t) want.push([s, x, z, d]); if (t?.m) show.add(t); for (const k of kids) if (this.tiles.get(this.key(...k))?.state === 1 && SPLIT[c]) prefetch(...k); return false; } if (!t) want.push([s, x, z, d]); else if (t.m) show.add(t); return !!t?.m; };
    const prefetch = (s, x, z) => { if (SPLIT[s] && D(s, x, z) < SPLIT[s] * q) { const c = s / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const a = x * 4 + i, b = z * 4 + j, kt = this.tiles.get(this.key(c, a, b)); if (!kt) want.push([c, a, b, D(c, a, b) + c * .5]); else { kt.used = now; if (kt.state === 1) prefetch(c, a, b); } } } };
    const R = 65536, bx = Math.floor(cx / R), bz = Math.floor(cz / R); for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (D(R, bx + i, bz + j) < 125000) visit(R, bx + i, bz + j);
    want.sort((a, b) => (b[0] >= 16384) - (a[0] >= 16384) || a[3] - b[3]); pending = want.length; for (const w of want) { if (this.busy >= 10) break; this.load(w[0], w[1], w[2]); }
    for (const t of this.show) if (!show.has(t) && t.m) { t.m.visible = false; t.hi?.forEach(m => m.visible = false); t.lo?.forEach(m => m.visible = false); t.distant?.forEach(m => m.visible = false); t.ch?.forEach(c => { c.hi?.forEach(m => m.visible = false); c.lo?.forEach(m => m.visible = false); }); }
    for (const t of show) {
      t.m.visible = true;
      const geometry = t.m.geometry;
      const distance = D(t.s, t.ix, t.iz);
      const coarse = distance > t.threshold * q * (t.coarse ? .9 : 1);
      if (t.coarse !== coarse) {
        geometry.setDrawRange(coarse ? t.full : 0, coarse ? geometry.index.count - t.full : t.full);
        t.coarse = coarse;
      }
      if (t.s <= 1024 && t.trees?.length) { const d = D(t.s, t.ix, t.iz), hi = t.s === 256 && d < 110 * this.q.trees, vis = d < (t.s === 256 ? 800 : 1500) * this.q.trees; if (hi) { /* nahe Kachel: 64-m-Felder, nur die nächsten mit feinen Bäumen und Schatten */ t.lo?.forEach(m => m.visible = false); t.distant?.forEach(m => m.visible = false); if (!t.ch) { const B = Array.from({ length: 16 }, () => []), L = t.trees; for (let i = 0; i < L.length; i += 9) { const b = B[Math.min(3, L[i] >> 6) * 4 + Math.min(3, L[i + 2] >> 6)]; for (let k = 0; k < 9; k++) b.push(L[i + k]); } t.ch = B.map((l, i) => ({ l, x: t.ix * 256 + (i >> 2) * 64, z: t.iz * 256 + (i & 3) * 64 })).filter(c => c.l.length); } for (const c of t.ch) { const e = Math.hypot(Math.max(c.x - cx, 0, cx - c.x - 64), Math.max(c.z - cz, 0, cz - c.z - 64)), k = e < 30 * this.q.trees ? 'hi' : 'lo'; if (!c[k]) { c[k] = plant(c.l, false, k === 'hi'); c[k].forEach(m => { this.place(m, t.ix * 256, 0, t.iz * 256); this.near.add(m); }); } c.hi?.forEach(m => m.visible = k === 'hi'); c.lo?.forEach(m => m.visible = k === 'lo'); } continue; } t.ch?.forEach(c => { c.hi?.forEach(m => m.visible = false); c.lo?.forEach(m => m.visible = false); }); const mk = k => { if (!t[k]) { t[k] = plant(t.trees, t.s > 256, false, k === 'distant'); t[k].forEach(m => { this.place(m, t.ix * t.s, 0, t.iz * t.s); this.near.add(m); }); } }; const level = d > 280 * this.q.trees || t.s > 256 ? 'distant' : 'lo';
      if (vis) mk(level);
      t.lo?.forEach(m => m.visible = vis && level === 'lo');
      t.distant?.forEach(m => m.visible = vis && level === 'distant');
    } } this.show = show;
    for (const [k, t] of this.tiles) if (t.state && (now - t.used > 9000 || (t.state === 2 && now >= t.retry))) { this.drop(t); this.tiles.delete(k); }
    const C = 1024, ccx = Math.floor(cx / C), ccz = Math.floor(cz / C), rr = this.q.cells; let started = 0; for (let ring = 0; ring <= rr; ring++) for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) { if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue; const k = (ccx + i) + '_' + (ccz + j); if (!this.cells.has(k) && D(C, ccx + i, ccz + j) < this.q.house && started < 1) { started++; this.loadCell(k, ccx + i, ccz + j); } }
    for (const [k, c] of this.cells) if (D(C, c.ix, c.iz) > this.q.house + 900) { if (c.g) this.kill(c.g); c.gone = true; this.cells.delete(k); }
    return pending + this.busy; }
  async loadCell(k, ix, iz) { const c = { ix, iz }; this.cells.set(k, c); let d; try { d = await ask({ k: 'cell', url: `${this.base}/o/${ix}_${iz}.json?scan=1`, x0: ix * 1024, z0: iz * 1024, nr: this.r.region === 'nrw' }); } catch { setTimeout(() => this.cells.delete(k), 15000); return; } if (!d || c.gone || this.dead) return;
    const g = new THREE.Group(); c.g = g;
    for (const block of d.buildings) {
      const ge = new THREE.BufferGeometry();
      for (const [name, data, size] of [['position', block.pos, 3], ['normal', block.nor, 3],
        ['uv', block.uv, 2], ['color', block.col, 3], ['kind', block.kind, 1]]) {
        ge.setAttribute(name, new THREE.BufferAttribute(data, size));
      }
      const m = new THREE.Mesh(ge, houses());
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    }
    for (const w of d.solids) if (!w.real && /wasserturm/i.test(w.name || '')) { const m = new THREE.Mesh(G.watertower(), mat()); m.position.set(w.x, w.y, w.z); m.castShadow = true; g.add(m); }
    this.details(g, d.rest, ix * 1024, iz * 1024); this.place(g, ix * 1024, 0, iz * 1024); this.objs.add(g); }
  details(g, c, x0, z0) { const by = {}; for (const p of c.p) (by[p.k] ??= []).push(p); const inst = (geo, L, f, shadow = true) => { if (!L?.length) return; const m = new THREE.InstancedMesh(geo, mat(), L.length); L.forEach((p, i) => { const [a, s, dy = 0] = f(p); M4.compose(V.set(p.x - x0, p.y + dy, p.z - z0), Q.setFromAxisAngle(UP, a), typeof s === 'number' ? S3.set(s, s, s) : S3.set(...s)); m.setMatrixAt(i, M4); }); m.castShadow = shadow; m.computeBoundingSphere(); g.add(m); };
    const a = p => p.dir != null ? -p.dir * Math.PI / 180 : (p.x * 3.1 + p.z) % 6.28; inst(G.lamp(), by.lamp, p => [a(p), 1]); inst(G.bench(), by.bench, p => [a(p), 1]); inst(G.bus(), by.bus, p => [a(p), 1]); inst(G.signal(), by.signal, p => [a(p), 1]); inst(G.tower(), by.tower, p => [0, [1, (p.h || 28) / 30, 1]]); inst(G.pole(), by.pole, () => [0, 1]); inst(G.cross(), by.cross, p => [a(p), 1]); inst(G.shrine(), by.shrine, p => [a(p), 1]); inst(G.fountain(), by.fountain, () => [0, 1]); inst(G.bollard(), by.bollard, () => [0, 1]); inst(G.wind(), by.wind, p => [.6, (p.h || 90) / 90]);
    if (c.t.length) { const L = []; for (const t of c.t) { const q = Math.abs(Math.sin(t[0] * 12.9 + t[1] * 4.1)); L.push(t[0] - x0, t[4], t[1] - z0, t[2] || 7 + q * 7, t[3], .3, .5, .2, 0); } for (const m of plant(this.clearView(L, x0, z0), false, true)) g.add(m); }
    const hg = [], P = [], C = [], quad = (A, B, D, E, col) => { for (const q of [A, B, D, A, D, E]) { P.push(...q); C.push(...col); } }; const F = { hedge: [[.12, .3, .08], 1.5, .7], fence: [[.36, .24, .14], 1.1, .08], wall: [[.5, .47, .42], 1.2, .35], retaining_wall: [[.42, .4, .37], 1.2, .4], guard_rail: [[.6, .62, .65], .75, .1], city_wall: [[.5, .38, .3], 6, 1.2] };
    for (const f of c.f) { const [col, dh, w0] = F[f.k] || F.fence, hi = col.map(v => v * 1.3); for (let i = 0; i + 3 < f.p.length; i += 2) { let w = f.w || w0, h = Math.min(8, f.h || dh); const ax = f.p[i] - x0, az = f.p[i + 1] - z0, bx = f.p[i + 2] - x0, bz = f.p[i + 3] - z0, ya = f.y[i / 2], yb = f.y[i / 2 + 1], L = Math.hypot(bx - ax, bz - az) || 1; let nx = -(bz - az) / L * w / 2, nz = (bx - ax) / L * w / 2; const b0 = -.4; if (f.k === 'fence' || f.k === 'guard_rail') { const gr = f.k === 'guard_rail', rail = (lo, hh) => { quad([ax, ya + lo, az], [bx, yb + lo, bz], [bx, yb + hh, bz], [ax, ya + hh, az], col); }; if (gr) rail(h - .32, h); else { rail(h * .34, h * .46); rail(h * .8, h * .92); } for (let t = 0, m = Math.max(1, Math.round(L / 2.4)); t <= m; t++) { const x = ax + (bx - ax) * t / m, z = az + (bz - az) * t / m, y = ya + (yb - ya) * t / m, ux = (bx - ax) / L * .05, uz = (bz - az) / L * .05; quad([x - ux, y - .3, z - uz], [x + ux, y - .3, z + uz], [x + ux, y + h, z + uz], [x - ux, y + h, z - uz], hi); quad([x - uz, y - .3, z + ux], [x + uz, y - .3, z - ux], [x + uz, y + h, z - ux], [x - uz, y + h, z + ux], hi); } continue; } if (f.k === 'hedge') { const n = Math.max(1, Math.round(L / .85)); for (let t = 0; t < n; t++) { const q = (t + .5) / n; hg.push([ax + (bx - ax) * q, ya + (yb - ya) * q, az + (bz - az) * q, w, h]); } h *= .9; w *= .84; nx *= .7; nz *= .7; } quad([ax + nx, ya + b0, az + nz], [bx + nx, yb + b0, bz + nz], [bx + nx, yb + h, bz + nz], [ax + nx, ya + h, az + nz], col); quad([bx - nx, yb + b0, bz - nz], [ax - nx, ya + b0, az - nz], [ax - nx, ya + h, az - nz], [bx - nx, yb + h, bz - nz], col); quad([ax + nx, ya + h, az + nz], [bx + nx, yb + h, bz + nz], [bx - nx, yb + h, bz - nz], [ax - nx, ya + h, az - nz], hi); } }
    if (P.length) { const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); ge.computeVertexNormals(); const m = new THREE.Mesh(ge, mat(true)); m.castShadow = m.receiveShadow = true; g.add(m); }
    // Die geschlossene Heckenform bleibt auf jede Entfernung erhalten.
    // Einzelne Laubbüschel brauchen wir nur in der Nähe.
    const patches = new Map();
    for (const point of hg) {
      const x = Math.floor(point[0] / 64), z = Math.floor(point[2] / 64), key = x + '/' + z;
      if (!patches.has(key)) patches.set(key, { x: x0 + x * 64 + 32, z: z0 + z * 64 + 32, points: [] });
      patches.get(key).points.push(point);
    }
    g.userData.hedges = [...patches.values()];
    cityLife(g, c, x0, z0, this); this.sideRoads(g, c.rd || [], x0, z0); this.grass(g, c.g || [], x0, z0); this.traffic?.add(c.cw);
    if (c.pw.length) { const L = []; for (const [ax, az, bx, bz, ya, yb] of c.pw) for (const o of [-5, 5]) for (let k = 0; k < 8; k++) { const l = Math.hypot(bx - ax, bz - az) || 1, f = t => [ax + (bx - ax) * t - x0 - (bz - az) / l * o, ya + (yb - ya) * t + 26 - 4 * t * (1 - t) * Math.min(8, l * .03), az + (bz - az) * t - z0 + (bx - ax) / l * o]; L.push(...f(k / 8), ...f((k + 1) / 8)); } const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); g.add(new THREE.LineSegments(ge, wire)); }
    { const st = {}; for (const s of c.s) if (s.id && s.k === 'dest') s.stack = (st[s.id] = (st[s.id] ?? -1) + 1); for (const s of c.s) if (s.k === 'post' && s.id in st) s.skip = 1; }
    for (const s of c.s) { const m = buildSign(s, this.r, this.dirFn); if (m) { m.position.x -= x0; m.position.z -= z0; g.add(m); } } }
  updateHedges(g, cx, cz) {
    for (const patch of g.userData.hedges) {
      const d = Math.hypot(Math.max(0, Math.abs(patch.x - cx) - 32), Math.max(0, Math.abs(patch.z - cz) - 32));
      const range = d / this.q.trees;
      // Hysterese verhindert Flackern an den Grenzen der Detailstufen.
      const close = range < (patch.near?.visible ? 80 : 68);
      const medium = !close && range < (patch.mid?.visible ? 245 : 225);
      if (patch.near) patch.near.visible = close;
      if (patch.mid) patch.mid.visible = medium;
      const level = close ? 'near' : 'mid';
      if ((!close && !medium) || patch[level]) continue;
      const points = patch.points;
      const m = new THREE.InstancedMesh(close ? flora()[3] : hedgeLo, treeMat, points.length);
      points.forEach(([x, y, z, w, h], i) => {
        const q = Math.abs(Math.sin(x * 12.9 + z * 7.7)), width = Math.max(1.05, w * 1.05);
        M4.compose(V.set(x, y - .1, z), Q.setFromAxisAngle(UP, q * 6), S3.set(width, h * (1.02 + q * .14), width));
        m.setMatrixAt(i, M4);
        m.setColorAt(i, CC.setRGB(.13 + q * .07, .34 + q * .08, .1));
      });
      m.castShadow = m.receiveShadow = close;
      m.computeBoundingSphere();
      patch[level] = m;
      g.add(m);
    }
  }
  /** Bewuchs in 128-m-Feldern, nur nah an der Kamera sichtbar */
  grass(g, L, x0, z0) { const by = new Map(); for (let i = 0; i < L.length; i += 6) { const k = (L[i] >> 7) + '_' + (L[i + 2] >> 7) + '_' + L[i + 3]; (by.get(k) || by.set(k, []).get(k)).push(i); } const ch = g.userData.grass = []; for (const [k, I] of by) { const [a, b, ty] = k.split('_').map(Number), m = new THREE.InstancedMesh(flora()[ty], ty === 3 ? treeMat : grassMat, I.length); I.forEach((i, n) => { const s = L[i + 4], r = (L[i] * 7.3 + L[i + 2] * 3.1) % 6.28; M4.compose(V.set(L[i], L[i + 1] - (ty === 3 ? .12 : 0), L[i + 2]), Q.setFromAxisAngle(UP, r), S3.set(s, s, s)); m.setMatrixAt(n, M4); CC.setHex(L[i + 5]); if (ty === 3) CC.multiplyScalar(.8); else CC.multiplyScalar(1.12); m.setColorAt(n, CC); }); m.receiveShadow = true; m.castShadow = ty === 3; m.visible = false; m.computeBoundingSphere(); g.add(m); ch.push([x0 + a * 128 + 64, z0 + b * 128 + 64, m]); } }
  showGrass(cx, cz) {
    for (const c of this.cells.values()) if (c.g) { this.updateHedges(c.g, cx, cz); showParked(c.g, cx, cz, this.q.lod); }
    const R = 150 * this.q.trees; for (const c of this.cells.values()) if (c.g?.userData.grass) for (const [x, z, m] of c.g.userData.grass) m.visible = Math.hypot(x - cx, z - cz) < R + 64; }
  /** Nachbarstraßen mit scharfen Kanten, Markierung und Brücken */
  sideRoads(g, L, x0, z0) { const by = {}, MP = [], BP = [], BC = [], RANK = { primary: 5, trunk: 5, motorway: 5, secondary: 4, tertiary: 3, unclassified: 2, residential: 2, living_street: 2, service: 1 }; const bq = (a, b, c, d, col) => { for (const v of [a, b, c, a, c, d]) { BP.push(...v); BC.push(...col); } };
    for (const w of L) { const B = by[w.s] ??= { P: [], U: [], C: [], X: [] }, n = w.p.length / 6, b0 = B.P.length / 3, up = (RANK[w.k] || 0) * .012, p = w.p, F = []; for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let tx = p[b * 6] - p[a * 6], tz = p[b * 6 + 1] - p[a * 6 + 1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l; const x = p[i * 6] - x0, z = p[i * 6 + 1] - z0, h = w.w / 2, yr = [p[i * 6 + 2], p[i * 6 + 3], p[i * 6 + 4]], s = p[i * 6 + 5]; F.push({ x, z, tx, tz, y: yr, s });
        for (const [o, y, c] of [[-h - .3, yr[0] - .2, .72], [-h, yr[0] + up, .94], [0, yr[1] + up + .02, 1], [h, yr[2] + up, .94], [h + .3, yr[2] - .2, .72]]) { B.P.push(x - tz * o, y, z + tx * o); B.U.push(o / 4, s / 4); B.C.push(c, c, c); } if (i) for (let e = 0; e < 4; e++) { const q = b0 + (i - 1) * 5 + e; B.X.push(q, q + 1, q + 5, q + 1, q + 6, q + 5); } }
      const main = /^(trunk|primary|secondary|tertiary|motorway)/.test(w.k) && w.s === 'asphalt' && w.w >= 5.2, mw = /^(motorway|trunk)/.test(w.k); if (main) for (let i = 0; i + 1 < n; i++) { if (!w.m[i] || !w.m[i + 1]) continue; const A = F[i], B2 = F[i + 1], ln = (o, t0, t1, hw) => { const pt = (t, o) => { const y0 = o < 0 ? A.y[0] + (A.y[1] - A.y[0]) * (1 + o / (w.w / 2)) : A.y[1] + (A.y[2] - A.y[1]) * (o / (w.w / 2)), y1 = o < 0 ? B2.y[0] + (B2.y[1] - B2.y[0]) * (1 + o / (w.w / 2)) : B2.y[1] + (B2.y[2] - B2.y[1]) * (o / (w.w / 2)); return [(A.x - A.tz * o) * (1 - t) + (B2.x - B2.tz * o) * t, y0 * (1 - t) + y1 * t + up + .04, (A.z + A.tx * o) * (1 - t) + (B2.z + B2.tx * o) * t]; }; const a = pt(t0, o - hw), b = pt(t0, o + hw), c = pt(t1, o + hw), d = pt(t1, o - hw); for (const v of [a, b, c, a, c, d]) MP.push(...v); };
        if (!mw || w.w > 6) { const L2 = B2.s - A.s || 1, per = mw ? 12 : 10, on = mw ? 6 : 4; for (let s = Math.floor(A.s / per) * per; s < B2.s; s += per) { const a = Math.max(A.s, s), b = Math.min(B2.s, s + on); if (b > a) ln(0, (a - A.s) / L2, (b - A.s) / L2, .06); } } if (w.w >= 6 && !/tertiary/.test(w.k)) { ln(-w.w / 2 + .22, 0, 1, .06); ln(w.w / 2 - .22, 0, 1, .06); } }
      if (w.b) for (let i = 0; i + 1 < n; i++) { const A = F[i], D = F[i + 1], st = [.56, .54, .51], ra = [.32, .38, .42], pt = (f, o, dy) => [f.x - f.tz * o, f.y[o < 0 ? 0 : 2] + dy, f.z + f.tx * o], h = w.w / 2 + .3; for (const o of [-h, h]) { bq(pt(A, o, -.85), pt(D, o, -.85), pt(D, o, .18), pt(A, o, .18), st); bq(pt(A, o, .98), pt(D, o, .98), pt(D, o, 1.1), pt(A, o, 1.1), ra); bq(pt(A, o, .5), pt(D, o, .5), pt(D, o, .56), pt(A, o, .56), ra); const e = { ...A, x: A.x + A.tx * .08, z: A.z + A.tz * .08 }; bq(pt(A, o, .1), pt(e, o, .1), pt(e, o, 1.1), pt(A, o, 1.1), ra); } bq(pt(A, -h, -.85), pt(D, -h, -.85), pt(D, h, -.85), pt(A, h, -.85), st); } }
    for (const s in by) { const B = by[s], ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(B.P, 3)); ge.setAttribute('uv', new THREE.Float32BufferAttribute(B.U, 2)); ge.setAttribute('color', new THREE.Float32BufferAttribute(B.C, 3)); ge.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(B.P.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3)); ge.setIndex(B.X); const m = new THREE.Mesh(ge, sideMat(s)); m.receiveShadow = true; g.add(m); }
    if (MP.length) { const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(MP, 3)); ge.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(MP.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3)); const m = new THREE.Mesh(ge, lineMat); m.receiveShadow = true; g.add(m); }
    if (BP.length) { const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(BP, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(BC, 3)); ge.computeVertexNormals(); const m = new THREE.Mesh(ge, mat(true)); m.castShadow = m.receiveShadow = true; g.add(m); } }
  // --- Fahrbahn in 300-m-Stücken ---
  updateRoad(i) {
    const size = 50, current = Math.floor(i / size), count = Math.ceil((this.r.n - 1) / size);
    const keep = new Set();
    for (let j = current - 6; j <= current + this.q.road + 2; j++) {
      const k = this.loop ? ((j % count) + count) % count : j;
      if (k < 0 || k >= count) continue;
      keep.add(k);
      if (this.road.has(k) || j < current - 4 || j > current + this.q.road) continue;
      const g = this.buildRoad(k * size, Math.min(this.r.n - 1, (k + 1) * size));
      this.road.set(k, g);
      this.objs.add(g);
    }
    for (const [k, g] of this.road) if (!keep.has(k)) { this.kill(g); this.road.delete(k); }
  }
  width(i) { return this.profile.width(i); }
  smoothW(i) { return this.profile.smoothW(i); }
  frame(i) { const r = this.r, a = Math.max(0, i - 1), b = Math.min(r.n - 1, i + 1); let dx = r.x[b] - r.x[a], dz = r.z[b] - r.z[a]; const l = Math.hypot(dx, dz); if (l > 30 || !l) { const p = r.skipAt?.has(i) ? [i, i + 1] : [i - 1, i]; dx = r.x[p[1]] - r.x[p[0]]; dz = r.z[p[1]] - r.z[p[0]]; } const L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; }
  buildRoad(a, b) { const r = this.r, g = new THREE.Group(), x0 = r.x[a], z0 = r.z[a]; this.place(g, x0, 0, z0); const runs = []; let cur = null; for (let i = a; i <= b; i++) { if (r.skipAt?.has(i) && cur) cur = null; const s = this.width(i)[1], markings = this.profile.markings(i);
      if (!cur || ((cur.s !== s || cur.markings !== markings) && i < b)) {
        if (cur) cur.I.push(i);
        cur = { s, markings, I: [] }; runs.push(cur); } cur.I.push(i); }
    if (this.loop && b === r.n - 1) cur.I.push(0);
    for (const R of runs) { if (R.I.length < 2) continue; const P = [], U = [], N = [], X = []; R.I.forEach((i, k) => { const [tx, tz] = this.frame(i), w = this.smoothW(i) / 2, y = r.y[i]; for (const [o, dy, u] of [[-w - .19, -.22, 0], [-w, .03, .06], [0, .06, .5], [w, .03, .94], [w + .19, -.22, 1]]) { P.push(r.x[i] - x0 - tz * o, y + dy, r.z[i] - z0 + tx * o); U.push(u, (i === 0 && k ? r.n : i) * r.step / 6); N.push(0, 1, 0); } if (k) { const q = k * 5; for (let e = 0; e < 4; e++) X.push(q - 5 + e, q - 5 + e + 1, q + e, q - 5 + e + 1, q + e + 1, q + e); } }); const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); ge.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); ge.setIndex(X); const m = new THREE.Mesh(ge, roadMat(R.s, R.markings)); m.receiveShadow = true; g.add(m); }
    for (let i = a; i < b; i++) { if (r.flag[i] === 1 && r.flag[i + 1] === 1) this.bridge(g, i, x0, z0); if (r.flag[i] === 2 && r.flag[i + 1] === 2) this.tunnel(g, i, x0, z0); } return g; }
  bridge(g, i, x0, z0) { const r = this.r, [tx, tz] = this.frame(i), [ux, uz] = this.frame(i + 1), w = this.smoothW(i) / 2 + .45, y = r.y[i], y1 = r.y[i + 1], p = (o, dy, e) => e ? [r.x[i + 1] - x0 - uz * o, y1 + dy, r.z[i + 1] - z0 + ux * o] : [r.x[i] - x0 - tz * o, y + dy, r.z[i] - z0 + tx * o]; const P = [], C = [], q = (a, b, c, d, col) => { for (const v of [a, b, c, a, c, d]) { P.push(...v); C.push(...col); } }, st = [.55, .53, .5], ra = [.3, .38, .42];
    for (const s of [-1, 1]) { const o = w * s, f = s > 0; const face = (lo, hi, oo, col) => { q(p(oo, lo, 0), p(oo, lo, 1), p(oo, hi, 1), p(oo, hi, 0), col); q(p(oo, lo, 1), p(oo, lo, 0), p(oo, hi, 0), p(oo, hi, 1), col); }; face(-1.1, .12, o, st); q(p(o - .3, .12, 0), p(o - .3, .12, 1), p(o + .02, .12, 1), p(o + .02, .12, 0), st); q(p(o + .02, .12, 0), p(o + .02, .12, 1), p(o - .3, .12, 1), p(o - .3, .12, 0), st); face(1.12, 1.22, o * .97, ra); face(.6, .65, o * .97, ra); for (let k = 0; k < 3; k++) { const t = k / 3, A = p(o * .97, .1, 0), B = p(o * .97, .1, 1), x = A[0] + (B[0] - A[0]) * t, yy = A[1] + (B[1] - A[1]) * t, z = A[2] + (B[2] - A[2]) * t, dx = (B[0] - A[0]) / 120, dz = (B[2] - A[2]) / 120; q([x - dx, yy, z - dz], [x + dx, yy, z + dz], [x + dx, yy + 1.05, z + dz], [x - dx, yy + 1.05, z - dz], ra); q([x + dx, yy, z + dz], [x - dx, yy, z - dz], [x - dx, yy + 1.05, z - dz], [x + dx, yy + 1.05, z + dz], ra); } } q(p(w, -1.1, 0), p(w, -1.1, 1), p(-w, -1.1, 1), p(-w, -1.1, 0), st); q(p(-w, -1.1, 0), p(-w, -1.1, 1), p(w, -1.1, 1), p(w, -1.1, 0), st);
    const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); ge.computeVertexNormals(); const m = new THREE.Mesh(ge, mat(true)); m.castShadow = m.receiveShadow = true; g.add(m); if (i % 4 === 0 && r.raw[i] < y - 3) { const h = y - r.raw[i] + 4, pm = new THREE.Mesh(G.pier(), mat()); pm.position.set(r.x[i] - x0, y - 1 - h / 2, r.z[i] - z0); pm.scale.set(w * 1.5, h, 1.2); pm.rotation.y = Math.atan2(tx, tz); pm.castShadow = true; g.add(pm); } }
  tunnel(g, i, x0, z0) { const r = this.r, w = Math.max(2.1, this.smoothW(i) / 2 + .7), H = 4.2, fr = [this.frame(i), this.frame(i + 1)], prof = [[-w, -.3], [-w, H * .5], [-w * .8, H * .82], [-w * .4, H * .97], [0, H], [w * .4, H * .97], [w * .8, H * .82], [w, H * .5], [w, -.3]], P = [], C = [], pt = (k, e, s = 1) => [r.x[i + e] - x0 - fr[e][1] * prof[k][0] * s, r.y[i + e] + prof[k][1] * s, r.z[i + e] - z0 + fr[e][0] * prof[k][0] * s]; for (let k = 0; k < 8; k++) { const v = i % 2 ? .085 : .1, c = k === 3 || k === 4 ? (i % 3 === 0 ? [1, .82, .5] : [v, v, v]) : [v * 1.2, v * 1.1, v]; for (const p of [pt(k, 0), pt(k, 1), pt(k + 1, 1), pt(k, 0), pt(k + 1, 1), pt(k + 1, 0)]) { P.push(...p); C.push(...c); } }
    const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); const m = new THREE.Mesh(ge, tubeMat); g.add(m);
    for (const e of [0, 1]) { const j = i + e; if ((e === 0 && r.flag[j - 1] !== 2) || (e === 1 && r.flag[j + 1] !== 2)) { const P2 = [], C2 = [], o = 1.45; for (let k = 0; k < 8; k++) { for (const p of [pt(k, e), pt(k, e, o), pt(k + 1, e, o), pt(k, e), pt(k + 1, e, o), pt(k + 1, e)]) { P2.push(...p); C2.push(.45, .42, .38); } } const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(P2, 3)); g2.setAttribute('color', new THREE.Float32BufferAttribute(C2, 3)); g2.computeVertexNormals(); g.add(new THREE.Mesh(g2, mat(true, true))); } } }
  updateTunnel(i) { const r = this.r; let n = 0; for (let k = Math.max(0, i - 6); k < Math.min(r.n, i + 40) && n < 24; k++) if (r.flag[k] === 2) { tunnelU.pts.value[n++].set(r.x[k] - this.o.x, r.y[k], r.z[k] - this.o.z, Math.max(2.1, this.smoothW(k) / 2 + .7) + 1.2); } tunnelU.n.value = n; return r.flag[i] === 2; }
}
const wire = new THREE.LineBasicMaterial({ color: 0x3c444c, transparent: true, opacity: .7 }), tubeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
const lineMat = new THREE.MeshLambertMaterial({ color: '#f3f2ec', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const sideM = {}; function sideMat(s) { if (sideM[s]) return sideM[s]; const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'), base = { asphalt: '#606368', gravel: '#d3c39d', ground: '#b99f74', paving: '#bfb8ae', cobble: '#a39a90' }[s] || '#606368'; g.fillStyle = base; g.fillRect(0, 0, 512, 512); let sd = 11; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  if (s === 'paving' || s === 'cobble') { const h = s === 'cobble' ? 16 : 12.8, w = s === 'cobble' ? 16 : 25.6; for (let y = 0, j = 0; y < 512; y += h, j++) for (let x = -(j % 2) * w / 2; x < 512; x += w) { g.fillStyle = `rgba(${rnd() > .5 ? '255,255,255' : '40,30,20'},${rnd() * .17})`; g.fillRect(x + 1, y + 1, w - 2, h - 2); } } else { for (let i = 0; i < 5200; i++) { g.fillStyle = rnd() > .5 ? `rgba(255,255,255,${rnd() * .12})` : `rgba(45,40,35,${rnd() * .13})`; const q = 1 + rnd() * 2.4; g.fillRect(rnd() * 512, rnd() * 512, q, q); } if (s === 'asphalt') for (let i = 0; i < 5; i++) { g.strokeStyle = 'rgba(60,62,68,.16)'; g.lineWidth = 1.5; g.beginPath(); let x = 60 + rnd() * 390, y = 60 + rnd() * 300; g.moveTo(x, y); for (let k = 0; k < 7; k++) g.lineTo(x += rnd() * 22 - 11, y += 8 + rnd() * 10); g.stroke(); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return sideM[s] = new THREE.MeshLambertMaterial({ map: t, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); }
const roadM = {}; function roadMat(s, markings) { const k = s + markings; if (roadM[k]) return roadM[k]; const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d'), base = { asphalt: '#606368', gravel: '#d9c9a4', ground: '#b99f74', paving: '#bfb8ae', cobble: '#a39a90' }[s] || '#606368', edge = s === 'asphalt' ? '#696962' : '#a9a282'; g.fillStyle = base; g.fillRect(0, 0, 256, 256); let sd = 7; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  if (s === 'paving' || s === 'cobble') { const h = s === 'cobble' ? 12 : 16, w = s === 'cobble' ? 14 : 32; for (let y = 0; y < 256; y += h) for (let x = -(y / h % 2) * w / 2; x < 256; x += w) { g.fillStyle = `rgba(${rnd() > .5 ? '255,255,255' : '40,30,20'},${rnd() * .16})`; g.fillRect(x + 1, y + 1, w - 2, h - 2); } } else for (let i = 0; i < (s === 'asphalt' ? 9500 : 1500); i++) { g.fillStyle = rnd() > .5 ? `rgba(255,255,255,${rnd() * .13})` : `rgba(50,40,30,${rnd() * .12})`; const q = 1 + rnd() * (s === 'asphalt' ? 1 : 5); g.fillRect(rnd() * 256, rnd() * 256, q, q); }
  if (s === 'ground' || s === 'gravel') { g.fillStyle = 'rgba(130,160,80,.28)'; g.fillRect(118, 0, 20, 256); } g.fillStyle = edge; g.fillRect(0, 0, 15, 256); g.fillRect(241, 0, 15, 256); if (s === 'asphalt') {
    // Dezente Rollspuren und ungleichmäßige Ränder, auch auf schmalen Wegen.
    for (const x of markings ? [46, 99, 157, 210] : [72, 184]) {
      const strip = g.createLinearGradient(x - 20, 0, x + 20, 0);
      strip.addColorStop(0, 'rgba(0,0,0,0)');
      strip.addColorStop(.5, 'rgba(0,0,0,.085)');
      strip.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = strip; g.fillRect(x - 20, 0, 40, 256);
    }
    for (let i = 0; i < 3600; i++) {
      const x = rnd() ** 3 * 15;
      g.fillStyle = rnd() < .5 ? 'rgba(155,141,108,.4)' : 'rgba(50,49,41,.35)';
      g.fillRect(i % 2 ? 15 + x : 240 - x, rnd() * 256, 1, 1);
    }
    g.fillStyle = '#e0ded1';
    if (markings === 2) { g.fillRect(19, 0, 4, 256); g.fillRect(233, 0, 4, 256); }
    if (markings) g.fillRect(126, 0, 4, 128);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return roadM[k] = new THREE.MeshLambertMaterial({ map: t, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); }
