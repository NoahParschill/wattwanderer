import test from 'node:test'; import assert from 'node:assert/strict'; import { profile } from '../lib/route.js';
test('Profil: glättet, begrenzt Steigung, grobe Höhen außerhalb amtlicher Abschnitte stärker', () => {
  const n = 600, raw = Array.from({ length: n }, (_, i) => 100 + Math.sin(i / 7) * 2 + i * .05), r = { n, raw, skips: [], bridges: [], tunnels: [], fine: [[0, 299]] };
  profile(r); assert.equal(r.y.length, n); const g = r.y.slice(1).map((v, i) => Math.abs(v - r.y[i]) / 6 * 100); assert.ok(Math.max(...g) <= 13.01);
  const wig = (a, b) => { let s = 0; for (let i = a + 1; i < b - 1; i++) s += Math.abs(r.y[i + 1] - 2 * r.y[i] + r.y[i - 1]); return s; }; assert.ok(wig(320, 580) < wig(20, 280) * .5); assert.ok(Number.isFinite(r.up));
});
