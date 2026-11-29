// results.js — widok wyników na telefonie, odpowiednik zakładek desktopu: Raport / Skręty / Sygnały / Trend.
import { turnMetrics } from "./analysis.js";
import { getDiscipline } from "./disciplines.js";
import { SERIES, buildSeries, nearestIndex } from "./series.js";
import { drawLines, drawHistogram, drawTrend, drawTrack, COLORS } from "./charts.js";
import { interpAt, summarizeGps, turnGps } from "./gps.js";
import { buildRoute, drawRoute, nearestPoint } from "./route.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const scoreClass = (pct) => (pct >= 70 ? "" : pct >= 45 ? "amber" : "red");
export const ssiPct = (ssi) => Math.max(0, Math.min(100, (ssi - 70) / 0.9));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const COLOR = { "": "var(--green)", amber: "var(--amber)", red: "var(--red)" };

const tile = (cap, val, unit = "", color = "", info = "") =>
  `<div class="tile${info ? " tappable" : ""}"${info ? ` data-info="${info}" data-val="${esc(String(val) + (unit ? " " + unit : ""))}" role="button" tabindex="0" aria-label="${esc(cap)}: opis wskaźnika"` : ""}><div class="cap">${cap}</div><div class="val" style="${color ? `color:${color}` : ""}">${val}${unit ? `<small> ${unit}</small>` : ""}</div></div>`;

/** Serie na próbkę z GPS telefonu (prędkość w km/h); NaN poza śladem. */
export function gpsPerSample(rec) {
  if (!rec.gps || rec.startEpoch === null || rec.startEpoch === undefined) return null;
  const t = rec.samples.t, n = t.length, speedKmh = new Array(n), hr = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) { const v = interpAt(rec.gps, "speed", rec.startEpoch + t[i]); speedKmh[i] = v === null ? NaN : v * 3.6; }
  return { speedKmh, hr };
}

export class ResultsView {
  constructor() {
    this.rec = null;
    this.tab = "report";
    this.sel = new Set(SERIES.filter((s) => s.defaultOn).map((s) => s.key));
    this.normalize = true;
    this.cursorT = null;
    this.win = 0;          // szerokość okna w s (0 = cała sesja)
    this.winPos = 0;       // 0..1
    this.history = [];
  }

  open(rec, history) {
    this.rec = rec; this.history = history ?? [];
    const s = rec.samples;
    this.gps = gpsPerSample(rec);
    this.series = buildSeries(s.t, s.ax, s.ay, s.az, s.gy, s.gz, this.gps);
    if (rec.samples2) {                      // druga noga na wspólnej osi czasu (po synchronizacji)
      const s2 = rec.samples2, b = buildSeries(s2.t, s2.ax, s2.ay, s2.az, s2.gy, s2.gz);
      this.series.edge2 = b.edge;
      this.series.edgeDiff = this.series.edge.map((v, i) => v - b.edge[i]);
    }
    this.metrics = turnMetrics(rec.turns, s.t, s.ax, s.ay, s.az, s.gy);
    this.hasGps = !!(rec.gps && rec.startEpoch !== null && rec.startEpoch !== undefined);
    this.gpsSummary = this.hasGps ? summarizeGps(rec.gps) : null;
    this.tg = this.hasGps ? turnGps(rec.turns, rec.startEpoch, rec.gps) : null;
    this.cursorT = null; this.win = 0; this.winPos = 0;
    this.edgeCursor = null; this.histSel = -1; this.trendSel = -1; this.routeSel = -1; this.trackSel = -1;
    for (const k of [...this.sel]) if (!this.available(k)) this.sel.delete(k);
    this.renderAll();
  }

  /** Przesuwanie palcem / dotyk na wykresach: odczyt dokładnych wartości pod każdym wykresem. */
  bind() {
    const scrub = (sel, fn) => {
      const c = $(sel);
      c.addEventListener("pointerdown", (e) => { c.setPointerCapture?.(e.pointerId); fn(e); });
      c.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") fn(e); });
    };
    const local = (e, c) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    scrub("#edge-canvas", (e) => {
      const L = this.edgeLayout; if (!L) return;
      const [x] = local(e, e.currentTarget), frac = Math.max(0, Math.min(1, (x - L.box.x) / L.box.w));
      this.edgeCursor = L.x0 + frac * (L.x1 - L.x0); this.drawReport();
    });
    scrub("#hist-canvas", (e) => {
      const L = this.histLayout; if (!L) return;
      const [x] = local(e, e.currentTarget), b = Math.floor((x - L.bx) / L.cw);
      this.histSel = b >= 0 && b < L.nb ? b : -1; this.drawTurns();
    });
    scrub("#trend-canvas", (e) => {
      const L = this.trendLayout; if (!L) return;
      const [x, y] = local(e, e.currentTarget); let best = -1, bd = Infinity;
      L.pts.forEach((p, i) => { const d = Math.abs(p.x - x) + 0.3 * Math.abs(p.y - y); if (d < bd) { bd = d; best = i; } });
      this.trendSel = best; this.drawTrendTab();
    });
    scrub("#route-canvas", (e) => { const [x, y] = local(e, e.currentTarget); const k = nearestPoint(this.routeLayout, x, y, 60); if (k !== null) { this.routeSel = k; this.drawRouteTab(); } });
    scrub("#track-canvas", (e) => { const [x, y] = local(e, e.currentTarget); const k = nearestPoint(this.trackLayout, x, y, 60); if (k !== null) { this.trackSel = k; this.drawReport(); } });
  }

  available(key) { return !!this.series[key] && this.series[key].some((v) => Number.isFinite(v)); }

  setTab(tab) {
    this.tab = tab;
    document.querySelectorAll(".subtabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".subview").forEach((v) => v.classList.toggle("active", v.id === `sub-${tab}`));
    requestAnimationFrame(() => this.draw());
  }

  renderAll() {
    this.renderReport(); this.renderTurns(); this.renderSignalsControls(); this.renderTrend(); this.renderRoute();
    this.setTab(this.tab);
  }

  draw() {
    if (!this.rec) return;
    if (this.tab === "report") this.drawReport();
    else if (this.tab === "turns") this.drawTurns();
    else if (this.tab === "signals") this.drawSignals();
    else if (this.tab === "trend") this.drawTrendTab();
    else if (this.tab === "route") this.drawRouteTab();
  }

  // ------------------------------------------------------------ Trasa (rzut z góry)
  renderRoute() {
    const edge = this.series?.edge ?? null;
    this.route = buildRoute(this.rec, edge);
    const r = this.route;
    $("#route-empty").hidden = !!r; $("#route-body").hidden = !r;
    $("#route-tiles").innerHTML = r ? [tile("Długość nitki", r.distM.toFixed(0), "m", "var(--cyan)", "route_dist"), tile("Przewyższenie", r.dropM === null ? "—" : r.dropM.toFixed(0), "m", "var(--green)", "route_drop"),
      tile("Prędkość maks.", r.maxKmh === null ? "—" : r.maxKmh.toFixed(0), "km/h", "var(--amber)", "gps_max"), tile("Skręty na trasie", r.marks.length, "", "", "route_marks")].join("") : "";
  }
  setRouteMode(mode) { this.routeMode = mode; this.drawRouteTab(); }
  drawRouteTab() {
    if (!this.route) return;
    this.routeLayout = drawRoute($("#route-canvas"), this.route, { mode: this.routeMode ?? "speed", numbers: $("#route-numbers").checked, selected: this.routeSel });
    this.renderRouteReadout("#route-readout", this.routeSel);
    const legend = { speed: "Kolor = prędkość (niebieski wolno, czerwony szybko).", edge: "Kolor = kąt krawędzi (niebieski w lewo, pomarańczowy w prawo; im ciemniejszy, tym większy).",
      turn: "Niebieski = skręt w lewo, pomarańczowy = skręt w prawo, szary = między skrętami." };
    $("#route-legend").textContent = legend[this.routeMode ?? "speed"];
  }

  shading() {
    return this.rec.turns.map((t) => ({ from: t.startT, to: t.endT, color: t.direction === "right" ? "rgba(52,211,153,.14)" : "rgba(251,191,36,.14)" }));
  }

  // ------------------------------------------------------------ Raport
  renderReport() {
    const { rec } = this, a = rec.analysis, d = getDiscipline(rec.discipline ?? a.discipline);
    $("#ssi-value").textContent = Math.round(a.ssi);
    const ring = $("#ring");
    ring.style.strokeDashoffset = String(276.46 * (1 - Math.max(0, Math.min(1, a.ssi / 160))));
    ring.style.stroke = COLOR[scoreClass(ssiPct(a.ssi))];
    $("#style-label").textContent = a.styleLabel;
    $("#disc-label").textContent = d.name;
    const det = a.detected;
    if (det) {
      const conf = { wysoka: "var(--green)", średnia: "var(--amber)", niska: "var(--red)" }[det.confidence] ?? "var(--muted)";
      $("#style-card").innerHTML = `<div class="cap">${det.auto ? "Rozpoznany styl" : "Styl wybrany ręcznie"} <span class="i">ⓘ</span></div>
        <div class="style">${esc(d.name)}</div>
        <div class="small">${esc(det.auto ? det.reason : `Automatycznie rozpoznano: ${getDiscipline(det.key).name}. ${det.reason}`)}</div>
        <div class="muted tiny">${esc(det.facts)} · pewność: <b style="color:${conf}">${esc(det.confidence)}</b></div>`;
      $("#style-card").dataset.val = `${d.name} (pewność ${det.confidence})`;
    }
    $("#style-card").hidden = !det;
    $("#bars").innerHTML = [["⚖️ Balans", a.balancePct, "cat_balance"], ["📐 Kontrola krawędzi", a.edgePct, "cat_edge"], ["〰️ Kształt skrętu", a.turnShapePct, "cat_shape"], ["🥁 Rytm", a.rhythmPct, "cat_rhythm"]]
      .map(([l, v, k]) => `<div class="bar tappable" data-info="${k}" data-val="${v}%" role="button" tabindex="0"><div class="top"><span>${l}</span><span class="muted">${v}%</span></div><div class="track"><div class="fill ${scoreClass(v)}" style="width:${v}%"></div></div></div>`).join("");
    // wskaźnik kąta krawędzi względem wartości odniesienia dyscypliny
    const gp = Math.max(0, Math.min(100, (a.avgEdgeAngle / (d.edgeRefDeg * 1.6)) * 100)), refp = (d.edgeRefDeg / (d.edgeRefDeg * 1.6)) * 100;
    $("#edge-gauge").innerHTML = `<div class="top"><span>Średni kąt krawędzi</span><b>${a.avgEdgeAngle.toFixed(1)}°</b></div>
      <div class="gauge"><div class="gfill" style="width:${gp}%"></div><div class="gref" style="left:${refp}%"></div></div>
      <div class="muted tiny">Znacznik = wartość odniesienia dla ${esc(d.name)} (${d.edgeRefDeg}°)</div>`;
    $("#tiles").innerHTML = [
      tile("Liczba skrętów", a.turnCount, "", "", "turns"), tile("Kadencja", a.cadencePerMin.toFixed(1), "/min", "var(--cyan)", "cadence"),
      tile("Kąt krawędzi", a.avgEdgeAngle.toFixed(1), "°", "", "edge_angle"), tile("Pozycja przód/tył", (a.pitchDeg + 0).toFixed(1), "°", "var(--amber)", "pitch"),
      tile("Tempo (styl)", a.tempoPct ?? "—", "/100", "var(--violet)", "tempo"), tile("Zmiana krawędzi", a.edgeChangeDps ?? "—", "°/s", "var(--cyan)", "edge_change"),
      tile("Symetria", a.symmetry, "/100", "", "symmetry"), tile("Poziom drgań", a.vibration, "/100", "var(--red)", "vibration"),
    ].join("");
    $("#gps-card").hidden = !this.gpsSummary;
    if (this.gpsSummary) {
      const gs = this.gpsSummary;
      $("#gps-tiles").innerHTML = [tile("Prędkość maks.", gs.maxKmh.toFixed(0), "km/h", "var(--amber)", "gps_max"), tile("Prędkość śr.", gs.avgKmh.toFixed(0), "km/h", "var(--amber)", "gps_avg"),
        tile("Dystans", gs.distanceM.toFixed(0), "m", "var(--cyan)", "gps_dist"), tile("Spadek", gs.dropM.toFixed(0), "m", "var(--green)", "gps_drop")].join("");
    }
  }
  drawReport() {
    this.edgeLayout = drawLines($("#edge-canvas"), { t: this.rec.samples.t, series: [{ values: this.series.edge, color: "#34d399" }], shading: this.shading(), minSpan: 20, cursorT: this.edgeCursor });
    this.renderEdgeReadout();
    if (this.gpsSummary) {
      if (this.route) this.trackLayout = drawRoute($("#track-canvas"), this.route, { mode: "speed", numbers: false, selected: this.trackSel });
      else drawTrack($("#track-canvas"), this.rec.gps);
      this.renderRouteReadout("#track-readout", this.trackSel);
    }
  }
  renderEdgeReadout() {
    const el = $("#edge-readout");
    if (this.edgeCursor === null || this.edgeCursor === undefined) { el.innerHTML = `<span class="muted">Dotknij wykresu i przesuń palcem, żeby odczytać dokładne wartości.</span>`; return; }
    const t = this.rec.samples.t, i = nearestIndex(t, this.edgeCursor), f = (k, d = 1) => { const v = this.series[k]?.[i]; return Number.isFinite(v) ? v.toFixed(d) : "—"; };
    const e = this.series.edge[i], turn = this.rec.turns.findIndex((x) => t[i] >= x.startT && t[i] <= x.endT);
    el.innerHTML = `<b>t = ${t[i].toFixed(2)} s</b> · kąt krawędzi <b>${Number.isFinite(e) ? Math.abs(e).toFixed(1) + "° " + (e < 0 ? "L" : "P") : "—"}</b> · przysp. boczne <b>${f("lat", 2)}</b> m/s²` +
      (this.series.speed ? ` · prędkość <b>${f("speed", 0)}</b> km/h` : "") + (turn >= 0 ? ` · skręt <b>${turn + 1}</b> (${this.rec.turns[turn].direction === "right" ? "w prawo" : "w lewo"}, ocena ${Math.round(this.rec.turns[turn].score)})` : " · poza skrętem");
  }
  /** Odczyt punktu trasy: czas, dystans od startu, prędkość, kąt krawędzi i numer skrętu. */
  renderRouteReadout(sel, k) {
    const el = $(sel), r = this.route;
    if (!r || k === null || k < 0 || k >= r.x.length) { el.innerHTML = `<span class="muted">Dotknij trasy, żeby odczytać dane w tym miejscu.</span>`; return; }
    const sp = r.speed[k], e = r.edge?.[k], no = r.turnNo[k];
    el.innerHTML = `<b>t = ${r.t[k].toFixed(1)} s</b> · <b>${r.cum[k].toFixed(0)} m</b> od startu · prędkość <b>${Number.isFinite(sp) ? sp.toFixed(0) : "—"}</b> km/h · kąt krawędzi <b>${Number.isFinite(e) ? Math.abs(e).toFixed(1) + "° " + (e < 0 ? "L" : "P") : "—"}</b>` +
      (no ? ` · skręt <b>${no}</b> (${this.rec.turns[no - 1].direction === "right" ? "w prawo" : "w lewo"})` : " · poza skrętem");
  }

  // ------------------------------------------------------------ Skręty
  renderTurns() {
    const { rec } = this, turns = rec.turns;
    const side = (dir) => {
      const x = turns.filter((t) => t.direction === dir);
      return { n: x.length, edge: mean(x.map((t) => Math.abs(t.maxEdgeAngle))), score: mean(x.map((t) => t.score)), dur: mean(x.map((t) => t.endT - t.startT)) };
    };
    const L = side("left"), R = side("right");
    $("#sym-tiles").innerHTML = [
      tile("Lewe skręty", L.n, "", "var(--amber)", "turns_left"), tile("Prawe skręty", R.n, "", "#818cf8", "turns_right"),
      tile("Kąt L / P", `${L.edge.toFixed(0)}° / ${R.edge.toFixed(0)}°`, "", "", "side_angle"), tile("Ocena L / P", `${L.score.toFixed(0)} / ${R.score.toFixed(0)}`, "", "", "side_score"),
      tile("Czas L / P", `${L.dur.toFixed(1)} / ${R.dur.toFixed(1)}`, "s", "", "side_time"), tile("Symetria", rec.analysis.symmetry, "/100", "", "symmetry"),
    ].join("");
    const L2 = rec.legs;
    $("#legs-card").hidden = !L2;
    if (L2) {
      const row = (x) => `<tr><td>${esc(x.label)}</td><td>${x.turnCount}</td><td>${x.avgEdgeAngle.toFixed(1)}°</td><td>${Math.round(x.avgScore)}</td><td>${Math.round(x.ssi)}</td></tr>`;
      $("#legs-body").innerHTML = row(L2.a) + row(L2.b);
      const sy = rec.sync;
      $("#legs-sync").textContent = sy ? `Przesunięcie zegarów: ${sy.offsetMs} ms · rozrzut połączenia: lewa ${sy.jitterAMs} ms, prawa ${sy.jitterBMs} ms. Wskaźniki raportu pochodzą z lewej nogi.` : "";
    }
    $("#turn-count").textContent = turns.length;
    $("#turn-cards").innerHTML = turns.length ? turns.map((tu, i) => this.turnCard(tu, i)).join("")
      : `<p class="muted center">Nie wykryto skrętów. Spróbuj wybrać styl ręcznie (lista „Styl” u góry) lub sprawdź mapowanie osi.</p>`;
  }
  turnCard(tu, i) {
    const m = this.metrics[i], g = this.tg?.[i], right = tu.direction === "right";
    const sc = tu.score >= 85 ? "var(--green)" : tu.score >= 65 ? "var(--amber)" : "var(--red)";
    const cells = [
      ["Czas", (tu.endT - tu.startT).toFixed(1), "s", "var(--text)", "t_time"], ["Kąt", Math.abs(tu.maxEdgeAngle).toFixed(1), "°", "#818cf8", "t_angle"],
      ["Accel X", m.axPeak.toFixed(1), "m/s²", "var(--cyan)", "t_accx"], ["Roll (żyro)", m.rollPeak.toFixed(0), "°/s", "var(--amber)", "t_roll"],
      ["Jerk RMS", m.jerkRms.toFixed(1), "m/s³", "var(--red)", "t_jerk"], ["Pitch", m.pitch.toFixed(1), "°", "var(--cyan)", "t_pitch"],
    ];
    if (g && g.vAvg !== null) {
      cells.push(["Prędkość śr.", g.vAvg.toFixed(0), "km/h", "var(--amber)", "t_vavg"], ["Prędkość maks.", g.vMax.toFixed(0), "km/h", "var(--amber)", "t_vmax"],
        ["Promień ≈", g.radius ? g.radius.toFixed(0) : "—", "m", "var(--green)", "t_radius"]);
    }
    return `<div class="card tcard"><div class="row center gap">
      <div class="dirbadge ${right ? "r" : "l"}">${right ? "P" : "L"}</div>
      <div class="grow"><b>Skręt ${i + 1} · ${right ? "w prawo" : "w lewo"}</b><div class="muted tiny">${tu.startT.toFixed(1)}–${tu.endT.toFixed(1)} s</div></div>
      <div class="tscore" style="color:${sc}">${Math.round(tu.score)}</div></div>
      <div class="tgrid">${cells.map(([c, v, u, col, info]) => `<div class="tcell tappable" data-info="${info}" data-val="${v} ${u}" role="button" tabindex="0"><div class="cap">${c}</div><div class="tv" style="color:${col}">${v}<small> ${u}</small></div></div>`).join("")}</div>
      <div class="muted tiny">Wychylenie wg żyroskopu: ${m.rotation.toFixed(0)}° · porównaj z kątem z akcelerometru (${Math.abs(tu.maxEdgeAngle).toFixed(0)}°)</div>
      <button class="btn secondary compact show-turn" data-i="${i}">Pokaż na wykresie</button></div>`;
  }
  drawTurns() {
    this.histLayout = drawHistogram($("#hist-canvas"), this.rec.turns.map((t) => Math.abs(t.maxEdgeAngle)), 10, COLORS.violet, "°", this.histSel);
    this.renderHistReadout();
  }
  renderHistReadout() {
    const el = $("#hist-readout"), L = this.histLayout, b = this.histSel;
    if (!L || b < 0) { el.innerHTML = `<span class="muted">Dotknij słupka, żeby zobaczyć przedział i numery skrętów.</span>`; return; }
    const nums = this.rec.turns.map((t, i) => [Math.min(L.nb - 1, Math.floor(Math.abs(t.maxEdgeAngle) / L.binW)), i + 1]).filter(([k]) => k === b).map(([, n]) => n);
    el.innerHTML = `Przedział <b>${b * L.binW}–${(b + 1) * L.binW}°</b>: <b>${nums.length}</b> ${nums.length === 1 ? "skręt" : "skrętów"}${nums.length ? ` (nr ${nums.join(", ")})` : ""}`;
  }

  // ------------------------------------------------------------ Sygnały (eksplorator)
  renderSignalsControls() {
    $("#series-list").innerHTML = SERIES.map((s) => {
      const ok = this.available(s.key);
      return `<label class="chk ${ok ? "" : "off"}"><input type="checkbox" data-key="${s.key}" ${this.sel.has(s.key) ? "checked" : ""} ${ok ? "" : "disabled"}>
        <i style="background:${s.color}"></i>${esc(s.label)} <span class="muted tiny">${s.unit}${ok ? "" : " · brak danych"}</span></label>`;
    }).join("");
    $("#sig-norm").checked = this.normalize;
    this.updateWindowControls();
  }
  updateWindowControls() {
    const dur = this.rec.samples.t.at(-1) - this.rec.samples.t[0];
    $("#sig-win-pos").disabled = !this.win || this.win >= dur;
  }
  setSeries(key, on) { if (on) this.sel.add(key); else this.sel.delete(key); this.drawSignals(); }
  setNormalize(v) { this.normalize = v; this.drawSignals(); }
  setWindow(sec) { this.win = sec; this.updateWindowControls(); this.drawSignals(); }
  setWindowPos(p) { this.winPos = p; this.drawSignals(); }
  showTurn(i) {
    const tu = this.rec.turns[i], t = this.rec.samples.t;
    const dur = t.at(-1) - t[0];
    this.win = Math.min(Math.max(8, (tu.endT - tu.startT) * 3), dur);
    $("#sig-win").value = String(this.win <= 10 ? 10 : this.win <= 30 ? 30 : 0);
    this.win = Number($("#sig-win").value) || 0;
    const mid = (tu.startT + tu.endT) / 2;
    this.winPos = this.win && dur > this.win ? Math.max(0, Math.min(1, (mid - this.win / 2 - t[0]) / (dur - this.win))) : 0;
    $("#sig-win-pos").value = String(this.winPos);
    this.cursorT = mid; this.updateWindowControls();
    this.setTab("signals");
  }
  windowRange() {
    const t = this.rec.samples.t, n = t.length, dur = t[n - 1] - t[0];
    if (!this.win || this.win >= dur) return [0, n - 1];
    const a = t[0] + this.winPos * (dur - this.win);
    return [nearestIndex(t, a), nearestIndex(t, a + this.win)];
  }
  drawSignals() {
    if (!this.rec) return;
    const t = this.rec.samples.t, keys = SERIES.filter((s) => this.sel.has(s.key) && this.available(s.key));
    const [i0, i1] = this.windowRange();
    const canvas = $("#sig-canvas");
    this.layout = drawLines(canvas, { t, series: keys.map((s) => ({ values: this.series[s.key], color: s.color })), i0, i1, normalize: this.normalize,
      shading: this.shading(), cursorT: this.cursorT, minSpan: 1, noYLabels: keys.length > 1 || this.normalize && keys.length > 1 });
    this.renderReadout(keys);
  }
  renderReadout(keys) {
    const el = $("#sig-readout");
    if (this.cursorT === null) { el.innerHTML = `<span class="muted">Dotknij wykresu i przesuń palec, żeby odczytać wartości.</span>`; return; }
    const t = this.rec.samples.t, i = nearestIndex(t, this.cursorT);
    const turn = this.rec.turns.findIndex((x) => t[i] >= x.startT && t[i] <= x.endT);
    el.innerHTML = `<b>t = ${t[i].toFixed(2)} s</b>${turn >= 0 ? ` · skręt ${turn + 1} (${this.rec.turns[turn].direction === "right" ? "P" : "L"})` : ""}` +
      keys.map((s) => { const v = this.series[s.key][i]; return `<span class="ro"><i style="background:${s.color}"></i>${esc(s.label)}: <b>${Number.isFinite(v) ? v.toFixed(s.decimals) : "—"}</b> ${s.unit}</span>`; }).join("");
  }
  pointer(clientX) {
    if (!this.layout) return;
    const r = $("#sig-canvas").getBoundingClientRect(), { box, x0, x1 } = this.layout;
    const frac = Math.max(0, Math.min(1, (clientX - r.left - box.x) / box.w));
    this.cursorT = x0 + frac * (x1 - x0);
    this.drawSignals();
  }

  // ------------------------------------------------------------ Trend
  renderTrend() {
    const { rec } = this;
    const turns = rec.turns, side = (dir) => turns.filter((t) => t.direction === dir);
    const row = (name, ts) => `<tr><td>${name}</td><td>${ts.length}</td><td>${mean(ts.map((t) => Math.abs(t.maxEdgeAngle))).toFixed(1)}°</td><td>${mean(ts.map((t) => t.score)).toFixed(0)}</td><td>${mean(ts.map((t) => t.maxLateralAccel)).toFixed(1)}</td></tr>`;
    $("#lr-body").innerHTML = row("Lewo", side("left")) + row("Prawo", side("right"));
    const list = this.history.slice().reverse().slice(-10);
    $("#trend-empty").hidden = list.length > 1;
  }
  drawTrendTab() {
    const list = this.history.slice().reverse().slice(-10);
    const col = { carving: COLORS.cyan, gs: COLORS.violet, sl: COLORS.amber, moguls: COLORS.red };
    this.trendList = list;
    this.trendLayout = drawTrend($("#trend-canvas"), list.map((s) => s.date.slice(5, 10)), list.map((s) => s.ssi || 0), list.map((s) => col[s.discipline] ?? COLORS.green), this.trendSel);
    this.renderTrendReadout();
  }
  renderTrendReadout() {
    const el = $("#trend-readout"), s = this.trendList?.[this.trendSel];
    if (!s) { el.innerHTML = `<span class="muted">Dotknij kropki, żeby zobaczyć zjazd.</span>`; return; }
    el.innerHTML = `<b>Zjazd #${s.id}</b> · ${esc(s.date.slice(0, 16).replace("T", " "))} · SPI <b>${Math.round(s.ssi || 0)}</b> · ${esc(getDiscipline(s.discipline).name)} · ${s.turnCount} skrętów${s.id === this.rec.id ? " · <b>ten zjazd</b>" : ""}`;
  }
}
