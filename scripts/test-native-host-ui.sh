#!/bin/bash
set -euo pipefail

# Usage: test-native-host-ui.sh iFakerX.xcodeproj <new-output> [iFakerXUITests/NativeHostFlowTests/test...]
project="$1"
output="$2"
shift 2
flavor="${IFAKERX_NATIVE_ARTIFACT_FLAVOR:-public-hme}"
# The tests run the Debug configuration, whose conditions the project does not add on its own once they are passed here.
case "$flavor" in
    standard) flavor_conditions="" ;;
    debug-hme) flavor_conditions="DEBUG IFAKERX_HME_EXPERIMENT" ;;
    public-hme) flavor_conditions="DEBUG IFAKERX_HME_PUBLIC" ;;
    *) printf 'Invalid native artifact flavor\n' >&2; exit 2 ;;
esac
test_filters=(test)
for test_name in "$@"; do
    if [[ ! "$test_name" =~ ^(iFakerXUITests|NativeHostFlowTests)/NativeHostFlowTests/test[A-Za-z0-9_]+$ ]]; then
        printf 'Invalid test filter\n' >&2; exit 2
    fi
    # NativeHostFlowTests was the name of the generated target.
    test_filters+=("-only-testing:iFakerXUITests/${test_name#*/}")
done
mkdir "$output"
printf '%s\n' "$flavor" > "$output/artifact-flavor.txt"
device_set="${IFAKERX_SIMULATOR_DEVICE_SET:-$HOME/Library/Developer/CoreSimulator/Devices}"
owned_devices=()
test_pid=""
simctl() { xcrun simctl --set "$device_set" "$@"; }
cleanup() {
    local exit_code=$?
    local cleanup_failed=0
    trap - EXIT
    set +e
    if [ -n "$test_pid" ] && kill -0 "$test_pid" 2>/dev/null; then
        kill -TERM "$test_pid" 2>/dev/null
        wait "$test_pid"
    fi
    for device in ${owned_devices[*]:-}; do
        simctl shutdown "$device" >> "$output/cleanup.log" 2>&1 || true
        if ! simctl delete "$device" >> "$output/cleanup.log" 2>&1; then cleanup_failed=1; fi
    done
    if ! simctl list devices --json > "$output/devices-after.json"; then cleanup_failed=1; fi
    for device in ${owned_devices[*]:-}; do
        if grep -q "$device" "$output/devices-after.json"; then cleanup_failed=1; fi
    done
    ps -axo pid,command | grep '[S]imulator.app/Contents/MacOS/Simulator' > "$output/simulator-processes-after.txt" || true
    printf 'cleanup_failed=%s\n' "$cleanup_failed" >> "$output/cleanup.log"
    if [ "$cleanup_failed" != 0 ] && [ "$exit_code" = 0 ]; then exit_code=1; fi
    exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
hostname > "$output/host.txt"
printf '%s\n' "$device_set" > "$output/device-set.txt"
simctl list devices booted --json > "$output/booted-before.json"
ps -axo pid,command | grep '[S]imulator.app/Contents/MacOS/Simulator' > "$output/simulator-processes-before.txt" || true

matched_devices=0
for specification in \
    'iphone|com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro|com.apple.CoreSimulator.SimRuntime.iOS-26-5' \
    'ipad|com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M3|com.apple.CoreSimulator.SimRuntime.iOS-26-5' \
    'older-iphone|com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation|com.apple.CoreSimulator.SimRuntime.iOS-17-5'; do
    IFS='|' read -r label device_type runtime <<< "$specification"
    if [ -n "${IFAKERX_TEST_DEVICE:-}" ] && [ "$label" != "$IFAKERX_TEST_DEVICE" ]; then continue; fi
    matched_devices=$((matched_devices + 1))
    device=$(simctl create "iFakerX-owned-${label}-$$" "$device_type" "$runtime")
    if [ -z "$device" ]; then printf 'Device creation returned no identifier\n' >&2; exit 1; fi
    owned_devices+=("$device")
    printf '%s %s\n' "$label" "$device" >> "$output/owned-devices.txt"
    simctl boot "$device"
    simctl bootstatus "$device" -b > "$output/${label}-boot.log" 2>&1
    simctl ui "$device" appearance light
    build_args=(-project "$project" -scheme iFakerXUITests -configuration Debug \
        -scmProvider system \
        -destination "platform=iOS Simulator,id=$device" \
        -derivedDataPath "$output/DerivedData" -resultBundlePath "$output/${label}.xcresult" \
        -parallel-testing-enabled NO -collect-test-diagnostics never CODE_SIGNING_ALLOWED=YES \
        CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
        CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO PROVISIONING_PROFILE_SPECIFIER= \
        "IFAKERX_ARTIFACT_FLAVOR=$flavor" "IFAKERX_FLAVOR_CONDITIONS=$flavor_conditions")
    xcodebuild "${build_args[@]}" "${test_filters[@]}" > "$output/${label}-tests.log" 2>&1 &
    test_pid=$!
    wait "$test_pid"
    test_pid=""
    # xcodebuild also exits 0 when nothing was selected to run, and when every test was skipped.
    if ! grep -Eq "Test Case .* passed" "$output/${label}-tests.log"; then
        printf 'No test passed on %s: see %s\n' "$label" "$output/${label}-tests.log" >&2; exit 1
    fi
    xcrun xcresulttool export attachments --path "$output/${label}.xcresult" \
        --output-path "$output/${label}-screenshots" > "$output/${label}-screenshots.log"
    simctl shutdown "$device" >> "$output/cleanup.log" 2>&1 || true
done
if [ "$matched_devices" = 0 ]; then
    printf 'Unknown IFAKERX_TEST_DEVICE "%s": expected iphone, ipad or older-iphone\n' "${IFAKERX_TEST_DEVICE:-}" >&2; exit 2
fi
