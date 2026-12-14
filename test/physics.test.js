import test from 'node:test';
import assert from 'node:assert/strict';
import { BIKES, step, steadySpeed, draftFactor, airDensity, riderCdA, cornerSpeed } from '../public/js/physics.js';

const kmh = input => steadySpeed(input) * 3.6;
const between = (x, lo, hi) => assert.ok(x >= lo && x <= hi, `${x} nicht in ${lo}..${hi}`);
const run = (input, seconds, dt = 1 / 60, s = { v: 0, dist: 0 }) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) s = step(s, { ...input, dt });
  return s;
};

test('Referenzgeschwindigkeiten', () => {
  between(kmh({ watts: 200 }), 33, 36);
  between(kmh({ watts: 250, grade: 8 }), 12, 13);
  between(kmh({ watts: 300, bike: 'aero' }), 42, 46);
  between(kmh({ watts: 100, bike: 'city' }), 19, 24);
  between(kmh({ watts: 0, grade: -8 }), 60, 80);
  assert.equal(kmh({ watts: 0 }), 0);
});
test('Reihenfolge der Räder und Beläge', () => {
  const f = (bike, surface) => kmh({ watts: 200, bike, surface });
  assert.ok(f('aero') > f('road') && f('road') > f('gravel') && f('gravel') > f('mtb') && f('gravel') > f('city'));
  assert.ok(f('gravel', 'gravel') > f('road', 'gravel'));
  assert.ok(f('mtb', 'ground') < f('mtb', 'asphalt'));
  for (const b of Object.values(BIKES)) {
    assert.ok(b.label);
    assert.deepEqual(Object.keys(b.crr), ['asphalt', 'paving', 'gravel', 'ground', 'cobble']);
  }
});
test('step konvergiert gegen steadySpeed, unabhängig von dt', () => {
  for (const input of [{ watts: 200 }, { watts: 250, grade: 8 }, { watts: 60, grade: 14 }, { watts: 150, bike: 'ebike', grade: 5 }]) {
    const want = steadySpeed(input);
    for (const dt of [1 / 144, 1 / 30, 1, 7]) {
      const s = run(input, 700, dt);
      assert.ok(Math.abs(s.v - want) < 0.03 * want, `${JSON.stringify(input)} dt=${dt}: ${s.v} statt ${want}`);
    }
  }
});
test('sanftes Anfahren aus dem Stand', () => {
  let s = { v: 0, dist: 0 }, last = 0;
  for (let i = 0; i < 600; i++) {
    s = step(s, { watts: 400, dt: 1 / 60 });
    assert.ok(s.v >= last && s.v - last <= 1.25 / 60);
    last = s.v;
  }
  assert.ok(s.v > 5);
});
test('Ausrollen, Bremsen, Tempolimit, kein Rückwärtsrollen', () => {
  const roll = step({ v: 10, dist: 0 }, { watts: 0, dt: 1 });
  assert.ok(roll.coasting && roll.v < 10 && roll.v > 9.5);
  assert.equal(run({ braking: 1 }, 3, 1 / 60, { v: 10, dist: 0 }).v, 0);
  assert.equal(run({ watts: 0, grade: 10 }, 60, 1 / 60, { v: 5, dist: 0 }).v, 0);
  const s = step({ v: 15, dist: 0 }, { grade: -8, maxV: 8, dt: 1 });
  assert.ok(s.limited); between(s.v, 11, 12.5);
  between(run({ grade: -8, maxV: 8 }, 10, 1 / 60, { v: 15, dist: 0 }).v, 7.99, 8.001);
});
test('E-Bike unterstützt nur bis 25 km/h', () => {
  assert.ok(steadySpeed({ watts: 100, bike: 'ebike', grade: 6 }) > 1.6 * steadySpeed({ watts: 100, bike: 'city', grade: 6 }));
  assert.equal(step({ v: 7.5 }, { watts: 150, bike: 'ebike', dt: 0.01 }).assist, 0);
  assert.equal(step({ v: 3 }, { watts: 150, bike: 'ebike', dt: 0.01 }).assist, 250);
  assert.equal(step({ v: 3 }, { watts: 0, bike: 'ebike', dt: 0.01 }).assist, 0);
});
test('Windschatten, Luftdichte, CdA, Kurven', () => {
  between(draftFactor(0.3), 0.6, 0.7);
  assert.ok(draftFactor(2) < draftFactor(5) && draftFactor(5) < 1);
  assert.equal(draftFactor(25), 1); assert.equal(draftFactor(null), 1); assert.equal(draftFactor(-1), 1);
  assert.ok(kmh({ watts: 200, draft: draftFactor(0.5) }) > kmh({ watts: 200 }) + 3);
  between(airDensity(2000), 1, 1.01);
  assert.ok(kmh({ watts: 200, altitude: 2000 }) > kmh({ watts: 200 }));
  between(riderCdA(178, 75, 'road'), 0.3, 0.34);
  assert.ok(riderCdA(195, 95) > riderCdA(165, 55));
  between(cornerSpeed(20) * 3.6, 25, 35);
});
test('ungültige Eingaben bleiben endlich', () => {
  const s = step({ v: NaN }, { watts: NaN, grade: NaN, altitude: NaN, dt: NaN });
  assert.equal(s.v, 0); assert.equal(s.dist, 0);
  assert.deepEqual(step({ v: 3, dist: 1, name: 'x' }, { dt: 0 }).name, 'x');
});
