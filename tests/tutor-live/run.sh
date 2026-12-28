#!/bin/bash
# Test only on a brand new simulator. Never take a device ID or database URI.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node 24")'
for command in initdb pg_ctl psql xcrun say; do
  command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }
done
if lsof -nP -iTCP:8088 -sTCP:LISTEN >/dev/null; then
  echo "Loopback port 8088 is in use. The test will not connect to that service." >&2
  exit 1
fi
if (($# == 0)); then set -- valid repair rejected retry delegate; fi
for name in "$@"; do
  case "$name" in valid|repair|rejected|retry|delegate) ;; *) echo "Unknown scenario $name" >&2; exit 1;; esac
done
preflight() {
  local result=0
  pgrep -lx xcodebuild || result=$?
  if [[ $result != 1 ]]; then echo "Check running Xcode builds" >&2; return 1; fi
}
simulator() { preflight && xcrun simctl "$@"; }
npm run build
node --test packages/backend/test/tutor-canvas.test.mjs
if [[ ! -d tests/tutor-live/node_modules/@roamhq/wrtc ]]; then
  npm ci --prefix tests/tutor-live --ignore-scripts --no-audit --no-fund
fi
node -e 'require("./tests/tutor-live/node_modules/@roamhq/wrtc"); require("@napi-rs/canvas")'
out="$PWD/.data/outputs/tutor-live"
build="$PWD/.data/rehearsal-build"
mkdir -p "$out"
device=$(simulator create "Tutor Voice Rehearsal" com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB)
[[ "$device" =~ ^[0-9A-F-]{36}$ ]]
cleanup() {
  simulator shutdown "$device" >/dev/null 2>&1 || true
  simulator delete "$device"
}
trap cleanup EXIT
simulator boot "$device"
simulator bootstatus "$device"
args=(-project apps/ios/Knowledge.xcodeproj -scheme "Knowledge Local" -configuration Debug
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$build"
  -disableAutomaticPackageResolution 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG TUTOR_REHEARSAL'
  PRODUCT_BUNDLE_IDENTIFIER=dev.kiwiapps.Knowledge.Rehearsal build)
if [[ -n ${AXBUILD:-} ]]; then
  test -x "$AXBUILD"
  "$AXBUILD" --help >/dev/null
  preflight
  "$AXBUILD" xcodebuild "${args[@]}"
else
  preflight
  xcodebuild "${args[@]}" >"$out/build.log" 2>&1 || { tail -n 40 "$out/build.log"; exit 1; }
fi
simulator install "$device" "$build/Build/Products/Debug-iphonesimulator/Knowledge.app"
for name in "$@"; do
  echo "Running $name"
  bash tests/tutor-live/local.sh "$device" "$name"
done
echo "Passed $# voice scenarios. Screenshots are in $out."
