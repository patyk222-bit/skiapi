# SkiPerform na Androida (Capacitor)

Ta sama aplikacja co w przeglądarce (`../web`), ale w pliku APK, z natywnym Bluetoothem, GPS z telefonu i usługą
pierwszoplanową, która pozwala nagrywać przy zgaszonym ekranie. Cały kod aplikacji (analiza, wykresy, zapis) jest wspólny
z wersją webową; tutaj dochodzi tylko `web/js/native.js` i konfiguracja Androida.

## Jak dostać APK (najprościej: GitHub Actions)

1. Wrzuć folder `ski_imu_app` jako repozytorium na GitHub (prywatne wystarczy).
2. Zakładka **Actions → Android APK → Run workflow**. Po kilku minutach pod uruchomieniem pojawi się plik
   **SkiPerform-debug-apk** (zip z `app-debug.apk`).
3. Pobierz na Pixela, rozpakuj, otwórz `app-debug.apk` i zezwól na instalację z tego źródła (Ustawienia → Aplikacje →
   Specjalny dostęp → Instalowanie nieznanych aplikacji).

## Alternatywa: Android Studio na komputerze
```
cd mobile
npm install
npm run sync            # buduje www/ i kopiuje do android/
npx cap open android    # otwiera Android Studio; Run ▶ na telefonie z włączonym debugowaniem USB
```
Wymaga Node 22, JDK 21 i Android Studio.

## Pierwsze uruchomienie na Pixelu
1. Zezwól na Bluetooth („urządzenia w pobliżu”), lokalizację i powiadomienia, gdy aplikacja o to poprosi.
2. **Ustawienia → Aplikacje → SkiPerform → Bateria → Bez ograniczeń** (inaczej Android może uśpić nagrywanie).
3. Trening → kapsuła „Lewa” → Połącz → wybierz EspLeft; kapsuła „Prawa” → Połącz → EspRight. Włącz „GPS z telefonu”, naciśnij „Rozpocznij trening”.
   Powinno pojawić się stałe powiadomienie „SkiPerform nagrywa zjazd”.
4. Eksport CSV otwiera okno „Udostępnij” (Pliki, Dysk, Gmail). CSV zawiera kolumny GPS; wczytany w aplikacji na
   komputerze (źródło „Plik CSV”) przenosi ślad GPS do sesji i ma pierwszeństwo przed śladem z zegarka.

## Czego NIE sprawdzono (budowanie i test na telefonie nie były możliwe w środowisku, w którym to powstało)
- Sam APK nie był zbudowany ani uruchomiony na urządzeniu. Paczka JS (`npm run build`), szkielet Androida
  (`cap sync`) i testy JS przechodzą; konfiguracja Gradle jest standardowa dla Capacitor 8, ale pierwsza budowa może
  wymagać drobnych poprawek.
- Nagrywanie przy zgaszonym ekranie: usługa pierwszoplanowa typu „location” powinna utrzymać proces, BLE i GPS.
  Zachowanie WebView w tle różni się między wersjami Androida; przetestuj 5–10 min z ekranem zgaszonym i porównaj
  liczbę zgubionych pakietów („Odebrane pakiety / zgubione”).
- Bez zgody na lokalizację usługa w tle się nie uruchamia (Android 14+ jej wtedy nie pozwala); wtedy działa tylko
  „keep awake” (ekran nie gaśnie).
- GPS telefonu: zwykle 1 punkt/s. Dokładność zależy od modelu i od tego, czy telefon ma widok na niebo
  (nie w kieszeni pod kurtką, jeśli to możliwe).

## Funkcje (jak na desktopie)
Dyscypliny Carving/GS/SL (zmiana z ponowną analizą), kreator „Osie automatycznie…” (postój + pochylenie do przodu), wykrywanie skrętów z przechyłu,
zakładki Raport / Skręty (karty skrętów) / Sygnały (nakładanie serii, odczyt dotykiem) / Trend, GPS z telefonu, filtr historii, eksport CSV.

## Dwie nogi (zawsze)
Ekran Trening: kapsuły Lewa / Prawa (trybu jednej nogi i demo już nie ma), każda z własnym połączeniem, osiami i kalibracją (kreator osi uruchom osobno dla każdego czujnika).
Nie trzeba zmieniać firmware: przy łączeniu wybierasz z listy kolejno czujnik lewy i prawy. Zegary ESP32 wyrównuje `web/js/sync.js`
(czas odbioru pakietów w telefonie, offset = najmniejsze opóźnienie). Wskaźniki raportu pochodzą z lewej nogi; w zakładce Skręty jest porównanie nóg,
w Sygnałach serie „kąt prawej nogi” i „różnica kątów”, a CSV ma kolumny *2 dla drugiej nogi.
