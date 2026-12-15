const ROUTE = process.env.BENCH_ROUTE || 'alpe-adria'; // Streckenname als Umgebungsvariable, private Runden nicht ins Repo
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// node tools/bench-3d.mjs [label] [git-revision] compares the renderer on local route data.
// A one-pixel readback waits for the GPU, so the timings include synchronization.
const ref = process.argv[3];
const port = 18187;
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port) }, windowsHide: true });
server.stderr.pipe(process.stderr);
let browser;
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Serverstart fehlgeschlagen'); })]);
  browser = await chromium.launch({ channel: 'msedge', args: ['--disable-frame-rate-limit','--disable-gpu-vsync'] });
  for (const distance of [0, 10000]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    if (ref) for (const name of ['world.js', 'worker.js']) {
      const body = execFileSync('git', ['show', ref + ':public/js/' + name]);
      await page.context().route('**/js/' + name, route => route.fulfill({ contentType: 'text/javascript', body }));
    }
    page.on('pageerror', e => console.error(e.message));
    page.on('console', m => { if (m.text().includes('Shader Error')) console.error(m.text()); });
    await page.goto('http://localhost:' + port + '/?strecke=' + ROUTE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__t?.world);
    if (ref) await page.context().unrouteAll({ behavior: 'wait' });
    const scene = await page.evaluate(async ({ distance, ROUTE }) => {
      const t = window.__t, gl = t.R.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
      if (t.world.r.id !== ROUTE) throw Error('Local route ' + ROUTE + ' required');
      t.frame(.05);
      await raf();
      t.setStart(distance);
      document.getElementById('bSim').click();
      await raf();
      document.getElementById('ride').click();
      t.sim.setWatts(0);
      let ready = 0;
      for (let i = 0; i < 1800 && ready < 24; i++) {
        await raf();
        t.S.d = distance; t.S.v = 0;
        t.frame(.05);
        ready = !t.pend && i > 100 ? ready + 1 : 0;
      }
      const totals = {}, render = t.R.renderBufferDirect;
      t.R.renderBufferDirect = function (camera, scene, geo, mat, obj, group) {
        const k = geo.attributes.kind ? 'houses' : obj.isInstancedMesh ? 'inst-' + (geo.index?.count ?? geo.attributes.position.count)/3 : geo.index && geo.attributes.uv ? 'terrain' : 'other';
        const before = this.info.render.triangles;
        render.call(this, camera, scene, geo, mat, obj, group);
        totals[k] = (totals[k] || 0) + this.info.render.triangles - before;
      };
      t.frame(.05);
      t.R.renderBufferDirect = render;
      return { distance, ready, pending: t.pend, cells: [...t.world.cells.values()].filter(c => c.g).length, renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), top: Object.entries(totals).sort((a,b)=>b[1]-a[1]).slice(0,8) };
    }, { distance, ROUTE });
    console.log(scene);
    if (scene.ready < 24 || !scene.cells) throw Error('Route not ready');
    await page.screenshot({path:join(tmpdir(), 'watt-' + (process.argv[2] || 'bench') + '-' + distance + '.png')});
    for (let run = 0; run < 3; run++) console.log(await page.evaluate(async distance => {
      const t = window.__t, times = [], gl = t.R.getContext(), pixel = new Uint8Array(4);
      t.sim.setWatts(180);
      t.rig.snap = true;
      for (let i = 0; i < 10; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        t.S.d = distance; t.S.v = 8; t.frame(.05);
      }
      let tris = 0, calls = 0;
      for (let i = 0; i <= 120; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        times.push(performance.now());
        if (i === 120) break;
        t.S.d = distance + i * .4; t.S.v = 8;
        t.frame(.05);
        gl.readPixels(640, 360, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        tris += t.R.info.render.triangles;
        calls += t.R.info.render.calls;
      }
      const ms = times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b);
      return { fps: 120000 / (times.at(-1)-times[0]), p95ms: ms[113], tris: Math.round(tris/120), calls: Math.round(calls/120) };
    }, distance));
    await page.close();
  }
} finally {
  server.kill();
  await browser?.close();
}
