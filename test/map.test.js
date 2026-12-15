import test from 'node:test';
import assert from 'node:assert/strict';
import { loopWalks } from '../public/js/city.js';
import { RoadProfile } from '../public/js/util.js';
import { roadsideTrees } from '../lib/bake.js';

test('Markierungen wechseln zwischen Hauptstraße und Radweg auch bei gleichem Asphalt', () => {
  const road = new RoadProfile({ n: 50, surf: [
    [0, 7.2, 'asphalt', 'primary'], [10, 2, 'asphalt', 'path'],
    [15, 5.5, 'asphalt', 'residential'], [20, 6, 'asphalt', 'tertiary'],
    [30, 7, 'gravel', 'primary'], [40, 6, 'asphalt', 'cycleway']
  ] });
  assert.deepEqual([9, 10, 15, 20, 30, 40].map(i => road.markings(i)), [2, 0, 0, 1, 0, 0]);
});

test('Nur hohe, bisher ausgesparte Kronen am Weg ergänzen, keine Doppelung an Kachelgrenzen', () => {
  const r = { n: 2, x: [1, 7], z: [10, 10], y: [3, 3], grid: new Map([[0, [0, 1]]]),
    flag: new Uint8Array(2), surf: [[0, 2, 'asphalt', 'path']] };
  const trees = [
    [4, 11, 13.4, 3], [4, 10, 13, 3], [4, 11, 4, 2],
    [4, 12, 12, 4], [4, 11, 11, .5], [256, 11, 13, 3]
  ];
  const extra = roadsideTrees(r, trees, 0, 0);
  assert.equal(extra.length, 1);
  assert.equal(extra[0].length, 10);
  assert.equal(extra[0][4], 67);
  assert.equal(extra[0][9], 30);
  r.flag.fill(2);
  assert.deepEqual(roadsideTrees(r, trees, 0, 0), []);
});

test('Gehwege am Rundenschluss nur auf durchgehend vorhandener Seite verbinden', () => {
  const r = { n: 6, x: [0, 1, 2, 3, 4, 5], z: [0, 0, 0, 0, 0, 0], y: Array(6).fill(10), flag: new Uint8Array(6), surf: [[0, 5.5, 'asphalt', 'residential']] };
  const profile = new RoadProfile(r);
  const runs = [{ p: [1, 0, 10, 10, 10, 0], sl: '1', sr: '0' }, { p: [4, 0, 10, 10, 10, 0], sl: '1', sr: '1' }];
  const [join] = loopWalks(r, runs, profile);
  assert.equal(join.sl, '1111');
  assert.equal(join.sr, '0000');
  assert.equal(join.p.length, 24);
  assert.deepEqual(loopWalks(r, runs.slice(1), profile), []);
});
