#!/bin/bash
# Test only on a brand new simulator. Never take a device ID or database URI.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
# Prefer the workspace runtime. A cached standalone Node can also run
# this lab on a Mac with an older login shell. Never install on launch.
if ! node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)'; then
  runtime=$(npm exec --offline --no --package=node@24 -- node -p process.execPath 2>/dev/null) || {
    echo 'Use a standalone Node 24 on PATH. No cached Node 24 was found.' >&2
    exit 1
  }
  [[ "$runtime" == /* && -x "$runtime" ]] || exit 1
  export PATH="$(dirname "$runtime"):$PATH"
fi
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node 24")'
if [[ " ${*:-} " != *" --list "* && " ${*:-} " != *" --help "* ]]; then
  commands=(initdb pg_ctl psql)
  if [[ " ${*:-} " != *" --validate "* ]]; then commands+=(xcrun lsof pgrep); fi
  for command in "${commands[@]}"; do
    command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }
  done
fi
exec node tests/tutor-live/fleet.mjs "$@"
