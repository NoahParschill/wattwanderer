// Fahrphysik. SI-Einheiten (m, s, m/s, W, kg); Steigung in Prozent (8 = 8 %).

const G = 9.80665;
const KMH = 1 / 3.6;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** rotKg: auf den Radumfang bezogene Masse der Laufräder (Trägheit). cdaFactor: relativ zur Körperfläche. */
export const BIKES = {
  road: {
    label: 'Rennrad', kg: 8, cdaFactor: 0.95, efficiency: 0.975, rotKg: 1.8,
    crr: { asphalt: 0.0045, paving: 0.006, gravel: 0.012, ground: 0.017, cobble: 0.011 }
  },
  aero: {
    label: 'Zeitfahrrad', kg: 8.8, cdaFactor: 0.72, efficiency: 0.978, rotKg: 2.2,
    crr: { asphalt: 0.004, paving: 0.0058, gravel: 0.014, ground: 0.02, cobble: 0.012 }
  },
  gravel: {
    label: 'Gravelbike', kg: 9.8, cdaFactor: 1.05, efficiency: 0.97, rotKg: 2.4,
    crr: { asphalt: 0.006, paving: 0.0068, gravel: 0.0095, ground: 0.012, cobble: 0.009 }
  },
  mtb: {
    label: 'Mountainbike', kg: 13, cdaFactor: 1.28, efficiency: 0.96, rotKg: 3.6,
    crr: { asphalt: 0.0095, paving: 0.01, gravel: 0.0115, ground: 0.013, cobble: 0.0115 }
  },
  city: {
    label: 'City-/Trekkingrad', kg: 15.5, cdaFactor: 1.4, efficiency: 0.95, rotKg: 3.2,
    crr: { asphalt: 0.007, paving: 0.008, gravel: 0.012, ground: 0.016, cobble: 0.011 }
  },
  ebike: {
    label: 'E-Bike', kg: 24, cdaFactor: 1.4, efficiency: 0.95, rotKg: 4,
    crr: { asphalt: 0.0075, paving: 0.0085, gravel: 0.012, ground: 0.015, cobble: 0.011 },
    // EU-Pedelec: 250 W Nennleistung, Unterstützung läuft bis 25 km/h aus
    assist: { watts: 250, factor: 2, cutoff: 25 * KMH, taper: 2 * KMH }
  }
};

const bikeOf = b => (typeof b === 'string' ? BIKES[b] : b) ?? BIKES.road;

/** Luftdichte in kg/m³ (Standardatmosphäre). */
export function airDensity(altitude = 0) {
  return 1.225 * (1 - 2.25577e-5 * clamp(altitude || 0, -500, 9000)) ** 4.25588;
}

/** Luftwiderstandsfläche in m² aus Größe/Gewicht (Stirnfläche nach Bassett et al. 1999). */
export function riderCdA(heightCm = 178, riderKg = 75, bike = 'road') {
  return (0.0293 * (heightCm / 100) ** 0.725 * riderKg ** 0.425 + 0.0604) * bikeOf(bike).cdaFactor;
}

/** Faktor auf den Luftwiderstand hinter einem Fahrer; gap = Abstand Rad zu Rad in m. 1 = kein Windschatten. */
export function draftFactor(gap) {
  if (gap == null || !(gap >= 0) || gap >= 20) return 1;
  return 1 - 0.36 * Math.exp(-gap / 4) * (1 - gap / 20);
}

/** Höchstes Kurventempo in m/s bei Radius in m. */
export function cornerSpeed(radius, surface = 'asphalt') {
  const lateral = { asphalt: 3.5, paving: 2.8, cobble: 2.2, gravel: 2, ground: 1.8 }[surface] ?? 3;
  return Math.sqrt(lateral * Math.max(0, radius));
}

// Während eines Schritts konstante Größen
function setup({ watts = 0, grade = 0, altitude = 0, riderKg = 75, heightCm = 178, bike = 'road', surface = 'asphalt', draft = 1 }) {
  const b = bikeOf(bike), mass = riderKg + b.kg;
  const slope = Math.atan((Number.isFinite(grade) ? clamp(grade, -50, 50) : 0) / 100);
  return {
    b, watts: Number.isFinite(watts) ? Math.max(0, watts) : 0,
    inertia: mass + b.rotKg,
    gravity: mass * G * Math.sin(slope),
    rolling: mass * G * Math.cos(slope) * (b.crr[surface] ?? b.crr.asphalt),
    drag: 0.5 * airDensity(altitude) * riderCdA(heightCm, riderKg, b) * draft
  };
}

function assistPower({ b, watts }, v) {
  const a = b.assist;
  if (!a || watts < 5) return 0;
  return Math.min(a.watts, watts * a.factor) * clamp((a.cutoff - v) / a.taper, 0, 1);
}

// P/v wird im Stand begrenzt (sonst unendliche Kraft bei v = 0).
const driveForce = (s, v) => (s.watts + assistPower(s, v)) * s.b.efficiency / Math.max(v, 0.2);
const resistance = (s, v) => s.gravity + s.rolling + s.drag * v * v;

const MAX_START_ACC = 1.2; // m/s², sanftes Anfahren
const BRAKE_ACC = 5;       // m/s² bei braking = 1
const LIMIT_ACC = 3;       // m/s², Anbremsen auf maxV

/**
 * Ein Zeitschritt. state: {v, dist} (Anfang: {v:0, dist:0}); liefert einen neuen Zustand, weitere Felder bleiben erhalten.
 * grade in %, draft = Faktor aus draftFactor(), braking 0..1 (oder boolean), maxV in m/s (Kurven-/Abfahrtstempo).
 * Zusätzlich im Ergebnis: acc (m/s²), assist (W Motor), coasting, limited (bremst wegen maxV).
 */
export function step(state, input = {}) {
  const { braking = 0, dt = 0, maxV = 100 * KMH } = input;
  const s = setup(input), brake = clamp(+braking || 0, 0, 1) * BRAKE_ACC;
  const total = clamp(+dt || 0, 0, 10), n = Math.ceil(total / 0.05 - 1e-9), h = n > 0 ? total / n : 0;
  const v0 = Number.isFinite(state?.v) ? Math.max(0, state.v) : 0;
  let v = v0, dist = state?.dist ?? 0, limited = false;
  for (let i = 0; i < n; i++) {
    const res = resistance(s, v);
    const drive = brake ? 0 : Math.min(driveForce(s, v), Math.max(0, res) + s.inertia * MAX_START_ACC);
    let next = Math.max(0, v + ((drive - res) / s.inertia - brake) * h); // rollt nie rückwärts
    limited = next > maxV;
    if (limited) next = Math.max(maxV, Math.min(next, v - LIMIT_ACC * h));
    dist += (v + next) / 2 * h;
    v = next;
  }
  return {
    ...state, v, dist, acc: total ? (v - v0) / total : 0, assist: brake ? 0 : assistPower(s, v),
    coasting: s.watts < 1 && v > 0.1, limited
  };
}

/** Endgeschwindigkeit in m/s bei konstanten Bedingungen (Parameter wie step). */
export function steadySpeed(input = {}) {
  const s = setup(input), net = v => driveForce(s, v) - resistance(s, v);
  if (net(0) <= 0) return 0;
  let lo = 0, hi = 80;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (net(mid) > 0) lo = mid; else hi = mid;
  }
  return Math.min(lo, input.maxV ?? Infinity);
}
