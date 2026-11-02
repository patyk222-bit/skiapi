// disciplines.js — profile dyscyplin Carving / GS / SL (odpowiednik disciplines.py; wartości są heurystykami do dostrojenia).

export const CARVING = {
  key: "carving", name: "Carving",
  description: "Czyste, cięte skręty na krawędziach. Bez narzuconego tempa: liczy się płynność i kąt krawędzi.",
  minTurnDuration: 0.5, minPeakDps: 15.0, periodRange: null, tempoWeight: 0.0, edgeRefDeg: 25.0,
  weights: [0.25, 0.25, 0.30, 0.20],
};
export const GS = {
  key: "gs", name: "GS (gigant)",
  description: "Długie, szybkie łuki (ok. 1,4–2,8 s na skręt). Większy nacisk na kąt krawędzi i czysty łuk.",
  minTurnDuration: 0.6, minPeakDps: 15.0, periodRange: [1.4, 2.8], tempoWeight: 0.3, edgeRefDeg: 35.0,
  weights: [0.20, 0.30, 0.30, 0.20],
};
export const SL = {
  key: "sl", name: "SL (slalom)",
  description: "Krótkie, szybkie skręty (ok. 0,7–1,4 s na skręt). Największą wagę ma rytm i szybka zmiana krawędzi.",
  minTurnDuration: 0.3, minPeakDps: 20.0, periodRange: [0.7, 1.4], tempoWeight: 0.4, edgeRefDeg: 30.0,
  weights: [0.20, 0.20, 0.25, 0.35],
};

export const DISCIPLINES = { carving: CARVING, gs: GS, sl: SL };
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
