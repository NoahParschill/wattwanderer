import test from 'node:test';
import assert from 'node:assert/strict';
import { Recorder } from '../public/js/recorder.js';

const T0 = Date.UTC(2026, 0, 1, 12);
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≉ ${b}`);
const memory = (limit = Infinity) => {
  const m = new Map();
  return { m, getItem: k => m.get(k) ?? null, removeItem: k => m.delete(k),
    setItem: (k, v) => { if (v.length > limit) throw new Error('QuotaExceededError'); m.set(k, v); } };
};
const make = opts => {
  const r = new Recorder({ storage: null, clock: () => r.now ?? T0, ...opts });
  r.start();
  return r;
};
const ride = (r, from, to, f = () => ({})) => {
  for (let i = from; i <= to; i++) {
    r.now = T0 + i * 1000;
    r.push({ lat: 47 + i * 1e-5, lon: 8 - i * 1e-5, ele: 400 + i * 0.1, dist: i * 10, speed: 10, power: 200, cadence: 90, hr: 150, ...f(i) });
  }
};
// Minimale Wohlgeformtheitsprüfung
const wellFormed = x => {
  const stack = [];
  for (const [, close, tag, self] of x.replace(/<\?.*?\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (close) assert.equal(stack.pop(), tag); else if (!self) stack.push(tag);
  }
  assert.equal(stack.length, 0);
};

test('eine Stunde an der Schwelle', () => {
  const r = make({ ftp: 200, maxHr: 200 });
  ride(r, 0, 3600);
  const s = r.stop();
  assert.equal(s.time, 3600); near(s.distance, 36000); near(s.avgSpeed, 10); near(s.avgPower, 200);
  near(s.normalizedPower, 200); near(s.intensityFactor, 1); near(s.tss, 100); near(s.workKJ, 720); near(s.kcal, 717, 1);
  near(s.climb, 360, 1); assert.equal(s.avgHr, 150); assert.equal(s.avgCadence, 90);
  assert.equal(s.powerZones[3], 3600); assert.equal(s.hrZones[2], 3600);
});
test('NP über Durchschnitt bei Intervallen, Trittfrequenz ohne Nullen', () => {
  const r = make();
  ride(r, 0, 1200, i => i % 120 < 60 ? { power: 300, cadence: 100 } : { power: 100, cadence: 0 });
  const s = r.summary();
  near(s.avgPower, 200, 1); assert.ok(s.normalizedPower > 215 && s.normalizedPower < 300);
  assert.equal(s.avgCadence, 100); assert.equal(s.maxPower, 300);
});
test('60 Aufrufe/s ergeben 1 Punkt/s mit Mittelwerten; leicht frühe Timer lassen nichts aus', () => {
  const r = make();
  for (let f = 0; f <= 600; f++) r.push({ dist: f / 6, power: f % 2 ? 100 : 300 }, T0 + f * 1000 / 60);
  assert.equal(r.samples.length, 11);
  near(r.samples[5].power, 200, 4);
  r.samples.forEach((s, i) => near(s.t, T0 + i * 1000, 20));
  const e = make();
  for (let i = 0; i < 20; i++) e.push({ power: 1 }, T0 + i * 999);
  assert.ok(e.samples.length >= 19);
});
test('Pausen zählen nicht; Streckenrücksprung zählt weiter', () => {
  const r = make();
  ride(r, 0, 10); r.pause(); ride(r, 11, 50); r.resume(); ride(r, 51, 60, i => ({ dist: (i - 51) * 10 }));
  ride(r, 100, 110, i => ({ dist: (i - 91) * 10 })); // Lücke = automatische Pause
  const s = r.summary();
  assert.equal(s.time, 10 + 9 + 10); assert.equal(s.elapsed, 110); near(s.distance, 100 + 90 + 100);
  assert.equal(r.toTCX().match(/<Track>/g).length, 3);
});
test('Höhenrauschen ergibt keine Höhenmeter', () => {
  const r = make();
  ride(r, 0, 600, i => ({ ele: 400 + (i % 2 ? 0.4 : -0.4) }));
  assert.equal(r.summary().climb, 0);
});
test('TCX und GPX', () => {
  const r = make({ title: 'Grimsel & <Furka>' });
  ride(r, 0, 5, i => i === 3 ? { lat: null, hr: null, power: null, speed: null } : {});
  const tcx = r.toTCX(), gpx = r.toGPX();
  wellFormed(tcx); wellFormed(gpx);
  assert.match(tcx, /<Activity Sport="Biking"><Id>2026-01-01T12:00:00.000Z<\/Id>/);
  assert.match(tcx, /<ns3:TPX><ns3:Speed>10.00<\/ns3:Speed><ns3:Watts>200<\/ns3:Watts><\/ns3:TPX>/);
  assert.match(tcx, /Grimsel &amp; &lt;Furka&gt; \(Radwelt, VirtualRide\)/);
  assert.equal(tcx.match(/<Trackpoint>/g).length, 6);
  assert.equal(new Set(tcx.match(/<Time>.*?<\/Time>/g)).size, 6);
  assert.match(gpx, /<type>VirtualRide<\/type>/);
  assert.equal(gpx.match(/<trkpt /g).length, 5);
  assert.match(gpx, /<power>200<\/power>.*<gpxtpx:hr>150<\/gpxtpx:hr><gpxtpx:cad>90</);
  wellFormed(make().toTCX()); wellFormed(make().toGPX());
  assert.equal(make().summary().time, 0);
});
test('Sichern und Wiederherstellen', () => {
  const storage = memory(), r = make({ storage, ftp: 250, title: 'A' });
  ride(r, 0, 25); // automatische Sicherung nach 20 s
  assert.ok(storage.m.size);
  ride(r, 26, 600, i => i === 30 ? { hr: null } : {}); r.pause(); r.resume(); ride(r, 602, 700);
  r.stop();
  assert.ok(storage.m.get('radwelt.ride').length < 40 * r.samples.length);
  const b = Recorder.restore({ storage }), x = r.summary(), y = b.summary();
  assert.equal(b.state, 'paused'); assert.equal(b.title, 'A'); assert.equal(b.ftp, 250);
  assert.equal(b.samples.length, r.samples.length);
  for (const k of ['time', 'distance', 'climb', 'normalizedPower', 'avgHr', 'tss']) near(x[k], y[k], 0.2);
  near(b.samples[300].lat, r.samples[300].lat, 1e-6); assert.equal(b.samples[30].hr, null);
  b.resume(); b.push({ dist: 0 }, T0 + 9e5); b.push({ dist: 10 }, T0 + 9e5 + 1000);
  near(b.summary().distance, y.distance + 10, 0.2);
  b.clearSaved();
  assert.equal(Recorder.restore({ storage }), null);
});
test('voller, defekter oder fehlender Speicher', () => {
  const small = memory(8000), r = make({ storage: small });
  ride(r, 0, 600);
  assert.equal(r.save(), true); // ausgedünnt
  near(Recorder.restore({ storage: small }).summary().time, 600, 1);
  const none = make({ storage: memory(5) });
  ride(none, 0, 60);
  assert.equal(none.save(), false); assert.equal(none.saveOk, false); assert.equal(none.samples.length, 61);
  const bad = memory(); bad.m.set('radwelt.ride', '{"v":1,"data":{"t":[1]}}');
  assert.equal(Recorder.restore({ storage: bad }), null);
  assert.equal(Recorder.restore(), null);
});
