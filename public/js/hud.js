import { $, de, clamp, esc, clock } from './util.js';
const ZC = ['#8a9aa5', '#3b82c4', '#2c9a4b', '#e0a800', '#e8702a', '#d3352b', '#9b2fae'], ZL = [.55, .75, .9, 1.05, 1.2, 1.5];
export class Hud {
  constructor() { this.w = 0; this.reset(); }
  reset() { this.last = -Infinity; this.w = 0; this.sum = this.n = 0; this.photo = -1; }
  toast(t, ms = 2600) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(this.tt); this.tt = setTimeout(() => $('toast').classList.remove('on'), ms); }
  fast(now, s) {
    const elapsed = now - this.last;
    if (elapsed < 100) return;
    this.last = now;
    this.w += (s.watts - this.w) * (1 - Math.exp(-elapsed / 180)); const rel = this.w / s.ftp, z = ZL.findIndex(x => rel < x);
    $('hW').textContent = Math.round(this.w); $('hWkg').textContent = de(this.w / s.kg, 1) + ' W/kg'; $('zone').style.background = ZC[z < 0 ? 6 : z]; $('zone').style.width = clamp(rel / 1.5 * 100, 4, 100) + '%';
    $('hC').textContent = Math.round(s.cad); $('hH').textContent = s.hr || '–'; $('hV').textContent = de(s.v * 3.6, 1); $('hG').textContent = de(s.grade, 1) + ' %';
    const a = clamp(s.grade, -15, 15) * 1.9; $('hTri').setAttribute('d', a >= 0 ? `M4 36H56V${36 - Math.max(2, a)}Z` : `M56 36H4V${36 + Math.min(-2, a)}Z`); $('hTri').style.fill = Math.abs(s.grade) < 4 ? '#0b6b3a' : Math.abs(s.grade) < 8 ? '#e0a800' : '#d3352b';
    $('hT').textContent = clock(s.time); $('hD').textContent = de(s.dist / 1000, 2) + ' km'; $('hU').textContent = de(s.climb) + ' hm'; $('hE').textContent = de(s.ele) + ' m'; $('hL').textContent = de(s.left / 1000, 1) + ' km';
  }
  slow(s, route, pack, me, photos) {
    if (s.v > .3) { this.sum += s.watts; this.n++; } $('hA').textContent = this.n ? Math.round(this.sum / this.n) + ' W' : '–'; this.profile(route, s.d, s.ele, s.len);
    const L = route.places; let k = L.length - 1; while (k >= 0 && L[k].i > s.i + 4) k--; const p = L[k]; $('town').textContent = p?.name || ''; $('town').className = p?.cc || '';
    const n = L.slice(k + 1).find(x => x.kind !== 'hamlet' && x.name !== p?.name) || L[k + 1]; $('next').textContent = n ? `${n.name} ${de((n.i - s.i) * route.step / 1000, 1)} km` : '';
    const R = [{ n: me.name || 'Du', d: s.d, me: 1, w: s.watts, kg: me.kg }, ...pack].sort((a, b) => b.d - a.d); $('pack').innerHTML = R.length < 2 ? '' : R.slice(0, 9).map(o => { const g = o.d - s.d, t = o.me ? '' : (g > 0 ? '+' : '−') + (Math.abs(g) > 999 ? de(Math.abs(g) / 1000, 1) + ' km' : de(Math.abs(g)) + ' m'); return `<div class="${o.me ? 'me' : ''}"><span>${esc(o.n)}</span><span>${t} ${o.kg ? de(o.w / o.kg, 1) : '0'} W/kg</span></div>`; }).join('');
    let b = null, bd = 12; for (const f of photos || []) { const q = Math.abs(f.i - s.i); if (f.img && q < bd) { bd = q; b = f; } }
    if (!b) { $('photo').hidden = true; this.photo = -1; } else if (b.i !== this.photo) { this.photo = b.i; const a = $('photo'); a.hidden = false; a.href = /^https:\/\//.test(b.page) ? b.page : '#'; a.querySelector('img').src = `/r/${route.id}/img/${encodeURIComponent(b.img)}`; a.querySelector('span').textContent = `Original ${String(b.date).slice(0, 4)}, ${b.by || b.src}`; }
  }
  profile(r, d, ele, len) { // Höhenprofil der nächsten 5 km in Steigungsfarben
    const c = $('pc'), w = c.width = c.clientWidth * devicePixelRatio, h = c.height = c.clientHeight * devicePixelRatio; if (!w) return; const g = c.getContext('2d'), i0 = clamp(Math.floor(d / r.step) - 80, 0, r.n - 2), i1 = Math.min(r.n - 1, i0 + 840), H = h * .78; let a = 1e9, b = -1e9; for (let i = i0; i <= i1; i += 4) { a = Math.min(a, r.y[i]); b = Math.max(b, r.y[i]); } b = Math.max(b, a + 45);
    const X = i => (i - i0) / (i1 - i0) * w, Y = y => H - 6 - (y - a) / (b - a) * (H - h * .2), st = 12;
    for (let i = i0; i < i1; i += st) { const j = Math.min(i1, i + st), s = (r.y[j] - r.y[i]) / ((j - i) * r.step) * 100; g.fillStyle = s < -1.5 ? '#6fa8c9' : s < 3 ? '#2c9a4b' : s < 6 ? '#e0a800' : s < 9 ? '#e8702a' : '#d3352b'; g.beginPath(); g.moveTo(X(i), H); g.lineTo(X(i), Y(r.y[i])); g.lineTo(X(j) + 1, Y(r.y[j])); g.lineTo(X(j) + 1, H); g.fill(); }
    const x = X(d / r.step); g.fillStyle = '#16211c'; g.fillRect(x - 2, 4, 4, H - 4); g.beginPath(); g.arc(x, Y(ele), h * .055, 0, 7); g.fill(); g.font = `600 ${h * .14}px "Barlow Condensed"`; g.textAlign = 'right'; g.fillText('nächste 5 km', w - 6, h * .13); g.fillStyle = '#d9ddd2'; g.fillRect(0, h * .88, w, h * .07); g.fillStyle = '#0b6b3a'; g.fillRect(0, h * .88, w * d / len, h * .07);
  }
}
