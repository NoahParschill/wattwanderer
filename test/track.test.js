import test from 'node:test';
import assert from 'node:assert/strict';
import { Track, RoadProfile } from '../public/js/util.js';
import { step } from '../public/js/physics.js';

function route(surface = 'asphalt') {
  const x = [], y = [], z = [];
  for (let i = 0; i < 50; i++) {
    x.push(Math.min(i, 25) * 6);
    z.push(Math.max(0, i - 25) * 6);
    y.push(i * .6);
  }
  return { x, y, z, step: 6, n: x.length, skipAt: new Set(), surf: [[0, 4, surface]] };
}

test('Konstante Steigung auch an Start und Ziel, kein Anstieg über Transfers', () => {
  const t = new Track(route());
  for (const d of [0, 3, 25, t.len - 1, t.len]) assert.ok(Math.abs(t.grade(d) - 10) < 1e-8);
  t.r.skipAt.add(10);
  assert.equal(t.grade(58), 0);
});

test('Breiten und Beläge an Abschnittsgrenzen und ohne Kartendaten', () => {
  const road = new RoadProfile({ n: 9, surf: [[1, 3, 'ground'], [4, 12, 'asphalt']] });
  assert.equal(road.width(3)[1], 'ground');
  assert.equal(road.width(4)[1], 'asphalt');
  assert.equal(road.smoothW(0), 3);
  assert.equal(road.smoothW(4), (3 * 3 + 4 * 9) / 7);
  assert.equal(road.smoothW(8), 9);
  assert.equal(new RoadProfile({ n: 9, surf: [] }).smoothW(4), 3);
});

test('Vorausschau bremst vor der Kurve und berücksichtigt den Belag', () => {
  function limit(surface) {
    const r = route(surface), road = new RoadProfile(r), t = new Track(r);
    return d => t.speedLimit(d, road);
  }
  const asphalt = limit('asphalt'), dirt = limit('ground');
  assert.equal(asphalt(0), 22);
  assert.ok(asphalt(90) < 22 && asphalt(90) > asphalt(120));
  assert.ok(dirt(120) < asphalt(120));
  assert.equal(asphalt(175), 22);
});

test('Beim Bremsen treiben weder Motor noch Pedale weiter an', () => {
  const input = { dt: .5, bike: 'ebike', braking: true };
  const state = { v: 5, dist: 10 };
  const result = step(state, { ...input, watts: 300 });
  assert.equal(result.assist, 0);
  assert.equal(result.v, step(state, input).v);
  assert.ok(result.dist > state.dist + result.v * input.dt);
});
