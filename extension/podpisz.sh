#!/usr/bin/env bash
# Sprawdza rozszerzenie narzędziem Mozilli i wysyła je do podpisu (kanał unlisted).
# Klucze API bierze ze zmiennych WEB_EXT_API_KEY i WEB_EXT_API_SECRET albo pyta o nie. Nigdzie ich nie zapisuje. Opis: extension/README.md
set -euo pipefail
cd "$(dirname "$0")"
webext() { npm_config_loglevel=error npx --yes web-ext@10 "$@" --source-dir . --ignore-files '*.sh' '*.xpi' README.md; }
if [[ ${1:-} == --sprawdz ]]; then webext lint; exit; fi
if [[ -t 0 && ( -z ${WEB_EXT_API_KEY:-} || -z ${WEB_EXT_API_SECRET:-} ) ]]; then
  echo "Klucze weź z https://addons.mozilla.org/developers/addon/api/key/"
  read -rp "Wystawca JWT (issuer, np. user:123:456): " WEB_EXT_API_KEY
  read -rsp "Klucz tajny JWT (secret, nie pokaże się na ekranie): " WEB_EXT_API_SECRET; echo
fi
WEB_EXT_API_KEY=${WEB_EXT_API_KEY:-} WEB_EXT_API_SECRET=${WEB_EXT_API_SECRET:-}
WEB_EXT_API_KEY=${WEB_EXT_API_KEY//[[:space:]]/} WEB_EXT_API_SECRET=${WEB_EXT_API_SECRET//[[:space:]]/}
if [[ $WEB_EXT_API_KEY =~ ^[0-9]+:[0-9]+$ ]]; then WEB_EXT_API_KEY=user:$WEB_EXT_API_KEY; fi
if [[ -z ${WEB_EXT_API_KEY:-} || -z ${WEB_EXT_API_SECRET:-} ]]; then
  echo "Brak kluczy API Mozilli. Uruchom skrypt w zwykłym terminalu, wtedy o nie zapyta. Opis: extension/README.md, część „Podpis Mozilli”." >&2
  exit 1
fi
export WEB_EXT_API_KEY WEB_EXT_API_SECRET
webext lint
webext sign --channel=unlisted --artifacts-dir ../dist-paczki
