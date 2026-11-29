// analysis.js — port data_analysis.py (te same reguły i progi co w aplikacji desktopowej).
// Czysty JavaScript bez zależności: działa w przeglądarce i w Node (testy zgodności z Pythonem).

import { getDiscipline, tempoScore, AUTO_DETECT, DISCIPLINES } from "./disciplines.js";
import { smooth } from "./series.js";

export const G = 9.81;
export const TILT_MIN_DEG = 10.0;   // minimalny kąt przechylenia, od którego liczymy skręt

/** Zaokrąglanie jak w Pythonie (do parzystej przy .5), żeby wyniki zgadzały się z wersją desktopową. */
export function pyRound(x, nd = 0) {
  const f = 10 ** nd;
  const v = x * f;
  const r = Math.round(v);
  const exactHalf = Math.abs(v - Math.trunc(v)) === 0.5;
  const out = exactHalf && r % 2 !== 0 ? r - 1 : r;
  return out / f;
}

export function movingAverage(values, window = 5) {
  if (window <= 1 || values.length < window) return values.slice();
  const out = [];
  let acc = 0;
  for (let i = 0; i < window; i++) acc += values[i];
  for (let i = 0; i < window - 1; i++) out.push(values[i]); // brzeg bez filtracji
  out.push(acc / window);
  for (let i = window; i < values.length; i++) {
    acc += values[i] - values[i - window];
    out.push(acc / window);
  }
  return out;
}

function centeredMovingAverage(values, half) {
  const n = values.length, prefix = [0];
  for (const v of values) prefix.push(prefix[prefix.length - 1] + v);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half), hi = Math.min(n - 1, i + half);
    out[i] = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1);
  }
  return out;
}

// Stałe oceny skrętu (heurystyka; te same co w data_analysis.py)
const SMOOTH_WINDOW_S = 0.2;
const ROUGHNESS_FOR_ZERO = 0.4;
const MIN_AMPLITUDE = 1.0;

/** Ocena skrętu 0-100 z chropowatości przyspieszenia bocznego (patrz score_turn w Pythonie). */
export function scoreTurn(segT, segAccX) {
  if (segAccX.length < 3 || segT.length !== segAccX.length) return [0, 0, 0];
  const span = segT[segT.length - 1] - segT[0];
  if (span <= 0) return [0, 0, 0];
  const dt = span / (segT.length - 1);
  const half = Math.max(1, pyRound(SMOOTH_WINDOW_S / dt / 2, 0));
  const smooth = centeredMovingAverage(segAccX, half);
  let sq = 0, maxLat = 0;
  for (let i = 0; i < segAccX.length; i++) {
    sq += (segAccX[i] - smooth[i]) ** 2;
    maxLat = Math.max(maxLat, Math.abs(segAccX[i]));
  }
  const residRms = Math.sqrt(sq / segAccX.length);
  const roughness = residRms / Math.max(maxLat, MIN_AMPLITUDE);
  const score = Math.max(0, Math.min(100, 100 * (1 - roughness / ROUGHNESS_FOR_ZERO)));
  const maxEdge = (Math.atan2(maxLat, G) * 180) / Math.PI;
  return [pyRound(score, 1), pyRound(maxLat, 2), pyRound(maxEdge, 1)];
}

/**
 * Wykrywanie skrętów po zmianie znaku żyroskopu (oś Z), z histerezą:
 * kierunek zmienia się dopiero po przekroczeniu progu +-T przeciwnego znaku.
 * Zwraca [{index,startT,endT,direction,score,maxLateralAccel,maxEdgeAngle}].
 */
export function detectTurns(t, gyroZ, accelX, minTurnDuration = 0.5, minPeakDps = 15.0, discipline = null, minPeak = null) {
  if (discipline) { const d = getDiscipline(discipline); minTurnDuration = d.minTurnDuration; minPeakDps = d.minPeakDps; }
  if (minPeak !== null) minPeakDps = minPeak;      // inna jednostka sygnału (np. kąt przechylenia w °)
  const turns = [];
  const n = gyroZ.length;
  if (n < 3 || t.length !== n) return turns;

  const mags = gyroZ.map(Math.abs).sort((a, b) => a - b);
  const p95 = mags[Math.min(n - 1, Math.trunc(0.95 * n))];
  const thr = Math.max(minPeakDps, 0.25 * p95);

  const boundaries = [];
  let curSign = 0;
  let lastCross = 0;
  for (let i = 0; i < n; i++) {
    const g = gyroZ[i];
    if (i > 0 && gyroZ[i - 1] !== 0 && gyroZ[i - 1] > 0 !== g > 0) lastCross = i;
    let newSign;
    if (g >= thr) newSign = 1;
    else if (g <= -thr) newSign = -1;
    else continue;
    if (newSign !== curSign) {
      if (curSign !== 0) boundaries.push(lastCross);
      curSign = newSign;
    }
  }

  let idx = 0;
  for (let k = 0; k < boundaries.length - 1; k++) {
    const iStart = boundaries[k];
    const iEnd = boundaries[k + 1];
    if (iEnd - iStart < 2) continue;
    const startT = t[iStart];
    const endT = t[iEnd];
    if (endT - startT < minTurnDuration) continue;

    const segG = gyroZ.slice(iStart, iEnd + 1);
    let absSum = 0;
    let sum = 0;
    for (const g of segG) { absSum += Math.abs(g); sum += g; }
    if (absSum / segG.length < 0.5 * thr) continue; // szum między pojedynczymi skokami

    const [score, maxLat, maxEdge] = scoreTurn(t.slice(iStart, iEnd + 1), accelX.slice(iStart, iEnd + 1));
    turns.push({
      index: idx++, startT, endT, direction: sum >= 0 ? "right" : "left",
      score, maxLateralAccel: maxLat, maxEdgeAngle: maxEdge,
    });
  }
  return turns;
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

export function sessionSummary(turns) {
  if (!turns.length) {
    return { turnCount: 0, avgScore: 0, leftCount: 0, rightCount: 0, avgDuration: 0, maxLateralAccel: 0 };
  }
  const durs = turns.map((tu) => tu.endT - tu.startT);
  return {
    turnCount: turns.length,
    avgScore: pyRound(mean(turns.map((tu) => tu.score)), 1),
    leftCount: turns.filter((tu) => tu.direction === "left").length,
    rightCount: turns.filter((tu) => tu.direction === "right").length,
    avgDuration: pyRound(mean(durs), 2),
    maxLateralAccel: pyRound(Math.max(...turns.map((tu) => tu.maxLateralAccel)), 2),
  };
}

export function computeRhythm(turns) {
  if (turns.length < 2) return { cadencePerMin: 0, rhythmConsistency: 0 };
  const iv = [];
  for (let i = 0; i < turns.length - 1; i++) iv.push(turns[i + 1].startT - turns[i].startT);
  const m = mean(iv);
  const cadence = m > 0 ? 60 / m : 0;
  const std = Math.sqrt(mean(iv.map((x) => (x - m) ** 2)));
  const consistency = m > 0 ? Math.max(0, 100 - (std / m) * 100) : 0;
  return { cadencePerMin: pyRound(cadence, 1), rhythmConsistency: pyRound(Math.min(100, consistency), 0) };
}

export function computeSymmetry(turns) {
  const left = turns.filter((t) => t.direction === "left").map((t) => t.score);
  const right = turns.filter((t) => t.direction === "right").map((t) => t.score);
  if (!left.length || !right.length) return 100;
  const diff = Math.abs(mean(left) - mean(right));
  return pyRound(Math.max(0, 100 - diff * 2), 0);
}

export function computePitchDeg(ay, az) {
  if (!ay.length) return 0;
  return pyRound(mean(ay.map((y, i) => (Math.atan2(y, az[i]) * 180) / Math.PI)), 1);
}

export function computeIntensity(ax, ay, az) {
  if (!ax.length) return 0;
  const sq = ax.map((x, i) => x * x + ay[i] * ay[i] + (az[i] - G) ** 2);
  const rms = Math.sqrt(mean(sq));
  return pyRound(Math.min(100, rms * 25), 0);
}

export function computeVibration(az) {
  if (az.length < 5) return 0;
  const f = movingAverage(az, 5);
  const noise = mean(az.map((a, i) => Math.abs(a - f[i])));
  return pyRound(Math.min(100, noise * 40), 0);
}

export function classifyStyle(avgScore, intensity, vibration) {
  if (avgScore >= 75 && vibration < 35) return "Zrównoważony";
  if (intensity >= 65) return "Dynamiczny";
  if (avgScore < 50 || vibration >= 55) return "Niestabilny";
  return "Zachowawczy";
}

export function computeTempo(turns, discipline = null) {
  const d = getDiscipline(discipline);
  if (!turns.length || !d.periodRange) return 100;
  return pyRound(mean(turns.map((tu) => tempoScore(tu.endT - tu.startT, d))), 0);
}

/** 95. percentyl |gy| (wygładzone) [°/s]: jak szybko narty przechodzą z krawędzi na krawędź. */
export function computeEdgeChangeRate(gy, window = 5) {
  if (!gy || gy.length < 5) return 0;
  const mags = movingAverage(gy, window).map(Math.abs).sort((a, b) => a - b);
  return pyRound(mags[Math.min(mags.length - 1, Math.trunc(0.95 * mags.length))], 0);
}

export function computeSkiPerformIndex(a, discipline = null) {
  const d = getDiscipline(discipline ?? a.discipline);
  const balance = a.stabilityPct ?? 0;
  const edge = Math.min(100, ((a.avgEdgeAngle ?? 0) / d.edgeRefDeg) * 100);
  const shape = a.fluencyPct ?? 0;
  const rhythm = a.rhythmPctTotal ?? a.rhythmConsistency ?? 0;
  const [wb, we, ws, wr] = d.weights;
  const composite = balance * wb + edge * we + shape * ws + rhythm * wr;
  return {
    ssi: pyRound(70 + composite * 0.9, 0),
    balancePct: pyRound(balance, 0), edgePct: pyRound(edge, 0),
    turnShapePct: pyRound(shape, 0), rhythmPct: pyRound(rhythm, 0),
  };
}

export function fullSessionAnalysis(t, ax, ay, az, gyroZ, turns, gy = null, discipline = null) {
  const d = getDiscipline(discipline);
  const base = sessionSummary(turns);
  const rhythm = computeRhythm(turns);
  const vibration = computeVibration(az);
  const intensity = computeIntensity(ax, ay, az);
  const avgEdgeAngle = turns.length ? pyRound(mean(turns.map((tu) => tu.maxEdgeAngle)), 1) : 0;
  const tempo = computeTempo(turns, d);
  const result = {
    ...base,
    cadencePerMin: rhythm.cadencePerMin,
    rhythmConsistency: rhythm.rhythmConsistency,
    symmetry: computeSymmetry(turns),
    pitchDeg: computePitchDeg(ay, az),
    intensity, vibration, avgEdgeAngle,
    styleLabel: classifyStyle(base.avgScore, intensity, vibration),
    fluencyPct: base.avgScore,
    stabilityPct: pyRound(Math.max(0, 100 - vibration), 0),
    durationS: t.length ? pyRound(t[t.length - 1] - t[0], 1) : 0,
    discipline: d.key,
    tempoPct: tempo,
    edgeChangeDps: computeEdgeChangeRate(gy),
    rhythmPctTotal: pyRound((1 - d.tempoWeight) * rhythm.rhythmConsistency + d.tempoWeight * tempo, 0),
  };
  return { ...result, ...computeSkiPerformIndex(result, d) };
}

// ---------------------------------------------------------------- przechył z grawitacji, obrót, metryki skrętu
/** Kąt przechylenia [°] z pełnego wektora grawitacji: atan2(boczne, √(przód² + pion²)); działa do 90°. */
export function tiltAngleDeg(ax, ay, az) {
  return (Math.atan2(ax, Math.hypot(ay, az)) * 180) / Math.PI;
}

function searchLeft(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function searchRight(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }

/**
 * Uzupełnia skręty o wartości z pełnych danych: maks. przechył (wygładzony 0,2 s) i wychylenie wg żyroskopu ½∫|gy|dt
 * (0→szczyt→0 = 2×szczyt). Modyfikuje skręty w miejscu.
 */
export function refineTurns(turns, t, ax, ay, az, gy) {
  if (!turns.length || t.length < 3) return turns;
  const sax = smooth(ax, t, 0.2), say = smooth(ay, t, 0.2), saz = smooth(az, t, 0.2);
  const edge = sax.map((x, i) => Math.abs(tiltAngleDeg(x, say[i], saz[i])));
  for (const tu of turns) {
    const i0 = searchLeft(t, tu.startT), i1 = searchRight(t, tu.endT);
    if (i1 - i0 < 2) continue;
    let mx = 0, area = 0;
    for (let i = i0; i < i1; i++) {
      if (edge[i] > mx) mx = edge[i];
      if (i > i0) area += ((Math.abs(gy[i]) + Math.abs(gy[i - 1])) / 2) * (t[i] - t[i - 1]);
    }
    tu.maxEdgeAngle = pyRound(mx, 1);
    tu.rotationDeg = pyRound(area / 2, 1);
  }
  return turns;
}

/** Szczegóły każdego skrętu: duration, edge, rotation, axPeak, rollPeak [°/s], jerkRms [m/s³], pitch [°]. */
export function turnMetrics(turns, t, ax, ay, az, gy) {
  return turns.map((tu) => {
    const m = { duration: tu.endT - tu.startT, edge: tu.maxEdgeAngle, rotation: tu.rotationDeg ?? 0, axPeak: 0, rollPeak: 0, jerkRms: 0, pitch: 0 };
    const i0 = searchLeft(t, tu.startT), i1 = searchRight(t, tu.endT);
    if (i1 - i0 >= 3) {
      let axp = 0, rp = 0, jq = 0, pitch = 0;
      for (let i = i0; i < i1; i++) {
        axp = Math.max(axp, Math.abs(ax[i])); rp = Math.max(rp, Math.abs(gy[i]));
        pitch += (Math.atan2(ay[i], az[i]) * 180) / Math.PI;
        if (i > i0) jq += ((ax[i] - ax[i - 1]) / Math.max(t[i] - t[i - 1], 1e-6)) ** 2;
      }
      m.axPeak = axp; m.rollPeak = rp; m.jerkRms = Math.sqrt(jq / (i1 - i0 - 1)); m.pitch = pitch / (i1 - i0);
    }
    return m;
  });
}

/**
 * Pełna analiza z surowych próbek (po kalibracji i mapowaniu osi). Skręt = okres na jednej krawędzi, wykrywany z kąta
 * przechylenia (kierunek L/P ze znaku przechylenia, + = w prawo), więc nie zależy od znaku osi żyroskopu.
 */
export function analyzeSamples(s, discipline = null) {
  const d = getDiscipline(discipline);
  const accF = movingAverage(s.ax, 5);
  const gyrF = movingAverage(s.gz, 5);
  const sax = smooth(s.ax, s.t, 0.2), say = smooth(s.ay, s.t, 0.2), saz = smooth(s.az, s.t, 0.2);
  const tilt = sax.map((x, i) => tiltAngleDeg(x, say[i], saz[i]));
  const turns = detectTurns(s.t, tilt, accF, 0.5, 15, d, d.tiltMinDeg ?? TILT_MIN_DEG);
  refineTurns(turns, s.t, s.ax, s.ay, s.az, s.gy);
  return { turns, analysis: fullSessionAnalysis(s.t, s.ax, s.ay, s.az, gyrF, turns, s.gy, d) };
}

// ---------------------------------------------------------------- jeden tryb: automatyczne rozpoznanie stylu
const median = (a) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// Progi rozpoznawania (heurystyka do dostrojenia na prawdziwych przejazdach).
export const STYLE_RULES = { shortTurnS: 1.4, longTurnS: 2.8, gsEdgeDeg: 28, mogulsEdgeDeg: 22, mogulsVibration: 35, minTurns: 4 };

/**
 * Rozpoznaje styl z cech zjazdu: mediana czasu skrętu, średni maks. kąt krawędzi i poziom drgań.
 * Muldy = krótkie skręty + małe kąty + dużo drgań; SL = krótkie skręty; GS = długie łuki z dużym kątem; reszta = Carving.
 */
export function detectStyle({ turnCount, medianTurnS, avgEdgeDeg, vibration }) {
  const R = STYLE_RULES, f1 = (v) => v.toFixed(1).replace(".", ",");
  const facts = `mediana skrętu ${f1(medianTurnS)} s, średni kąt ${f1(avgEdgeDeg)}°, drgania ${Math.round(vibration)}/100`;
  if (turnCount < R.minTurns) return { key: "carving", confidence: "niska", reason: `Za mało skrętów (${turnCount}), żeby rozpoznać styl: przyjęto Carving.`, facts };
  let key, reason, margin;
  if (medianTurnS < R.shortTurnS && avgEdgeDeg < R.mogulsEdgeDeg && vibration >= R.mogulsVibration) {
    key = "moguls"; reason = "Krótkie skręty, małe kąty krawędzi i dużo drgań (uderzenia o muldy).";
    margin = Math.min((R.shortTurnS - medianTurnS) / 0.3, (R.mogulsEdgeDeg - avgEdgeDeg) / 5, (vibration - R.mogulsVibration) / 10);
  } else if (medianTurnS < R.shortTurnS) {
    key = "sl"; reason = `Krótkie skręty (poniżej ${f1(R.shortTurnS)} s), jak w slalomie.`;
    margin = (R.shortTurnS - medianTurnS) / 0.3;
  } else if (medianTurnS <= R.longTurnS && avgEdgeDeg >= R.gsEdgeDeg) {
    key = "gs"; reason = `Długie łuki (${f1(R.shortTurnS)}–${f1(R.longTurnS)} s) z dużym kątem krawędzi, jak w gigancie.`;
    margin = Math.min((medianTurnS - R.shortTurnS) / 0.3, (avgEdgeDeg - R.gsEdgeDeg) / 5);
  } else {
    key = "carving"; reason = medianTurnS > R.longTurnS ? "Bardzo długie, swobodne łuki." : "Średnie i długie łuki z umiarkowanym kątem krawędzi.";
    margin = medianTurnS > R.longTurnS ? (medianTurnS - R.longTurnS) / 0.5 : Math.min((medianTurnS - R.shortTurnS) / 0.3, (R.gsEdgeDeg - avgEdgeDeg) / 5);
  }
  const confidence = turnCount < 8 || margin < 0.5 ? "niska" : margin < 1.5 ? "średnia" : "wysoka";
  return { key, confidence, reason, facts };
}

/**
 * Analiza w jednym trybie: (1) wykrycie skrętów progiem łapiącym wszystkie style, (2) rozpoznanie stylu,
 * (3) ostateczne skręty i oceny z profilem rozpoznanego stylu. forcedKey = ręcznie wybrany styl (bez rozpoznawania).
 */
export function analyzeAuto(s, forcedKey = null) {
  const accF = movingAverage(s.ax, 5);
  const sax = smooth(s.ax, s.t, 0.2), say = smooth(s.ay, s.t, 0.2), saz = smooth(s.az, s.t, 0.2);
  const tilt = sax.map((x, i) => tiltAngleDeg(x, say[i], saz[i]));
  const rough = detectTurns(s.t, tilt, accF, AUTO_DETECT.minTurnDuration, 15, null, AUTO_DETECT.tiltMinDeg);
  refineTurns(rough, s.t, s.ax, s.ay, s.az, s.gy);
  const features = {
    turnCount: rough.length,
    medianTurnS: median(rough.map((t) => t.endT - t.startT)),
    avgEdgeDeg: rough.length ? mean(rough.map((t) => t.maxEdgeAngle)) : 0,
    vibration: computeVibration(s.az),
  };
  const auto = detectStyle(features);
  const key = forcedKey && DISCIPLINES[forcedKey] ? forcedKey : auto.key;
  const { turns, analysis } = analyzeSamples(s, key);
  analysis.detected = { ...auto, auto: !forcedKey || forcedKey === auto.key, chosen: key, features: {
    turnCount: features.turnCount, medianTurnS: pyRound(features.medianTurnS, 2), avgEdgeDeg: pyRound(features.avgEdgeDeg, 1), vibration: features.vibration } };
  return { turns, analysis };
}
