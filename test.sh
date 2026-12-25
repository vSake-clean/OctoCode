#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
./build.sh
for source in desktop/*.cjs desktop/phone/*.js plugins/*/*.cjs extension/*.js extension/content/*.js extension/content/sites/*.js tests/*.cjs; do
  node --check "$source"
done
extension/build.sh
unzip -tq extension/octocode-web-agent.xpi
npm test
cargo test --locked
