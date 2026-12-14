import test from 'node:test'; import assert from 'node:assert/strict'; import { Recorder } from '../public/js/recorder.js'; import { toFIT, crc16 } from '../public/js/fit.js';
const SIGNED = 0x85;
function read(f) { const d = new DataView(f.buffer), defs = {}, M = []; let p = 14; const end = 14 + d.getUint32(4, true); while (p < end) { const h = f[p++]; if (h & 0x40) { const g = d.getUint16(p + 2, true), n = f[p + 4]; defs[h & 15] = { g, F: Array.from({ length: n }, (_, k) => [...f.subarray(p + 5 + k * 3, p + 8 + k * 3)]) }; p += 5 + n * 3; } else { const q = defs[h & 15], o = { g: q.g }; for (const [n, s, t] of q.F) { o[n] = s === 1 ? f[p] : s === 2 ? d.getUint16(p, true) : t === SIGNED ? d.getInt32(p, true) : d.getUint32(p, true); p += s; } M.push(o); } } assert.equal(p, end); return M; }
test('FIT: Prüfsummen, Punkte, virtuelle Radfahrt', () => {
  let now = Date.UTC(2026, 0, 1, 12); const r = new Recorder({ storage: null, clock: () => now }); r.start();
  for (let i = 0; i < 120; i++) { r.push({ lat: 47.5, lon: 12.25, ele: 500 + i * .1, dist: i * 8, speed: 8, power: 200, cadence: 90, hr: 0 }); now += 1000; } r.stop();
  const f = toFIT(r), M = read(f), P = M.filter(m => m.g === 20), s = M.find(m => m.g === 18);
  assert.equal(String.fromCharCode(...f.subarray(8, 12)), '.FIT'); assert.equal(crc16(f), 0); assert.equal(P.length, r.samples.length); assert.ok(P.length > 100);
  assert.ok(Math.abs(P[50][0] * 180 / 2 ** 31 - 47.5) < 1e-6); assert.equal(P[50][7], 200); assert.equal(P[50][3], 255, 'ohne Pulsgurt kein Puls'); assert.equal(s[5], 2); assert.equal(s[6], 58); assert.ok(Math.abs(s[9] / 100 - r.summary().distance) < 1); assert.equal(s[253] - s[2], Math.round((r.samples.at(-1).t - r.samples[0].t) / 1000));
  assert.ok(s[11] < 65535, 'Kalorien'); assert.ok(s[22] < 65535, 'Aufstieg');
});
