import { cornerSpeed } from './physics.js';

export const $ = id => document.getElementById(id);
const formats = new Map();
export function de(v, d = 0) {
  if (!formats.has(d)) formats.set(d, new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }));
  return formats.get(d).format(v);
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const clock = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const save = (n, t) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'application/octet-stream' })); a.download = n; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
export const profilePath = (y, w, h) => { const a = Math.min(...y), b = Math.max(a + 40, ...y); return y.map((v, i) => `${i ? 'L' : 'M'}${(i / (y.length - 1) * w).toFixed(1)} ${(h - 3 - (v - a) / (b - a) * (h - 8)).toFixed(1)}`).join('') + `L${w} ${h}L0 ${h}Z`; };

/** Position auf der Strecke: Catmull-Rom zwischen den 6-m-Stützpunkten */
export class Track {
  constructor(r) { this.r = r; this.len = (r.n - 2) * r.step; this.limits = new Float32Array(r.n); }
  f(d) { return clamp(d / this.r.step, 0, this.r.n - 1.001); }
  y(d) { const f = this.f(d), i = f | 0, u = f - i, y = this.r.y; if (this.r.skipAt.has(i + 1)) return y[i]; return y[i] * (1 - u) + y[i + 1] * u; }
  grade(d) { const a = Math.max(0, d - 9), b = Math.min(this.len, d + 9), i = this.f(a) | 0, j = (this.f(b) | 0) + 1; for (let k = i; k <= j; k++) if (this.r.skipAt.has(k)) return 0; return b > a ? (this.y(b) - this.y(a)) / (b - a) * 100 : 0; }
  at(d, off, out, world) {
    const r = this.r, f = this.f(d), i = f | 0, u = f - i, far = j => Math.abs(r.x[j] - r.x[i]) + Math.abs(r.z[j] - r.z[i]) > 60;
    const g = k => { const j = clamp(i + k, 0, r.n - 1); return far(j) ? (k > 0 && !far(clamp(i + 1, 0, r.n - 1)) ? i + 1 : i) : j; }, a = g(-1), b = i, c = g(1), e = g(2);
    const cr = (p0, p1, p2, p3) => .5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u), dv = (p0, p1, p2, p3) => .5 * ((p2 - p0) + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * u + 3 * (3 * p1 - p0 - 3 * p2 + p3) * u * u);
    let tx = dv(r.x[a], r.x[b], r.x[c], r.x[e]), tz = dv(r.z[a], r.z[b], r.z[c], r.z[e]); let l = Math.hypot(tx, tz); if (l < 1e-6) { tx = r.x[i] - r.x[Math.max(0, i - 1)]; tz = r.z[i] - r.z[Math.max(0, i - 1)]; l = Math.hypot(tx, tz) || 1; } tx /= l; tz /= l;
    const W = Math.max(0, (world ? world.smoothW(i) : 3) / 2 - .45), o = clamp(off, -W, W);
    out.x = cr(r.x[a], r.x[b], r.x[c], r.x[e]) - tz * o; out.z = cr(r.z[a], r.z[b], r.z[c], r.z[e]) + tx * o; out.y = cr(r.y[a], r.y[b], r.y[c], r.y[e]) + .03; out.tx = tx; out.tz = tz; out.i = i; out.d = d; return out;
  }
  curve(d) { const a = this.at(d, 0, {}), b = this.at(Math.min(this.len, d + 12), 0, {}); return Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz) / 12; }
  // Bremsweg bis zur Kurve aus v² = vZiel² + 2as. Pro Stützpunkt einmal berechnen.
  speedLimit(d, road) {
    const { step, n, skipAt } = this.r;
    const start = Math.floor(this.f(d));
    let limit2 = 22 ** 2;
    for (let i = start; i < n - 2; i++) {
      const distance = Math.max(0, i * step - d);
      const braking = 2 * 2.5 * distance;
      if (braking >= limit2 || (i > start && skipAt.has(i))) break;
      if (!this.limits[i]) {
        const bend = Math.abs(this.curve(i * step));
        const v = cornerSpeed(1 / bend, road.width(i)[1]);
        this.limits[i] = clamp(v, 3.5, 22) ** 2;
      }
      limit2 = Math.min(limit2, this.limits[i] + braking);
    }
    return Math.sqrt(limit2);
  }
  ll(p) { const la = -p.z / 6371008.8 * 180 / Math.PI; return [la, this.r.lon0 + p.x / (6371008.8 * Math.cos(la * Math.PI / 180)) * 180 / Math.PI]; }
}

export class RoadProfile {
  constructor({ surf, n }) {
    this.segments = surf.length ? surf.map(row => row.slice(1)) : [[3, 'asphalt', 'cycleway']];
    this.index = new Uint32Array(n);
    for (let j = 1; j < surf.length; j++) this.index.fill(j, surf[j][0], surf[j + 1]?.[0] ?? n);
    this.widths = new Float64Array(n);
  }
  width(i) { return this.segments[this.index[i] ?? 0]; }
  markings(i) {
    const [width, surface, kind] = this.width(i);
    if (surface !== 'asphalt' || width < 5.2 || !/^(motorway|trunk|primary|secondary|tertiary)$/.test(kind)) return 0;
    return width >= 6 && kind !== 'tertiary' ? 2 : 1;
  }
  smoothW(i) {
    if (this.widths[i]) return this.widths[i];
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += Math.min(9, this.width(clamp(i + k, 0, this.index.length - 1))[0]);
    return this.widths[i] = sum / 7;
  }
}
