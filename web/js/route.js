// route.js — rzut z góry: nitka jazdy z GPS telefonu (metry od startu, północ u góry), pokolorowana prędkością,
// kątem krawędzi albo kierunkiem skrętu. Odpowiednik route.py z aplikacji desktopowej. Rysowanie na <canvas>.
import { interpAt } from "./gps.js";
import { COLORS } from "./charts.js";

const M_LAT = 110540, M_LON = 111320;
const finite = Number.isFinite;

/** rec: zapisany zjazd ({samples, gps, startEpoch, turns}); edge: kąt krawędzi na próbkę (opcjonalnie). Zwraca null bez śladu GPS. */
export function buildRoute(rec, edge = null, maxPoints = 1500) {
  const g = rec?.gps;
  if (!g || rec.startEpoch === null || rec.startEpoch === undefined) return null;
  const t = rec.samples.t, n = t.length, ids = [];
  const lat = new Array(n), lon = new Array(n), speed = new Array(n);
  for (let i = 0; i < n; i++) {
    const e = rec.startEpoch + t[i];
    const la = interpAt(g, "lat", e), lo = interpAt(g, "lon", e), sp = interpAt(g, "speed", e);
    lat[i] = la; lon[i] = lo; speed[i] = sp === null ? NaN : sp * 3.6;
    if (la !== null && lo !== null) ids.push(i);
  }
  if (ids.length < 2) return null;
  const idx = ids.length > maxPoints ? Array.from({ length: maxPoints }, (_, k) => ids[Math.round((k * (ids.length - 1)) / (maxPoints - 1))]) : ids;
  const lat0 = lat[idx[0]], lon0 = lon[idx[0]];
  const cos0 = Math.cos((idx.reduce((a, i) => a + lat[i], 0) / idx.length * Math.PI) / 180);
  const x = idx.map((i) => (lon[i] - lon0) * cos0 * M_LON), y = idx.map((i) => (lat[i] - lat0) * M_LAT);
  let dist = 0;
  const cum = [0];
  for (let k = 1; k < x.length; k++) { dist += Math.hypot(x[k] - x[k - 1], y[k] - y[k - 1]); cum.push(dist); }
  const tt = idx.map((i) => t[i]);
  const turnNo = tt.map((ti) => { const k = (rec.turns ?? []).findIndex((u) => ti >= u.startT && ti <= u.endT); return k + 1; });   // 0 = poza skrętem
  const turn = tt.map((ti, i) => (turnNo[i] ? (rec.turns[turnNo[i] - 1].direction === "left" ? -1 : 1) : 0));
  const marks = [];
  for (const [k, tu] of (rec.turns ?? []).entries()) {
    let j = tt.findIndex((v) => v >= tu.startT);
    if (j >= 0) marks.push({ n: k + 1, x: x[j], y: y[j], direction: tu.direction });
  }
  const sp = idx.map((i) => speed[i]), alts = g.alt?.filter((v) => v !== null) ?? [];
  return {
    x, y, t: tt, distM: dist, cum, turnNo, speed: sp, edge: edge ? idx.map((i) => edge[i]) : null, turn, marks,
    maxKmh: sp.some(finite) ? Math.max(...sp.filter(finite)) : null,
    dropM: alts.length > 1 ? Math.max(...alts) - Math.min(...alts) : null,
  };
}

function colorFor(mode, r, k) {
  if (mode === "turn") return { "-1": "#38bdf8", "0": "#475569", "1": "#fb923c" }[String(r.turn[k])];
  if (mode === "edge") {
    const e = r.edge?.[k]; if (!finite(e)) return "#475569";
    const lim = Math.max(5, ...r.edge.filter(finite).map(Math.abs)), v = Math.max(-1, Math.min(1, e / lim));
    return v < 0 ? `hsl(205,85%,${70 - 25 * -v}%)` : `hsl(25,90%,${70 - 22 * v}%)`;     // lewo niebieski, prawo pomarańczowy
  }
  const sp = r.speed.filter(finite); if (!sp.length || !finite(r.speed[k])) return "#475569";
  const lo = Math.min(...sp), hi = Math.max(...sp), v = hi > lo ? (r.speed[k] - lo) / (hi - lo) : 0;
  return `hsl(${240 - 240 * v},80%,55%)`;                                                  // niebieski wolno → czerwony szybko
}

/** Rysuje nitkę na canvasie. mode: "speed" | "edge" | "turn". */
export function drawRoute(canvas, r, { mode = "speed", numbers = true, selected = -1 } = {}) {
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  if (!r) { ctx.fillStyle = COLORS.muted; ctx.font = "13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText("Brak śladu GPS", w / 2, h / 2); return null; }
  const m = 26, minX = Math.min(...r.x), maxX = Math.max(...r.x), minY = Math.min(...r.y), maxY = Math.max(...r.y);
  const sc = Math.min((w - 2 * m) / Math.max(maxX - minX, 1), (h - 2 * m) / Math.max(maxY - minY, 1));
  const ox = (w - (maxX - minX) * sc) / 2, oy = (h - (maxY - minY) * sc) / 2;
  const X = (v) => ox + (v - minX) * sc, Y = (v) => h - oy - (v - minY) * sc;
  ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (let k = 1; k < r.x.length; k++) {
    ctx.strokeStyle = colorFor(mode, r, k);
    ctx.beginPath(); ctx.moveTo(X(r.x[k - 1]), Y(r.y[k - 1])); ctx.lineTo(X(r.x[k]), Y(r.y[k])); ctx.stroke();
  }
  if (numbers) {
    ctx.fillStyle = "#e6edf5"; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "left";
    const step = Math.max(1, Math.floor(r.marks.length / 18));
    for (let i = 0; i < r.marks.length; i += step) ctx.fillText(String(r.marks[i].n), X(r.marks[i].x) + 5, Y(r.marks[i].y) - 5);
  }
  const dot = (px, py, color, shape) => { ctx.fillStyle = color; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath();
    if (shape === "sq") ctx.rect(px - 6, py - 6, 12, 12); else ctx.arc(px, py, 6.5, 0, 6.3); ctx.fill(); ctx.stroke(); };
  const last = r.x.length - 1;
  dot(X(r.x[0]), Y(r.y[0]), "#34d399", "o"); dot(X(r.x[last]), Y(r.y[last]), "#f87171", "sq");
  ctx.font = "700 10px system-ui, sans-serif"; ctx.fillStyle = "#34d399"; ctx.fillText("START", X(r.x[0]) + 10, Y(r.y[0]) - 6);
  ctx.fillStyle = "#f87171"; ctx.fillText("META", X(r.x[last]) + 10, Y(r.y[last]) + 14);
  // skala (okrągła liczba metrów) i północ
  const nice = [10, 20, 50, 100, 200, 500, 1000].filter((v) => v * sc < w * 0.4).pop() ?? 10;
  ctx.strokeStyle = COLORS.muted; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(12, h - 14); ctx.lineTo(12 + nice * sc, h - 14); ctx.stroke();
  ctx.fillStyle = COLORS.muted; ctx.font = "10px system-ui, sans-serif"; ctx.fillText(`${nice} m`, 12, h - 20);
  ctx.textAlign = "right"; ctx.font = "700 12px system-ui, sans-serif"; ctx.fillText("N ↑", w - 10, 18);
  if (selected >= 0 && selected < r.x.length) {       // zaznaczony punkt: pierścień i celownik
    const sx = X(r.x[selected]), sy = Y(r.y[selected]);
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke();
    ctx.strokeStyle = "#fff"; ctx.fillStyle = "rgba(0,0,0,.4)"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(sx, sy, 9, 0, 6.3); ctx.fill(); ctx.stroke();
  }
  return { pts: r.x.map((v, i) => ({ x: X(v), y: Y(r.y[i]) })) };
}

/** Indeks punktu trasy najbliższego dotknięciu (współrzędne w pikselach canvasa); null, gdy dalej niż maxDist. */
export function nearestPoint(layout, px, py, maxDist = 40) {
  if (!layout) return null;
  let best = -1, bd = Infinity;
  layout.pts.forEach((p, i) => { const d = Math.hypot(p.x - px, p.y - py); if (d < bd) { bd = d; best = i; } });
  return best >= 0 && bd <= maxDist ? best : null;
}
