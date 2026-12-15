// signal.js — pakiet BLE z ESP32, oś/kalibracja (odpowiednik ble_source.py i signal_tools.py)

export const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
export const CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
export const DEVICE_NAME = "SKI-IMU";            // starszy firmware (jeden czujnik)
export const LEG_NAMES = { a: "EspLeft", b: "EspRight" };   // nazwy BLE czujników lewej i prawej nogi

export const PACKET_SIZE = 16;          // uint32 t_ms + 6 x int16, little-endian
export const ACC_LSB_PER_G = 4096;      // zakres +-8 g
export const GYR_LSB_PER_DPS = 32.8;    // zakres +-1000 deg/s (firmware v2)
export const G = 9.81;
export const SAMPLE_PERIOD_MS = 20;
export const GAP_THRESHOLD_MS = 30;

/** DataView/ArrayBuffer/Uint8Array -> {tMs, ax..gz} w m/s^2 i deg/s. Rzuca Error przy złej długości. */
export function decodePacket(data) {
  const view = data instanceof DataView ? data
    : new DataView(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength);
  if (view.byteLength !== PACKET_SIZE) {
    throw new Error(`Zła długość pakietu: ${view.byteLength} B (oczekiwano ${PACKET_SIZE} B)`);
  }
  const k = G / ACC_LSB_PER_G;
  return {
    tMs: view.getUint32(0, true),
    ax: view.getInt16(4, true) * k, ay: view.getInt16(6, true) * k, az: view.getInt16(8, true) * k,
    gx: view.getInt16(10, true) / GYR_LSB_PER_DPS, gy: view.getInt16(12, true) / GYR_LSB_PER_DPS,
    gz: view.getInt16(14, true) / GYR_LSB_PER_DPS,
  };
}

export function encodePacket(tMs, ax, ay, az, gx, gy, gz) {
  const buf = new ArrayBuffer(PACKET_SIZE);
  const v = new DataView(buf);
  v.setUint32(0, tMs >>> 0, true);
  [ax, ay, az, gx, gy, gz].forEach((x, i) => v.setInt16(4 + 2 * i, x, true));
  return buf;
}

/** millis() z ESP32 -> sekundy od pierwszej próbki; obsługuje przepełnienie uint32. */
export class TimeBase {
  constructor() { this.t0 = null; this.last = null; this.wraps = 0; }
  toSeconds(tMs) {
    if (this.last !== null && tMs < this.last && this.last - tMs > 2 ** 31) this.wraps++;
    this.last = tMs;
    const total = tMs + this.wraps * 2 ** 32;
    if (this.t0 === null) this.t0 = total;
    return (total - this.t0) / 1000;
  }
}

// ---------------- mapowanie osi i kalibracja ----------------
export function defaultCalibration() {
  return { src: [0, 1, 2], sign: [1, 1, 1], gyroBias: [0, 0, 0], accelOffset: [0, 0, 0], calibrated: false };
}

export function axisMapValid(src, sign) {
  return [...src].sort().join() === "0,1,2" && sign.every((s) => s === 1 || s === -1);
}

export function isIdentityMap(c) {
  return c.src.join() === "0,1,2" && c.sign.join() === "1,1,1";
}

/**
 * Surowe osie czujnika -> osie aplikacji (X bok, Y przód/tył, Z pion), po odjęciu biasu.
 * Kalibracja montażu (c.R, macierz obrotu) działa dla czujnika zamontowanego pod dowolnym kątem;
 * starsze zapisy (mapowanie src/sign + przesunięcia) obsługujemy jak dawniej.
 */
export function applyCalibration(c, s) {
  if (c.R) {
    const R = c.R, b = c.gyroBias;
    const g0 = s.gx - b[0], g1 = s.gy - b[1], g2 = s.gz - b[2];
    return {
      ...s,
      ax: R[0][0] * s.ax + R[0][1] * s.ay + R[0][2] * s.az,
      ay: R[1][0] * s.ax + R[1][1] * s.ay + R[1][2] * s.az,
      az: R[2][0] * s.ax + R[2][1] * s.ay + R[2][2] * s.az,
      gx: R[0][0] * g0 + R[0][1] * g1 + R[0][2] * g2,
      gy: R[1][0] * g0 + R[1][1] * g1 + R[1][2] * g2,
      gz: R[2][0] * g0 + R[2][1] * g1 + R[2][2] * g2,
    };
  }
  const a = [0, 1, 2].map((i) => c.sign[i] * [s.ax, s.ay, s.az][c.src[i]]);
  const g = [0, 1, 2].map((i) => c.sign[i] * [s.gx, s.gy, s.gz][c.src[i]]);
  return {
    ...s,
    ax: a[0] - c.accelOffset[0], ay: a[1] - c.accelOffset[1], az: a[2] - c.accelOffset[2],
    gx: g[0] - c.gyroBias[0], gy: g[1] - c.gyroBias[1], gz: g[2] - c.gyroBias[2],
  };
}

const stats = (rows, col) => {
  const m = rows.reduce((a, r) => a + r[col], 0) / rows.length;
  const sd = Math.sqrt(rows.reduce((a, r) => a + (r[col] - m) ** 2, 0) / rows.length);
  return [m, sd];
};

export const ROLE_NAMES = ["bok", "przód", "pion"];
export const SENSOR_AXIS_NAMES = ["X", "Y", "Z"];

/** +1 dla obrotu (układ prawoskrętny), -1 dla odbicia lustrzanego. */
export function axisDeterminant(src, sign) {
  let perm = 1;
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (src[i] > src[j]) perm = -perm;
  return perm * sign[0] * sign[1] * sign[2];
}
export const isRightHanded = (src, sign) => axisMapValid(src, sign) && axisDeterminant(src, sign) === 1;

/** Np. "bok = Y, przód = −Z, pion = −X" (osie czujnika przypisane do osi aplikacji). */
export function describeAxisMap(src, sign) {
  return [0, 1, 2].map((i) => `${ROLE_NAMES[i]} = ${sign[i] < 0 ? "−" : ""}${SENSOR_AXIS_NAMES[src[i]]}`).join(", ");
}

/**
 * samples: [{ax..gz}] surowe, zebrane na postoju. Rzuca Error, gdy czujnik się ruszał / za mało próbek albo
 * (requireVertical) oś Z po mapowaniu nie wskazuje w górę (kalibracja odjęłaby wtedy grawitację od osi bocznej/przedniej).
 */
export function calibrateFromRest(samples, base = defaultCalibration(), minSamples = 25, requireVertical = true) {
  if (samples.length < minSamples) throw new Error(`Za mało próbek do kalibracji (${samples.length} < ${minSamples}).`);
  const rows = samples.map((s) => {
    const m = applyCalibration({ ...base, gyroBias: [0, 0, 0], accelOffset: [0, 0, 0] }, s);
    return [m.ax, m.ay, m.az, m.gx, m.gy, m.gz];
  });
  const st = [0, 1, 2, 3, 4, 5].map((c) => stats(rows, c));
  if (Math.max(st[3][1], st[4][1], st[5][1]) > 5 || Math.max(st[0][1], st[1][1], st[2][1]) > 1) {
    throw new Error("Czujnik się poruszał podczas kalibracji. Ustaw nartę nieruchomo i spróbuj ponownie.");
  }
  if (requireVertical) {
    const norm = Math.hypot(st[0][0], st[1][0], st[2][0]);
    if (norm < 5 || st[2][0] < 0.7 * norm) {
      throw new Error("Oś Z (pion) nie wskazuje w górę: czujnik jest zamontowany inaczej, niż zakłada mapowanie osi. Użyj „Osie automatycznie…”, a potem skalibruj ponownie.");
    }
  }
  return {
    src: base.src.slice(), sign: base.sign.slice(),
    gyroBias: [st[3][0], st[4][0], st[5][0]],
    accelOffset: [st[0][0], st[1][0], 0],
    calibrated: true,
  };
}

// ---------------- automatyczne wykrywanie osi z grawitacji (jak detect_axis_map w Pythonie) ----------------
const colStats = (samples, keys) => {
  const mean = keys.map((k) => samples.reduce((a, s) => a + s[k], 0) / samples.length);
  const sd = keys.map((k, i) => Math.sqrt(samples.reduce((a, s) => a + (s[k] - mean[i]) ** 2, 0) / samples.length));
  return { mean, sd };
};

/**
 * Wyznacza mapowanie osi z dwóch krótkich nagrań (surowe osie czujnika): restSamples = czujnik nieruchomo w pozycji
 * roboczej (oś o największym odczycie = PION), tiltSamples = ten sam układ pochylony do przodu o ok. 20-40°
 * (odczyt na osi „przód” maleje). Oś boczna to pozostała; jej znak dobieramy tak, żeby układ był prawoskrętny.
 * Zwraca { src, sign }; rzuca Error z opisem po polsku, gdy dane są niewiarygodne.
 */
export function detectAxisMap(restSamples, tiltSamples, { minSamples = 25, maxAccelStd = 1.0, maxGyroStd = 8.0, minTiltMs2 = 2.0 } = {}) {
  const stats = (samples, what) => {
    if (samples.length < minSamples) throw new Error(`Za mało próbek (${what}): ${samples.length} < ${minSamples}.`);
    const a = colStats(samples, ["ax", "ay", "az"]), g = colStats(samples, ["gx", "gy", "gz"]);
    if (Math.max(...a.sd) > maxAccelStd || Math.max(...g.sd) > maxGyroStd) {
      throw new Error(`Czujnik się poruszał (${what}). Trzymaj go nieruchomo i spróbuj ponownie.`);
    }
    return a.mean;
  };
  const g1 = stats(restSamples, "pozycja robocza"), g2 = stats(tiltSamples, "pochylenie do przodu");
  const mag = Math.hypot(...g1);
  if (!(mag >= 7.5 && mag <= 12.0)) {
    throw new Error(`Akcelerometr pokazuje ${mag.toFixed(1)} m/s² zamiast ok. 9,8. Sprawdź czujnik i zakres akcelerometru.`);
  }
  let up = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(g1[i]) > Math.abs(g1[up])) up = i;
  if (Math.abs(g1[up]) < 0.8 * mag) {
    throw new Error("Czujnik jest ustawiony zbyt ukośnie, żeby rozpoznać pion. W pozycji roboczej jedna z jego osi powinna wskazywać mniej więcej w górę lub w dół.");
  }
  const d = g2.map((v, i) => v - g1[i]);
  const others = [0, 1, 2].filter((i) => i !== up);
  const fwd = Math.abs(d[others[0]]) >= Math.abs(d[others[1]]) ? others[0] : others[1];
  const other = others.find((i) => i !== fwd);
  if (Math.abs(d[fwd]) < minTiltMs2) throw new Error("Za mały przechył. Pochyl czujnik do przodu mocniej (ok. 20-40°) i przytrzymaj.");
  if (Math.abs(d[other]) * 2.0 > Math.abs(d[fwd])) {
    throw new Error("Przechył nie był wprost do przodu (wyszedł ukośny). Pochyl dokładnie do przodu, bez skręcania na boki.");
  }
  const src = [other, fwd, up];
  const sign = [1, d[fwd] > 0 ? -1 : 1, g1[up] > 0 ? 1 : -1];   // pochylenie do przodu zmniejsza odczyt na osi „przód”
  if (axisDeterminant(src, sign) !== 1) sign[0] = -1;
  return { src, sign };
}

// ---------------- kalibracja montażu na butach (bez „warunków laboratoryjnych”) ----------------
// Dwa proste kroki, dla obu nóg naraz:
//   1) postój: stań prosto 3 s  -> kierunek pionu (grawitacja) i bias żyroskopu,
//   2) ugnij kolana do przodu (jak w pozycji zjazdowej) -> kierunek osi przód/tył; oś boczna wynika z niej.
// Pochylenie do przodu jest w butach naturalne i duże (cholewka ugina się razem z goleniem); przechył na bok
// na płaskiej podłodze jest mały, bo podeszwa leży płasko — dlatego to nim wyznaczamy kierunki.
// Czujnik może być przykręcony pod dowolnym kątem i obrócony przodem albo tyłem: wynikiem jest macierz obrotu R
// (wiersze = oś boczna, oś przód/tył, pion we współrzędnych czujnika). Codziennie wystarczy sam krok 1
// („szybka kalibracja”): pion liczymy od nowa, oś boczną bierzemy z zapisanego montażu.
// Konwencja: przechył w prawo daje dodatni kąt (P), pochylenie do przodu dodatni pitch.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a) => Math.hypot(a[0], a[1], a[2]);
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const unit3 = (a) => scale3(a, 1 / norm3(a));
const mean3 = (rows, keys) => keys.map((k) => rows.reduce((acc, s) => acc + s[k], 0) / rows.length);
const sd3 = (rows, keys, m) => keys.map((k, i) => Math.sqrt(rows.reduce((acc, s) => acc + (s[k] - m[i]) ** 2, 0) / rows.length));
const horiz = (v, up) => v.map((x, i) => x - dot(v, up) * up[i]);

/** Postój: średni wektor grawitacji i bias żyroskopu (surowe osie). Progi celowo luźne: stanie w butach wystarczy. */
export function restStats(samples, { minSamples = 25, maxAccelStd = 1.2, maxGyroStd = 15 } = {}) {
  if (samples.length < minSamples) throw new Error(`Za mało danych z czujnika (${samples.length} próbek). Sprawdź połączenie.`);
  const a = mean3(samples, ["ax", "ay", "az"]), g = mean3(samples, ["gx", "gy", "gz"]);
  const sa = sd3(samples, ["ax", "ay", "az"], a), sg = sd3(samples, ["gx", "gy", "gz"], g);
  if (Math.max(...sa) > maxAccelStd || Math.max(...sg) > maxGyroStd) {
    throw new Error("Noga ruszała się podczas postoju. Stań spokojnie (wystarczy zwykłe stanie) i powtórz.");
  }
  const mag = norm3(a);
  if (mag < 7 || mag > 12.5) throw new Error(`Akcelerometr pokazuje ${mag.toFixed(1)} m/s² zamiast ok. 9,8. Sprawdź czujnik.`);
  return { up: unit3(a), gyroBias: g };
}

/** Macierz obrotu z pionu i (przybliżonej) osi bocznej („+” = strona, która idzie w górę przy przechyle w prawo). */
export function mountMatrix(up, lateralGuess) {
  const lat = horiz(lateralGuess, up);
  if (norm3(lat) < 0.35) throw new Error("Nie da się wyznaczyć osi bocznej (czujnik zmienił ułożenie). Zrób kalibrację montażu.");
  const x = unit3(lat), z = up, y = cross(z, x);     // układ prawoskrętny: x × y = z
  return [x, y, z];
}

/** Największe poziome przesunięcie grawitacji względem pionu z postoju (okno ok. 1 s): kierunek i kąt. */
function strongestShift(samples, up) {
  const keys = ["ax", "ay", "az"];
  const win = Math.max(10, Math.min(50, Math.floor(samples.length / 3)));
  let best = null;
  for (let i = 0; i + win <= samples.length; i += 5) {
    const h = horiz(unit3(mean3(samples.slice(i, i + win), keys)), up);
    if (!best || norm3(h) > norm3(best)) best = h;
  }
  return { dir: best, deg: (Math.asin(Math.min(1, norm3(best))) * 180) / Math.PI };
}

/**
 * Pełna kalibracja montażu. rest: próbki z postoju, lean: próbki z ugięcia kolan do przodu (mogą zawierać ruch
 * do pozycji i z powrotem: bierzemy 1 s o największym pochyleniu). Zwraca kalibrację { R, gyroBias, ... }.
 */
export function calibrateMount(rest, lean, { minLeanDeg = 5 } = {}) {
  const { up, gyroBias } = restStats(rest);
  if (lean.length < 25) throw new Error("Za krótko. Ugnij kolana do przodu i przytrzymaj do końca paska.");
  const { dir, deg } = strongestShift(lean, up);
  if (deg < minLeanDeg) throw new Error(`Za małe pochylenie (${deg.toFixed(0)}°). Ugnij kolana mocniej do przodu, jak w pozycji zjazdowej, i przytrzymaj.`);
  // Przy pochyleniu do przodu w górę idzie tylna strona czujnika: przybywa grawitacji na osi „do tyłu” = wiersz y.
  const y = unit3(dir), z = up, x = cross(y, z);
  return { v: 2, R: [x, y, z], gyroBias, mounted: true, calibrated: true, at: Date.now(), leanDeg: Math.round(deg) };
}

/** Szybka kalibracja (sam postój): nowy pion i bias, oś boczna z zapisanego montażu. */
export function recalibrateRest(rest, c) {
  if (!c?.R) throw new Error("Najpierw zrób kalibrację montażu (postój + ugięcie kolan).");
  const { up, gyroBias } = restStats(rest);
  return { ...c, R: mountMatrix(up, c.R[0]), gyroBias, calibrated: true, at: Date.now() };
}

/** Odwraca L/P (obrót o 180° wokół pionu) — ręczna poprawka. */
export function flipLateral(c) {
  if (!c?.R) return c;
  return { ...c, R: [scale3(c.R[0], -1), scale3(c.R[1], -1), c.R[2]] };
}

/** Obrót osi o 90° wokół pionu (zamiana przód ↔ bok) — ręczna poprawka; 4 naciśnięcia wracają do początku. */
export function rotateAxes90(c) {
  if (!c?.R) return c;
  return { ...c, R: [c.R[1].slice(), scale3(c.R[0], -1), c.R[2]] };
}
