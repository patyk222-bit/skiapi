"""
Test end-to-end w prawdziwej przeglądarce (Chromium, widok telefonu).
Web Bluetooth jest zastąpiony atrapą ESP32 wstrzykniętą do strony.

    python web/tests/e2e_browser.py            # z katalogu projektu
Zrzuty ekranu trafiają do katalogu podanego w SHOTS (domyślnie /tmp/skiperform_shots).
"""
import csv
import functools
import http.server
import io
import os
import sys
import threading

from playwright.sync_api import sync_playwright, expect

WEB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.environ.get("SHOTS", "/tmp/skiperform_shots")
os.makedirs(SHOTS, exist_ok=True)

FAKE_BLE = r"""
(() => {
  const SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e", CHAR = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
  const enc = (t, ax, ay, az, gx, gy, gz) => {
    const b = new ArrayBuffer(16), v = new DataView(b);
    v.setUint32(0, t >>> 0, true);
    [ax, ay, az, gx, gy, gz].forEach((x, i) => v.setInt16(4 + 2 * i, Math.round(x), true));
    return b;
  };
  const K = 4096 / 9.81, GK = 32.8;
  const fake = window.__fake = { n: 0, connects: 0, mode: "rest", requests: [], devs: [] };
  const makeDev = (name, idx) => {
    const dev = new EventTarget();
    dev.name = name; dev.id = "dev-" + idx; dev.tMs = 1000000 + idx * 777; dev.timer = null;
    const char = new EventTarget();
    char.startNotifications = async () => {
      clearInterval(dev.timer);
      dev.timer = setInterval(() => {
        if (!dev.gatt.connected) return;
        dev.tMs += 20; fake.n++;
        const x = (dev.tMs - 1000000) / 1000, om = 2 * Math.PI / 2.2, r = () => (Math.random() - 0.5) * 0.1;
        let ax = 0.4 + r(), gz = 2.5 + r() * 3, az = 9.81;
        if (fake.mode === "ride") { ax += 2.2 * Math.sin(om * x); gz += 55 * Math.cos(om * x); }
        let ay = -0.2;
        if (fake.mode === "tiltR") { ax = -2.54 + r(); az = 9.48; }      // kolana w prawo o 15° (czujnik leży płasko)
        if (fake.mode === "leanF") { ay = -2.54 + r(); az = 9.48; }      // kolana do przodu o 15°
        const ev = new Event("characteristicvaluechanged");
        Object.defineProperty(ev, "target", { value: { value: new DataView(enc(dev.tMs, ax * K, ay * K, az * K + r() * K, 1.5 * GK, -0.7 * GK, gz * GK)) } });
        char.dispatchEvent(ev);
      }, 20);
    };
    dev.gatt = {
      connected: false,
      connect: async () => {
        fake.connects++; dev.gatt.connected = true;
        return { getPrimaryService: async (u) => { if (u !== SERVICE) throw new Error("bad service"); return { getCharacteristic: async (c) => { if (c !== CHAR) throw new Error("bad char"); return char; } }; } };
      },
      disconnect: () => { dev.gatt.connected = false; clearInterval(dev.timer); },
    };
    return dev;
  };
  fake.drop = (i) => { const d = fake.devs[i]; d.gatt.connected = false; clearInterval(d.timer); d.dispatchEvent(new Event("gattserverdisconnected")); };
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { requestDevice: async (o) => {
    fake.requests.push(o);
    const name = o.filters[0].name;
    let d = fake.devs.find((x) => x.name === name); if (!d) { d = makeDev(name, fake.devs.length); fake.devs.push(d); }
    return d; } } });
  // atrapa GPS: schodzi na południe slalomem, 1 punkt na sekundę
  let wid = 0, k = 0;
  const geo = { watchPosition: (ok) => { const id = ++wid; geo["t" + id] = setInterval(() => { k++;
      ok({ timestamp: Date.now(), coords: { latitude: 46 - k * 0.00015, longitude: 11 + 0.0003 * Math.sin(k / 2), speed: 5 + k * 0.5, altitude: 2000 - k * 5, accuracy: 4 } }); }, 1000); return id; },
    clearWatch: (id) => clearInterval(geo["t" + id]),
    getCurrentPosition: (ok, err) => setTimeout(() => fake.gpsOff ? err({ code: 2, message: "off" }) : ok({ timestamp: Date.now(), coords: { latitude: 46, longitude: 11, accuracy: 5 } }), 50) };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo });
})();
"""


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k):
            pass

    handler = functools.partial(Quiet, directory=WEB)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/"


def main():
    srv, url = serve()
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True,
                                  has_touch=True, accept_downloads=True)
        ctx.add_init_script(FAKE_BLE)
        page = ctx.new_page()
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))

        def hold(loc, ms=1150):
            """Przytrzymanie palca ~1 s na elemencie (opis otwiera się dopiero po przytrzymaniu)."""
            loc.scroll_into_view_if_needed()
            b = loc.bounding_box()
            page.mouse.move(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
            page.mouse.down(); page.wait_for_timeout(ms); page.mouse.up()

        def shot(name):
            page.screenshot(path=os.path.join(SHOTS, name + ".png"))

        page.goto(url)
        expect(page.locator("#conn-status")).to_contain_text("Rozłączono")
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "poziome przewijanie"
        assert page.locator("#source").count() == 0 and page.locator("#sim-card").count() == 0 and page.locator("#mode-pills").count() == 0
        shot("01_start")

        # ---------------- dwie nogi: lewa (EspLeft), potem prawa (EspRight) ----------------
        page.click("#btn-connect")
        expect(page.locator("#leg-chips .chip-leg[data-leg=a]")).to_contain_text("połączona", timeout=5000)
        expect(page.locator("#conn-status")).to_contain_text("1/2")
        expect(page.locator("#btn-record")).to_be_disabled()
        page.click("#leg-chips .chip-leg[data-leg=b]")
        page.click("#btn-connect")
        expect(page.locator("#conn-status")).to_contain_text("Obie nogi połączone", timeout=5000)
        names = [r["filters"][0]["name"] for r in page.evaluate("window.__fake.requests")]
        assert names == ["EspLeft", "EspRight"], names
        expect(page.locator("#btn-record")).to_be_enabled()
        page.wait_for_timeout(1500)
        assert "°" in page.inner_text("#live-a") and "g" in page.inner_text("#live-b")
        hz = int(page.inner_text("#basic-a td:nth-child(2)"))
        assert 30 <= hz <= 60, hz
        assert "Różnica kątów nart:" in page.inner_text("#gap") and page.get_attribute("#gap", "data-level") == "green"
        shot("02_live_two_legs")

        page.evaluate("window.__fake.mode = 'ride'")
        # lokalizacja wyłączona: przed startem okno „Włącz lokalizację urządzenia”, trening jeszcze nie rusza
        page.evaluate("window.__fake.gpsOff = true")
        page.click("#btn-record")
        expect(page.locator("#dlg-gps")).to_be_visible()
        expect(page.locator("#gps-dlg-title")).to_have_text("Włącz lokalizację urządzenia")
        assert page.inner_text("#btn-record") == "Rozpocznij trening"
        shot("03a_gps_off")
        page.evaluate("window.__fake.gpsOff = false")
        page.click("#gps-dlg-ok")                    # „Włącz” -> ponowne sprawdzenie, tym razem OK
        expect(page.locator("#btn-record")).to_have_text("Zakończ i zapisz trening")
        page.wait_for_timeout(11000)
        assert page.inner_text("#timer") >= "00:10"
        shot("03_recording")
        page.click("#btn-record")
        expect(page.locator("#res-body")).to_be_visible()
        expect(page.locator("#res-title")).to_have_text("Zjazd #1")
        n_turns = int(page.inner_text("#turn-count"))
        assert n_turns >= 6, n_turns
        page.wait_for_timeout(500)
        shot("04_results")

        # ---------------- Trasa: rzut z góry z GPS (atrapa) ----------------
        page.click(".subtabs button[data-tab=route]")
        expect(page.locator("#route-body")).to_be_visible()
        expect(page.locator("#route-tiles")).to_contain_text("Długość nitki")
        page.wait_for_timeout(300)
        px = page.evaluate("""() => { const c = document.querySelector('#route-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; }""")
        assert px > 1500, f"rzut z góry jest pusty ({px})"
        for mode in ("edge", "turn", "speed"):
            page.select_option("#route-mode", mode)
        shot("05_route")
        # dotyk trasy -> odczyt
        page.locator("#route-canvas").scroll_into_view_if_needed()
        box = page.locator("#route-canvas").bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(page.locator("#route-readout")).to_contain_text("od startu")
        # ---------------- opisy kafelków i odczyt na wykresach ----------------
        page.click(".subtabs button[data-tab=report]")
        # zwykłe dotknięcie (jak przy przewijaniu) nie otwiera opisu
        page.click("#ring")
        page.wait_for_timeout(300)
        expect(page.locator("#dlg-info")).to_be_hidden()
        # rozpoznany styl jazdy
        expect(page.locator("#style-card")).to_contain_text("Rozpoznany styl")
        expect(page.locator("#res-disc")).to_have_value("auto")
        hold(page.locator("#ring"))
        expect(page.locator("#dlg-info")).to_be_visible()
        expect(page.locator("#info-body")).to_contain_text("Skąd się bierze")
        shot("06_info")
        page.click("#info-close")
        page.locator("#edge-canvas").scroll_into_view_if_needed()
        box = page.locator("#edge-canvas").bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + 60)
        expect(page.locator("#edge-readout")).to_contain_text("kąt krawędzi")
        page.click(".subtabs button[data-tab=turns]")
        hold(page.locator("#sym-tiles .tile").first)
        expect(page.locator("#dlg-info")).to_be_visible()
        expect(page.locator("#info-val")).to_contain_text("Twoja wartość")
        page.click("#info-close")
        page.locator("#hist-canvas").scroll_into_view_if_needed()
        box = page.locator("#hist-canvas").bounding_box()
        for fx in (0.3, 0.45, 0.6, 0.75):
            page.mouse.click(box["x"] + box["width"] * fx, box["y"] + 100)
        expect(page.locator("#hist-readout")).to_contain_text("Przedział")
        hold(page.locator("#turn-cards .tcell").first)
        expect(page.locator("#dlg-info")).to_be_visible()
        page.click("#info-close")
        page.click(".tabbar button[data-view=train]")
        page.click("#btn-connect")          # rozłącz prawą
        page.click("#leg-chips .chip-leg[data-leg=a]")
        page.click("#btn-connect")          # rozłącz lewą
        expect(page.locator("#conn-status")).to_contain_text("Rozłączono")

        # ---------------- historia i trwałość po przeładowaniu ----------------
        page.reload()
        page.click(".tabbar button[data-view=history]")
        expect(page.locator("#history-list .session")).to_have_count(1)
        assert page.inner_text("#st-count") == "1"
        shot("06_history")

        # notatka
        page.click("#history-list .session")
        page.click("#btn-note")
        page.fill("#note-text", "Kasprowy <twardy> śnieg & wiatr")
        page.click("#note-ok")
        expect(page.locator("#res-notes")).to_contain_text("Kasprowy <twardy> śnieg & wiatr")
        shot("07_note")

        # eksport CSV: pobrany plik da się wczytać, czas rośnie co 20 ms
        with page.expect_download() as dl:
            page.click("#btn-csv")
        path = dl.value.path()
        rows = list(csv.reader(io.StringIO(open(path, encoding="utf-8-sig").read())))
        assert rows[0][:7] == ["t_s", "ax_ms2", "ay_ms2", "az_ms2", "gx_dps", "gy_dps", "gz_dps"], rows[0]
        assert len(rows) > 400, len(rows)
        assert abs(float(rows[2][0]) - float(rows[1][0]) - 0.02) < 0.005
        with page.expect_download() as dl2:
            page.click("#btn-csv-pl")
        pl = open(dl2.value.path(), encoding="utf-8-sig").read().splitlines()
        assert pl[0].count(";") >= 6 and "." not in pl[2]

        # ---------------- kalibracja lewej nogi ----------------
        page.click(".tabbar button[data-view=train]")
        page.click("#btn-connect")
        expect(page.locator("#leg-chips .chip-leg[data-leg=a]")).to_contain_text("połączona", timeout=5000)
        page.click("#leg-chips .chip-leg[data-leg=b]")
        page.click("#btn-connect")
        expect(page.locator("#conn-status")).to_contain_text("Obie nogi połączone", timeout=5000)
        page.click("#leg-chips .chip-leg[data-leg=a]")
        # pierwsza „Kalibruj” bez montażu otwiera kalibrację montażu (obie nogi naraz)
        expect(page.locator("#cal-label")).to_contain_text("brak kalibracji montażu")
        expect(page.locator("#btn-calib")).to_be_enabled()
        page.click("#btn-calib")
        expect(page.locator("#dlg-mount")).to_be_visible()
        expect(page.locator("#mount-text")).to_contain_text("Krok 1/2")
        page.click("#mount-go")
        expect(page.locator("#mount-text")).to_contain_text("Krok 2/2", timeout=8000)
        page.evaluate("window.__fake.mode = 'leanF'")
        page.click("#mount-go")
        expect(page.locator("#mount-result")).to_contain_text("Lewa: OK", timeout=8000)
        expect(page.locator("#mount-result")).to_contain_text("Prawa: OK")
        shot("06_mount")
        page.click("#mount-go")                                    # Zapisz
        expect(page.locator("#dlg-mount")).to_be_hidden()
        expect(page.locator("#cal-label")).to_contain_text("montaż ✓")
        page.wait_for_timeout(1200)                                 # nadal ugięte kolana: rośnie pitch, kąt krawędzi ~0
        for leg in ("a", "b"):
            st = page.evaluate(f"window.__skiperform.legs.{leg}.stats.last")
            assert st["pitch"] > 10 and abs(st["edge"]) < 3, st
        page.evaluate("window.__fake.mode = 'tiltR'")
        page.wait_for_timeout(1500)                                 # przechył w prawo -> obie nogi „P”
        for leg in ("a", "b"):
            txt = page.inner_text(f"#live-{leg}")
            assert " P" in txt and "°" in txt, txt
        page.evaluate("window.__fake.mode = 'rest'")
        page.wait_for_timeout(1200)
        edge = page.evaluate("window.__skiperform.legs.a.stats.last.edge")
        assert abs(edge) < 1.5, edge                                # postój po kalibracji: ok. 0°
        page.click("#btn-calib")                                    # szybka kalibracja (stój 3 s)
        expect(page.locator("#cal-label")).to_contain_text("Kalibracja…")
        expect(page.locator("#toast")).to_contain_text("Lewa: OK", timeout=8000)
        bias = page.evaluate("window.__skiperform.legs.a.calibration.gyroBias")
        assert abs(bias[0] - 1.5) < 0.1 and abs(bias[1] + 0.7) < 0.1, bias
        shot("06_calibrated")

        # zerwanie połączenia prawej nogi -> samo wraca
        connects = page.evaluate("window.__fake.connects")
        page.evaluate("window.__fake.mode = 'rest'; window.__fake.drop(1)")
        expect(page.locator("#conn-status")).to_contain_text("1/2", timeout=3000)
        expect(page.locator("#toast")).to_contain_text("Czujnik rozłączony")      # alarm rozłączenia
        shot("07_ble_lost")
        expect(page.locator("#conn-status")).to_contain_text("Obie nogi połączone", timeout=6000)
        expect(page.locator("#toast")).to_contain_text("połączony ponownie")
        assert page.evaluate("window.__fake.connects") == connects + 1

        # krótki zjazd: dane dwóch nóg zapisane
        page.evaluate("window.__fake.mode = 'ride'")
        page.click("#btn-record")
        expect(page.locator("#btn-record")).to_have_text("Zakończ i zapisz trening")
        page.click("#btn-connect")                       # przypadkowe „Rozłącz” w trakcie treningu: najpierw pytanie
        expect(page.locator("#dlg-confirm")).to_be_visible()
        page.click("#dlg-confirm button[value=cancel]")
        expect(page.locator("#btn-record")).to_have_text("Zakończ i zapisz trening")
        page.wait_for_timeout(9000)
        page.click("#btn-record")
        expect(page.locator("#res-title")).to_have_text("Zjazd #2")
        has2 = page.evaluate("!!window.__skiperform.openRecord.samples2")
        assert has2
        page.click(".tabbar button[data-view=train]")
        page.click("#btn-connect")
        page.click("#leg-chips .chip-leg[data-leg=b]")
        page.click("#btn-connect")
        expect(page.locator("#conn-status")).to_contain_text("Rozłączono")

        # ---------------- kalibracja zapisana po przeładowaniu ----------------
        page.reload()
        expect(page.locator("#cal-label")).to_contain_text("Lewa: montaż ✓")
        expect(page.locator("#cal-label")).to_contain_text("Prawa: montaż ✓")

        # ---------------- usuwanie z potwierdzeniem ----------------
        page.click(".tabbar button[data-view=history]")
        expect(page.locator("#history-list .session")).to_have_count(2)
        page.click("#history-list .session >> nth=1")        # najstarszy (#1)
        page.click("#btn-delete")
        expect(page.locator("#dlg-confirm")).to_be_visible()
        shot("11_confirm")
        page.click("#dlg-confirm button[value=cancel]")
        assert page.evaluate("window.__skiperform.store.list().then(l => l.length)") == 2
        page.click("#btn-delete")
        page.click("#confirm-ok")
        expect(page.locator("#history-list .session")).to_have_count(1)

        # ---------------- Service Worker / offline ----------------
        page.wait_for_function("navigator.serviceWorker.getRegistration().then(r => !!r && !!r.active)")
        page.reload()
        page.wait_for_function("!!navigator.serviceWorker.controller")
        ctx.set_offline(True)
        page.reload()
        expect(page.locator(".brand b")).to_have_text("SkiPerform")
        page.click(".tabbar button[data-view=history]")
        expect(page.locator("#history-list .session")).to_have_count(1)
        ctx.set_offline(False)
        browser.close()

    srv.shutdown()
    errors = [e for e in errors if "Failed to load resource" not in e]
    assert not errors, errors
    print("E2E OK, zrzuty:", SHOTS)


if __name__ == "__main__":
    main()
