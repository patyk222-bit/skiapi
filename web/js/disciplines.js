// disciplines.js — profile stylów jazdy Carving / GS / SL / Muldy (wartości są heurystykami do dostrojenia).
// Aplikacja nie pyta o styl przed jazdą: jeden tryb wykrywa wszystkie skręty (AUTO_DETECT), a styl rozpoznaje się
// po zjeździe (analysis.js → detectStyle) i to jego profil ustala progi oceny (tempo, odniesienie krawędzi, wagi SPI).

export const CARVING = {
  key: "carving", name: "Carving",
  description: "Czyste, cięte skręty na krawędziach. Bez narzuconego tempa: liczy się płynność i kąt krawędzi.",
  tiltMinDeg: 10.0, minTurnDuration: 0.5, minPeakDps: 15.0, periodRange: null, tempoWeight: 0.0, edgeRefDeg: 25.0,
  weights: [0.25, 0.25, 0.30, 0.20],
};
export const GS = {
  key: "gs", name: "GS (gigant)",
  description: "Długie, szybkie łuki (ok. 1,4–2,8 s na skręt). Większy nacisk na kąt krawędzi i czysty łuk.",
  tiltMinDeg: 10.0, minTurnDuration: 0.6, minPeakDps: 15.0, periodRange: [1.4, 2.8], tempoWeight: 0.3, edgeRefDeg: 35.0,
  weights: [0.20, 0.30, 0.30, 0.20],
};
export const SL = {
  key: "sl", name: "SL (slalom)",
  description: "Krótkie, szybkie skręty (ok. 0,7–1,4 s na skręt). Największą wagę ma rytm i szybka zmiana krawędzi.",
  tiltMinDeg: 10.0, minTurnDuration: 0.3, minPeakDps: 20.0, periodRange: [0.7, 1.4], tempoWeight: 0.4, edgeRefDeg: 30.0,
  weights: [0.20, 0.20, 0.25, 0.35],
};

export const MOGULS = {
  key: "moguls", name: "Muldy",
  description: "Krótkie skręty w linii spadu po rozjeżdżonej trasie (ok. 0,5–1,2 s). Mniejsze kąty krawędzi, dużo drgań i uderzeń; nacisk na rytm i balans.",
  tiltMinDeg: 7.0, minTurnDuration: 0.35, minPeakDps: 15.0, periodRange: [0.5, 1.2], tempoWeight: 0.4, edgeRefDeg: 20.0,
  weights: [0.30, 0.15, 0.20, 0.35],
};

/** Jeden wyjściowy tryb wykrywania: łapie także krótkie i płytkie skręty, żeby było z czego rozpoznać styl. */
export const AUTO_DETECT = { tiltMinDeg: 8.0, minTurnDuration: 0.3 };

export const DISCIPLINES = { carving: CARVING, gs: GS, sl: SL, moguls: MOGULS };
export const DEFAULT_DISCIPLINE = "carving";

/** Profil po kluczu; dla nieznanej wartości (np. stary zapis) zwraca Carving. */
export function getDiscipline(key) {
  if (key && typeof key === "object" && key.key) return key;
  return DISCIPLINES[String(key ?? "").toLowerCase()] ?? CARVING;
}

/** Dopasowanie czasu jednego skrętu do dyscypliny, 0-100 (carving: zawsze 100). */
export function tempoScore(durationS, disc) {
  if (!disc.periodRange) return 100;
  const [lo, hi] = disc.periodRange;
  let rel;
  if (durationS < lo) rel = (lo - durationS) / lo;
  else if (durationS > hi) rel = (durationS - hi) / hi;
  else return 100;
  return Math.max(0, 100 * (1 - rel / 0.5));
}
