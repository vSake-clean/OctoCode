# OctoCode na Linuksie · weryfikacja

## 25 grudnia 2026, po południu: poprawki po pierwszym teście na KDE

| Zakres | Sposób sprawdzenia | Stan |
| --- | --- | --- |
| Własny kursor agenta na KDE Wayland | [pulpit-kwin.sh](../tests/pulpit-kwin.sh): prawdziwy KWin na wirtualnym ekranie, w prywatnej sesji D-Bus, z atrapą portalu. Strzałka staje 1 px za punktem kliknięcia, leci przez punkty pośrednie, okno z fokusem go nie traci, a mysz po kliknięciu wraca do użytkownika | działa |
| Własny kursor agenta na X11 | [pulpit-okno.cjs](../tests/pulpit-okno.cjs): mysz użytkownika wraca na miejsce. Bez strzałki mysz dojeżdża płynnie (co najmniej 4 ruchy przed kliknięciem) | działa |
| Pasek pulpitu na telefonie i Zatrzymaj z telefonu | [telefon-most.test.cjs](../tests/telefon-most.test.cjs) i okno telefonu w ukrytym Electronie | działa |
| Parowanie telefonu przez Wi-Fi | Sprawdzone z telefonu przez adb: przez kabel (127.0.0.1) port odpowiada, przez Wi-Fi połączenie wygasa, bo ufw je odrzuca. Ustawienia → Telefon pokazują teraz polecenie ufw dla tej sieci i drogę przez kabel | przyczyna znaleziona, reguły ufw zmienia użytkownik |
| DeepSeek pisze polecenia znacznikami DSML | Testy w Ruście: zapis ze strony (`<｜｜DSML｜｜ invoke>`), zapis oficjalny, kilka wywołań, odczyt i zapis pliku, nieznane narzędzie, wywołanie urwane w połowie | działa |
| Komenda DeepSeeka ucięta na początku ścieżki (`/home/v`, `.../bin/oct`) | Testy w Ruście z atrapą rozszerzenia: taka komenda nie rusza, OctoCode czyta odpowiedź jeszcze raz (najwyżej dwa razy), a pełna wersja się wykonuje. Przyczyny po stronie strony DeepSeek nie widać bez jej kodu | działa z atrapą |
| DeepSeek dostaje zrzuty jako obraz | Testy w Ruście i okna z atrapą rozszerzenia. Gdy strona nie przyjmie obrazu, idzie sam opis, jak dotąd. Prawdziwego wgrania do chat.deepseek.com nie sprawdzono | działa z atrapą |
| Model bez obrazów bez silnika, który widzi | Instrukcja mówi wtedy wprost, żeby sterował klawiaturą i nie zgadywał współrzędnych | działa |
| Prawdziwe okienko zgody KDE i ruch prawdziwej myszy przez portal | | nie sprawdzone |

## 25 grudnia 2026: sterowanie pulpitem

| Zakres | Sposób sprawdzenia | Stan |
| --- | --- | --- |
| Zrzuty, kliknięcia (lewy, prawy, środkowy, podwójny, z Ctrl+Shift), pisanie z polskimi literami, wklejanie, skróty, przewijanie, przeciąganie, przytrzymanie, osobne down/up, kroki, zbliżenie z siatką, lista okien | [pulpit-okno.cjs](../tests/pulpit-okno.cjs) w Xvfb: okno testowe zapisuje każde zdarzenie, a zrzut musi pokazać jego kolory | działa |
| Kursor agenta | To samo okno: strzałka staje kilka pikseli za grotem, po najechaniu pokazuje nazwę, a najechanie nie przerywa agenta. Klatki obejrzane | działa na X11 |
| Przejęcie myszy, okno zgody, tryb tylko podgląd, wyłączone, Stop w trakcie przytrzymania | Ten sam test | działa |
| Serwer MCP | Inicjalizacja, lista narzędzi, zrzut jako obraz, kliknięcie z obrazem po nim, odmowa przy wyłączonym | działa |
| Wayland | [pulpit-wayland.cjs](../tests/pulpit-wayland.cjs): atrapa portalu RemoteDesktop w prywatnej sesji D-Bus. Kolejność wywołań, zapamiętana zgoda, kursor, przyciski, klawisze z ą, przewijanie | działa z atrapą |
| Prawdziwe KDE i GNOME na Waylandzie, okienko zgody, Spectacle, skrypty KWin, kursor agenta na Waylandzie | | nie sprawdzone |
| Claude Code, Codex, OpenCode i Antigravity z prawdziwym serwerem MCP | | nie sprawdzone |

## 24 grudnia 2026: wydanie 4.0

**234 testy zaliczone, 0 nieudanych, 1 pominięty** (ręczny podgląd klatek Octo): Rust 130, okno i pluginy w Electronie i Node.js 104.

| Zakres | Sposób sprawdzenia |
| --- | --- |
| Cofanie zadań misji | Prawdziwy proces, atrapy modeli, folder z Gitem i bez, dowiązania, pliki ignorowane, odwrócenie cofnięcia |
| Wzór z obrazka i z adresu | Prawdziwe zdjęcia i runda poprawek, model oceniający to atrapa. Adres tylko lokalny, także z błędem 404 |
| Ranking silników | Testy obliczeń, zapisu i kolejności na danych testowych |
| Test stron | Atrapa rozszerzenia, bez wysyłania pytań do prawdziwych stron |
| Powiadomienia na telefon | Lokalne atrapy ntfy i Telegrama. Prawdziwych serwerów i telefonu nie sprawdzono |
| Nowy wygląd | Zrzuty w obu motywach, przy 1400 i 760 px, po polsku i angielsku. Przyciski pluginów przeklikane w prawdziwym oknie |
| Angielski interfejs | Test sprawdza, że każdy polski tekst w kodzie okna ma tłumaczenie. Nagranie misji w README pokazuje okno po angielsku |

Po polsku zostały: część nazw komend i wpis w rozmowie na koniec misji.

## 22 grudnia 2026: próba na żywo w prawdziwym Firefoksie

Okno OctoCode działało w Xvfb z osobną konfiguracją, a czaty otwierały się w Firefoksie użytkownika na jego kontach. Każdy silnik dostał to samo zadanie: policzyć jednym poleceniem sumę liczb z pliku, zapisać ją i podać (100), a potem bez narzędzi pomnożyć przez trzy (300).

| Silnik | Wynik | Co było zepsute i co zmieniono |
| --- | --- | --- |
| OpenCode | działa | Stop zabijał tylko klienta, a model pracował dalej w usłudze OpenCode 2. Teraz Esc i zamknięcie okna przerywają sesję. Pod koniec prób skończył się darmowy limit |
| DeepSeek | działa, także w karcie w tle | Przy zwolnieniu strony OctoCode brał odpowiedź w połowie i uruchamiał ucięte polecenie (samo `cat` zamiast `cat > OCTO.md <<…`). Od 1.15 koniec odpowiedzi rozpoznaje po pasku przycisków, który strona rysuje dopiero po zakończeniu pisania |
| Claude | działa | Do odpowiedzi trafiał nagłówek czytnika ekranu i godzina. Na czystej wersji sprawdzono wynik 100, dopytanie (300) przeszło wcześniej |
| Gemini | działa, także w karcie w tle | Edytor odrzucał wklejenie, a rozszerzenie uznawało wiadomość za wysłaną |
| Z.ai | działa | Rozszerzenie czekało na pełne załadowanie strony. Wysyłki z karty w tle nie powtórzono po poprawce |
| Qwen | działa | Do komendy trafiał numer wiersza, a długi kod mógł być ucięty |
| ChatGPT | działa | Nowy układ strony dla zalogowanych nie ma znanych znaczników. Odpowiedź jest rozpoznawana po położeniu |
| Kimi | nie sprawdzone | Pole i wpisywanie działają, ale użytkownik nie był zalogowany na www.kimi.ai. OctoCode zgłasza to wprost |

| Zakres na żywo | Wynik | Uwagi |
| --- | --- | --- |
| Komendy, skróty, panele, powiększenie, paleta, historia pola | działa | `/plan`, `/build`, `/nyx` (samo przełączenie), `/tryb`, `/agents`, `/fallback` (przełącznik), `/approve`, `/sejf`, `/cwd`, `/rename`, `/export`, `/search`, `/clear`, `/attach` z tekstem, `/loop`, `/swarm`, `/instrukcje`, `/komendy`. Ctrl+PageDown przełącza rozmowy; pusta rozmowa po wyjściu znika z listy |
| Kolejka wiadomości, Esc, wznowienie, zgoda i odmowa komendy | działa | Odrzucona komenda nie ruszyła |
| Pętla co 30 s | działa po poprawce | Model kończył ją po pierwszym przebiegu |
| Pluginy lokalne | działa | Monitor, statystyki, serwery, limity, pomodoro, notatnik, TODO, szukacz, sekrety, kopia, prompty, porządki, testy, zależności; wyłączanie, usuwanie, ponowna instalacja |
| Pluginy z modelem | działa | Tłumacz, lista zmian, pisarz commitów i recenzent na DeepSeek (recenzent znalazł podłożony błąd), rada DeepSeek i Gemini z werdyktem, kolejka na Z.ai, Kronikarz w testowym sejfie |
| Nadzorca Codex | nie sprawdzone na żywo | Pisałby w prawdziwej sesji ChatGPT użytkownika |
| `/compact` | działa | Z.ai: nowy czat ze streszczeniem, model nadal znał hasło z poprzedniej rozmowy |
| Załączony obraz | działa po poprawce | Gemini opisał czerwone koło i niebieski kwadrat. Wcześniej strona dostawała pusty plik albo trafiał on do pola na dokumenty. Na innych silnikach nie sprawdzono |
| Orkiestra | działa po poprawce | Z.ai zlecił zadanie subagentowi DeepSeek i podał wynik. Wcześniej z nagłówka bloku ginęła nazwa silnika i zlecenie nie ruszało |
| Zmiana silnika po błędzie | działa | OpenCode z nieistniejącym modelem, odpowiedź dał Z.ai |
| Źle zapisane polecenie | testy automatyczne | `<bash>…</bash>`, blok bez języka znaczniki XML, doklejone rozumowanie albo źle zamknięty blok: nic nie rusza, a model najwyżej dwa razy w turze dostaje prośbę o poprawny zapis |
| `/init` | działa po poprawkach | DeepSeek przeczytał projekt i zapisał cały OCTO.md w 39 s. Wcześniejsze próby kończyły się w połowie przez ucięte albo źle zapisane polecenia |
| Instrukcja nyx | nie sprawdzone na żywo | Sprawdzono samo przełączenie agenta |

## 22 grudnia 2026: pluginy i nowy wygląd

**182 testy zaliczone**: Rust 105, proces desktopowy 6, adaptery 20, React i Octo 5, pluginy 6, Kronikarz 5, dodatki 8, Codex 1, pamięć 3, komendy 5, łączniki 5, silnik przejść 4, misja i TODO 6, zdjęcia i wzywanie modeli 3.

| Zakres | Stan | Sposób sprawdzenia |
| --- | --- | --- |
| Okno Electron po zmianie wyglądu | działa | [screenshots.cjs](../tests/screenshots.cjs) w Xvfb: motyw jasny i ciemny, instalacja pluginu, uruchomienie i wstrzymanie nadzoru, ustawienia, wąskie okno |
| 20 nowych pluginów | działa | [dodatki.test.cjs](../tests/dodatki.test.cjs): wszystkie startują jako osobne procesy, a logika działa na tymczasowych repozytoriach i atrapach modeli |
| 80 scenek Octo i przejścia między nimi | działa | Pomiar co 1/60 s dla wszystkich scenek i trzech agentów, także przy przerwaniu w połowie: bez skoku na początku i końcu, oczy niezmienione. 15 tematycznych łączników. Klatki obejrzane w Electronie w Xvfb. Płynności na prawdziwym ekranie nie mierzono |
| Scenki dobierane do komend | działa | [komendy.cjs](../tests/komendy.cjs) oraz komponent w oknie Electron: `commit && push`, `merge`, konflikt i `npm install` odpalają właściwe scenki po kolei, komenda czekająca na zgodę nie odpala nic |
| Paleta, akcent, przypinanie, galeria, wstawianie z pluginu | działa | Kliknięcia w oknie Electron w Xvfb |
| Przeciąganie szerokości paneli, wielkość interfejsu | działa | Mysz i skróty w oknie Electron w Xvfb |
| Menedżer pluginów | działa | Instalacja, awaria procesu, dane po restarcie, usunięcie, odrzucenie złych manifestów i dowiązań |
| Kolejka Codexa | działa | [codex.test.cjs](../tests/codex.test.cjs): prawdziwy Codex 0.179.0, osobny `CODEX_HOME`, atrapa modelu. Sesja otwarta w jednym procesie sama zaczyna turę z wiadomości dodanej przez drugi |
| Logika nadzorcy | działa | Atrapa sesji i odpowiedzi: cel, temat, odmowa, limit, cykl, zgoda, błędy oceny |
| Odczyt prawdziwych sesji Codex | działa | Tylko odczyt listy i ośmiu przebiegów |
| Kronikarz Obsidian | działa | Tymczasowy sejf i atrapa silnika: trzy źródła, aktualizacja notatki, dziennik, wycinanie sekretów, awarie. Czytniki sprawdzone też na prawdziwych sesjach, bez wysyłania |
| Pamięć projektu | działa na atrapach | [pamiec.test.cjs](../tests/pamiec.test.cjs): prawdziwy proces Rust i kod odczytu z rozszerzenia, atrapa OpenCode i strony DeepSeek. Jedna rozmowa zapisuje, nowa na obu silnikach dostaje notatki, także po restarcie. Tryb plan, subagent, wyłączanie, czyszczenie z kopią, katalog domowy. Testy Rust: równoległe zapisy, ręczne zmiany, limity, sekrety, złe nazwy i dowiązania. Nie sprawdzono, czy prawdziwe modele same dodają blok |
| Misja i lista TODO | działa na atrapach | [mission.cjs](../tests/mission.cjs): od celu do raportu z trzema atrapami modeli, nieudane testy i naprawa na wyższym poziomie, zatrzymanie, wznowienie, tryb plan, TODO z OpenCode i z czatu WWW. Panel obejrzany w ciemnym, jasnym i wąskim oknie |
| Cofanie zadań misji | działa na atrapach modeli i prawdziwych plikach | [mission.cjs](../tests/mission.cjs) i `points_tests.rs`: folder z Gitem i bez, pliki dodane, zmienione i usunięte, polskie znaki, spacje, nazwy spoza UTF-8, prawa, CRLF przy `.gitattributes`, dowiązania, `.env` w `.gitignore`, zmiana reguł ignorowania, podkatalog zamieniony w osobne repozytorium, limit rozmiaru. Indeks, historia, stash i status Gita użytkownika takie same przed i po. Każde cofnięcie odwrócone co do pliku |
| Ranking silników z misji | działa na atrapach modeli | [mission.cjs](../tests/mission.cjs), `ranking.rs`, `ladder.rs`, `mission_tests.rs`: co się liczy, a co nie (recenzja, README, zadanie bez sprawdzenia, odmowa użytkownika), ostrożna ocena przy małej próbie, kolejność dopiero od 5 prób, przeniesienie najwyżej o jeden poziom, pierwszeństwo reguł użytkownika, czyszczenie, uszkodzony plik wyników. Progi dobrane rachunkiem, nie na prawdziwych modelach |
| Zdjęcia robione przez agentów | działa na atrapach | [pomoc.test.cjs](../tests/pomoc.test.cjs): prawdziwe narzędzie robi zdjęcie bez okna, Gemini dostaje obraz, a po odmowie strony sam opis. DeepSeek dostaje opis i pokazuje zdjęcie Gemini. Nie sprawdzono, jak prawdziwe strony przyjmują takie zdjęcia |
| Powiadomienia na telefon | działa na atrapach | [nowe-telefon.cjs](../tests/nowe-telefon.cjs): lokalny serwer udaje ntfy i Telegrama, a zdarzenia pochodzą też z prawdziwego procesu Rust. Cisza przed próbą, brak powtórek po restarcie, ponowienia, przekierowanie, tempo. Token nie trafia do widoku ani błędów, a plik ma prawa 600. Prawdziwego ntfy.sh, Telegrama ani telefonu nie sprawdzono |
| Test stron jednym kliknięciem | działa na atrapach | [nowe-strony.cjs](../tests/nowe-strony.cjs): prawdziwy proces Rust i karty atrapy: działa, bez pola, milczy, limit, ucięta odpowiedź, zajęta rozmową. Sprawdzenie kart nic nie wysyła, pytanie idzie raz i w osobnym czacie, po jednym naraz, da się przerwać, wynik przeżywa restart. Prawdziwych stron i Firefoksa nie sprawdzono |
| Wzywanie modeli w misji | działa na atrapach | DeepSeek pyta Gemini i Qwena, wykluczony silnik nie dostaje nic, po limicie agent kończy sam |
| Blokada publikacji w misji | częściowo sprawdzona | Komendy silników WWW blokuje OctoCode. Prawdziwy OpenCode 2.5.1 wczytuje przekazany zakaz `git push`; odrzucenia komendy na żywo nie sprawdzono |
| Misja na prawdziwych modelach | nie sprawdzone | Zużywa limity kont użytkownika |
| Prawdziwe odpowiedzi modeli w pluginach | działa | Patrz próba na żywo powyżej |
| Wiadomość do sesji w działającej aplikacji ChatGPT | nie sprawdzone | Wymaga wysłania wiadomości z konta użytkownika |
| Okno wyboru folderu pluginu i powiadomienia systemowe | nie sprawdzone | Wymagają sesji graficznej użytkownika |

Poniżej pełny zakres z 20 grudnia.

**Wynik lokalny** — 92 testy zaliczone. 17 grudnia uruchomiono okno Electron w Xvfb i zapisano dwa zrzuty. 20 grudnia po zmianach w interfejsie i rozszerzeniu ponownie sprawdzono kompilację i testy automatyczne. Środowisko testowe zablokowało powtórny start okna. Rozmowy z usługami zewnętrznymi wymagają odrębnej weryfikacji.

W tabelach „działa” dotyczy wyłącznie warstwy opisanej w danym wierszu. Testy z atrapami nie sprawdzają stanu konta, bieżącej wersji strony ani odpowiedzi prawdziwego modelu.

## Wynik automatyczny

Uruchom `./test.sh` w katalogu repozytorium. Próba z rzeczywistym limitem 60 sekund zajmuje około minuty. Testy nie wymagają wysyłania promptów do usług.

| Zestaw | Zaliczone | Co sprawdza |
| --- | ---: | --- |
| `cargo test --locked` | 75 | Rust, powłoka, kolejki, sesje, orkiestracja i obsługa żądań rozszerzenia w pamięci |
| [desktop.test.cjs](../tests/desktop.test.cjs) | 5 | Osobny proces Rust przez stdin/stdout, Git, tymczasowe dane i testowy program udający CLI |
| [adapters.test.cjs](../tests/adapters.test.cjs) | 10 | Siedem adapterów i trzy warianty obsługi Continue w środowisku Node z symulowanym DOM |
| [render.cjs](../tests/render.cjs) | 2 | Komponenty React, zawartość HTML i bezpośrednio wywołane funkcje obsługi zdarzeń |
| **Razem** | **92** | **0 nieudanych** |

## Silniki

| Silnik | Test lokalny | Prawdziwa rozmowa | Metoda lokalna |
| --- | --- | --- | --- |
| OpenCode | działa | nie sprawdzone | Porównanie opcji z pomocą zainstalowanego CLI. Testowe CLI zwraca modele, listę sesji, eksport, fragment tekstu, uruchomione i zakończone narzędzie. Sprawdzono przekazanie modelu i ID sesji do kolejnej tury. |
| DeepSeek | działa | nie sprawdzone | Rozpoznanie pola, wysłanie Enter, odczyt odpowiedzi, URL rozmowy, DeepThink i Continue. |
| Claude | działa | nie sprawdzone | Pole ProseMirror, Enter, odpowiedź, URL i Continue. |
| Gemini | działa | nie sprawdzone | Edytor, Enter, odpowiedź modelu, URL i Continue. |
| ChatGPT | działa | nie sprawdzone | Pole promptu, Enter, odpowiedź asystenta, URL i wybór kontrolek. |
| Qwen | działa | nie sprawdzone | Pole tekstowe, Enter, odpowiedź, URL i wybór kontrolek. |
| Z.ai | działa | nie sprawdzone | Pole tekstowe, Enter, odpowiedź, URL i wybór kontrolek. |
| Kimi | działa | nie sprawdzone | Edytor, Enter, odpowiedź, URL i wybór kontrolek. |

Dla Continue sprawdzono przyciski polskie i angielskie, pominięcie logowania, okien dialogowych i wyłączonych przycisków. Nie sprawdzono przerwania i wznowienia generacji na działającej stronie. Przepływ w Firefoksie od karty do modelu i z powrotem wymaga osobnego testu.

## Funkcje

| Zakres | Stan | Sposób sprawdzenia i ograniczenia |
| --- | --- | --- |
| React, TypeScript, Vite i osobny proces Rust | działa | Kompilacja, kontrola typów, start procesu z `--bridge`, wymiana ramek JSON, zakończenie po zamknięciu wejścia. |
| `./run.sh` z oknem Electron | częściowo | 17 grudnia skrót uruchomił okno 1340 × 715 w Xvfb. 20 grudnia Electron nie mógł utworzyć gniazda do obsługi pojedynczej instancji (`Operation not permitted`). |
| Instalacja z pustym cache npm | nie sprawdzone | Budowa z lokalnych zależności oraz `npm ci --dry-run --offline --ignore-scripts` w osobnym katalogu. Nie pobrano paczek z sieci. |
| Dane poprzedniej wersji | działa | Odczyt profilu tylko do sprawdzenia zgodności. Model, katalog, historia oraz nagłówki 24/24 starszych rozmów i 36/36 pozostałych zapisów zgodne. Wszystkie próby modyfikacji w katalogach tymczasowych. |
| Rozmowy DeepSeek i zmienne `OCTO_OPEN`, `OCTOCODE_DS_DIR` | działa | Otwarcie pliku starego formatu, zmiana nazwy, ponowny start i usunięcie pliku testowego. Osobno start z ID sesji CLI. |
| Katalog, model, ustawienia | działa | Po restarcie procesu sprawdzono model, katalog, planer, wybór silnika subagentów, tryb myślenia i limit zadań. Spóźniona akcja z innej rozmowy została odrzucona. |
| Agenci plan, build i nyx | działa | Zmiana agenta przez komendy, plan bez wykonania, build z raportem. W ramkach i w widoku nie wystąpił tekst kontrolny z pliku nyx. Instrukcja jest wysyłana do usługi. Nie badano, czy model powtórzy ją w odpowiedzi. |
| Polecenia WWW, wynik na żywo, pominięcie, limit | działa | Rzeczywista powłoka. Zatrzymanie pętli z częściowym wynikiem i przerwanie `sleep 90` po 60 s. Niedomknięta komenda po ponowieniach nie trafia do wykonania. |
| „Uruchom”, „Odrzuć” i „Pomiń komendę” | działa | Testy powłoki i równoległych zgód. Funkcje przycisków React wysyłają ID rozmowy i właściwego polecenia. OpenCode zarządza własnymi narzędziami CLI, zgody dotyczą czatów WWW. |
| Subagenci, limity, log i postęp | działa | Testy puli, rozdzielania kart, zwrotu raportów, drzewa zadań i wygaszania kart. Sprawdzono dane postępu. |
| Klikanie chipów i przewijanie do logu | nie sprawdzone | Wymaga działającego okna i pomiarów położenia elementów. |
| Podpowiedzi i komendy | działa | Sprawdzono obecność wszystkich 18 wymaganych komend, filtrowanie `/lo`, uzupełnienie przez Tab i komendę projektu. Zakres wykonania poniżej. |
| `/new`, `/plan`, `/build`, `/nyx`, `/deepseek`, `/opencode`, `/cwd` | działa | Utworzenie rozmowy, zmiany agenta i wszystkich ośmiu silników, ścieżka względna i powrót do katalogu. |
| `/stop`, `/compact`, `/approve`, `/agents`, `/swarm` | działa | Przerwanie i wznowienie kolejki, przekazanie streszczenia w Rust, zmiana zgód, odrzucenie limitu 51 oraz przekazanie celu do testowego CLI. |
| `/rename`, `/export`, `/search`, `/clear` | działa | Nazwa po restarcie, treść wyeksportowanego Markdown, filtrowanie i wyczyszczenie widoku bez utraty zapisanej rozmowy. |
| `/loop`, odliczanie i zatrzymanie | działa | Interwał 30 s, dynamiczny znacznik 1 min, pozostały czas w danych chipa, błędne wartości i przerwanie w czasie odliczania. |
| Historia i klawisze | działa | Test zapisu, limitu i usuwania powtórek. Funkcje React obsłużyły strzałkę w górę, Enter, Shift+Enter oraz wpisywanie z aktywnym edytorem znaków. |
| Strzałka w dół, Ctrl+N, Esc w oknie systemowym | nie sprawdzone | Akcje nowego zadania i zatrzymywania przeszły testy osobno. Brak testu obsługi skrótów przez okno. |
| `/attach` i przeciąganie pliku | działa | Plik testowy załączono i odłączono w Rust. Test React użył atrap wyboru pliku i upuszczenia, w tym ścieżki ze spacją. |
| Systemowe okno plików, upuszczenie z pulpitu i przesłanie do usługi | nie sprawdzone | Wymaga sesji użytkownika z zalogowaną usługą. |
| Widok rozmowy, sesje, statusy, ikony SVG, podpowiedzi | działa | Statyczny render React z rozmową, krokami narzędzi, zgodą i odpowiedzią zawierającą znaczniki HTML. Sprawdzono SVG i atrybuty title przycisków widoku testowego. |
| Panel „Zmiany” i gałąź Git | działa | Test w repozytorium z indeksem, zmianami poza indeksem, nowym plikiem i spacją w nazwie oraz poza repozytorium. Liczba zmian jest wspólna dla sesji bieżącego katalogu. Podgląd obejmuje do 60 plików. |
| Wąskie okno, zwijanie paneli, wyszukiwanie i najechanie myszą | częściowo | W Xvfb potwierdzono dwa rozmiary okna, automatyczne ukrywanie paneli i podpowiedzi po wpisaniu `/lo`. Testy statyczne powtórzono 20 grudnia. Nie sprawdzono ręcznego zwijania, wyszukiwania ani dymków. |
| Ikona oraz skróty w menu i na pulpicie | działa | Wpisy na pulpicie przeszły `desktop-file-validate`. Skrót OctoCode uruchamia `run.sh`, a skrót do klasycznego interfejsu używa `--legacy`. |
| Paczka rozszerzenia | działa | Sprawdzenie składni JavaScript, zbudowanie XPI i kontrola archiwum przez `unzip -tq`. Rozszerzenie jest niepodpisane. |
| Zrzuty okna Electron | 17 grudnia | [Pełne okno](electron.png) i [wąskie okno](electron-waskie.png) z projektu testowego. Zrzuty poprzedzają zmiany w wyglądzie i animację maskotki. |

## Kontrola w sesji graficznej

1. Uruchom `npm run screenshots` po zainstalowaniu zależności. Skrypt tworzy tymczasowy projekt Git, uruchamia Electron z przykładową historią i zapisuje obrazy w `docs/screenshots/`.
2. Uruchom `./run.sh`. Zmień rozmiar, zwiń i otwórz panele, wyszukaj rozmowę, sprawdź dymki, Ctrl+N, strzałki, Shift+Enter i Esc. Przetestuj upuszczenie przykładowego pliku tekstowego.
3. Dla każdej usługi użyj pustego projektu testowego i agenta plan. Sprawdź pierwszą i kolejną wiadomość oraz otwarcie rozmowy po restarcie. Dla czatów WWW wczytaj [rozszerzenie](../extension/README.md) w Firefoksie. Porównaj stan karty, tekst strumienia i odpowiedź końcową.
4. W testowym katalogu sprawdź tryb build z `/approve on` i nieszkodliwym poleceniem `pwd`. Sprawdź odrzucenie i akceptację w osobnych turach. Przy dłuższej odpowiedzi zweryfikuj zachowanie Continue.

[Podgląd szeroki](podglad.html) · [Podgląd wąski](podglad-waski.html) · [Instrukcja uruchomienia](../README.pl.md)
