// live.js — podgląd na żywo jednej nogi (odpowiednik live_panel.py z aplikacji desktopowej): kąt krawędzi, przeciążenie,
// przyspieszenie boczne, pitch, prędkość obrotu, maks. kąt z ostatnich sekund oraz podstawowe dane sesji (częstotliwość, próbki).
// Próbki trafiają tu już po kalibracji (osie aplikacji: X = bok, Y = przód, Z = pion). Czysta logika, bez DOM.

export const G = 9.81;
export const GAP_TOLERANCE_DEG = 3, GAP_WARN_DEG = 6;
const EMA_ANGLE = 0.25, EMA_LOAD = 0.2, WINDOW_S = 8, RATE_WINDOW_S = 2;

export class LiveStats {
  constructor() { this.reset(); }
  reset() {
    this.n = 0; this.edge = null; this.load = null; this.last = null;
    this.maxEdge = 0; this.maxLoad = 0;
    this.win = [];            // [{t, edge}] z ostatnich WINDOW_S sekund (do „maks. kąta z 8 s”)
    this.rx = [];             // czasy odbioru (s) z ostatnich RATE_WINDOW_S sekund: do częstotliwości
  }
  /** t: czas próbki [s]; rxS: czas odbioru w telefonie [s]. */
  feed(t, ax, ay, az, gz = 0, rxS = t) {
    const edge = (Math.atan2(ax, Math.hypot(ay, az)) * 180) / Math.PI;
    const load = Math.hypot(ax, ay, az) / G;
    this.edge = this.edge === null ? edge : this.edge + EMA_ANGLE * (edge - this.edge);
    this.load = this.load === null ? load : this.load + EMA_LOAD * (load - this.load);
    this.n++;
    this.maxEdge = Math.max(this.maxEdge, Math.abs(this.edge));
    this.maxLoad = Math.max(this.maxLoad, load);
    this.win.push({ t, edge: this.edge });
    while (this.win.length && this.win[0].t < t - WINDOW_S) this.win.shift();
    this.rx.push(rxS);
    while (this.rx.length && this.rx[0] < rxS - RATE_WINDOW_S) this.rx.shift();
    this.last = { t, edge: this.edge, load: this.load, lat: ax, pitch: (Math.atan2(ay, az) * 180) / Math.PI, rate: gz };
  }
  windowMaxAngle() { return this.win.length ? Math.max(...this.win.map((p) => Math.abs(p.edge))) : null; }
  rateHz() {
    if (this.rx.length < 2) return 0;
    const span = this.rx[this.rx.length - 1] - this.rx[0];
    return span > 0 ? (this.rx.length - 1) / span : 0;
  }
}

/** Ostrzeżenie o przeciwnych przechyłach dopiero przy wyraźnych kątach (na postoju kilka stopni to tylko ułożenie nóg). */
export const OPPOSITE_WARN_DEG = 8;

/** Opis różnicy kątów obu nart: tekst i kolor (green ≤ 3°, amber ≤ 6°, red powyżej; przeciwne znaki = ostrzeżenie). */
export function angleGap(left, right) {
  if (left == null || right == null) return { text: "Różnica kątów nart: po połączeniu obu czujników", level: "muted" };
  const d = Math.abs(left - right);
  if (left * right < 0 && Math.min(Math.abs(left), Math.abs(right)) > OPPOSITE_WARN_DEG)
    return { text: `⚠ Narty przechylone w przeciwne strony (L ${left.toFixed(1)}°, P ${right.toFixed(1)}°): zrób „Kalibrację montażu”`, level: "red" };
  const level = d <= GAP_TOLERANCE_DEG ? "green" : d <= GAP_WARN_DEG ? "amber" : "red";
  return { text: `Różnica kątów nart: ${d.toFixed(1)}° (L ${left.toFixed(1)}°, P ${right.toFixed(1)}°)`, level, diff: d };
}
