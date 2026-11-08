#!/usr/bin/env bash
# Buduje OctoCode (wersja release).
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
echo "🐙 Buduję OctoCode (release)…"
cargo build --release
echo "✓ Gotowe: target/release/octocode"
