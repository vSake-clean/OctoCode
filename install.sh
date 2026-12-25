#!/usr/bin/env bash
# Installs or updates OctoCode: downloads the source, builds it and adds a menu shortcut. Never uses sudo.
set -euo pipefail
main() {
  local repo="${OCTOCODE_REPO:-https://github.com/vSake-clean/OctoCode.git}" dir="${OCTOCODE_DIR:-$HOME/OctoCode}" missing=() c
  export PATH="$HOME/.cargo/bin:$PATH"
  [[ $(uname -s) == Linux ]] || { echo "OctoCode runs on Linux only." >&2; exit 1; }
  for c in git node npm cargo cc; do command -v "$c" >/dev/null || missing+=("$c"); done
  if ((${#missing[@]})); then
    echo "Missing: ${missing[*]}" >&2
    echo "  git, cc: install git and build-essential (Debian, Ubuntu) or your system's equivalent" >&2
    echo "  node, npm: https://nodejs.org (20.19+ or 22.12+)" >&2
    echo "  cargo: https://rustup.rs" >&2
    exit 1
  fi
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) || (a === 20 && b >= 19) ? 0 : 1)' ||
    { echo "Node.js $(node -v) is too old. OctoCode needs 20.19+ or 22.12+." >&2; exit 1; }
  if [[ -d $dir/.git ]]; then
    echo "Updating $dir"
    git -C "$dir" pull --ff-only
  elif [[ -e $dir ]]; then
    echo "$dir already exists and is not an OctoCode checkout. Set OCTOCODE_DIR to another folder." >&2
    exit 1
  else
    git clone --depth 1 "$repo" "$dir"
  fi
  echo "Building. The first build takes a few minutes."
  "$dir/build.sh"
  "$dir/install-desktop.sh"
  echo
  echo "Done. Start OctoCode from the menu or run: $dir/run.sh"
  echo "For browser chats, install the signed Firefox extension (.xpi) from https://github.com/vSake-clean/OctoCode/releases/latest"
}
main "$@"
