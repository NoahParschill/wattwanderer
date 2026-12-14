// Web-Bluetooth-Anbindung: Smarttrainer (FTMS / Cycling Power), Pulsgurt, Trittfrequenzsensor, Simulator.
// Ohne Abhängigkeiten; in Node importierbar (navigator/window werden erst bei connect() benutzt).
//
// Ereignisse (CustomEvent, Nutzdaten in event.detail):
//   'state'   {state, name}            disconnected | connecting | connected | reconnecting
//   'data'    {power, cadence, speed, hr}   W, 1/min, km/h, 1/min (hr null = kein Wert)
//   'control' {granted, mode}          mode: simulation | resistance | none
//   'status'  {code, text}             Meldungen des Geräts (Machine Status)
//   'error'   {code, message}          Fehler im Hintergrund (connect() wirft stattdessen)

const FTMS = 0x1826, CPS = 0x1818, CSC = 0x1816, HRS = 0x180d, DIS = 0x180a, BAS = 0x180f;
// Verbreitete herstellereigene Dienste; nur damit sie im Diagnoseprotokoll auftauchen dürfen.
const VENDOR = [0xfff0, 0xffe0, '6e400001-b5a3-f393-e0a9-e50e24dcca9e', '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e'];
const TRAINER_SERVICES = [FTMS, CPS, CSC, HRS, DIS, BAS, ...VENDOR];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const view = d => d instanceof DataView ? d
  : ArrayBuffer.isView(d) ? new DataView(d.buffer, d.byteOffset, d.byteLength)
  : new DataView(Uint8Array.from(d).buffer);
const hex = d => {
  const v = view(d);
  return Array.from({ length: v.byteLength }, (_, i) => v.getUint8(i).toString(16).padStart(2, '0')).join(' ');
};
const uuidText = u => typeof u === 'number' ? '0x' + u.toString(16)
  : String(u).replace(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i, '0x$1');

// ---------------------------------------------------------------- Parser

// Liest Little-Endian-Felder; liefert nach dem Paketende undefined statt zu werfen.
class Reader {
  constructor(d) { this.v = view(d); this.o = 0; this.truncated = false; }
  _take(n, f) {
    if (this.truncated || this.o + n > this.v.byteLength) { this.truncated = true; return undefined; }
    const r = f(this.o);
    this.o += n;
    return r;
  }
  u8() { return this._take(1, o => this.v.getUint8(o)); }
  u16() { return this._take(2, o => this.v.getUint16(o, true)); }
  s16() { return this._take(2, o => this.v.getInt16(o, true)); }
  u24() { return this._take(3, o => this.v.getUint16(o, true) | this.v.getUint8(o + 2) << 16); }
  u32() { return this._take(4, o => this.v.getUint32(o, true)); }
}
const mul = (x, f) => x === undefined ? undefined : x * f;
const compact = o => { for (const k in o) if (o[k] === undefined) delete o[k]; return o; };

/** Indoor Bike Data 0x2AD2. Nur vorhandene Felder sind gesetzt. Bit 0 ist invertiert: 0 = Geschwindigkeit enthalten. */
export function parseIndoorBike(data) {
  const r = new Reader(data), f = r.u16() ?? 1, p = {};
  if (!(f & 1)) p.speed = mul(r.u16(), 0.01);
  if (f & 1 << 1) p.avgSpeed = mul(r.u16(), 0.01);
  if (f & 1 << 2) p.cadence = mul(r.u16(), 0.5);
  if (f & 1 << 3) p.avgCadence = mul(r.u16(), 0.5);
  if (f & 1 << 4) p.distance = r.u24();
  if (f & 1 << 5) p.resistance = r.s16();
  if (f & 1 << 6) p.power = r.s16();
  if (f & 1 << 7) p.avgPower = r.s16();
  if (f & 1 << 8) { p.energy = r.u16(); p.energyPerHour = r.u16(); p.energyPerMinute = r.u8(); }
  if (f & 1 << 9) p.hr = r.u8();
  if (f & 1 << 10) p.met = mul(r.u8(), 0.1);
  if (f & 1 << 11) p.elapsed = r.u16();
  if (f & 1 << 12) p.remaining = r.u16();
  compact(p);
  p.moreData = !!(f & 1);
  if (r.truncated) p.truncated = true;
  return p;
}

/** Fügt auf mehrere Pakete verteilte Indoor-Bike-Datensätze zusammen. */
export class IndoorBikeMerger {
  constructor() { this.pending = {}; }
  /** Liefert den vollständigen Datensatz oder null, solange weitere Pakete folgen. */
  push(packet) {
    const { moreData, truncated, ...fields } = packet;
    if (!moreData) {
      const full = { ...this.pending, ...fields };
      this.pending = {};
      return full;
    }
    // Wiederholt sich ein Feld, hat ein neuer Datensatz begonnen (Geräte, die Bit 0 nie löschen).
    if (Object.keys(fields).some(k => k in this.pending)) {
      const full = this.pending;
      this.pending = fields;
      return full;
    }
    Object.assign(this.pending, fields);
    return null;
  }
}

/** Cycling Power Measurement 0x2A63. */
export function parsePower(data) {
  const r = new Reader(data), f = r.u16() ?? 0, p = { power: r.s16() };
  if (f & 1) p.balance = mul(r.u8(), 0.5);
  if (f & 1 << 2) p.torque = mul(r.u16(), 1 / 32);
  if (f & 1 << 4) { p.wheelRevs = r.u32(); p.wheelTime = r.u16(); } // 1/2048 s
  if (f & 1 << 5) { p.crankRevs = r.u16(); p.crankTime = r.u16(); } // 1/1024 s
  if (f & 1 << 6) { p.maxForce = r.s16(); p.minForce = r.s16(); }
  if (f & 1 << 7) { p.maxTorque = mul(r.s16(), 1 / 32); p.minTorque = mul(r.s16(), 1 / 32); }
  if (f & 1 << 8) { const a = r.u24(); if (a !== undefined) { p.maxAngle = a & 0xfff; p.minAngle = a >> 12; } }
  if (f & 1 << 9) p.topDeadSpot = r.u16();
  if (f & 1 << 10) p.bottomDeadSpot = r.u16();
  if (f & 1 << 11) p.energyKJ = r.u16();
  return compact(p);
}

/** CSC Measurement 0x2A5B. */
export function parseCsc(data) {
  const r = new Reader(data), f = r.u8() ?? 0, p = {};
  if (f & 1) { p.wheelRevs = r.u32(); p.wheelTime = r.u16(); } // 1/1024 s
  if (f & 2) { p.crankRevs = r.u16(); p.crankTime = r.u16(); }
  return compact(p);
}

/** Heart Rate Measurement 0x2A37. contact: true/false, undefined = nicht unterstützt. rr in ms. */
export function parseHr(data) {
  const r = new Reader(data), f = r.u8() ?? 0;
  const p = { hr: f & 1 ? r.u16() : r.u8() };
  if (f & 4) p.contact = !!(f & 2);
  if (f & 8) p.energyKJ = r.u16();
  if (f & 16) {
    p.rr = [];
    for (let x; (x = r.u16()) !== undefined;) p.rr.push(x * 1000 / 1024);
  }
  return compact(p);
}

/** Fitness Machine Feature 0x2ACC. */
export function parseFeatures(data) {
  const r = new Reader(data), m = r.u32() ?? 0, t = r.u32() ?? 0;
  return {
    cadence: !!(m & 1 << 1), resistanceLevel: !!(m & 1 << 7), heartRate: !!(m & 1 << 10), power: !!(m & 1 << 14),
    setInclination: !!(t & 1 << 1), setResistance: !!(t & 1 << 2), setPower: !!(t & 1 << 3),
    simulation: !!(t & 1 << 13), spinDown: !!(t & 1 << 15), raw: [m, t]
  };
}

/** Bereich aus 0x2AD6 (scale 0.1) bzw. 0x2AD8 (scale 1); null, wenn unbrauchbar. */
export function parseRange(data, scale = 1) {
  const r = new Reader(data), min = r.s16(), max = r.s16(), step = r.u16();
  return step === undefined || max <= min ? null : { min: min * scale, max: max * scale, step: step * scale };
}

/** Umdrehungszähler (16 Bit, mit Überlauf) -> Trittfrequenz. */
export class CrankCadence {
  constructor(hz = 1024) { this.hz = hz; this.prev = null; this.rpm = 0; }
  /** now in ms. Liefert 1/min oder null, solange noch kein Wert berechenbar ist. */
  update(revs, time, now = Date.now()) {
    const p = this.prev;
    if (!p || now - p.now > 60000) { // nach > 64 s ist der Zeitzähler mehrdeutig
      this.prev = { revs, time, now };
      this.rpm = 0;
      return p ? 0 : null;
    }
    const dr = revs - p.revs & 0xffff, dt = time - p.time & 0xffff;
    if (!dr || !dt) { // keine neue Umdrehung
      if (now - p.now > 2500) this.rpm = 0;
      return this.rpm;
    }
    const rpm = dr * 60 * this.hz / dt;
    this.prev = { revs, time, now };
    if (rpm <= 250) this.rpm = rpm; // unplausible Sprünge (Sensor-Neustart) ignorieren
    return this.rpm;
  }
}

// ---------------------------------------------------------------- Control-Point-Befehle

const bytes = (n, fill) => { const b = new Uint8Array(n); fill(new DataView(b.buffer)); return b; };

/** 0x11: wind m/s, grade %, crr (z. B. 0.004), cw kg/m (z. B. 0.51). */
export function encodeSimulation({ grade = 0, wind = 0, crr = 0.004, cw = 0.51 } = {}) {
  return bytes(7, v => {
    v.setUint8(0, 0x11);
    v.setInt16(1, clamp(Math.round(wind * 1000), -32768, 32767), true);
    v.setInt16(3, clamp(Math.round(grade * 100), -32768, 32767), true);
    v.setUint8(5, clamp(Math.round(crr * 10000), 0, 255));
    v.setUint8(6, clamp(Math.round(cw * 100), 0, 255));
  });
}
/** 0x05 Zielleistung in W. */
export function encodePower(watts) {
  return bytes(3, v => { v.setUint8(0, 0x05); v.setInt16(1, clamp(Math.round(watts), 0, 32767), true); });
}
/** 0x04 Widerstandsstufe (Auflösung 0,1). FTMS 1.0: uint8; manche Geräte erwarten sint16 (wide). */
export function encodeResistance(level, wide = false) {
  const raw = Math.round(level * 10);
  if (!wide && raw >= 0 && raw <= 255) return Uint8Array.of(0x04, raw);
  return bytes(3, v => { v.setUint8(0, 0x04); v.setInt16(1, clamp(raw, -32768, 32767), true); });
}
/** Steigung -> Widerstandsstufe: eben = 15 % des Bereichs, 15 % Steigung = Maximum. */
export function gradeToResistance(grade, range) {
  const { min, max, step } = range ?? { min: 0, max: 20, step: 0.1 };
  const level = min + (max - min) * clamp(0.15 + grade * 0.85 / 15, 0, 1);
  return step > 0 ? clamp(min + Math.round((level - min) / step) * step, min, max) : level;
}

const STATUS = {
  0x01: 'Trainer zurückgesetzt', 0x02: 'Am Trainer angehalten', 0x03: 'Sicherheitsstopp', 0x04: 'Trainer gestartet',
  0x05: 'Zielgeschwindigkeit geändert', 0x06: 'Neigung geändert', 0x07: 'Widerstand geändert', 0x08: 'Zielleistung geändert',
  0x12: 'Simulation geändert', 0x13: 'Radumfang geändert', 0x14: 'Spin-down-Status', 0xff: 'Steuerung verloren'
};
const OK = 1, UNSUPPORTED = 2, INVALID = 3, NOT_PERMITTED = 5;

// ---------------------------------------------------------------- Fehler

export class BleError extends Error {
  constructor(code, message, cause) { super(message, { cause }); this.name = 'BleError'; this.code = code; }
}

const bluetoothOff = cause => new BleError('bluetooth-off', 'Bluetooth ist ausgeschaltet oder nicht vorhanden. Bitte in den Systemeinstellungen einschalten (oder einen Bluetooth-Stick anschließen) und erneut verbinden.', cause);

function friendlyError(e, what) {
  if (e instanceof BleError) return e;
  if (/adapter|bluetooth.*(turned off|disabled|not available)/i.test(e?.message ?? '')) return bluetoothOff(e);
  if (e?.name === 'SecurityError') {
    return new BleError('gesture', 'Der Browser hat die Bluetooth-Suche blockiert. Bitte direkt auf „Verbinden“ klicken und Bluetooth für diese Seite erlauben.', e);
  }
  return new BleError('connect', `Keine Verbindung zu ${what}. Meist ist das Gerät noch mit einer anderen App verbunden (z. B. Zwift, Rouvy oder der Hersteller-App) – diese vollständig beenden, auch auf dem Handy. Dann das Gerät kurz vom Strom trennen bzw. aufwecken und erneut verbinden.`, e);
}

/** null, wenn Web Bluetooth nutzbar ist, sonst BleError mit Handlungsanweisung. */
export function bluetoothProblem() {
  if (globalThis.navigator?.bluetooth) return null;
  if (globalThis.isSecureContext === false) {
    return new BleError('insecure', 'Bluetooth funktioniert nur über https:// oder http://localhost. Bitte Radwelt über eine dieser Adressen öffnen.');
  }
  return new BleError('browser', 'Dieser Browser unterstützt kein Web Bluetooth. Bitte Radwelt in Google Chrome oder Microsoft Edge öffnen (nicht Firefox oder Safari; auf iPhone/iPad nicht möglich).');
}

// ---------------------------------------------------------------- Gemeinsame Basis

class Emitter extends EventTarget {
  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  _setState(state) {
    if (state === this.state) return;
    this.state = state;
    this._emit('state', { state, name: this.name });
  }
}

class BleDevice extends Emitter {
  constructor(opts = {}) {
    super();
    this.opts = {
      timeout: 3000, rate: 500, refresh: 10000, linkTimeout: 30000, stale: 4000, retryDelay: 500,
      backoff: [1000, 2000, 4000, 8000, 15000, ...Array(16).fill(30000)], ...opts
    };
    this.state = 'disconnected';
    this.device = null;
    this._gen = 0;          // erhöht sich bei jedem connect/disconnect, entwertet laufende Abläufe
    this._closing = false;
    this._listeners = [];
    this._log = [];
    this._onDrop = () => this._dropped();
  }
  get name() { return this.device?.name || ''; }
  get connected() { return this.state === 'connected'; }

  // --- Diagnoseprotokoll (letzte 300 Rohnachrichten)
  log(dir, source, data, note = '') {
    this._log.push({ t: Date.now(), dir, source, hex: data ? hex(data) : '', note });
    if (this._log.length > 300) this._log.shift();
  }
  exportLog() {
    const head = ['Radwelt Bluetooth-Protokoll', `Gerät: ${this.name || '–'}`, ...this._logHead(),
      `Browser: ${globalThis.navigator?.userAgent ?? '–'}`, ''];
    return head.concat(this._log.map(e =>
      [new Date(e.t).toISOString(), e.dir, e.source, e.hex, e.note && `(${e.note})`].filter(Boolean).join('  '))).join('\n');
  }
  _logHead() { return []; }

  // --- Verbindung
  /** true = verbunden, false = vom Benutzer abgebrochen; wirft BleError. */
  async _open(request) {
    const bt = this.opts.bluetooth ?? globalThis.navigator?.bluetooth;
    if (!bt) throw bluetoothProblem();
    if (this.state !== 'disconnected') await this.disconnect();
    const gen = ++this._gen;
    this._setState('connecting');
    try {
      if (await bt.getAvailability?.() === false) throw bluetoothOff();
      let device;
      try { device = await bt.requestDevice(request); } catch (e) {
        if ((e.name === 'NotFoundError' || e.name === 'AbortError') && !/adapter|disabled/i.test(e.message)) {
          if (gen === this._gen) this._setState('disconnected');
          return false; // Auswahlfenster geschlossen
        }
        throw e;
      }
      if (gen !== this._gen) return false;
      this.device?.removeEventListener('gattserverdisconnected', this._onDrop);
      this.device = device;
      device.addEventListener('gattserverdisconnected', this._onDrop);
      // Der erste Verbindungsversuch scheitert unter Windows häufig grundlos.
      for (let n = 0; ; n++) {
        try { await this._link(gen); return true; } catch (e) {
          this.log('!', 'Verbindung', null, e.message);
          if (gen !== this._gen) return false;
          if (n >= 2 || e.code === 'no-service') throw e;
          await sleep(this.opts.retryDelay);
          if (gen !== this._gen) return false;
        }
      }
    } catch (e) {
      if (gen === this._gen) { this._teardown(); this._closeGatt(); this._setState('disconnected'); }
      throw friendlyError(e, this.name || this._what);
    }
  }

  async _link(gen) {
    this._teardown();
    let timer;
    const limit = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Zeitüberschreitung beim Verbinden')), this.opts.linkTimeout); });
    const check = () => { if (gen !== this._gen) throw new Error('abgebrochen'); };
    const work = async () => {
      const server = await this.device.gatt.connect();
      check();
      await this._setup(server, check);
      check();
      if (!this.device.gatt.connected) throw new Error('Verbindung während der Einrichtung verloren');
    };
    const job = work();
    job.catch(() => {});
    try { await Promise.race([job, limit]); } catch (e) {
      if (gen === this._gen) { this._teardown(); this._closeGatt(); }
      throw e;
    } finally { clearTimeout(timer); }
    this._setState('connected');
    this._ready();
  }

  _closeGatt() { try { this.device?.gatt.disconnect(); } catch { /* bereits getrennt */ } }

  _dropped() {
    // Im Aufbau meldet _link den Fehler selbst; beim Trennen ist der Abbruch gewollt.
    if (this.state !== 'connected' || this._closing) return;
    this.log('!', 'Verbindung', null, 'getrennt');
    this._teardown();
    this._stale();
    this._reconnect(++this._gen);
  }

  async _reconnect(gen) {
    this._setState('reconnecting');
    for (const delay of this.opts.backoff) {
      await sleep(delay);
      if (gen !== this._gen) return;
      try { await this._link(gen); return; } catch (e) { this.log('!', 'Neuverbindung', null, e.message); }
      if (gen !== this._gen) return;
    }
    this._setState('disconnected');
    this._fail('lost', `Verbindung zu ${this.name || this._what} verloren. Bitte Stromversorgung und Abstand prüfen und neu verbinden.`);
  }

  async disconnect() {
    const gen = ++this._gen;
    this._closing = true;
    if (this.state === 'connected') await this._goodbye().catch(() => {});
    if (gen !== this._gen) return;
    this._teardown();
    this._closeGatt();
    this._closing = false;
    this._stale();
    this._setState('disconnected');
  }

  _fail(code, message) { this.log('!', 'Fehler', null, message); this._emit('error', { code, message }); }

  // --- GATT-Hilfen
  /** null, wenn Dienst/Merkmal fehlt; Verbindungsabbrüche werden weitergereicht. */
  async _optional(fn) {
    try { return await fn(); } catch (e) {
      if (!this.device.gatt.connected) throw e;
      return null;
    }
  }
  _read(service, uuid) {
    return this._optional(async () => {
      const v = await (await service.getCharacteristic(uuid)).readValue();
      this.log('<', uuidText(uuid), v, 'gelesen');
      return v;
    });
  }
  _subscribe(service, uuid, handler) {
    return this._optional(async () => {
      const ch = await service.getCharacteristic(uuid);
      const on = e => {
        this.log('<', uuidText(uuid), e.target.value);
        try { handler(e.target.value); } catch (err) { this.log('!', uuidText(uuid), null, err.message); }
      };
      ch.addEventListener('characteristicvaluechanged', on);
      this._listeners.push(() => ch.removeEventListener('characteristicvaluechanged', on));
      await ch.startNotifications(); // deckt Notifications und Indications ab
      return ch;
    });
  }
  /** Nach ausbleibenden Daten Werte auf 0 setzen, damit niemand „weiterfährt“. */
  _touch() {
    clearTimeout(this._staleTimer);
    this._staleTimer = setTimeout(() => this._stale(), this.opts.stale);
  }
  _teardown() {
    clearTimeout(this._staleTimer);
    for (const off of this._listeners.splice(0)) off();
  }
  _ready() {}
  _stale() {}
  async _goodbye() {}
}

// ---------------------------------------------------------------- Trainer

export class Trainer extends BleDevice {
  constructor(opts) {
    super(opts);
    this._what = 'dem Trainer';
    this.data = { power: 0, cadence: 0, speed: 0, hr: null };
    this.info = {};
    this.features = null;          // siehe parseFeatures
    this.resistanceRange = null;   // {min,max,step}
    this.powerRange = null;
    this.control = false;          // true = Trainer nimmt unsere Befehle an
    this.mode = 'none';            // simulation | resistance | none
    this._target = null;
    this._queue = Promise.resolve();
    this._resetLink();
  }

  /** Suche nach Geräten, die FTMS anbieten. */
  connect() {
    return this._open({ filters: [{ services: [FTMS] }], optionalServices: TRAINER_SERVICES });
  }
  /** Für Trainer, die FTMS nicht im Advertising melden: Suche per Name, mit {all:true} alle Geräte. */
  connectAny({ all = false } = {}) {
    return this._open(all ? { acceptAllDevices: true, optionalServices: TRAINER_SERVICES }
      : { filters: ['GEOID', 'Geoid', 'geoid', 'VE'].map(namePrefix => ({ namePrefix })), optionalServices: TRAINER_SERVICES });
  }

  /** Steigung in %; difficulty 0..1 skaliert sie (Trainer-Schwierigkeit). */
  setSlope(gradePct, { difficulty = 1, crr = 0.004, cw = 0.51 } = {}) {
    const grade = clamp((+gradePct || 0) * clamp(difficulty, 0, 1), -40, 40);
    this._setTarget({ kind: 'slope', grade, crr, cw });
  }
  /** ERG: feste Zielleistung in W. Zurück zur Steigung mit setSlope(). */
  setErg(watts) {
    const r = this.powerRange, w = Math.round(Math.max(0, +watts || 0));
    this._setTarget({ kind: 'erg', watts: r ? clamp(w, r.min, r.max) : w });
  }
  /** Trainer zurücksetzen und Steuerung neu anfordern. */
  async reset() {
    this._ownReset = Date.now();
    await this._command(Uint8Array.of(0x01));
    this.control = false;
    await this._acquire();
  }

  // --- Einrichtung
  _resetLink() {
    this._cp = null;
    this.control = false;
    this._last = null;       // zuletzt bestätigtes Ziel
    this._lastAt = -Infinity;
    this._merger = new IndoorBikeMerger();
    this._crank = new CrankCadence();
    this._wheel = null;
    this._ftmsAt = { power: -Infinity, cadence: -Infinity, speed: -Infinity };
    this._wide = false;
    this._answered = false;  // Gerät hat schon einmal per Indication geantwortet
    this._silent = false;    // Gerät antwortet nie
    this._losses = [];
    this._acquireAt = -Infinity;
  }
  _teardown() {
    super._teardown();
    clearInterval(this._tick);
    clearTimeout(this._pump);
    this._pump = null;
    this._reply?.reject(new Error('Verbindung getrennt'));
    this._resetLink();
  }

  async _setup(server, check) {
    const all = await this._optional(() => server.getPrimaryServices());
    check();
    this.log('i', 'Dienste', null, (all ?? []).map(s => uuidText(s.uuid)).join(', ') || 'keine Liste');
    const ftms = await this._optional(() => server.getPrimaryService(FTMS));
    const cps = await this._optional(() => server.getPrimaryService(CPS));
    check();
    if (!ftms && !cps) {
      throw new BleError('no-service', `„${this.name || 'Gerät'}“ bietet weder FTMS noch Leistungsdaten an. Bitte das richtige Gerät wählen und die Trainer-Firmware in der Hersteller-App aktualisieren.`);
    }
    const dis = await this._optional(() => server.getPrimaryService(DIS));
    this.info = {};
    if (dis) {
      for (const [key, id] of [['manufacturer', 0x2a29], ['model', 0x2a24], ['firmware', 0x2a26], ['hardware', 0x2a27]]) {
        const v = await this._read(dis, id);
        check();
        if (v) this.info[key] = new TextDecoder().decode(v).replace(/\0+$/, '');
      }
    }
    this.mode = 'none';
    this.features = this.resistanceRange = this.powerRange = null;
    if (ftms) {
      const f = await this._read(ftms, 0x2acc), r = await this._read(ftms, 0x2ad6), p = await this._read(ftms, 0x2ad8);
      check();
      this.features = f && parseFeatures(f);
      this.resistanceRange = r && parseRange(r, 0.1);
      this.powerRange = p && parseRange(p);
      const cp = await this._subscribe(ftms, 0x2ad9, v => this._onReply(v));
      check();
      await this._subscribe(ftms, 0x2ada, v => this._onStatus(v));
      check();
      await this._subscribe(ftms, 0x2ad2, v => this._onBike(v));
      check();
      this._cp = cp;
      // Simulation bevorzugen; lehnt der Trainer sie ab, schaltet _sendTarget auf Widerstand um.
      if (cp) this.mode = this.features && !this.features.simulation && this.features.setResistance ? 'resistance' : 'simulation';
    }
    if (cps) { await this._subscribe(cps, 0x2a63, v => this._onPower(v)); check(); }
  }

  _ready() {
    if (!this._cp) {
      this._emit('control', { granted: false, mode: 'none' });
      this._fail('no-control', 'Der Trainer liefert Daten, lässt sich aber nicht steuern. Steigungen sind nicht spürbar – bitte Firmware aktualisieren und andere Trainer-Apps beenden.');
      return;
    }
    this._tick = setInterval(() => {
      if (this._target && Date.now() - this._lastAt >= this.opts.refresh) { this._last = null; this._schedule(); }
    }, Math.min(1000, this.opts.refresh));
    this._acquire();
  }

  async _goodbye() {
    if (!this._cp || !this.control) return;
    clearTimeout(this._pump);
    clearInterval(this._tick);
    // Trainer nicht auf einer Steigung stehen lassen; höchstens 1 s warten.
    const bye = async () => {
      if (this.mode === 'simulation') await this._command(encodeSimulation({ grade: 0 }), 0);
      this._ownReset = Date.now();
      await this._command(Uint8Array.of(0x01), 0);
    };
    await Promise.race([bye().catch(() => {}), sleep(1000)]);
  }

  // --- Eingehende Daten
  _onBike(v) {
    const d = this._merger.push(parseIndoorBike(v));
    if (!d) return;
    const now = Date.now();
    for (const k of ['power', 'cadence', 'speed']) {
      if (d[k] !== undefined) { this.data[k] = Math.max(0, d[k]); this._ftmsAt[k] = now; }
    }
    if (d.hr !== undefined) this.data.hr = d.hr || null;
    this._touch();
    this._emit('data', { ...this.data });
  }
  /** Cycling Power füllt nur Werte, die FTMS in den letzten 3 s nicht geliefert hat. */
  _onPower(v) {
    const p = parsePower(v), now = Date.now(), use = k => now - this._ftmsAt[k] > 3000;
    let changed = false;
    if (p.power !== undefined && use('power')) { this.data.power = Math.max(0, p.power); changed = true; }
    if (p.crankTime !== undefined) {
      const rpm = this._crank.update(p.crankRevs, p.crankTime, now);
      if (rpm !== null && use('cadence')) { this.data.cadence = rpm; changed = true; }
    }
    if (p.wheelTime !== undefined) {
      const w = this._wheel, dt = w ? p.wheelTime - w.time & 0xffff : 0;
      if (!w || dt) this._wheel = { revs: p.wheelRevs, time: p.wheelTime };
      if (dt && use('speed')) {
        const kmh = (p.wheelRevs - w.revs >>> 0) * 2.105 * 2048 / dt * 3.6;
        if (kmh < 120) { this.data.speed = kmh; changed = true; }
      }
    }
    if (changed) { this._touch(); this._emit('data', { ...this.data }); }
  }
  _stale() {
    this.data = { power: 0, cadence: 0, speed: 0, hr: null };
    this._emit('data', { ...this.data });
  }
  _onStatus(v) {
    if (!v.byteLength) return;
    const code = v.getUint8(0);
    this._emit('status', { code, text: STATUS[code] ?? `Status 0x${code.toString(16)}` });
    const ownReset = Date.now() - (this._ownReset ?? -Infinity) < 3000;
    if (this._closing || !(code === 0xff && !ownReset || code === 0x01 && !ownReset)) return;
    this.control = false;
    const now = Date.now();
    this._losses = this._losses.filter(t => now - t < 30000).concat(now);
    if (this._losses.length > 3) { // nicht endlos mit einer anderen App streiten
      this._controlDenied();
      this._acquireAt = now;
    } else this._acquire();
  }

  // --- Control Point: genau ein Befehl gleichzeitig
  _onReply(v) {
    if (v.byteLength < 3 || v.getUint8(0) !== 0x80) return;
    this._answered = true;
    this._silent = false;
    if (this._reply?.op === v.getUint8(1)) this._reply.resolve(v.getUint8(2));
  }
  /** Liefert den FTMS-Ergebniscode (1 = Erfolg). Wirft bei Verbindungsverlust oder Zeitüberschreitung. */
  _command(data, retries = 2) {
    const cp = this._cp;
    const job = this._queue.then(async () => {
      for (let n = 0; ; n++) {
        if (!cp || cp !== this._cp) throw new Error('Nicht verbunden');
        try { return await this._write(cp, data); } catch (e) {
          this.log('!', '0x2ad9', data, e.message);
          if (cp !== this._cp) throw e;
          if (n >= retries) {
            // Schreiben klappt, aber nie eine Antwort: Gerät ohne Indications. Ohne Bestätigung weiterfahren.
            if (e.noReply && !this._answered) { this._silent = true; return OK; }
            throw e;
          }
          if (!e.noReply) await sleep(100 * (n + 1)); // z. B. „GATT operation already in progress“
        }
      }
    });
    this._queue = job.catch(() => {});
    return job;
  }
  async _write(cp, data) {
    let timer;
    const reply = new Promise((resolve, reject) => {
      this._reply = { op: data[0], resolve, reject };
      timer = setTimeout(() => {
        if (this._silent) resolve(OK);
        else reject(Object.assign(new Error('keine Antwort'), { noReply: true }));
      }, this._silent ? Math.min(200, this.opts.timeout) : this.opts.timeout);
    });
    reply.catch(() => {});
    try {
      this.log('>', '0x2ad9', data);
      await (cp.writeValueWithResponse ? cp.writeValueWithResponse(data) : cp.writeValue(data));
      return await reply;
    } finally { clearTimeout(timer); this._reply = null; }
  }

  async _requestControl() {
    this._acquireAt = Date.now();
    const cp = this._cp;
    if (await this._command(Uint8Array.of(0x00)) !== OK) { this._controlDenied(); return false; }
    await this._command(Uint8Array.of(0x07)).catch(() => {}); // „läuft bereits“ ist kein Fehler
    if (!cp || cp !== this._cp) return false; // inzwischen getrennt
    this._deniedShown = false;
    return this.control = true;
  }
  _acquire() {
    return this._acquiring ??= this._requestControl().then(ok => {
      if (!ok) return;
      this._emit('control', { granted: true, mode: this.mode });
      this._last = null;
      this._schedule();
    }).catch(e => {
      this.log('!', 'Steuerung', null, e.message);
      if (this.connected && this._cp) this._controlDenied();
    }).finally(() => {
      this._acquiring = null;
      // Während des alten Versuchs neu verbunden: für die neue Verbindung erneut anfordern
      if (this.connected && this._cp && !this.control && this._acquireAt === -Infinity) this._acquire();
    });
  }
  _controlDenied() {
    this.control = false;
    if (this._deniedShown) return;
    this._deniedShown = true;
    this._emit('control', { granted: false, mode: this.mode });
    this._fail('control-denied', 'Der Trainer gibt die Steuerung nicht frei. Vermutlich steuert ihn eine andere App (z. B. Zwift) – bitte dort trennen. Radwelt versucht es weiter.');
  }

  _setTarget(t) { this._target = t; this._schedule(); }
  _unchanged(t) {
    const l = this._last;
    if (!l || l.kind !== t.kind) return false;
    if (t.kind === 'erg') return l.watts === t.watts;
    return Math.abs(l.grade - t.grade) < 0.1 - 1e-9 && Math.abs(l.crr - t.crr) < 5e-5 && Math.abs(l.cw - t.cw) < 5e-3;
  }
  /** Fasst Änderungen zusammen und hält den Mindestabstand (opts.rate) ein. */
  _schedule() {
    if (this._pump || this._sending || this._closing || !this.connected || !this._cp) return;
    this._pump = setTimeout(() => { this._pump = null; this._flush(); },
      clamp(this._lastAt + this.opts.rate - Date.now(), 0, this.opts.rate));
  }
  async _flush() {
    const t = this._target, cp = this._cp;
    if (!t || !this.connected || !cp || this._sending || this._closing || this._unchanged(t)) return;
    if (!this.control) {
      if (Date.now() - this._acquireAt >= this.opts.refresh) this._acquire();
      return;
    }
    this._sending = true;
    this._lastAt = Date.now();
    let ok = false;
    try { ok = await this._sendTarget(t); } catch (e) { this.log('!', 'Ziel', null, e.message); }
    this._sending = false;
    if (cp !== this._cp) { if (this.control) this._schedule(); return; } // inzwischen neu verbunden
    if (ok) this._last = t;
    if (this._target !== t) this._schedule();
  }
  _encode(t) {
    if (t.kind === 'erg') return encodePower(t.watts);
    if (this.mode === 'simulation') return encodeSimulation(t);
    if (this.mode === 'resistance') return encodeResistance(gradeToResistance(t.grade, this.resistanceRange), this._wide);
    return null;
  }
  async _sendTarget(t) {
    let asked = false, toggled = false;
    for (;;) {
      const data = this._encode(t);
      if (!data) return false;
      const r = await this._command(data);
      if (r === OK) return true;
      this.log('!', '0x2ad9', data, `abgelehnt, Code ${r}`);
      if (r === NOT_PERMITTED) {
        if (asked) { this._controlDenied(); return false; }
        asked = true;
        if (await this._requestControl()) continue;
        return false;
      }
      if (t.kind === 'erg') {
        if (r === UNSUPPORTED) {
          if (this._target === t) this._target = null; // nicht alle 10 s erneut scheitern
          this._fail('erg-unsupported', 'Dieser Trainer unterstützt keinen ERG-Modus (feste Wattzahl). Bitte im Steigungsmodus fahren.');
        }
        return false;
      }
      if (this.mode === 'resistance' && r === INVALID && !toggled) { toggled = true; this._wide = !this._wide; continue; }
      if (r !== UNSUPPORTED) return false;
      this.mode = this.mode === 'simulation' && this.features?.setResistance !== false ? 'resistance' : 'none';
      this._emit('control', { granted: this.mode !== 'none', mode: this.mode });
      if (this.mode === 'none') {
        this._fail('slope-unsupported', 'Dieser Trainer nimmt keine Steigung an. Bitte Firmware in der Hersteller-App aktualisieren.');
        return false;
      }
    }
  }

  _logHead() {
    return [`Info: ${JSON.stringify(this.info)}`, `Funktionen: ${JSON.stringify(this.features)}`,
      `Widerstand: ${JSON.stringify(this.resistanceRange)}  Leistung: ${JSON.stringify(this.powerRange)}`,
      `Modus: ${this.mode}  Steuerung: ${this.control}  Antworten: ${this._silent ? 'keine' : this._answered ? 'ja' : 'noch keine'}`];
  }
}

// ---------------------------------------------------------------- Sensoren

/** Pulsgurt/-uhr. 'data' {hr, contact, rr}. */
export class HeartRate extends BleDevice {
  constructor(opts) { super(opts); this._what = 'dem Pulssensor'; this.data = { hr: null }; }
  get hr() { return this.data.hr; }
  connect() { return this._open({ filters: [{ services: [HRS] }], optionalServices: [BAS] }); }
  async _setup(server) {
    const s = await server.getPrimaryService(HRS);
    const ok = await this._subscribe(s, 0x2a37, v => {
      const d = parseHr(v);
      this.data = { ...d, hr: d.hr || null };
      this._touch();
      this._emit('data', { ...this.data });
    });
    if (!ok) throw new BleError('no-service', 'Der Pulssensor liefert keine Daten. Bitte Gurt anfeuchten, anlegen und erneut verbinden.');
  }
  _stale() { this.data = { hr: null }; this._emit('data', { ...this.data }); }
}

/** Trittfrequenzsensor. 'data' {cadence}. */
export class CadenceSensor extends BleDevice {
  constructor(opts) { super(opts); this._what = 'dem Trittfrequenzsensor'; this.data = { cadence: 0 }; }
  get cadence() { return this.data.cadence; }
  connect() { return this._open({ filters: [{ services: [CSC] }], optionalServices: [BAS] }); }
  async _setup(server) {
    this._crank = new CrankCadence();
    const s = await server.getPrimaryService(CSC);
    const ok = await this._subscribe(s, 0x2a5b, v => {
      const d = parseCsc(v);
      if (d.crankTime === undefined) return;
      const rpm = this._crank.update(d.crankRevs, d.crankTime);
      if (rpm === null) return;
      this.data = { cadence: rpm };
      this._touch();
      this._emit('data', { ...this.data });
    });
    if (!ok) throw new BleError('no-service', 'Der Sensor liefert keine Trittfrequenz. Bitte Kurbel drehen (Sensor aufwecken) und erneut verbinden.');
  }
  _stale() { this.data = { cadence: 0 }; this._emit('data', { ...this.data }); }
}

// ---------------------------------------------------------------- Simulator

/** Gleiche Schnittstelle wie Trainer, ohne Hardware. Leistung mit setWatts() vorgeben. */
export class Simulator extends Emitter {
  constructor({ watts = 150, interval = 250, random = Math.random } = {}) {
    super();
    this.state = 'disconnected';
    this.name = 'Simulator';
    this.data = { power: 0, cadence: 0, speed: 0, hr: null };
    this.features = { cadence: true, power: true, heartRate: true, setPower: true, setResistance: true, simulation: true };
    this.info = {};
    this.control = false;
    this.mode = 'simulation';
    this.resistanceRange = null;
    this.powerRange = { min: 0, max: 2000, step: 1 };
    this.watts = watts;
    this.grade = 0;
    this.erg = null;
    this._interval = interval;
    this._random = random;
    this._power = this._cad = this._v = this._noise = this._cadNoise = 0;
    this._hr = 75;
  }
  get connected() { return this.state === 'connected'; }
  async connect() {
    if (this.connected) return true;
    this.control = true;
    this._setState('connected');
    this._emit('control', { granted: true, mode: this.mode });
    this._timer = setInterval(() => this.tick(this._interval / 1000), this._interval);
    return true;
  }
  connectAny() { return this.connect(); }
  async disconnect() {
    clearInterval(this._timer);
    this.control = false;
    this._power = this._cad = this._v = 0;
    this.data = { power: 0, cadence: 0, speed: 0, hr: null };
    this._emit('data', { ...this.data });
    this._setState('disconnected');
  }
  async reset() { this.grade = 0; this.erg = null; }
  setWatts(watts) { this.watts = clamp(+watts || 0, 0, 2000); }
  setSlope(gradePct, { difficulty = 1 } = {}) { this.erg = null; this.grade = (+gradePct || 0) * clamp(difficulty, 0, 1); }
  /** Solange getreten wird (setWatts > 0), folgt die Leistung der ERG-Vorgabe. */
  setErg(watts) { this.erg = clamp(Math.round(+watts || 0), 0, 2000); }
  exportLog() { return 'Radwelt Simulator – kein Bluetooth-Protokoll'; }

  /** Ein Zeitschritt in s (öffentlich für Tests). */
  tick(dt) {
    const rnd = () => this._random() + this._random() - 1; // Dreiecksverteilung -1..1
    const riding = this.watts > 0, goal = riding ? this.erg ?? this.watts : 0;
    const follow = (x, to, tau) => x + (to - x) * (1 - Math.exp(-dt / tau));
    // Langsam wanderndes Rauschen plus Tritt-zu-Tritt-Streuung
    this._noise = follow(this._noise, 0, 4) + rnd() * 0.03 * Math.sqrt(dt);
    this._cadNoise = follow(this._cadNoise, 0, 6) + rnd() * 2.5 * Math.sqrt(dt);
    this._power = follow(this._power, goal, riding ? 1.2 : 0.4);
    const wantCad = riding ? clamp(80 + goal * 0.04 - Math.max(0, this.grade) * 1.8, 55, 105) : 0;
    this._cad = follow(this._cad, wantCad, riding ? 1.5 : 0.5);
    this._hr = follow(this._hr, clamp(85 + goal * 0.32, 60, 188), 35);
    const F = 83 * 9.81 * (this.grade / 100 + 0.005) + 0.2 * this._v ** 2; // grobes Schwungradtempo
    this._v = clamp(this._v + (this._power * 0.97 / Math.max(1, this._v) - F) / 85 * dt, 0, 25);
    this.data = {
      power: this._power > 3 ? Math.max(0, Math.round(this._power * (1 + this._noise + rnd() * 0.025))) : 0,
      cadence: this._cad > 8 ? Math.round((this._cad + this._cadNoise) * 2) / 2 : 0,
      speed: Math.round(this._v * 360) / 100,
      hr: Math.round(this._hr)
    };
    this._emit('data', { ...this.data });
  }
}
