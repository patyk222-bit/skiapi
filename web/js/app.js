// app.js — logika aplikacji SkiPerform na telefon (Web Bluetooth + analiza w przeglądarce).
import { BleClient } from "./ble.js";
import { LEG_NAMES } from "./signal.js";
import { LiveStats, angleGap } from "./live.js";
import { applyCalibration, defaultCalibration, axisMapValid, calibrateMount, recalibrateRest, flipLateral, rotateAxes90 } from "./signal.js";
import { getDiscipline } from "./disciplines.js";
import { INFO, dynamicHint } from "./info.js";
import { ResultsView, scoreClass, ssiPct } from "./results.js";
import { alignLegs } from "./sync.js";
import { analyzeSamples, analyzeAuto } from "./analysis.js";
import { Alerts } from "./alerts.js";
import { openStore, samplesToCsv } from "./store.js";
import { GpsRecorder, fixesToColumns } from "./gps.js";
import { loadNative } from "./platform.js";

const $ = (s) => document.querySelector(s);
const CALIB_SECONDS = 3;

class Leg {
  constructor(id, label) {
    Object.assign(this, { id, label, source: null, active: false, streaming: false, state: "stopped", detail: "", buf: null, stats: new LiveStats() });
    this.calibration = loadCalibration(id);
  }
}
function loadCalibration(id = "a") {
  try {
    const c = JSON.parse(localStorage.getItem(id === "a" ? "skiperform.calibration" : `skiperform.calibration.${id}`));
    if (c?.R?.length === 3 && c.R.every((r) => r.length === 3 && r.every(Number.isFinite)) && c.gyroBias?.length === 3) return c;   // montaż (v2)
    if (c && axisMapValid(c.src, c.sign) && c.gyroBias?.length === 3 && c.accelOffset?.length === 3) return c;              // stary zapis
  } catch { /* brak/uszkodzone */ }
  return defaultCalibration();
}

const app = {
  store: null, persistent: true,
  kind: "ble", recording: false,
  legs: {}, curId: "a", two: true,        // zawsze dwie nogi (lewa EspLeft, prawa EspRight)
  elapsed: 0, recTimer: null, wakeLock: null,
  openId: null, openRecord: null,
  histFilter: "all", collect: null, mount: null, results: new ResultsView(),
  native: null, gps: null, recStartEpoch: null, recT0: null, gpsLive: null,
};
app.legs = { a: new Leg("a", "Lewa"), b: new Leg("b", "Prawa") };
const cur = () => app.legs[app.curId];
app.alerts = new Alerts({ isRecording: () => app.recording, toast: (m) => toast(m, 6000) });
const alertLeg = (leg) => ({ id: leg.id, label: leg.label, name: LEG_NAMES[leg.id] });
const usedLegs = () => [app.legs.a, app.legs.b];
// pola „bieżącej nogi” (wybranej zakładką) — reszta kodu działa na nich jak dawniej na pojedynczym czujniku
for (const k of ["source", "active", "streaming", "calibration", "buf"]) {
  Object.defineProperty(app, k, { get: () => cur()[k], set: (v) => { cur()[k] = v; } });
}

// ---------------------------------------------------------------- pomocnicze
function toast(msg, ms = 2800) {
  const el = $("#toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), ms);
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDur = (s) => { const m = Math.floor(s / 60), r = Math.floor(s % 60); return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`; };

function confirmDialog(title, text, okLabel = "Usuń") {
  return new Promise((resolve) => {
    $("#confirm-title").textContent = title; $("#confirm-text").textContent = text; $("#confirm-ok").textContent = okLabel;
    const dlg = $("#dlg-confirm");
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
    dlg.showModal();
  });
}

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  window.scrollTo(0, 0);
  if (name === "history") renderHistory();
  if (name === "results" && app.openRecord) requestAnimationFrame(() => app.results.draw());
}

// ---------------------------------------------------------------- kalibracja (zapis lokalny)
function saveCalibration(leg = cur()) {
  try { localStorage.setItem(leg.id === "a" ? "skiperform.calibration" : `skiperform.calibration.${leg.id}`, JSON.stringify(leg.calibration)); } catch { /* tryb prywatny */ }
}
const hhmm = (ms) => new Date(ms).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
/** Stan kalibracji obu nóg (jedna linia na nogę). */
function renderCalibLabel() {
  if (app.collect) return;
  $("#cal-label").innerHTML = usedLegs().map((l) => {
    const c = l.calibration;
    const st = c.R ? `<span class="ok">montaż ✓</span> · ${c.at ? `skalibrowano ${hhmm(c.at)}` : "skalibrowano"}`
      : `<span class="warn-t">brak kalibracji montażu</span>`;
    return `<div><b>${l.label}:</b> ${st}</div>`;
  }).join("");
}
function updateCalibButton() {
  const free = usedLegs().some((l) => l.streaming) && !app.recording && !app.collect;
  $("#btn-calib").disabled = !free;
  $("#btn-mount").disabled = !free;
}

// ---------------------------------------------------------------- połączenie
const LEG_STATE_TEXT = { streaming: "połączona", scanning: "szukam", connecting: "łączę", disconnected: "utracone", stopped: "rozłączona" };

function setStatus(state, leg = cur()) {
  leg.state = state; leg.streaming = state === "streaming";
  renderConn();
}
/** Odświeża kartę połączenia: kapsuły Lewa / Prawa, stan wybranej nogi i plakietkę u góry (stan obu nóg). */
function renderConn() {
  const leg = cur(), el = $("#conn-status");
  const used = usedLegs(), ok = used.filter((l) => l.streaming).length, off = used.every((l) => l.state === "stopped");
  el.dataset.state = ok === used.length ? "streaming" : off ? "stopped" : leg.state;
  el.textContent = ok === used.length ? "● Obie nogi połączone" : off ? "● Rozłączono" : `● ${ok}/2 nóg połączonych`;
  $("#conn-detail").textContent = leg.detail || `Wybrana: ${leg.label.toLowerCase()} noga (${LEG_NAMES[leg.id]}).`;
  $("#btn-connect").textContent = leg.active ? `Rozłącz ${leg.label.toLowerCase()}` : `Połącz ${leg.label.toLowerCase()} (${LEG_NAMES[leg.id]})`;
  document.querySelectorAll("#leg-chips .chip-leg").forEach((b) => {
    const l = app.legs[b.dataset.leg];
    b.classList.toggle("active", b.dataset.leg === app.curId);
    b.dataset.state = l.streaming ? "on" : l.state === "stopped" ? "off" : "busy";
    b.querySelector(".cl-sub").textContent = `${LEG_NAMES[l.id]} · ${LEG_STATE_TEXT[l.state] ?? l.state}`;
  });
  const pill = $("#status-pill");
  pill.dataset.state = ok === used.length ? "on" : off ? "off" : "busy";
  pill.querySelector("span").textContent = `ESP32 · ${ok}/2 nóg`;
  $("#btn-record").disabled = !(ok === used.length || app.recording);
  updateCalibButton();
}

function createSource(leg) {
  const Client = app.native ? app.native.NativeBleClient : BleClient;
  return new Client({
    deviceName: LEG_NAMES[leg.id],
    onSample: (raw) => onSample(raw, leg),
    onMessage: (m) => { leg.detail = m; if (leg === cur()) $("#conn-detail").textContent = m; },
    onState: (st) => {
      const prev = leg.state;
      if (leg.active || st === "stopped") setStatus(st, leg);
      // alarm: połączony czujnik zgubił połączenie (nie przy rozłączeniu przyciskiem) / wrócił
      if (leg.active && prev === "streaming" && st === "disconnected") app.alerts.sensorLost(alertLeg(leg));
      else if (leg.active && st === "streaming") app.alerts.sensorBack(alertLeg(leg));
    },
    onStats: (r, l) => { leg.detail = `Odebrane pakiety: ${r}${l ? ` · zgubione: ${l}` : ""}`; if (leg === cur()) $("#conn-detail").textContent = leg.detail; },
  });
}

async function toggleConnection() {
  const leg = cur();
  if (leg.active) { await disconnect(); return; }
  if (!app.native && !BleClient.supported()) { $("#ble-warning").hidden = false; return; }
  leg.source = createSource(leg);
  leg.active = true;
  leg.stats.reset();
  renderConn();
  try {
    const ok = await leg.source.start();      // wywołane z kliknięcia: wymóg Web Bluetooth
    if (!ok) { afterDisconnect(leg); return; }
    const other = usedLegs().find((l) => l !== leg && l.active && l.source?.deviceId);
    if (other && other.source.deviceId === leg.source.deviceId) {      // ten sam czujnik wybrany dwa razy
      leg.source.stop(); afterDisconnect(leg);
      toast(`To urządzenie jest już podłączone jako ${other.label.toLowerCase()} noga. Wybierz drugi czujnik.`, 5000); return;
    }
    requestWakeLock();
    if (app.alerts.settings.notify) app.alerts.requestPermission();      // zgoda na alarm rozłączenia (Android 13+)
  } catch (e) {
    toast(e.message || String(e), 5000);
    afterDisconnect(leg);
  }
}

async function disconnect() {
  if (app.recording) {        // przypadkowe dotknięcie (np. telefon w kieszeni) nie może przerwać treningu
    if (!(await confirmDialog("Rozłączyć czujnik?", "Trening zostanie zakończony i zapisany.", "Rozłącz"))) return;
    await toggleRecording();
  }
  const leg = cur();
  app.alerts.clear(alertLeg(leg));
  leg.source?.stop();
  afterDisconnect(leg);
}

function afterDisconnect(leg = cur()) {
  leg.active = false; leg.source = null;
  setStatus("stopped", leg);
  renderCalibLabel();
  if (!usedLegs().some((l) => l.active)) releaseWakeLock();
}

async function requestWakeLock() {
  try { app.wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* nieobsługiwane lub odmowa */ }
}
function releaseWakeLock() { try { app.wakeLock?.release(); } catch { } app.wakeLock = null; }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Object.values(app.legs).some((l) => l.active)) requestWakeLock(); });

// ---------------------------------------------------------------- próbki
function onSample(raw, leg) {
  if (!leg.active) return;
  const rx = performance.now() / 1000;               // czas odbioru w telefonie: do wyrównania zegarów dwóch czujników
  if (app.collect) collectSample(raw, leg);
  const sm = applyCalibration(leg.calibration, raw);
  leg.stats.feed(sm.t, sm.ax, sm.ay, sm.az, sm.gz, rx);
  if (app.recording && leg.buf) {
    const b = leg.buf;
    if (leg.id === "a" && app.recStartEpoch === null) { app.recStartEpoch = Date.now() / 1000; app.recT0 = sm.t; }   // ten sam zegar co GPS
    b.t.push(sm.t); b.rx.push(rx); b.ax.push(sm.ax); b.ay.push(sm.ay); b.az.push(sm.az); b.gx.push(sm.gx); b.gy.push(sm.gy); b.gz.push(sm.gz);
  }
}

// Kalibracja dla obu nóg naraz. Szybka: postój 3 s (pion + bias żyroskopu, przed każdym treningiem).
// Pełna (raz po zamontowaniu obudowy): postój + ugięcie kolan do przodu -> kierunek przód/tył, a z niego oś boczna i L/P.

/** Zbiera surowe próbki ze wszystkich połączonych nóg przez `seconds`. Rozwiązuje się mapą {id: próbki}. */
function collectFromLegs(seconds, onProgress = () => {}) {
  const legs = usedLegs().filter((l) => l.streaming);
  if (!legs.length) return Promise.reject(new Error("Połącz czujniki."));
  return new Promise((resolve, reject) => {
    const c = app.collect = { seconds, bufs: Object.fromEntries(legs.map((l) => [l.id, []])), onProgress, done: null };
    const finish = (err) => { clearTimeout(c.timer); if (app.collect === c) app.collect = null; updateCalibButton(); err ? reject(err) : resolve(c.bufs); };
    c.done = finish;
    c.timer = setTimeout(() => {
      const missing = legs.filter((l) => c.bufs[l.id].length < 25).map((l) => l.label.toLowerCase());
      finish(new Error(missing.length ? `Brak danych z czujnika: ${missing.join(", ")} noga.` : "Kalibracja trwała za długo."));
    }, (seconds + 4) * 1000);
    updateCalibButton();
  });
}
function collectSample(raw, leg) {
  const c = app.collect, buf = c.bufs[leg.id];
  if (!buf) return;
  buf.push(raw);
  const span = (b) => (b.length ? b[b.length - 1].t - b[0].t : 0);
  const prog = Math.min(...Object.values(c.bufs).map(span)) / c.seconds;
  c.onProgress(Math.min(1, prog));
  if (prog >= 1) c.done(null);
}

async function quickCalibration() {
  if (app.recording || app.collect) return;
  const todo = usedLegs().filter((l) => l.streaming);
  const noMount = todo.filter((l) => !l.calibration.R);
  if (noMount.length === todo.length) { openMountDialog(); return; }       // jeszcze bez montażu: od razu pełna kalibracja
  $("#cal-label").innerHTML = `<div>Kalibracja… stój prosto i nie ruszaj się (${CALIB_SECONDS} s)</div><div class="gauge"><div id="cal-fill" class="gfill" style="width:0"></div></div>`;
  try {
    const bufs = await collectFromLegs(CALIB_SECONDS, (p) => { const f = $("#cal-fill"); if (f) f.style.width = `${p * 100}%`; });
    const msgs = [];
    for (const l of todo) {
      if (!l.calibration.R) { msgs.push(`${l.label}: najpierw pełna kalibracja`); continue; }
      try { l.calibration = recalibrateRest(bufs[l.id], l.calibration); saveCalibration(l); msgs.push(`${l.label}: OK`); }
      catch (e) { msgs.push(`${l.label}: ${e.message}`); }
    }
    toast(`Kalibracja: ${msgs.join(" · ")}`, 5000);
  } catch (e) { toast(e.message, 5000); }
  renderCalibLabel(); updateCalibButton();
}

// ---- pełna kalibracja montażu (okno z dwoma krokami)
const MOUNT_STEPS = [
  { key: "rest", text: "Krok 1/2 · Załóż buty (czujniki na miejscu), stań prosto, stopy równolegle. Nie ruszaj się. Naciśnij Start — 3 s." },
  { key: "lean", text: "Krok 2/2 · Ugnij oba kolana do przodu, jak w pozycji zjazdowej (cholewki się pochylą), bez przechylania na boki. Naciśnij Start i trzymaj do końca paska." },
];
function openMountDialog() {
  if (app.recording || app.collect) return;
  app.mount = { step: 0, rest: null, result: null, busy: false };
  mountRender(); $("#dlg-mount").showModal();
}
function mountRender(error = "") {
  const m = app.mount; if (!m) return;
  const done = !!m.result;
  $("#mount-text").textContent = done ? "Gotowe. Po zapisaniu sprawdź: ugięcie kolan do przodu zmienia „Pitch”, a przechył kolan w prawo daje „P” na obu nogach." : MOUNT_STEPS[m.step].text;
  $("#mount-go").textContent = done ? "Zapisz" : m.busy ? "Nagrywam…" : "Start";
  $("#mount-go").disabled = m.busy;
  $("#mount-progress").hidden = !m.busy;
  const res = $("#mount-result");
  res.hidden = !done;
  if (done) res.innerHTML = Object.entries(m.result).map(([id, r]) => `<div class="${r.error ? "bad" : "ok"}"><b>${app.legs[id].label}:</b> ${r.error ? esc(r.error) : `OK (pochylenie ${r.cal.leanDeg}°)`}</div>`).join("");
  $("#mount-error").hidden = !error; $("#mount-error").textContent = error;
}
$("#mount-go").addEventListener("click", async () => {
  const m = app.mount; if (!m || m.busy) return;
  if (m.result) {                                    // zapis wyników
    let n = 0;
    for (const [id, r] of Object.entries(m.result)) if (r.cal) { app.legs[id].calibration = r.cal; saveCalibration(app.legs[id]); n++; }
    toast(n ? "Kalibracja montażu zapisana." : "Nic nie zapisano.");
    renderCalibLabel(); $("#dlg-mount").close("ok"); return;
  }
  m.busy = true; $("#mount-fill").style.width = "0"; mountRender();
  try {
    const bufs = await collectFromLegs(CALIB_SECONDS, (p) => { $("#mount-fill").style.width = `${p * 100}%`; });
    m.busy = false;
    if (m.step === 0) {
      m.rest = bufs; m.step = 1; mountRender(); return;
    }
    m.result = {};
    for (const [id, lean] of Object.entries(bufs)) {
      const rest = m.rest[id];
      if (!rest) { m.result[id] = { error: "brak danych z kroku 1" }; continue; }
      try { m.result[id] = { cal: calibrateMount(rest, lean) }; } catch (e) { m.result[id] = { error: e.message }; }
    }
    const allBad = Object.values(m.result).every((r) => r.error);
    if (allBad) { const msg = Object.values(m.result)[0].error; m.result = null; m.step = msg.includes("ruszała") ? 0 : 1; mountRender(msg); return; }
    mountRender();
  } catch (e) { m.busy = false; mountRender(e.message); }
});
$("#dlg-mount").addEventListener("close", () => { app.mount = null; if (app.collect) app.collect.done(new Error("Przerwano.")); updateCalibButton(); });

/** Ręczne poprawki dla wybranej nogi: zamiana L/P (180°) albo przód ↔ bok (90°). */
function fixLeg(id, how) {
  const l = app.legs[id];
  if (!l.calibration.R) { toast("Najpierw zrób kalibrację montażu."); return; }
  l.calibration = how === "flip" ? flipLateral(l.calibration) : rotateAxes90(l.calibration);
  saveCalibration(l); renderCalibLabel();
  toast(`${l.label} noga: ${how === "flip" ? "zamieniono L/P" : "obrócono osie o 90° (przód ↔ bok)"}.`);
}

// ---------------------------------------------------------------- nagrywanie

async function toggleRecording() {
  if (!app.recording && !(await gpsPreflight())) return;    // przed startem: czy lokalizacja jest włączona
  app.recording = !app.recording;
  const btn = $("#btn-record");
  if (app.recording) {
    for (const l of usedLegs()) l.buf = { t: [], rx: [], ax: [], ay: [], az: [], gx: [], gy: [], gz: [] };
    app.recStartEpoch = null; app.recT0 = null;
    await startGps();
    app.elapsed = 0; $("#timer").textContent = "00:00";
    app.recTimer = setInterval(() => { app.elapsed++; $("#timer").textContent = fmtDur(app.elapsed); }, 1000);
    btn.textContent = "Zakończ i zapisz trening"; btn.classList.add("rec");
    updateCalibButton(); renderConn();
    const uncal = usedLegs().filter((l) => !l.calibration.R).map((l) => l.label.toLowerCase());
    if (uncal.length) toast(`Uwaga: ${uncal.join(" i ")} noga bez kalibracji montażu — kąty mogą być błędne.`, 6000);
    batteryCheck();
  } else {
    clearInterval(app.recTimer);
    app.gpsFixes = await stopGps();
    btn.textContent = "Rozpocznij trening"; btn.classList.remove("rec");
    updateCalibButton(); renderConn();
    await saveSession();
  }
}

/** Raz na kilka dni: prośba o wyłączenie optymalizacji baterii (żeby Android nie zrywał BLE z telefonem w kieszeni). */
async function batteryCheck() {
  if (!app.native?.batteryUnrestricted || (await app.native.batteryUnrestricted())) return;
  let last = 0; try { last = Number(localStorage.getItem("skiperform.batteryAsk")) || 0; } catch { }
  if (Date.now() - last < 3 * 864e5) return;
  try { localStorage.setItem("skiperform.batteryAsk", String(Date.now())); } catch { }
  if (await confirmDialog("Połączenie w kieszeni", "Android może usypiać aplikację, gdy telefon leży w kieszeni, i wtedy czujniki się rozłączają. Zezwól SkiPerform działać bez ograniczeń baterii (tylko podczas nagrywania zużywa więcej).", "Zezwól")) {
    await app.native.requestBatteryUnrestricted();
  }
}

// ---------------------------------------------------------------- sprawdzenie lokalizacji przed treningiem
/** W przeglądarce: jedna próba odczytu pozycji; kod 1 = brak zgody, 2 = lokalizacja niedostępna (zwykle wyłączona). */
function webLocationCheck() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve({ ok: false, reason: "error", message: "Ta przeglądarka nie udostępnia GPS." }); return; }
    navigator.geolocation.getCurrentPosition(() => resolve({ ok: true, note: "Lokalizacja włączona." }),
      (e) => resolve(e.code === 1 ? { ok: false, reason: "denied" } : e.code === 3 ? { ok: true, note: "Lokalizacja włączona, GPS jeszcze szuka sygnału." } : { ok: false, reason: "off" }),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 });
  });
}
const GPS_TEXT = {
  off: ["Włącz lokalizację urządzenia", "Lokalizacja telefonu jest wyłączona. Bez niej trening nagra się bez prędkości, nitki jazdy i promienia skrętu. Dotknij „Włącz”, a telefon zapyta o włączenie lokalizacji (albo włącz ją w szybkich ustawieniach, przesuwając pasek u góry ekranu w dół)."],
  denied: ["Brak zgody na lokalizację", "SkiPerform nie ma zgody na lokalizację. Otwórz Ustawienia telefonu → Aplikacje → SkiPerform → Uprawnienia → Lokalizacja i wybierz „Zezwalaj tylko podczas używania aplikacji” (najlepiej z dokładną lokalizacją), potem dotknij „Spróbuj ponownie”."],
  error: ["Nie udało się sprawdzić lokalizacji", "GPS nie odpowiada. Możesz spróbować ponownie albo nagrać trening bez GPS."],
};
/** Okno w stylu Map Google: „Włącz” (ponowna próba z oknem systemowym) / „Bez GPS” / zamknięcie = anuluj. */
function askGps(r) {
  const dlg = $("#dlg-gps"), [title, text] = GPS_TEXT[r.reason] ?? GPS_TEXT.error;
  $("#gps-dlg-title").textContent = title;
  $("#gps-dlg-text").textContent = text + (r.message ? ` (${r.message})` : "");
  $("#gps-dlg-ok").textContent = r.reason === "off" ? "Włącz" : "Spróbuj ponownie";
  dlg.returnValue = "cancel";
  return new Promise((resolve) => { dlg.addEventListener("close", () => resolve(dlg.returnValue || "cancel"), { once: true }); dlg.showModal(); });
}
async function gpsPreflight() {
  if (!$("#use-gps").checked) return true;
  const label = $("#gps-label"), btn = $("#btn-record");
  for (;;) {
    label.textContent = "Sprawdzam lokalizację…"; btn.disabled = true;
    const r = app.native?.ensureLocation ? await app.native.ensureLocation() : await webLocationCheck();
    btn.disabled = false;
    if (r.ok) { label.textContent = r.note ?? "Lokalizacja włączona."; return true; }
    const choice = await askGps(r);
    if (choice === "retry") continue;
    if (choice === "nogps") { $("#use-gps").checked = false; label.textContent = "Trening bez GPS (wyłączone przed startem)."; return true; }
    label.textContent = ""; renderConn();
    return false;
  }
}

// ---------------------------------------------------------------- GPS z telefonu (ma pierwszeństwo przed zegarkiem)
async function startGps() {
  app.gps = null;
  const want = $("#use-gps").checked;
  let located = false;
  if (want) {
    if (app.native && !(await app.native.requestLocationPermission())) {
      $("#gps-label").textContent = "Brak zgody na lokalizację: nagrywam bez GPS.";
    } else if (!app.native && !GpsRecorder.supported()) {
      $("#gps-label").textContent = "Ta przeglądarka nie udostępnia GPS.";
    } else {
      app.gps = new GpsRecorder({
        geolocation: app.native ? app.native.geolocation : undefined,
        onFix: (f) => { $("#gps-label").textContent = `GPS: ${f.speed !== null ? (f.speed * 3.6).toFixed(0) + " km/h · " : ""}dokładność ${f.acc.toFixed(0)} m`; },
        onError: (m) => { $("#gps-label").textContent = m; },
      });
      try { app.gps.start(); located = true; $("#gps-label").textContent = "GPS: szukam sygnału…"; }
      catch (e) { app.gps = null; $("#gps-label").textContent = e.message; }
    }
  }
  if (app.native) await app.native.startRecordingService({ withLocation: located });
  $("#use-gps").disabled = true;
}
async function stopGps() {
  const fixes = app.gps ? app.gps.stop() : null;
  app.gps = null;
  if (app.native) await app.native.stopRecordingService();
  $("#use-gps").disabled = false;
  $("#gps-label").textContent = "";
  return fixes;
}

/** Podsumowanie jednej nogi (do porównania lewa/prawa). */
function legSummary(label, s, discipline) {
  const { turns, analysis } = analyzeSamples(s, discipline);
  return { turns, analysis, info: { label, turnCount: analysis.turnCount, ssi: analysis.ssi, avgEdgeAngle: analysis.avgEdgeAngle, avgScore: analysis.avgScore,
    leftCount: analysis.leftCount, rightCount: analysis.rightCount, symmetry: analysis.symmetry } };
}

async function saveSession() {
  const bufs = usedLegs().map((l) => l.buf); usedLegs().forEach((l) => { l.buf = null; });
  const [A, B] = bufs;
  if (!A || A.t.length < 10) { toast("Nagranie było zbyt krótkie, żeby je zapisać."); return; }
  let s = A, s2 = null, legs = null, sync = null;
  if (B) {
    if (B.t.length < 10) { toast("Druga noga nie przysłała danych: zapisuję tylko pierwszą."); }
    else {
      try {
        const r = alignLegs(A, B);
        s = r.a; s2 = r.b; sync = r.sync;
        if (Math.max(sync.jitterAMs, sync.jitterBMs) > 120) toast(`Połączenie BLE było nierówne (rozrzut ${Math.max(sync.jitterAMs, sync.jitterBMs)} ms): wyrównanie nóg może być mniej dokładne.`, 6000);
      } catch (e) { toast(`Nie udało się zsynchronizować nóg: ${e.message}`, 6000); }
    }
  } else { delete s.rx; }
  if (!s2) delete s.rx;
  const { turns, analysis } = analyzeAuto(s);                 // jeden tryb: styl rozpoznany automatycznie z lewej nogi
  const style = analysis.discipline;
  if (s2) legs = { a: legSummary("Lewa", s, style).info, b: legSummary("Prawa", s2, style).info };
  let gps = null, startEpoch = null;
  if (app.gpsFixes?.length >= 2 && app.recStartEpoch !== null) {
    gps = fixesToColumns(app.gpsFixes);
    startEpoch = app.recStartEpoch - app.recT0;          // epoch odpowiadający t = 0 osi czasu próbek
  }
  app.gpsFixes = null;
  const id = await app.store.add({ date: new Date().toISOString().slice(0, 19), samples: s, samples2: s2, legs, sync, turns, analysis, gps, startEpoch, discipline: style });
  toast(`Zapisano zjazd #${id}: rozpoznano ${getDiscipline(style).name}, ${analysis.turnCount} skrętów, SPI ${analysis.ssi}${s2 ? " (wskaźniki z lewej nogi)" : ""}`);
  await openSession(id);
}

// ---------------------------------------------------------------- historia
async function renderHistory() {
  const all = await app.store.list();
  const list = app.histFilter === "all" ? all : all.filter((x) => (x.discipline ?? "carving") === app.histFilter);
  $("#st-count").textContent = list.length;
  $("#st-turns").textContent = list.reduce((a, x) => a + (x.turnCount || 0), 0);
  $("#st-ssi").textContent = list.length ? Math.round(list.reduce((a, x) => a + (x.ssi || 0), 0) / list.length) : 0;
  $("#history-empty").hidden = list.length > 0;
  $("#history-empty").textContent = all.length ? "Brak zjazdów w tym stylu." : "Brak zapisanych zjazdów. Nagraj pierwszy w zakładce Trening.";
  $("#history-list").innerHTML = list.map((x) => `
    <button class="session" data-id="${x.id}">
      <div class="meta"><b>Zjazd #${x.id}</b>
        <div class="muted tiny">${fmtDur(x.durationS)} · ${x.turnCount} skrętów · ${esc(x.date.slice(5, 16).replace("T", " "))}</div>
        <span class="chip">${esc(x.styleLabel || "—")}</span><span class="chip disc">${esc(getDiscipline(x.discipline).name)}</span>
        ${x.hasGps ? `<span class="chip disc">GPS</span>` : ""}
        ${x.notes ? `<span class="snip">📝 ${esc(x.notes.replace(/\n/g, " "))}</span>` : ""}
      </div>
      <div class="badge ${scoreClass(ssiPct(x.ssi))}">${Math.round(x.ssi)}</div>
    </button>`).join("");
}
$("#hist-filter").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  app.histFilter = b.dataset.f;
  document.querySelectorAll("#hist-filter button").forEach((x) => x.classList.toggle("active", x === b));
  renderHistory();
});
$("#history-list").addEventListener("click", (e) => {
  const b = e.target.closest(".session");
  if (b) openSession(Number(b.dataset.id));
});

// ---------------------------------------------------------------- wyniki
async function openSession(id) {
  let rec = await app.store.get(id);
  if (!rec) { toast("Ta sesja już nie istnieje."); clearResults(); return; }
  // sesje zapisane starszą wersją (styl wybierany ręcznie przed jazdą / bez nowych metryk) przeliczamy raz w jednym trybie
  if (!rec.analysis.detected || rec.turns.some((t) => t.rotationDeg === undefined)) {
    const { turns, analysis } = analyzeAuto(rec.samples);
    const d = analysis.discipline;
    const legs = rec.samples2 ? { a: legSummary("Lewa", rec.samples, d).info, b: legSummary("Prawa", rec.samples2, d).info } : undefined;
    await app.store.updateAnalysis(id, { discipline: d, analysis, turns, legs });
    rec = await app.store.get(id);
  }
  app.openId = id; app.openRecord = rec;
  const a = rec.analysis;
  $("#res-empty").hidden = true; $("#res-body").hidden = false;
  $("#res-title").textContent = `Zjazd #${id}`;
  $("#res-sub").textContent = `${fmtDur(a.durationS)} · ${rec.samples.t.length} próbek · ${a.turnCount} skrętów`;
  renderStyleSelect(rec.analysis.detected);
  renderNotes(rec.notes);
  app.results.open(rec, await app.store.list());
  showView("results");
}
/** Lista stylu w wynikach: domyślnie „Automatycznie”; ręczny wybór tylko do poprawienia błędnego rozpoznania. */
function renderStyleSelect(det) {
  const sel = $("#res-disc"), autoName = getDiscipline(det?.key).name;
  sel.options[0].textContent = `Automatycznie: ${autoName}`;
  sel.value = !det || det.auto ? "auto" : det.chosen;
}
async function reanalyze(key) {
  if (app.openId == null) return;
  const rec = app.openRecord;
  const { turns, analysis } = analyzeAuto(rec.samples, key === "auto" ? null : key);
  const d = analysis.discipline;
  const legs = rec.samples2 ? { a: legSummary("Lewa", rec.samples, d).info, b: legSummary("Prawa", rec.samples2, d).info } : undefined;
  await app.store.updateAnalysis(app.openId, { discipline: d, analysis, turns, legs });
  toast(key === "auto" ? `Rozpoznano: ${getDiscipline(d).name} · ${analysis.turnCount} skrętów, SPI ${analysis.ssi}` : `Przeliczono jako ${getDiscipline(d).name}: ${analysis.turnCount} skrętów, SPI ${analysis.ssi}`);
  await openSession(app.openId);
}
$("#res-disc").addEventListener("change", (e) => reanalyze(e.target.value));
function clearResults() { app.openId = null; app.openRecord = null; $("#res-body").hidden = true; $("#res-empty").hidden = false; }
function renderNotes(notes) { const el = $("#res-notes"); el.hidden = !notes; el.textContent = notes ? `📝 ${notes}` : ""; }
window.addEventListener("resize", () => { if ($("#view-results").classList.contains("active")) app.results.draw(); });

// podzakładki i eksplorator sygnałów
document.querySelector(".subtabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) app.results.setTab(b.dataset.tab); });
$("#series-list").addEventListener("change", (e) => { const k = e.target.dataset.key; if (k) app.results.setSeries(k, e.target.checked); });
$("#sig-norm").addEventListener("change", (e) => app.results.setNormalize(e.target.checked));
$("#sig-win").addEventListener("change", (e) => app.results.setWindow(Number(e.target.value)));
$("#sig-win-pos").addEventListener("input", (e) => app.results.setWindowPos(Number(e.target.value)));
$("#turn-cards").addEventListener("click", (e) => { const b = e.target.closest(".show-turn"); if (b) app.results.showTurn(Number(b.dataset.i)); });
const sigCanvas = $("#sig-canvas");
sigCanvas.addEventListener("pointerdown", (e) => { sigCanvas.setPointerCapture?.(e.pointerId); app.results.pointer(e.clientX); });
sigCanvas.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") app.results.pointer(e.clientX); });

$("#btn-note").addEventListener("click", () => {
  if (app.openId == null) return;
  $("#note-text").value = app.openRecord.notes ?? "";
  const dlg = $("#dlg-note");
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue !== "ok") return;
    await app.store.updateNotes(app.openId, $("#note-text").value);
    app.openRecord.notes = $("#note-text").value.trim() || null;
    renderNotes(app.openRecord.notes);
  }, { once: true });
  dlg.showModal();
});

function download(name, text) {
  if (app.native?.saveText) { app.native.saveText(name, text).catch((e) => toast(`Nie udało się zapisać pliku: ${e?.message ?? e}`, 5000)); return; }
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
$("#btn-csv").addEventListener("click", () => { if (app.openRecord) { download(`zjazd_${app.openId}.csv`, samplesToCsv(app.openRecord.samples, false, app.openRecord.gps, app.openRecord.startEpoch, app.openRecord.samples2)); toast("Plik CSV zapisany w Pobranych."); } });
$("#btn-csv-pl").addEventListener("click", () => { if (app.openRecord) { download(`zjazd_${app.openId}_excel.csv`, samplesToCsv(app.openRecord.samples, true, app.openRecord.gps, app.openRecord.startEpoch, app.openRecord.samples2)); toast("Plik CSV zapisany w Pobranych."); } });
$("#btn-delete").addEventListener("click", async () => {
  if (app.openId == null) return;
  if (!(await confirmDialog("Usunąć zjazd?", `Zjazd #${app.openId} zostanie skasowany bez możliwości odzyskania.`))) return;
  await app.store.remove(app.openId);
  clearResults(); toast("Usunięto zjazd."); showView("history");
});

// ---------------------------------------------------------------- start
document.querySelectorAll(".tabbar button").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
$("#btn-connect").addEventListener("click", toggleConnection);
$("#btn-record").addEventListener("click", toggleRecording);
$("#btn-calib").addEventListener("click", quickCalibration);
$("#btn-mount").addEventListener("click", openMountDialog);
document.querySelectorAll("[data-fix]").forEach((b) => b.addEventListener("click", () => fixLeg(b.dataset.leg, b.dataset.fix)));
$("#leg-chips").addEventListener("click", (e) => {
  const b = e.target.closest(".chip-leg"); if (!b || b.dataset.leg === app.curId) return;
  app.curId = b.dataset.leg; renderConn();
});
$("#route-mode").addEventListener("change", (e) => app.results.setRouteMode(e.target.value));
$("#route-numbers").addEventListener("change", () => app.results.drawRouteTab());

// ---------------------------------------------------------------- podgląd na żywo obu nóg + podstawowe dane
const f1 = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
const LEG_COLOR = { a: "var(--cyan)", b: "var(--violet)" };
function renderLive() {
  if (!$("#view-train").classList.contains("active")) return;
  const ang = {};
  for (const l of usedLegs()) {
    const st = l.stats, last = st.last, el = $(`#live-${l.id}`);
    ang[l.id] = l.streaming && last ? last.edge : null;
    const mx = st.windowMaxAngle();
    const pos = last ? 50 + Math.max(-50, Math.min(50, (last.edge / 60) * 50)) : 50;
    el.innerHTML = `<div class="lh"><span style="color:${LEG_COLOR[l.id]}">● ${l.label} <small>(${LEG_NAMES[l.id]})</small></span><small>${LEG_STATE_TEXT[l.state] ?? l.state}</small></div>
      <div class="big"><div class="tappable" data-info="live_edge"><div class="c">Kąt krawędzi ⓘ</div><div class="v" style="color:var(--cyan)">${last ? `${Math.abs(last.edge).toFixed(1)}°<small> ${last.edge < 0 ? "L" : "P"}</small>` : "—"}</div></div>
        <div class="tappable" data-info="live_load"><div class="c">Przeciążenie ⓘ</div><div class="v" style="color:var(--violet)">${last ? `${last.load.toFixed(2)}<small> g</small>` : "—"}</div></div></div>
      <div class="angbar tappable" data-info="live_edge"><b></b><i style="left:${pos}%"></i></div>
      <div class="small4"><div class="tappable" data-info="live_max"><div class="c">Maks. (8 s)</div><div class="v" style="color:var(--amber)">${f1(mx)}${mx === null ? "" : "°"}</div></div>
        <div class="tappable" data-info="live_lat"><div class="c">Przysp. boczne</div><div class="v">${last ? last.lat.toFixed(1) : "—"}<small> m/s²</small></div></div>
        <div class="tappable" data-info="live_pitch"><div class="c">Pitch</div><div class="v">${last ? last.pitch.toFixed(0) : "—"}°</div></div>
        <div class="tappable" data-info="live_yaw"><div class="c">Obrót (yaw)</div><div class="v">${last ? last.rate.toFixed(0) : "—"}<small> °/s</small></div></div></div>`;
    const row = $(`#basic-${l.id}`), has = st.n > 0;
    row.innerHTML = `<td class="${l.id === "a" ? "l" : "r"}">● ${l.label.toUpperCase()}</td><td>${has ? st.rateHz().toFixed(0) : "—"}</td><td>${has ? st.n : "—"}</td>
      <td>${has ? (st.edge >= 0 ? "+" : "") + st.edge.toFixed(1) + "°" : "—"}</td><td>${has ? st.maxEdge.toFixed(1) + "°" : "—"}</td><td>${has ? st.maxLoad.toFixed(2) + " g" : "—"}</td>`;
  }
  const g = angleGap(ang.a, ang.b), gp = $("#gap");
  gp.textContent = g.text; gp.dataset.level = g.level;
}
setInterval(renderLive, 150);

(async function init() {
  app.native = await loadNative();             // w aplikacji Androida: natywny BLE i usługa w tle
  app.alerts.native = app.native;
  renderCalibLabel();
  const { store, persistent } = await openStore();
  app.store = store; app.persistent = persistent;
  $("#storage-warning").hidden = persistent;
  renderConn();
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline działa tylko po https/localhost */ });
  }
  window.__skiperform = app;           // ułatwia diagnostykę i testy w przeglądarce
})();

// ---- Alarm rozłączenia czujnika: ustawienia ----
{
  const s = app.alerts.settings;
  $("#alert-notify").checked = s.notify; $("#alert-sound").checked = s.sound;
  $("#alert-notify").addEventListener("change", async (e) => {
    app.alerts.setSettings({ notify: e.target.checked });
    if (e.target.checked && !(await app.alerts.requestPermission())) toast("Brak zgody na powiadomienia: włącz je w ustawieniach telefonu dla SkiPerform.", 6000);
  });
  $("#alert-sound").addEventListener("change", (e) => app.alerts.setSettings({ sound: e.target.checked }));
  document.addEventListener("pointerdown", () => app.alerts.unlockAudio(), { once: true, passive: true });   // dźwięk wymaga gestu
}

// ---- Okienko z opisem po dotknięciu kafelka / wykresu ----
function showInfo(el) {
  const key = el.dataset.info, d = INFO[key]; if (!d) return;
  const val = el.dataset.val ?? (el.dataset.from === "val" ? el.querySelector(".val")?.textContent : null), hint = val ? dynamicHint(key, val.split(" ")[0].replace("%", "")) : null, e = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  $("#info-title").textContent = d.title;
  const v = $("#info-val"); v.hidden = !val; if (val) v.innerHTML = `Twoja wartość: <b>${e(val)}</b>`;
  const sec = (h, t) => (t ? `<h3>${h}</h3><p>${e(t)}</p>` : "");
  $("#info-body").innerHTML = sec("Co to jest", d.what) + sec("Skąd się bierze", d.source) + sec("Do czego użyć", d.use) + sec("Na co uważać", d.care) + (hint ? `<p class="hint">${e(hint)}</p>` : "");
  const dlg = $("#dlg-info"); if (!dlg.open) dlg.showModal();
}
// Opis otwiera się dopiero po przytrzymaniu ok. 1 s, więc zwykłe dotknięcie i przewijanie niczego nie otwierają.
// Ruch palca o więcej niż kilka pikseli (przewijanie, przesuwanie po wykresie) anuluje przytrzymanie.
const HOLD_MS = 1000;
const HOLD_MOVE_PX = 10;
let hold = null, swallowClick = false;   // swallowClick: pomiń „kliknięcie” z puszczenia palca po otwarciu opisu
function cancelHold() {
  if (!hold) return;
  clearTimeout(hold.timer); hold.vis.classList.remove("holding"); hold = null;
}
document.addEventListener("pointerdown", (e) => {
  cancelHold(); swallowClick = false;      // nowe dotknięcie: poprzednie przytrzymanie już nie blokuje kliknięć
  if (e.button > 0) return;
  const t = e.target.closest("[data-info]"); if (!t) return;
  // karty na żywo są przerysowywane co 150 ms: efekt przytrzymania pokazujemy na stałej karcie, a nie na elemencie, który zniknie
  const vis = t.closest(".livecard") ?? t;
  vis.style.setProperty("--hold-ms", `${HOLD_MS}ms`);
  vis.classList.add("holding");
  hold = { t, vis, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
    const target = hold.t; cancelHold(); swallowClick = true;
    try { navigator.vibrate?.(15); } catch { /* brak wibracji */ }
    showInfo(target);
  }, HOLD_MS) };
}, { passive: true });
document.addEventListener("pointermove", (e) => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_MOVE_PX) cancelHold(); }, { passive: true });
for (const ev of ["pointerup", "pointercancel", "dragstart"]) document.addEventListener(ev, cancelHold, { passive: true });
window.addEventListener("scroll", cancelHold, { passive: true, capture: true });
// po otwarciu opisu puszczenie palca nie może „kliknąć” w to, co pod spodem; menu przytrzymania przeglądarki wyłączone na kafelkach
document.addEventListener("click", (e) => { if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener("contextmenu", (e) => { if (e.target.closest?.("[data-info]")) e.preventDefault(); });
document.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " ") return; const t = e.target.closest?.("[data-info]"); if (t) { e.preventDefault(); showInfo(t); } });
$("#info-close").addEventListener("click", () => $("#dlg-info").close());
$("#dlg-info").addEventListener("click", (e) => { if (e.target.id === "dlg-info") e.target.close(); });
app.results.bind();
