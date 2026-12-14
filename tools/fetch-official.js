// node tools/fetch-official.js <strecke> [--only lod2,trees,dgm] [--km 0-165] [--tiles 710_5312] [--plan]
import { fetchOfficial, plan } from '../lib/official.js';
const a = process.argv.slice(2), opt = n => { const i = a.indexOf('--' + n); return i < 0 ? undefined : a[i + 1] || ''; }, id = a[0], KINDS = ['lod2', 'trees', 'dgm'];
if (!id || id.startsWith('--')) { console.error('Aufruf: node tools/fetch-official.js <strecke> [--only lod2,trees,dgm] [--km 0-165] [--tiles E_N,…] [--plan]'); process.exit(1); }
const only = opt('only')?.split(','), km = opt('km')?.split('-').map(Number), tiles = opt('tiles')?.split(',');
if (only?.some(k => !KINDS.includes(k)) || (km && !(km.length === 2 && km[0] < km[1]))) { console.error('Ungültige Angabe bei --only oder --km'); process.exit(1); }
if (a.includes('--plan')) {
  const L = await plan(id, { only, km, tiles, sizes: true });
  for (const k of KINDS) { const l = L.filter(t => t.kind === k); if (l.length) console.log(`${k}: ${l.length} Kacheln, ${l.filter(t => t.done).length} fertig, ${l.filter(t => t.missing).length} nicht vorhanden, noch ${(l.filter(t => !t.done).reduce((s, t) => s + t.size, 0) / 1e6).toFixed(0)} MB`); }
} else { const s = await fetchOfficial(id, { only, km, tiles }); console.log(`Fertig: ${s.tiles} Kacheln, ${s.mb} MB geladen, ${s.s} s, Speicher max. ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`); }
