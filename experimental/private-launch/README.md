# Development-only native launch probe

This is an isolated experiment, not a release feature. It uses the private
`LSApplicationWorkspace.defaultWorkspace().openApplicationWithBundleID:` API,
without obfuscation, to open only `jp.qleap.ifakerx`.

`prepare.mjs` accepts only a real, isolated `artifacts/<run>/source` copy of the
verified Debug12 baseline. It patches that copy for Debug14, never the canonical
release sources. Do not upload these builds to TestFlight or App Review.

The Safari options page sends a fixed native message. The extension validates
its schema and Objective-C method signature, records the actual Boolean result,
and falls back to the public Settings URL when rejected. A ten-second, one-shot
App Group intent routes the activated app to native Settings. Diagnostic files
contain only status, a random request ID and timestamps.

## Verified scope

- M3 iPad Air, iPadOS 27.0.1, full-screen Safari and iFakerX.
- Warm and cold launch: native API accepted, app foregrounded, native Settings
  displayed without an Open confirmation.
- Safari remains an intermediary because the OS opens the extension options page.
- First Settings attempt after replacing an installed build foregrounded Safari
  without opening the new page; reopening Settings loaded the current page.
- iPad multitasking with iFakerX already active beside Safari is **not supported
  by this probe**. The routing relies on scene activation; do not ship this
  implementation as a general solution without active-scene delivery.

Evidence: `artifacts/private-launch-20261020-lpRy0J/settings/`.

## Checks

Run `node --test experimental/private-launch/*.test.mjs`.
Compile `PrivateLaunchProbe.swift`, `PrivateSettingsIntent.swift` and
`ProbeTests.swift` together with `swiftc -D DEBUG -D IFAKERX_PRIVATE_LAUNCH_PROBE`,
then run the resulting executable. The same sources compiled without those
flags exclude all probe types and private API references.

LocalGPT reviewed the conceptual plan. An independent Codex reviewer inspected
the actual files and identified the corrected path-isolation guard and the
documented active-scene limitation. Claude review was unavailable due to a
terminal provider rejection; no Claude review is claimed.
