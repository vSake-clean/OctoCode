#!/usr/bin/env bash
# Odpala OctoCode. Jesli nie zbudowano — najpierw uruchamia ./build.sh.
set -e
cd "$(dirname "$0")"
BIN=target/release/octocode
if [ ! -x "$BIN" ]; then
  echo "🐙 Brak builda — buduję (./build.sh)…"
  ./build.sh
fi
exec "$BIN"
