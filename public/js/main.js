import * as THREE from 'three';
import { World, wind } from './world.js'; import { Traffic } from './traffic.js'; import { Rider, nameTag } from './rider.js'; import { Net } from './net.js'; import { CameraRig } from './camera.js'; import { Hud } from './hud.js';
import { Trainer, HeartRate, Simulator } from './trainer.js'; import { BIKES, step, draftFactor } from './physics.js'; import { Recorder } from './recorder.js'; import { toFIT } from './fit.js';
import { $, de, clamp, esc, clock, save, profilePath, Track } from './util.js';

const saved = (() => { try { return JSON.parse(localStorage.radwelt || '{}'); } catch { return {}; } })();
const TOUCH = matchMedia('(pointer: coarse)').matches; document.documentElement.classList.toggle('touch', TOUCH);
const P = { name: '', kg: 75, cm: 178, ftp: 200, color: '#e8552d', bike: 'road', dif: 100, share: true, qual: TOUCH ? 'low' : 'mid', route: null, ...saved };
const store = () => { try { localStorage.radwelt = JSON.stringify(P); } catch { } };
const QUAL = { low: { lod: .7, trees: .5, cells: 1, house: 600, road: 5, px: TOUCH ? .5 : .75, shadow: 0, cars: 4 }, mid: { lod: 1, trees: .8, cells: 1, house: 1000, road: 8, px: 1, shadow: 1024 }, high: { lod: 1.35, trees: 1.15, cells: 2, house: 1700, road: 12, px: 1.5, shadow: 2048 } };

// ---------- Szene: Fern- und Nahbereich getrennt gerendert (200 km Sicht ohne Tiefenflimmern) ----------
const R = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' }); R.autoClear = false; R.info.autoReset = false; R.shadowMap.type = THREE.PCFShadowMap;
const near = new THREE.Scene(), far = new THREE.Scene(), cam = new THREE.PerspectiveCamera(58, 1, .25, 9000), camF = new THREE.PerspectiveCamera(58, 1, 60, 260000);
const HAZE = new THREE.Color('#cfe3ee'); near.fog = far.fog = new THREE.Fog(HAZE, 1, 32000) /* stärkerer Dunst: Bergketten wirken gestaffelt */;
const sun = new THREE.DirectionalLight('#fff0d0', 2.9), hemi = new THREE.HemisphereLight('#dcecff', '#b9c08c', 2.15), SUN = new THREE.Vector3(.42, .74, .52).normalize();
sun.castShadow = true; sun.shadow.intensity = .72; Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 420 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .06; near.add(sun, sun.target, hemi);
const sky = new THREE.Mesh(new THREE.SphereGeometry(200000, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { t: { value: 0 }, sun: { value: SUN }, haze: { value: HAZE } },
  vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `varying vec3 d; uniform float t; uniform vec3 sun, haze;
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1))) * 43758.5); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fb(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a*n(p); p = p*2.03 + 7.; a *= .5; } return s; }
void main(){ vec3 v = normalize(d); float y = max(v.y, 0.); vec3 c = mix(haze, vec3(.10,.36,.76), pow(clamp(y*1.9, 0., 1.), .6)); float s = max(dot(v, sun), 0.);
 c += vec3(1.,.85,.55) * (pow(s, 900.)*1.6 + pow(s, 14.)*.1);
 if (v.y > .015) { vec2 p = v.xz/(v.y+.14)*1.15 + t*.0016; float f = fb(p), e = fb(p + normalize(sun).xz*.16), m = smoothstep(.5,.58,f) * smoothstep(.015,.16,v.y); vec3 cl = mix(vec3(.62,.74,.87), vec3(1.,.99,.96), smoothstep(-.04,.07,f-e+.015)); c = mix(c, cl, m*.94); }
 gl_FragColor = vec4(c, 1.);
 #include <colorspace_fragment>
}` })); sky.renderOrder = -1; sky.frustumCulled = false; far.add(sky);

let ridden = 0;
let q = QUAL[P.qual] || QUAL.mid, world, route, track, routes = [], S = { d: 0, v: 0 }, mode = 'menu', startD = 0, paused = false, time = 0, climb = 0, refY = 0, lastSkip = -1, brake = false, photos = null, lane = 1.15, lock;
const rig = new CameraRig(cam), hud = new Hud(), me = new Rider(P), others = new Map(), net = new Net(), rec = new Recorder(); near.add(me.g);
function size() { const w = innerWidth, h = innerHeight; R.setPixelRatio(Math.min(devicePixelRatio, 2) * q.px); R.setSize(w, h, false); for (const c of [cam, camF]) { c.aspect = w / h; c.updateProjectionMatrix(); } }
function applyQual() { q = QUAL[P.qual] || QUAL.mid; R.shadowMap.enabled = !!q.shadow; sun.shadow.mapSize.set(q.shadow || 512, q.shadow || 512); sun.shadow.map?.dispose(); sun.shadow.map = null; if (world) world.q = q; near.traverse(m => { if (m.material) m.material.needsUpdate = true; }); size(); }
addEventListener('resize', size); applyQual();

// ---------- Geräte ----------
const trainer = new Trainer(), hr = new HeartRate(), sim = new Simulator(); let dev = null, simW = 150;
const noBt = () => { if (navigator.bluetooth) return false; $('msg').textContent = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && TOUCH ? 'Safari auf iPhone und iPad kann keine Bluetooth-Trainer verbinden. Nimm ein Android-Handy mit Chrome oder den PC.' : isSecureContext ? 'Dieser Browser kann kein Bluetooth. Nimm Chrome oder Edge.' : 'Bluetooth geht nur über eine https-Adresse. Öffne die App über den Tunnel-Link.'; return true; };
const fail = e => { if (e && e.name !== 'NotFoundError' && e.name !== 'AbortError') $('msg').textContent = e.message; };
function devUI() { const on = (b, x, t) => { b.classList.toggle('on', x); b.lastElementChild.textContent = t; }, ok = trainer.state === 'connected'; on($('bTr'), ok, ok ? trainer.name || 'verbunden' : /connecting/.test(trainer.state) ? 'verbindet …' : 'verbinden'); on($('bHr'), hr.state === 'connected', hr.state === 'connected' ? hr.name || 'verbunden' : 'verbinden'); on($('bSim'), dev === sim, dev === sim ? (TOUCH ? 'aktiv' : 'aktiv, Tasten + und −') : 'Watt selbst einstellen'); }
$('bTr').onclick = async e => { $('msg').textContent = ''; if (noBt()) return; if (trainer.state === 'connected') { await trainer.disconnect(); dev = null; return devUI(); } try { const p = e.shiftKey ? trainer.connectAny() : trainer.connect(); devUI(); await p; if (trainer.state === 'connected') { sim.disconnect(); dev = trainer; } } catch (x) { fail(x); } devUI(); };
$('bHr').onclick = async () => { $('msg').textContent = ''; if (noBt()) return; try { if (hr.state === 'connected') await hr.disconnect(); else await hr.connect(); } catch (x) { fail(x); } devUI(); };
$('bSim').onclick = async () => { if (dev === sim) { dev = null; sim.disconnect(); } else { await sim.connect(); sim.setWatts(simW); dev = sim; } devUI(); };
for (const d of [trainer, hr]) d.addEventListener('state', devUI); trainer.addEventListener('error', e => fail(e.detail)); $('bLog').onclick = () => save('radwelt-trainer-protokoll.txt', trainer.exportLog() || 'Noch keine Daten.');

// ---------- Streckenauswahl ----------
let importing = false;
async function loadRoutes() {
  const j = await (await fetch('/api/routes')).json(); routes = j.routes; document.querySelectorAll('.local').forEach(e => e.hidden = !j.local);
  $('list').innerHTML = routes.map(r => `<li><button data-id="${r.id}" aria-pressed="${r.id === P.route}"><b>${esc(r.name)}</b><span>${de(r.km, r.km < 100 ? 1 : 0)} km, ${de(r.up)} hm</span><svg viewBox="0 0 320 34" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="${profilePath(r.y, 320, 34)}"/></svg></button></li>`).join('');
  $('jobs').innerHTML = j.jobs.filter(x => !x.done || x.error).map(x => `<p><b>${esc(x.name)}</b><br>${esc(x.error ? 'Fehler: ' + x.error : x.text)}${x.error ? '' : `<progress value="${x.p}" max="1"></progress>`}</p>`).join('');
  const run = j.jobs.some(x => !x.done); if (run) setTimeout(loadRoutes, 2000); else if (importing && route && mode === 'menu') open(route.id, true); importing = run;
}
$('list').onclick = e => { const b = e.target.closest('button'); if (b) open(b.dataset.id); };
$('gpx').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; $('msg').textContent = ''; const r = await fetch('/api/import?name=' + encodeURIComponent(f.name.replace(/\.gpx$/i, '')), { method: 'POST', body: f }), j = await r.json(); if (!r.ok) return void ($('msg').textContent = j.error); await loadRoutes(); open(j.id); };
let selection = 0, loading = false;
async function open(id, force) {
  if (!id || mode !== 'menu') return false;
  const request = ++selection;
  if (route?.id === id && !force) {
    loading = false;
    $('fade').classList.remove('on');
    return true;
  }
  loading = true;
  $('fade').classList.add('on');
  let r;
  try {
    const response = await fetch(`/r/${id}/route.json`);
    if (!response.ok) throw new Error('Strecke konnte nicht geladen werden.');
    r = await response.json();
  } catch (error) {
    if (request === selection) { fail(error); $('fade').classList.remove('on'); }
    return false;
  } finally {
    if (request === selection) loading = false;
  }
  if (request !== selection) return false;
  P.route = id; store(); world?.dispose();
  r.flag = new Uint8Array(r.n); for (const [a, b] of r.bridges) r.flag.fill(1, a, b + 1); for (const [a, b] of r.tunnels) r.flag.fill(2, a, b + 1); r.skipAt = new Set(r.skips.map(s => s.at));
  route = r; track = new Track(r); world = new World(near, far, r, q); world.traffic = new Traffic(world); S = { d: 0, v: 0 }; photos = null; setStart(0);
  mapPts = null; $('mpin').style.display = 'none'; $('rmap').src = `/r/${id}/map.webp`; fetch(`/r/${id}/map.json`).then(x => x.ok ? x.json() : null).then(j => { if (route === r && j) { mapPts = j; pinMap(); } }).catch(() => { });
  fetch(`/r/${id}/photos.json`).then(x => x.ok ? x.json() : null).then(j => { if (route === r) photos = j?.items || null; }).catch(() => { });
  for (const b of document.querySelectorAll('#list button')) b.setAttribute('aria-pressed', b.dataset.id === id);
  const L = routes.find(x => x.id === id); $('rname').textContent = r.name; $('rdesc').textContent = L?.desc || `${de(r.km, 1)} km mit ${de(r.up)} Höhenmetern`; if (L) { $('prof').setAttribute('viewBox', '0 0 400 96'); $('prof').innerHTML = `<path d="${profilePath(L.y, 400, 96)}" fill="#0b6b3a"/>`; }
  $('credits').textContent = 'Karte © OpenStreetMap-Mitwirkende. Höhen: AWS Terrain Tiles. ESA WorldCover 2021. Sentinel-2 cloudless (EOX). Luftbilder und Gebäude: Geobasis NRW, Bayerische Vermessungsverwaltung, basemap.at, Geoportale Nazionale. Fotos: Mapillary und Panoramax (CC BY-SA)';
  setTimeout(() => { if (request === selection) $('fade').classList.remove('on'); }, 900);
  return true;
}
// Übersichtskarte: Startpunkt anzeigen und per Tippen wählen (nächster Streckenpunkt)
let mapPts = null; const pinMap = () => { if (!mapPts || !route) return; const i = startD / route.step; let b = mapPts.pts[0]; for (const p of mapPts.pts) if (Math.abs(p[0] - i) < Math.abs(b[0] - i)) b = p; const m = $('mpin'); m.style.display = 'block'; m.style.left = b[1] / mapPts.w * 100 + '%'; m.style.top = b[2] / mapPts.h * 100 + '%'; };
$('mapWrap').onclick = e => { if (!mapPts || !track || loading) return; const r = $('mapWrap').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * mapPts.w, y = (e.clientY - r.top) / r.height * mapPts.h; let b = null, bd = 1e9; for (const p of mapPts.pts) { const d = Math.hypot(p[1] - x, p[2] - y); if (d < bd) { bd = d; b = p; } } if (b && bd < 40) setStart(b[0] * route.step); };
function setStart(d) { startD = clamp(d, 0, Math.max(0, track.len - 200)); S.d = startD; S.v = 0; rig.snap = true; $('pin').style.left = startD / track.len * 100 + '%'; const i = startD / route.step, p = [...route.places].reverse().find(p => p.i <= i + 60); $('startAt').textContent = startD < 100 ? `Start am Anfang${route.places[0] ? ' in ' + route.places[0].name : ''}. Tippe auf Karte oder Profil, um woanders zu starten.` : `Start bei km ${de(startD / 1000, 1)}${p ? ', ' + p.name : ''}`;  pinMap(); }
const pick = e => { if (!track || loading) return; const b = $('profWrap').getBoundingClientRect(); setStart((e.clientX - b.left) / b.width * track.len); };
$('profWrap').onpointerdown = e => { $('profWrap').setPointerCapture(e.pointerId); pick(e); $('profWrap').onpointermove = pick; }; $('profWrap').onpointerup = () => $('profWrap').onpointermove = null;
if (!BIKES[P.bike]) P.bike = Object.keys(BIKES)[0];
$('bikes').innerHTML = Object.entries(BIKES).map(([k, b]) => `<button data-k="${k}" aria-pressed="${k === P.bike}">${esc(b.label)}<br><span>${de(b.kg, 1)} kg</span></button>`).join('');
$('bikes').onclick = e => { const b = e.target.closest('button'); if (!b) return; P.bike = b.dataset.k; for (const x of $('bikes').children) x.setAttribute('aria-pressed', x === b); prefs(); };
function prefs() { store(); $('kgO').textContent = de(P.kg, 1) + ' kg'; $('cmO').textContent = P.cm + ' cm'; $('ftpO').textContent = P.ftp + ' W'; $('difO').textContent = P.dif + ' %'; me.set(P); net.setHello(P.name || 'Gast', { bike: P.bike, color: P.color, kg: P.kg, cm: P.cm }); }
for (const k of ['name', 'kg', 'cm', 'ftp', 'color', 'dif', 'qual']) { $(k).value = P[k]; $(k).oninput = () => { P[k] = ['kg', 'cm', 'ftp', 'dif'].includes(k) ? +$(k).value : $(k).value; if (k === 'qual') applyQual(); prefs(); }; }
$('share').checked = P.share; $('share').onchange = () => { P.share = $('share').checked; store(); }; prefs();
net.addEventListener('lobby', () => { if (mode !== 'menu') return; const L = net.lobby.filter(r => routes.some(x => x.id === r.route)); $('lobby').innerHTML = L.length ? '<h3>Gerade unterwegs</h3>' + L.map(r => `<div class="p"><span><b>${esc(r.name)}</b><br>${esc(routes.find(x => x.id === r.route).name)}, km ${de(r.d / 1000, 1)}</span><button data-id="${r.id}">Mitfahren</button></div>`).join('') : ''; });
$('lobby').onclick = async e => { const r = net.lobby.find(x => x.id === +e.target.dataset.id); if (!r) return; if (!await open(r.route)) return; setStart(r.d - 8); ride(); };

// ---------- Fahrt ----------
function ride() {
  if (mode !== 'menu') return;
  if (!track || loading) return void ($('msg').textContent = loading ? 'Strecke wird geladen …' : 'Wähle zuerst eine Strecke aus.');
  brake = false;
  if (!dev && trainer.state === 'connected') dev = trainer; if (!dev) return void ($('msg').textContent = 'Verbinde zuerst deinen Trainer oder wähle „Ohne Trainer“.'); $('msg').textContent = '';
  mode = 'ride'; document.body.classList.remove('menu'); $('hud').hidden = false; ridden = time = climb = 0; refY = track.y(S.d); paused = false; $('kPause').textContent = 'Pause'; rig.snap = true; lastSkip = -1; if (!manual) prev = performance.now(); last1 = -Infinity; hud.reset(); $('kMi').hidden = $('kPl').hidden = dev !== sim; if (TOUCH) document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => { }); rec.ftp = P.ftp; rec.title = route.name; rec.start(); navigator.wakeLock?.request('screen').then(w => lock = w).catch(() => { }); document.activeElement?.blur();
}
function end() {
  dev.setSlope(0);
  mode = 'menu'; document.body.classList.add('menu'); $('hud').hidden = true; lock?.release?.(); net.send({ t: 'leave' }); rec.stop?.(); rig.snap = true;
  if (time > 5) { const s = rec.summary(), rows = [['Strecke', de((ridden) / 1000, 2) + ' km'], ['Zeit', clock(time)], ['Aufstieg', de(climb) + ' hm'], ['Ø Leistung', de(s.avgPower || 0) + ' W'], ['Normalisierte Leistung', de(s.normalizedPower || 0) + ' W'], ['Maximum', de(s.maxPower || 0) + ' W'], ['Arbeit', de(s.workKJ || 0) + ' kJ']]; if (s.avgHr) rows.push(['Ø Puls', de(s.avgHr)]); $('sumB').innerHTML = rows.map(([a, b]) => `<span>${a}</span><b>${b}</b>`).join(''); $('sum').showModal(); } setStart(S.d);
}
const pause = () => {
  if (mode !== 'ride') return;
  paused = !paused;
  if (paused) {
    rec.pause();
    dev.setSlope(0);
    S.v = 0;
    if (P.share) net.send({ t: 'leave' });
  } else {
    rec.resume();
    if (!manual) prev = performance.now();
    last1 = -Infinity;
  }
  $('kPause').textContent = paused ? 'Weiter' : 'Pause'; }, wave = () => { net.send({ t: 'hi', k: 1 }); hud.toast('Du winkst der Gruppe zu', 1200); };
$('ride').onclick = ride; $('kEnd').onclick = end; $('sumX').onclick = () => $('sum').close(); $('fit').onclick = () => { try { save(`wattwanderer-${route.id}-${new Date().toISOString().slice(0, 10)}.fit`, toFIT(rec)); } catch (e) { alert(e.message); } }; $('tcx').onclick = () => save(`wattwanderer-${route.id}-${new Date().toISOString().slice(0, 10)}.tcx`, rec.toTCX()); $('kPause').onclick = pause; $('kCam').onclick = () => rig.toggle(); $('kHi').onclick = wave; $('kPl').onclick = () => sim.setWatts(simW = clamp(simW + 10, 0, 1500)); $('kMi').onclick = () => sim.setWatts(simW = clamp(simW - 10, 0, 1500));
{ let id = null, x = 0, y = 0; const c = $('c'); c.onpointerdown = e => { if (mode !== 'ride' || id !== null) return; id = e.pointerId; x = e.clientX; y = e.clientY; c.setPointerCapture(id); }; c.onpointermove = e => { if (e.pointerId === id) rig.drag = [(e.clientX - x) / Math.min(innerWidth, 900) * 5, (y - e.clientY) / innerHeight * 1.2]; }; c.onpointerup = c.onpointercancel = e => { if (e.pointerId === id) { id = null; rig.drag = null; } }; }
rig.onButton = n => ({ view: () => rig.toggle(), wave, pause })[n]?.(); net.addEventListener('hi', e => hud.toast(`${e.detail.name} winkt dir zu`));
addEventListener('keydown', e => { if (mode !== 'ride' || $('sum').open) return; const k = e.key; if (rig.key(k, true)) return e.preventDefault(); if (k === 'c') rig.toggle(); else if (k === 'w') wave(); else if (k === ' ') { e.preventDefault(); if (!e.repeat) pause(); } else if (k === 'b') brake = true; else if (k === 'a') lane = clamp(lane - .25, -2, 2); else if (k === 'd') lane = clamp(lane + .25, -2, 2); else if (dev === sim && (k === '+' || k === '-')) sim.setWatts(simW = clamp(simW + (k === '+' ? 10 : -10), 0, 1500)); });
addEventListener('keyup', e => { rig.key(e.key, false); if (e.key === 'b') brake = false; }); addEventListener('blur', () => { rig.keys.clear(); brake = false; });

const put = (g, p) => { g.position.set(p.x - world.o.x, p.y, p.z - world.o.z); g.rotation.set(0, 0, 0); g.rotateY(Math.atan2(p.tx, p.tz)); g.rotateX(-Math.atan(track.grade(p.d) / 100)); };
let prev = performance.now(), last1 = 0, lastPos = 0, frames = 0, fpsT = 0, lastW = 0, pend = 0; const A = {}, B = {}, C = {};
function move(dt, now, D, watts, cad) {
  let draft = 1; for (const e of others.values()) { const gap = e.o.d - S.d; if (gap > .8 && gap < 12) draft = Math.min(draft, draftFactor(gap)); }
  const maxV = track.speedLimit(S.d, world), i = Math.floor(track.f(S.d)), grade = track.grade(S.d), surface = world.width(i)[1];
  const n = step({ v: S.v, dist: S.d }, { watts, grade, altitude: track.y(S.d), riderKg: P.kg, heightCm: P.cm, bike: P.bike, surface, draft, braking: brake, dt, maxV }); S.v = n.v; ridden += n.dist - S.d; S.d = n.dist; if (S.v > .3) time += dt;
  for (const s of route.skips) if (S.d >= (s.at - 3) * route.step && i < s.at + 1 && lastSkip !== s.at) { lastSkip = s.at; S.d = Math.min(track.len, S.d + 6 * route.step); refY = track.y(S.d); $('fade').classList.add('on'); hud.toast(s.name, 5000); rig.snap = true; setTimeout(() => $('fade').classList.remove('on'), 2500); }
  const y = track.y(S.d); if (y - refY > 2) { climb += y - refY; refY = y; } else if (refY - y > 2) refY = y;
  if (S.d >= track.len - 3) { hud.toast('Ziel erreicht!', 5000); return end(); }
  if (P.share && now - lastPos > 200) { lastPos = now; net.send({ t: 'pos', route: route.id, d: S.d, v: S.v, w: watts, c: cad, kg: P.kg }); }
  if (now - last1 > 1000) { last1 = now; const b = BIKES[P.bike]; dev.setSlope(clamp(grade, -15, 20), { difficulty: P.dif / 100, crr: b.crr?.[surface] }); const p = track.at(S.d, 0, B, world), [lat, lon] = track.ll(p); if (S.v > .3) rec.push({ lat, lon, ele: p.y, dist: ridden, speed: S.v, power: watts, cadence: cad, hr: hr.data?.hr || D.hr || 0 });
    hud.slow({ watts, v: S.v, d: S.d, i: p.i, ele: p.y, len: track.len }, route, [...net.pack.values()].filter(o => o.r.route === route.id).map(o => ({ n: o.r.name, d: o.d, w: o.r.w, kg: o.r.kg })), P, photos); }
}
let manual = false; function tick(now) {
  if (!manual) requestAnimationFrame(tick); const elapsed = clamp((now - prev) / 1000, 0, .5), dt = Math.min(.1, elapsed); prev = now; if (!world) return; wind.value = now / 1000; sky.material.uniforms.t.value = now / 1000;
  const D = dev?.data || {}, riding = mode === 'ride' && !paused, watts = riding ? D.power || 0 : 0, cad = D.cadence || 0; if (riding) move(elapsed, now, D, watts, cad); else if (mode === 'ride') S.v = 0;
  const p = track.at(S.d, lane, A, world), grade = track.grade(S.d); put(me.g, p); me.update(dt, { cad: mode === 'menu' ? 70 : watts > 5 ? cad || 75 : 0, v: mode === 'menu' ? 0 : S.v, lean: clamp(-track.curve(S.d) * S.v * S.v / 9.81, -.5, .5), watts, grade, kg: P.kg }); me.g.visible = !(mode === 'ride' && rig.view === 1);
  for (const [id, o] of net.pack) { if (mode !== 'ride' || o.r.route !== route.id) continue; let e = others.get(id); if (!e) { e = { o, r: new Rider(o.r.look) }; e.tag = nameTag(o.r.name); e.r.g.add(e.tag); near.add(e.r.g); others.set(id, e); } const tgt = o.r.d + o.r.v * Math.min(1.5, (now - o.t) / 1000); o.d += o.r.v * dt; o.d += (tgt - o.d) * (Math.abs(tgt - o.d) > 40 ? 1 : Math.min(1, dt * 2)); e.o = o; e.r.g.visible = Math.abs(o.d - S.d) < 900 && o.d < track.len; if (e.r.g.visible) { put(e.r.g, track.at(o.d, .9 - (id % 4) * .7, B, world)); e.r.set(o.r.look); e.r.update(dt, { cad: o.r.c, v: o.r.v, watts: o.r.w, kg: o.r.kg || 75 }); } }
  for (const [id, e] of others) if (!net.pack.has(id) || mode !== 'ride' || net.pack.get(id).r.route !== route.id) { near.remove(e.r.g); others.delete(id); }
  world.traffic.update(dt, p, S.v, q.cars ?? 8);
  const tunnel = world.updateTunnel(p.i); rig.update(dt, { mode, p, speed: S.v, grade, tunnel, bridge: route.flag[p.i] === 1, ahead: track.at(Math.min(track.len, S.d + (rig.view ? 24 : 14)), rig.view ? lane : 0, C, world), world });
  if (now - lastW > 180) { lastW = now; pend = world.update(rig.eye.x, rig.eye.z, now); world.updateRoad(p.i); world.showGrass(rig.eye.x, rig.eye.z); put(me.g, p); cam.position.copy(rig.eye).sub(world.o); cam.updateMatrixWorld(); }
  const f = Math.min(1, dt * 3); sun.intensity += ((tunnel ? .25 : 2.9) - sun.intensity) * f; hemi.intensity += ((tunnel ? .6 : 2.15) - hemi.intensity) * f; const g = me.g.position, sn = 140 / (q.shadow || 1024); sun.target.position.set(Math.round(g.x / sn) * sn, g.y, Math.round(g.z / sn) * sn); sun.position.copy(sun.target.position).addScaledVector(SUN, 200);
  cam.updateMatrixWorld(); world.aim(cam, p.i);
  camF.position.copy(cam.position); camF.quaternion.copy(cam.quaternion); sky.position.copy(cam.position); R.info.reset(); R.clear(); R.render(far, camF); R.clearDepth(); R.render(near, cam);
  if (mode === 'ride') hud.fast(now, { watts, cad, grade, hr: hr.data?.hr || D.hr, v: S.v, time, dist: ridden, climb, ele: p.y, left: track.len - S.d, ftp: P.ftp, kg: P.kg }); frames++; if (now - fpsT > 1000) { window.__rw = { fps: frames, pend, calls: R.info.render.calls, tris: R.info.render.triangles, tex: R.info.memory.textures, d: S.d }; frames = 0; fpsT = now; }
}
loadRoutes().then(() => { const id = new URLSearchParams(location.search).get('strecke'); return open((routes.find(r => r.id === id) || routes.find(r => r.id === P.route) || routes[0])?.id); }); requestAnimationFrame(tick);
window.__t = { frame(dt) { if (!manual) { manual = true; this.vt = performance.now() + 50; prev = this.vt; } this.vt += dt * 1000; tick(this.vt); return pend; }, live() { manual = false; prev = performance.now(); requestAnimationFrame(tick); }, get pend() { return pend; }, setStart, open, rig, sim, R, get S() { return S; }, get world() { return world; } };
