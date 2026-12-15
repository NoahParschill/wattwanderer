// Radwelt-Server: liefert App + Geländekacheln, verwaltet Streckenimport und Multiplayer.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import os from 'node:os'; import { WebSocketServer } from 'ws';
import { routeMap } from './lib/map.js';
import { makePool } from './lib/pool.js'; import { loadRoute } from './lib/route.js'; import { importRoute, jobs } from './lib/import.js';
const ROOT = import.meta.dirname, PORT = +process.env.PORT || 8080, pool = makePool(Math.max(2, Math.min(4, os.cpus().length - 2)));
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2', bin: 'application/octet-stream' };
const VENDOR = { three: 'node_modules/three', earcut: 'node_modules/earcut', fontsource: 'node_modules/@fontsource' }, RDIR = path.join(ROOT, 'data', 'routes');
const inside = (base, p) => { const f = path.resolve(base, '.' + path.sep + p); return f.startsWith(path.resolve(base) + path.sep) ? f : null; };
// Nur direkt an diesem PC: Import/Löschen. Anfragen über Tunnel/Proxy/LAN sind Gäste.
const isLocal = q => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(q.headers.host || '') && /127\.0\.0\.1|::1$/.test(q.socket.remoteAddress) && !Object.keys(q.headers).some(h => /^(x-forwarded|forwarded|cf-|via|x-real)/.test(h)) && (!q.headers.origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(q.headers.origin));
const json = (s, o, c = 200) => { const b = Buffer.from(JSON.stringify(o)); s.writeHead(c, { 'Content-Type': MIME.json, 'Cache-Control': 'no-store' }); s.end(b); };
async function file(q, s, f, cache = 'no-cache') { let st; try { st = await fs.promises.stat(f); if (!st.isFile()) throw 0; } catch { s.writeHead(404); return s.end('Nicht gefunden'); }
  const ext = f.split('.').pop(), tag = `"${st.mtimeMs.toString(36)}-${st.size}"`, h = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: tag, 'X-Content-Type-Options': 'nosniff' }; if (q.headers['if-none-match'] === tag) { s.writeHead(304, h); return s.end(); }
  let b = await fs.promises.readFile(f); if (/^(js|json|css|html|bin|svg)$/.test(ext) && /gzip/.test(q.headers['accept-encoding'] || '') && b.length > 1500) { b = await new Promise((y, n) => zlib.gzip(b, { level: 4 }, (e, r) => e ? n(e) : y(r))); h['Content-Encoding'] = 'gzip'; } s.writeHead(200, h); s.end(b); }
const REACH = { 256: 1500, 1024: 7000, 4096: 26000, 16384: 100000, 65536: 260000 };
function allowed(id, size, ix, iz) { const r = loadRoute(id), cx = (ix + .5) * size, cz = (iz + .5) * size, m = REACH[size] + size; if (!REACH[size]) return false; for (let i = 0; i < r.n; i += 100) if (Math.abs(r.x[i] - cx) < m && Math.abs(r.z[i] - cz) < m) return true; return false; }
const listRoutes = () => fs.existsSync(RDIR) ? fs.readdirSync(RDIR).flatMap(id => { try { const r = loadRoute(id); if (r.hidden) return []; const st = Math.max(1, Math.floor(r.n / 160)), y = [], p = []; for (let i = 0; i < r.n; i += st) { y.push(Math.round(r.y[i])); p.push(Math.round(r.x[i] / 10), Math.round(r.z[i] / 10)); } return [{ id, name: r.name, km: r.km, up: r.up, y, p, desc: r.desc || '', photos: r.photos || 0, osm: !!r.osm, stages: r.stages || [], credits: r.credits, order: r.order ?? 50 }]; } catch { return []; } }).sort((a, b) => a.order - b.order) : [];
const server = http.createServer(async (q, s) => {
  try {
    const u = new URL(q.url, 'http://x'), p = decodeURIComponent(u.pathname); let m;
    if (p === '/api/routes') return json(s, { routes: listRoutes(), local: isLocal(q), jobs: isLocal(q) ? Object.values(jobs) : [] });
    if (p === '/api/lan') return json(s, isLocal(q) ? { urls: Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${PORT}`) } : {});
    if (p === '/api/import' && q.method === 'POST') { if (!isLocal(q)) return json(s, { error: 'Strecken importieren geht nur am Host-PC.' }, 403); const c = []; let n = 0; for await (const d of q) { n += d.length; if (n > 40e6) return json(s, { error: 'Datei zu groß (max. 40 MB).' }, 413); c.push(d); } return json(s, await importRoute(Buffer.concat(c).toString('utf8'), u.searchParams.get('name') || '')); }
    if ((m = /^\/r\/([a-z0-9-]+)\/route\.json$/.exec(p))) return file(q, s, path.join(RDIR, m[1], 'route.json'));
    if ((m = /^\/r\/([a-z0-9-]+)\/map\.(webp|json)$/.exec(p))) { if (!fs.existsSync(path.join(RDIR, m[1], 'route.json'))) { s.writeHead(404); return s.end(); } const o = await routeMap(m[1]); return file(q, s, m[2] === 'webp' ? o.webp : o.json, 'no-cache'); } // Übersichtskarte fürs Menü
    if ((m = /^\/r\/([a-z0-9-]+)\/(photos\.json|img\/[\w-]+\.(?:jpg|webp))$/.exec(p))) return file(q, s, path.join(RDIR, m[1], m[2]), m[2] === 'photos.json' ? 'no-cache' : 'max-age=86400');
    if ((m = /^\/r\/([a-z0-9-]+)\/t\/(\d+)\/(-?\d+)_(-?\d+)\.(bin|webp)$/.exec(p))) { const [, id, sz, ix, iz, e] = m; if (!allowed(id, +sz, +ix, +iz)) { s.writeHead(404); return s.end(); } const b = await pool({ kind: 't', id, size: +sz, ix: +ix, iz: +iz }, 5); return file(q, s, b[e], e === 'bin' && +sz === 256 ? 'no-cache' : 'max-age=3600'); }
    if ((m = /^\/r\/([a-z0-9-]+)\/o\/(-?\d+)_(-?\d+)\.json$/.exec(p))) { const [, id, ix, iz] = m; if (!fs.existsSync(path.join(RDIR, id, 'osm', `${ix}_${iz}.json`))) return json(s, {}); const b = await pool({ kind: 'o', id, ix: +ix, iz: +iz }, 6); return file(q, s, b); }
    if ((m = /^\/vendor\/(\w+)\/(.+)$/.exec(p)) && VENDOR[m[1]]) { const f = inside(path.join(ROOT, VENDOR[m[1]]), m[2]); if (f) return file(q, s, f, 'max-age=86400'); }
    const f = inside(path.join(ROOT, 'public'), p === '/' ? 'index.html' : p.slice(1)); if (f) return file(q, s, f); s.writeHead(404); s.end();
  } catch (e) { console.error(q.url, e.message); if (!s.headersSent) json(s, { error: e.message }, 500); else s.end(); }
});
// ---- Multiplayer ----
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 }), riders = new Map(); let nid = 1;
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n), nm = (v, a, b) => Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : 0;
const pub = r => ({ id: r.id, name: r.name, route: r.route, look: r.look, d: +r.d.toFixed(1), v: +r.v.toFixed(2), w: r.w, c: r.c, h: r.h, kg: r.kg, st: r.st });
wss.on('connection', ws => {
  if (riders.size > 60) return ws.close(1013, 'voll'); const me = { id: nid++, ws, name: 'Gast', route: null, look: {}, d: 0, v: 0, w: 0, c: 0, h: 0, kg: 0, st: 0, t: Date.now(), msgs: 0 }; riders.set(me.id, me); ws.send(JSON.stringify({ t: 'you', id: me.id }));
  ws.on('message', b => { if (++me.msgs > 60) return; let m; try { m = JSON.parse(b); } catch { return; } me.t = Date.now();
    if (m.t === 'hello') { me.name = str(m.name, 24) || 'Gast'; me.look = { bike: str(m.look?.bike, 12), color: /^#[0-9a-f]{6}$/i.test(m.look?.color) ? m.look.color : '#e8552d', kg: nm(m.look?.kg, 30, 200), cm: nm(m.look?.cm, 120, 220) }; }
    else if (m.t === 'pos') { me.route = str(m.route, 60) || null; me.d = nm(m.d, 0, 3e6); me.v = nm(m.v, 0, 45); me.w = Math.round(nm(m.w, 0, 2500)); me.c = Math.round(nm(m.c, 0, 250)); me.h = Math.round(nm(m.h, 0, 250)); me.kg = nm(m.kg, 0, 200); me.st = nm(m.st, 0, 2); }
    else if (m.t === 'leave') me.route = null;
    else if (m.t === 'hi' && me.route) for (const o of riders.values()) if (o !== me && o.route === me.route) o.ws.send(JSON.stringify({ t: 'hi', id: me.id, name: me.name, k: nm(m.k, 0, 5) })); });
  ws.on('close', () => riders.delete(me.id)); ws.on('error', () => { });
});
let tick = 0; setInterval(() => { tick++; const on = [...riders.values()]; if (tick % 5 === 0) for (const r of on) r.msgs = 0; const by = {}; for (const r of on) if (r.route) (by[r.route] ??= []).push(pub(r)); const all = Object.values(by).flat();
  for (const r of on) { if (r.ws.readyState !== 1 || r.ws.bufferedAmount > 65536) continue; if (r.route) r.ws.send(JSON.stringify({ t: 'pack', r: by[r.route].filter(o => Math.abs(o.d - r.d) < 4000 || tick % 10 === 0).map(o => o) , full: tick % 10 === 0 })); else if (tick % 10 === 0) r.ws.send(JSON.stringify({ t: 'lobby', r: all })); } }, 200);
server.listen(PORT, () => console.log(`\n  Radwelt läuft:  http://localhost:${PORT}\n  (In Chrome oder Edge öffnen – nur dort gibt es Web-Bluetooth.)\n`));
