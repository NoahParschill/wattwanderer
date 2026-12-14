// Fahrtaufzeichnung: 1 Punkt/s, Auswertung, TCX/GPX-Export, Sicherung in localStorage.
// Einheiten: t ms (Epoche), ele/dist m, speed m/s, power W, cadence 1/min, hr 1/min.

const GAP_MS = 5000; // länger keine Werte = automatische Pause
const ZONES_POWER = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5]; // Anteil der FTP (Coggan Z1–Z7)
const ZONES_HR = [0.6, 0.7, 0.8, 0.9];                 // Anteil des Maximalpulses (Z1–Z5)

const num = x => x === null || x === undefined || x === '' || !Number.isFinite(+x) ? null : +x;
const xml = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
  .replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const iso = t => new Date(Math.round(t / 1000) * 1000).toISOString();
const zone = (x, bounds) => { const z = bounds.findIndex(b => x < b); return z < 0 ? bounds.length : z; };

// Gespeicherte Spalten als Ganzzahl-Deltas (ohne Rundungsdrift): [Feld, Faktor]
const COLUMNS = [['t', 0.01], ['lat', 1e6], ['lon', 1e6], ['ele', 10], ['dist', 10], ['speed', 100], ['power', 1], ['cadence', 1], ['hr', 1]];

function pack(samples) {
  const out = {};
  for (const [key, f] of COLUMNS) {
    let last = 0;
    out[key] = samples.map(s => {
      if (s[key] === null) return null;
      const x = Math.round(s[key] * f), d = x - last;
      last = x;
      return d;
    });
  }
  out.seg = []; // Indizes, an denen nach einer Pause ein neuer Abschnitt beginnt
  samples.forEach((s, i) => { if (i && s.seg !== samples[i - 1].seg) out.seg.push(i); });
  return out;
}

function unpack(c) {
  const n = c.t.length, starts = new Set(c.seg), samples = Array.from({ length: n }, () => ({}));
  for (const [key, f] of COLUMNS) {
    if (c[key].length !== n) throw new Error('Spaltenlänge');
    let last = 0;
    c[key].forEach((d, i) => {
      if (d !== null && !Number.isFinite(d)) throw new Error('Wert');
      samples[i][key] = d === null ? null : (last += d) / f;
    });
  }
  let seg = 0;
  samples.forEach((s, i) => { if (starts.has(i)) seg++; s.seg = seg; });
  return samples;
}

function defaultStorage() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; } // Zugriff kann gesperrt sein
}

export class Recorder {
  constructor({ ftp = 200, maxHr = 190, title = 'Radwelt-Fahrt', storageKey = 'radwelt.ride', storage = defaultStorage(),
    autosaveSec = 20, clock = Date.now } = {}) {
    Object.assign(this, { ftp, maxHr, title, storageKey, storage, autosaveSec, clock });
    this.samples = [];      // {t, lat, lon, ele, dist, speed, power, cadence, hr, seg}
    this.state = 'idle';    // idle | recording | paused | stopped
    this.saveOk = true;     // false, wenn die letzte Sicherung scheiterte
    this._seg = -1;
    this._dist = 0;
    this._rawDist = null;
    this._savedAt = 0;
    this._newSegment();
  }
  _newSegment() { this._seg++; this._acc = {}; this._next = null; this._lastPush = null; }

  /** Neue Aufzeichnung (verwirft alte Punkte). */
  start() {
    this.samples = [];
    this._seg = -1;
    this._dist = 0;
    this._rawDist = null;
    this._savedAt = this.clock();
    this._newSegment();
    this.state = 'recording';
  }
  pause() { if (this.state === 'recording') { this.state = 'paused'; this.save(); } }
  resume() {
    if (this.state !== 'paused' && this.state !== 'stopped') return;
    this.state = 'recording';
    this._newSegment();
  }
  /** Beendet, sichert und liefert die Auswertung. */
  stop() { if (this.state !== 'idle') { this.state = 'stopped'; this.save(); } return this.summary(); }

  /**
   * Beliebig oft aufrufen (z. B. je Frame); speichert 1 Punkt/s. Leistung/Trittfrequenz/Tempo werden gemittelt.
   * values: {lat, lon, ele, dist, speed, power, cadence, hr}. dist: fortlaufende Strecke in m; springt sie
   * zurück (Neustart der App), wird weitergezählt. Liefert den neuen Punkt oder null.
   */
  push(values, now = this.clock()) {
    if (this.state !== 'recording') return null;
    if (this._lastPush !== null && (now - this._lastPush > GAP_MS || now < this._lastPush - 1000)) this._newSegment();
    this._lastPush = now;
    const raw = num(values.dist);
    if (raw !== null) {
      if (this._rawDist !== null) this._dist += Math.max(0, raw - this._rawDist);
      this._rawDist = raw;
    }
    for (const k of ['speed', 'power', 'cadence']) {
      const x = num(values[k]);
      if (x === null) continue;
      const a = this._acc[k] ??= { sum: 0, n: 0 };
      a.sum += x;
      a.n++;
    }
    // 50 ms Toleranz, damit ein leicht zu früher 1-Hz-Timer keinen Punkt auslässt
    const prev = this.samples.at(-1);
    if (now < (this._next ?? -Infinity) - 50 || prev && now < prev.t + 950) return null;
    // Auf dem Sekundenraster bleiben, sonst summieren sich Frame-Verspätungen auf
    let t = this._next !== null && now - this._next < 900 ? this._next : now;
    if (prev) t = Math.max(t, prev.t + 1000);
    const mean = (k, f) => this._acc[k] ? Math.round(this._acc[k].sum / this._acc[k].n * f) / f : null;
    const lat = num(values.lat), lon = num(values.lon), hr = num(values.hr);
    const pos = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    const s = {
      t, lat: pos ? lat : null, lon: pos ? lon : null, ele: num(values.ele), dist: this._dist,
      speed: mean('speed', 100), power: mean('power', 1), cadence: mean('cadence', 1),
      hr: hr > 0 ? Math.round(hr) : null, seg: this._seg
    };
    this.samples.push(s);
    this._next = t + 1000;
    this._acc = {};
    if (now - this._savedAt >= this.autosaveSec * 1000) this.save();
    return s;
  }

  /** Zeiten in s, Strecken in m, Tempo in m/s. time = ohne Pausen, elapsed = mit Pausen. */
  summary() {
    const S = this.samples, { ftp, maxHr } = this;
    const r = {
      title: this.title, startTime: S[0]?.t ?? null, time: 0, elapsed: 0, distance: 0, climb: 0,
      avgSpeed: 0, maxSpeed: 0, avgPower: 0, maxPower: 0, normalizedPower: 0, avgCadence: null, maxCadence: null,
      avgHr: null, maxHr: null, workKJ: 0, kcal: 0, intensityFactor: 0, tss: 0, ftp,
      powerZones: Array(7).fill(0), hrZones: Array(5).fill(0)
    };
    if (!S.length) return r;
    let joule = 0, cadSum = 0, cadT = 0, hrSum = 0, hrT = 0, low = null, carry = 0;
    const perSecond = [];
    S.forEach((s, i) => {
      // Ein Punkt steht für die Zeit seit seinem Vorgänger
      const prev = S[i - 1], dt = prev && prev.seg === s.seg ? (s.t - prev.t) / 1000 : 0, p = s.power ?? 0;
      r.time += dt;
      joule += p * dt;
      r.maxPower = Math.max(r.maxPower, p);
      r.maxSpeed = Math.max(r.maxSpeed, s.speed ?? 0);
      if (s.power !== null && ftp > 0) r.powerZones[zone(p / ftp, ZONES_POWER)] += dt;
      if (s.cadence > 0) { cadSum += s.cadence * dt; cadT += dt; r.maxCadence = Math.max(r.maxCadence ?? 0, s.cadence); }
      if (s.hr !== null) {
        hrSum += s.hr * dt;
        hrT += dt;
        r.maxHr = Math.max(r.maxHr ?? 0, s.hr);
        r.hrZones[zone(s.hr / maxHr, ZONES_HR)] += dt;
      }
      for (carry += dt; carry >= 0.5; carry--) perSecond.push(p);
      if (s.ele !== null) { // erst ab 1 m Anstieg zählen, unterdrückt Höhenrauschen
        if (low === null || s.ele < low) low = s.ele;
        else if (s.ele - low >= 1) { r.climb += s.ele - low; low = s.ele; }
      }
    });
    r.elapsed = (S.at(-1).t - S[0].t) / 1000;
    r.distance = S.at(-1).dist - S[0].dist;
    if (r.time) { r.avgSpeed = r.distance / r.time; r.avgPower = joule / r.time; }
    if (cadT) r.avgCadence = cadSum / cadT;
    if (hrT) r.avgHr = hrSum / hrT;
    // Normalised Power: 4. Potenz des gleitenden 30-s-Mittels
    let sum = 0, acc = 0, n = 0;
    perSecond.forEach((p, i) => {
      sum += p - (i >= 30 ? perSecond[i - 30] : 0);
      if (i >= 29) { acc += (sum / 30) ** 4; n++; }
    });
    r.normalizedPower = n ? (acc / n) ** 0.25 : r.avgPower;
    r.workKJ = joule / 1000;
    r.kcal = r.workKJ / 4.184 / 0.24; // 24 % Wirkungsgrad des Körpers
    if (ftp > 0) {
      r.intensityFactor = r.normalizedPower / ftp;
      r.tss = r.time / 36 * r.intensityFactor ** 2;
    }
    return r;
  }

  _segments(list = this.samples) {
    const out = [];
    list.forEach((s, i) => { if (!i || s.seg !== list[i - 1].seg) out.push([]); out.at(-1).push(s); });
    return out;
  }

  /** TCX mit Leistungs-Erweiterung. Das Schema kennt nur „Biking“; „VirtualRide“ steht als Hinweis in den Notizen. */
  toTCX() {
    const m = this.summary(), start = iso(m.startTime ?? this.clock());
    const el = (tag, v) => v === null ? '' : `<${tag}>${v}</${tag}>`;
    const bpm = (tag, v) => v === null ? '' : `<${tag}><Value>${Math.min(255, Math.round(v))}</Value></${tag}>`;
    const cad = v => v === null ? null : Math.min(254, Math.max(0, Math.round(v)));
    const point = s => `<Trackpoint><Time>${iso(s.t)}</Time>`
      + (s.lat === null ? '' : `<Position><LatitudeDegrees>${s.lat.toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${s.lon.toFixed(7)}</LongitudeDegrees></Position>`)
      + el('AltitudeMeters', s.ele === null ? null : s.ele.toFixed(1)) + el('DistanceMeters', s.dist.toFixed(1))
      + bpm('HeartRateBpm', s.hr) + el('Cadence', cad(s.cadence))
      + (s.speed === null && s.power === null ? '' : `<Extensions><ns3:TPX>${el('ns3:Speed', s.speed === null ? null : s.speed.toFixed(2))}${el('ns3:Watts', s.power === null ? null : Math.max(0, Math.round(s.power)))}</ns3:TPX></Extensions>`)
      + '</Trackpoint>';
    return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2 http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd http://www.garmin.com/xmlschemas/ActivityExtension/v2 http://www.garmin.com/xmlschemas/ActivityExtensionv2.xsd">
<Activities><Activity Sport="Biking"><Id>${start}</Id>
<Lap StartTime="${start}"><TotalTimeSeconds>${m.time.toFixed(1)}</TotalTimeSeconds><DistanceMeters>${m.distance.toFixed(1)}</DistanceMeters><MaximumSpeed>${m.maxSpeed.toFixed(2)}</MaximumSpeed><Calories>${Math.min(65535, Math.round(m.kcal))}</Calories>${bpm('AverageHeartRateBpm', m.avgHr)}${bpm('MaximumHeartRateBpm', m.maxHr)}<Intensity>Active</Intensity>${el('Cadence', cad(m.avgCadence))}<TriggerMethod>Manual</TriggerMethod>
${this._segments().map(seg => `<Track>\n${seg.map(point).join('\n')}\n</Track>`).join('\n')}
<Extensions><ns3:LX><ns3:AvgSpeed>${m.avgSpeed.toFixed(2)}</ns3:AvgSpeed>${el('ns3:MaxBikeCadence', cad(m.maxCadence))}<ns3:AvgWatts>${Math.round(m.avgPower)}</ns3:AvgWatts><ns3:MaxWatts>${Math.round(m.maxPower)}</ns3:MaxWatts></ns3:LX></Extensions></Lap>
<Notes>${xml(this.title)} (Radwelt, VirtualRide)</Notes>
<Creator xsi:type="Device_t"><Name>Radwelt</Name><UnitId>0</UnitId><ProductID>0</ProductID><Version><VersionMajor>1</VersionMajor><VersionMinor>0</VersionMinor></Version></Creator>
</Activity></Activities>
</TrainingCenterDatabase>
`;
  }

  /** GPX 1.1 mit Puls/Trittfrequenz (Garmin) und <power>; Typ „VirtualRide“. Punkte ohne Position entfallen. */
  toGPX() {
    const point = s => {
      const tpx = (s.hr === null ? '' : `<gpxtpx:hr>${s.hr}</gpxtpx:hr>`)
        + (s.cadence === null ? '' : `<gpxtpx:cad>${Math.min(254, Math.round(s.cadence))}</gpxtpx:cad>`);
      const ext = (s.power === null ? '' : `<power>${Math.round(s.power)}</power>`)
        + (tpx && `<gpxtpx:TrackPointExtension>${tpx}</gpxtpx:TrackPointExtension>`);
      return `<trkpt lat="${s.lat.toFixed(7)}" lon="${s.lon.toFixed(7)}">`
        + (s.ele === null ? '' : `<ele>${s.ele.toFixed(1)}</ele>`) + `<time>${iso(s.t)}</time>`
        + (ext && `<extensions>${ext}</extensions>`) + '</trkpt>';
    };
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Radwelt" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd http://www.garmin.com/xmlschemas/TrackPointExtension/v1 http://www.garmin.com/xmlschemas/TrackPointExtensionv1.xsd">
<metadata><name>${xml(this.title)}</name><time>${iso(this.samples[0]?.t ?? this.clock())}</time></metadata>
<trk><name>${xml(this.title)}</name><type>VirtualRide</type>
${this._segments(this.samples.filter(s => s.lat !== null)).map(seg => `<trkseg>\n${seg.map(point).join('\n')}\n</trkseg>`).join('\n')}
</trk>
</gpx>
`;
  }

  /** Sichert kompakt; bei vollem Speicher ausgedünnt. Wirft nie; liefert true bei Erfolg. */
  save() {
    this._savedAt = this.clock();
    const S = this.samples;
    if (!this.storage || !S.length) return false;
    for (const every of [1, 3, 10]) {
      const list = every === 1 ? S
        : S.filter((s, i) => i % every === 0 || i === S.length - 1 || s.seg !== S[i - 1].seg);
      try {
        this.storage.setItem(this.storageKey, JSON.stringify({ v: 1, title: this.title, ftp: this.ftp, maxHr: this.maxHr, data: pack(list) }));
        return this.saveOk = true;
      } catch { /* Speicher voll: gröber versuchen */ }
    }
    return this.saveOk = false;
  }
  clearSaved() { try { this.storage?.removeItem(this.storageKey); } catch { /* gesperrt */ } }

  /** Gesicherte Fahrt als pausierten Recorder laden (weiter mit resume()), sonst null. */
  static restore(options = {}) {
    const r = new Recorder(options);
    try {
      const d = JSON.parse(r.storage.getItem(r.storageKey));
      if (d?.v !== 1) return null;
      r.samples = unpack(d.data);
      const last = r.samples.at(-1);
      if (!last) return null;
      r.title = d.title;
      r.ftp = options.ftp ?? d.ftp;
      r.maxHr = options.maxHr ?? d.maxHr;
      r._seg = last.seg;
      r._dist = last.dist;
      r.state = 'paused';
      return r;
    } catch { return null; }
  }
}
