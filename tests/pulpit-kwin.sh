#!/bin/bash
# Kursor agenta w prawdziwym KWin, ale ukrytym: wirtualny ekran, prywatna sesja D-Bus, bez X.
# Nic nie pokazuje się na pulpicie użytkownika. Najpierw wstaje atrapa portalu, żeby prawdziwy portal nie zajął jej nazwy.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
command -v kwin_wayland >/dev/null && command -v dbus-run-session >/dev/null || { echo "POMIJAM: brak kwin_wayland albo dbus-run-session"; exit 0; }
out=$(mktemp -d "${TMPDIR:-/tmp}/octo-kwin-XXXXXX")
trap '[[ -n ${OCTO_KWIN_ZOSTAW:-} ]] && echo "Pliki testu: $out" || rm -rf "$out"' EXIT
cat > "$out/sesja.sh" <<IN
#!/bin/bash
case "\$DBUS_SESSION_BUS_ADDRESS" in ""|*"/run/user/$(id -u)/bus"*) echo "ODMAWIAM: prawdziwa magistrala"; exit 2;; esac
python3 "$here/pulpit-portal-atrapa.py" "$out/portal.log" > "$out/atrapa.out" 2>&1 &
for i in \$(seq 100); do grep -q GOTOWA "$out/atrapa.out" 2>/dev/null && break; sleep 0.1; done
grep -q GOTOWA "$out/atrapa.out" || { echo "Atrapa portalu nie wstała"; cat "$out/atrapa.out"; exit 1; }
kwin_wayland --virtual --no-lockscreen --socket "octo-kwin-$$" --width 1366 --height 768 --exit-with-session "$out/w-srodku.sh" > "$out/kwin.log" 2>&1
IN
cat > "$out/w-srodku.sh" <<IN
#!/bin/bash
exec >"$out/wynik.log" 2>&1
[[ -n \${DISPLAY:-} ]] && { echo "ODMAWIAM: DISPLAY ustawiony"; exit 2; }
OUT="$out" ELECTRON_RUN_AS_NODE=1 "$here/../node_modules/electron/dist/electron" "$here/pulpit-kwin.cjs"
echo "KOD \$?"
IN
chmod +x "$out/sesja.sh" "$out/w-srodku.sh"
env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS timeout 150 dbus-run-session -- "$out/sesja.sh" || true
if [[ ! -s $out/wynik.log ]]; then echo "KWin nie uruchomił testu"; tail -5 "$out/kwin.log" 2>/dev/null; exit 1; fi
cat "$out/wynik.log"
grep -q "^KWIN OK" "$out/wynik.log"
