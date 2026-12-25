# OctoCode Web Agent (rozszerzenie Firefoksa) v1.16

Most między OctoCode a czatami AI w przeglądarce: **DeepSeek** (chat.deepseek.com), **Qwen** (chat.qwen.ai),
**Z.ai** (chat.z.ai), **ChatGPT** (chatgpt.com), **Claude** (claude.ai), **Gemini** (gemini.google.com) i **Kimi** (www.kimi.com, ta sama aplikacja działa pod www.kimi.ai).
Rozszerzenie pobiera wiadomości z lokalnego mostu OctoCode (`http://127.0.0.1:8767`), wpisuje je w czat strony
i odsyła odpowiedź jako Markdown (z blokami ```lang). Komendy z bloków ```bash wykonuje OctoCode, nie strona.

Id gecko zostaje `deepseek-agent@vsake.local`, więc v1.3 zastępuje starą wersję „DeepSeek Agent” 0.10.

## Instalacja

Pobierz podpisany plik `octocode-firefox-1.16.xpi` z [wydań](https://github.com/vSake-clean/OctoCode/releases/latest) i zainstaluj go w `about:addons` → koło zębate → „Zainstaluj dodatek z pliku…”. Dodatek zostaje po restarcie Firefoksa.

## Instalacja do testów

Otwórz `about:debugging#/runtime/this-firefox`, wybierz tymczasowe wczytanie dodatku i wskaż `manifest.json`. Zaloguj się na stronie wybranej usługi. Po restarcie Firefoksa wczytaj dodatek ponownie. Skrypt `./build.sh` w tym katalogu tworzy niepodpisany plik XPI.

Adaptery DeepSeek, Claude i Gemini szukają przycisku „Continue” przy ostatniej odpowiedzi i czekają na zmianę tekstu. Obowiązuje limit ośmiu kontynuacji. Niektóre interfejsy zależą od konta i wersji strony. Testy adapterów korzystają z przykładowych elementów DOM.

## Podpis Mozilli

Zwykły Firefox instaluje na stałe tylko podpisane dodatki. Podpis jest darmowy, ale wymaga Twojego konta Mozilli, więc ten krok robisz sam:

1. Zaloguj się na [addons.mozilla.org](https://addons.mozilla.org/developers/addon/api/key/) i utwórz klucz API.
2. Uruchom w terminalu `extension/podpisz.sh`. Skrypt zapyta o „Wystawcę JWT” (issuer, zaczyna się od `user:`) i „Klucz tajny JWT” (secret) z tej strony. Sekretu nie widać na ekranie i żaden klucz nie trafia do pliku.
3. Podpisany plik XPI pojawi się w `dist-paczki`. Zainstalujesz go w Firefoksie: `about:addons` → koło zębate → „Zainstaluj dodatek z pliku…”.

Dodatek idzie kanałem „unlisted”: Mozilla go podpisuje, ale nie pokazuje w katalogu. Tego samego numeru wersji nie da się podpisać dwa razy, więc przed kolejnym podpisem zwiększ `version` w `manifest.json`. Samo sprawdzenie, bez konta: `extension/podpisz.sh --sprawdz`.

Manifest deklaruje przekazywanie treści stron i rozmów, bo dodatek oddaje odpowiedzi czatów programowi OctoCode na tym samym komputerze (`127.0.0.1`). Nigdzie indziej ich nie wysyła.

## Struktura

| Plik | Rola |
| --- | --- |
| `manifest.json` | MV2, uprawnienie tylko do `http://127.0.0.1:8767/*`; dla każdej domeny najpierw `content/sites/<site>.js`, potem `content/core.js` |
| `background.js` | kanały kart (`tabChan`), przekazywanie żądań do mostu, otwieranie kart w tle (`spawn`), zamykanie kart (`/__close`) |
| `content/core.js` | wspólna logika: czekanie na pole, załączniki, wysyłka z ponawianiem, wykrywanie limitu, czekanie na odpowiedź, stabilizacja, HTML → Markdown, heartbeat `/ping`, pętla `/poll`; pomocniki dla adapterów w `window.OCTO` |
| `content/sites/{deepseek,qwen,zai,chatgpt,kimi,claude,gemini}.js` | adaptery stron (`window.OCTO_SITE`): selektory i obsługa danej strony |
| `build.sh` | pakuje `octocode-web-agent.xpi` (wszystko poza skryptami i samym `.xpi`) |
| `podpisz.sh` | sprawdza dodatek narzędziem Mozilli i wysyła go do podpisu |

### Adapter strony (`window.OCTO_SITE`)

| Pole | Znaczenie |
| --- | --- |
| `key`, `name` | `deepseek` / `qwen` / `zai` / `chatgpt` / `kimi` / `claude` / `gemini` i nazwa do komunikatów |
| `home` | adres nowego czatu |
| `chatUrlRe` | adres zapisanego czatu; tylko na taki adres wolno zrobić `goto` |
| `isHome()` | czy karta jest na stronie nowego czatu (domyślnie ścieżka `home`) |
| `findInput()` | pole wiadomości (textarea albo contenteditable) |
| `setText(el, text)` | wpisanie: textarea przez natywny setter + `input`; contenteditable (Lexical, ProseMirror) przez zdarzenie `paste` z `DataTransfer`, w razie braku obsługi `execCommand` linia po linii |
| `submit(el, attempt)` | wysyłka: przycisk „wyślij” albo Enter (na zmianę przy ponowieniach) |
| `messageNodes()` | kontenery odpowiedzi asystenta w kolejności (bez treści myślenia) |
| `isGenerating()` | `true`, gdy strona jeszcze pisze lub myśli (przycisk stop itp.); `null` = nie wie |
| `rateLimitRe`, `rateLimited()` | rozpoznanie komunikatu o limicie wiadomości |
| `fileInput` | selektor (lub lista) pola pliku do załączników |
| `msgSel`, `skipSel` | obszary wiadomości (tam nie szukamy komunikatu o limicie) i fragmenty pomijane w Markdown (myślenie, paski akcji) |
| `setThinking(on)` | opcjonalne, best-effort: DeepThink / Thinking itp. |
| `codeBlock(n)` | opcjonalne: `{lang, code}` dla bloku kodu w formacie strony |

## Protokół mostu

Wszystkie żądania idą jako `POST` JSON z `Origin: moz-extension://…` (most akceptuje tylko takie).
Każde niesie `"chan": "<site>:<nazwa>"`, gdzie `site ∈ deepseek | qwen | zai | chatgpt | kimi | claude | gemini`,
a `nazwa ∈ main | c<N> | sub<N>` (N od 1 do 50). Kanał dopisuje `background.js`, nie strona.

| Ścieżka | Ciało | Odpowiedź |
| --- | --- | --- |
| `/poll` | `{chan}` | `{job: {id, text, new_chat, goto, files: [{name, mime, b64}], site, thinking: true \| false \| null} \| null, spawn: ["qwen:c2", "deepseek:sub3", …], close: bool}` |
| `/reply` | `{chan, id, text, done, error?, url}` | `{cancel: bool}` |
| `/requeue` | `{chan, id}` | dowolna |
| `/ping` | `{chan}` | dowolna (heartbeat co 10 s, także w trakcie długiej odpowiedzi) |
| `/ratelimit` | `{chan}` | dowolna (strona zgłosiła limit; OctoCode zwalnia tempo subagentów) |

Obsługa zadania w karcie:

- `site` różne od strony karty: odpowiedź z błędem (nie powinno się zdarzyć).
- `new_chat`: gdy karta nie jest na nowym czacie (albo widać na niej odpowiedzi), `/requeue` i przejście na `home`;
  po przeładowaniu zadanie wraca bez flagi.
- `goto`: tylko gdy pasuje do `chatUrlRe` tej strony i różni się od bieżącego adresu: `/requeue` i przejście.
- `thinking != null`: `setThinking(thinking)` po pierwszym wpisaniu tekstu, przed wysyłką (jeśli adapter je ma).
- Odpowiedź leci kolejnymi `/reply` z `done: false`; `cancel: true` w odpowiedzi przerywa czekanie.
- Koniec odpowiedzi: tekst stoi 3,5 s (20 s, gdy jest otwarty blok kodu) **oraz** `isGenerating()` nie zwraca `true`.
  Samemu wskaźnikowi „generuje” wierzymy najwyżej 90 s ciszy, żeby zły selektor nie zawiesił pracy.
- Brak odpowiedzi: błąd po 120 s; gdy strona pokazuje, że generuje (długie myślenie), czekamy do 10 min.
- Limit: przy nieudanej wysyłce lub komunikacie po wysłaniu `/ratelimit`, odczekanie 30…90 s i ponowienie, najwyżej 6 razy.
  Komunikat widoczny już przed wysłaniem nie powoduje ponownej wysyłki.
- Błędy mają w treści nazwę strony, np. „Nie znaleziono pola tekstowego Qwen (zalogowany?)”.

### Kanały i karty (`background.js`)

- Karta otwarta przez rozszerzenie ma swój kanał (`tabChan[tabId] = "<site>:<nazwa>"`). Każda inna karta danej strony
  to `<site>:main`, gdzie `site` pochodzi z adaptera tej karty. Karta otwarta pod kanał jednej strony, którą użytkownik
  przeniósł na inną stronę, staje się `main` tej nowej strony.
- `spawn` z `/poll`: dla każdego poprawnego kanału, który nie ma karty (otwartej przez nas albo takiej, która odezwała się
  w ostatnich 30 s), otwieramy w tle kartę pod `home` strony z nazwy kanału, po jednej co ~1,2 s.
- `close: true`: karta prosi o `/__close`; zamykane są tylko karty otwarte przez rozszerzenie, karta użytkownika zostaje.

## Stan weryfikacji selektorów (2026-12-04)

Sprawdzane we wbudowanej przeglądarce **bez logowania i bez wysyłania wiadomości**. „Na żywo” = adapter uruchomiony
na prawdziwej stronie (wpisanie tekstu, stan przycisku, wyczyszczenie pola). „Z kodu strony” = klasy wyczytane ze skryptów
strony, bez działającej rozmowy, więc **niezweryfikowane**. Ostateczny test: jedna wiadomość na każdej stronie w Firefoksie
z zalogowanymi kontami.

| Strona | Pole i wpisywanie | Wysyłka | Odpowiedź | „Generuje” | Myślenie |
| --- | --- | --- | --- | --- | --- |
| DeepSeek (wymaga logowania) | `textarea`, natywny setter: z v0.10, działało w praktyce | Enter: z v0.10 | `.ds-markdown`: z v0.10; pomijanie `.ds-think-content`: z kodu strony | tylko faza myślenia DeepThink (blok myślenia bez odpowiedzi): z kodu strony | `.ds-toggle-button` „DeepThink”, `aria-pressed`: z kodu strony |
| Qwen (działa bez logowania) | `textarea.message-input-textarea`: na żywo | `button.send-button`: widoczny na żywo | `.chat-response-message` → ostatni `.qwen-markdown`: z kodu strony | `.chat-prompt-send-button .stop-button`: z kodu strony | menu `.qwen-thinking-selector` (Auto / Thinking / Fast): widziane raz po wpisaniu tekstu, otwiera się syntetycznym kliknięciem; pojawia się zależnie od modelu i flag strony, przy braku adapter nic nie robi |
| Z.ai (działa bez logowania) | `textarea#chat-input`: na żywo | `#send-message-button`: na żywo (aktywny po wpisaniu) | `.chat-assistant` → `#response-content-container`, pomijanie `.thinking-chain-container`: z kodu strony | brak `#send-message-button` i przycisk „Stop”: z kodu strony | przełącznik w wyborze modelu (menu albo panel `[role=dialog]`): otwieranie i zamykanie na żywo, sam przełącznik tylko po zalogowaniu, niezweryfikowany |
| ChatGPT (działa bez logowania) | `textarea[data-mobile-composer-prompt]`: na żywo; fallback `#prompt-textarea` (ProseMirror) | `[data-composer-submit]` (`button type=submit`): widoczny na żywo; fallback `[data-testid=send-button]` | `[data-message-role=assistant]` → `[data-assistant-markdown]`: z kodu strony; fallback `[data-message-author-role=assistant] .markdown` | `[data-stop-generating]`, `[data-message-streaming]`: z kodu strony | `data-thinking-selected` na formularzu: z kodu strony; włączanie przez menu „+”: best-effort, niezweryfikowane |
| Kimi (działa bez logowania) | edytor Lexical `.chat-input-editor`: na żywo (wklejanie wielu linii, podmiana, czyszczenie) | `.send-button-container` (klasa `disabled`): na żywo | `.chat-content-item-assistant` → `.segment-content`, kod `.segment-code`, pomijanie `.thinking-container`: z kodu strony | `.awaiting-assistant-item`, `.segment-pending-loading`: z kodu strony | przełącznik nie występuje bez logowania; szukany po napisie „Thinking/思考”, niezweryfikowany |

Wykrywanie limitu: wzorce tekstu z kodu stron (DeepSeek „Messages too frequent” z v0.10, Kimi `.segment-429-tip`),
pozostałe ogólne („too many requests”, „rate limit”, „usage limit”, „osiągnięto limit”); niezweryfikowane.

Testy poza stronami:

- `background.js` w node z atrapą `browser.tabs` i `fetch`: kanały kart, odrzucanie złych kanałów (`evil:main`, `qwen:c0`,
  `qwen:c51`), jedna karta na kanał, otwieranie pod właściwym `home`, zamykanie tylko kart rozszerzenia.
- `core.js` z adapterem Kimi na sztucznej stronie z atrapą mostu: wpisanie tekstu z blokiem kodu, włączenie myślenia,
  czekanie na zniknięcie wskaźnika „generuje” (koniec przyszedł 0,2 s po nim, nie po 3,5 s ciszy), Markdown z pominiętym
  myśleniem i paskiem akcji.

## Znane ryzyka

- Strony często zmieniają DOM; adaptery są osobnymi plikami, żeby łatwo je poprawiać.
- Qwen rysuje kod edytorem Monaco, a długi skrypt tylko częściowo. Adapter czyta pełne źródło ze składnika strony; gdy go nie znajdzie i widać tylko część wierszy, blok dostaje język `text`, żeby ucięta komenda się nie wykonała.
- ChatGPT dla zalogowanych nie ma znanych znaczników odpowiedzi. Adapter bierze blok tuż po naszej wiadomości (`answerAfterSent`).
- Karta w tle prawie nie dostaje klatek. Gdy strona nie wyśle w niej wiadomości, rozszerzenie pokazuje ją na czas wysyłki i wraca do karty użytkownika. W tej chwili naciskane klawisze mogą trafić do pola czatu.
- Karta otwarta przez rozszerzenie, która milczy ponad 45 s, choć OctoCode na nią czeka, jest odświeżana.
- Strona może zamienić bardzo długi wklejony tekst na załącznik; rozszerzenie uznaje wtedy wiadomość za wysłaną dopiero, gdy strona pokaże nową rozmowę albo odpowiedź.
- Automatyzacja czatów webowych może naruszać regulaminy tych serwisów.
