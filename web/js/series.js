// series.js — serie czasowe do wykresu sesji (odpowiednik signal_series.py): przyspieszenie boczne, kąt krawędzi,
// dynamika, yaw, roll oraz (gdy jest GPS) prędkość i tętno.

const G = 9.81;
const pyRound = (x) => { const r = Math.round(x); return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r; };

export const SERIES = [
  { key: "lat", label: "Przyspieszenie boczne", unit: "m/s²", color: "#38bdf8", decimals: 2, defaultOn: true },
  { key: "edge", label: "Kąt krawędzi", unit: "°", color: "#34d399", decimals: 1, defaultOn: true },
  { key: "dyn", label: "Dynamika", unit: "m/s²", color: "#fbbf24", decimals: 2, defaultOn: true },
  { key: "yaw", label: "Prędkość skrętu (yaw)", unit: "°/s", color: "#a78bfa", decimals: 0, defaultOn: false },
  { key: "roll", label: "Zmiana krawędzi (roll)", unit: "°/s", color: "#f87171", decimals: 0, defaultOn: false },
  { key: "edge2", label: "Kąt krawędzi – prawa noga", unit: "°", color: "#22d3ee", decimals: 1, defaultOn: false },
  { key: "edgeDiff", label: "Różnica kątów (lewa − prawa)", unit: "°", color: "#e879f9", decimals: 1, defaultOn: false },
  { key: "speed", label: "Prędkość (GPS)", unit: "km/h", color: "#fb923c", decimals: 1, defaultOn: false },
  { key: "hr", label: "Tętno", unit: "bpm", color: "#f472b6", decimals: 0, defaultOn: false },
];
export const SERIES_BY_KEY = Object.fromEntries(SERIES.map((s) => [s.key, s]));

function median(a) {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Średnia ruchoma wycentrowana o szerokości ~windowS; na brzegach okno się zawęża. */
export function smooth(values, t, windowS) {
  const n = values.length;
  if (n < 3) return Array.from(values);
  let dt = 0.02;
  if (t.length > 1) {
    const d = []; for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
    dt = median(d);
    if (!Number.isFinite(dt) || dt <= 0) dt = 0.02;
  }
  const half = Math.max(1, pyRound(windowS / dt / 2));
  const cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + values[i];
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half), hi = Math.min(n - 1, i + half);
    out[i] = (cs[hi + 1] - cs[lo]) / (hi - lo + 1);
  }
  return out;
}

/** {lat, edge, dyn, yaw, roll[, speed, hr]} — tablice równej długości co próbki. gps: wynik resampleGps(). */
export function buildSeries(t, ax, ay, az, gy, gz, gps = null) {
  const n = t.length;
  const dyn = new Array(n);
  for (let i = 0; i < n; i++) dyn[i] = Math.sqrt(ax[i] * ax[i] + ay[i] * ay[i] + (az[i] - G) ** 2);
  const sax = smooth(ax, t, 0.2), say = smooth(ay, t, 0.2), saz = smooth(az, t, 0.2);
  const out = {
    lat: smooth(ax, t, 0.1),
    edge: sax.map((x, i) => (Math.atan2(x, Math.hypot(say[i], saz[i])) * 180) / Math.PI),
    dyn: smooth(dyn, t, 0.5),
    yaw: smooth(gz, t, 0.1),
    roll: smooth(gy, t, 0.1),
  };
  if (gps) { out.speed = gps.speedKmh; out.hr = gps.hr; }
  return out;
}

/** Indeks próbki najbliższej czasowi x (t rosnące). */
export function nearestIndex(t, x) {
  const n = t.length;
  if (!n) return -1;
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (t[mid] < x) lo = mid + 1; else hi = mid; }
  if (lo <= 0) return 0;
  if (lo >= n) return n - 1;
  return Math.abs(t[lo] - x) < Math.abs(t[lo - 1] - x) ? lo : lo - 1;
}
