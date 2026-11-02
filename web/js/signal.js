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

/** Surowe osie czujnika -> osie aplikacji (X bok, Y przód/tył, Z pion), po odjęciu biasu. */
export function applyCalibration(c, s) {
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
