// Bildauswertung mit mehreren Prozessen: node tools/scan-parallel.mjs <routeId> [vonKm] [bisKm] [Prozesse]
// Warum: Ein Prozess wartet abwechselnd auf das Netz und auf die Bilderkennung. Mehrere Prozesse überlappen beides.
// Die Strecke wird in Blöcke zu 40 Abschnitten (12 km) geteilt; jeder Prozess holt sich den nächsten freien Block.
// Fertige Abschnitte liegen im Cache, ein Abbruch verliert höchstens die laufenden Abschnitte.
import { spawn } from 'node:child_process'; import os from 'node:os'; import { loadRoute } from '../lib/route.js';
const CH = 50, BLK = 40; // muss zu CH in scan-photos.js passen
const [id, from = 0, to = Infinity, procs] = process.argv.slice(2);
if (!id) { console.error('Aufruf: node tools/scan-parallel.mjs <routeId> [vonKm] [bisKm] [Prozesse]'); process.exit(1); }
const r = loadRoute(id), n = Math.max(1, +procs || Math.min(4, Math.max(2, os.cpus().length >> 1))), threads = Math.max(1, Math.floor(os.cpus().length / n));
const c0 = Math.max(0, Math.floor(+from * 1000 / r.step / CH)), c1 = Math.min(Math.ceil(r.n / CH), Math.ceil(Math.min(+to * 1000 / r.step, r.n) / CH)), q = [];
for (let c = c0; c < c1; c += BLK) q.push([c, Math.min(c1, c + BLK)]);
const km = c => (c * CH * r.step / 1000).toFixed(1), t0 = Date.now(), total = q.length; let done = 0;
console.log(`${id}: km ${km(c0)}–${km(c1)} in ${total} Blöcken, ${n} Prozesse mit je ${threads} Rechenkernen`);
const run = (env, tag) => new Promise(res => { const p = spawn(process.execPath, ['tools/scan-photos.js', id], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = ''; const out = d => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, k); buf = buf.slice(k + 1); if (l.trim()) console.log(`[${tag}] ${l}`); } };
  p.stdout.on('data', out); p.stderr.on('data', out); p.on('close', code => res(code)); });
const worker = async w => { for (let b; (b = q.shift());) { const code = await run({ SCAN_CHUNKS: b.join(','), SCAN_NOWRITE: '1', SCAN_THREADS: String(threads) }, `P${w} km ${km(b[0])}`); done++;
  const min = (Date.now() - t0) / 60000; console.log(`== Block km ${km(b[0])}–${km(b[1])} ${code ? 'mit Fehler ' + code : 'fertig'} | ${done}/${total} nach ${min.toFixed(1)} min, Rest etwa ${(min / done * (total - done)).toFixed(0)} min`); } };
await Promise.all(Array.from({ length: n }, (_, w) => worker(w + 1)));
console.log('Alle Blöcke fertig, fasse zusammen …'); await run({ SCAN_CHUNKS: '0,0' }, 'Zusammenfassung');
console.log(`Gesamtzeit ${((Date.now() - t0) / 60000).toFixed(1)} min`);
