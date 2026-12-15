import { parentPort } from 'node:worker_threads'; import { tileFiles, bakeCell } from './bake.js';
parentPort.on('message', async m => { try { parentPort.postMessage({ n: m.n, ok: m.kind === 'o' ? await bakeCell(m.id, m.ix, m.iz) : await tileFiles(m.id, m.size, m.ix, m.iz) }); } catch (e) { parentPort.postMessage({ n: m.n, err: e.message }); } });
