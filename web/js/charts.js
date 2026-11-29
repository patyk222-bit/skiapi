// charts.js — lekkie wykresy na <canvas> (bez bibliotek): wykres na żywo i wykres sesji ze skrętami.

export const COLORS = {
  bg: "#121820", grid: "#1f2733", text: "#c7cdd6", muted: "#8b96a5",
  cyan: "#38bdf8", violet: "#a78bfa", green: "#34d399", amber: "#fbbf24", red: "#f87171",
};

function fit(canvas) {
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function niceRange(lo, hi, minSpan) {
  let span = Math.max(hi - lo, minSpan);
  const mid = (hi + lo) / 2;
  span *= 1.15;
  return [mid - span / 2, mid + span / 2];
}

function drawPanel(ctx, box, title, unit, xs, ys, x0, x1, [lo, hi], color, shading = []) {
  const { x, y, w, h } = box;
  ctx.fillStyle = COLORS.text; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(title, x + w / 2, y - 10);
  ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1; ctx.fillStyle = COLORS.muted; ctx.font = "10px system-ui, sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {                        // poziome linie siatki + opisy osi Y
    const v = lo + ((hi - lo) * i) / 4, py = y + h - (h * i) / 4;
    ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x + w, py); ctx.stroke();
    ctx.fillText(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1), x - 4, py + 3);
  }
  ctx.textAlign = "left"; ctx.fillText(unit, x - 30, y - 10);
  const sx = (t) => x + ((t - x0) / (x1 - x0)) * w, sy = (v) => y + h - ((v - lo) / (hi - lo)) * h;
  for (const s of shading) {                            // zaznaczone skręty
    ctx.fillStyle = s.color; ctx.fillRect(sx(s.from), y, Math.max(1, sx(s.to) - sx(s.from)), h);
  }
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (lo < 0 && hi > 0) { ctx.strokeStyle = "#2b3644"; ctx.beginPath(); ctx.moveTo(x, sy(0)); ctx.lineTo(x + w, sy(0)); ctx.stroke(); }
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.beginPath();
  let first = true;
  for (let i = 0; i < xs.length; i++) {
    const px = sx(xs[i]), py = sy(ys[i]);
    if (first) { ctx.moveTo(px, py); first = false; } else ctx.lineTo(px, py);
  }
  ctx.stroke(); ctx.restore();
}

function xLabels(ctx, box, x0, x1) {
  ctx.fillStyle = COLORS.muted; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center";
  const span = x1 - x0, step = span > 120 ? 30 : span > 40 ? 10 : span > 12 ? 2 : 1;
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) {
    const px = box.x + ((t - x0) / span) * box.w;
    ctx.fillText(String(Math.round(t)), px, box.y + box.h + 13);
  }
  ctx.fillText("Czas [s]", box.x + box.w / 2, box.y + box.h + 26);
}

/** Wykres na żywo: bufor pierścieniowy, okno 8 s, rysowanie najwyżej raz na klatkę. */
export class LiveChart {
  constructor(canvas, { windowS = 8, capacity = 1000 } = {}) {
    Object.assign(this, { canvas, windowS, capacity });
    this.t = new Float64Array(capacity); this.a = new Float64Array(capacity); this.g = new Float64Array(capacity);
    this.n = 0; this.dirty = true; this.raf = null; this.ranges = [[-3, 3], [-60, 60]];
  }
  push(t, accel, gyro) {
    if (this.n === this.capacity) {
      this.t.copyWithin(0, 1); this.a.copyWithin(0, 1); this.g.copyWithin(0, 1); this.n--;
    }
    this.t[this.n] = t; this.a[this.n] = accel; this.g[this.n] = gyro; this.n++;
    this.dirty = true;
  }
  reset() { this.n = 0; this.dirty = true; }
  start() {
    if (this.raf) return;
    const loop = () => { if (this.dirty) this.draw(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = null; }
  draw() {
    const f = fit(this.canvas); if (!f) return;
    this.dirty = false;
    const { ctx, w, h } = f;
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 36, r: 8 }, ph = (h - 78) / 2;
    const boxes = [{ x: pad.l, y: 26, w: w - pad.l - pad.r, h: ph }, { x: pad.l, y: 26 + ph + 36, w: w - pad.l - pad.r, h: ph }];
    const n = this.n, last = n ? this.t[n - 1] : 0, x0 = Math.max(0, last - this.windowS), x1 = x0 + this.windowS;
    let i0 = 0; while (i0 < n && this.t[i0] < x0) i0++;
    const xs = this.t.subarray(i0, n), as = this.a.subarray(i0, n), gs = this.g.subarray(i0, n);
    const rng = (arr, prev, minSpan) => {
      if (!arr.length) return prev;
      let lo = Infinity, hi = -Infinity; for (const v of arr) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const [a, b] = niceRange(lo, hi, minSpan);
      return [prev[0] + (a - prev[0]) * 0.3, prev[1] + (b - prev[1]) * 0.3];   // łagodne dopasowanie skali
    };
    this.ranges = [rng(as, this.ranges[0], 4), rng(gs, this.ranges[1], 60)];
    drawPanel(ctx, boxes[0], "Przyspieszenie boczne (oś X)", "m/s²", xs, as, x0, x1, this.ranges[0], COLORS.cyan);
    drawPanel(ctx, boxes[1], "Prędkość kątowa (oś Z)", "°/s", xs, gs, x0, x1, this.ranges[1], COLORS.violet);
    xLabels(ctx, boxes[1], x0, x1);
  }
}

/** Wykres zapisanej sesji ze skrętami (zielone = prawo, pomarańczowe = lewo). */
export function drawSessionChart(canvas, s, turns, maxPoints = 1500) {
  const f = fit(canvas); if (!f) return;
  const { ctx, w, h } = f;
  ctx.clearRect(0, 0, w, h);
  const n = s.t.length; if (!n) return;
  const step = Math.max(1, Math.floor(n / maxPoints));
  const xs = [], ax = [], gz = [];
  for (let i = 0; i < n; i += step) { xs.push(s.t[i]); ax.push(s.ax[i]); gz.push(s.gz[i]); }
  const ph = (h - 78) / 2, x = 36, bw = w - x - 8;
  const x0 = s.t[0], x1 = s.t[n - 1] || x0 + 1;
  const shade = turns.map((t) => ({ from: t.startT, to: t.endT, color: t.direction === "right" ? "rgba(52,211,153,.14)" : "rgba(251,191,36,.14)" }));
  const range = (arr, span) => { let lo = Math.min(...arr), hi = Math.max(...arr); return niceRange(lo, hi, span); };
  drawPanel(ctx, { x, y: 26, w: bw, h: ph }, "Przyspieszenie boczne (oś X)", "m/s²", xs, ax, x0, x1, range(ax, 4), COLORS.cyan, shade);
  const b2 = { x, y: 26 + ph + 36, w: bw, h: ph };
  drawPanel(ctx, b2, "Prędkość kątowa (oś Z)", "°/s", xs, gz, x0, x1, range(gz, 60), COLORS.violet, shade);
  xLabels(ctx, b2, x0, x1);
}

// ---------------------------------------------------------------- wykresy widoku wyników (jak na desktopie)
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Wiele serii na wspólnej osi czasu. opt: { t, series:[{values,color,decimals}], i0, i1, normalize, shading, cursorT, zeroLine }
 * Przy jednej serii (bez normalizacji) oś Y ma prawdziwe jednostki; przy kilku seriach każda jest skalowana do własnego zakresu.
 */
export function drawLines(canvas, opt) {
  const f = fit(canvas); if (!f) return null;
  const { ctx, w, h } = f;
  ctx.clearRect(0, 0, w, h);
  const { t, series } = opt;
  const n = t.length; if (!n) return null;
  const i0 = Math.max(0, opt.i0 ?? 0), i1 = Math.min(n - 1, opt.i1 ?? n - 1);
  const x0 = t[i0], x1 = Math.max(t[i1], x0 + 0.1);
  const box = { x: opt.noYLabels ? 8 : 38, y: 8, w: 0, h: h - 40 };
  box.w = w - box.x - 8;
  const single = series.length === 1 && !opt.normalize;
  const sx = (v) => box.x + ((v - x0) / (x1 - x0)) * box.w;
  for (const s of opt.shading ?? []) {
    if (s.to < x0 || s.from > x1) continue;
    ctx.fillStyle = s.color;
    const a = sx(Math.max(s.from, x0)), b = sx(Math.min(s.to, x1));
    ctx.fillRect(a, box.y, Math.max(1, b - a), box.h);
  }
  ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1; ctx.fillStyle = COLORS.muted; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "right";
  let rangeOf = null;
  if (single) {
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { const v = series[0].values[i]; if (finite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    rangeOf = niceRange(lo, hi, opt.minSpan ?? 1);
    if (opt.floorZero) rangeOf[0] = Math.min(0, rangeOf[0]);
  }
  for (let k = 0; k <= 4; k++) {
    const py = box.y + box.h - (box.h * k) / 4;
    ctx.beginPath(); ctx.moveTo(box.x, py); ctx.lineTo(box.x + box.w, py); ctx.stroke();
    if (single) { const v = rangeOf[0] + ((rangeOf[1] - rangeOf[0]) * k) / 4; ctx.fillText(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1), box.x - 4, py + 3); }
  }
  ctx.textAlign = "center";
  const span = x1 - x0, step = span > 300 ? 60 : span > 120 ? 30 : span > 40 ? 10 : span > 12 ? 2 : span > 4 ? 1 : 0.5;
  for (let tt = Math.ceil(x0 / step) * step; tt <= x1; tt += step) ctx.fillText(String(Math.round(tt * 10) / 10), sx(tt), box.y + box.h + 13);
  ctx.fillText("Czas [s]", box.x + box.w / 2, box.y + box.h + 27);
  const stride = Math.max(1, Math.floor((i1 - i0) / 1400));
  const ranges = [];
  ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  series.forEach((s) => {
    let lo, hi;
    if (single) [lo, hi] = rangeOf;
    else {
      lo = Infinity; hi = -Infinity;
      for (let i = i0; i <= i1; i++) { const v = s.values[i]; if (finite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
      [lo, hi] = niceRange(lo, hi, 1e-6);
    }
    ranges.push([lo, hi]);
    const sy = (v) => box.y + box.h - ((v - lo) / (hi - lo)) * box.h;
    if (single && lo < 0 && hi > 0) { ctx.strokeStyle = "#2b3644"; ctx.beginPath(); ctx.moveTo(box.x, sy(0)); ctx.lineTo(box.x + box.w, sy(0)); ctx.stroke(); }
    ctx.strokeStyle = s.color; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.beginPath();
    let pen = false;
    for (let i = i0; i <= i1; i += stride) {
      const v = s.values[i];
      if (!finite(v)) { pen = false; continue; }
      if (pen) ctx.lineTo(sx(t[i]), sy(v)); else { ctx.moveTo(sx(t[i]), sy(v)); pen = true; }
    }
    ctx.stroke();
  });
  ctx.restore();
  if (opt.cursorT !== null && opt.cursorT !== undefined && opt.cursorT >= x0 && opt.cursorT <= x1) {
    ctx.strokeStyle = "#e5e7eb"; ctx.lineWidth = 1; ctx.beginPath();
    ctx.moveTo(sx(opt.cursorT), box.y); ctx.lineTo(sx(opt.cursorT), box.y + box.h); ctx.stroke();
  }
  return { box, x0, x1 };
}

/** Histogram wartości (słupki co binW). */
export function drawHistogram(canvas, values, binW, color = COLORS.violet, unit = "°", selected = -1) {
  const f = fit(canvas); if (!f) return null;
  const { ctx, w, h } = f;
  ctx.clearRect(0, 0, w, h);
  if (!values.length) return null;
  const max = Math.max(...values), nb = Math.max(1, Math.ceil((max + 1e-9) / binW));
  const bins = new Array(nb).fill(0);
  values.forEach((v) => { bins[Math.min(nb - 1, Math.floor(v / binW))]++; });
  const top = Math.max(...bins) * 1.15, bx = 24, bw = w - bx - 8, by = 8, bh = h - 40, cw = bw / nb;
  ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = COLORS.muted;
  bins.forEach((c, i) => {
    const hh = (c / top) * bh;
    ctx.fillStyle = i === selected ? COLORS.green : color; ctx.fillRect(bx + i * cw + 2, by + bh - hh, Math.max(1, cw - 4), hh);
    if (i === selected) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.strokeRect(bx + i * cw + 2, by + bh - hh, Math.max(1, cw - 4), hh); }
    ctx.fillStyle = COLORS.text; if (c) ctx.fillText(String(c), bx + i * cw + cw / 2, by + bh - hh - 3);
    ctx.fillStyle = COLORS.muted; ctx.fillText(`${i * binW}`, bx + i * cw + cw / 2, by + bh + 13);
  });
  ctx.fillText(`Kąt krawędzi [${unit}]`, bx + bw / 2, by + bh + 27);
  return { bx, cw, nb, binW, bins };
}

/** Trend SPI między sesjami (punkty + linia, kolor kropki = dyscyplina). */
export function drawTrend(canvas, labels, values, colors = [], selected = -1) {
  const f = fit(canvas); if (!f) return null;
  const { ctx, w, h } = f;
  ctx.clearRect(0, 0, w, h);
  if (!values.length) return null;
  const bx = 34, bw = w - bx - 12, by = 12, bh = h - 46;
  let lo = Math.min(...values), hi = Math.max(...values);
  const pad = Math.max(5, (hi - lo) * 0.2); lo -= pad; hi += pad;
  const px = (i) => bx + (values.length === 1 ? bw / 2 : (i / (values.length - 1)) * bw), py = (v) => by + bh - ((v - lo) / (hi - lo)) * bh;
  ctx.strokeStyle = COLORS.grid; ctx.fillStyle = COLORS.muted; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "right";
  for (let k = 0; k <= 4; k++) { const y = by + (bh * k) / 4; ctx.beginPath(); ctx.moveTo(bx, y); ctx.lineTo(bx + bw, y); ctx.stroke(); ctx.fillText((hi - ((hi - lo) * k) / 4).toFixed(0), bx - 4, y + 3); }
  if (100 > lo && 100 < hi) { ctx.setLineDash([4, 4]); ctx.strokeStyle = COLORS.muted; ctx.beginPath(); ctx.moveTo(bx, py(100)); ctx.lineTo(bx + bw, py(100)); ctx.stroke(); ctx.setLineDash([]); }
  ctx.strokeStyle = COLORS.green; ctx.lineWidth = 2; ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v)))); ctx.stroke();
  values.forEach((v, i) => { ctx.fillStyle = colors[i] ?? COLORS.green; ctx.beginPath(); ctx.arc(px(i), py(v), i === selected ? 7 : 4, 0, 6.3); ctx.fill();
    if (i === selected) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke(); } });
  ctx.fillStyle = COLORS.muted; ctx.textAlign = "center";
  const every = Math.ceil(values.length / 6);
  labels.forEach((l, i) => { if (i % every === 0) ctx.fillText(l, px(i), by + bh + 14); });
  return { pts: values.map((v, i) => ({ x: px(i), y: py(v) })) };
}

/** Ślad GPS (rzut równoodległościowy), kolor = prędkość (zielony -> czerwony). */
export function drawTrack(canvas, g) {
  const f = fit(canvas); if (!f) return;
  const { ctx, w, h } = f;
  ctx.clearRect(0, 0, w, h);
  const idx = g.lat.map((_, i) => i).filter((i) => finite(g.lat[i]) && finite(g.lon[i]));
  if (idx.length < 2) return;
  const lat0 = g.lat[idx[0]], k = Math.cos((lat0 * Math.PI) / 180);
  const xs = idx.map((i) => g.lon[i] * k), ys = idx.map((i) => g.lat[i]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const m = 14, sc = Math.min((w - 2 * m) / Math.max(maxX - minX, 1e-9), (h - 2 * m) / Math.max(maxY - minY, 1e-9));
  const ox = (w - (maxX - minX) * sc) / 2, oy = (h - (maxY - minY) * sc) / 2;
  const X = (v) => ox + (v - minX) * sc, Y = (v) => h - oy - (v - minY) * sc;
  const sp = idx.map((i) => g.speed[i]).filter(finite), vmax = sp.length ? Math.max(...sp) : 1;
  ctx.lineWidth = 3; ctx.lineCap = "round";
  for (let j = 1; j < idx.length; j++) {
    const v = finite(g.speed[idx[j]]) ? g.speed[idx[j]] / vmax : 0;
    ctx.strokeStyle = `hsl(${120 - 120 * v},75%,55%)`;
    ctx.beginPath(); ctx.moveTo(X(xs[j - 1]), Y(ys[j - 1])); ctx.lineTo(X(xs[j]), Y(ys[j])); ctx.stroke();
  }
  ctx.fillStyle = COLORS.green; ctx.beginPath(); ctx.arc(X(xs[0]), Y(ys[0]), 5, 0, 6.3); ctx.fill();
  ctx.fillStyle = "#f87171"; ctx.beginPath(); ctx.arc(X(xs[xs.length - 1]), Y(ys[ys.length - 1]), 5, 0, 6.3); ctx.fill();
}
