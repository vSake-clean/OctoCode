# 🐙 OctoCode

**Polski** | [English](README.en.md)

Fioletowa osmiorniczka - desktopowa nakladka na **opencode**, napisana w **Rust** (egui/eframe).
Styl zblizony do Claude Code desktop: pasek boczny z historia, czat z dymkami, pole wpisywania.

## Zrzuty ekranu

![OctoCode](docs/screenshot.png)

## Jak dziala

OctoCode **nie korzysta z HTTP API** opencode. Steruje nim przez komendy CLI:

```
opencode run --format json --auto [-s <sesja>] [-m <model>] "<wiadomosc>"
```

Strumien NDJSON z `opencode` jest parsowany na biezaco (start kroku, narzedzia,
tekst, statystyki) i renderowany w interfejsie. Sesje sa kontynuowane przez
przekazanie `-s <id>` - dlatego historia rozmowy jest zachowana po stronie opencode.

## Silnik DeepSeek (bez API, bez tokena)

Obok opencode mozna wybrac silnik **deepseek** (chip `silnik:` nad polem wpisywania).
Piszesz w OctoCode, a rozszerzenie Firefoksa wpisuje to w czat chat.deepseek.com
i odsyla odpowiedz. OctoCode nasluchuje lokalnie na `127.0.0.1:8767` i przyjmuje
tylko zadania z Origin rozszerzenia (zamiast tokena).

- **nyx / build** - bloki ```bash z odpowiedzi sa wykonywane w katalogu roboczym,
  wynik wraca do DeepSeeka jako `[WYNIK]` (bez limitu krokow - konczy sie, gdy agent nie wysle juz komendy, albo po Stop).
- **plan** - nic sie nie wykonuje; komendy, ktore DeepSeek chce uruchomic, widac
  jako chipy `bash` w OctoCode.
- Prompt agenta idzie do DeepSeeka w pierwszej wiadomosci czatu i przy zmianie agenta.
  Prompt nyx jest czytany z `~/.config/opencode/agents/nyx.md` i nigdy nie jest
  pokazywany w interfejsie.
- Rozszerzenie: `~/Projekty/deepseek-agent/extension` (instalacja: `install.sh` tam).
  Wymaga zalogowanego chat.deepseek.com; tryb DeepThink lepiej wylaczyc.

## Zapisane rozmowy DeepSeek

Kazda rozmowa z silnikiem DeepSeek zapisuje sie sama (po wyslaniu wiadomosci i po
odpowiedzi) w `~/.local/share/octocode/deepseek/ds_<id>.json`: wiadomosci, chipy
komend z wynikami, agent i adres czatu na chat.deepseek.com.

- W panelu bocznym pojawia sie z prefiksem `ds ·`, razem z sesjami opencode, tylko dla
  biezacego katalogu roboczego. Prawy klik: zmiana nazwy lub usuniecie (usuwa tylko plik
  w OctoCode, czat na stronie DeepSeek zostaje).
- Klik w rozmowe otwiera ja i przelacza silnik na DeepSeek; nastepna wiadomosc wraca na
  ten sam czat na stronie (rozszerzenie otwiera zapisany adres) i dolacza prompt agenta
  na wypadek, gdyby DeepSeek obcial poczatek rozmowy.
- Rozmowa bez zapamietanego adresu czatu (np. blad przy zapisie) kontynuuje sie w nowym
  czacie DeepSeek - poprzednia tresc jest wtedy tylko w OctoCode.
- Pomocnicze: `OCTO_OPEN=ds_<id>` otwiera rozmowe od razu po starcie,
  `OCTOCODE_DS_DIR=/sciezka` zmienia katalog zapisu.

## Historia promptow

Po wyslaniu promptu **strzalka w gore** (w pustym polu) wraca do poprzednich promptow,
**strzalka w dol** idzie do nowszych i na koncu przywraca to, co pisales. Edycja
przywolanego tekstu konczy przegladanie. Historia (200 ostatnich) jest zapisywana w
`~/.local/share/octocode/state.json`.

## Pamiec promptu agenta w DeepSeeku

DeepSeek w przegladarce obcina poczatek dlugiej rozmowy, wiec model potrafi zapomniec
prompt agenta (np. nyx) i protokol komend. OctoCode temu zapobiega: do kazdej wiadomosci
dolacza krotkie przypomnienie, a po ok. 40 000 znakow ruchu w czacie (takze w srodku
dlugiej serii krokow) wysyla caly prompt agenta jeszcze raz.

## Komendy bez konca i przycisk "pomin komende"

Kazda komenda agenta ma limit 60 s (potem jest zabijana, a DeepSeek dostaje czesciowe
wyjscie ze znacznikiem `[TIMEOUT]`). Wyjscie widac na zywo w chipie `bash`. Chip
`pomin komende` (nad polem wpisywania) zabija tylko biezaca komende, bez przerywania
calej odpowiedzi. Agent dostaje instrukcje, by serwery i petle odpalac w tle
(`nohup ... > log 2>&1 &`).

## Komendy "/" i podpowiedzi

Wpisz `/` w polu wiadomosci, a nad polem pojawi sie lista komend (filtruje sie w trakcie
pisania). Strzalki gora/dol wybieraja, **Tab** lub **Enter** zatwierdzaja (komendy z
argumentami tylko uzupelniaja pole), klik tez dziala, **Esc** zamyka liste.

| komenda | dzialanie |
|---|---|
| `/loop [30s\|5m\|1h] <prompt>` | petla cykliczna (patrz nizej) |
| `/loop stop` | zatrzymaj petle |
| `/new` | nowy czat |
| `/plan` `/build` `/nyx` | przelacz agenta |
| `/deepseek` `/opencode` | przelacz silnik |
| `/cwd <katalog>` | zmien katalog roboczy (`~/` dziala) |
| `/stop` | przerwij biezaca odpowiedz |

Wiadomosc zaczynajaca sie od sciezki (`/home/x ...`) idzie do modelu jak zwykly tekst.

## Petle (/loop, jak w Claude Code)

- `/loop 5m <prompt>` - powtarza prompt co 5 minut (jednostki: `s`, `m`, `h`, min. 10 s)
- `/loop <prompt>` - tryb dynamiczny: agent sam wybiera przerwe, konczac odpowiedz linia
  `[LOOP: 5m]` (ograniczone do 1 min - 1 h; domyslnie 20 min) albo `[LOOP: stop]`
- `/loop stop` - zatrzymuje, `/loop` - pokazuje status
- Przebiegi ida w biezacej rozmowie, nie nakladaja sie (nastepny dopiero po zakonczeniu
  poprzedniego). Chip `loop #N · za m:ss` nad polem wpisywania zatrzymuje petle klikiem.
- Petla jest nieprzerywana: blad pojedynczego przebiegu jej nie konczy (ponowienie po
  przerwie), a seria krokow agenta nie ma limitu. Konczy ja tylko swiadoma akcja:
  Stop/Esc, `/loop stop`, klik w chip petli, nowy czat, `[LOOP: stop]` od agenta albo
  zamkniecie aplikacji.

## Skrot na pulpicie i ikona

`./install-desktop.sh` instaluje ikone (maskotka, `assets/`), wpis w menu aplikacji
i skrot `OctoCode.desktop` na pulpicie. Skrot odpala `run.sh`.

## Wymagania

- Rust (cargo) - jest w `~/.cargo/bin`
- zainstalowany `opencode` (wykrywany w `~/.opencode/bin/opencode` lub w PATH)
- Linux + GTK/X11 lub Wayland (egui)

## Uruchomienie

```bash
./build.sh          # buduje (release)
./run.sh            # odpala (zbuduje, jesli trzeba)
```

## Ustawienia (⚙)

- **Model** - `provider/model`, np. `opencode/big-pickle`. Puste = model domyslny.
- **Katalog roboczy** - w nim opencode widzi pliki i uruchamia narzedzia.

Stan (sesje, model, katalog) zapisywany w `~/.local/share/octocode/state.json`.

## Skroty

- **Enter** - wyslij, **Shift+Enter** - nowa linia
- **Ctrl+N** - nowy czat

## Dodatkowe

- `OCTO_OPEN=ses_...` otwiera konkretna sesje od razu po starcie (pomocne do podgladu).
- `OCTO_INPUT='/lo'` wypelnia pole wpisywania i wymusza fokus (do zrzutow ekranu, np. pod Xvfb z `WINIT_UNIX_BACKEND=x11`).

## Dodatkowe komendy

- `/compact` - DeepSeek podsumowuje rozmowe (bez uruchamiania komend), a nastepna wiadomosc otwiera nowy czat z tym podsumowaniem.
- `/approve [on|off]` - build/nyx pokazuja komende i czekaja na przyciski „uruchom" / „odrzuc" (DeepSeek).
- `/rename <nazwa>`, `/export [plik.md]`, `/search <tekst>`, `/clear`.
- Zmiana silnika (menu albo `/deepseek`, `/opencode`) zawsze zaczyna nowy czat.

## Zalaczniki i subagenci

- Przeciagnij plik do okna albo `/attach <plik>`: pliki tekstowe (do 200 KB) wchodza do promptu, obrazy/PDF/Office (do 8 MB) wgrywa rozszerzenie do czatu DeepSeek. Chip nad polem wpisywania usuwa zalacznik.
- Subagenci (DeepSeek): glowny agent pisze blok ```subagent z samodzielnym zadaniem. Kazdy subagent dostaje nowa karte DeepSeek (otwierana w tle, maks. 3 rownolegle), dziala jak agent z biezacego trybu, a jego podsumowanie wraca do glownego agenta jako [WYNIK SUBAGENTA]. Postep to chip „subagent" (klik = log komend). Subagentow moze byc do 50 naraz (`/agents <1-50>`, domyslnie 5): zadania ponad limit czekaja w kolejce, a karty ponad 3 sa po zakonczeniu zamykane. `/swarm <cel>` kaze agentowi rozbic projekt na role (research, kod, testy) i zlecic je rownolegle. Z `/approve` komendy subagentow czekaja na te same przyciski „uruchom / odrzuc". Subagent nie zleca dalej. Agent plan tylko pokazuje zadania.
