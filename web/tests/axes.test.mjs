import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectAxisMap, calibrateFromRest, defaultCalibration, axisDeterminant, describeAxisMap, isRightHanded } from "../js/signal.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/axes.json", import.meta.url)));
const toS = (rows) => rows.map(([t, ax, ay, az, gx, gy, gz]) => ({ t, ax, ay, az, gx, gy, gz }));

for (const [name, c] of Object.entries(cases)) {
  test(`wykrywanie osi zgodne z Pythonem: montaż ${name}`, () => {
    const am = detectAxisMap(toS(c.rest), toS(c.tilt));
    assert.deepEqual(am.src, c.src);
    assert.deepEqual(am.sign, c.sign);
    assert.ok(isRightHanded(am.src, am.sign));
  });
}

test("wykrywanie osi: błędy po polsku", () => {
  const c = cases.a, rest = toS(c.rest);
  assert.throws(() => detectAxisMap(rest.slice(0, 5), toS(c.tilt)), /Za mało próbek/);
  assert.throws(() => detectAxisMap(rest, rest), /Za mały przechył/);
  const moving = toS(c.rest).map((s, i) => ({ ...s, ax: i % 2 ? 5 : -5 }));
  assert.throws(() => detectAxisMap(moving, toS(c.tilt)), /poruszał/);
});

test("kalibracja: odmawia, gdy oś Z nie wskazuje w górę; z poprawnym mapowaniem działa", () => {
  const standing = toS(cases.b.rest);                      // pion = oś X czujnika
  assert.throws(() => calibrateFromRest(standing, defaultCalibration()), /nie wskazuje w górę/);
  const am = detectAxisMap(standing, toS(cases.b.tilt));
  const cal = calibrateFromRest(standing, { ...defaultCalibration(), ...am });
  assert.ok(cal.calibrated);
  assert.ok(Math.abs(cal.accelOffset[0]) < 0.2 && Math.abs(cal.accelOffset[1]) < 0.2);
});

test("determinant i opis mapowania", () => {
  assert.equal(axisDeterminant([0, 1, 2], [1, 1, 1]), 1);
  assert.equal(axisDeterminant([0, 1, 2], [-1, 1, 1]), -1);
  assert.equal(describeAxisMap([2, 1, 0], [1, 1, -1]), "bok = Z, przód = Y, pion = −X");
});
