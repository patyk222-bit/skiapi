// store.js — zapis sesji na telefonie (IndexedDB). Metadane i próbki w osobnych magazynach,
// żeby lista historii nie ładowała tysięcy próbek. MemoryStore ma to samo API (testy, tryb prywatny).

const COLS = ["t", "ax", "ay", "az", "gx", "gy", "gz"];

/** {t:[],ax:[],...} -> jeden Float64Array (kolumna po kolumnie) */
export function packSamples(s) {
  const n = s.t.length;
  const out = new Float64Array(n * 7);
  COLS.forEach((c, k) => out.set(s[c], k * n));
  return out;
}
export function unpackSamples(buf) {
  const n = buf.length / 7;
  const s = {};
  COLS.forEach((c, k) => { s[c] = Array.from(buf.subarray(k * n, (k + 1) * n)); });
  return s;
}

function meta(rec) {
  return {
    discipline: rec.discipline ?? rec.analysis.discipline ?? "carving",
    date: rec.date, notes: rec.notes ?? null, durationS: rec.analysis.durationS, turnCount: rec.analysis.turnCount,
    ssi: rec.analysis.ssi, styleLabel: rec.analysis.styleLabel, analysis: rec.analysis, turns: rec.turns,
    gps: rec.gps ?? null, startEpoch: rec.startEpoch ?? null,     // GPS z telefonu (małe: ok. 1 punkt/s)
    hasGps: !!rec.gps,
    dual: !!rec.samples2, legs: rec.legs ?? null, sync: rec.sync ?? null,   // dwie nogi: druga noga jest w osobnym magazynie próbek
  };
}

/** Pola sesji zależne od analizy (po zmianie dyscypliny lub poprawkach algorytmu). */
function applyAnalysis(discipline, analysis, turns, legs) {
  return { ...(legs ? { legs } : {}), discipline, analysis, turns, durationS: analysis.durationS, turnCount: analysis.turnCount, ssi: analysis.ssi, styleLabel: analysis.styleLabel };
}

export class MemoryStore {
  constructor() { this.meta = new Map(); this.samples = new Map(); this.nextId = 1; }
  async open() { return this; }
  async add(rec) {
    const id = this.nextId++;
    this.meta.set(id, { id, ...meta(rec) });
    this.samples.set(id, packSamples(rec.samples));
    if (rec.samples2) this.samples.set(`${id}b`, packSamples(rec.samples2));
    return id;
  }
  async list() { return [...this.meta.values()].sort((a, b) => b.id - a.id).map(({ analysis, turns, gps, ...m }) => m); }
  async get(id) {
    const m = this.meta.get(id);
    if (!m) return null;
    const b = this.samples.get(`${id}b`);
    return { ...m, samples: unpackSamples(this.samples.get(id)), samples2: b ? unpackSamples(b) : null };
  }
  async updateNotes(id, notes) {
    const m = this.meta.get(id);
    if (m) m.notes = (notes ?? "").trim() || null;
  }
  async updateAnalysis(id, { discipline, analysis, turns, legs }) {
    const m = this.meta.get(id);
    if (m) Object.assign(m, applyAnalysis(discipline, analysis, turns, legs));
  }
  async remove(id) { this.samples.delete(id); this.samples.delete(`${id}b`); return this.meta.delete(id); }
}

export class IdbStore {
  constructor(name = "skiperform", idb = globalThis.indexedDB) { this.name = name; this.idb = idb; this.db = null; }
  open() {
    return new Promise((resolve, reject) => {
      const req = this.idb.open(this.name, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("sessions", { keyPath: "id", autoIncrement: true });
        req.result.createObjectStore("samples");
      };
      req.onsuccess = () => { this.db = req.result; resolve(this); };
      req.onerror = () => reject(req.error);
    });
  }
  _tx(stores, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error);
      result = fn(tx);
    });
  }
  _req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async add(rec) {
    let id;
    await this._tx(["sessions", "samples"], "readwrite", (tx) => {
      const r = tx.objectStore("sessions").add(meta(rec));
      r.onsuccess = () => {
        id = r.result; tx.objectStore("samples").put(packSamples(rec.samples), id);
        if (rec.samples2) tx.objectStore("samples").put(packSamples(rec.samples2), `${id}b`);
      };
    });
    return id;
  }
  async list() {
    const all = await this._tx(["sessions"], "readonly", (tx) => this._req(tx.objectStore("sessions").getAll()));
    return all.sort((a, b) => b.id - a.id).map(({ analysis, turns, gps, ...m }) => m);
  }
  async get(id) {
    const [m, buf, buf2] = await this._tx(["sessions", "samples"], "readonly", (tx) =>
      Promise.all([this._req(tx.objectStore("sessions").get(id)), this._req(tx.objectStore("samples").get(id)), this._req(tx.objectStore("samples").get(`${id}b`))]));
    return m ? { ...m, samples: unpackSamples(buf), samples2: buf2 ? unpackSamples(buf2) : null } : null;
  }
  async updateNotes(id, notes) {
    const m = await this._tx(["sessions"], "readonly", (tx) => this._req(tx.objectStore("sessions").get(id)));
    if (!m) return;
    m.notes = (notes ?? "").trim() || null;
    await this._tx(["sessions"], "readwrite", (tx) => { tx.objectStore("sessions").put(m); });
  }
  async updateAnalysis(id, { discipline, analysis, turns, legs }) {
    const m = await this._tx(["sessions"], "readonly", (tx) => this._req(tx.objectStore("sessions").get(id)));
    if (!m) return;
    Object.assign(m, applyAnalysis(discipline, analysis, turns, legs));
    await this._tx(["sessions"], "readwrite", (tx) => { tx.objectStore("sessions").put(m); });
  }
  async remove(id) {
    await this._tx(["sessions", "samples"], "readwrite", (tx) => {
      tx.objectStore("sessions").delete(id);
      tx.objectStore("samples").delete(id);
      tx.objectStore("samples").delete(`${id}b`);
    });
    return true;
  }
}

/** IndexedDB, a gdy niedostępne (np. tryb prywatny) — pamięć na czas działania strony. */
export async function openStore() {
  try {
    if (globalThis.indexedDB) return { store: await new IdbStore().open(), persistent: true };
  } catch { /* przechodzimy na pamięć */ }
  return { store: new MemoryStore(), persistent: false };
}

export function samplesToCsv(s, excelPl = false, gps = null, startEpoch = null, s2 = null) {
  const sep = excelPl ? ";" : ",";
  const f = (v) => {
    let x = v.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    if (x === "" || x === "-0") x = "0";
    return excelPl ? x.replace(".", ",") : x;
  };
  const withLeg2 = !!(s2 && s2.t?.length === s.t.length);
  const withGps = !!(gps && gps.epoch?.length && startEpoch !== null);
  const head = ["t_s", "ax_ms2", "ay_ms2", "az_ms2", "gx_dps", "gy_dps", "gz_dps"];
  if (withLeg2) head.push("ax2_ms2", "ay2_ms2", "az2_ms2", "gx2_dps", "gy2_dps", "gz2_dps");
  if (withGps) head.push("epoch_s", "lat", "lon", "gps_speed_ms", "gps_alt_m", "gps_acc_m");
  const lines = [head.join(sep)];
  // każdy fix GPS trafia do najbliższej w czasie próbki (pozostałe wiersze mają puste kolumny GPS)
  const fixAt = new Map();
  if (withGps) {
    let j = 0;
    gps.epoch.forEach((e, k) => {
      const t = e - startEpoch;
      while (j + 1 < s.t.length && Math.abs(s.t[j + 1] - t) <= Math.abs(s.t[j] - t)) j++;
      if (t >= s.t[0] - 1 && t <= s.t[s.t.length - 1] + 1) fixAt.set(j, k);
    });
  }
  const g = (v, dec) => (v === null || v === undefined ? "" : excelPl ? v.toFixed(dec).replace(".", ",") : v.toFixed(dec));
  for (let i = 0; i < s.t.length; i++) {
    const row = [s.t[i], s.ax[i], s.ay[i], s.az[i], s.gx[i], s.gy[i], s.gz[i]].map(f);
    if (withLeg2) row.push(...[s2.ax[i], s2.ay[i], s2.az[i], s2.gx[i], s2.gy[i], s2.gz[i]].map(f));
    if (withGps) {
      row.push(g(startEpoch + s.t[i], 3));
      const k = fixAt.get(i);
      row.push(...(k === undefined ? ["", "", "", "", ""]
        : [g(gps.lat[k], 7), g(gps.lon[k], 7), g(gps.speed[k], 2), g(gps.alt[k], 1), g(gps.acc[k], 1)]));
    }
    lines.push(row.join(sep));
  }
  return "﻿" + lines.join("\n") + "\n";
}
