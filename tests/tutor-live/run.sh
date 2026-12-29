#!/bin/bash
# Test only on a brand new simulator. Never take a device ID or database URI.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node 24")'
if [[ " ${*:-} " != *" --list "* && " ${*:-} " != *" --help "* ]]; then
  commands=(initdb pg_ctl psql)
  if [[ " ${*:-} " != *" --validate "* ]]; then commands+=(xcrun lsof pgrep); fi
  for command in "${commands[@]}"; do
    command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }
  done
fi
exec node tests/tutor-live/fleet.mjs "$@"
