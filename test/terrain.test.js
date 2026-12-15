import test from 'node:test';
import assert from 'node:assert/strict';
import { terrainLevels } from '../public/js/terrain.js';

for (const n of [65, 97]) {
  test(`Gelände mit ${n} Stützpunkten behält Rand, Orientierung und Fläche`, () => {
    const end = n - 1, skirt = 6 * end * end;
    const full = new Uint32Array(skirt + end * 24);
    full.fill(n * n, skirt);
    const heights = Float32Array.from({ length: n * n }, (_, i) => (i % n) + 2 * Math.floor(i / n));
    const { index, error } = terrainLevels(n, heights, full);
    assert.equal(error, 0);
    assert.deepEqual(index.slice(0, full.length), Uint16Array.from(full));
    assert.deepEqual(index.slice(-end * 24), Uint16Array.from(full.subarray(skirt)));
    const coarse = index.subarray(full.length, index.length - end * 24);
    assert.ok(coarse.length < skirt / 3);
    const edges = new Map();
    function add(a, b) {
      const key = Math.min(a, b) * n * n + Math.max(a, b);
      edges.set(key, (edges.get(key) || 0) + 1);
    }
    const x = i => i % n, z = i => Math.floor(i / n);
    let area = 0;
    for (let i = 0; i < coarse.length; i += 3) {
      const a = coarse[i], b = coarse[i + 1], c = coarse[i + 2];
      const double = (z(b) - z(a)) * (x(c) - x(a)) - (x(b) - x(a)) * (z(c) - z(a));
      assert.ok(double > 0);
      area += double / 2;
      add(a, b); add(b, c); add(c, a);
    }
    assert.equal(area, end * end);
    // Mit dem Außenrand muss jede Kante genau zweimal vorkommen.
    for (let i = 0; i < end; i++) {
      add(i, i + 1); add(end * n + i, end * n + i + 1);
      add(i * n, (i + 1) * n); add(i * n + end, (i + 1) * n + end);
    }
    for (const count of edges.values()) assert.equal(count, 2);
    heights[3 * n + 3] += 12;
    assert.equal(terrainLevels(n, heights, full).error, 12);
  });
}
