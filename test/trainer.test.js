import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Trainer, HeartRate, CadenceSensor, Simulator, IndoorBikeMerger, CrankCadence, parseIndoorBike, parsePower, parseCsc, parseHr,
  parseFeatures, parseRange, encodeSimulation, encodePower, encodeResistance, gradeToResistance
} from '../public/js/trainer.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≉ ${b}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => {
  for (const end = Date.now() + ms; !f();) {
    if (Date.now() > end) assert.fail('Zeitüberschreitung: ' + f);
    await sleep(3);
  }
};

// ---- Nachgebautes Web Bluetooth
class Char extends EventTarget {
  constructor(dev, value) { super(); this.dev = dev; this.stored = value; }
  async readValue() { if (!this.stored) throw new Error('x'); return new DataView(Uint8Array.from(this.stored).buffer); }
  async startNotifications() { this.notifying = true; return this; }
  fire(b) { this.value = new DataView(Uint8Array.from(b).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); }
  async writeValueWithResponse(d) {
    if (this.busy) this.dev.overlap = true;
    this.busy = true;
    await sleep(1);
    const op = d[0];
    this.dev.writes.push({ t: Date.now(), b: [...d] });
    setTimeout(() => {
      this.busy = false;
      const r = this.dev.answer(op, d);
      if (r !== undefined) this.fire([0x80, op, r]);
    }, 2);
  }
}
class Device extends EventTarget {
  constructor(services, answer = () => 1) {
    super();
    this.name = 'VE200'; this.def = services; this.answer = answer; this.writes = []; this.connects = 0; this.failConnects = 0;
    const dev = this;
    this.gatt = {
      connected: false,
      async connect() {
        dev.connects++;
        if (dev.failConnects-- > 0) throw Object.assign(new Error('Connection attempt failed'), { name: 'NetworkError' });
        this.connected = true;
        dev.ch = {};
        return {
          getPrimaryServices: async () => Object.keys(dev.def).map(u => ({ uuid: u })),
          getPrimaryService: async u => {
            const s = dev.def[u];
            if (!s) throw new Error('kein Dienst');
            return { getCharacteristic: async c => {
              if (!(c in s)) throw new Error('kein Merkmal');
              return dev.ch[c] ??= new Char(dev, s[c]);
            } };
          }
        };
      },
      disconnect() { dev.drop(); }
    };
  }
  drop() { if (!this.gatt.connected) return; this.gatt.connected = false; this.dispatchEvent(new Event('gattserverdisconnected')); }
  ops(op) { return this.writes.filter(w => w.b[0] === op); }
}
const FULL = { 0x1826: {
  0x2acc: [0x02, 0x40, 0, 0, 0x0c, 0x20, 0, 0], 0x2ad6: [0, 0, 0xc8, 0, 1, 0], 0x2ad8: [0, 0, 0xd0, 7, 1, 0],
  0x2ad2: null, 0x2ad9: null, 0x2ada: null } };
const rig = (dev, opts = {}, Cls = Trainer) => new Cls({
  bluetooth: { getAvailability: async () => true, requestDevice: async r => { dev.request = r; return dev; } },
  timeout: 600, rate: 100, refresh: 100000, retryDelay: 1, backoff: [5, 5, 5], ...opts });
const slope = w => w.b[3] | w.b[4] << 8 << 16 >> 16;

// ---- Parser
test('parseIndoorBike: alle Felder', () => {
  const p = parseIndoorBike([0xfe, 0x1f, 0xc4, 0x09, 0xb8, 0x0b, 180, 0, 170, 0, 0x01, 0x00, 0x01, 0xfe, 0xff, 0xfa, 0, 0xc8, 0,
    10, 0, 0x58, 2, 10, 140, 85, 60, 0, 120, 0]);
  near(p.speed, 25); near(p.avgSpeed, 30); near(p.met, 8.5);
  const { speed, avgSpeed, met, ...rest } = p;
  assert.deepEqual(rest, { cadence: 90, avgCadence: 85, distance: 65537, resistance: -2, power: 250, avgPower: 200, energy: 10,
    energyPerHour: 600, energyPerMinute: 10, hr: 140, elapsed: 60, remaining: 120, moreData: false });
});
test('parseIndoorBike: Bit 0 invertiert, negative Leistung, DataView-Offset, abgeschnitten', () => {
  assert.deepEqual(parseIndoorBike([0x41, 0, 0xf6, 0xff]), { power: -10, moreData: true });
  near(parseIndoorBike(new DataView(Uint8Array.of(9, 9, 0, 0, 100, 0).buffer, 2)).speed, 1);
  const t = parseIndoorBike([0x44, 0, 100, 0, 180, 0]);
  assert.equal(t.truncated, true); assert.equal(t.cadence, 90); assert.equal('power' in t, false);
  assert.deepEqual(parseIndoorBike([]), { moreData: true, truncated: true });
});
test('Mehrpaket-Daten werden zusammengeführt', () => {
  const m = new IndoorBikeMerger();
  assert.equal(m.push(parseIndoorBike([0x41, 0, 200, 0])), null);
  assert.deepEqual(m.push(parseIndoorBike([0x04, 0, 0xe8, 3, 160, 0])), { power: 200, speed: 10, cadence: 80 });
  assert.equal(m.push({ moreData: true, power: 1 }), null);
  assert.deepEqual(m.push({ moreData: true, power: 2 }), { power: 1 });
});
test('parsePower / parseCsc / parseHr', () => {
  assert.deepEqual(parsePower([0x31, 0, 0x2c, 1, 100, 1, 0, 0, 0, 0, 8, 5, 0, 0, 4]),
    { power: 300, balance: 50, wheelRevs: 1, wheelTime: 2048, crankRevs: 5, crankTime: 1024 });
  assert.deepEqual(parseCsc([3, 7, 0, 0, 0, 1, 0, 9, 0, 2, 0]), { wheelRevs: 7, wheelTime: 1, crankRevs: 9, crankTime: 2 });
  assert.deepEqual(parseHr([0, 72]), { hr: 72 });
  assert.deepEqual(parseHr([0x1f, 0x2c, 1, 5, 0, 0, 4]), { hr: 300, contact: true, energyKJ: 5, rr: [1000] });
});
test('Merkmale und Bereiche', () => {
  const f = parseFeatures(FULL[0x1826][0x2acc]);
  assert.ok(f.power && f.cadence && f.simulation && f.setPower && f.setResistance && !f.setInclination);
  assert.deepEqual(parseRange([0, 0, 0xd0, 7, 1, 0]), { min: 0, max: 2000, step: 1 });
  assert.equal(parseRange([0, 0, 0, 0, 0, 0]), null);
});
test('Trittfrequenz mit Überlauf und Stillstand', () => {
  const c = new CrankCadence();
  assert.equal(c.update(65535, 65024, 0), null);
  near(c.update(1, 64512 + 2048 & 0xffff, 1500), 2 * 60 * 1024 / 1536);
  assert.ok(c.update(1, 1024, 2000) > 0);
  assert.equal(c.update(1, 1024, 4600), 0);
});
test('Befehle', () => {
  assert.deepEqual([...encodeSimulation({ grade: -5.25, wind: -1, crr: 0.004, cw: 0.51 })], [0x11, 0x18, 0xfc, 0xf3, 0xfd, 40, 51]);
  assert.deepEqual([...encodePower(300)], [5, 0x2c, 1]);
  assert.deepEqual([...encodeResistance(12.3)], [4, 123]);
  assert.deepEqual([...encodeResistance(100)], [4, 0xe8, 3]);
  const r = { min: 0, max: 100, step: 1 };
  assert.deepEqual([-10, 0, 15, 30].map(g => gradeToResistance(g, r)), [0, 15, 100, 100]);
});

// ---- Trainer
test('Verbinden, Steuerung, Zusammenfassen, Daten, Trennen', async () => {
  const dev = new Device(FULL), t = rig(dev), data = [];
  t.addEventListener('data', e => data.push(e.detail));
  assert.equal(await t.connect(), true);
  assert.equal(t.state, 'connected');
  assert.ok(dev.request.optionalServices.includes(0x1818));
  assert.equal(t.powerRange.max, 2000);
  for (let g = 0; g <= 50; g++) t.setSlope(g / 10, { difficulty: 0.5 });
  await until(() => dev.ops(0x11).length);
  assert.deepEqual(dev.writes.map(w => w.b[0]), [0, 7, 0x11]);
  assert.equal(slope(dev.ops(0x11)[0]), 250);
  t.setSlope(2.55); // < 0,1 % Änderung
  await sleep(250);
  assert.equal(dev.ops(0x11).length, 1);
  for (let i = 0; i < 40; i++) { t.setSlope(3 + i / 5); await sleep(5); }
  await until(() => slope(dev.ops(0x11).at(-1)) === 1080);
  const s = dev.ops(0x11);
  assert.ok(s.length > 2 && s.length - 2 <= (s.at(-1).t - s[1].t) / 100 + 1, 'höchstens ein Befehl je 100 ms');
  assert.ok(!dev.overlap);
  t.setErg(5000);
  await until(() => dev.ops(5).length);
  assert.deepEqual(dev.ops(5)[0].b, [5, 0xd0, 7]);
  dev.ch[0x2ad2].fire([0x44, 0, 0xc4, 9, 180, 0, 250, 0]);
  assert.deepEqual(data.at(-1), { power: 250, cadence: 90, speed: 25, hr: null });
  assert.match(t.exportLog(), /0x2ad2 {2}44 00 c4 09/);
  await t.disconnect();
  assert.equal(t.state, 'disconnected');
  assert.deepEqual(dev.writes.slice(-2).map(w => w.b[0]), [0x11, 1]);
  await sleep(30);
  assert.equal(dev.connects, 1);
});
test('Auffrischung, verlorene Antwort, 0x05 und Steuerungsverlust', async () => {
  let drop = 1, deny = 1;
  const dev = new Device(FULL, op => {
    if (op === 0 && drop-- > 0) return undefined;
    if (op === 0x11 && deny-- > 0) return 5;
    return 1;
  });
  const t = rig(dev, { refresh: 120 });
  t.setSlope(4);
  await t.connect();
  await until(() => t._last);
  assert.deepEqual(dev.writes.map(w => w.b[0]), [0, 0, 7, 0x11, 0, 7, 0x11]);
  const n = dev.ops(0x11).length;
  await until(() => dev.ops(0x11).length > n);
  const c = dev.ops(0).length, m = dev.ops(0x11).length;
  dev.ch[0x2ada].fire([0xff]);
  await until(() => dev.ops(0).length > c && dev.ops(0x11).length > m);
  await t.disconnect();
});
test('Widerstand statt Simulation, sint16-Variante', async () => {
  const dev = new Device(FULL, (op, d) => op === 0x11 ? 2 : op === 4 && d.length === 2 ? 3 : 1), t = rig(dev);
  t.setSlope(15);
  await t.connect();
  await until(() => t._last);
  assert.equal(t.mode, 'resistance');
  assert.deepEqual(dev.ops(4).map(w => w.b), [[4, 200], [4, 200, 0]]);
  await t.disconnect();
});
test('Trainer ohne Indications wird trotzdem gesteuert', async () => {
  const dev = new Device(FULL, () => undefined), t = rig(dev, { timeout: 10 });
  t.setSlope(3);
  await t.connect();
  await until(() => t._last);
  assert.equal(slope(dev.ops(0x11)[0]), 300);
  await t.disconnect();
});
test('Automatische Neuverbindung stellt das Ziel wieder her', async () => {
  const dev = new Device(FULL), t = rig(dev), states = [];
  t.addEventListener('state', e => states.push(e.detail.state));
  await t.connect();
  t.setSlope(6);
  await until(() => t._last);
  dev.writes = [];
  dev.failConnects = 1;
  dev.drop();
  await until(() => dev.ops(0x11).length);
  assert.equal(slope(dev.ops(0x11)[0]), 600);
  assert.deepEqual(states, ['connecting', 'connected', 'reconnecting', 'connected']);
  await t.disconnect();
});
test('Cycling Power als Ersatz für fehlende FTMS-Leistung', async () => {
  const dev = new Device({ ...FULL, 0x1818: { 0x2a63: null } }), t = rig(dev, { stale: 40 });
  await t.connect();
  dev.ch[0x2ad2].fire([0, 0, 0xc4, 9]);
  dev.ch[0x2a63].fire([0x20, 0, 210, 0, 1, 0, 0, 0]);
  dev.ch[0x2a63].fire([0x20, 0, 220, 0, 2, 0, 0, 3]);
  assert.deepEqual(t.data, { power: 220, cadence: 80, speed: 25, hr: null });
  dev.ch[0x2ad2].fire([0x40, 0, 0xc4, 9, 100, 0]);
  dev.ch[0x2a63].fire([0x20, 0, 230, 0, 2, 0, 0, 3]);
  assert.equal(t.data.power, 100);
  await until(() => t.data.power === 0); // keine Daten mehr
  await t.disconnect();
});
test('Fehlermeldungen', async () => {
  const err = (name, message) => Object.assign(new Error(message), { name });
  const bt = e => new Trainer({ bluetooth: { requestDevice: async () => { throw e; } } });
  const c = bt(err('NotFoundError', 'User cancelled the requestDevice() chooser.'));
  assert.equal(await c.connect(), false);
  assert.equal(c.state, 'disconnected');
  await assert.rejects(bt(err('NotFoundError', 'Bluetooth adapter not available.')).connect(), { code: 'bluetooth-off' });
  await assert.rejects(new Trainer({ bluetooth: { getAvailability: async () => false } }).connect(), { code: 'bluetooth-off' });
  await assert.rejects(new Trainer().connect(), { code: 'browser', message: /Chrome/ });
  const dev = new Device(FULL);
  dev.failConnects = 9;
  await assert.rejects(rig(dev).connect(), { code: 'connect', message: /Zwift/ });
  await assert.rejects(rig(new Device({})).connect(), { code: 'no-service' });
});
test('Steuerung verweigert meldet genau einen Fehler', async () => {
  const dev = new Device(FULL, () => 4), t = rig(dev, { refresh: 30 }), errors = [];
  t.addEventListener('error', e => errors.push(e.detail.code));
  t.setSlope(2);
  await t.connect();
  await until(() => dev.ops(0).length >= 3);
  assert.deepEqual(errors, ['control-denied']);
  await t.disconnect();
});
test('Puls und Trittfrequenzsensor', async () => {
  const hd = new Device({ 0x180d: { 0x2a37: null } }), h = rig(hd, {}, HeartRate);
  await h.connect();
  hd.ch[0x2a37].fire([0, 133]);
  assert.equal(h.hr, 133);
  hd.drop();
  await until(() => h.state === 'connected' && hd.connects === 2);
  hd.ch[0x2a37].fire([0, 134]);
  assert.equal(h.hr, 134);
  await h.disconnect();
  assert.equal(h.hr, null);
  const cd = new Device({ 0x1816: { 0x2a5b: null } }), c = rig(cd, {}, CadenceSensor);
  await c.connect();
  cd.ch[0x2a5b].fire([2, 255, 255, 0, 0xfe]);
  cd.ch[0x2a5b].fire([2, 0, 0, 0, 1]);
  assert.equal(c.cadence, 80);
  await c.disconnect();
});
test('Protokoll ist auf 300 Einträge begrenzt', () => {
  const t = new Trainer();
  for (let i = 0; i < 400; i++) t.log('<', 'x', [i & 255]);
  assert.equal(t._log.length, 300);
});
test('Simulator', async () => {
  const s = new Simulator({ watts: 200, interval: 1e6 });
  for (const m of ['connect', 'connectAny', 'disconnect', 'setSlope', 'setErg', 'reset', 'exportLog']) {
    assert.equal(typeof s[m], 'function');
  }
  assert.equal(await s.connect(), true);
  const run = n => { let p = 0; for (let i = 0; i < n; i++) { s.tick(0.25); p += s.data.power; } return p / n; };
  run(60);
  near(run(2000), 200, 8);
  assert.ok(s.data.cadence > 70 && s.data.cadence < 105 && s.data.speed > 25);
  s.setErg(300); run(60); near(run(2000), 300, 12);
  s.setWatts(0); run(40);
  assert.equal(s.data.power, 0); assert.equal(s.data.cadence, 0);
  await s.disconnect();
});
