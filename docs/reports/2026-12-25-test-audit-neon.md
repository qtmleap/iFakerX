# Round 1 Independent Test Gap Audit — iFakerX

**Scope audited:** Working tree at `.` including uncommitted P0-1..P0-5 fixes across `extension/`, `experimental/hme/`, `release/host/`, `release/keyboard/`, `scripts/native-host-ui/`, `scripts/native-policy-tests/`, `scripts/test-native-*.swift`, and `tests/`.  
**Audit mode:** Read-only (no files modified).

## Summary Matrix

| ID | Priority | Layer | Cost | Target |
|---|---|---|---|---|
| `N-1` | P0 | Unit | S | `experimental/hme/selected-client.js` (`validSelectedAlias`, `createHmeSelectedClient`) |
| `N-2` | P0 | Unit | S | `extension/analyzer-values.js` (`buildPlan`, `inspectPattern`, `matchesHtmlPattern`) |
| `N-3` | P1 | Unit | S | `experimental/hme/selected-page.js` (`installHmePage` timeouts, binding mismatch, origin guard) |
| `N-4` | P1 | Unit | M | `experimental/hme/native/HmeStore.swift` (`HmeSystemIO`, `replaceSelectedAddress` CAS & symlinks) |
| `N-5` | P1 | Unit | S | `extension/page-session.js` (`createPageSession` transport faults & malformed `stop` frames) |
| `N-6` | P0 | Integration | M | `experimental/hme/build.mjs` + `selected-page.js` + `inline-controller.js` (`public-hme` background tab & `confirmAsked` suspend/resume race) |
| `N-7` | P0 | Integration | M | `extension/page-controller.js` + `page-session.js` + `background.js` + `site-permissions.js` (full-stack visibility-flap & `waiting-visible` revocation) |
| `N-8` | P0 | Integration | M | `NativePolicyStore.swift` + `HmeStore.swift` + `SafariWebExtensionHandler` (shared App Group cross-store invariants & channel routing) |
| `N-9` | P1 | Integration | M | `release/host/` + `experimental/hme/native/` + `release/keyboard/` (`iphonesimulator` iOS 16.4 typecheck across all 3 flavors) |
| `N-10` | P1 | Integration | M | `release/keyboard/KeyboardViewController.swift` (controller TOCTOU alias invalidation, `textDidChange`, missing dataset) |
| `N-11` | P2 | Integration | S | `release/host/Policy/NativePolicyIO.swift` + `NativePolicyStore.swift` (concurrent `prepareForApp()` & symlink/directory fail-closed) |
| `N-12` | P0 | UI | M | `experimental/hme/native/HmeSettingsView.swift` (`HmeAppleSetupSheet` P0-5 warnings/retry/confirm alert/ScrollView) & `40-NavigationAndHmeTests.swift` |
| `N-13` | P1 | UI | M | `NativeExcludedSitesView.swift` + `NativeSiteBehaviorsView.swift` + `NativePolicyNotice.swift` (validation errors, password-class lock, recovery banners) |
| `N-14` | P1 | UI | S | `HostRootView.swift` + `HostAboutView.swift` + `HostKeyboardSettingsView.swift` (Dynamic Type on Settings/Whitelist/Keyboard + Keyboard UI flow) |

---

## 1. Unit Tests (Core / Business Logic / Security)

### `N-1`
- **Target file/symbol:** [`experimental/hme/selected-client.js:4-34`](../../experimental/hme/selected-client.js:4) (`validSelectedAlias`, `createHmeSelectedClient`)
- **Risk if broken:** `selected-client.js` is the extension-side validation boundary for native XPC replies carrying real `@icloud.com` aliases. Currently [`tests/hme-selected.test.js:76-82`](../../tests/hme-selected.test.js:76) has only a 6-line test (one valid alias and one `@privaterelay.appleid.com` rejection). Notably, `validSelectedAlias` accepts uppercase `[A-Z]` (`selected-client.js:5`) while [`HmeStore.swift:114`](../../experimental/hme/native/HmeStore.swift:114) and [`AliasSelection.swift:77`](../../release/keyboard/AliasSelection.swift:77) require strictly lowercase ASCII, and none of the fail-closed protocol checks (`native-timeout`, `requestId` mismatch, `enabled: false` with non-null `alias`, unknown error strings, dot boundaries) are tested.
- **Priority:** `P0`
- **Test Layer:** `Unit`
- **Cost:** `S`
- **Concrete test scenario:** Verify (1) `validSelectedAlias` rejects leading dot (`.a@icloud.com`), trailing dot (`a.@icloud.com`), consecutive dots (`a..b@icloud.com`), 65-char local part, whitespace/non-ASCII, and subdomain spoofing (`a@icloud.com.evil.org`), while pinning the uppercase contract against native stores; (2) `createHmeSelectedClient` rejects hung native replies at `timeoutMs` with `'native-timeout'`, rejects mismatched `requestId`, wrong `protocol`, extra keys, non-UUID `revision`/`profileId`, and `preferences.enabled === false` paired with a non-null `alias` (`'invalid-reply'`); (3) `readPreferences()` maps known `REASONS` faithfully and collapses arbitrary thrown native strings/paths to `'native-unavailable'` without echoing them. *(Confirmed uncovered in `tests/hme-selected.test.js` and `tests/hme-native-client.test.js`.)*

### `N-2`
- **Target file/symbol:** [`extension/analyzer-values.js:58-216`](../../extension/analyzer-values.js:58) (`scanCharacterClass`, `inspectPattern`, `matchesHtmlPattern`) and [`extension/analyzer-values.js:265-303`](../../extension/analyzer-values.js:265) (`buildPlan`, `candidateValuesFor`)
- **Risk if broken:** [`tests/analyzer-constraints.test.js`](../../tests/analyzer-constraints.test.js) covers `username`/`fullName`/`fullKana` adaptation and greedy ReDoS patterns, leaving three P0-2 edge areas uncovered: (a) lazy nested quantifiers (`(a+?)+?`, `(a|aa)+?`, `(?:a{1,5}?)+?`) and escaped backslash before closing bracket (`[a\\]+`, inverted `{5,2}`) in `inspectPattern`/`scanCharacterClass`; (b) individual-field skip (without triggering `stale` on the form) for `family`, `given`, `familyKana`, `givenKana` under `minlength`/`maxlength`/`pattern` (only `username` was tested in the single-field-skip loop); and (c) combined `hintConstraint` (`username`) + `maxlength` + `pattern` interaction and `fullKana` (katakana & hiragana) `maxlength` fallback.
- **Priority:** `P0`
- **Test Layer:** `Unit`
- **Cost:** `S`
- **Concrete test scenario:** Extend `tests/analyzer-constraints.test.js`: (a) assert lazy ReDoS shapes (`(a+?)+?`, `(a|aa)+?`, `(?:a{1,5}?)+?`) return `false` without constructing `RegExp`; (b) assert `[a\\]+` matches `'a\\'`, `{5,2}` returns `false` without throwing, and `matchesHtmlPattern('[a-z]+', '')` returns `false`; (c) assert incompatible `family`, `given`, `familyKana`, `givenKana` (`minlength="20"`, `maxlength="1"`, `pattern="[0-9]+"`) each yield `report.ok === true` and `reason: 'incompatible'` while sibling fields still fill; (d) assert `fullKana` in both katakana (`maxlength="6"`) and hiragana (`maxlength="6"`) falls back to spaceless; (e) assert a `username` field with adjacent Japanese hint constraint + `maxlength="10"` shortens `takahashi_abc123` to a hint-valid 10-char candidate. *(Confirmed uncovered in `tests/analyzer-constraints.test.js` and `tests/signup-semantics-fill.test.js`.)*

### `N-3`
- **Target file/symbol:** [`experimental/hme/selected-page.js:35-103`](../../experimental/hme/selected-page.js:35) (`installHmePage`: `request`, `receive`, `live` origin/frame guard)
- **Risk if broken:** `selected-page.js` enforces a 10s request timeout, strict response key/UUID validation, binding equality (`documentEpoch`, `revision`, `policyRevision`, `catalogRevision`) between `eligibility` and `selected-fill`, and top-frame HTTPS-only activation. [`tests/hme-selected.test.js`](../../tests/hme-selected.test.js) never tests timeouts, binding drift in `selected-fill`, malformed background replies, or non-HTTPS/subframe refusal—a regression could leak `input`/`change` listeners indefinitely or accept a cross-revision alias.
- **Priority:** `P1`
- **Test Layer:** `Unit`
- **Cost:** `S`
- **Concrete test scenario:** In `tests/hme-selected.test.js`: (a) using `context.mock.timers`, let `eligibility` and `selected-fill` each time out at 10,000 ms and assert `port.disconnect` is called, `editListeners() === 0`, and email stays empty; (b) return a `selected-fill` reply with each binding key (`documentEpoch`, `revision`, `policyRevision`, `catalogRevision`) altered one by one, plus wrong `requestId`, extra key, and invalid alias (`bad@example.org`), asserting port disconnects and email stays empty; (c) call `installHmePage` on `http://example.org` and inside an `<iframe>` document and assert `browserApi.runtime.connect` is never invoked. *(Confirmed uncovered in `tests/hme-selected.test.js`.)*

### `N-4`
- **Target file/symbol:** [`experimental/hme/native/HmeStore.swift:56-105`](../../experimental/hme/native/HmeStore.swift:56) (`HmeSystemIO`, `NativeHmeStore.locked`, `replaceSelectedAddress`)
- **Risk if broken:** [`scripts/test-native-hme.swift`](../../scripts/test-native-hme.swift) tests `HmeSystemIO` on the legacy journal (`--claim` child process + 131,073-byte journal), but never tests symlink (`O_NOFOLLOW`) rejection or directory-in-place-of-file for `hme-settings.v1.json`, `hme-catalog.v1.json`, and `hme-*.lock`, nor 131,072/131,073-byte limits on settings/catalog, nor multi-process CAS races on `replaceSelectedAddress` (the active shipping write path). A regression could let a symlink redirect alias writes or allow concurrent host/extension operations to lose updates or leave `.hme-*` temp files.
- **Priority:** `P1`
- **Test Layer:** `Unit`
- **Cost:** `M`
- **Concrete test scenario:** Extend `scripts/test-native-hme.swift`: (a) replace each of `hme-settings.v1.json`, `hme-catalog.v1.json`, `hme-settings.lock`, `hme-catalog.lock` with a symlink to an outside file and with a directory → assert `readPreferences`/`readCatalog`/`replaceSelectedAddress` fail closed (`settings-unavailable`/`catalog-unavailable`) without touching the target; (b) pad valid `hme-settings.v1.json` and `hme-catalog.v1.json` to 131,072 bytes (accepted) and 131,073 bytes (rejected); (c) spawn 6 child processes calling `replaceSelectedAddress` concurrently with the same `expectedRevision` → assert exactly 1 succeeds, 5 return `settings-changed`, and zero `.hme-*` temp files remain. *(Confirmed uncovered in `scripts/test-native-hme.swift`.)*

### `N-5`
- **Target file/symbol:** [`extension/page-session.js:23-116`](../../extension/page-session.js:23) (`createPageSession`: `connect` throw, `postMessage` throw, malformed `stop`, throwing `onInvalidate`)
- **Risk if broken:** [`tests/page-session-race.test.js`](../../tests/page-session-race.test.js) thoroughly covers cancellation/queuing/flood/revoking/slot-wait timeout, but does not test transport error boundaries in `page-session.js`. Specifically, if `onInvalidate()` throws during a valid `stop` (`page-session.js:37-43`), the session must suppress `stop-ack` and disconnect instead (so background knows teardown wasn't confirmed); if `postMessage` throws (`page-session.js:114-115`), pending promises must settle instead of hanging the `tail` queue.
- **Priority:** `P1`
- **Test Layer:** `Unit`
- **Cost:** `S`
- **Concrete test scenario:** Add unit tests covering: (a) `browserApi.runtime.connect` throws → `authorize()` returns `{ ok: false, reason: 'session-unavailable' }` and `requestAddress()` rejects with `address-unavailable`; (b) `port.postMessage` throws on an active session → pending promise resolves `{ ok: false, reason: 'session-closed' }`, `onInvalidate` runs once, port disconnects; (c) incoming `stop` with `stopId: ''`, missing `stopId`, or extra key calls `port.disconnect()` with zero `stop-ack`; (d) `onInvalidate` throws during valid `stop` → zero `stop-ack` posted and `port.disconnect()` is called. *(Confirmed uncovered in `tests/page-session-race.test.js` and `tests/page-controller-lifecycle.test.js`.)*

---

## 2. Integration / Store Tests

### `N-6`
- **Target file/symbol:** [`experimental/hme/build.mjs:85-94`](../../experimental/hme/build.mjs:85) + [`experimental/hme/selected-page.js:108-142`](../../experimental/hme/selected-page.js:108) + [`extension/inline-controller.js:211-235`](../../extension/inline-controller.js:211)
- **Risk if broken:** P0-4 background-tab recovery (`hidden` → `visible`) was only tested on the standard `page-controller.js`, never on the real `public-hme` inline bundle (`buildHmeScripts().inline`) where `page-controller.js`, `inline-controller.js`, and `selected-page.js` all react to `visibilitychange` independently. Furthermore, [`experimental/hme/build.mjs:89-93`](../../experimental/hme/build.mjs:89) holds `let confirmAsked = false` in a closure that is never reset across `inline-controller.js` `suspend()`/`initializePolicy()` cycles: if a `focus`+`confirm` tab hides while awaiting slow `prepareConfirm` (`confirmAsked` already flipped to `true`), and resumes with policy changed to `mode: 'auto'`, `fillSource()` returns `'confirmed'` while `selected-page.js` reset `confirmDisclosed = false`, silently dropping the HME alias in `auto` mode.
- **Priority:** `P0`
- **Test Layer:** `Integration`
- **Cost:** `M`
- **Concrete test scenario:** In `tests/hme-inline-integration.test.js` against `buildHmeScripts({ profile }).inline`: (a) load page with `document.visibilityState = 'hidden'` (both `load` and `focus` triggers) → assert zero `ifakerx-page-v4`/`ifakerx-hme-v1` messages while hidden → dispatch `visibilitychange` to `'visible'` (and focus field for `focus`) → assert disclosed confirm prompt fires and both standard fields + HME alias fill; (b) load `focus`+`confirm` with `eligibilityDelay` → trigger focus so `resolveConfirmMessage` runs → hide tab before `eligibility` resolves → switch policy to `mode: 'auto'` → show tab → focus field → assert `confirmAsked` did not poison the resumed `auto` fill and HME alias is written (currently exposes a real bug in `build.mjs:89-93`). *(Confirmed uncovered in `tests/hme-inline-integration.test.js` and `tests/hme-selected.test.js`.)*

### `N-7`
- **Target file/symbol:** [`extension/page-controller.js:190-222`](../../extension/page-controller.js:190) + [`extension/page-session.js`](../../extension/page-session.js) + [`extension/background.js:20-58`](../../extension/background.js:20) + [`extension/site-permissions.js`](../../extension/site-permissions.js)
- **Risk if broken:** [`tests/page-controller-lifecycle.test.js`](../../tests/page-controller-lifecycle.test.js) tests P0-4 background-tab recovery against a mock port, while [`tests/page-session-race.test.js`](../../tests/page-session-race.test.js) tests `page-session` + `background` without `page-controller`. No test wires all four modules together across rapid mid-startup `hidden`/`visible` flaps (which exercise `page-controller` aborting `startupRequests` → `page-session` `MAX_WIRE_IN_FLIGHT = 3` pacing → `background.js` `MAX_IN_FLIGHT = 4` queue) or site-exclusion arriving while a background tab sits in `waiting-visible`.
- **Priority:** `P0`
- **Test Layer:** `Integration`
- **Cost:** `M`
- **Concrete test scenario:** Wire real `installBackground` + real `createPageSession` + real `installPage` + real `createInlineController` over an async port: (a) start with `visibilityState = 'hidden'` → hold `tabs.get` → flip `visible` → `hidden` → `visible` 5 times rapidly → release `tabs.get` → assert zero session invalidations/stops, `loadFeatures` called once, and form fills once; (b) open tab `hidden`, trigger `changePolicy` (`exclude-add`) in `site-permissions.js` while tab is still `hidden`, then flip `visibilityState = 'visible'` → assert `stop-ack` was sent, zero `authorize`/`generate` occur on show, and inputs stay empty. *(Confirmed uncovered in `tests/page-controller-lifecycle.test.js` and `tests/page-session-race.test.js`.)*

### `N-8`
- **Target file/symbol:** [`release/host/Policy/NativePolicyStore.swift`](../../release/host/Policy/NativePolicyStore.swift) + [`experimental/hme/native/HmeStore.swift`](../../experimental/hme/native/HmeStore.swift) + [`experimental/hme/native/HmeBridge.swift`](../../experimental/hme/native/HmeBridge.swift) + [`experimental/hme/build.mjs:117-125`](../../experimental/hme/build.mjs:117)
- **Risk if broken:** In `public-hme` and `debug-hme` builds, `NativePolicyStore`, `NativeHmeStore`, and `ReadOnlyAliasStore` all operate on the **same App Group container**, and `SafariWebExtensionHandler` dispatches by `message["channel"] as? String == "ifakerx-hme"`. Every existing test isolates each store in its own temp directory and never exercises co-located fault isolation or channel routing. A regression could make `NativePolicyStore.resetPolicy()` disturb HME state, let a corrupt `hme-catalog.v1.json` break `NativePolicyBridge`, or misroute crafted `channel` messages.
- **Priority:** `P0`
- **Test Layer:** `Integration`
- **Cost:** `M`
- **Concrete test scenario:** Swift integration test sharing one directory across `NativePolicyStore`, `NativeHmeStore`, `NativePolicyBridge`, `NativeHmeBridge`, and `ReadOnlyAliasStore`: (a) initialize policy + enable HME + store selected alias → run `NativePolicyStore.resetPolicy()` → assert HME enabled state and selected alias remain intact via both `NativeHmeBridge` and `ReadOnlyAliasStore`; (b) corrupt `hme-catalog.v1.json` → assert `NativePolicyBridge.response(get-settings)` still returns `ok` snapshot while `NativeHmeBridge` and `ReadOnlyAliasStore` fail closed; (c) corrupt `settings.v1.json` → assert `NativeHmeBridge.response(get-selected)` still works independently; (d) test the composed `SafariWebExtensionHandler` routing condition on `channel: "ifakerx-hme"`, missing `channel`, and non-string/spoofed `channel` (e.g., `channel: 1`, `channel: "ifakerx-hme "` with extra keys). *(Confirmed uncovered across `tests/native-policy.test.js`, `tests/native-hme.test.js`, `tests/hme-native-assembly.test.js`.)*

### `N-9`
- **Target file/symbol:** [`release/host/`](../../release/host), [`experimental/hme/native/HmeSettingsView.swift`](../../experimental/hme/native/HmeSettingsView.swift), [`release/keyboard/`](../../release/keyboard)
- **Risk if broken:** Every Swift compile test in `node --test` (`tests/native-host.test.js`, `tests/native-hme.test.js`, `tests/native-settings-model.test.js`, `scripts/keyboard-core.test.mjs`) invokes host macOS `xcrun swiftc` where `#if canImport(UIKit)` and `#if os(iOS)` evaluate to `false`. Consequently, **100% of SwiftUI/UIKit code** (including the newly modified `HmeAppleSetupSheet`, `HmeAppleReceiverField`, `HostRootView`, `NativeSiteBehaviorsView`, `KeyboardViewController`) and all `#if IFAKERX_HME_PUBLIC` branches are completely uncompiled during the standard test suite; iOS 16.4 availability regressions or syntax/type errors slip past `node --test`.
- **Priority:** `P1`
- **Test Layer:** `Integration`
- **Cost:** `M`
- **Concrete test scenario:** Add a Darwin integration test (skipping gracefully if `iphonesimulator` SDK is unavailable) running `xcrun -sdk iphonesimulator swiftc -typecheck -target arm64-apple-ios16.4-simulator` against: (1) assembled `standard` `app` and `extension` Swift sources; (2) composed `debug-hme` `app` and `extension` sources with `-D DEBUG -D IFAKERX_HME_EXPERIMENT`; (3) composed `public-hme` `app` and `extension` sources with `-D IFAKERX_HME_PUBLIC`; and (4) `release/keyboard/*.swift` sources. *(Confirmed zero `iphonesimulator` `swiftc` invocations exist in `tests/` or `scripts/`.)*

### `N-10`
- **Target file/symbol:** [`release/keyboard/KeyboardViewController.swift:15-145`](../../release/keyboard/KeyboardViewController.swift:15)
- **Risk if broken:** While [`tests/native-keyboard/main.swift`](../../tests/native-keyboard/main.swift) tests `ProfileDataset` and `ReadOnlyAliasStore`, `KeyboardViewController` itself has **zero runtime tests** (only regex source checks in [`scripts/keyboard-core.test.mjs`](../../scripts/keyboard-core.test.mjs)). Regressions in TOCTOU re-verification inside `insertEmail()` (`KeyboardViewController.swift:127-135`), live invalidation in `textDidChange(_:)` (`lines 84-88`), or graceful button disabling when `dataset` fails to load (`profile == nil`) would allow inserting a revoked/disabled alias into third-party apps or crashing the keyboard extension.
- **Priority:** `P1`
- **Test Layer:** `Integration`
- **Cost:** `M`
- **Concrete test scenario:** iOS Simulator XCTest instantiating `KeyboardViewController` with an injectable `KeyboardEnvironment` (temp App Group dir + dataset dir) and fake `UITextDocumentProxy`: (a) load valid dataset + seeded HME alias → tap Name/Address/Email → verify exact canonical strings inserted; (b) disable HME or replace alias in `NativeHmeStore` after `viewWillAppear`, then invoke `insertEmail()` → assert zero text inserted, `emailButton.isEnabled == false`, and `status.text` updates to `keyboard.status.changed`; (c) mutate catalog and invoke `textDidChange(nil)` → assert immediate invalidation; (d) point `resources` at an empty directory → assert no crash, `nameButton`/`addressButton` disabled, and `status.text == keyboard.status.noData`. *(Confirmed uncovered; requires tiny DI seam on `KeyboardEnvironment` or subclassable proxy for testing.)*

### `N-11`
- **Target file/symbol:** [`release/host/Policy/NativePolicyIO.swift:16-65`](../../release/host/Policy/NativePolicyIO.swift:16) + [`release/host/Policy/NativePolicyStore.swift:149-185`](../../release/host/Policy/NativePolicyStore.swift:149)
- **Risk if broken:** [`scripts/native-policy-tests/ConcurrencyTests.swift`](../../scripts/native-policy-tests/ConcurrencyTests.swift) only tests concurrent `savePolicy` and `stageImport`, not concurrent first-launch `prepareForApp()` (where `markInitialized()` runs before `writeDocument(..., "settings.v1.json")`) or concurrent `adoptPending()` vs `resetPolicy()`. Additionally, `NativePolicySystemIO.read` and `NativePolicyStore.locked` lack `O_NOFOLLOW` and have zero tests checking symlinked/directory `settings.v1.json`, `pending-migration.json`, or `settings.lock`.
- **Priority:** `P2`
- **Test Layer:** `Integration`
- **Cost:** `S`
- **Concrete test scenario:** Extend `scripts/native-policy-tests/ConcurrencyTests.swift` and `FaultInjectionTests.swift`: (a) spawn 6 processes running `prepareForApp()` concurrently on an empty container → assert all succeed (or cleanly serialize via `flock` retries) and converge on one identical `settings.v1.json` revision with no `.tmp-*` leftovers; (b) place a directory and a symlink at `settings.v1.json` / `pending-migration.json` / `settings.lock` → assert fail-closed (`native-unavailable`) without modifying symlink targets (note: testing symlinks will also flag the missing `O_NOFOLLOW` gap in `NativePolicyIO.swift`). *(Confirmed uncovered in `scripts/native-policy-tests/`.)*

---

## 3. UI / End-to-End Tests (`scripts/native-host-ui/` & SwiftUI Views)

### `N-12`
- **Target file/symbol:** [`experimental/hme/native/HmeSettingsView.swift:170-250`](../../experimental/hme/native/HmeSettingsView.swift:170) (`HmeAppleSetupSheet`) & [`scripts/native-host-ui/40-NavigationAndHmeTests.swift:48-90`](../../scripts/native-host-ui/40-NavigationAndHmeTests.swift:48)
- **Risk if broken:** The entire P0-5 personal-Apple-ID misregistration safeguard in `HmeAppleSetupSheet` (`hme-avoid-personal-email`, `hme-candidate-address`, `hme-candidate-warning`, `hme-choose-again`, `hme-retry`, `hme-use` → confirmation alert displaying candidate address → Cancel vs Confirm, plus the new `ScrollView` layout) currently has **zero runtime UI tests**—only static regex checks in [`tests/hme-system-field.test.js:81-116`](../../tests/hme-system-field.test.js:81). Moreover, `40-NavigationAndHmeTests.swift:48` uses `#if DEBUG && IFAKERX_HME_EXPERIMENT`, which **excludes all HME UI tests when running against the shipping `public-hme` flavor** (`-D IFAKERX_HME_PUBLIC` in [`scripts/test-native-host-ui.sh:12`](../../scripts/test-native-host-ui.sh:12)).
- **Priority:** `P0`
- **Test Layer:** `UI`
- **Cost:** `M`
- **Concrete test scenario:** Update `#if` guard in `40-NavigationAndHmeTests.swift` to include `IFAKERX_HME_PUBLIC` and add `testHmeAppleSetupWarningsRetryConfirmAndScroll`: (a) enable `hme-enabled` → tap `hme-setup-address` → verify `hme-avoid-personal-email` and `hme-apple-receiver` exist and `hme-use` is disabled; (b) enter a synthetic `@icloud.com` candidate into `hme-apple-receiver` → assert `hme-candidate-address`, `hme-candidate-warning`, and `hme-choose-again` are visible and `hme-use` is enabled; (c) tap `hme-choose-again` → assert return to receiver state with `hme-use` disabled; (d) re-enter candidate → tap `hme-use` → assert confirmation alert contains the candidate address → tap Cancel → assert sheet stays open and address is not persisted; (e) tap `hme-use` → tap Confirm (`hme-confirm-use`) → assert sheet dismisses, `hme-selected-address` shows the alias, and value persists after relaunch; (f) run in both `en` and `ja` with `largeText: true` (`AccessibilityXXXL`) verifying `ScrollView` reaches `hme-candidate-warning` / `hme-choose-again` while toolbar `Cancel`/`Use` stay pinned. *(Confirmed uncovered in `scripts/native-host-ui/`.)*

### `N-13`
- **Target file/symbol:** [`release/host/Settings/NativeExcludedSitesView.swift:52-90`](../../release/host/Settings/NativeExcludedSitesView.swift:52), [`NativeSiteBehaviorsView.swift:61-140`](../../release/host/Settings/NativeSiteBehaviorsView.swift:61), [`NativePolicyNotice.swift:6-43`](../../release/host/Settings/NativePolicyNotice.swift:6)
- **Risk if broken:** [`scripts/native-host-ui/20-WhitelistSetupAndEditorTests.swift:115-167`](../../scripts/native-host-ui/20-WhitelistSetupAndEditorTests.swift:115) only tests happy-path add/save/relaunch/delete. Zero UI tests verify error banners (`native-error`), recovery button (`native-reload`), duplicate/non-HTTPS rejection inside sheets, editing an existing site override's password policy, or disabling all 4 password classes in `NativeSiteEditor` (which must disable `site-save` and display `site-password-footer` warning).
- **Priority:** `P1`
- **Test Layer:** `UI`
- **Cost:** `M`
- **Concrete test scenario:** Extend `20-WhitelistSetupAndEditorTests.swift` in `en` and `ja`: (a) in `NativeExcludedEditor`, submit `http://insecure.example.org` → assert sheet remains open, `native-error` banner is visible, and tapping `native-reload` clears the error; (b) add `https://dup.example.org` twice → assert second save displays `native-error` without creating a duplicate row; (c) in `NativeSiteEditor`, toggle off all 4 switches (`site-digits`, `site-lowercase`, `site-uppercase`, `site-symbols`) → assert `site-save` is disabled and `site-password-footer` shows the no-character-class error; (d) re-enable `site-digits`, save, relaunch, and assert edited password policy persists. *(Confirmed uncovered in `scripts/native-host-ui/`.)*

### `N-14`
- **Target file/symbol:** [`release/host/App/HostRootView.swift`](../../release/host/App/HostRootView.swift), [`release/keyboard/HostKeyboardSettingsView.swift`](../../release/keyboard/HostKeyboardSettingsView.swift), [`scripts/native-host-ui/30-AboutLocaleAndSettingsTests.swift`](../../scripts/native-host-ui/30-AboutLocaleAndSettingsTests.swift)
- **Risk if broken:** Dynamic Type (`AccessibilityXXXL`) is only tested on Home and Guide—never on Whitelist, Site Behavior, Default Settings, About/Privacy, or Keyboard Setup (`HostKeyboardSettingsView`), where controls or footers easily clip or become non-hittable. `HostKeyboardSettingsView` (`keyboard-settings-link` → `keyboard-settings-detail`, `keyboard-open-settings`) has zero XCUITest coverage (only regex checks in `scripts/keyboard-host.test.mjs`). Additionally, `30-AboutLocaleAndSettingsTests.swift:34` (`"0.1.0 (3)"`) and `70-StoreCaptureTests.swift:52` (`"1.0.0 (10)"`) hardcode stale versions versus `release/config.json` (`1.0.0 (12)`).
- **Priority:** `P1`
- **Test Layer:** `UI`
- **Cost:** `S`
- **Concrete test scenario:** Add UI tests for: (a) `largeText: true` (`AccessibilityXXXL`) in `en` and `ja` (iPhone + iPad) walking Whitelist (`excluded-add` → `excluded-save`/`editor-cancel`), Site Behavior → Default Settings (scrolling to `defaults-length`, `defaults-phone`, `defaults-phone-note`), and About → Privacy sheet → Close, asserting all primary actions stay hittable; (b) in keyboard-enabled builds, opening `keyboard-settings-link` and verifying `keyboard-settings-detail` renders steps 1–3 with a hittable `keyboard-open-settings` button in both iPhone push and iPad split views. *(Confirmed uncovered in `scripts/native-host-ui/`.)*

---

## Testability Blockers Identified

1. **Missing `.accessibilityIdentifier` tags (blocks stable, locale-independent XCUITest selectors):**
   - [`experimental/hme/native/HmeSettingsView.swift:184`](../../experimental/hme/native/HmeSettingsView.swift:184): `ScrollView` in `HmeAppleSetupSheet` has no identifier (e.g., `"hme-setup-scroll"`).
   - [`experimental/hme/native/HmeSettingsView.swift:210`](../../experimental/hme/native/HmeSettingsView.swift:210): `Button(HmeStrings.text("hme-retry"))` has no identifier.
   - [`experimental/hme/native/HmeSettingsView.swift:216`](../../experimental/hme/native/HmeSettingsView.swift:216) & `:154`: `hme-catalog-error` / `hme-invalid-address` error text views have no identifiers.
   - [`experimental/hme/native/HmeSettingsView.swift:226-235`](../../experimental/hme/native/HmeSettingsView.swift:226): Toolbar `hme-cancel` / `hme-use` buttons and confirmation alert `hme-cancel` / `hme-confirm-use` buttons have no identifiers.
   - [`release/host/Settings/NativePolicyNotice.swift:28`](../../release/host/Settings/NativePolicyNotice.swift:28): `Button(HostStrings.text("discard-import"))` has no identifier.
   - [`release/host/App/HostAboutView.swift:58`](../../release/host/App/HostAboutView.swift:58): Privacy sheet toolbar Close button has no identifier (currently matched by English `"Close"` string in `30-AboutLocaleAndSettingsTests.swift:141`).
2. **Flavor compile guard mismatch in UI tests:**
   - [`scripts/native-host-ui/40-NavigationAndHmeTests.swift:48`](../../scripts/native-host-ui/40-NavigationAndHmeTests.swift:48) guards HME UI tests with `#if DEBUG && IFAKERX_HME_EXPERIMENT`, omitting `IFAKERX_HME_PUBLIC` even though [`scripts/test-native-host-ui.sh:12`](../../scripts/test-native-host-ui.sh:12) explicitly supports `public-hme`.
3. **iCloud+ QuickType dependency on Simulator for `HmeAppleAddressReceiver`:**
   - [`HmeAppleReceiverField`](../../experimental/hme/native/HmeSettingsView.swift:252) disables paste/drop and relies on OS QuickType "Hide My Email" suggestions (unavailable on unsigned Simulators without an iCloud+ account). While `XCUIElement.typeText(...)` on `hme-apple-receiver` can trigger `editingChanged` for UI flow tests, `textColor = .clear` and `allowsHitTesting(false)` overlay need verification on Simulator that keyboard input reliably fires `onCandidate` (and tests for `hme-catalog-error` / stale revision retry inside the sheet require a way to seed/mutate the App Group container during UI tests).
4. **Hardcoded static dependencies in `KeyboardViewController`:**
   - [`release/keyboard/KeyboardEnvironment.swift`](../../release/keyboard/KeyboardEnvironment.swift) exposes static `resources` and `aliasStore` without an initializer/injection seam on `KeyboardViewController`, blocking isolated controller-level unit/integration tests (`N-10`).
5. **macOS-only Swift compilation in `node --test`:**
   - Existing Swift harnesses compile against the macOS SDK, skipping all `#if canImport(UIKit)` and `#if os(iOS)` code (`N-9`). Adding a fast `iphonesimulator` `swiftc -typecheck` test unblocks compile-time verification of all UIKit/SwiftUI views and iOS 16.4 availability across all 3 flavors.
