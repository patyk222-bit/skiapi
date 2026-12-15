import test from "node:test";
import assert from "node:assert/strict";
import { calibrateMount, recalibrateRest, flipLateral, rotateAxes90, applyCalibration } from "../js/signal.js";
import { tiltAngleDeg } from "../js/analysis.js";

// Świat: x = prawo, y = przód, z = góra. Akcelerometr w spoczynku mierzy +g w górę.
const G = 9.81, D = Math.PI / 180;
const rotX = (a) => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
const rotY = (a) => [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
const rotZ = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
const mul = (A, B) => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const T = (A) => A[0].map((_, j) => A.map((r) => r[j]));
const mv = (A, v) => A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

/** Próbki czujnika: M = orientacja czujnika w świecie (kolumny = osie czujnika), bodyRoll = przechył nogi w prawo. */
function samples(M, { rightRollDeg = 0, leanDeg = 0, n = 150, noise = 0.05, gyro = [1.2, -0.8, -5] } = {}) {
  // przechył w prawo = obrót wokół osi przód (y) tak, że prawa strona idzie w dół; pochylenie do przodu = wokół x
  const body = mul(rotY(rightRollDeg * D), rotX(-leanDeg * D));
  const S = mul(body, M);                         // orientacja czujnika po ruchu nogi
  const up = mv(T(S), [0, 0, G]);                 // grawitacja (w górę) w osiach czujnika
  return Array.from({ length: n }, (_, i) => {
    const r = () => (Math.random() - 0.5) * noise;
    return { t: i * 0.02, ax: up[0] + r(), ay: up[1] + r(), az: up[2] + r(), gx: gyro[0] + r(), gy: gyro[1] + r(), gz: gyro[2] + r() };
  });
}
const edgeOf = (cal, s) => { const m = applyCalibration(cal, s[s.length - 1]); return tiltAngleDeg(m.ax, m.ay, m.az); };

// Płytka pionowo w obudowie, obudowa przodem (lewa) albo tyłem (prawa) i lekko krzywo.
const MOUNTS = {
  "płytka pionowo, przodem": mul(rotX(90 * D), rotZ(0)),
  "płytka pionowo, tyłem": mul(rotZ(180 * D), rotX(90 * D)),
  "krzywo (12°, 7°, 30°)": mul(mul(rotX(102 * D), rotY(7 * D)), rotZ(30 * D)),
  "płasko": rotX(0),
};

for (const [name, M] of Object.entries(MOUNTS)) {
  test(`kalibracja montażu: ${name} — ugięcie kolan wyznacza osie, przechył w prawo daje P, postój 0°`, () => {
    const rest = samples(M, { leanDeg: 15 }), lean = samples(M, { leanDeg: 30, rightRollDeg: 2 });   // trochę krzywo, jak w życiu
    const cal = calibrateMount(rest, lean);
    assert.ok(Math.abs(edgeOf(cal, rest)) < 1, `postój ${edgeOf(cal, rest)}`);
    const right20 = samples(M, { leanDeg: 25, rightRollDeg: 20 });
    assert.ok(Math.abs(edgeOf(cal, right20) - 20) < 2.5, `prawo ${edgeOf(cal, right20)}`);
    const left30 = samples(M, { leanDeg: 10, rightRollDeg: -30 });
    assert.ok(Math.abs(edgeOf(cal, left30) + 30) < 2.5, `lewo ${edgeOf(cal, left30)}`);
    const m = applyCalibration(cal, rest[0]);
    assert.ok(Math.abs(m.gz) < 0.2 && Math.abs(m.gx) < 0.2, "bias żyroskopu odjęty");
    const pitch = applyCalibration(cal, samples(M, { leanDeg: 30 })[0]);
    assert.ok(Math.atan2(pitch.ay, pitch.az) / D > 10, "pochylenie do przodu = dodatni pitch");
    assert.ok(Math.abs(edgeOf(cal, samples(M, { leanDeg: 35 }))) < 3, "samo pochylenie do przodu nie zmienia kąta krawędzi");
  });
}

test("szybka kalibracja: nowy pion i bias, oś boczna z montażu", () => {
  const M = MOUNTS["płytka pionowo, tyłem"];
  const cal = calibrateMount(samples(M), samples(M, { leanDeg: 15 }));
  const rest2 = samples(M, { leanDeg: 20, rightRollDeg: 4, gyro: [0, 0, 3] });
  const cal2 = recalibrateRest(rest2, cal);
  assert.ok(Math.abs(edgeOf(cal2, rest2)) < 1);
  assert.ok(Math.abs(applyCalibration(cal2, rest2[0]).gz) < 0.2);
  assert.ok(edgeOf(cal2, samples(M, { leanDeg: 20, rightRollDeg: 24 })) > 15);
  assert.throws(() => recalibrateRest(rest2, { gyroBias: [0, 0, 0] }), /kalibrację montażu/);
});

test("kalibracja montażu: błędy po polsku i ręczne poprawki", () => {
  const M = MOUNTS["płasko"], rest = samples(M);
  assert.throws(() => calibrateMount(rest, samples(M, { leanDeg: 2 })), /Za małe pochylenie/);
  const moving = rest.map((s, i) => ({ ...s, ax: s.ax + (i % 2 ? 4 : -4) }));
  assert.throws(() => calibrateMount(moving, samples(M, { leanDeg: 15 })), /ruszała/);
  // ugięcie w kroku 2 tylko na chwilę (wejście, przytrzymanie, powrót): bierzemy najmocniejszy fragment
  const lean = [...samples(M, { n: 40 }), ...samples(M, { leanDeg: 15, n: 60 }), ...samples(M, { n: 50 })];
  const cal = calibrateMount(rest, lean);
  assert.ok(edgeOf(cal, samples(M, { rightRollDeg: 10 })) > 8);
  assert.ok(edgeOf(flipLateral(cal), samples(M, { rightRollDeg: 10 })) < -8);
  // osie zamienione (np. ktoś w kroku 2 przechylił się w bok): obrót o 90° wraca do poprawnych
  const wrong = rotateAxes90(cal);
  assert.ok(Math.abs(edgeOf(wrong, samples(M, { rightRollDeg: 15 }))) < 3, "po złym obrocie przechył w bok nie zmienia kąta");
  const fixed = rotateAxes90(rotateAxes90(rotateAxes90(wrong)));
  assert.ok(edgeOf(fixed, samples(M, { rightRollDeg: 10 })) > 8);
});
