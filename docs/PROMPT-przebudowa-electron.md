# Prompt: przebudowa OctoCode na Electron + React + rdzeń Rust (styl Codex)

Skopiuj wszystko poniżej linii i wklej agentowi AI (Claude Code, Codex itp.) uruchomionemu w katalogu repo OctoCode.

---

Przebuduj aplikację desktopową OctoCode z Rust/egui na **Electron + React (TypeScript)** z **rdzeniem w Rust jako osobnym procesem**. Wygląd w stylu Codex desktop. Pracuj etapami, po każdym etapie aplikacja ma się budować i działać.

## Kontekst: co jest teraz

- OctoCode to desktopowa nakładka na `opencode` (Linux). Przeczytaj najpierw `README.md`: opisuje wszystkie funkcje, które muszą przetrwać przebudowę.
- Kod: `src/` (Rust, ok. 7,8 tys. linii).
  - `engine.rs`: uruchamianie `opencode run --format json ...`, parsowanie NDJSON, sesje, historia, modele. **Nie zależy od egui.**
  - `deepseek.rs`: silnik DeepSeek, serwer HTTP na `127.0.0.1:8767` dla rozszerzenia Firefoksa (sprawdza Origin), wykonywanie bloków bash z limitem 60 s, „pomiń komendę”, `/approve`, subagenci (kolejka, limit kart), przypominanie promptu agenta. **Nie zależy od egui.**
  - `dschats.rs`: zapis rozmów DeepSeek w `~/.local/share/octocode/deepseek/ds_<id>.json`. **Nie zależy od egui.**
  - `main.rs` (3,3 tys. linii): **wymieszane** stan aplikacji i UI egui. Logika (m.in. `send_text`, `run_slash`, `handle_loop`/`fire_loop`/`after_run_loop`, `drain`, `persist`, `open_session`, `save_ds_chat`, `open_ds_chat`, `start_compact`, `export_chat`, `add_attachment`, historia promptów) musi trafić do rdzenia; rysowanie (`sidebar`, `chat_area`, `input_column`, `draw_message`, `tool_chip` itd.) zostaje zastąpione przez React.
  - `markdown.rs`, `theme.rs`: tylko UI egui, do zastąpienia.
- Stan: `~/.local/share/octocode/state.json` (sesje, model, katalog, historia 200 promptów). Zachowaj format albo napisz migrację.

## Docelowa architektura

```
octocode/
  core/          # crate Rust "octocode-core": binarka bez UI
  app/           # Electron + React + TypeScript (Vite, np. electron-vite)
    main/        # proces główny Electron: uruchamia core, przekazuje zdarzenia
    preload/     # contextBridge: bezpieczne API dla UI
    renderer/    # React UI
```

- **Rdzeń** (`core/`): przenieś tu `engine.rs`, `deepseek.rs`, `dschats.rs` i całą logikę aplikacji z `main.rs`. Komunikacja: **JSON Lines przez stdin/stdout** (jedna linia = jedna wiadomość). Logi diagnostyczne tylko na stderr.
  - Polecenia (UI → core), np. `{"id":1,"cmd":"send","text":"...","attachments":[...]}`, `stop`, `skip_command`, `approve`/`reject`, `new_chat`, `open_session`, `open_ds_chat`, `rename`, `delete`, `set_engine`, `set_agent`, `set_model`, `set_cwd`, `slash` (albo obsługa `/` w `send`), `get_state`.
  - Zdarzenia (core → UI), np. `state` (pełny snapshot na start), `message_start`, `text_delta`, `reasoning_delta`, `tool` (nazwa, status, wejście, wyjście na żywo), `message_done`, `sessions`, `loop_status`, `subagent`, `approval_request`, `error`.
  - Każde polecenie z `id` dostaje odpowiedź `{"re":1,"ok":true}` lub błąd.
  - Zdefiniuj typy w Rust (`serde`) i **wygeneruj z nich typy TS** (np. `ts-rs` albo `specta`), żeby protokół był jednym źródłem prawdy.
- **Electron main**: uruchamia `octocode-core` jako proces potomny, restartuje go po awarii, zabija przy zamknięciu okna. `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, UI dostaje tylko API z preload.
- **Renderer**: React + TypeScript, stan w jednym store (np. Zustand), markdown przez `react-markdown` + `remark-gfm`, podświetlanie kodu przez `shiki`. Bez ciężkich bibliotek komponentów; własne komponenty zgodnie z makietą.

## Wygląd: styl Codex

Wzór: `docs/podglad-wygladu/project/Codex.dc.html` (makieta HTML, otwórz ją w przeglądarce). Odwzoruj:

- Ciemny motyw. Tło `#0E0E10`, pasek boczny `#121215`, panel zmian `#0B0B0D`, obramowania `#232328`, tekst `#E8E8EA`, tekst drugorzędny `#A1A1AA`, akcent fiolet `#A78BFA` / przycisk `#7C3AED`, zielony `#4ADE80`, czerwony `#F87171`, żółty `#FBBF24`.
- Fonty: Inter (UI), JetBrains Mono (kod, ścieżki, komendy). Dołącz je lokalnie, bez pobierania z sieci przy starcie.
- Trzy kolumny:
  1. **Lewa**: logo (osmiorniczka z `assets/`), przycisk nowego zadania, wyszukiwarka, lista sesji opencode i rozmów `ds ·` z kropką statusu (w toku / gotowe / czeka na zgodę) i liczbą zmian, na dole katalog roboczy i gałąź git. Prawy klik: zmień nazwę, usuń.
  2. **Środek**: tytuł zadania + chip agenta, rozmowa (wiadomość użytkownika w ramce po prawej, odpowiedź jako tekst, kroki narzędzi jako lista z ikonami ✓ / ●, rozwijana szczegółami i wyjściem na żywo), na dole pole wpisywania z chipami silnika, modelu i pętli oraz przyciskiem wyślij/stop.
  3. **Prawa**: panel „Zmiany”: zmienione pliki i diff (dodane na zielono, usunięte na czerwono), licznik `+N −M`. Panel można zwinąć.
- Interfejs po polsku. Musi działać przy wąskim oknie (kolumny się zwijają).

## Funkcje, które muszą działać (parytet z obecną wersją)

Odhacz każdą przed zakończeniem; szczegóły w `README.md`:

- [ ] Silnik opencode: wysyłanie, strumieniowanie, kontynuacja sesji `-s`, wybór modelu, historia sesji z opencode.
- [ ] Silnik DeepSeek przez rozszerzenie (port 8767, sprawdzanie Origin), agenci plan / build / nyx (prompt nyx z `~/.config/opencode/agents/nyx.md`, nigdy nie pokazywany w UI).
- [ ] Wykonywanie komend z limitem 60 s, wyjście na żywo, „pomiń komendę”, `/approve` z przyciskami „uruchom / odrzuć”.
- [ ] Subagenci (blok ```subagent), limit `/agents <1-50>`, `/swarm`, chipy postępu z logiem.
- [ ] Komendy `/`: lista podpowiedzi nad polem (strzałki, Tab/Enter, Esc), wszystkie komendy z README (`/loop`, `/new`, `/plan`, `/build`, `/nyx`, `/deepseek`, `/opencode`, `/cwd`, `/stop`, `/compact`, `/approve`, `/rename`, `/export`, `/search`, `/clear`, `/attach`, `/agents`, `/swarm`).
- [ ] Pętle `/loop` (stały odstęp i tryb dynamiczny `[LOOP: 5m]` / `[LOOP: stop]`), chip z odliczaniem, zatrzymanie klikiem.
- [ ] Zapisane rozmowy DeepSeek (`ds ·` w panelu, otwieranie, zmiana nazwy, usuwanie).
- [ ] Historia promptów strzałkami (200 ostatnich, zapisywana).
- [ ] Załączniki: przeciąganie pliku do okna i `/attach` (tekst do 200 KB do promptu, obrazy/PDF/Office do 8 MB przez rozszerzenie).
- [ ] Skróty: Enter wyślij, Shift+Enter nowa linia, Ctrl+N nowy czat, Esc stop.
- [ ] Ustawienia (model, katalog roboczy) i zapis stanu w `state.json`.
- [ ] Zmienne `OCTO_OPEN`, `OCTOCODE_DS_DIR`.
- [ ] Ikona, `install-desktop.sh` i `run.sh` uruchamiające nową wersję.

## Etapy

1. **Rdzeń bez UI**: utwórz `core/` (workspace Cargo), przenieś moduły logiki, zastąp kanały `mpsc` do egui emisją zdarzeń JSON. Dodaj tryb testowy: `echo '{"id":1,"cmd":"get_state"}' | octocode-core`. Testy jednostkowe parsera NDJSON i protokołu.
2. **Szkielet Electron**: `app/` z electron-vite, uruchamianie rdzenia, preload z typowanym API, pusty układ trzech kolumn.
3. **Czat**: wysyłanie, strumieniowanie, kroki narzędzi, markdown, stop.
4. **Panel boczny i sesje**, potem **komendy /**, **pętle**, **DeepSeek i subagenci**, **załączniki**, **panel Zmiany**, **ustawienia**.
5. **Pakowanie**: AppImage (electron-builder), rdzeń dołączony jako `extraResources`; zaktualizuj `build.sh`, `run.sh`, `install-desktop.sh`, oba README.

Stara wersja egui ma działać, dopóki nowa nie osiągnie parytetu; usuń ją dopiero na końcu, osobnym commitem.

## Zasady

- Nie dodawaj AI jako współautora commitów (bez `Co-Authored-By`), nie dopisuj AI jako contributora.
- Małe commity z opisami po polsku, po jednym na etap lub funkcję.
- Nie zmieniaj formatu plików w `~/.local/share/octocode/` bez migracji.
- Nie loguj treści promptów ani tokenów do plików.
- Na koniec: lista funkcji z parytetu z oznaczeniem działa / nie działa / nie sprawdzone, i jak to sprawdziłeś.
