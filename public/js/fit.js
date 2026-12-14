// Fahrt als FIT-Datei (Garmin-Format). Untertyp "virtual_activity" kennzeichnet sie als virtuelle Radfahrt,
// damit Portale wie Strava sie nicht für eine Fahrt auf echter Straße halten.
const EPOCH = 631065600, T = { e: [1, 0x00, 0xFF, 'setUint8'], b: [1, 0x02, 0xFF, 'setUint8'], h: [2, 0x84, 0xFFFF, 'setUint16'], i: [4, 0x85, 0x7FFFFFFF, 'setInt32'], w: [4, 0x86, 0xFFFFFFFF, 'setUint32'], z: [4, 0x8C, 0, 'setUint32'] };
const CRC = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
export const crc16 = (a, c = 0) => { for (const v of a) for (const n of [v & 15, v >> 4]) c = (c >> 4) ^ CRC[c & 15] ^ CRC[n]; return c; };
const sec = t => Math.round(t / 1000) - EPOCH;
export function toFIT(rec) {
  const S = rec.samples, m = rec.summary(), out = []; if (!S.length) throw new Error('Keine Fahrt aufgezeichnet');
  const num = (v, t) => { const a = new DataView(new ArrayBuffer(T[t][0])), max = t === 'i' ? 0x7FFFFFFE : T[t][2] - 1; a[T[t][3]](0, v == null || !Number.isFinite(v) ? T[t][2] : t === 'z' ? v : Math.max(t === 'i' ? -0x7FFFFFFF : 0, Math.min(max, Math.round(v))), true); out.push(...new Uint8Array(a.buffer)); };
  const define = (local, global, F) => { out.push(0x40 | local, 0, 0, global & 255, global >> 8, F.length); for (const [n, t] of F) out.push(n, T[t][0], T[t][1]); return (...v) => { out.push(local); F.forEach(([, t], k) => num(v[k], t)); }; };
  const t0 = sec(S[0].t), t1 = sec(S.at(-1).t), el = (t1 - t0) * 1000, tm = Math.min(el, m.time * 1000), semi = d => d == null ? null : d * 2 ** 31 / 180;
  define(0, 0, [[0, 'e'], [1, 'h'], [2, 'h'], [3, 'z'], [4, 'w']])(4, 255, 0, 1, t0);
  const event = define(1, 21, [[253, 'w'], [0, 'e'], [1, 'e']]), point = define(2, 20, [[253, 'w'], [0, 'i'], [1, 'i'], [2, 'h'], [3, 'b'], [4, 'b'], [5, 'w'], [6, 'h'], [7, 'h']]);
  event(t0, 0, 0); S.forEach((s, k) => { if (k && s.seg !== S[k - 1].seg) { event(sec(S[k - 1].t), 0, 4); event(sec(s.t), 0, 0); } point(sec(s.t), semi(s.lat), semi(s.lon), s.ele == null ? null : (s.ele + 500) * 5, s.hr || null, s.cadence, s.dist == null ? null : s.dist * 100, s.speed == null ? null : s.speed * 1000, s.power); }); event(t1, 0, 4);
  define(3, 19, [[253, 'w'], [2, 'w'], [7, 'w'], [8, 'w'], [9, 'w'], [11, 'h'], [25, 'e'], [39, 'e']])(t1, t0, el, tm, m.distance * 100, m.kcal, 2, 58);
  define(4, 18, [[253, 'w'], [2, 'w'], [7, 'w'], [8, 'w'], [9, 'w'], [11, 'h'], [20, 'h'], [21, 'h'], [22, 'h'], [25, 'h'], [26, 'h'], [5, 'e'], [6, 'e'], [16, 'b'], [17, 'b']])(t1, t0, el, tm, m.distance * 100, m.kcal, m.avgPower, m.maxPower, m.climb, 0, 1, 2, 58, m.avgHr || null, m.maxHr || null);
  define(5, 34, [[253, 'w'], [0, 'w'], [1, 'h'], [2, 'e'], [3, 'e'], [4, 'e']])(t1, tm, 1, 0, 26, 1);
  const h = new Uint8Array(14), d = new DataView(h.buffer); h.set([14, 0x10]); d.setUint16(2, 2195, true); d.setUint32(4, out.length, true); h.set([46, 70, 73, 84], 8); d.setUint16(12, crc16(h.subarray(0, 12)), true);
  const f = new Uint8Array(14 + out.length + 2); f.set(h); f.set(out, 14); new DataView(f.buffer).setUint16(f.length - 2, crc16(f.subarray(0, f.length - 2)), true); return f;
}
