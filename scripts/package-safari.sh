#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname)" = Darwin ] || { echo "macOS required" >&2; exit 1; }
NODE="${NODE:-node}"
"$NODE" extension/build.js
OUTPUT_DIRECTORY="artifacts/safari-project"
[ -e "$OUTPUT_DIRECTORY" ] && { echo "$OUTPUT_DIRECTORY exists; remove it first" >&2; exit 1; }
xcrun safari-web-extension-converter extension \
  --project-location "$OUTPUT_DIRECTORY" \
  --app-name "iFakerXProbe" \
  --bundle-identifier "jp.ifakerx.probe" \
  --swift --no-open --no-prompt --copy-resources
