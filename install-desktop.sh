#!/usr/bin/env bash
# Instaluje ikone, wpis w menu aplikacji i skrot na pulpicie (OctoCode-Electron.desktop).
set -e
APP="$(cd "$(dirname "$0")" && pwd)"
for sz in 48 64 128 256; do
  d="$HOME/.local/share/icons/hicolor/${sz}x${sz}/apps"; mkdir -p "$d"
  cp "$APP/assets/octocode-$sz.png" "$d/octocode.png"
done
mkdir -p "$HOME/.local/share/icons/hicolor/scalable/apps" "$HOME/.local/share/applications"
cp "$APP/assets/octocode.svg" "$HOME/.local/share/icons/hicolor/scalable/apps/octocode.svg"
ENTRY="$HOME/.local/share/applications/OctoCode-Electron.desktop"
cat > "$ENTRY" <<EOT
[Desktop Entry]
Type=Application
Version=1.0
Name=OctoCode Electron
GenericName=Asystent programistyczny
Comment=Asystent programistyczny z obsługą OpenCode i Firefoksa
Exec="$APP/run.sh"
Path=$APP
Icon=$APP/assets/octocode-256.png
Terminal=false
Categories=Development;
StartupWMClass=OctoCode-Electron
StartupNotify=true
EOT
chmod +x "$ENTRY"
DESK="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
if [ -d "$DESK" ]; then cp "$ENTRY" "$DESK/OctoCode-Electron.desktop"; chmod +x "$DESK/OctoCode-Electron.desktop"; fi
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo "Zainstalowano: menu aplikacji + $DESK/OctoCode-Electron.desktop"
