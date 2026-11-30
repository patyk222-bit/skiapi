// alerts.js — alarm, gdy czujnik zgubi połączenie: sygnał dźwiękowy + wibracja (aplikacja na ekranie)
// albo powiadomienie systemowe (aplikacja w tle / ekran zgaszony). Działa w aplikacji Androida (natywne powiadomienia)
// i w przeglądarce (Notification API, o ile strona żyje w tle).

const KEY = "skiperform.alerts";
export const REPEAT_MS = 60000;      // podczas nagrywania alarm powtarza się co minutę, dopóki czujnik nie wróci
export const MAX_REPEATS = 5;

export function loadAlertSettings() {
  try { return { notify: true, sound: true, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
  catch { return { notify: true, sound: true }; }
}
export function saveAlertSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* tryb prywatny */ } }

export class Alerts {
  /**
   * native: moduł native.js albo null; isRecording(): czy trwa nagrywanie; toast(msg): komunikat w aplikacji.
   * Wszystkie zależności są wstrzykiwane, żeby dało się to testować bez przeglądarki.
   */
  constructor({ native = null, isRecording = () => false, toast = () => {}, doc = globalThis.document, nav = globalThis.navigator, win = globalThis } = {}) {
    Object.assign(this, { native, isRecording, toast, doc, nav, win });
    this.settings = loadAlertSettings();
    this.lost = {};          // id nogi -> { since, repeats, timer }
    this.ctx = null;
  }

  setSettings(patch) { this.settings = { ...this.settings, ...patch }; saveAlertSettings(this.settings); }

  /** AudioContext musi powstać po geście użytkownika; wołane przy pierwszym dotknięciu ekranu. */
  unlockAudio() {
    try {
      const AC = this.win.AudioContext || this.win.webkitAudioContext;
      if (!AC) return;
      this.ctx ??= new AC();
      if (this.ctx.state === "suspended") this.ctx.resume();
    } catch { /* brak dźwięku */ }
  }

  /** Zgoda na powiadomienia (Android 13+ / przeglądarka). Zwraca true, gdy można je pokazywać. */
  async requestPermission() {
    try {
      if (this.native?.requestNotifyPermission) return await this.native.requestNotifyPermission();
      if ("Notification" in this.win) return (await this.win.Notification.requestPermission()) === "granted";
    } catch { /* odmowa */ }
    return false;
  }

  visible() { return this.doc?.visibilityState !== "hidden"; }

  beep(pattern = [880, 0, 880, 0, 1175]) {
    if (!this.ctx) this.unlockAudio();
    const ctx = this.ctx; if (!ctx) return;
    let t = ctx.currentTime + 0.02;
    for (const f of pattern) {
      if (f) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "square"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.18);
      }
      t += 0.2;
    }
  }

  vibrate(p = [300, 150, 300]) { try { this.nav?.vibrate?.(p); } catch { /* brak */ } }

  async notify(id, title, body, loud) {
    try {
      if (this.native?.notify) { await this.native.notify({ id, title, body, sound: loud }); return true; }
      if ("Notification" in this.win && this.win.Notification.permission === "granted") {
        new this.win.Notification(title, { body, tag: `skiperform-${id}`, silent: !loud, renotify: true });
        return true;
      }
    } catch (e) { console.warn("powiadomienie", e); }
    return false;
  }

  /** Alarm: na ekranie dźwięk + wibracja + komunikat; w tle powiadomienie (z dźwiękiem, jeśli włączony). */
  async fire(id, title, body, { loud = true } = {}) {
    const s = this.settings, onScreen = this.visible();
    if (onScreen) {
      this.toast(`${title}. ${body}`);
      if (s.sound && loud) { this.beep(); this.vibrate(); }
    } else if (s.notify) {
      await this.notify(id, title, body, s.sound && loud);
    } else if (s.sound && loud) {
      this.beep(); this.vibrate();        // bez powiadomień: próbujemy chociaż dźwięk (w tle może nie zagrać)
    }
  }

  /** Czujnik zgubił połączenie (stan z „połączona” na „utracone”). */
  sensorLost(leg) {
    if (this.lost[leg.id]) return;
    const st = { since: Date.now(), repeats: 0, timer: null };
    this.lost[leg.id] = st;
    const msg = () => `${leg.label} noga (${leg.name})${this.isRecording() ? " · nagrywanie trwa, brakuje danych z tej nogi" : ""}`;
    this.fire(this.notifId(leg), "Czujnik rozłączony", `${msg()}. Próbuję połączyć ponownie…`);
    st.timer = setInterval(() => {
      if (!this.isRecording() || ++st.repeats > MAX_REPEATS) { clearInterval(st.timer); return; }
      const min = Math.round((Date.now() - st.since) / 60000);
      this.fire(this.notifId(leg), "Czujnik nadal rozłączony", `${msg()} od ok. ${min} min.`);
    }, REPEAT_MS);
  }

  /** Czujnik znów przysyła dane. */
  sensorBack(leg) {
    const st = this.lost[leg.id]; if (!st) return;
    clearInterval(st.timer); delete this.lost[leg.id];
    const sec = Math.round((Date.now() - st.since) / 1000);
    this.native?.cancelNotify?.(this.notifId(leg));
    this.fire(this.notifId(leg) + 10, "Czujnik połączony ponownie", `${leg.label} noga (${leg.name}) po ${sec} s przerwy.`, { loud: false });
  }

  /** Rozłączenie na życzenie użytkownika: bez alarmu. */
  clear(leg) { const st = this.lost[leg.id]; if (st) { clearInterval(st.timer); delete this.lost[leg.id]; } }

  notifId(leg) { return leg.id === "a" ? 2001 : 2002; }

  async test() {
    this.unlockAudio();
    if (this.settings.sound) { this.beep(); this.vibrate(); }
    if (this.settings.notify) {
      const ok = await this.notify(2003, "Test alarmu SkiPerform", "Tak wygląda powiadomienie o rozłączeniu czujnika.", this.settings.sound);
      if (!ok) this.toast("Powiadomienia są niedostępne albo brak na nie zgody.");
    }
  }
}
