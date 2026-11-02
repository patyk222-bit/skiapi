import test from "node:test";
import assert from "node:assert/strict";
import { GpsRecorder, fixesToColumns, interpAt, summarizeGps, turnGps, haversineM } from "../js/gps.js";
import { MemoryStore, samplesToCsv } from "../js/store.js";

const T0 = 1_760_000_000;
const pos = (i, extra = {}) => ({ timestamp: (T0 + i) * 1000, coords: { latitude: 46 - i * 0.0001, longitude: 8, accuracy: 5,
  speed: 11, altitude: 2000 - i, ...extra } });

function fakeGeo() {
  const g = { cleared: null, ok: null, err: null,
    watchPosition(ok, err, opts) { g.ok = ok; g.err = err; g.opts = opts; return 7; },
    clearWatch(id) { g.cleared = id; } };
  return g;
}

test("GpsRecorder: zbiera fixy, odrzuca niedokładne i duplikaty, wysoka dokładność", () => {
  const geo = fakeGeo(); const seen = [];
  const r = new GpsRecorder({ geolocation: geo, onFix: (f) => seen.push(f) });
  r.start();
  assert.equal(geo.opts.enableHighAccuracy, true);
  geo.ok(pos(0)); geo.ok(pos(1, { accuracy: 200 })); geo.ok(pos(2)); geo.ok(pos(2)); geo.ok(pos(3, { speed: null, altitude: null }));
  assert.equal(r.fixes.length, 3);
  assert.equal(r.rejected, 1);
  assert.equal(seen.length, 3);
  assert.equal(r.fixes[2].speed, null);
  assert.deepEqual(r.stop().length, 3);
  assert.equal(geo.cleared, 7);
});

test("GpsRecorder: błędy po polsku i brak API", () => {
  const geo = fakeGeo(); let msg = "";
  new GpsRecorder({ geolocation: geo, onError: (m) => (msg = m) }).start();
  geo.err({ code: 1 });
  assert.match(msg, /zgody na lokalizację/);
  assert.throws(() => new GpsRecorder({ geolocation: null }).start(), /nie udostępnia GPS/);
});

test("kolumny, prędkość z odległości gdy brak, interpolacja, dziura", () => {
  const geo = fakeGeo(); const r = new GpsRecorder({ geolocation: geo }); r.start();
  geo.ok(pos(0)); geo.ok(pos(1, { speed: null })); geo.ok(pos(2)); geo.ok(pos(30));
  const g = fixesToColumns(r.fixes);
  assert.ok(Math.abs(g.speed[1] - 11.1) < 0.3);                // 0,0001° ≈ 11,1 m
  assert.ok(Math.abs(interpAt(g, "speed", T0 + 1.5) - (g.speed[1] + g.speed[2]) / 2) < 1e-9);
  assert.equal(interpAt(g, "speed", T0 + 10), null);           // dziura > 5 s
  assert.equal(interpAt(g, "speed", T0 - 5), null);
});

test("podsumowanie i prędkość/promień skrętu", () => {
  const geo = fakeGeo(); const r = new GpsRecorder({ geolocation: geo }); r.start();
  for (let i = 0; i < 20; i++) geo.ok(pos(i));
  const g = fixesToColumns(r.fixes);
  const s = summarizeGps(g);
  assert.ok(Math.abs(s.maxKmh - 39.6) < 0.1);
  assert.ok(Math.abs(s.dropM - 19) < 3);
  const m = turnGps([{ startT: 2, endT: 6, maxEdgeAngle: 45 }], T0, g)[0];
  assert.ok(Math.abs(m.vAvg - 39.6) < 0.1);
  assert.ok(Math.abs(m.radius - 121 / 9.81) < 0.2);            // v² / (g·tg45°)
  assert.equal(turnGps([{ startT: 100, endT: 101 }], T0, g)[0].vAvg, null);
  assert.ok(haversineM(0, 0, 0, 1) > 111000 && haversineM(0, 0, 0, 1) < 111400);
});

test("CSV z kolumnami GPS: fix trafia do najbliższej próbki, reszta pusta", () => {
  const s = { t: [], ax: [], ay: [], az: [], gx: [], gy: [], gz: [] };
  for (let i = 0; i < 100; i++) { s.t.push(i * 0.02); for (const k of ["ax", "ay", "az", "gx", "gy", "gz"]) s[k].push(0.5); }
  const geo = fakeGeo(); const r = new GpsRecorder({ geolocation: geo }); r.start();
  geo.ok(pos(0)); geo.ok(pos(1));
  const g = fixesToColumns(r.fixes);
  const lines = samplesToCsv(s, false, g, T0).replace("﻿", "").trim().split("\n");
  assert.equal(lines[0].split(",").length, 13);
  assert.match(lines[0], /epoch_s,lat,lon,gps_speed_ms,gps_alt_m,gps_acc_m$/);
  const filled = lines.slice(1).filter((l) => l.split(",")[9] !== "");
  assert.equal(filled.length, 2);
  assert.ok(lines[1].split(",")[7].startsWith(String(T0)));
  assert.equal(samplesToCsv(s).split("\n")[0].replace("﻿", ""), "t_s,ax_ms2,ay_ms2,az_ms2,gx_dps,gy_dps,gz_dps");
});

test("MemoryStore przechowuje GPS i startEpoch, lista go nie ładuje", async () => {
  const st = new MemoryStore();
  const s = { t: [0, 0.02], ax: [0, 0], ay: [0, 0], az: [9, 9], gx: [0, 0], gy: [0, 0], gz: [0, 0] };
  const gps = fixesToColumns([{ epoch: T0, lat: 1, lon: 2, speed: 3, alt: 4, acc: 5 }]);
  const id = await st.add({ date: "x", samples: s, gps, startEpoch: T0,
    analysis: { durationS: 1, turnCount: 0, ssi: 100, styleLabel: "" }, turns: [] });
  assert.equal((await st.get(id)).startEpoch, T0);
  assert.deepEqual((await st.get(id)).gps.lat, [1]);
  assert.equal((await st.list())[0].gps, undefined);
  assert.equal((await st.list())[0].hasGps, true);
});
