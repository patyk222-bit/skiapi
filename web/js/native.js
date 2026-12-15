// native.js — wersja dla aplikacji Androida (Capacitor): natywny Bluetooth LE, GPS i usługa pierwszoplanowa.
// Ma ten sam interfejs co BleClient (przeglądarka), więc reszta aplikacji nie wie, czym łączy się z czujnikiem.
// Plik jest dołączany tylko przy budowie aplikacji (mobile/build.mjs); zwykła strona go nie ładuje.

import { BleClient as Ble } from "@capacitor-community/bluetooth-le";
import { Geolocation } from "@capacitor/geolocation";
import { KeepAwake } from "@capacitor-community/keep-awake";
import { ForegroundService, ServiceType } from "@capawesome-team/capacitor-android-foreground-service";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { LocalNotifications } from "@capacitor/local-notifications";
import { registerPlugin } from "@capacitor/core";
import { BleClient } from "./ble.js";
import { SERVICE_UUID, CHAR_UUID } from "./signal.js";

/** BLE przez natywną wtyczkę. Dziedziczy dekodowanie pakietów, liczenie zgubionych próbek i czas z BleClient. */
export class NativeBleClient extends BleClient {
  static supported() { return true; }
  get deviceId() { return this.native?.deviceId ?? null; }

  async start() {
    this.stopped = false;
    const gen = ++this.generation;
    this.received = this.lost = this.bad = 0;
    this.lastTMs = null;
    this.onState("scanning");
    this.onMessage(`Wybierz urządzenie ${this.deviceName} z listy…`);
    try {
      await Ble.initialize({ androidNeverForLocation: true });   // uprawnienia Bluetooth (Android 12+)
      this.native = await Ble.requestDevice({ services: [SERVICE_UUID] })   // lista wszystkich czujników SkiPerform; wybierasz ten o właściwej nazwie;
    } catch (e) {
      this.stopped = true; this.onState("stopped");
      this.onMessage(`Anulowano lub brak zgody na Bluetooth: ${e?.message ?? e}`);
      return false;
    }
    await this._connectLoop(gen);
    return true;
  }

  async _connectLoop(gen) {
    while (!this.stopped && gen === this.generation) {
      try {
        this.onState("connecting"); this.onMessage("Łączę z urządzeniem…");
        const id = this.native.deviceId;
        await Ble.connect(id, () => this._lost(), { timeout: this.connectTimeoutMs });
        if (this.stopped || gen !== this.generation) { try { await Ble.disconnect(id); } catch {} return; }
        this.lastTMs = null;
        await Ble.startNotifications(id, SERVICE_UUID, CHAR_UUID, (value) => this._onNotify({ target: { value } }));
        this.onState("streaming"); this.onMessage("Połączono. Odbieram dane z czujnika.");
        return;
      } catch (e) {
        if (this.stopped || gen !== this.generation) return;
        this.onMessage(`Błąd połączenia: ${e?.message ?? e}`);
        this.onState("disconnected");
        await this._sleep(this.retryDelayMs);
      }
    }
  }

  _lost() {
    if (this.stopped) return;
    this.onState("disconnected");
    this.onMessage("Połączenie utracone. Próbuję połączyć ponownie…");
    const gen = this.generation;
    this._sleep(this.retryDelayMs).then(() => { if (!this.stopped && gen === this.generation) this._connectLoop(gen); });
  }

  stop() {
    this.stopped = true; this.generation++;
    const id = this.native?.deviceId;
    if (id) Ble.stopNotifications(id, SERVICE_UUID, CHAR_UUID).catch(() => {}).finally(() => Ble.disconnect(id).catch(() => {}));
    this.onState("stopped");
  }
}

/** GPS przez wtyczkę, w kształcie navigator.geolocation (to samo wywołuje GpsRecorder). */
export const geolocation = {
  watchPosition(ok, err, opts) {
    const p = Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0, ...opts },
      (pos, e) => { if (e || !pos) err({ code: e?.code === "OS-PLUG-GLOC-0003" ? 1 : 2, message: e?.message }); else ok(pos); });
    return p;                                  // obietnica z identyfikatorem; clearWatch ją rozwiązuje
  },
  clearWatch(idPromise) { Promise.resolve(idPromise).then((id) => Geolocation.clearWatch({ id })).catch(() => {}); },
};

/**
 * Sprawdzenie przed treningiem, czy lokalizacja działa. getCurrentPosition z wysoką dokładnością sam pyta o zgodę,
 * a gdy lokalizacja telefonu jest wyłączona, pokazuje systemowe okno Google „Włącz lokalizację urządzenia”
 * (to samo co w Mapach Google). Zwraca { ok, reason?: "off" | "denied" | "error", note? }.
 */
export async function ensureLocation() {
  try {
    await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 });
    return { ok: true, note: "Lokalizacja włączona." };
  } catch (e) {
    const code = String(e?.code ?? "");
    if (code.endsWith("0003")) return { ok: false, reason: "denied" };                      // brak zgody
    if (/00(07|09|16|17)$/.test(code)) return { ok: false, reason: "off" };                // lokalizacja wyłączona / odrzucone okno
    if (code.endsWith("0010")) return { ok: true, note: "Lokalizacja włączona, GPS jeszcze szuka sygnału (wyjdź na otwartą przestrzeń)." };
    return { ok: false, reason: "error", message: e?.message ?? String(e) };
  }
}

export async function requestLocationPermission() {
  try {
    const st = await Geolocation.requestPermissions({ permissions: ["location"] });
    return st.location === "granted" || st.coarseLocation === "granted";
  } catch { return false; }
}

/**
 * Nagrywanie w tle: usługa pierwszoplanowa (stałe powiadomienie) utrzymuje proces i połączenia Bluetooth przy życiu,
 * gdy ekran zgaśnie albo telefon leży w kieszeni. Uruchamiamy ją ZAWSZE (także bez GPS): typ „connectedDevice”
 * (czujniki BLE), a z GPS dodatkowo „location”. Ekranu nie trzymamy włączonego: w kieszeni zgaszony ekran
 * oszczędza baterię i nie łapie przypadkowych dotknięć.
 */
const FGS_LOCATION = 8, FGS_CONNECTED_DEVICE = 16;     // ServiceInfo.FOREGROUND_SERVICE_TYPE_*
export async function startRecordingService({ withLocation }) {
  try { await ForegroundService.requestPermissions(); } catch { /* powiadomienia (Android 13+) — opcjonalne */ }
  const start = (serviceType) => ForegroundService.startForegroundService({
    id: 1001, title: "SkiPerform nagrywa zjazd", body: withLocation ? "Czujniki i GPS są aktywne." : "Czujniki są aktywne.",
    smallIcon: "ic_stat_skiperform", serviceType,
  });
  try { await start(withLocation ? FGS_LOCATION | FGS_CONNECTED_DEVICE : FGS_CONNECTED_DEVICE); return true; }
  catch (e) {
    console.warn("Usługa pierwszoplanowa (pełna) niedostępna:", e);
    try { await start(withLocation ? FGS_LOCATION : FGS_CONNECTED_DEVICE); return true; } catch (e2) { console.warn("Usługa pierwszoplanowa niedostępna:", e2); }
    try { await KeepAwake.keepAwake(); } catch { /* ostatnia deska ratunku: nie gaś ekranu */ }
    return false;
  }
}

export async function stopRecordingService() {
  try { await ForegroundService.stopForegroundService(); } catch { /* nie było */ }
  try { await KeepAwake.allowSleep(); } catch { /* nie było */ }
}

// Optymalizacja baterii: Android potrafi „usypiać” aplikacje w tle mimo usługi (zwłaszcza Samsung, Xiaomi, Huawei).
const SkiPower = registerPlugin("SkiPower");     // mała wtyczka w MainActivity.java
export async function batteryUnrestricted() {
  try { return (await SkiPower.status()).ignoring === true; } catch { return true; }    // brak wtyczki: nie pytamy
}
export async function requestBatteryUnrestricted() {
  try { await SkiPower.request(); return true; } catch { return false; }
}

/** Zapis pliku (CSV) i okno „Udostępnij”: Pliki, Dysk, Gmail... (zwykłe pobieranie z blob: w WebView nie działa). */
export async function saveText(name, text) {
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, url: uri, dialogTitle: "Zapisz lub wyślij plik" });
}

// ---------------------------------------------------------------- powiadomienia (alarm rozłączenia czujnika)
let channelsReady = null;
async function ensureChannels() {
  channelsReady ??= (async () => {
    try {
      await LocalNotifications.createChannel({ id: "sensor-alarm", name: "Rozłączenie czujnika", description: "Alarm, gdy czujnik na bucie zgubi połączenie",
        importance: 5, visibility: 1, vibration: true, lights: true, lightColor: "#38bdf8" });
      await LocalNotifications.createChannel({ id: "sensor-quiet", name: "Stan czujników (bez dźwięku)", description: "Informacje o ponownym połączeniu",
        importance: 2, visibility: 1, vibration: false });
    } catch (e) { console.warn("kanały powiadomień", e); }
  })();
  return channelsReady;
}

export async function requestNotifyPermission() {
  try {
    let p = await LocalNotifications.checkPermissions();
    if (p.display !== "granted") p = await LocalNotifications.requestPermissions();
    await ensureChannels();
    return p.display === "granted";
  } catch { return false; }
}

export async function notify({ id, title, body, sound = true }) {
  await ensureChannels();
  await LocalNotifications.schedule({ notifications: [{ id, title, body, channelId: sound ? "sensor-alarm" : "sensor-quiet", smallIcon: "ic_stat_skiperform", autoCancel: true }] });
}

export async function cancelNotify(id) {
  try { await LocalNotifications.cancel({ notifications: [{ id }] }); } catch { /* nie było */ }
}
