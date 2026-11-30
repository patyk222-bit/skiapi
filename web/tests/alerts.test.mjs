import test from "node:test";
import assert from "node:assert/strict";
import { Alerts, MAX_REPEATS } from "../js/alerts.js";

globalThis.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = v; } };
const leg = { id: "b", label: "Prawa", name: "EspRight" };

function make({ visible = true, recording = false } = {}) {
  const log = { toasts: [], notes: [], beeps: 0, vib: 0, cancel: [] };
  const native = { notify: async (n) => log.notes.push(n), cancelNotify: (id) => log.cancel.push(id), requestNotifyPermission: async () => true };
  const a = new Alerts({ native, isRecording: () => recording, toast: (m) => log.toasts.push(m),
    doc: { visibilityState: visible ? "visible" : "hidden" }, nav: { vibrate: () => log.vib++ }, win: {} });
  a.beep = () => log.beeps++;
  return { a, log };
}

test("na ekranie: komunikat + dźwięk, bez powiadomienia", async () => {
  const { a, log } = make();
  a.sensorLost(leg); await Promise.resolve();
  assert.match(log.toasts[0], /Czujnik rozłączony.*Prawa/); assert.equal(log.beeps, 1); assert.equal(log.notes.length, 0);
  a.sensorBack(leg); await Promise.resolve();
  assert.match(log.toasts[1], /połączony ponownie/); assert.equal(log.beeps, 1, "powrót bez alarmu dźwiękowego");
});

test("w tle: powiadomienie z dźwiękiem, powrót cicho i kasuje alarm", async () => {
  const { a, log } = make({ visible: false });
  a.sensorLost(leg); await new Promise((r) => setTimeout(r, 0));
  assert.equal(log.notes.length, 1); assert.equal(log.notes[0].sound, true); assert.equal(log.notes[0].id, 2002);
  a.sensorBack(leg); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log.cancel, [2002]); assert.equal(log.notes[1].sound, false);
});

test("bez dźwięku w ustawieniach: ciche powiadomienie", async () => {
  const { a, log } = make({ visible: false }); a.setSettings({ sound: false });
  a.sensorLost(leg); await new Promise((r) => setTimeout(r, 0));
  assert.equal(log.notes[0].sound, false); assert.equal(log.beeps, 0);
  a.clear(leg);
});

test("rozłączenie przyciskiem (clear) nie daje alarmu powrotu; jeden alarm na jedną utratę", async () => {
  const { a, log } = make();
  a.sensorLost(leg); a.sensorLost(leg); a.clear(leg); a.sensorBack(leg); await Promise.resolve();
  assert.equal(log.toasts.length, 1);
});

test("stałe powtórzeń są rozsądne", () => assert.ok(MAX_REPEATS >= 1 && MAX_REPEATS <= 10));
