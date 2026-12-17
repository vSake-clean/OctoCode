# Prompt: przebudowa OctoCode

Skopiuj wszystko poniżej linii i wklej agentowi AI uruchomionemu w katalogu repo OctoCode.

---

Przebuduj aplikację desktopową OctoCode.

## Cel

- Aplikacja na **Electronie**, z interfejsem w **React (TypeScript)**.
- Obecna logika w Rust zostaje i działa jako **osobny proces** pod interfejsem.
- Wszystko, co dziś umie OctoCode, działa w nowej wersji.

## Wygląd

- Ciemny motyw z fioletowym akcentem i osmiorniczką jako logo.
- Trzy kolumny:
  - **po lewej** lista sesji opencode i rozmów `ds ·` ze statusem (w toku, gotowe, czeka na zgodę) i liczbą zmian, wyszukiwarka, przycisk nowego zadania, na dole katalog roboczy i gałąź git;
  - **w środku** rozmowa z widocznymi krokami narzędzi i ich wyjściem na żywo, pod nią pole wpisywania z chipami silnika, modelu i pętli;
  - **po prawej** panel „Zmiany” z diffem zmienionych plików, który da się zwinąć.
- Interfejs po polsku.
- Działa poprawnie także w wąskim oknie.

## Funkcje (parytet z obecną wersją)

- [ ] Silnik opencode: wysyłanie, odpowiedź na żywo, kontynuacja sesji, wybór modelu, historia sesji.
- [ ] Silnik DeepSeek przez rozszerzenie Firefoksa, agenci plan / build / nyx (prompt nyx nigdy nie jest pokazywany w interfejsie).
- [ ] Komendy agenta z limitem 60 s, wyjście na żywo, „pomiń komendę”, zatwierdzanie komend przyciskami „uruchom / odrzuć”.
- [ ] Subagenci z limitem równoległych zadań i chipami postępu z logiem.
- [ ] Komendy `/` z podpowiedziami nad polem: `/loop`, `/new`, `/plan`, `/build`, `/nyx`, `/deepseek`, `/opencode`, `/cwd`, `/stop`, `/compact`, `/approve`, `/rename`, `/export`, `/search`, `/clear`, `/attach`, `/agents`, `/swarm`.
- [ ] Pętle `/loop` (stały odstęp i tryb, w którym agent sam wybiera przerwę), chip z odliczaniem.
- [ ] Zapisane rozmowy DeepSeek: otwieranie, zmiana nazwy, usuwanie.
- [ ] Historia promptów strzałkami.
- [ ] Załączniki: przeciąganie pliku do okna i `/attach`.
- [ ] Skróty: Enter, Shift+Enter, Ctrl+N, Esc.
- [ ] Ustawienia (model, katalog roboczy) i zapamiętywanie stanu między uruchomieniami.
- [ ] Zmienne `OCTO_OPEN`, `OCTOCODE_DS_DIR`.
- [ ] Ikona, skrót na pulpicie, uruchamianie przez `run.sh`.

## Ograniczenia

- Linux.
- Istniejące dane w `~/.local/share/octocode/` (stan, historia, rozmowy DeepSeek) muszą zostać odczytane przez nową wersję.
- Stara wersja działa, dopóki nowa nie ma pełnego parytetu.
- Nie dodawaj AI jako współautora commitów ani jako contributora.
- Commity z opisami po polsku.
- README (polskie i angielskie) opisuje nową wersję.

## Gotowe, gdy

- Aplikacja buduje się i uruchamia jednym poleceniem.
- Każdy punkt z listy funkcji jest oznaczony: działa / nie działa / nie sprawdzone, z informacją, jak go sprawdzono.
- Zrzuty ekranu nowej wersji są w `docs/`.
