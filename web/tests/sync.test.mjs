import test from "node:test";
import assert from "node:assert/strict";
import { estimateOffset, resampleTo, alignLegs } from "../js/sync.js";

const mk = (n, offset, lat = () => 0.01) => {      // zegar urządzenia startuje „offset” s po zegarze telefonu
  const s = { t: [], rx: [], ax: [], ay: [], az: [], gx: [], gy: [], gz: [] };
  for (let i = 0; i < n; i++) {
    const t = i * 0.02;
    s.t.push(t); s.rx.push(t + offset + lat()); s.ax.push(Math.sin(t)); s.ay.push(0); s.az.push(9.8); s.gx.push(0); s.gy.push(0); s.gz.push(0);
  }
  return s;
};

test("estimateOffset: offset = minimalne opóźnienie, jitter = mediana − min", () => {
  let k = 0;
  const e = estimateOffset(...(() => { const s = mk(500, 5, () => (k++ % 10) * 0.01); return [s.t, s.rx]; })());
  assert.ok(Math.abs(e.offset - 5) < 0.011);
  assert.ok(e.jitter > 0.03 && e.jitter < 0.07);
});

test("alignLegs: przesunięcie zegarów B względem A jest odtwarzane i sygnał B wyrównany", () => {
  const a = mk(600, 100), b = mk(600, 103.5);                 // B startuje 3,5 s później niż A w czasie telefonu
  const r = alignLegs(a, b);
  assert.equal(r.sync.offsetMs, 3500);
  assert.equal(r.b.t.length, r.a.t.length);
  // ax_B(t_B) = sin(t_B); na osi A: t_B = t_A − 3,5
  const i = 400, expected = Math.sin(r.a.t[i] - 3.5);
  assert.ok(Math.abs(r.b.ax[i] - expected) < 1e-3, `${r.b.ax[i]} vs ${expected}`);
  assert.equal("rx" in r.a, false);
});

test("resampleTo: interpolacja i brzegi", () => {
  const src = { t: [0, 1, 2], ax: [0, 10, 20], ay: [0, 0, 0], az: [0, 0, 0], gx: [0, 0, 0], gy: [0, 0, 0], gz: [0, 0, 0] };
  const o = resampleTo(src, [-1, 0.5, 1.5, 5]);
  assert.deepEqual(o.ax.map((x) => Math.round(x * 10) / 10), [0, 5, 15, 20]);
});

test("za mało próbek -> błąd", () => assert.throws(() => estimateOffset([0], [0]), /Za mało/));
