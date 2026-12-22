# OctoCode na Linuksie · weryfikacja z 20 grudnia 2026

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

1. Uruchom `npm run screenshots` po zainstalowaniu zależności. Skrypt tworzy tymczasowy projekt Git, uruchamia Electron z przykładową historią i zapisuje `docs/electron.png` oraz `docs/electron-waskie.png`.
2. Uruchom `./run.sh`. Zmień rozmiar, zwiń i otwórz panele, wyszukaj rozmowę, sprawdź dymki, Ctrl+N, strzałki, Shift+Enter i Esc. Przetestuj upuszczenie przykładowego pliku tekstowego.
3. Dla każdej usługi użyj pustego projektu testowego i agenta plan. Sprawdź pierwszą i kolejną wiadomość oraz otwarcie rozmowy po restarcie. Dla czatów WWW wczytaj [rozszerzenie](../extension/README.md) w Firefoksie. Porównaj stan karty, tekst strumienia i odpowiedź końcową.
4. W testowym katalogu sprawdź tryb build z `/approve on` i nieszkodliwym poleceniem `pwd`. Sprawdź odrzucenie i akceptację w osobnych turach. Przy dłuższej odpowiedzi zweryfikuj zachowanie Continue.

[Podgląd szeroki](podglad.html) · [Podgląd wąski](podglad-waski.html) · [Instrukcja uruchomienia](../README.pl.md)
