# OctoCode

[English](README.md) · **Polski** · [Wyniki testów](docs/TESTY.md)

OctoCode łączy lokalne OpenCode z siedmioma czatami w Firefoksie. Domyślny interfejs działa w Electronie i React. Proces Rust obsługuje rozmowy, pliki, komendy i subagentów.

![OctoCode z historią sesji po lewej, wynikiem npm test w rozmowie i zmianami w dwóch plikach po prawej](docs/screenshots/chat.png)

## Instalacja

```bash
curl -fsSL https://raw.githubusercontent.com/vSake-clean/OctoCode/main/install.sh | bash
```

**Bez kompilowania:** pobierz `.deb` albo przenośne `.tar.gz` z [wydań](https://github.com/vSake-clean/OctoCode/releases/latest). Mają w sobie Electron i wymagają Debiana 13, Ubuntu 24.04 lub nowszych na komputerze 64-bitowym (glibc 2.39). Na Ubuntu wybierz `.deb`: system blokuje piaskownicę rozpakowanych aplikacji Electrona, więc przenośna wersja poprosi tam o jedną dodatkową komendę.

```bash
sudo apt install ./octocode_4.0.0_amd64.deb
```

Komenda z `install.sh` buduje program ze źródeł. Skrypt sprawdza wymagania, pobiera kod do `~/OctoCode`, buduje go i dodaje skrót w menu i na pulpicie. Nie używa sudo. Uruchom go ponownie, żeby zaktualizować. Inny folder ustawisz w `OCTOCODE_DIR`.

Potrzebujesz Linuksa z X11 lub Waylandem, Git, kompilatora C, Rusta z Cargo i Node.js 20.19+ lub 22.12+.

Możesz też zbudować i uruchomić aplikację ręcznie:

```bash
git clone https://github.com/vSake-clean/OctoCode.git && cd OctoCode && ./run.sh
```

Interfejs jest po polsku albo angielsku. Idzie za językiem systemu, a zmienisz go w **Ustawienia → Wygląd → Język**.

## Misja w akcji

![Misja planuje, buduje, naprawia nieudane sprawdzenie i kończy](docs/screenshots/mission.gif)

_Prawdziwy przebieg misji, z atrapami modeli zamiast kont._

## Zrzuty ekranu

| Nowe zadanie | Ustawienia |
| --- | --- |
| ![Nowe zadanie](docs/screenshots/start.png) | ![Ustawienia](docs/screenshots/settings.png) |
| Misja | Pluginy |
| ![Misja](docs/screenshots/mission.png) | ![Pluginy](docs/screenshots/plugins.png) |
| Jasny motyw | Scenki Octo |
| ![Jasny motyw](docs/screenshots/light.png) | ![Scenki Octo](docs/screenshots/octo.png) |

<img src="docs/screenshots/narrow.png" width="370" alt="Wąskie okno">

_Zrzuty pokazują interfejs React z przykładowym projektem Atlas._

## Start

W katalogu projektu uruchom `./run.sh`. Za pierwszym razem skrypt instaluje zależności npm, buduje Rust, sprawdza typy i tworzy paczkę Vite. Potem korzysta z istniejących plików. Potrzebujesz Linuksa z X11 lub Waylandem, stabilnego Rusta z Cargo, Node.js 20.19+ lub 22.12+, npm, Git oraz bibliotek systemowych wymaganych przez Electron i egui. Czysta instalacja wymaga dostępu do rejestrów i dystrybucji Electrona.

| Polecenie | Wynik |
| --- | --- |
| `./run.sh` | Buduje aplikację i otwiera okno Electron |
| `./run.sh --legacy` | Uruchamia dotychczasowe egui |
| `./build.sh` | Buduje obie części bez otwierania okna |
| `./install-desktop.sh` | Dodaje skrót OctoCode w menu i na pulpicie |
| `./paczka.sh` | Buduje `.deb` i przenośne archiwum w `dist-paczki/` |
| `./test.sh` | Buduje, sprawdza paczkę rozszerzenia i uruchamia testy Rust, Node i React |
| `npm run screenshots` | W sesji graficznej otwiera projekt testowy i zapisuje obrazy PNG w `docs/screenshots/` |

Obie wersje korzystają z tych samych rozmów i portu mostu. Zamknij poprzednią przed zmianą interfejsu. Przy pierwszym starcie bez zapisanego stanu wybrany jest agent plan i pytanie o zgodę na polecenia WWW. W istniejącym profilu obowiązują zapisane ustawienia.

## Okno

Po lewej są otwarte zadania i historia. Znacznik `ds` oznacza DeepSeek. Motyw jasny, ciemny lub systemowy wybierzesz w ustawieniach. W środku rozwiń wiersz narzędzia, żeby zobaczyć jego wejście i log. Z prawej panel „Zmiany” pokazuje różnicę względem HEAD oraz nowe pliki. Podgląd obejmuje do 60 plików i skraca długie różnice. Przy szerokości poniżej 1040 px zmiany wysuwają się z prawej, a poniżej 740 px lista sesji z lewej. Najedź na ikonę SVG, aby zobaczyć opis.

## Octo

Ośmiorniczka ma 80 scenek: praca, komendy, morze, pogoda, zabawa, kosmos, święta i nastroje. Stoi pod ostatnią wiadomością i podczas pracy agenta gra jedną po drugiej: najpierw dobraną do wykonywanej komendy, potem inne. Przy `git merge` łączy gałęzie, przy `git push` wypycha paczki do chmury, przy `npm install` rozpakowuje pudełko, a łańcuch `commit && push` odgrywa po kolei. Konflikt i oblane testy mają własne scenki. Komenda czekająca na zgodę niczego nie uruchamia. Między zadaniami robi dłuższe przerwy i zagląda do kalendarza. Scenki płynnie przechodzą jedna w drugą. Kliknięcie odpala losową. Częstość i wszystkie animacje ustawisz w **Ustawienia → Wygląd**.

![Galeria scenek Octo](docs/screenshots/octo.png)

## Pluginy

W **Pluginy** instalujesz, wyłączasz i usuwasz dodatki: wbudowane albo z własnego folderu. Pierwszy to **Nadzorca Codex**. DeepSeek czyta wybraną sesję Codex z aplikacji ChatGPT i pisze do niej, aż spełni Twoje instrukcje. Zawraca ją na temat, wznawia pracę po odnowieniu limitu i może pisać cyklicznie, na przykład co 300 minut. Po odmowie wysyła najwyżej dwa rzeczowe wyjaśnienia, potem pyta Ciebie.

W katalogu są 23 pluginy w działach AI, Kod, Praca i System, między innymi recenzent zmian, rada modeli, kolejka zadań, strażnik testów, skaner sekretów i statystyki.

![Lista pluginów z wyszukiwarką i działami](docs/screenshots/plugins.png)

**Kronikarz Obsidian** po zakończeniu sesji prosi DeepSeeka o streszczenie i zapisuje notatkę w sejfie, z odnośnikiem w notatce dziennej.

### Powiadomienia na telefon

Plugin wysyła krótką wiadomość przez [ntfy](https://ntfy.sh) albo Twojego bota Telegram, gdy misja się skończy lub utknie albo gdy komenda za długo czeka na zgodę. Możesz też włączyć powiadomienie o końcu dłuższej odpowiedzi. Nic nie wychodzi, dopóki nie ustawisz kanału i nie naciśniesz **Wyślij próbne**. Treść jest ogólna, np. „Misja skończona”, a tytuł rozmowy dodajesz osobnym przełącznikiem. Temat na ntfy.sh jest publiczny dla każdego, kto go zna, więc zostaw długi, wylosowany. Działa tylko, gdy OctoCode jest włączony. Zgodę na komendę z telefonu dasz w aplikacji na telefon opisanej niżej.

Instrukcje obu pluginów i opis tworzenia własnych: [plugins/README.pl.md](plugins/README.pl.md).

## Aplikacja na telefon

Aplikacja na Androida pokazuje na telefonie to samo okno OctoCode. Wszystko, co tam robisz, idzie najpierw do komputera i tam się wykonuje: rozmowy, silniki, misje, pluginy, zgody na komendy i wszystko, co dojdzie do okna później. Do tego telefon ma przycisk mikrofonu, który zamienia mowę na tekst w polu wiadomości, oraz rozmowę głosową: mówisz, a odpowiedź jest czytana na głos.

**Połączenie raz na zawsze:**

1. Zbuduj aplikację przez `android/build.sh` (Android SDK build-tools i JDK 17 albo 21, bez Gradle, działa bez sieci) i zainstaluj ją przez `adb install -r android/build/octocode-telefon.apk`. `./paczka.sh` też kładzie `octocode-telefon-<wersja>.apk` w `dist-paczki/`, gdy jest SDK.
2. Na komputerze otwórz **Ustawienia → Telefon** i włącz **Pozwól łączyć się telefonom w tej sieci**. Domyślnie jest wyłączone.
3. Otwórz aplikację na telefonie. Sama znajdzie komputer w sieci albo wpiszesz adres z ustawień. Oba ekrany pokazują ten sam sześciocyfrowy kod: kliknij **Zezwól** na komputerze.

Potem aplikacja łączy się sama, także wtedy, gdy komputer dostanie nowy adres w sieci. Telefon i komputer muszą być w tej samej sieci Wi-Fi albo w tej samej sieci Tailscale. Port 8768 musi być otwarty dla TCP i UDP. `OCTOCODE_PHONE_PORT` zmienia port, ale wtedy adres trzeba wpisać w telefonie ręcznie. Przy ufw wpuść swoją sieć, np. `sudo ufw allow from 192.168.1.0/24 to any port 8768`. Przez USB bez Wi-Fi uruchom `adb reverse tcp:8768 tcp:8768` i wpisz w aplikacji `127.0.0.1:8768`. Po sparowaniu aplikacja sama znajdzie komputer w Wi-Fi.

**Głos:**

- **Dyktowanie**: przycisk mikrofonu obok Wyślij. Słucha także przez przerwy, aż dotkniesz go ponownie.
- **Rozmowa głosowa**: przycisk z falą dźwięku na górze. Zacznij nową rozmowę głosową, w której silnik wie, że jego odpowiedź będzie czytana, i zadaje jedno pytanie, gdy czegoś nie wie, albo mów w bieżącej rozmowie, gdzie agent może też działać na komputerze. Odpowiedź jest czytana zdanie po zdaniu, bez kodu. **Bez rąk** po każdej odpowiedzi znów słucha. Dotknięcie mikrofonu w trakcie czytania przerywa je. Komenda czekająca na zgodę jest zapowiadana, ale zgodę dajesz dotknięciem, nigdy głosem.
- Rozpoznawanie mowy i czytanie robią usługi telefonu, zwykle Google, więc Twoja mowa trafia do tej usługi. Bez mikrofonu albo bez zgody na niego działa cała reszta.

**Bezpieczeństwo:** połączenie to HTTPS z certyfikatem, który komputer tworzy sam dla siebie. Aplikacja zapamiętuje przy parowaniu jego odcisk SHA-256 i odrzuca każdy inny, a kod na obu ekranach wynika z tego odcisku, więc urządzenie podszywające się pod komputer pokaże inny kod. Telefon trzyma losowy klucz, a komputer tylko jego skrót. Sparowany telefon może wszystko, co okno, także uruchamiać komendy, więc zgubiony telefon usuń w **Ustawienia → Telefon**. Nie ma pośrednika w internecie.

**Przeglądarka zamiast aplikacji** (iPhone albo inny telefon): otwórz `https://<adres>:8768` z ustawień, zaakceptuj ostrzeżenie o certyfikacie i poproś o dostęp. Przeglądarka nie widzi certyfikatu, więc nie ma kodu do porównania: sprawdź, czy odcisk pokazany przez przeglądarkę zaczyna się tak samo jak w ustawieniach. Głos działa tylko tam, gdzie przeglądarka go obsługuje.

## Silniki

Wybierz silnik pod polem wiadomości albo wpisz `/silnik <nazwa>`. Bezpośrednie skróty to `/opencode`, `/deepseek`, `/claude`, `/gemini`, `/chatgpt`, `/qwen`, `/zai` i `/kimi`.

### OpenCode

Zainstaluj CLI pod `~/.opencode/bin/opencode`, dodaj je do PATH lub ustaw `OCTOCODE_OPENCODE`. OctoCode używa `opencode run --format json --auto`, modelu z `-m` i kontynuacji z `-s`. Uprawnienia i czas działania narzędzi OpenCode kontroluje CLI. Opcja `/approve` dotyczy poleceń powłoki z czatów WWW.

### Firefox

Pobierz podpisany przez Mozillę plik `octocode-firefox-1.16.xpi` z [wydań](https://github.com/vSake-clean/OctoCode/releases/latest). W Firefoksie otwórz `about:addons`, kliknij koło zębate, wybierz „Zainstaluj dodatek z pliku…” i wskaż ten plik. Zaloguj się do wybranych usług w tym samym profilu. Do pracy nad kodem wczytaj `extension/manifest.json` tymczasowo w `about:debugging#/runtime/this-firefox`. Szczegóły są w [opisie rozszerzenia](extension/README.md).

Claude i Gemini działają przez karty przeglądarki. Model wybierasz na stronie. Przełącznik myślenia jest dostępny dla DeepSeek, Qwen, Z.ai, ChatGPT i Kimi. DeepSeek, Claude i Gemini mają obsługę przycisku Continue przy najnowszej odpowiedzi, z limitem ośmiu kontynuacji. Selektory stron wymagają weryfikacji po zmianach w serwisach.

Wiadomości, załączniki, instrukcje projektu i wyniki narzędzi docierają do wybranej usługi. Instrukcja nyx jest pobierana z `~/.config/opencode/agents/nyx.md` i trafia do czatu WWW. OctoCode nie pokazuje jej jako wiadomości użytkownika. Nie umieszczaj w niej sekretów. Korzystaj z zaufanych projektów i sprawdź zasady wybranej usługi.

W trybie plan polecenia są tylko wyświetlane. W build i nyx ustaw `/approve on`, aby wybrać „Uruchom” albo „Odrzuć” dla każdej komendy. „Pomiń komendę” kończy wybrany proces. Po 60 sekundach OctoCode przerywa polecenie i zachowuje częściowy wynik.

Jeśli OctoCode po ośmiu próbach odczytu nadal wykrywa niedokończoną komendę, przerywa krok i pomija wszystkie polecenia z tej odpowiedzi.

### Test stron

W „Ustawienia → Silniki” albo po wpisaniu `/test-stron` widać, które strony i OpenCode są gotowe. „Sprawdź karty” nic nie wysyła, pokazuje tylko to, co zgłasza rozszerzenie Firefoksa. „Wyślij próbne pytanie” prosi każdy zaznaczony silnik o jedno słowo w nowym czacie i sprawdza, czy odpowiedź wróciła cała. Zużywa po jednej wiadomości z limitu konta, więc najpierw prosi o potwierdzenie. Pyta po jednym silniku naraz, każdy do minuty, pomija strony, na których trwa praca, i da się przerwać. Ostatni wynik, czas odpowiedzi i konkretna rada, na przykład gdzie się zalogować, zostają na liście po restarcie.

## Rozmowy

Ctrl+N tworzy zadanie. Enter w trakcie odpowiedzi dodaje wiadomość do kolejki. Możesz ją edytować, usunąć albo wysłać od razu. Esc zatrzymuje przebieg i wstrzymuje kolejkę. Nazwę zmienisz ołówkiem lub przez `/rename <nazwa>`. Kosz usuwa lokalny zapis rozmowy po potwierdzeniu. Dla sesji pochodzącej wyłącznie z CLI usuwa ją z OpenCode. Czat na stronie WWW pozostaje.

## Tryby pracy i subagenci

Tryb wybierasz chipem `tryb:` albo komendą `/tryb [solo|plan|orkiestra]`. Silniki dla ról ustawiasz w ⚙ → Orkiestracja.

- **solo**: jeden silnik, jak zwykle. Agent sam może zlecać subagentów.
- **planer → wykonawca (→ recenzent)**: planer (agent plan) pisze plan, wykonawca (agent build) go realizuje, a opcjonalny recenzent sprawdza wynik i odsyła poprawki (maks. N rund).
- **orkiestrator**: dostaje listę włączonych silników i to, do czego się nadają, rozbija cel na zadania i deleguje je.

Każdy silnik może zlecać pracę każdemu:

````
```subagent qwen
Zbadaj temat A i podaj 2 fakty.
```
```subagent opencode/big-pickle#high
Napisz testy do src/web.rs.
```
```ask chatgpt
Czy ta nazwa funkcji jest czytelna?
```
````

- ```subagent [silnik]: samodzielne zadanie z narzędziami. Bez silnika używany jest domyślny silnik subagentów. Wynik wraca jako `[WYNIK SUBAGENTA]`.
- ```ask <silnik>: szybkie pytanie o drugą opinię, bez wykonywania komend. Odpowiedź wraca jako `[ODPOWIEDZ <silnik>]`.
- Subagenci web dostają osobne karty (otwierane w tle). Naraz działa do `/agents <1-50>` subagentów (domyślnie 5), a reszta czeka.
- Dla opencode OctoCode sprawdza końcowy tekst tury, uruchamia bloki i wysyła raport jako kolejną wiadomość w tej samej sesji.
- `/swarm <cel>` każe agentowi rozbić projekt na role i zlecić je równolegle.

**Drzewo zadań** (przycisk „Zadania” nad polem wpisywania) pokazuje tury, planera, wykonawcę, recenzenta, subagentów i zmiany silnika: status, silnik i czas.
Klik w węzeł przewija czat do odpowiedniego wiersza i go rozwija. Drzewo zapisuje się razem z rozmową.

## Automatyczna zmiana modelu lub silnika

W ⚙ → Zmiana silnika po błędach ustawiasz łańcuch zapasowy (np. `opencode/big-pickle` → `opencode/deepseek-v4.1-flash-free` → `qwen`) i progi:

- **błąd silnika** (limit darmowego modelu, 429, brak dostępu, brak modelu, brak rozszerzenia): od razu następny silnik.
  Przejściowe błędy (timeout, zerwane połączenie) są najpierw ponawiane R razy (domyślnie 2).
- **AI się zapętla**: X nieudanych narzędzi z rzędu (domyślnie 5) albo ta sama komenda z tym samym błędem 3 razy.
  Bieżąca odpowiedź jest przerywana, a następny silnik dostaje `[PRZEKAZANIE OD OCTOCODE]` z zadaniem i ostatnimi błędami.

Zmiana opencode → opencode zostaje w tej samej sesji (`-s`) z nowym `-m`. Zmiana na silnik innego rodzaju przenosi skrót rozmowy.
W czacie pojawia się wiersz `fallback -> silnik` (po rozwinięciu widać powód), a w drzewie węzeł zmiany. Wyłączasz to komendą `/fallback off` albo w ustawieniach.

## Własne instrukcje i komendy

**Instrukcje** (jak CLAUDE.md):

- globalne: `~/.config/octocode/OCTO.md` (edytor w ⚙ → Instrukcje),
- projektu: `<katalog roboczy>/OCTO.md`,
- dla silników web dodatkowo `AGENTS.md` i `CLAUDE.md` z katalogu roboczego (opencode czyta je sam).

Trafiają do promptu każdego agenta, także subagentów. `/instrukcje` pokazuje aktywne pliki, a `/init` prosi agenta o napisanie `OCTO.md` dla projektu.

**Własne komendy**: pliki `*.md` w `<katalog>/.octocode/commands/`, `~/.config/octocode/commands/` i (tylko odczyt) `~/.config/opencode/commands/`.
Nazwa pliku to nazwa komendy; komendy pojawiają się na liście `/` obok wbudowanych.

```markdown
---
description: notatka w sejfie
engine: qwen        # opcjonalnie: silnik dla tej komendy
agent: build        # opcjonalnie
mode: solo          # opcjonalnie
---
Utworz notatke o: $ARGUMENTS
```

W treści działają `$ARGUMENTS` oraz `$1`…`$9`. Gdy treść ich nie zawiera, argumenty są doklejane na końcu. `/komendy` pokazuje katalogi i listę.

## Misja (`/mission`)

`/mission <co zbudować>` prowadzi pracę od celu do sprawdzonej aplikacji. Silnik układa plan, a OctoCode pilnuje kolejności, plików i limitów oraz sam uruchamia komendy sprawdzające.

![Panel misji: postęp, etapy, aktywni agenci i nieudana próba przekazana mocniejszemu modelowi](docs/screenshots/mission.png)

- **Dobór silników**: podstawę robią najsłabsze silniki, dalsze etapy coraz mocniejsze, a recenzję i wykończenie najmocniejszy dostępny. Zadanie, które nie przeszło sprawdzenia, dostaje silnik z wyższego poziomu. Silnik z wyczerpanym limitem wypada z przebiegu.
- **Poziomy** ustawisz w zakładce „Misja”. Domyślny podział to wybór autorów. Modele płatne obciążają Twoje konto, więc te, których misja ma nie ruszać, wpisz w „Nie używaj w misji”.
- **Równoległość**: zadania na różnych plikach idą naraz, do limitu agentów z ustawień.
- **Pomoc innych modeli**: agent zadania, np. DeepSeek, może sam zapytać inny model albo oddać mu część pracy na plikach swojego zadania. Wezwani są widoczni pod zadaniem. Najwyżej 4 rundy po 4 zlecenia, tylko silniki z listy misji.
- **Zrób tak jak na obrazku**: dołącz obraz do `/mission` albo wpisz `/mission wzór <plik albo adres> <cel>`. Po budowie OctoCode fotografuje aplikację, pokazuje oba obrazy modelowi, który widzi, i oddaje różnice do naprawy, najwyżej 3 rundy.
- **Koniec**: misja jest gotowa dopiero, gdy wszystkie komendy sprawdzające przejdą. Jeśli którejś nie uruchomiono, panel pokaże „Bez pełnego sprawdzenia”.
- **Sterowanie**: przyciski Pauza, Raport i Zatrzymaj albo `/mission pauza`, `wznow`, `stop`, `raport`. Po zamknięciu programu misja czeka na wznowienie. Raport trafia do `.octocode/raport-misji.md`.
- **Wyniki**: ta sama zakładka pokazuje, jak silniki naprawdę wypadają w misjach, osobno na każdym poziomie: zaliczone od razu, po poprawkach, nieudane, awarie, średni czas i ostrożna ocena (dolna granica przedziału Wilsona 95%, więc kilka szczęśliwych prób nie daje wysokiej). Liczą się tylko próby sprawdzone komendą oraz plany, które sprawdza program. Recenzje, zadania bez sprawdzenia i polecenia, które odrzucisz, się nie liczą. Przełącznik „Układaj kolejność według wyników” jest domyślnie wyłączony. Po włączeniu wyniki zmieniają kolejność w poziomie od 5 prób, a poziom najwyżej o jeden i tylko przy wyraźnej próbie (np. 12 z 12 albo 1 z 8). Silniki wpisane przez Ciebie pełną nazwą i lista pominiętych zawsze mają pierwszeństwo. Zakładka mówi, który silnik został przesunięty i dlaczego. Wyniki zostają na Twoim komputerze w pliku `wyniki.json`.
- **Cofanie**: przed każdym zadaniem, które może zmieniać pliki, OctoCode zapisuje punkt przywracania. Przycisk ze strzałką przy zadaniu („Wróć do stanu sprzed tego zadania”) albo `/mission cofnij <zadanie>` przywraca zmienione i usunięte pliki, usuwa te, które powstały później, i zwraca do kolejki to zadanie oraz wszystko, co wtedy nie było skończone. Znikają też Twoje późniejsze zmiany, ale każde cofnięcie odwrócisz przyciskiem „Odwróć cofnięcie” albo `/mission przywroc`. Punkty leżą obok stanu misji, poza projektem: historia, indeks, gałęzie i stash Twojego Gita zostają bez zmian, a folder nie musi mieć Gita. Plików ignorowanych przez Git, `node_modules`, `target`, `dist`, `.venv`, `.octocode` i osobnych repozytoriów w podkatalogach cofanie nie rusza. Powyżej 200 MB albo 20 000 plików punktu nie ma, a misja idzie dalej z uwagą. Usunięcie rozmowy usuwa jej punkty.
- **Wydanie**: misja kończy się gotową aplikacją na dysku i na życzenie paczką `tar.gz`. Znane komendy publikujące, np. `git push` i `npm publish`, są blokowane. To zabezpieczenie przed pomyłką modelu, nie piaskownica.

Misja nie działa w katalogu domowym. W trybie plan tylko układa plan.

### Zdjęcia robione przez agentów

Agent może sfotografować to, co buduje, albo podaną stronę: `bin/octo-zdjecie <adres | plik>`, z opcjami `--telefon`, `--cala`, `--szer`, `--wys` i `--czekaj`. Obrazy trafiają do `.octocode/zdjecia`, poza Gitem, i widać je w rozmowie. ChatGPT, Claude, Gemini, Qwen i Kimi dostają obraz do obejrzenia. DeepSeek i Z.ai dostają opis: wymiary, wystającą treść, błędy konsoli i widoczny tekst, a zdjęcie mogą pokazać innemu modelowi. Narzędzie działa bez okna i bez Twoich ciasteczek, więc nie zobaczy stron za logowaniem ani pulpitu. Pulpit opisuje następna część.

### Sterowanie pulpitem

Agenci mogą patrzeć na Twój prawdziwy ekran, a jeśli pozwolisz, także klikać, pisać, przewijać, przeciągać i przytrzymywać klawisze, podobnie jak Skydive od OpenAI. Włączasz to w **Ustawienia → Pulpit**: *Nic* (domyślnie), *Tylko patrzeć* (zrzuty i lista okien) albo *Patrzeć i sterować*.

- **Zrzuty ekranu** widać w rozmowie tak jak zdjęcia stron, a modele widzące obrazy dostają je w następnej wiadomości. `octo-pulpit screenshot` robi zrzut całego ekranu, `--region X,Y,W,H` przybliża obszar w pełnej rozdzielczości, a `--grid` rysuje siatkę z podpisanymi współrzędnymi. Wszystkie działania przyjmują piksele pełnego zrzutu, zmniejszonego do najwyżej 1440 px szerokości.
- **Mysz**: `click X Y` (`--right`, `--middle`, `--double`, `--triple`, `--with ctrl+shift`), `move`, `drag X1 Y1 X2 Y2`, `down` i `up` do przytrzymania przycisku, `scroll [X Y] up|down|left|right N`.
- **Klawiatura**: `type "tekst"`, także z polskimi literami (`--paste` idzie przez schowek), `key ctrl+s` albo kilka po kolei (`"ctrl+a delete"`), `hold shift --ms 500`, `key-down` i `key-up`.
- **Inne**: `windows`, `focus ID`, `clipboard [tekst]`, `wait MS`, `cursor`, `info` oraz `steps '[…]'`: do 50 działań naraz z jednym zrzutem na końcu. `--shot` dodaje zrzut po każdym działaniu. Polecenia mają też polskie nazwy, na przykład `zrzut`, `klik`, `pisz`.
- **Kto steruje**: agent ma własną kolorową strzałkę, która płynnie leci do każdego celu. Twoja mysz skacze tam tylko na czas kliknięcia i wraca tam, gdzie ją zostawiłeś. Claude Code jest pomarańczowy, Codex grafitowy, Antigravity niebieski, OpenCode bursztynowy, agenci OctoCode fioletowi, a ich subagenci jasnofioletowi. Po najechaniu na strzałkę widać nazwę, na przykład `octocode-agent-deepseek` albo `octocode-subagent-deepseek-1`. Z wyłączoną strzałką agent płynnie jeździ Twoją myszą. Pasek nad rozmową pokazuje, który agent przed chwilą używał pulpitu. Jego przycisk Zatrzymaj przerywa agenta i wyłącza sterowanie. KDE i X11 mają jedną prawdziwą mysz, więc kliknięcie i tak potrzebuje jej na ułamek sekundy.
- **Bezpieczeństwo**: gdy ruszysz myszą, działanie agenta się przerywa; najechanie na jego strzałkę się nie liczy. Gdy OctoCode czeka na Twoją zgodę na polecenie, żaden agent nie kliknie ani nie napisze, więc nie naciśnie sam Uruchom. Przytrzymane klawisze i przyciski puszczają się najpóźniej po minucie. Tryb zmienia tylko człowiek w terminalu, poleceniem `octo-pulpit on|look|off`. To chroni przed pomyłkami modeli, ale nie jest piaskownicą.
- **Prywatność**: zrzut pokazuje wszystko, co jest na ekranie, także inne okna, i trafia do dostawcy modelu.

Na X11 mysz i klawiatura idą przez XTest, bez dodatkowych programów. Na Waylandzie idą przez portal RemoteDesktop: system pyta raz i zapamiętuje odpowiedź. KDE robi zrzuty Spectacle i podaje okna przez KWin. GNOME korzysta z portalu Screenshot. Sway i Hyprland potrzebują `grim`, a ich portal nie daje sterowania.

**Inni agenci.** Claude Code, Codex, OpenCode i Antigravity dostają te same narzędzia z serwera MCP `octo-pulpit` i słuchają tego samego przełącznika. OctoCode nie musi być włączony:

```bash
octo-pulpit setup claude
```

Zamiast `claude` wpisz `codex`, `opencode` albo `antigravity`. Każde uruchamia własne polecenie `mcp add` danego programu, a `--print` tylko je pokazuje. Paczka `.deb` dodaje `octo-pulpit` do PATH. Ze źródeł leży w `bin/` w katalogu OctoCode. **Ustawienia → Pulpit** pokazują polecenia z pełnymi ścieżkami.

Aplikacja na telefon pokazuje ten sam pasek, więc z kanapy widać, który agent klika, i można go zatrzymać jednym dotknięciem.

_Sprawdzone na X11 w Xvfb, w ukrytym wirtualnym KWin (strzałka, jej lot, fokus i powrót myszy) i z atrapą portalu. Prawdziwego okienka zgody KDE i GNOME jeszcze nie sprawdzono._

### Lista zadań w rozmowie

Przy pracy na trzy lub więcej kroków model prowadzi listę zadań, którą widać nad polem wiadomości. Działa na wszystkich silnikach, także w trybie plan.

## Pamięć projektu

Każdy projekt ma własną pamięć w `<katalog roboczy>/.octocode/`, więc nowa rozmowa na dowolnym silniku wie, na czym stanęła praca.

| plik | co trzyma |
|---|---|
| `progress.md` | co zostało do zrobienia |
| `preferences.md` | jak lubisz pracować |
| `memory.md` | jak działa projekt, jak uruchomić aplikację i testy |
| `decisions.md` | Twoje decyzje i ich powody |
| `known-errors.md` | błędy, naprawy i nieudane próby |
| `architecture.md` | główne części projektu |

- Agent zapisuje sam, bez pytania o zgodę. W czacie widać wtedy wiersz `memory` z nazwą pliku. Folder powstaje przy pierwszym zapisie.
- Pliki możesz edytować. Agent tylko do nich dopisuje. W `progress.md` podmienia własną listę między znacznikami `octo`, a Twoje wiersze zostawia i co najwyżej odhacza.
- Tryb plan niczego nie zapisuje, a subagenci tylko czytają. Katalog domowy i `/` nie mają pamięci.
- Typowe klucze i hasła są wycinane przed zapisem i przed wysłaniem do modelu. Nietypowy sekret może przejść.
- Do promptu trafia najwyżej około 12 KB notatek, a jeden plik może mieć 64 KB. Notatki czyta model, z którym rozmawiasz, także ten na stronie WWW.
- OctoCode nie zmienia `.gitignore`. Jeśli nie chcesz mieć notatek w repozytorium, dopisz `.octocode/*.md` i `.octocode/kopia-*/`.

`/pamiec` pokazuje stan, `/pamiec wl` i `/pamiec wyl` przełączają pamięć, a `/pamiec wyczysc` po potwierdzeniu przenosi notatki do kopii. To samo jest w ⚙ → Pamięć.

## Sejf Obsidian

Gdy sejf jest włączony (domyślnie `~/Projekty/Obsidian`), każdy agent dostaje zasady pracy z nim:

- przed odpowiedzią na pytania o wiedzę użytkownika szuka w sejfie (`grep -ril`, `find`);
- nowe notatki mają frontmatter YAML (`tags`, `created`), `[[wikilinki]]` i `#tagi`;
- edycja uzupełnia notatkę zamiast nadpisywać całość;
- nie rusza `.obsidian/` i nie usuwa notatek bez pytania.

`/sejf [on|off|ścieżka]` przełącza sejf albo zmienia jego ścieżkę. Ustawienia sejfu są w sekcji „Instrukcje i Obsidian”.

## Pokrętła modelu (opencode)

Chipy pod polem wpisywania pokazują się tylko wtedy, gdy model je obsługuje (dane z `~/.cache/opencode/models.json`):
**effort**, **myślenie wł./wył.** i **budżet**. Ustawienie idzie jako wariant `-m provider/model#wariant`.
Jeśli opencode odrzuci wariant, OctoCode zapomina go i wysyła wiadomość jeszcze raz bez niego.
Pasek statusu pokazuje tokeny, koszt sesji i zajętość kontekstu.

## Komendy `/`

Wpisz `/`, a nad polem pojawi się lista (filtruje się w trakcie pisania). Strzałki wybierają, Tab lub Enter zatwierdzają, Esc zamyka.

| komenda | działanie |
|---|---|
| `/new` | nowy czat (Ctrl+N) |
| `/silnik <nazwa>`, `/opencode`, `/deepseek` | zmiana silnika |
| `/test-stron`, `/test-stron [wyslij\|stop]` | test stron |
| `/plan` `/build` `/nyx` | zmiana agenta (też Tab / Shift+Tab) |
| `/tryb [solo\|plan\|orkiestra]` | tryb pracy |
| `/swarm <cel>`, `/agents [1-50]` | rój subagentów, limit równoległych |
| `/fallback [on\|off]` | automatyczna zmiana silnika |
| `/instrukcje`, `/init` | pliki instrukcji, nowe OCTO.md |
| `/mission <cel>`, `/mission [pauza\|wznow\|stop\|raport]`, `/mission cofnij <zadanie>`, `/mission przywroc` | misja od celu do sprawdzonej aplikacji |
| `/pamiec [wl\|wyl\|wyczysc]` | pamięć projektu |
| `/komendy` | własne komendy |
| `/sejf [on\|off\|ścieżka]` | sejf Obsidian |
| `/loop [30s\|5m\|1h] <prompt>`, `/loop stop` | pętla cykliczna |
| `/compact` | podsumuj rozmowę i kontynuuj w nowym czacie (web) |
| `/approve [on\|off]` | każda komenda czeka na „uruchom / odrzuć” (web) |
| `/attach <plik>` | załącznik (albo przeciągnij plik do okna) |
| `/cwd <katalog>` | katalog roboczy |
| `/rename`, `/export [plik.md]`, `/search <tekst>`, `/clear`, `/stop` | rozmowa |

Wiadomość zaczynająca się od ścieżki (`/home/x ...`) idzie do modelu jak zwykły tekst.

## Pętle (`/loop`)

- `/loop 5m <prompt>` powtarza prompt co 5 minut (jednostki `s`, `m`, `h`, minimum 10 s).
- `/loop <prompt>` to tryb dynamiczny: agent sam wybiera przerwę, kończąc odpowiedź linią `[LOOP: 5m]` (od 1 min do 1 h, domyślnie 20 min) albo `[LOOP: stop]`.
- Przebiegi się nie nakładają, a błąd pojedynczego przebiegu nie kończy pętli. Kończy ją Stop/Esc, `/loop stop`, klik w chip pętli albo `[LOOP: stop]`.
- Kolejka wiadomości ma pierwszeństwo przed kolejnym przebiegiem pętli.

## Załączniki

Przeciągnij plik do okna albo użyj `/attach <plik>`. Pliki tekstowe do 200 KB trafiają do promptu.
Obrazy, PDF i pliki Office do 8 MB rozszerzenie wgrywa do czatu na stronie.

## Skróty

| skrót | działanie |
|---|---|
| Enter / Shift+Enter | wyślij (albo dodaj do kolejki) / nowa linia |
| Esc | przerwij odpowiedź |
| Tab / Shift+Tab | następny / poprzedni agent |
| ↑ / ↓ w pustym polu | historia promptów (200 ostatnich) |
| Ctrl+N, Ctrl+W | nowy czat, zamknij rozmowę |
| Ctrl+PageUp / PageDown | poprzednia / następna rozmowa |
| Ctrl+B | zwiń / pokaż panel boczny |
| Ctrl+K | szukaj sesji |
| Ctrl+P | paleta poleceń: sesje, pluginy, silniki, komendy |
| Ctrl+, | ustawienia |
| Ctrl++, Ctrl+-, Ctrl+0 | wielkość interfejsu |

## Pliki i zmienne środowiska

- Stan (ustawienia, historia promptów): `~/.local/share/octocode/state.json`.
- Rozmowy: `~/.local/share/octocode/chats/` (`OCTOCODE_CHATS_DIR`), starsze DeepSeek: `deepseek/` (`OCTOCODE_DS_DIR`).
- Ostatni test stron: `~/.local/share/octocode/site-test.json`.
- Sparowane telefony i certyfikat dla telefonu: `~/.config/octocode/telefon.json` i `telefon-cert.json`. Pliki wysłane z telefonu: `~/.local/share/octocode/telefon/`, usuwane po 7 dniach.
- Instrukcje i komendy: `~/.config/octocode/` (`OCTOCODE_CONFIG_DIR`).
- `OCTOCODE_PORT` zmienia port mostu (domyślnie 8767; rozszerzenie zna tylko 8767).
- `OCTOCODE_PHONE_PORT` zmienia port dla telefonu (domyślnie 8768).
- `OCTO_OPEN=<id rozmowy lub sesji>` otwiera rozmowę po starcie, a `OCTO_INPUT='/lo'` wypełnia pole wpisywania.
