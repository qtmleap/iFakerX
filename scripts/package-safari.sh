#!/bin/bash
# Builds the checked-in Xcode project, app and Safari extension, for the iOS Simulator into artifacts/safari-build.
# Usage: scripts/package-safari.sh [standard|public-hme]
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname)" = Darwin ] || { echo "macOS required" >&2; exit 1; }
flavor="${1:-public-hme}"
case "$flavor" in
    standard) flavor_conditions="" ;;
    public-hme) flavor_conditions="DEBUG IFAKERX_HME_PUBLIC" ;;
    *) echo "Unknown flavor: $flavor" >&2; exit 2 ;;
esac
"${BUN:-bun}" extension/build.ts
xcodebuild -project iFakerX.xcodeproj -scheme iFakerX -configuration Debug \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath artifacts/safari-build \
    -onlyUsePackageVersionsFromResolvedFile -scmProvider system build \
    "IFAKERX_ARTIFACT_FLAVOR=$flavor" "IFAKERX_FLAVOR_CONDITIONS=$flavor_conditions"
echo "Built artifacts/safari-build/Build/Products/Debug-iphonesimulator/iFakerX.app"
