# OctoCode 3 dla Linuksa

**Polski** · [English](README.en.md) · [Wyniki testów](docs/TESTY.md)

OctoCode łączy lokalne OpenCode z siedmioma czatami w Firefoksie. Domyślny interfejs działa w Electronie i React. Proces Rust obsługuje rozmowy, pliki, komendy i subagentów.

![OctoCode z historią sesji po lewej, wynikiem npm test w rozmowie i zmianami w dwóch plikach po prawej](docs/screenshots/chat.png)

<details>
<summary><strong>Więcej zrzutów ekranu</strong> · Nowe zadanie, ustawienia i wąskie okno</summary>

### Nowe zadanie

Wybierz planowanie, przejdź do pisania kodu lub dołącz pliki do rozmowy.

![Ekran nowego zadania z maskotką Octo i przyciskami Zaplanuj, Programuj oraz Dodaj pliki](docs/screenshots/start.png)

### Ustawienia

Wybierz katalog projektu i model OpenCode. Możesz też włączyć pytanie o zgodę przed wykonaniem poleceń z czatów WWW.

![Ustawienia katalogu, modelu, potwierdzania poleceń i agentów](docs/screenshots/settings.png)

### Wąskie okno

Gdy boczne panele się chowają, rozmowa zajmuje całą szerokość okna. Wpisz `/lo`, żeby zobaczyć polecenia uruchamiania i zatrzymywania pętli.

<img src="docs/screenshots/narrow.png" width="370" alt="Wąski widok rozmowy z podpowiedziami /loop i /loop stop">

</details>

_Zrzuty pokazują interfejs React z przykładowym projektem Atlas._

## Start

W katalogu projektu uruchom `./run.sh`. Za pierwszym razem skrypt instaluje zależności npm, buduje Rust, sprawdza typy i tworzy paczkę Vite. Potem korzysta z istniejących plików. Potrzebujesz Linuksa z X11 lub Waylandem, stabilnego Rusta z Cargo, Node.js 20.19+ lub 22.12+, npm, Git oraz bibliotek systemowych wymaganych przez Electron i egui. Czysta instalacja wymaga dostępu do rejestrów i dystrybucji Electrona.

| Polecenie | Wynik |
| --- | --- |
| `./run.sh` | Buduje aplikację i otwiera okno Electron |
| `./run.sh --legacy` | Uruchamia dotychczasowe egui |
| `./build.sh` | Buduje obie części bez otwierania okna |
| `./install-desktop.sh` | Dodaje osobny skrót OctoCode Electron w menu i na pulpicie |
| `./test.sh` | Buduje, sprawdza paczkę rozszerzenia i uruchamia testy Rust, Node i React |
| `npm run screenshots` | W sesji graficznej otwiera projekt testowy i zapisuje obrazy PNG w `docs/` |

Obie wersje korzystają z tych samych rozmów i portu mostu. Zamknij poprzednią przed zmianą interfejsu. Przy pierwszym starcie bez zapisanego stanu wybrany jest agent plan i pytanie o zgodę na polecenia WWW. W istniejącym profilu obowiązują zapisane ustawienia.

## Okno

Po lewej są otwarte zadania i historia. Znacznik `ds ·` oznacza DeepSeek. Licznik przy sesjach z aktywnego katalogu pokazuje wspólny stan Git tego projektu. W środku rozwiń wiersz narzędzia, żeby zobaczyć jego wejście i log. Z prawej panel „Zmiany” pokazuje różnicę względem HEAD oraz nowe pliki. Podgląd obejmuje do 60 plików i skraca długie różnice. Przy szerokości poniżej 1040 px zmiany wysuwają się z prawej, a poniżej 740 px lista sesji z lewej. Najedź na ikonę SVG, aby zobaczyć opis.

## Silniki

Wybierz silnik pod polem wiadomości albo wpisz `/silnik <nazwa>`. Bezpośrednie skróty to `/opencode`, `/deepseek`, `/claude`, `/gemini`, `/chatgpt`, `/qwen`, `/zai` i `/kimi`.

### OpenCode

Zainstaluj CLI pod `~/.opencode/bin/opencode`, dodaj je do PATH lub ustaw `OCTOCODE_OPENCODE`. OctoCode używa `opencode run --format json --auto`, modelu z `-m` i kontynuacji z `-s`. Uprawnienia i czas działania narzędzi OpenCode kontroluje CLI. Opcja `/approve` dotyczy poleceń powłoki z czatów WWW.

### Firefox

W `about:debugging#/runtime/this-firefox` wybierz tymczasowe wczytanie dodatku i otwórz `extension/manifest.json`. Zaloguj się do wybranych usług w tym samym profilu. Rozszerzenie wymaga ponownego wczytania po restarcie Firefoksa. `extension/build.sh` pakuje źródła do niepodpisanego XPI. Szczegóły są w [opisie rozszerzenia](extension/README.md).

Claude i Gemini działają przez karty przeglądarki. Model wybierasz na stronie. Przełącznik myślenia jest dostępny dla DeepSeek, Qwen, Z.ai, ChatGPT i Kimi. DeepSeek, Claude i Gemini mają obsługę przycisku Continue przy najnowszej odpowiedzi, z limitem ośmiu kontynuacji. Selektory stron wymagają weryfikacji po zmianach w serwisach.

Wiadomości, załączniki, instrukcje projektu i wyniki narzędzi docierają do wybranej usługi. Instrukcja nyx jest pobierana z `~/.config/opencode/agents/nyx.md` i trafia do czatu WWW. OctoCode nie pokazuje jej jako wiadomości użytkownika. Nie umieszczaj w niej sekretów. Korzystaj z zaufanych projektów i sprawdź zasady wybranej usługi.

W trybie plan polecenia są tylko wyświetlane. W build i nyx ustaw `/approve on`, aby wybrać „Uruchom” albo „Odrzuć” dla każdej komendy. „Pomiń komendę” kończy wybrany proces. Po 60 sekundach OctoCode przerywa polecenie i zachowuje częściowy wynik.

Jeśli OctoCode po ośmiu próbach odczytu nadal wykrywa niedokończoną komendę, przerywa krok i pomija wszystkie polecenia z tej odpowiedzi.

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
- `OCTO_OPEN=<id rozmowy lub sesji>` otwiera rozmowę po starcie, a `OCTO_INPUT='/lo'` wypełnia pole wpisywania.
