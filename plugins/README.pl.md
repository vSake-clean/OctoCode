# Pluginy OctoCode

[English](README.md) · **Polski**

Plugin to folder z plikiem `plugin.json` i modułem CommonJS. Instalujesz go w OctoCode przez **Pluginy → Wybierz folder**. Kopia trafia do `~/.config/octocode/plugins/<id>/`, a dane do `~/.config/octocode/plugin-data/<id>.json`.

Plugin działa w osobnym procesie Node z Twoimi uprawnieniami. To nie jest piaskownica: lista `permissions` mówi użytkownikowi, co plugin deklaruje, a OctoCode blokuje bez deklaracji tylko `ask`, `notify`, `project` i `chat`. Instaluj kod, któremu ufasz.

## Katalog

| Plugin | Dział | Co robi |
| --- | --- | --- |
| **Kolejka zadań** | AI | Wrzucasz listę zadań, a OctoCode robi je po kolei w osobnych rozmowach i na końcu daje znać. |
| **Kronikarz Obsidian** | AI | DeepSeek czyta zakończone sesje i robi z nich notatki w Obsidianie: co powstało, jakie zapadły decyzje i co zostało do zrobienia. |
| **Nadzorca Codex** | AI | DeepSeek pilnuje wybranej sesji Codex w aplikacji ChatGPT: prowadzi ją do celu, zawraca na temat i wznawia po odnowieniu limitu. |
| **Biblioteka promptów** | AI | Szablony z polami do wypełnienia, wstawiane jednym kliknięciem do pola wiadomości. |
| **Rada modeli** | AI | Jedno pytanie do kilku modeli naraz. Sędzia zestawia odpowiedzi, pokazuje różnice i daje werdykt. |
| **Strażnik limitów** | AI | Pokazuje zużycie limitów Codexa, godzinę odnowienia i powiadamia, gdy znowu można pracować. |
| **Lista zmian** | Kod | Zamienia historię Git od ostatniego wydania w czytelną listę zmian dla ludzi. |
| **Łowca TODO** | Kod | Zbiera z projektu wszystkie TODO, FIXME i HACK. Każde wyślesz do rozmowy jednym kliknięciem. |
| **Pisarz commitów** | Kod | Układa opis commita z przygotowanych zmian. Możesz go poprawić i zatwierdzić bez wychodzenia z OctoCode. |
| **Recenzent zmian** | Kod | Drugi model czyta zmiany w projekcie i wypisuje błędy od najpoważniejszego. Ręcznie albo po każdym commicie. |
| **Skaner sekretów** | Kod | Szuka w projekcie kluczy API, tokenów i haseł, zanim trafią do commita. Nigdy nie pokazuje znalezionej wartości. |
| **Strażnik testów** | Kod | Pilnuje projektu, po każdej zmianie puszcza testy i odzywa się tylko wtedy, gdy coś się zepsuło albo naprawiło. |
| **Zależności** | Kod | Sprawdza, które paczki npm i Cargo w projekcie mają nowsze wersje. |
| **Notatnik projektu** | Praca | Osobna kartka na notatki dla każdego projektu. Zmienia się razem z katalogiem. |
| **Pomodoro** | Praca | Minutnik pracy i przerw z licznikiem ukończonych rund. |
| **Powiadomienia na telefon** | Praca | Daje znać przez ntfy albo bota Telegram, gdy misja się skończy lub utknie, a komenda czeka na zgodę. |
| **Statystyki** | Praca | Ile rozmawiasz z AI: sesje według dni, narzędzi, silników i projektów. |
| **Szukacz sesji** | Praca | Przeszukuje treść wszystkich zapisanych rozmów z OctoCode, Codexa i Claude Code naraz. |
| **Tłumacz i korektor** | Praca | Tłumaczy, poprawia, skraca i upraszcza tekst wybranym modelem. |
| **Kopia rozmów** | System | Codzienna kopia rozmów i ustawień OctoCode do jednego archiwum, z limitem starych kopii. |
| **Monitor systemu** | System | Procesor, pamięć, dysk i temperatura na żywo. Ostrzega, gdy kończy się miejsce lub RAM. |
| **Porządki na dysku** | System | Znajduje node_modules, target i inne ciężkie foldery budowania. Pokazuje rozmiar i wiek, niczego nie kasuje. |
| **Lokalne serwery** | System | Pokazuje, co nasłuchuje na portach tego komputera i czy jest widoczne z sieci. |

Pluginy z modelem wysyłają mu treść dopiero po naciśnięciu przycisku. Wyjątki włączasz sam: Kronikarz po starcie, Nadzorca po starcie i Recenzent z opcją sprawdzania każdego commita. Porządki na dysku niczego nie kasują, a Kopia rozmów usuwa tylko własne stare archiwa.

## plugin.json

```json
{ "api": 1, "id": "moj-plugin", "name": "Mój plugin", "version": "1.0.0", "description": "Co robi",
  "icon": "Plug", "main": "main.cjs", "permissions": ["ask"] }
```

`id` to małe litery, cyfry i myślniki. Dostępne uprawnienia: `ask`, `project`, `chat`, `sessions`, `system`, `codex`, `notify`, `files`, `network`. Pole `category` ustawia dział na liście. Nazwy ikon są w [icons.json](../desktop/icons.json).

## Moduł

```js
exports.activate = ctx => {
  const show = text => ctx.view({ blocks: [
    { type: 'form', id: 'f', title: 'Pytanie', open: true,
      fields: [{ key: 'q', type: 'area', label: 'Treść' }, { key: 'engine', type: 'engine', label: 'Silnik', value: 'deepseek' }],
      actions: [{ label: 'Zapytaj', icon: 'Send', action: 'ask', primary: true }] },
    { type: 'note', text }
  ] })
  show('')
  return { async action(name, value) { if (name === 'ask') show(await ctx.ask(value.engine, value.q)) } }
}
```

| `ctx` | Działanie |
| --- | --- |
| `data`, `save()` | Obiekt zapisywany między uruchomieniami |
| `view({ blocks })` | Opis widoku: bloki `form`, `card`, `note`, `stats`, `bars`, `row`, `list`, `text`. Typy pól i bloków są w [types.ts](../desktop/types.ts) |
| `ask(silnik, tekst, signal?)` | Odpowiedź tekstowa z `deepseek`, `claude`… albo z modelu OpenCode `dostawca/model`. Polecenia z odpowiedzi nie są wykonywane |
| `project`, `onProject(fn)` | Katalog, bieżąca rozmowa i stan otwartych rozmów. Rozmowa z misją ma `mission: { status, created, ended, stuck }` (`stuck`: stanęła sama i czeka na użytkownika), a czekająca na zgodę `ask`: klucz prośby, bez treści komendy. Wymaga `project` |
| `insert(tekst)`, `copy(tekst)`, `task(tekst)` | Wstawia do pola wiadomości, kopiuje, zleca zadanie w nowej rozmowie. Wymaga `chat` |
| `every(ms, fn)` | Powtarza bez nakładania się przebiegów. Zwraca uchwyt dla `clearInterval` |
| `notify(tytuł, treść)` | Powiadomienie, gdy okno OctoCode nie jest aktywne |

`require('octocode')` daje wspólne narzędzia: `sources` i `read` (zapisane sesje), `redact` (wycinanie sekretów), `exec`, `git`, `number`, `expand`, `tilde`, `clock`, `size`.

Wyjątek z `action` pojawia się nad widokiem. Interfejs rysuje tylko znane bloki i traktuje całą treść jako tekst. Hasła i tokeny bierz z pola typu `secret`: nie ma ono wartości, a `empty` to podpowiedź, np. „zapisany”.

## Nadzorca Codex

Wybrany silnik (domyślnie DeepSeek w Firefoksie) czyta ostatnie tury sesji Codex z aplikacji ChatGPT i decyduje, co napisać dalej. Wiadomość trafia do sesji przez `codex queue`, więc plugin nie klika po ekranie i nie używa schowka.

1. Uruchom aplikację ChatGPT i otwórz sesję Codex, w której jest już co najmniej jedna tura.
2. Połącz DeepSeeka: Firefox z [rozszerzeniem](../extension/README.md) i zalogowanym kontem. Możesz też wybrać model OpenCode.
3. W **Pluginy → Nadzorca Codex** wybierz sesję, wpisz instrukcje i naciśnij **Uruchom nadzór**.

| Sytuacja | Zachowanie |
| --- | --- |
| Praca idzie dobrze | Tryb „Prowadź do celu” wysyła następny krok. Tryb „Tylko pilnuj tematu” milczy |
| Zejście z tematu | Wiadomość, co porzucić i do czego wrócić. Ocena następuje po zakończeniu tury |
| Limit użycia | Czeka na godzinę odnowienia podaną przez Codex, dodaje minutę i prosi o dokończenie |
| Cykl, np. 300 minut | Po każdym odstępie pisze następny krok z instrukcji |
| Odmowa | Najwyżej dwa rzeczowe wyjaśnienia na podstawie Twoich instrukcji i faktów, z pytaniem o sporną część. Potem pauza i powiadomienie. „Wznów” zeruje licznik |
| Przerwanie tury w ChatGPT, hasło, płatność, nieodwracalna decyzja | Pauza i powiadomienie |

Nadzór zatrzymuje się po ustawionej liczbie wiadomości i gdy nadzorca chce wysłać drugi raz to samo. OctoCode musi być włączony. Fragmenty sesji, w tym końcówki poleceń, trafiają do wybranego nadzorcy. Codex wykonuje wiadomości z uprawnieniami ustawionymi w tej sesji, więc przy pełnym dostępie do dysku rozważ „Pytaj mnie przed wysłaniem każdej wiadomości”.

Niestandardowe położenie programu Codex ustawisz przez `OCTOCODE_CODEX`.

## Powiadomienia na telefon

Domyślnie nic nie wysyła. Kanał rusza dopiero po udanym **Wyślij próbne**, a każda zmiana jego ustawień wymaga nowej próby.

- **ntfy**: zainstaluj aplikację ntfy i dodaj w niej temat pokazany w pluginie. Na ntfy.sh temat jest publiczny dla każdego, kto go zna, więc zostaw wylosowany. Możesz podać własny serwer.
- **Telegram**: utwórz bota u @BotFather, napisz do niego cokolwiek i wpisz token oraz id czatu.

| Temat | Zachowanie |
| --- | --- |
| Kiedy | Koniec misji, misja, która utknęła, komenda czekająca na zgodę dłużej niż 60 s i opcjonalnie koniec odpowiedzi dłuższej niż 5 min. Misja zatrzymana przez Ciebie nie wysyła nic |
| Treść | Ogólna, np. „Misja skończona”. Tytuł rozmowy dodasz osobnym przełącznikiem. Komend plugin nie zna |
| Token bota | Leży w `plugin-data/telefon.json` z prawami 600 i trafia tylko do `api.telegram.org`. Widok pokazuje „zapisany”. Plugin „Kopia rozmów” pomija ten plik, więc token nie trafia do archiwów. |
| Połączenie | Tylko https, a http w tym komputerze i sieci lokalnej. Bez przekierowań. Najwyżej 3 próby, a gdy serwer zamilknie po wysłaniu, plugin nie ponawia, żeby nie wysłać dwa razy |
| Tempo | Co najmniej 15 s przerwy i 30 wysyłek na godzinę. Zdarzenia z tego czasu idą jedną wiadomością |

OctoCode musi być włączony. Zgody na komendę nie da się udzielić z telefonu.

## Kronikarz Obsidian

Gdy sesja nie zmienia się przez 15 minut, wybrany silnik (domyślnie DeepSeek w Firefoksie) streszcza ją, a plugin zapisuje notatkę w `Sesje AI/RRRR-MM-DD Tytuł.md`: podsumowanie, zrobione, decyzje, problemy, do zrobienia, tagi i powiązane notatki z sejfu. Odnośnik trafia do notatki dziennej pod „Sesje AI”.

| Temat | Zachowanie |
| --- | --- |
| Źródła | OctoCode, Codex i opcjonalnie Claude Code. Sesje OpenCode uruchamiane poza OctoCode nie są czytane |
| Start | Nic nie jest wysyłane przed naciśnięciem „Uruchom kronikę”. Starsze sesje tylko po podaniu liczby dni |
| Dalszy ciąg sesji | Podmienia tekst między znacznikami `kronikarz:start` i `kronikarz:koniec`. Dopiski poza nimi zostają |
| Usunięta, przeniesiona lub pozbawiona znaczników notatka | Plugin jej nie odtwarza i nie zmienia |
| Prywatność | Treść sesji trafia do wybranego silnika. Typowe klucze i hasła są wcześniej wycinane, ale filtr nie zna każdego formatu. Wrażliwe projekty dodaj do „Pomijaj foldery” |
| Długie sesje | Silnik dostaje początek i koniec, łącznie około 45 tys. znaków |
