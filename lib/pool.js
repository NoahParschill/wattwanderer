// Rechnet Kacheln in Hintergrund-Threads; neueste Anfragen (dort, wo gerade gefahren wird) zuerst.
import { Worker } from 'node:worker_threads';
export function makePool(size = 3) {
  const q = [], W = [], run = new Map(); let n = 0;
  const spawn = i => { const w = new Worker(new URL('./bake-worker.js', import.meta.url), { workerData: {} }); w.busy = 0; w.on('message', m => done(w, m)); w.on('error', e => { for (const [k, j] of run) if (j.w === w) done(w, { n: k, err: e.message }); W[i] = spawn(i); pump(); }); return w; };
  const done = (w, m) => { const j = run.get(m.n); if (!j) return; run.delete(m.n); w.busy--; keys.delete(j.key); m.err ? j.no(new Error(m.err)) : j.yes(m.ok); pump(); };
  const keys = new Map(), pump = () => { for (const w of W) while (w.busy < 3 && q.length) { let b = 0; for (let i = 1; i < q.length; i++) if (q[i].prio >= q[b].prio) b = i; const j = q.splice(b, 1)[0]; j.w = w; w.busy++; run.set(++n, j); w.postMessage({ n, ...j.m }); } };
  for (let i = 0; i < size; i++) W.push(spawn(i));
  const job = (m, prio = 1) => { const key = [m.kind, m.id, m.size, m.ix, m.iz].join('/'); const old = keys.get(key); if (old) { old.j.prio = Math.max(old.j.prio, prio); return old.p; } const j = { m, key, prio }; const p = new Promise((yes, no) => { j.yes = yes; j.no = no; }); keys.set(key, { p, j }); q.push(j); pump(); return p; };
  job.close = () => W.forEach(w => w.terminate()); job.waiting = () => q.length; return job;
}
