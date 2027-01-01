#!/bin/bash
# Keep the fixture off every developer database. Expose only a temporary Unix socket.
set -euo pipefail
umask 077
# On macOS a process with no locale can start CoreFoundation threads
# during PostgreSQL startup. Keep the fixture independent of login state.
export LC_ALL=C
cd "$(dirname "$0")/../.."
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node 24")'
for command in initdb pg_ctl psql; do command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }; done
tmp=$(mktemp -d /tmp/tutor-live.XXXXXXXX)
cleanup() {
  if test -f "$tmp/db/postmaster.pid"; then pg_ctl -D "$tmp/db" -m immediate -w stop >/dev/null; fi
  rm -r -- "$tmp"
}
trap cleanup EXIT
initdb -U rehearsal --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C -D "$tmp/db" >/dev/null
if ! pg_ctl -D "$tmp/db" -l "$tmp/pg.log" -o "-c listen_addresses='' -k $tmp" -w start >/dev/null; then
  tail -n 15 "$tmp/pg.log" >&2
  exit 1
fi
env -i HOME="$tmp" PATH="$PATH" psql -X -h "$tmp" -U rehearsal -d postgres -v ON_ERROR_STOP=1 -c 'create role knowledge_api login' >/dev/null
isolated() {
  local preload=(--import ./tests/tutor-live/offline.mjs)
  if [[ "$2" == tests/import-live/* || ( "$2" == tests/tutor-live/server.mjs && -n "${REHEARSAL_IMPORTS:-}" ) ]]; then
    preload+=(--import ./tests/import-live/preload.mjs)
  fi
  env -i PATH="$PATH" REHEARSAL_HOME="$HOME" HOME="$tmp" TMPDIR="$tmp" DB_HOST="$tmp" DB_NAME=postgres DB_USER="$1" DB_PASSWORD=fixture \
    SOURCE_DIRECTORY="$tmp/sources" AUTH_BASE_URL="http://127.0.0.1:${REHEARSAL_PORT:-8088}" LOG_LEVEL=silent \
    REHEARSAL_IMPORTS="${REHEARSAL_IMPORTS:-}" REHEARSAL_LANE="${REHEARSAL_LANE:-}" REHEARSAL_AUDIO="${REHEARSAL_AUDIO:-0}" REHEARSAL_TURNS="${REHEARSAL_TURNS:-8}" \
    node "${preload[@]}" "$2" "${@:3}"
}
isolated rehearsal apps/api/dist/db/migrate.js
if [[ ${1:-} == --review-test ]]; then
  isolated knowledge_api tests/tutor-live/review.test.mjs
elif [[ ${1:-} == --planning-test ]]; then
  isolated knowledge_api tests/tutor-live/planning.test.mjs
elif [[ ${1:-} == --topic-bridge-test ]]; then
  isolated knowledge_api tests/tutor-live/topic-bridge.test.mjs
elif [[ ${1:-} == --resources-test ]]; then
  isolated knowledge_api tests/tutor-live/resources.test.mjs
elif [[ ${1:-} == --saved-reading-test ]]; then
  isolated knowledge_api packages/backend/test/saved-reading.test.mjs
elif [[ ${1:-} == --import-lifecycle ]]; then
  isolated knowledge_api tests/import-live/lifecycle.mjs
elif [[ ${1:-} == --import-course ]]; then
  shift
  isolated knowledge_api tests/import-live/runner.mjs "$@"
elif [[ ${1:-} == --import-library ]]; then
  shift
  isolated knowledge_api tests/import-live/library.mjs "$@"
elif [[ ${1:-} == --stress ]]; then
  shift
  isolated knowledge_api tests/tutor-live/stress.mjs "$@"
else
  isolated knowledge_api tests/tutor-live/server.mjs "$@"
fi
