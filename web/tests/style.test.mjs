// Jeden tryb: automatyczne rozpoznanie stylu (Carving / GS / SL / Muldy) na syntetycznych zjazdach.
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeAuto, detectStyle } from "../js/analysis.js";

/** Zjazd: przechył sinusoidalny (skręt = pół okresu), opcjonalnie szum pionowy (uderzenia o muldy). */
function run({ turnS, edgeDeg, seconds = 60, noise = 0, seed = 1 }) {
  let r = seed; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const t = [], ax = [], ay = [], az = [], gx = [], gy = [], gz = [];
  for (let i = 0; i < seconds * 50; i++) {
    const tt = i / 50, th = (edgeDeg * Math.PI / 180) * Math.sin(Math.PI * tt / turnS);
    t.push(tt); ax.push(9.81 * Math.sin(th)); ay.push(0); az.push(9.81 * Math.cos(th) + noise * rnd());
    gx.push(0); gy.push((edgeDeg * Math.PI / turnS) * Math.cos(Math.PI * tt / turnS)); gz.push(0);
  }
  return { t, ax, ay, az, gx, gy, gz };
}

test("krótkie skręty → SL", () => { const { analysis, turns } = analyzeAuto(run({ turnS: 0.9, edgeDeg: 30 })); assert.equal(analysis.discipline, "sl"); assert.ok(turns.length > 40); assert.equal(analysis.detected.auto, true); });
test("długie łuki z dużym kątem → GS", () => assert.equal(analyzeAuto(run({ turnS: 2.0, edgeDeg: 38 })).analysis.discipline, "gs"));
test("długie łuki z małym kątem → Carving", () => assert.equal(analyzeAuto(run({ turnS: 2.0, edgeDeg: 20 })).analysis.discipline, "carving"));
test("bardzo długie łuki → Carving", () => assert.equal(analyzeAuto(run({ turnS: 3.5, edgeDeg: 35 })).analysis.discipline, "carving"));
test("krótkie płytkie skręty z uderzeniami → Muldy", () => {
  const { analysis } = analyzeAuto(run({ turnS: 0.8, edgeDeg: 15, noise: 3 }));
  assert.equal(analysis.discipline, "moguls", JSON.stringify(analysis.detected));
});
test("ręczny wybór nadpisuje rozpoznanie, ale je pamięta", () => {
  const { analysis } = analyzeAuto(run({ turnS: 0.9, edgeDeg: 30 }), "gs");
  assert.equal(analysis.discipline, "gs"); assert.equal(analysis.detected.key, "sl"); assert.equal(analysis.detected.auto, false);
});
test("za mało skrętów → Carving z niską pewnością", () => {
  const d = detectStyle({ turnCount: 2, medianTurnS: 0.8, avgEdgeDeg: 30, vibration: 10 });
  assert.equal(d.key, "carving"); assert.equal(d.confidence, "niska");
});
test("cechy blisko progu → niska pewność", () => assert.equal(detectStyle({ turnCount: 30, medianTurnS: 1.38, avgEdgeDeg: 30, vibration: 10 }).confidence, "niska"));
