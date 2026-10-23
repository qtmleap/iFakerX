#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUTPUT="${IFAKERX_SESSION_DIR:-$ROOT/artifacts/video-promo}"
mkdir -p "$OUTPUT"
if [ -e "$OUTPUT/devices-before.json" ] || [ -e "$OUTPUT/simulator-udid.txt" ]; then
  printf 'Existing simulator evidence must be retained; use a fresh session directory.\n' >&2
  exit 1
fi
xcrun simctl list devices --json > "$OUTPUT/devices-before.json"
pgrep -fl 'DeviceHub.app/Contents/MacOS/DeviceHub|Simulator.app/Contents/MacOS/Simulator' > "$OUTPUT/gui-before.txt" || true
DEVICE=""
cleanup() {
  if [ -n "$DEVICE" ]; then
    xcrun simctl shutdown "$DEVICE" > "$OUTPUT/simulator-shutdown.txt" 2>&1 || true
    xcrun simctl delete "$DEVICE" > "$OUTPUT/simulator-delete.txt" 2>&1 || true
  fi
  xcrun simctl list devices --json > "$OUTPUT/devices-after.json"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
DEVICE="$(xcrun simctl create 'iFakerX Filming iPhone' com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro com.apple.CoreSimulator.SimRuntime.iOS-26-5)"
printf '%s\n' "$DEVICE" > "$OUTPUT/simulator-udid.txt"
xcrun simctl boot "$DEVICE"
xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl status_bar "$DEVICE" override --time '9:41' --dataNetwork wifi --wifiMode active --wifiBars 3 --batteryState charged --batteryLevel 100
printf 'Owned filming simulator ready: %s\n' "$DEVICE"
while true; do sleep 30 & wait; done
