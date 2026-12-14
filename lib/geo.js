// Gemeinsame Geometrie. Projektion: flächentreu-sinusförmig um lon0 – über hunderte km einheitlich, in Metern.
export const R = 6371008.8, RAD = Math.PI / 180;
export const toXZ = (lon, lat, lon0) => [R * (lon - lon0) * RAD * Math.cos(lat * RAD), -R * lat * RAD]; // x=Ost, z=Süd
export const toLL = (x, z, lon0) => { const lat = -z / R / RAD; return [lon0 + x / (R * Math.cos(lat * RAD)) / RAD, lat]; };
export const dist = (a, b) => { const k = Math.cos((a[1] + b[1]) / 2 * RAD); return R * RAD * Math.hypot((a[0] - b[0]) * k, a[1] - b[1]); };
export function readGpx(s) {
  const pts = []; const re = /<(?:trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:trkpt|rtept)>)/g; let m;
  while ((m = re.exec(s))) { const la = +/lat=["']([^"']+)/.exec(m[1])?.[1], lo = +/lon=["']([^"']+)/.exec(m[1])?.[1], e = /<ele>([^<]+)/.exec(m[2] || '')?.[1];
    if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 85 && Math.abs(lo) <= 180) pts.push([lo, la, e === undefined ? null : +e]); }
  const name = /<name>\s*(?:<!\[CDATA\[)?([^<\]]+)/.exec(s)?.[1]?.trim() || 'Importierte Strecke';
  return { name, pts };
}
export const writeGpx = (name, segs) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Radwelt" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name>\n` + segs.map(s => '<trkseg>\n' + s.map(p => `<trkpt lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}</trkpt>`).join('\n') + '\n</trkseg>').join('\n') + '\n</trk></gpx>\n';
