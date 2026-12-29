#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $# == 2 || $# == 3 ]] || { echo "Use bash tests/import-live/local.sh MANIFEST.json OUTPUT [PROBES.json]" >&2; exit 1; }
exec env -i HOME="$HOME" PATH="$PATH" bash tests/tutor-live/local.sh --import-course "$@"
