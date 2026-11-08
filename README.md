# 🐙 OctoCode

Fioletowa osmiorniczka — desktopowa nakladka na **opencode**, napisana w **Rust** (egui/eframe).
Styl zblizony do Claude Code desktop: pasek boczny z historia, czat z dymkami, pole wpisywania.

## Jak dziala

OctoCode **nie korzysta z HTTP API** opencode. Steruje nim przez komendy CLI:

```
opencode run --format json --auto [-s <sesja>] [-m <model>] "<wiadomosc>"
```

Strumien NDJSON z `opencode` jest parsowany na biezaco (start kroku, narzedzia,
tekst, statystyki) i renderowany w interfejsie. Sesje sa kontynuowane przez
przekazanie `-s <id>` — dlatego historia rozmowy jest zachowana po stronie opencode.

## Wymagania

- Rust (cargo) — jest w `~/.cargo/bin`
- zainstalowany `opencode` (wykrywany w `~/.opencode/bin/opencode` lub w PATH)
- Linux + GTK/X11 lub Wayland (egui)

## Uruchomienie

```bash
./build.sh          # buduje (release)
./run.sh            # odpala (zbuduje, jesli trzeba)
```

## Ustawienia (⚙)

- **Model** — `provider/model`, np. `opencode/big-pickle`. Puste = model domyslny.
- **Katalog roboczy** — w nim opencode widzi pliki i uruchamia narzedzia.

Stan (sesje, model, katalog) zapisywany w `~/.local/share/octocode/state.json`.

## Skroty

- **Enter** — wyslij, **Shift+Enter** — nowa linia
- **Ctrl+N** — nowy czat

## Dodatkowe

- `OCTO_OPEN=ses_...` otwiera konkretna sesje od razu po starcie (pomocne do podgladu).
