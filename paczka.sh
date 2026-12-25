#!/usr/bin/env bash
# Buduje paczki do pobrania: dist-paczki/octocode_<wersja>_<arch>.deb i octocode-<wersja>-linux-<arch>.tar.gz.
# Paczka ma w sobie Electron, więc użytkownik nie potrzebuje Rusta ani Node.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
version=$(node -p 'require("./package.json").version') arch=$(dpkg --print-architecture)
command -v dpkg-deb >/dev/null || { echo "Brak dpkg-deb" >&2; exit 1; }
./build.sh
cargo build --release --locked --bin octocode
# aplikacja na telefon, gdy jest Android SDK
if [[ -d ${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools ]]; then android/build.sh; fi
out=dist-paczki stage=$(mktemp -d "${TMPDIR:-/var/tmp}/octocode-paczka-XXXXXX")
trap 'rm -rf "$stage"' EXIT
app=$stage/deb/opt/octocode
mkdir -p "$app/bin" "$app/desktop" "$out"
cp -a node_modules/electron/dist "$app/electron"
mv "$app/electron/electron" "$app/electron/octocode"
cp -a dist plugins assets "$app/"
cp -a desktop/*.cjs desktop/*.json desktop/LICENSE-lucide "$app/desktop/"
cp -a desktop/phone "$app/desktop/"
mkdir "$app/extension" && (cd extension && tar -cf - --exclude='*.xpi' --exclude='*.sh' --exclude='.amo-upload-uuid' .) | tar -xf - -C "$app/extension"
install -m755 target/release/octocode "$app/bin/octocode"
strip "$app/bin/octocode"
install -m755 bin/octo-zdjecie bin/octo-pulpit "$app/bin/"
node -e 'const p = require("./package.json"); console.log(JSON.stringify({ name: "octocode", productName: "OctoCode", version: p.version, main: p.main }))' > "$app/package.json"
cat > "$app/octocode" <<'S'
#!/bin/sh
root="$(dirname "$(readlink -f "$0")")"
box="$root/electron/chrome-sandbox"
if [ ! -u "$box" ] && ! unshare -Ur true 2>/dev/null; then
  echo "This system blocks the sandbox OctoCode needs (Ubuntu does this by default)." >&2
  echo "Install the .deb instead, or allow it once:" >&2
  echo "  sudo chown root \"$box\" && sudo chmod 4755 \"$box\"" >&2
  exit 1
fi
exec "$root/electron/octocode" --class=OctoCode "$root" "$@"
S
chmod 755 "$app/octocode"
chmod -R go-w,a+rX "$stage/deb"

# przenośne archiwum: ten sam katalog, bez instalowania
mkdir "$stage/tar" && cp -al "$app" "$stage/tar/octocode-$version"
tar -C "$stage/tar" --owner=0 --group=0 -czf "$out/octocode-$version-linux-$arch.tar.gz" "octocode-$version"
[[ -f android/build/octocode-telefon.apk ]] && cp android/build/octocode-telefon.apk "$out/octocode-telefon-$version.apk"
rm -r "$stage/tar"

d=$stage/deb
mkdir -p "$d/usr/bin" "$d/usr/share/applications" "$d/DEBIAN"
ln -s /opt/octocode/octocode "$d/usr/bin/octocode"
ln -s /opt/octocode/bin/octo-pulpit "$d/usr/bin/octo-pulpit"
for s in 48 64 128 256; do install -Dm644 "assets/octocode-$s.png" "$d/usr/share/icons/hicolor/${s}x$s/apps/octocode.png"; done
install -Dm644 assets/octocode.svg "$d/usr/share/icons/hicolor/scalable/apps/octocode.svg"
cat > "$d/usr/share/applications/octocode.desktop" <<'S'
[Desktop Entry]
Type=Application
Name=OctoCode
GenericName=Coding assistant
GenericName[pl]=Asystent programistyczny
Comment=Coding assistant for OpenCode and browser chats
Comment[pl]=Asystent programistyczny z obsługą OpenCode i czatów w przeglądarce
Exec=/usr/bin/octocode
Icon=octocode
Terminal=false
Categories=Development;
StartupWMClass=OctoCode
S
# piaskownica Chromium: na systemach bez przestrzeni nazw dla zwykłych użytkowników potrzebuje SUID
chmod 4755 "$app/electron/chrome-sandbox"
cat > "$d/DEBIAN/control" <<S
Package: octocode
Version: $version
Architecture: $arch
Maintainer: vSake <149900710+vSake-clean@users.noreply.github.com>
Installed-Size: $(du -sk --exclude=DEBIAN "$d" | cut -f1)
Depends: bash, git, xdg-utils, libc6 (>= 2.39), libasound2t64, libatk-bridge2.0-0t64, libatk1.0-0t64, libatspi2.0-0t64, libcairo2, libcups2t64, libdbus-1-3, libexpat1, libgbm1, libgcc-s1, libglib2.0-0t64, libgtk-3-0t64, libnspr4, libnss3, libpango-1.0-0, libudev1, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2
Recommends: firefox-esr | firefox
Section: devel
Priority: optional
Homepage: https://github.com/vSake-clean/OctoCode
Description: Desktop coding assistant for OpenCode and browser chats
 Connects local OpenCode with DeepSeek, Qwen, Z.ai, ChatGPT, Kimi, Claude and
 Gemini in Firefox. Runs missions, subagents and plugins from one window.
S
dpkg-deb --root-owner-group -Zxz --build "$d" "$out/octocode_${version}_$arch.deb" >/dev/null
(cd "$out" && sha256sum "octocode_${version}_$arch.deb" "octocode-$version-linux-$arch.tar.gz" > SHA256SUMS && ls -lh)
