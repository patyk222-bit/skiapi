// info.js — opisy wskaźników i wykresów (okno po dotknięciu kafelka): co to jest, skąd się bierze, do czego służy i na co uważać.
// Wzory są zgodne z analysis.js / gps.js / live.js. Opisy mają pomagać w samodzielnej interpretacji danych (bez rad treningowych).

export const INFO = {
  // ------------------------------------------------------------ Raport
  style_auto: {
    title: "Rozpoznany styl jazdy",
    what: "Aplikacja ma jeden tryb nagrywania. Po zjeździe sama rozpoznaje, czy to były długie łuki (Carving / GS), krótkie skręty (SL) czy jazda po muldach, i według tego stylu liczy oceny.",
    source: "Najpierw jeden wspólny próg wykrywa wszystkie skręty (8°, od 0,3 s). Potem liczone są trzy cechy: mediana czasu skrętu, średni maks. kąt krawędzi i poziom drgań. Zasady: Muldy = skręty krótsze niż 1,4 s, kąt poniżej 22° i drgania od 35/100; SL = skręty krótsze niż 1,4 s; GS = łuki 1,4–2,8 s z kątem od 28°; pozostałe = Carving. Pewność zależy od liczby skrętów i od tego, jak daleko cechy leżą od progów.",
    use: "Styl ustala progi wykrywania skrętów, zakres tempa, wartość odniesienia kąta krawędzi i wagi SPI. Dzięki temu nie musisz nic wybierać przed jazdą, a w Historii możesz filtrować zjazdy po stylu.",
    care: "To heurystyka do dostrojenia na prawdziwych przejazdach. Przy pewności „niska” (mało skrętów albo cechy blisko progu) sprawdź wynik. Jeśli styl jest zły, wybierz go ręcznie z listy „Styl” u góry wyników: zjazd przeliczy się z tym profilem, a „Automatycznie” przywraca rozpoznanie.",
  },
  ssi: {
    title: "SkiPerform Index (SPI)",
    what: "Jedna liczba podsumowująca cały zjazd. Około 100 pkt to umowny punkt odniesienia dla przeciętnego rekreacyjnego narciarza; więcej oznacza wyższy wynik.",
    source: "SPI = 70 + 0,9 × (Balans × w1 + Kontrola krawędzi × w2 + Kształt skrętu × w3 + Rytm × w4). Wagi w1…w4 zależą od rozpoznanego stylu: Carving 25/25/30/20 %, GS 20/30/30/20 %, SL 20/20/25/35 %, Muldy 30/15/20/35 %. Cztery składniki widać w „Rozbiciu na kategorie”.",
    use: "Do porównywania własnych zjazdów między sobą (ten sam stok, ten sam styl, ten sam montaż czujnika) i do wykresu Trend.",
    care: "To heurystyka, a nie oficjalna ocena techniki. Wartości odniesienia są punktem startowym i wymagają dostrojenia na prawdziwych przejazdach. Porównuj tylko zjazdy w tym samym stylu (filtr w Historii).",
  },
  cat_balance: {
    title: "Balans",
    what: "Jak spokojny jest sygnał pionowy z czujnika. Wysoki wynik = mało drgań.",
    source: "Balans = 100 − Poziom drgań. Poziom drgań to średnie odchylenie osi pionowej (az) od jej średniej ruchomej z 5 próbek, razy 40 (maks. 100).",
    use: "Do oceny, jak gładko but przejeżdża po śniegu na danym stoku i w danym sprzęcie.",
    care: "Na twardym, lodowatym lub rozjeżdżonym stoku wynik spada niezależnie od techniki. Luźno zamocowany czujnik też zawyża drgania.",
  },
  cat_edge: {
    title: "Kontrola krawędzi",
    what: "Jak duży kąt krawędzi osiągasz w stosunku do wartości odniesienia dla rozpoznanego stylu (Carving 25°, GS 35°, SL 30°, Muldy 20°).",
    source: "Kontrola krawędzi = średni kąt krawędzi ÷ wartość odniesienia × 100 (maks. 100). Odniesienie: Carving 25°, GS 35°, SL 30°.",
    use: "Do sprawdzenia, jak mocno narty są przechylane na tle wartości odniesienia stylu.",
    care: "Kąt jest szacowany z grawitacji na bucie, więc w skręcie zawiera też siły odśrodkowe. Dokładność w literaturze to ok. ±3–4°.",
  },
  cat_shape: {
    title: "Kształt skrętu",
    what: "Płynność łuku: im gładszy przebieg przyspieszenia bocznego w skręcie, tym wyższy wynik.",
    source: "Dla każdego skrętu: chropowatość = odchylenie przyspieszenia bocznego od jego wygładzonej wersji (okno 0,2 s) ÷ maksymalne przyspieszenie boczne w skręcie. Ocena skrętu = 100 × (1 − chropowatość ÷ 0,4), przycięta do 0–100. Kształt skrętu to średnia ocen wszystkich skrętów.",
    use: "Do porównywania, który skręt był gładszy, a który szarpany (kolumna Ocena w kartach skrętów).",
    care: "Garby, muldy i nierówny śnieg obniżają wynik, bo wprowadzają drgania do sygnału.",
  },
  cat_rhythm: {
    title: "Rytm",
    what: "Jak równo następują po sobie skręty (i, w GS/SL, czy mieszczą się w typowym czasie skrętu dla rozpoznanego stylu).",
    source: "Rytm = (1 − w) × Stałość + w × Tempo, gdzie Stałość = 100 − (odchylenie standardowe ÷ średnia) czasów między początkami kolejnych skrętów × 100. Waga tempa w: Carving 0, GS 0,3, SL 0,4.",
    use: "Do oceny regularności skrętów, np. na jednostajnym stoku.",
    care: "Przy zmianie nachylenia lub zatrzymaniach rytm naturalnie się rozjeżdża.",
  },
  edge_gauge: {
    title: "Średni kąt krawędzi (miernik)",
    what: "Ten sam średni kąt krawędzi co w kafelku, pokazany na skali. Biały znacznik to wartość odniesienia dla rozpoznanego stylu.",
    source: "Średnia z największych kątów przechyłu w każdym skręcie. Skala kończy się na 1,6 × wartości odniesienia.",
    use: "Szybkie porównanie z wartością odniesienia stylu: bliżej znacznika = bliżej wartości odniesienia.",
    care: "Patrz opis „Kąt krawędzi”.",
  },
  turns: {
    title: "Liczba skrętów",
    what: "Ile skrętów wykryła aplikacja w tym zjeździe.",
    source: "Skręt to okres na jednej krawędzi. Aplikacja liczy kąt przechyłu z grawitacji (wygładzony oknem 0,2 s), a granicę skrętu ustawia, gdy przechył zmienia znak po przekroczeniu progu (z histerezą). Najpierw jeden wspólny tryb (próg 8°, skręt od 0,3 s) wykrywa wszystko, żeby rozpoznać styl; potem skręty liczone są z progami rozpoznanego stylu: Carving i GS 10°, SL 10°, Muldy 7°; minimum czasu: Carving 0,5 s, GS 0,6 s, SL 0,3 s, Muldy 0,35 s.",
    use: "Do sprawdzenia poprawności wykrywania: jeśli liczba wygląda źle (np. 0 albo dużo za mało), najczęściej to złe mapowanie osi lub kalibracja.",
    care: "Bardzo płaskie skręty (poniżej progu) i pług są wykrywane słabo.",
  },
  cadence: {
    title: "Kadencja",
    what: "Ile skrętów na minutę wykonujesz.",
    source: "Kadencja = 60 ÷ średni odstęp w sekundach między początkami kolejnych skrętów.",
    use: "Do porównywania tempa skręcania na różnych stokach i w różnych stylach (SL zwykle ma wyraźnie wyższą kadencję niż GS).",
    care: "Wymaga co najmniej dwóch skrętów. Przerwy w jeździe zawyżają średni odstęp i zaniżają kadencję.",
  },
  edge_angle: {
    title: "Kąt krawędzi",
    what: "O ile średnio przechylasz narty na krawędź w szczycie skrętu.",
    source: "Dla chwili: kąt = arctg(przyspieszenie boczne ÷ √(przód² + pion²)) z akcelerometru w bucie (po kalibracji osi). Dla skrętu bierzemy największą wartość (wygładzoną 0,2 s), a tu średnią z takich maksimów. Znak: + w prawo, − w lewo.",
    use: "Do porównywania zjazdów i skrętów w lewo i w prawo oraz do sprawdzenia, jak blisko wartości odniesienia stylu jesteś.",
    care: "To oszacowanie z grawitacji, więc w mocnym skręcie wpływają na nie siły odśrodkowe. Prawdziwy kąt narty może się różnić o kilka stopni, a rozróżnienie cięcia od zsuwania wymaga GPS dużej dokładności.",
  },
  pitch: {
    title: "Pozycja przód/tył (pitch)",
    what: "Średni kąt pochylenia buta do przodu lub do tyłu względem pionu z kalibracji.",
    source: "Średnia z arctg(oś przód ÷ oś pion) ze wszystkich próbek, w stopniach.",
    use: "Do porównywania pozycji między zjazdami przy tym samym montażu czujnika.",
    care: "Wynik ma sens dopiero po kalibracji („Kalibracja montażu…” raz, potem „Kalibruj” przed treningiem). Wartość rzędu kilkudziesięciu stopni zwykle znaczy, że osie lub kalibracja nie zostały ustawione, a nie że but jest tak pochylony.",
  },
  tempo: {
    title: "Tempo (styl)",
    what: "Czy czasy Twoich skrętów mieszczą się w typowym zakresie dla rozpoznanego stylu.",
    source: "Dla każdego skrętu: 100, jeśli czas mieści się w zakresie (GS 1,4–2,8 s, SL 0,7–1,4 s, Muldy 0,5–1,2 s), a poza zakresem spada do 0 przy odchyleniu o połowę. Tempo to średnia ze wszystkich skrętów. Carving nie ma zakresu, więc zawsze daje 100.",
    use: "Do sprawdzenia, czy zjazd mieści się w „długości łuku” rozpoznanego stylu.",
    care: "Zakresy są orientacyjne. Zależą od stoku, prędkości i tyczkowania.",
  },
  edge_change: {
    title: "Zmiana krawędzi",
    what: "Jak szybko narta przechodzi z jednej krawędzi na drugą.",
    source: "95. percentyl z wartości bezwzględnej prędkości obrotu wzdłuż nart (żyroskop, oś Y), po wygładzeniu 5 próbek, w °/s.",
    use: "Do porównywania dynamiki przełożenia krawędzi, zwłaszcza w SL, gdzie szybka zmiana krawędzi jest ważna.",
    care: "Zależy od zakresu żyroskopu (±1000 °/s) i skali osi. Wynik porównuj tylko w tej samej konfiguracji czujnika.",
  },
  symmetry: {
    title: "Symetria",
    what: "Jak podobnie wypadają skręty w lewo i w prawo.",
    source: "Symetria = 100 − 2 × |średnia ocena skrętów w lewo − średnia ocena skrętów w prawo|. Przy skrętach tylko w jedną stronę wynik to 100.",
    use: "Do wykrycia, że jedna strona jest wyraźnie gorsza (np. 67 oznacza różnicę ok. 16 pkt w ocenie skrętów).",
    care: "Przy małej liczbie skrętów jedna strona może wyjść gorzej przypadkiem. Stok o nachyleniu bocznym także faworyzuje jedną stronę.",
  },
  vibration: {
    title: "Poziom drgań",
    what: "Ile drobnych, szybkich wstrząsów dociera do buta. Im wyższa liczba, tym więcej drgań.",
    source: "Średnie odchylenie osi pionowej od jej średniej ruchomej (5 próbek, 50 Hz), razy 40, maks. 100. Uwaga: wyższa wartość jest gorsza.",
    use: "Do porównywania stoków i warunków (twardy, rozjeżdżony śnieg daje więcej drgań) oraz sprzętu.",
    care: "Mocowanie czujnika też ma wpływ: luźny montaż zawyża drgania. Poziom drgań bezpośrednio obniża wynik Balansu.",
  },
  // ------------------------------------------------------------ GPS i trasa
  gps_max: {
    title: "Prędkość maksymalna (GPS)",
    what: "Największa prędkość zmierzona przez GPS telefonu w tym zjeździe.",
    source: "Prędkość z pomiaru Dopplera z GPS (jeśli telefon ją podaje) albo z odległości między punktami. Wartość to największa z zapisanych.",
    use: "Do porównywania prędkości na tym samym odcinku.",
    care: "GPS ma ok. 1 punkt na sekundę i błąd rzędu pojedynczych km/h; krótkie szczyty są wygładzone.",
  },
  gps_avg: {
    title: "Prędkość średnia (GPS)",
    what: "Średnia z prędkości we wszystkich zapisanych punktach GPS.",
    source: "Średnia arytmetyczna prędkości z punktów GPS, w km/h.",
    use: "Do ogólnego porównania tempa zjazdów.",
    care: "Wlicza się też postoje na starcie i mecie nagrania, więc wartość bywa niższa niż prędkość jazdy.",
  },
  gps_dist: {
    title: "Dystans (GPS)",
    what: "Długość przebytej trasy.",
    source: "Suma odległości między kolejnymi punktami GPS (wzór haversine).",
    use: "Do określenia długości zjazdu.",
    care: "Zakręty między punktami są ścinane, więc dystans jest lekko zaniżony.",
  },
  gps_drop: {
    title: "Spadek (GPS)",
    what: "O ile metrów w sumie zjechałeś w dół podczas nagrania.",
    source: "Suma spadków wysokości z GPS (wysokość wygładzona oknem 5 punktów).",
    use: "Do porównywania długości i stromości odcinków.",
    care: "Wysokość z GPS ma błąd kilkunastu metrów, więc na krótkich zjazdach wartość jest przybliżona.",
  },
  route_dist: {
    title: "Długość nitki",
    what: "Długość trasy widocznej na rzucie z góry.",
    source: "Suma odległości między kolejnymi punktami trasy w metrach od startu.",
    use: "Do porównania długości różnych przejazdów.",
    care: "Patrz opis dystansu GPS.",
  },
  route_drop: {
    title: "Przewyższenie",
    what: "Różnica między najwyższym i najniższym punktem trasy z GPS.",
    source: "Maksymalna minus minimalna wysokość z zapisanych punktów.",
    use: "Do oceny, jak dużą różnicę wysokości obejmuje zjazd.",
    care: "Wysokość z GPS jest mało dokładna.",
  },
  route_marks: {
    title: "Skręty na trasie",
    what: "Ile skrętów zostało naniesionych na rzut z góry (numery w początkach skrętów).",
    source: "Skręty z analizy zjazdu ustawione według czasu na trasie GPS.",
    use: "Do odnalezienia konkretnego skrętu na stoku.",
    care: "Pozycja skrętu ma dokładność GPS (kilka metrów).",
  },
  // ------------------------------------------------------------ Skręty
  turns_left: {
    title: "Lewe skręty",
    what: "Liczba skrętów w lewo.", source: "Skręty, w których przechył był ujemny (w lewo).",
    use: "Do porównania z liczbą skrętów w prawo.", care: "Na stoku z uskokiem lub trawersie liczby mogą się różnić z natury.",
  },
  turns_right: {
    title: "Prawe skręty",
    what: "Liczba skrętów w prawo.", source: "Skręty, w których przechył był dodatni (w prawo).",
    use: "Do porównania z liczbą skrętów w lewo.", care: "Patrz Lewe skręty.",
  },
  side_angle: {
    title: "Kąt L / P",
    what: "Średni największy kąt krawędzi osobno dla skrętów w lewo i w prawo.",
    source: "Średnia z |maksymalnego kąta| skrętów danej strony.",
    use: "Do wykrycia, że jedna strona jest przechylana mocniej.",
    care: "Różnica kilku stopni mieści się w błędzie oszacowania.",
  },
  side_score: {
    title: "Ocena L / P",
    what: "Średnia ocena płynności skrętów w lewo i w prawo.",
    source: "Średnia z ocen skrętów (0–100) danej strony; ocena opisana jest w „Kształt skrętu”.",
    use: "Do porównania, po której stronie skręty są gładsze.",
    care: "Patrz Symetria.",
  },
  side_time: {
    title: "Czas L / P",
    what: "Średni czas trwania skrętu w lewo i w prawo.",
    source: "Średnia z (koniec − początek) skrętów danej strony, w sekundach.",
    use: "Do wykrycia asymetrii rytmu.",
    care: "Na stoku o uskoku boku jedna strona jest naturalnie dłuższa.",
  },
  // ------------------------------------------------------------ Karta skrętu
  t_time: { title: "Czas skrętu", what: "Jak długo trwał skręt.", source: "Koniec − początek skrętu w sekundach.", use: "Do porównywania długości łuków.", care: "Skręty bardzo krótkie lub bardzo długie mogą być błędnie podzielone przy złej kalibracji." },
  t_angle: { title: "Kąt skrętu", what: "Największy kąt krawędzi w skręcie.", source: "Maksimum z wygładzonego (0,2 s) kąta przechyłu w skręcie.", use: "Do porównania skrętów między sobą.", care: "Patrz Kąt krawędzi." },
  t_accx: { title: "Accel X (przyspieszenie boczne)", what: "Największe przyspieszenie boczne buta w skręcie, w m/s².", source: "Maksimum z |ax| (po kalibracji) w czasie skrętu.", use: "Do oceny siły, z jaką but jest dociskany do krawędzi.", care: "Zawiera składową grawitacji (przechył), nie tylko siłę odśrodkową." },
  t_roll: { title: "Roll (żyroskop)", what: "Największa prędkość obrotu narty wzdłuż jej osi w skręcie, w °/s.", source: "Maksimum z |gy| w czasie skrętu.", use: "Do porównania, jak gwałtownie narta przechodzi na krawędź.", care: "Zależy od zakresu żyroskopu (±1000 °/s)." },
  t_jerk: { title: "Jerk RMS", what: "Miara szarpnięć: jak gwałtownie zmienia się przyspieszenie boczne. Niższa wartość = płynniej.", source: "Pierwiastek ze średniej kwadratów pochodnej przyspieszenia bocznego w czasie skrętu, w m/s³.", use: "Do porównania płynności skrętów.", care: "Szum czujnika i drgania śniegu także podnoszą wynik." },
  t_pitch: { title: "Pitch w skręcie", what: "Średni kąt pochylenia buta przód/tył w trakcie skrętu.", source: "Średnia z arctg(przód ÷ pion) w czasie skrętu.", use: "Do porównania pozycji w kolejnych skrętach.", care: "Patrz opis „Pozycja przód/tył”." },
  t_vavg: { title: "Prędkość średnia w skręcie", what: "Średnia prędkość GPS podczas skrętu.", source: "Średnia z interpolowanych punktów GPS w czasie skrętu.", use: "Do porównania prędkości w kolejnych skrętach.", care: "GPS ma ok. 1 punkt na sekundę, więc w krótkim skręcie to kilka punktów." },
  t_vmax: { title: "Prędkość maks. w skręcie", what: "Największa prędkość GPS podczas skrętu.", source: "Maksimum z interpolowanych punktów GPS w czasie skrętu.", use: "Do wskazania najszybszych fragmentów.", care: "Patrz wyżej." },
  t_radius: {
    title: "Promień skrętu ≈",
    what: "Oszacowany promień łuku, jaki narta zakreśliła w skręcie.",
    source: "Promień ≈ v² ÷ (g × tg θ), gdzie v to średnia prędkość GPS w skręcie, θ to największy kąt krawędzi (przycięty do 5–80°), g = 9,81 m/s². Obliczany tylko przy prędkości od 1 m/s.",
    use: "Do porównywania, jak ciasny był skręt (mniejszy promień = ciaśniejszy).",
    care: "Wzór zakłada, że narta tnie bez zsuwania. Przy zsuwaniu (ślizgu) prawdziwy promień jest większy. To przybliżenie, nie pomiar.",
  },
  // ------------------------------------------------------------ Historia / Trend
  hist_runs: { title: "Przejazdy", what: "Liczba zapisanych zjazdów w wybranym filtrze.", source: "Liczba zjazdów w pamięci aplikacji.", use: "Do orientacji, ile danych masz.", care: "Dane są w pamięci przeglądarki/aplikacji; eksportuj je do CSV." },
  hist_turns: { title: "Skręty (suma)", what: "Łączna liczba skrętów z zapisanych zjazdów.", source: "Suma liczby skrętów z listy zjazdów.", use: "Do orientacji w ilości jazdy.", care: "Zależy od jakości wykrywania w każdym zjeździe." },
  hist_ssi: { title: "Średni SPI", what: "Średni SkiPerform Index z wyświetlanych zjazdów.", source: "Średnia arytmetyczna SPI.", use: "Do ogólnego porównania okresów.", care: "Mieszanie stylów zaciera sens. Użyj filtra stylu." },
  // ------------------------------------------------------------ Wykresy
  chart_edge: {
    title: "Wykres: kąt krawędzi w czasie",
    what: "Kąt krawędzi w kolejnych chwilach zjazdu. Zielone tło = skręt w prawo, pomarańczowe = skręt w lewo.",
    source: "Kąt przechyłu liczony z grawitacji (wygładzony oknem 0,2 s) dla każdej próbki 50 Hz.",
    use: "Do zobaczenia kształtu każdego skrętu: dotknij i przesuń palcem po wykresie, a pod nim pokaże się dokładny czas, kąt, przyspieszenie boczne, prędkość i numer skrętu.",
    care: "Znak: + w prawo, − w lewo.",
  },
  chart_hist: {
    title: "Wykres: rozkład kątów krawędzi",
    what: "Ile skrętów miało największy kąt w danym przedziale (słupek co 10°).",
    source: "Wartości bezwzględne maksymalnych kątów wszystkich skrętów w zjeździe.",
    use: "Do zobaczenia, jak zróżnicowane są kąty. Dotknij słupka, żeby zobaczyć przedział i numery skrętów.",
    care: "Przy małej liczbie skrętów histogram jest nierówny.",
  },
  chart_trend: {
    title: "Wykres: trend SPI",
    what: "SPI kolejnych zjazdów (do 10 ostatnich). Kolor kropki: niebieski Carving, fioletowy GS, żółty SL.",
    source: "Wartość SPI zapisanych zjazdów w kolejności czasu. Linia przerywana to 100 pkt.",
    use: "Do obserwowania zmian między zjazdami. Dotknij kropki, żeby zobaczyć zjazd, datę i styl.",
    care: "Porównuj zjazdy w tym samym stylu i na podobnym stoku.",
  },
  chart_route: {
    title: "Rzut z góry: nitka jazdy",
    what: "Trasa zjazdu z GPS widziana z góry (północ u góry), z START i META oraz numerami skrętów.",
    source: "Punkty GPS telefonu zamienione na metry od startu; kolor z prędkości, kąta krawędzi z czujników albo kierunku skrętu.",
    use: "Do zobaczenia, gdzie na stoku był który skręt. Dotknij trasy, żeby zobaczyć czas, dystans, prędkość, kąt i numer skrętu w tym punkcie.",
    care: "GPS ma ok. 1 punkt na sekundę, więc łuki są wygładzone. To przybliżona nitka.",
  },
  chart_signals: {
    title: "Eksplorator sygnałów",
    what: "Wiele serii (przyspieszenie boczne, kąt krawędzi, dynamika, prędkość obrotu, GPS…) na wspólnej osi czasu.",
    source: "Serie liczone z próbek czujnika; wybierasz je listą pod wykresem.",
    use: "Dotknij i przesuń palcem, żeby odczytać dokładne wartości wszystkich wybranych serii w tej samej chwili.",
    care: "Przy „Normalizuj” każda seria ma własną skalę, więc porównuj kształty i momenty, a wartości czytaj z podpisu pod wykresem.",
  },
  // ------------------------------------------------------------ Trening na żywo
  live_edge: { title: "Kąt krawędzi (na żywo)", what: "Aktualny kąt przechyłu nogi, wygładzony, z literą strony: L = w lewo, P = w prawo.", source: "arctg(przyspieszenie boczne ÷ √(przód² + pion²)) z bieżącej próbki, wygładzony wykładniczo (współczynnik 0,25).", use: "Do szybkiego sprawdzenia, czy czujnik ma sensowne osie: po przechyleniu buta w prawo wartość powinna rosnąć z literą P.", care: "To podgląd, nie wynik analizy. W ruchu zawiera siły odśrodkowe." },
  live_load: { title: "Przeciążenie (na żywo)", what: "Jak mocno but jest obciążany w g. 1,00 g to spokojnie stojący but.", source: "Długość wektora przyspieszenia |a| ÷ 9,81 m/s², wygładzona wykładniczo (0,2).", use: "Do sprawdzenia, jak rosną siły w skręcie i na muldach.", care: "Pomiar na bucie nie widzi kolana, więc pokazuje to, co dociera do buta." },
  live_max: { title: "Maks. kąt z 8 s", what: "Największy kąt krawędzi z ostatnich 8 sekund.", source: "Maksimum z |kąta| wygładzonego w oknie 8 s.", use: "Do porównania ostatnich skrętów bez patrzenia w wykres.", care: "Po 8 s stary szczyt znika z okna." },
  live_lat: { title: "Przyspieszenie boczne (na żywo)", what: "Bieżące przyspieszenie boczne buta w m/s².", source: "Oś X akcelerometru po kalibracji.", use: "Do kontroli reakcji czujnika na przechył.", care: "Zawiera składową grawitacji." },
  live_pitch: { title: "Pitch (na żywo)", what: "Bieżące pochylenie buta do przodu/tyłu w stopniach.", source: "arctg(przód ÷ pion) z bieżącej próbki.", use: "Do sprawdzenia kalibracji: po kalibracji na stojąco wartość powinna być bliska 0.", care: "Wartość daleka od 0 przy stojącym bucie oznacza zły montaż lub brak kalibracji." },
  live_yaw: { title: "Obrót (yaw) na żywo", what: "Bieżąca prędkość obrotu wokół osi pionowej, w °/s.", source: "Oś Z żyroskopu po kalibracji.", use: "Do kontroli reakcji czujnika na obrót buta.", care: "Zależy od kalibracji żyroskopu na postoju." },
  live_gap: {
    title: "Różnica kątów nart",
    what: "O ile stopni różnią się bieżące kąty krawędzi lewej i prawej nogi.",
    source: "|kąt lewej − kąt prawej|. Zielono do 3°, bursztynowo do 6°, czerwono powyżej. Ostrzeżenie, gdy narty są przechylone w przeciwne strony.",
    use: "Do kontroli, czy narty są prowadzone równolegle. Przy przeciwnych znakach (powyżej 8°) zrób „Kalibrację montażu”.",
    care: "Przy różnych montażach czujników i różnych kalibracjach różnica może wynikać z ustawienia, a nie z jazdy.",
  },
  basic_hz: { title: "Hz (częstotliwość)", what: "Ile próbek na sekundę dociera z czujnika.", source: "Liczba próbek z ostatnich 2 s ÷ czas między pierwszą i ostatnią. Nominalnie 50 Hz.", use: "Do sprawdzenia stabilności Bluetooth.", care: "Wyraźnie mniej niż 50 Hz oznacza gubienie pakietów." },
  basic_n: { title: "Próbki", what: "Ile próbek odebrano od połączenia czujnika.", source: "Licznik odebranych próbek.", use: "Do kontroli, że dane płyną.", care: "Zeruje się przy ponownym połączeniu danej nogi." },
  basic_angle: { title: "Kąt teraz", what: "Bieżący kąt krawędzi nogi.", source: "Jak „Kąt krawędzi (na żywo)”.", use: "Do szybkiego odczytu.", care: "Podgląd." },
  basic_max: { title: "Maks. kąt sesji", what: "Największy kąt krawędzi od połączenia.", source: "Maksimum z |kąta| od startu połączenia.", use: "Do orientacji, jak mocno przechylano narty.", care: "Pojedyncze szarpnięcie może zawyżyć wartość." },
  basic_load: { title: "Maks. obciążenie", what: "Największe przeciążenie od połączenia, w g.", source: "Maksimum z |a| ÷ 9,81 m/s².", use: "Do zobaczenia mocnych uderzeń.", care: "Uderzenia buta o twardy przedmiot też je podnoszą." },
};

/** Podpowiedzi zależne od wartości (np. podejrzanie duży pitch). Zwraca tekst albo null. */
export function dynamicHint(key, value) {
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n)) return null;
  if (key === "pitch" && Math.abs(n) > 45) return `Twoja wartość (${n.toFixed(1)}°) jest bardzo duża: przy dobrze ustawionych osiach pochylenie buta zwykle mieści się w kilkudziesięciu stopniach co najwyżej. Zrób „Kalibrację montażu…”.`;
  if (key === "symmetry" && n < 80) return `Wynik ${n.toFixed(0)} oznacza średnią różnicę ok. ${((100 - n) / 2).toFixed(0)} pkt między ocenami skrętów w lewo i w prawo.`;
  if (key === "turns" && n === 0) return "Brak wykrytych skrętów. Zwykle znaczy to złe mapowanie osi, brak kalibracji albo zbyt płaską jazdę (próg 10°).";
  if (key === "vibration" && n >= 55) return "Wysoki poziom drgań. Może to wynikać ze stoku i warunków, ale też z luźnego mocowania czujnika.";
  return null;
}
