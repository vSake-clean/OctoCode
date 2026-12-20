#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$HOME/.opencode/bin:$PATH"
if [[ ${1:-} == --legacy ]]; then
  exec cargo run --locked --bin octocode
fi
if [[ ! -x node_modules/.bin/tsc || ! -x node_modules/electron/dist/electron || package-lock.json -nt node_modules/.octocode-ready ]]; then
  npm ci --no-fund --no-audit
  touch node_modules/.octocode-ready
fi
cargo build --locked --bin octocode
if [[ ! -f dist/index.html ]] || [[ -n $(find desktop index.html tsconfig.json package-lock.json assets -newer dist/index.html -print -quit) ]]; then
  npm run build
fi
if [[ ${1:-} == --build ]]; then exit 0; fi
exec node_modules/electron/dist/electron --class=OctoCode-Electron .
