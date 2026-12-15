import test from "node:test";
import assert from "node:assert/strict";
import { LiveStats, angleGap } from "../js/live.js";
import { buildRoute } from "../js/route.js";

const G = 9.81;

test("LiveStats: kąt, przeciążenie, maks. i częstotliwość", () => {
  const s = new LiveStats();
  for (let i = 0; i < 100; i++) {
    const th = (20 * Math.PI) / 180;
    s.feed(i * 0.02, G * Math.sin(th), 0, G * Math.cos(th), 5, i * 0.02);
  }
  assert.equal(s.n, 100);
  assert.ok(Math.abs(s.edge - 20) < 0.2);
  assert.ok(Math.abs(s.load - 1) < 0.01);
  assert.ok(Math.abs(s.rateHz() - 50) < 1);
  assert.ok(s.windowMaxAngle() > 19);
  assert.ok(s.maxEdge > 19 && s.maxLoad > 0.99);
  s.reset();
  assert.equal(s.n, 0); assert.equal(s.last, null); assert.equal(s.windowMaxAngle(), null);
});

test("LiveStats: okno 8 s zapomina stare szczyty", () => {
  const s = new LiveStats();
  s.feed(0, G * Math.sin(0.7), 0, G * Math.cos(0.7));          // duży kąt na początku
  for (let i = 1; i < 600; i++) s.feed(i * 0.02, 0, 0, G);     // potem prosto przez 12 s
  assert.ok(s.windowMaxAngle() < 1);
  assert.ok(s.maxEdge > 5);                                    // maksimum sesji zostaje
});

test("angleGap: progi i ostrzeżenie o przeciwnych znakach", () => {
  assert.equal(angleGap(null, 10).level, "muted");
  assert.equal(angleGap(10, 9).level, "green");
  assert.equal(angleGap(10, 5).level, "amber");
  assert.equal(angleGap(20, 5).level, "red");
  const w = angleGap(15, -15);
  assert.equal(w.level, "red"); assert.match(w.text, /przeciwne/);
  assert.doesNotMatch(angleGap(3.7, -5.5).text, /przeciwne/);      // postój: kilka stopni to nie błąd osi
});

test("buildRoute: metry od startu, dystans, znaczniki skrętów", () => {
  const n = 500, t = Array.from({ length: n }, (_, i) => i * 0.02);
  const epoch = Array.from({ length: 11 }, (_, i) => 1000 + i);
  const gps = { epoch, lat: epoch.map((_, i) => 46 - i * 0.0002), lon: epoch.map((_, i) => 11 + 0.0003 * Math.sin(i)),
                speed: epoch.map((_, i) => 5 + i), alt: epoch.map((_, i) => 2000 - i * 20), acc: epoch.map(() => 5) };
  const rec = { samples: { t }, gps, startEpoch: 1000, turns: [{ startT: 1, endT: 3, direction: "left" }, { startT: 3, endT: 5, direction: "right" }] };
  const r = buildRoute(rec, t.map(() => 10));
  assert.ok(r.y[r.y.length - 1] < -150);                      // 10 × 0,0002° ≈ 221 m na południe, ale ślad kończy się przy 9,98 s
  assert.ok(r.distM > 150);
  assert.equal(r.marks.length, 2);
  assert.deepEqual([...new Set(r.turn)].sort(), [-1, 0, 1]);
  assert.ok(Math.abs(r.dropM - 200) < 1);
  assert.equal(buildRoute({ samples: { t }, gps: null, startEpoch: null, turns: [] }), null);
});

import { INFO, dynamicHint } from "../js/info.js";
import { readFileSync } from "node:fs";
test("każdy data-info w kodzie ma opis w INFO i komplet pól", () => {
  const src = ["index.html", "js/app.js", "js/results.js"].map((f) => readFileSync(new URL("../" + f, import.meta.url), "utf8")).join("\n");
  const keys = new Set([...src.matchAll(/data-info="([a-z_0-9]+)"/g)].map((m) => m[1]));
  for (const k of keys) { assert.ok(INFO[k], "brak opisu: " + k); for (const f of ["title", "what", "source", "use"]) assert.ok(INFO[k][f], `${k}.${f}`); }
  assert.ok(dynamicHint("pitch", "80"));
});
