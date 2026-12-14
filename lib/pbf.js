// Schlanker Leser für OpenStreetMap-.osm.pbf-Dateien (nur Node-Bordmittel).
import fs from 'node:fs';
import zlib from 'node:zlib';

class R {
  constructor(b, p = 0, e = b.length) { this.b = b; this.p = p; this.e = e; }
  u() { // varint als Number (reicht für OSM-IDs < 2^53)
    const b = this.b; let c = b[this.p++]; if (c < 128) return c;
    let v = c & 127, m = 128;
    do { c = b[this.p++]; v += (c & 127) * m; m *= 128; } while (c >= 128);
    return v;
  }
  s() { const v = this.u(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  sub() { const n = this.u(), r = new R(this.b, this.p, this.p + n); this.p += n; return r; }
  skip(w) { if (w === 0) this.u(); else if (w === 2) { const n = this.u(); this.p += n; } else if (w === 1) this.p += 8; else this.p += 4; }
}
const str = r => r.b.toString('utf8', r.p, r.e);
const arr = r => { const o = []; while (r.p < r.e) o.push(r.u()); return o; };

/** Index aller Datenblöcke: {offset,size,kinds} – kinds wird beim ersten Durchlauf gefüllt */
export function openPbf(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, blobs = [];
  let pos = 0; const h = Buffer.alloc(4);
  while (pos < size) {
    if (fs.readSync(fd, h, 0, 4, pos) < 4) break;
    const n = h.readUInt32BE(0), hb = Buffer.alloc(n); fs.readSync(fd, hb, 0, n, pos + 4);
    const r = new R(hb); let type = '', ds = 0;
    while (r.p < r.e) { const t = r.u(); if (t >> 3 === 1) type = str(r.sub()); else if (t >> 3 === 3) ds = r.u(); else r.skip(t & 7); }
    if (type === 'OSMData') blobs.push({ o: pos + 4 + n, n: ds, kinds: 0 });
    pos += 4 + n + ds;
  }
  return { fd, blobs, close: () => fs.closeSync(fd) };
}

function inflate(fd, bl) {
  const b = Buffer.alloc(bl.n); fs.readSync(fd, b, 0, bl.n, bl.o);
  const r = new R(b);
  while (r.p < r.e) { const t = r.u(), f = t >> 3; if (f === 1) { const s = r.sub(); return b.subarray(s.p, s.e); } if (f === 3) { const s = r.sub(); return zlib.inflateSync(b.subarray(s.p, s.e)); } r.skip(t & 7); }
  throw new Error('Unbekannte PBF-Kompression');
}

/** cb: {node(id,lon,lat,tags|null), way(id,refs,tags), relation(id,members,tags)}; nur Blöcke mit gewünschten Arten werden gelesen */
export function scan(pbf, cb, onProgress) {
  const want = (cb.node ? 1 : 0) | (cb.way ? 2 : 0) | (cb.relation ? 4 : 0);
  pbf.blobs.forEach((bl, i) => {
    if (bl.kinds && !(bl.kinds & want)) return;
    const b = inflate(pbf.fd, bl), r = new R(b);
    let st = null, gran = 100, la0 = 0, lo0 = 0; const groups = []; const cache = [];
    while (r.p < r.e) { const t = r.u(), f = t >> 3;
      if (f === 1) { st = []; const s = r.sub(); while (s.p < s.e) { s.u(); st.push(s.sub()); } }
      else if (f === 2) groups.push(r.sub()); else if (f === 17) gran = r.u(); else if (f === 19) la0 = r.u(); else if (f === 20) lo0 = r.u(); else r.skip(t & 7); }
    const S = k => cache[k] ?? (cache[k] = str(st[k]));
    const tags = (K, V) => { const o = {}; for (let i = 0; i < K.length; i++) o[S(K[i])] = S(V[i]); return o; };
    for (const g of groups) while (g.p < g.e) {
      const t = g.u(), f = t >> 3;
      if (f === 2) { bl.kinds |= 1; const d = g.sub(); if (!cb.node) continue;
        let ids, las, los, kv; while (d.p < d.e) { const t = d.u(), f = t >> 3; if (f === 1) ids = d.sub(); else if (f === 8) las = d.sub(); else if (f === 9) los = d.sub(); else if (f === 10) kv = d.sub(); else d.skip(t & 7); }
        let id = 0, la = 0, lo = 0;
        while (ids.p < ids.e) { id += ids.s(); la += las.s(); lo += los.s(); let tg = null;
          if (kv && kv.p < kv.e) { let k; while ((k = kv.u()) !== 0) { const v = kv.u(); (tg ??= {})[S(k)] = S(v); } }
          cb.node(id, (lo0 + gran * lo) * 1e-9, (la0 + gran * la) * 1e-9, tg); }
      } else if (f === 3) { bl.kinds |= 2; const w = g.sub(); if (!cb.way) continue;
        let id = 0, K = [], V = [], refs = []; while (w.p < w.e) { const t = w.u(), f = t >> 3; if (f === 1) id = w.u(); else if (f === 2) K = arr(w.sub()); else if (f === 3) V = arr(w.sub()); else if (f === 8) { const s = w.sub(); let x = 0; while (s.p < s.e) { x += s.s(); refs.push(x); } } else w.skip(t & 7); }
        cb.way(id, refs, () => tags(K, V));
      } else if (f === 4) { bl.kinds |= 4; const w = g.sub(); if (!cb.relation) continue;
        let id = 0, K = [], V = [], ro = [], me = [], ty = []; while (w.p < w.e) { const t = w.u(), f = t >> 3; if (f === 1) id = w.u(); else if (f === 2) K = arr(w.sub()); else if (f === 3) V = arr(w.sub()); else if (f === 8) ro = arr(w.sub()); else if (f === 9) { const s = w.sub(); let x = 0; while (s.p < s.e) { x += s.s(); me.push(x); } } else if (f === 10) ty = arr(w.sub()); else w.skip(t & 7); }
        cb.relation(id, () => me.map((m, i) => ({ id: m, type: ty[i], role: S(ro[i]) })), () => tags(K, V));
      } else g.skip(t & 7);
    }
    if (onProgress && i % 200 === 0) onProgress(i / pbf.blobs.length);
  });
}
