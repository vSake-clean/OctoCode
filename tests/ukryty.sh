#!/usr/bin/env bash
# Uruchamia test okna na ukrytym ekranie. Samo xvfb-run nie wystarcza: w sesji Wayland Electron otworzyłby okno na prawdziwym pulpicie.
exec env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 xvfb-run -a -s "-screen 0 1400x960x24" "$@"
