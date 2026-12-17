# 🐙 OctoCode

**Polski** | [English](README.en.md)

Fioletowa ośmiorniczka: desktopowa nakładka na **opencode** i czaty AI w przeglądarce
(**DeepSeek, Qwen, Z.ai, ChatGPT, Kimi**), napisana w **Rust** (egui/eframe).
Układ jak w Claude Code desktop: zwijany panel boczny, górny pasek, czat bez dymków,
zwarte wiersze narzędzi i duże pole wpisywania z chipami.

![OctoCode](docs/screenshot.png)

## Co umie

- **6 silników**: `opencode` (CLI, dowolny model) oraz DeepSeek, Qwen, Z.ai, ChatGPT i Kimi przez rozszerzenie Firefoksa.
- **Kilka rozmów naraz**: każda pracuje w tle, a w panelu bocznym widać pulsującą kropkę.
- **Kolejka wiadomości**: Enter podczas pracy dodaje wiadomość do kolejki.
- **Tryby pracy**: solo, planer → wykonawca (→ recenzent) oraz orkiestrator z subagentami na dowolnych silnikach.
- **Drzewo zadań**: kto kogo wywołał, z jakim statusem i jak długo trwało.
- **Automatyczna zmiana modelu lub silnika** po błędach albo gdy AI się zapętla.
- **Pokrętła modelu**: effort, myślenie wł./wył., budżet; pokazywane tylko wtedy, gdy model je ma.
- **Własne instrukcje** (`OCTO.md`) i **własne komendy** `/` z plików Markdown.
- **Sejf Obsidian**: agenci szukają w nim wiedzy oraz tworzą i edytują notatki.
- Pętle `/loop`, załączniki, `/compact`, zatwierdzanie komend, historia promptów.

## Wymagania i uruchomienie

- Rust (cargo), Linux z X11 lub Waylandem.
- `opencode` (wykrywany w `~/.opencode/bin/opencode` albo w PATH; ścieżkę zmienia `OCTOCODE_OPENCODE`).
- Dla silników web: Firefox z rozszerzeniem OctoCode Web Agent (patrz niżej) i zalogowane konta na stronach.

```bash
./build.sh          # buduje (release)
./run.sh            # uruchamia (zbuduje, jeśli trzeba)
```

`./install-desktop.sh` instaluje ikonę (maskotka z `assets/`), wpis w menu i skrót na pulpicie.

## Silniki

Silnik wybierasz chipem `silnik:` pod polem wpisywania albo komendą `/silnik <nazwa>`.

### opencode (CLI)

OctoCode nie korzysta z HTTP API opencode, tylko steruje nim komendą:

```
opencode run --format json --auto [-s <sesja>] [-m <provider/model#wariant>] "<wiadomosc>"
```

Strumień NDJSON jest renderowany na bieżąco: kroki, narzędzia, tekst, myślenie i tokeny.
Rozmowa jest kontynuowana przez `-s <id>`, więc historia zostaje po stronie opencode.
Katalog projektu trafia do opencode przez `PWD` (opencode czyta go stamtąd, nie z katalogu procesu).

### Czaty w przeglądarce (DeepSeek, Qwen, Z.ai, ChatGPT, Kimi)

Piszesz w OctoCode, rozszerzenie wpisuje wiadomość w czat na stronie i odsyła odpowiedź.
OctoCode słucha na `127.0.0.1:8767` i przyjmuje tylko żądania z Origin rozszerzenia (zamiast tokena).

- **build / nyx**: bloki ```bash z odpowiedzi są wykonywane w katalogu roboczym, a wynik wraca do czatu jako `[WYNIK]`.
  Pętla trwa, dopóki agent wysyła komendy, albo do Stop.
- **plan**: nic się nie wykonuje, komendy widać tylko jako wiersze narzędzi.
- Komenda urwana w połowie (niedomknięty cudzysłów, nawias albo heredoc, bo strona jeszcze pisała) nie jest wykonywana: OctoCode prosi kartę o ponowny odczyt odpowiedzi (do 8 razy). Jeśli komenda nadal jest niekompletna, OctoCode pomija wszystkie polecenia z tej odpowiedzi i wyświetla błąd. Odpowiedź kończąca się blokiem kodu musi stać bez zmian 8 s, zanim zostanie uznana za gotową.
- Każda komenda ma limit 60 s; dłuższa dostaje `[TIMEOUT]` i częściowe wyjście. Chip `pomin komende` zabija tylko bieżącą komendę.
- Prompt agenta idzie w pierwszej wiadomości, a po ok. 40 000 znaków jest wysyłany ponownie (strony obcinają początek długich rozmów).
- Pierwsza rozmowa na danej stronie używa głównej karty, kolejne dostają własne karty.
- Karty otwiera samo rozszerzenie, także gdy w Firefoksie nie ma żadnej karty czatu. Karta rozmowy staje się aktywna, karty subagentów otwierają się w tle.
- Nowe karty otwierają się pod domeną, pod którą jesteś zalogowany (np. `www.kimi.ai` zamiast `www.kimi.com`). OctoCode uczy się jej z Twojej otwartej karty albo z udanej odpowiedzi i zapamiętuje w `~/.local/share/octocode/sites.json`.
- Gdy strona po wysłaniu pokazuje okno logowania (np. Kimi pod inną domeną), OctoCode od razu kończy z błędem i podaje domenę.
- Gdy karta nie widzi pola do pisania (brak logowania, okienko zgody), OctoCode pokazuje to w pasku statusu, a po 2 minutach przerywa z błędem.
- Chip `myslenie` włącza tryb rozumowania strony (np. DeepThink), jeśli strona go ma.

**Instalacja rozszerzenia** (źródła w `extension/`):

```bash
extension/build.sh
firefox-esr extension/octocode-web-agent.xpi
```

Firefox zapyta o instalację; trzeba ją potwierdzić. Nowa wersja zastępuje starą „DeepSeek Agent”, bo ma ten sam identyfikator.
Rozszerzenie nie jest podpisane, więc Firefox potrzebuje `xpinstall.signatures.required=false` (ESR/Developer Edition).
Selektory każdej strony są w osobnym pliku `extension/content/sites/<strona>.js`; gdy strona zmieni wygląd, poprawia się tylko ten plik.

> Automatyzacja czatów webowych może naruszać regulaminy tych serwisów. Korzystasz na własną odpowiedzialność.

## Rozmowy, kolejka, panel boczny

- **Nowy czat**: Ctrl+N. Rozmowy otwarte w tej sesji są w sekcji „Otwarte”; pulsująca kropka oznacza pracę w tle, zielona oznacza odpowiedź gotową, ale jeszcze nieobejrzaną.
  Górny pasek pokazuje „● N w tle” (kliknięcie przechodzi do takiej rozmowy).
- Przełączanie: klik w panelu albo Ctrl+PageUp/PageDown. Ctrl+W zamyka rozmowę.
- **Kolejka**: Enter podczas pracy dodaje wiadomość do kolejki. Chipy nad polem pozwalają ją wysłać od razu (przerywa bieżącą odpowiedź), edytować albo usunąć.
  Stop/Esc wstrzymuje kolejkę, a chip „wznów kolejkę” ją wznawia. Komendy `/` działają od razu i nie trafiają do kolejki.
- Rozmowy zapisują się same w `~/.local/share/octocode/chats/<id>.json`: silnik, model, effort, sesja opencode, adres czatu web i drzewo zadań.
  Starsze `deepseek/ds_*.json` nadal się wczytują. Prawy klik w panelu: zmiana nazwy albo usunięcie (czat na stronie zostaje).
- **Ctrl+B** albo ikona w górnym pasku zwija panel boczny. **Ctrl+K** przenosi do wyszukiwania sesji.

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

**Drzewo zadań** (panel „Zadania” w panelu bocznym) pokazuje tury, planera, wykonawcę, recenzenta, subagentów i zmiany silnika: status, silnik i czas.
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

## Sejf Obsidian

Gdy sejf jest włączony (domyślnie `~/Projekty/Obsidian`), każdy agent dostaje zasady pracy z nim:

- przed odpowiedzią na pytania o wiedzę użytkownika szuka w sejfie (`grep -ril`, `find`);
- nowe notatki mają frontmatter YAML (`tags`, `created`), `[[wikilinki]]` i `#tagi`;
- edycja uzupełnia notatkę zamiast nadpisywać całość;
- nie rusza `.obsidian/` i nie usuwa notatek bez pytania.

`/sejf [on|off|ścieżka]` przełącza sejf albo zmienia jego ścieżkę. Stopka panelu bocznego pokazuje „sejf: nazwa”.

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
| `/plan` `/build` `/nyx` | zmiana agenta (też Tab / Shift+Tab) |
| `/tryb [solo\|plan\|orkiestra]` | tryb pracy |
| `/swarm <cel>`, `/agents [1-50]` | rój subagentów, limit równoległych |
| `/fallback [on\|off]` | automatyczna zmiana silnika |
| `/instrukcje`, `/init` | pliki instrukcji, nowe OCTO.md |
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

## Pliki i zmienne środowiska

- Stan (ustawienia, historia promptów): `~/.local/share/octocode/state.json`.
- Rozmowy: `~/.local/share/octocode/chats/` (`OCTOCODE_CHATS_DIR`), starsze DeepSeek: `deepseek/` (`OCTOCODE_DS_DIR`).
- Instrukcje i komendy: `~/.config/octocode/` (`OCTOCODE_CONFIG_DIR`).
- `OCTOCODE_PORT` zmienia port mostu (domyślnie 8767; rozszerzenie zna tylko 8767).
- `OCTO_OPEN=<id rozmowy lub sesji>` otwiera rozmowę po starcie, a `OCTO_INPUT='/lo'` wypełnia pole wpisywania (zrzuty ekranu pod Xvfb z `WINIT_UNIX_BACKEND=x11`).
