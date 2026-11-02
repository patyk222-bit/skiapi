// gps.js — GPS z telefonu (Geolocation API). Ma pierwszeństwo przed śladem z zegarka: działa na tym samym
// zegarze co nagranie z czujnika, więc nie trzeba synchronizować czasu.
// Wszystko, co dotyka przeglądarki (geolocation), jest wstrzykiwane, więc da się testować w Node.

export const MAX_ACCURACY_M = 50;        // fixy mniej dokładne niż 50 m odrzucamy (np. start „na zimno”)
const R_EARTH = 6371000;

export function haversineM(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dphi = (lat2 - lat1) * rad, dl = (lon2 - lon1) * rad;
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(a));
}

const ERROR_TEXT = {
  1: "Brak zgody na lokalizację. Zezwól w ustawieniach strony (kłódka obok adresu) i spróbuj ponownie.",
  2: "Telefon nie ma teraz pozycji GPS (sprawdź, czy lokalizacja jest włączona i czy widać niebo).",
  3: "GPS długo nie odpowiada. Wyjdź na otwartą przestrzeń.",
};

/** Zbiera fixy: {epoch (s, UTC), lat, lon, speed (m/s albo null), alt (m albo null), acc (m)}. */
export class GpsRecorder {
  constructor({ geolocation = globalThis.navigator?.geolocation, onFix = () => {}, onError = () => {} } = {}) {
    Object.assign(this, { geolocation, onFix, onError });
    this.fixes = []; this.watchId = null; this.rejected = 0;
  }
  static supported() { return !!globalThis.navigator?.geolocation; }

  start() {
    if (!this.geolocation) throw new Error("Ta przeglądarka nie udostępnia GPS.");
    this.fixes = []; this.rejected = 0;
    this.watchId = this.geolocation.watchPosition(
      (pos) => this._onPosition(pos),
      (err) => this.onError(ERROR_TEXT[err?.code] ?? `Błąd GPS: ${err?.message ?? err}`),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  }

  _onPosition(pos) {
    const c = pos.coords;
    if (!(c.accuracy <= MAX_ACCURACY_M)) { this.rejected++; return; }
    const fix = {
      epoch: pos.timestamp / 1000, lat: c.latitude, lon: c.longitude,
      speed: Number.isFinite(c.speed) ? c.speed : null,
      alt: Number.isFinite(c.altitude) ? c.altitude : null, acc: c.accuracy,
    };
    const last = this.fixes[this.fixes.length - 1];
    if (last && fix.epoch <= last.epoch) return;          // duplikat / cofnięty czas
    this.fixes.push(fix);
    this.onFix(fix);
  }

  stop() {
    if (this.watchId !== null) { try { this.geolocation.clearWatch(this.watchId); } catch { /* ignoruj */ } }
    this.watchId = null;
    return this.fixes;
  }
}

/** [{epoch,...}] -> {epoch:[],lat:[],lon:[],speed:[],alt:[],acc:[]} (null -> NaN w speed/alt zostaje null). */
export function fixesToColumns(fixes) {
  const out = { epoch: [], lat: [], lon: [], speed: [], alt: [], acc: [] };
  for (const f of fixes) for (const k of Object.keys(out)) out[k].push(f[k]);
  // brak prędkości w fixie: wyliczamy z odległości do poprzedniego punktu
  for (let i = 1; i < out.epoch.length; i++) {
    if (out.speed[i] === null) {
      const dt = out.epoch[i] - out.epoch[i - 1];
      if (dt > 0) out.speed[i] = haversineM(out.lat[i - 1], out.lon[i - 1], out.lat[i], out.lon[i]) / dt;
    }
  }
  if (out.speed.length && out.speed[0] === null) out.speed[0] = out.speed[1] ?? null;
  return out;
}

/** Interpolacja liniowa wartości kolumny w czasie e (null poza zakresem lub w dziurze > 5 s). */
export function interpAt(g, key, e) {
  const n = g.epoch.length;
  if (n < 2 || e < g.epoch[0] || e > g.epoch[n - 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (g.epoch[mid] <= e) lo = mid; else hi = mid; }
  if (g.epoch[hi] - g.epoch[lo] > 5) return null;
  const a = g[key][lo], b = g[key][hi];
  if (a === null || b === null) return null;
  const w = (e - g.epoch[lo]) / (g.epoch[hi] - g.epoch[lo]);
  return a + (b - a) * w;
}

export function summarizeGps(g) {
  const n = g.epoch.length;
  if (n < 2) return null;
  let dist = 0, drop = 0;
  for (let i = 1; i < n; i++) dist += haversineM(g.lat[i - 1], g.lon[i - 1], g.lat[i], g.lon[i]);
  const alt = g.alt.filter((x) => x !== null);
  if (alt.length > 2) {
    const sm = alt.map((_, i) => { const lo = Math.max(0, i - 2), hi = Math.min(alt.length - 1, i + 2);
      return alt.slice(lo, hi + 1).reduce((a, b) => a + b, 0) / (hi - lo + 1); });
    for (let i = 1; i < sm.length; i++) if (sm[i] < sm[i - 1]) drop += sm[i - 1] - sm[i];
  }
  const sp = g.speed.filter((x) => x !== null);
  return {
    distanceM: dist, durationS: g.epoch[n - 1] - g.epoch[0],
    maxKmh: sp.length ? Math.max(...sp) * 3.6 : 0,
    avgKmh: sp.length ? (sp.reduce((a, b) => a + b, 0) / sp.length) * 3.6 : 0,
    dropM: drop,
  };
}

/** Dla każdego skrętu: prędkość śr./maks. [km/h] i promień ≈ v²/(g·tg θ) [m]. Czas próbki t -> epoch = startEpoch + t. */
export function turnGps(turns, startEpoch, g, step = 0.1) {
  return turns.map((tu) => {
    const v = [];
    for (let t = tu.startT; t <= tu.endT; t += step) {
      const s = interpAt(g, "speed", startEpoch + t);
      if (s !== null) v.push(s);
    }
    if (!v.length) return { vAvg: null, vMax: null, radius: null };
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    const th = Math.min(Math.max(Math.abs(tu.maxEdgeAngle ?? 0), 5), 80);
    return {
      vAvg: avg * 3.6, vMax: Math.max(...v) * 3.6,
      radius: avg >= 1 ? (avg * avg) / (9.81 * Math.tan((th * Math.PI) / 180)) : null,
    };
  });
}
