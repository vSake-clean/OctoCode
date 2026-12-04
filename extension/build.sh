#!/usr/bin/env bash
# Pakuje rozszerzenie OctoCode Web Agent do extension/octocode-web-agent.xpi.
# Instalacja: firefox-esr extension/octocode-web-agent.xpi (Firefox zapyta o zgode).
set -euo pipefail
cd "$(dirname "$0")"
out=octocode-web-agent.xpi
rm -f "$out"
zip -q -r -X "$out" . -x build.sh -x '*.xpi' -x '.*'
echo "✓ Gotowe: extension/$out ($(unzip -Z1 "$out" | grep -vc '/$') plikow)"
