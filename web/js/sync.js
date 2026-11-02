// sync.js — wyrównanie czasu dwóch czujników (lewa/prawa noga). Każde ESP32 liczy własne milisekundy od startu,
// więc dla każdej próbki zapisujemy też czas odbioru w telefonie (rx). Opóźnienie BLE jest >= 0, a jego najmniejsze
// wartości odpowiadają „prawdziwemu” przesunięciu zegara: offset = niski percentyl (rx − t).

/** Przesunięcie zegara urządzenia względem zegara telefonu [s] i rozrzut opóźnień (mediana − offset) [s]. */
export function estimateOffset(t, rx, pct = 0.01) {
  const n = Math.min(t.length, rx.length);
  if (n < 10) throw new Error("Za mało próbek do synchronizacji czasu.");
  const d = new Array(n);
  for (let i = 0; i < n; i++) d[i] = rx[i] - t[i];
  d.sort((a, b) => a - b);
  const offset = d[Math.floor(pct * (n - 1))];
  return { offset, jitter: d[n >> 1] - offset };
}

/** Liniowa interpolacja kolumn `src` (czas src.t rosnący) na osi czasu `tNew`; poza zakresem trzyma wartość brzegową. */
export function resampleTo(src, tNew, shift = 0, cols = ["ax", "ay", "az", "gx", "gy", "gz"]) {
  const out = { t: tNew.slice() };
  for (const c of cols) out[c] = new Array(tNew.length);
  const n = src.t.length;
  let j = 0;
  for (let i = 0; i < tNew.length; i++) {
    const x = tNew[i];                              // czas wspólny; w osi źródła: x − shift
    const xs = x - shift;
    while (j + 1 < n - 1 && src.t[j + 1] <= xs) j++;
    const t0 = src.t[j], t1 = src.t[Math.min(j + 1, n - 1)];
    const w = t1 > t0 ? Math.max(0, Math.min(1, (xs - t0) / (t1 - t0))) : 0;
    for (const c of cols) out[c][i] = src[c][j] + (src[c][Math.min(j + 1, n - 1)] - src[c][j]) * w;
  }
  return out;
}

/**
 * a, b: {t, rx, ax..gz} (t = czas urządzenia). Oś wspólna = czas urządzenia A (więc GPS i analiza A bez zmian).
 * Zwraca { a: próbki A bez rx, b: próbki B na osi A, sync: { offsetMs, jitterAMs, jitterBMs } }.
 */
export function alignLegs(a, b) {
  const ea = estimateOffset(a.t, a.rx), eb = estimateOffset(b.t, b.rx);
  const shift = eb.offset - ea.offset;               // t_B + shift = czas wspólny
  const strip = ({ rx, ...rest }) => rest;
  const sa = strip(a);
  return {
    a: sa,
    b: resampleTo(strip(b), sa.t, shift),
    sync: { offsetMs: Math.round(shift * 1000), jitterAMs: Math.round(ea.jitter * 1000), jitterBMs: Math.round(eb.jitter * 1000) },
  };
}
