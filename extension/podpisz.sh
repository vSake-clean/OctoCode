#!/usr/bin/env bash
# Sprawdza rozszerzenie narzędziem Mozilli i wysyła je do podpisu (kanał unlisted).
# Klucze API bierze tylko ze zmiennych WEB_EXT_API_KEY i WEB_EXT_API_SECRET. Opis: extension/README.md
set -euo pipefail
cd "$(dirname "$0")"
webext() { npx --yes web-ext@10 "$@" --source-dir . --ignore-files '*.sh' '*.xpi' README.md; }
webext lint
if [[ ${1:-} == --sprawdz ]]; then exit 0; fi
if [[ -z ${WEB_EXT_API_KEY:-} || -z ${WEB_EXT_API_SECRET:-} ]]; then
  echo "Brak kluczy API Mozilli. Jak je zdobyć: extension/README.md, część „Podpis Mozilli”." >&2
  exit 1
fi
webext sign --channel=unlisted --artifacts-dir ../dist-paczki
