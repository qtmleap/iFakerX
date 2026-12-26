# Implementation-Ready Technical Design: Deferred UI Consultation Queue (5 Items)

Base commit: `b098688` (`master`). All 5 items decompose into **5 non-overlapping parallel work packages** (zero shared files across WP1–WP5; WP5's simulator execution depends on WP2 + WP3 landing, while its Swift code can be authored in parallel against the locked accessibility IDs below).

---

## Cross-Cutting Invariants (All Packages)

- **Line-count gate (`<= 399` lines/file)**: Enforced globally by [scripts/check-source-size.mjs](../../scripts/check-source-size.mjs) and [tests/native-source-layout.test.js](../../tests/native-source-layout.test.js).
- **Minimum OS `16.4`**: Verified for `standard`, `public-hme`, `debug-hme`, and `keyboard` via [tests/ios-simulator-typecheck.test.js](../../tests/ios-simulator-typecheck.test.js). Gate iOS 17+ APIs with `#available(iOS 17.0, *)` (except keyboard files, which forbid `@available/#available(iOS 17..19)`).
- **Flavor isolation**:
  - `standard` must contain zero `EXPERIMENT_MARKERS` from [scripts/release/artifact-flavor.mjs](../../scripts/release/artifact-flavor.mjs).
  - `public-hme` assembled source must contain zero `#if DEBUG` directives ([tests/public-hme-flavor.test.js:112](../../tests/public-hme-flavor.test.js:112)) and zero `FORBIDDEN_HME_MARKERS`, while retaining `hme-setup-address` and `hme-selected-address`.
- **No-logging & no-network hygiene**: No `print(`, `NSLog`, `os_log`, or `Logger` in policy/extension/keyboard Swift files; strict CSP (`script-src 'self'; object-src 'none'`) in extension pages.

---

## WP1: Safari Popup UX

### File Ownership & Line Budgets (<= 399)
| File | Action | Current → Target Lines |
|---|---|---|
| [extension/popup.html](../../extension/popup.html) | Modify | 17 → ~95 |
| [extension/popup.css](../../extension/popup.css) | Modify | 24 → ~110 |
| [extension/popup.js](../../extension/popup.js) | Modify | 6 → ~310 |
| [extension/_locales/en/messages.json](../../extension/_locales/en/messages.json) | Modify | Add ~6 symmetric keys |
| [extension/_locales/ja/messages.json](../../extension/_locales/ja/messages.json) | Modify | Add matching ~6 keys |
| [tests/popup.test.js](../../tests/popup.test.js) | Modify | 108 → ~260 |

**Explicitly untouched** (zero coupling / preserves strict allowlists):
- [extension/page-controller.js](../../extension/page-controller.js), [extension/background.js](../../extension/background.js), [extension/site-permissions.js](../../extension/site-permissions.js): Already implement the complete protocol (`ui-state`, `popup-target`, `page-action` with `state`/`generate`/`scan`/`fill`).
- [scripts/release/preflight.mjs](../../scripts/release/preflight.mjs): Keep all popup code inside existing `PRODUCT_FILES` (`popup.html`, `popup.css`, `popup.js`, `i18n.js`). Do not add new JS files.
- [release/manifest.json](../../release/manifest.json) & [release/options.html](../../release/options.html) / [release/options.js](../../release/options.js): Untouched (`validateManifest` forbids adding `tabs`/`activeTab`, and `RELEASE_UI_SHA256` pins `release/options.*`).

### Technical Design
1. **Protocol & Lifecycle (`extension/popup.js`)**:
   - Load version badge safely into `#version` (`textContent`, validated against `/^\d+(?:\.\d+){0,3}$/`, fallback `—` — never `innerHTML`).
   - Load localized strings via existing [extension/i18n.js](../../extension/i18n.js) (`loadCatalogs`, `createTranslator`, `applyTranslations`, `interfaceLanguage`), setting `document.documentElement.lang` (`ja` or `en`).
   - **Boot sequence (`initPopup`)**:
     1. Query active tab: `browser.tabs.query({ active: true, currentWindow: true })`. Guard missing/undefined `tab?.id` or `tab?.url` (note: in release manifest without `tabs` permission, `tab.url` may be omitted on unpermitted pages — never assume `tab.url` is a string).
     2. Read UI state: `browser.runtime.sendMessage({ protocol: 4, type: 'ui-state' })` → captures `readOnly` (`true` in production HTTPS profile), `state`, `nativeError`, `revision`, `settings`.
     3. Request live target: `browser.runtime.sendMessage({ protocol: 4, type: 'popup-target', tabId })` → returns `{ ok: true, documentEpoch }` or `{ ok: false, reason }` (`site-excluded`, `no-live-document`, `stale-document`, `native-*`, `site-not-allowed`, `needs-permission`).
     4. If live: send `browser.tabs.sendMessage(tabId, { protocol: 4, type: 'page-action', action: 'state', args: {}, documentEpoch })` → obtains resolved `policy` (`nameStyle`, `fillPassword`, `fillTel`).
     5. Immediately run `preparePreview()` = `generate` (`{ nameStyle }`) → `scan` (`{}`) so candidate preview + detected fillable/skipped field counts are visible on open.
2. **UI Layout & Actions (`extension/popup.html`, `extension/popup.css`)**:
   - Strict CSP: zero inline `<script>`, zero `on*=` attributes, zero inline `style=`; light/dark CSS tokens (`color-scheme: light dark`, `@media (prefers-color-scheme: dark)`), width `320px`.
   - **Header**: `<h1>iFakerX</h1>`, `<p id="version">—</p>`, site status badge (`#site-status`: Ready / Excluded / Unavailable).
   - **Primary Action Bar**:
     - **1-Click Fill (`#btn-fill`)**: Calls `fill` (`{ fillPassword, fillTel }`) using current fresh candidate + scan; if no fresh candidate/scan exists (e.g., right after a prior fill since `page-controller.js` calls `clearManual()` on fill), automatically chains `generate` → `scan` → `fill`. Disabled while busy, excluded, or when scan reports `ok: false` / 0 fillable fields.
     - **Regenerate (`#btn-regenerate`)**: Chains fresh `generate` → `scan`, updates preview, clears prior result banner.
   - **Candidate Preview (`<dl id="preview">`)**:
     - Name (`fullName`), Kana (`fullKana`), Username (`username`), Birthday (`birthday`), Postal (`postalCode`), Address (`prefecture + city + town`, or `popup_address_warning` if `addressWarning`), Password (masked `••••••••` by default with `#btn-toggle-password` Show/Hide button — never persisted), Phone (`popup_tel_hint` when `fillTel` enabled).
     - Scanned target summary (`#scan-summary`): count of fillable fields (`fields` with localized `role_*` names) and pre-fill skipped items (`skipped` with localized `skip_*` reasons).
   - **Fill / Skip Result Summary (`#result`, `aria-live="polite"`)**:
     - On `fill` `ok: true`: show `popup_filled` (`filled.length`) + if `skipped.length > 0`, append `popup_skipped_summary` listing localized `role_*`/`target` + `skip_*` reasons.
     - On `fill` `ok: false && reason === 'stale' && filled?.length > 0`: show `popup_partial` (`filled.length`).
     - On other errors/denials: map via `reason_<key>` (replacing `-` with `_`).
   - **Policy Controls & Read-Only Native Policy Invariant**:
     - When `uiState.readOnly === true` (production):
       - Name style `<select>` and `fillPassword` / `fillTel` checkboxes mirror `policy` and are **disabled**, with `#readonly-note` (`popup_readonly_note`).
       - **NEVER** send `{ type: 'ui-change' }` in production `readOnly` mode.
       - Show exclusion status (`badge_excluded` when `reason === 'site-excluded'`) + `#btn-open-settings` button (`options_open_app` / `popup_open_settings`) calling `browser.runtime.openOptionsPage()` (which opens staged `release/options.html` → redirects to `jp.qleap.ifakerx://settings`), falling back to `popup_settings_open_failed` text if rejected.
     - When `uiState.readOnly === false` (debug-local):
       - Allow in-session `nameStyle` / `fillPassword` / `fillTel` overrides (not persisted) and optional debug-only `exclude-add`/`exclude-remove` via `ui-change` using `expectedRevision`.
3. **New Localization Keys (`extension/_locales/{en,ja}/messages.json`)**:
   - Add symmetrically (identical keys & placeholders): `popup_regenerate`, `popup_status_ready`, `popup_status_excluded`, `popup_status_unavailable`, `popup_dt_birthday`, `role_birthday` (matches `birthday` added in P2-2a). Zero HME markers.
4. **Tests (`tests/popup.test.js`)**:
   - Preserve manifest version validation, malformed/missing fallback (`—`), XSS injection guard, and light/dark CSS checks.
   - Add JSDOM + mocked `browser` tests for:
     - Boot → `ui-state` → `popup-target` → `state` → `generate` → `scan` → preview rendering (password masked until toggled).
     - 1-click Fill (`fill` message, result summary with filled count + skipped reasons, partial fill handling).
     - Regenerate triggers new `generate` + `scan`.
     - Excluded site (`popup-target` → `site-excluded`): Fill/Regenerate disabled, excluded status shown, `openOptionsPage()` opens host app guidance.
     - Production `readOnly: true`: policy inputs disabled, zero `ui-change` messages ever sent, `popup_readonly_note` shown.
     - Strict CSP check: no `<script>` inline body, no `on*=` attribute, no `style=` attribute in `popup.html`.

### Verification Commands (WP1)
```bash
node --test tests/popup.test.js tests/release-preflight.test.js tests/release-https.test.js tests/page-controller-authorization.test.js tests/page-controller-lifecycle.test.js
node scripts/release/release.mjs preflight --root .
node scripts/check-source-size.mjs
```

---

## WP2: iOS 26.2+ First-Run Guide Fallback

### File Ownership & Line Budgets (<= 399)
| File | Action | Current → Target Lines |
|---|---|---|
| [release/host/App/HostModels.swift](../../release/host/App/HostModels.swift) | Modify | 135 → ~155 |
| [release/host/App/HostGuideView.swift](../../release/host/App/HostGuideView.swift) | Modify | 164 → ~182 |
| [release/host/en.lproj/Localizable.strings](../../release/host/en.lproj/Localizable.strings) | Modify | 135 → 137 |
| [release/host/ja.lproj/Localizable.strings](../../release/host/ja.lproj/Localizable.strings) | Modify | 135 → 137 |
| [scripts/test-native-host.swift](../../scripts/test-native-host.swift) | Modify | 105 → ~130 |
| [tests/native-host.test.js](../../tests/native-host.test.js) | Modify | 244 → ~255 |

**Explicitly untouched**: [release/host/App/HostRootView.swift](../../release/host/App/HostRootView.swift) and [release/host/App/ViewController.swift](../../release/host/App/ViewController.swift) (no `#if DEBUG` hooks — remember `public-hme-flavor.test.js` forbids `#if DEBUG` in assembled public host source!).

### Technical Design
1. **Pure Navigation & Predicate Logic (`HostModels.swift`)**:
   - Keep `HostGuideStep.canAdvance(extensionStatus:canCheckState:manualConfirmed:)` **unchanged** so `.failed` still keeps `guide-next` disabled (preserves [scripts/test-native-host.swift:60-66](../../scripts/test-native-host.swift:60-66) and [10-GuideAndHomeTests.swift:66](../../scripts/native-host-ui/10-GuideAndHomeTests.swift:66)).
   - Add pure predicate on `HostGuideStep`:
     ```swift
     func canSkipFallback(extensionStatus: HostExtensionStatus, canCheckState: Bool) -> Bool {
         self == .extensionSettings && canCheckState && extensionStatus == .failed
     }
     ```
   - Add method on `HostNavigation`:
     ```swift
     mutating func skipGuideFallback(allowed: Bool) {
         guard allowed, step == .extensionSettings else { return }
         let wasCompleted = completed
         completed = true
         step = nil
         if !wasCompleted {
             tab = settingsPending ? .settings : .home
             settingsPending = false
         }
     }
     ```
     - First-run (`!completed`): completes guide, dismisses cover, lands on `.home` (or `.settings` if a deep link arrived via `openSettings()` while guide was open).
     - Replay (`completed`): closes replay sheet while preserving the current `tab` (e.g. `.settings`).
2. **View Placement (`HostGuideView.swift`)**:
   - **Critical geometry invariant**: [10-GuideAndHomeTests.swift:53](../../scripts/native-host-ui/10-GuideAndHomeTests.swift:53) asserts `XCTAssertEqual(next.frame, intro)` across steps! Therefore, **do NOT** add a second button inside `.safeAreaInset(edge: .bottom)` (which would change `guide-next.frame`).
   - Instead, place the fallback button inside `guideCopy(.extensionSettings, compact:)` directly beneath the `HStack` (`guide-extension-status` + `guide-check-again`) and above `guide-last-text`, gated on `step.canSkipFallback(extensionStatus: safari.status, canCheckState: HostSafariState.canCheckState)`:
     ```swift
     if step.canSkipFallback(extensionStatus: safari.status, canCheckState: HostSafariState.canCheckState) {
         Button(HostStrings.text("guide-skip-fallback")) {
             safari.showSettingsHelp = false
             navigation.skipGuideFallback(allowed: true)
         }
         .buttonStyle(.borderless)
         .font(.footnote)
         .accessibilityIdentifier("guide-skip-fallback")
     }
     ```
   - Preserves all existing `tests/native-host.test.js` structural regex assertions (single `guideButton(step)` in `.safeAreaInset`, `ZStack(alignment: .topLeading)`, `guide-manual-enabled`, `guide-check-again`, `.disabled(!canAdvance`, `navigation.advance(allowed: canAdvance`).
   - Preserves `HostRootView`'s `.onChange(of: navigation.completed) { if completed { guideCompleted = true } }` so skipping persists across relaunch.
3. **Localization (`release/host/{en,ja}.lproj/Localizable.strings`)**:
   - `en`: `"guide-skip-fallback" = "Continue to app anyway";`
   - `ja`: `"guide-skip-fallback" = "確認をスキップしてアプリへ進む";`
4. **Unit & Structural Tests**:
   - `scripts/test-native-host.swift`: Verify `canSkipFallback` is `true` **only** for `(.extensionSettings, .failed, canCheckState: true)` and `false` for all other steps/statuses/`canCheckState: false`; verify `skipGuideFallback(allowed: false)` is a no-op; verify `skipGuideFallback(allowed: true)` completes initial guide (honoring `settingsPending`) and closes replay without mutating `tab`.
   - `tests/native-host.test.js`: Assert `guide-skip-fallback`, `canSkipFallback`, and `skipGuideFallback` exist in `HostGuideView.swift` / `HostModels.swift`, while `guideButton(step)` remains single.

### Verification Commands (WP2)
```bash
node --test tests/native-host.test.js tests/native-localization.test.js tests/native-source-layout.test.js tests/ios-simulator-typecheck.test.js tests/public-hme-flavor.test.js
node scripts/release/release.mjs preflight --root .
node scripts/check-source-size.mjs
```

---

## WP3: Per-Site HME Control & Multi-Alias Management UI

### File Ownership & Line Budgets (<= 399)
| File | Action | Current → Target Lines |
|---|---|---|
| [experimental/hme/native/HmeStore.swift](../../experimental/hme/native/HmeStore.swift) | Modify | 399 → ~395 (widen 7 `private` helpers to `internal` so extension file can call them; keep standalone-compilable for keyboard tests!) |
| `experimental/hme/native/HmeSiteRules.swift` | **New** | ~185 (`HmeSiteRules` model + `hme-site-rules.v1.json` I/O + `NativeHmeStore` extension for multi-alias CAS `appendAndSelect`, `select(_:expectedRevision:)`, `remove(_:expectedRevision:)`, and `readSelectionWithRules`) |
| `experimental/hme/native/HmeSettingsModel.swift` | **New** | ~175 (`HmeAvailability`, `HmeStrings`, `HmeSettingsModel` with multi-alias + per-site exclusion state & separated input/store errors) |
| `experimental/hme/native/HmeSiteRulesView.swift` | **New** | ~110 (`HmeSiteRulesSection` + `HmeSiteRuleAddSheet` for HTTPS origin exclusions) |
| [experimental/hme/native/HmeBridge.swift](../../experimental/hme/native/HmeBridge.swift) | Modify | 34 → ~52 |
| [experimental/hme/native/HmeSettingsView.swift](../../experimental/hme/native/HmeSettingsView.swift) | Modify | 367 → ~315 (extract model into `HmeSettingsModel.swift`; add multi-alias list UI + embed `HmeSiteRulesSection`; keep `HmeAppleSetupSheet` + receiver intact, zero `TextField(` in this file) |
| [experimental/hme/locales/en.lproj/ExperimentalHme.strings](../../experimental/hme/locales/en.lproj/ExperimentalHme.strings) | Modify | 26 → ~44 |
| [experimental/hme/locales/ja.lproj/ExperimentalHme.strings](../../experimental/hme/locales/ja.lproj/ExperimentalHme.strings) | Modify | 26 → ~44 |
| [experimental/hme/authority.js](../../experimental/hme/authority.js) | Modify | 67 → ~78 |
| [experimental/hme/selected-background.js](../../experimental/hme/selected-background.js) | Modify | 85 → ~96 |
| [experimental/hme/selected-client.js](../../experimental/hme/selected-client.js) | Modify | 35 → ~55 |
| [experimental/hme/build.mjs](../../experimental/hme/build.mjs) | Modify | Wire new Swift files in `composeHmeHostSource` |
| [scripts/release/public-hme.mjs](../../scripts/release/public-hme.mjs) | Modify | Add new Swift files to `HME_INPUTS` |
| [scripts/hme-native-wire.swift](../../scripts/hme-native-wire.swift) | Modify | Add `add-excluded-origin` / `remove-excluded-origin` control commands |
| [scripts/test-native-hme.swift](../../scripts/test-native-hme.swift) | Modify | 324 → ~390 (add multi-alias CAS + `HmeSiteRules` tests; split helper if approaching 399) |
| [tests/helpers/hme-native-harness.js](../../tests/helpers/hme-native-harness.js) | Modify | Add new Swift files to `HME_SOURCES` |
| [tests/native-hme.test.js](../../tests/native-hme.test.js), [tests/hme-native-wire.test.js](../../tests/hme-native-wire.test.js), [tests/hme-system-field.test.js](../../tests/hme-system-field.test.js), [tests/hme-selected-client.test.js](../../tests/hme-selected-client.test.js), [tests/hme-authority.test.js](../../tests/hme-authority.test.js), [tests/hme-selected.test.js](../../tests/hme-selected.test.js), [tests/hme-selected-lifecycle.test.js](../../tests/hme-selected-lifecycle.test.js), [tests/hme-inline-integration.test.js](../../tests/hme-inline-integration.test.js) | Modify | Wire new Swift files + cover multi-alias & per-site HME rules |

**Key zero-overlap architectural decision**:
- Keep `hme-settings.v1.json` (`{schemaVersion, revision, enabled}`) and `hme-catalog.v1.json` (`{schemaVersion, revision, entries, selectedId}`) JSON schemas **100% unchanged**. Store per-site HME exclusions in a dedicated file `hme-site-rules.v1.json`. This guarantees [release/keyboard/AliasSelection.swift](../../release/keyboard/AliasSelection.swift) and [scripts/keyboard-core.test.mjs](../../scripts/keyboard-core.test.mjs) (WP4) continue working with zero modifications.

### Technical Design
1. **Storage & Lock Order (`HmeStore.swift` + `HmeSiteRules.swift`)**:
   - **Strict global lock order**: `catalog` → `settings` → `site-rules` (eliminates deadlocks across app and extension processes).
   - **Multi-alias CAS API (in `extension NativeHmeStore` inside `HmeSiteRules.swift`)**:
     - `static let maxManagedAliases = 16` (reader still accepts `<= 50` for backward compatibility with `AliasSelection.swift` and existing tests).
     - `appendAndSelect(_ input: String, expectedRevision: String, expectedPreferencesRevision: String? = nil) throws -> HmeCatalog`:
       - Validates `hmeNormalizeAddress(input)` (`invalid-address`) and UUID `expectedRevision` (`invalid-request`).
       - Acquires `catalog` (then `settings` if `expectedPreferencesRevision != nil`).
       - Checks `current.revision == expectedRevision` and `preferences == HmePreferences(revision: expectedPreferencesRevision, enabled: true)` (`settings-changed`).
       - If `address` already exists in `current.entries`: keeps all entries, sets `selectedId = existing.id` (idempotent if already selected? Always bump `revision` on selection change, return `current` if already selected so idempotency matches `replaceSelectedAddress`).
       - Else if `current.entries.count >= 16`: throws `HmeError("catalog-full")`.
       - Else appends new `HmeCatalogEntry(id: uuid, address: address)`, sets `selectedId = entry.id`, bumps `revision`, saves atomically (`FileProtectionType.complete` preserved via `saveCatalog`).
     - `select(_ id: String, expectedRevision: String) throws -> HmeCatalog`: CAS-checked default alias switch.
     - `remove(_ id: String, expectedRevision: String) throws -> HmeCatalog`: CAS-checked removal of one entry; if `id == current.selectedId`, sets `selectedId = nil` (fail-closed — never silently switches to another email alias without explicit user selection).
   - **Per-site HME exclusions (`HmeSiteRules`)**:
     - Struct `HmeSiteRules: Equatable { let schemaVersion = 1; let revision: String; let excludedOrigins: [String] }` (sorted, deduplicated canonical HTTPS origins validated via `NativeOrigin.normalize`, max 100 entries).
     - Persisted to `hme-site-rules.v1.json` under `hme-site-rules.lock` using `HmeSystemIO.write` (atomic temp + `fsync` + `rename` + parent `fsync` + readback verify).
     - Missing file initializes cleanly to `excludedOrigins: []` with a stable UUID `revision`; invalid JSON / schema / non-canonical origin / >100 entries / symlink / unreadable throws `HmeError("site-rules-unavailable")` (**fail-closed**).
     - Methods:
       - `readSiteRules() throws -> HmeSiteRules`
       - `addExcludedOrigin(_ input: String, expectedRevision: String) throws -> HmeSiteRules` (throws `invalid-origin`, `duplicate-origin`, `site-limit`, `settings-changed`, `site-rules-unavailable`)
       - `removeExcludedOrigin(_ origin: String, expectedRevision: String) throws -> HmeSiteRules`
       - `readSelectionWithRules(catalogRevision: String? = nil, preferencesRevision: String? = nil, siteRulesRevision: String? = nil) throws -> (HmePreferences, HmeCatalog, HmeSiteRules)` locking `catalog` → `settings` → `site-rules` and verifying all 3 pins when supplied.
2. **Native Bridge & Extension Fail-Closed Enforcement**:
   - **`HmeBridge.swift`**:
     - `get-preferences`: reads `(preferences, siteRules)` under `settings` → `site-rules` and returns `{ ok: true, protocol: 1, requestId, context, preferences, siteRules }`.
     - `get-selected`: accepts either no pin keys or all 3 pin keys (`catalogRevision`, `preferencesRevision`, `siteRulesRevision`, all UUIDs). Calls `readSelectionWithRules(...)` and returns `{ ok: true, protocol: 1, requestId, context, selection: { revision, preferences, siteRules, alias } }`.
     - Known errors allowlist adds `"site-rules-unavailable"`. Still rejects all legacy/mutation operations (`invalid-request`).
   - **`experimental/hme/selected-client.js`**:
     - Add `siteRulesValid(value)`: exact keys `['schemaVersion', 'revision', 'excludedOrigins']`, `schemaVersion === 1`, `UUID.test(revision)`, `Array.isArray(excludedOrigins)`, `excludedOrigins.length <= 100`, every item is a canonical HTTPS origin (`normalizeSiteOrigin(item, PROFILE) === item` without duplicates).
     - Validate `siteRules` on both `get-preferences` (`reply.siteRules`) and `get-selected` (`reply.selection.siteRules`), and add `'site-rules-unavailable'` to `REASONS`.
   - **`experimental/hme/authority.js`**:
     - In `authorize(...)`, after verifying `preferences.preferences.enabled === true`:
       - Require valid `preferences.siteRules` (`Array.isArray(preferences.siteRules?.excludedOrigins)` and `typeof preferences.siteRules?.revision === 'string'`); if missing/invalid, fail closed (`denied('site-rules-unavailable')`).
       - If `preferences.siteRules.excludedOrigins.includes(context.origin)`, return `denied('hme-site-excluded')`.
       - Return `siteRules: preferences.siteRules` on the authorized result.
   - **`experimental/hme/selected-background.js`**:
     - Track `siteRulesRevision: selection.siteRules.revision` in `bindingOf(auth, selection)` and verify `auth.siteRules.revision === selection.siteRules.revision` and `!selection.siteRules.excludedOrigins.includes(context.origin)` inside `snapshot()`.
     - Pass `{ catalogRevision, preferencesRevision, siteRulesRevision }` on the disclosing `nativeClient.readSelected(...)` call and re-verify `disclosed.selection.siteRules.revision === current.binding.siteRulesRevision` and `!disclosed.selection.siteRules.excludedOrigins.includes(context.origin)`.
     - Strip `siteRulesRevision` when posting to `selected-page.js` (so [experimental/hme/selected-page.js](../../experimental/hme/selected-page.js) wire contract `BINDING` and [tests/hme-selected-page-faults.test.js](../../tests/hme-selected-page-faults.test.js) stay 100% intact!).
3. **SwiftUI Multi-Alias & Per-Site UI (`HmeSettingsModel.swift`, `HmeSettingsView.swift`, `HmeSiteRulesView.swift`)**:
   - **`HmeSettingsModel`** (`HmeSettingsModel.swift`):
     - Keeps `HmeAvailability.supported` (`#available(iOS 17.0, *)`), `enabled`, `canEdit`, `entries`, `selectedId`, `selectedAddress`, `canAddAddress`, `setupRevision`.
     - Adds `canAddMoreAddresses: Bool { canAddAddress && entries.count < NativeHmeStore.maxManagedAliases }`.
     - `addAndSelect(_ address: String, expectedRevision: HmeSetupRevision? = nil) -> Bool` calls `store.appendAndSelect(...)` (preserving CAS + `HmeSetupState` safety).
     - `select(_ id: String)` and `remove(_ id: String)` call CAS overloads with current `catalogRevision`.
     - Per-site state: `excludedOrigins: [String]`, `canEditSiteRules: Bool`, `siteRulesErrorCode: String?`, `siteRulesInputErrorCode: String?` (separated input vs store error so invalid/duplicate URL keeps list editable!), `addExcludedOrigin(_:)` and `removeExcludedOrigin(_:)`, `clearSiteRulesInputError()`.
   - **`HmeSettingsView.swift`**:
     - Section 1: `HmeSettingsSection(model: model)` (iCloud+ toggle, identifier `"hme-enabled"`).
     - Section 2 (`hme-selected` — multi-alias management):
       - Shows active selected address (`Text(address).textSelection(.enabled).accessibilityIdentifier("hme-selected-address")`) or `"hme-no-addresses"`.
       - When `!model.entries.isEmpty`: lists saved aliases (read-only text, tapping selects as default with checkmark indicator, identifier `"hme-alias-select-\(entry.address)"`; trash button removes individual entry, identifier `"hme-alias-delete-\(entry.address)"`).
       - Setup/Add button (`"hme-setup-address"`): opens `HmeAppleSetupSheet` (disabled when `!model.canAddMoreAddresses`; footer notes limit if `entries.count >= 16` or `catalogErrorCode` on error).
       - Keeps `HmeAppleSetupSheet`, `HmeAppleReceiverField`, `HmeAppleAddressReceiver`, `HmeSetupState` misregistration warnings, scroll/toolbar layout, and **zero `TextField(`** in `HmeSettingsView.swift`!
     - Section 3: `HmeSiteRulesSection(model: model)` (from `HmeSiteRulesView.swift`).
   - **`HmeSiteRulesView.swift`**:
     - Lists `model.excludedOrigins` (or `"hme-excluded-empty"`), each with `"hme-excluded-delete-\(origin)"` trash button.
     - Add button (`"hme-excluded-add"`, disabled when `!model.canEditSiteRules || model.excludedOrigins.count >= 100`) opens `HmeSiteRuleAddSheet` containing URL `TextField` (`"hme-excluded-origin"`), `"hme-excluded-input-error"`, `"hme-excluded-cancel"`, `"hme-excluded-save"`.
4. **Build & Test Wiring**:
   - Update `composeHmeHostSource` in `experimental/hme/build.mjs`:
     `const files = ['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift', ...(target === 'app' ? ['HmeSetupState.swift', 'HmeSettingsModel.swift', 'HmeSiteRulesView.swift', 'HmeSettingsView.swift'] : [])];`
   - Update `HME_INPUTS` in `scripts/release/public-hme.mjs` and `HME_SOURCES` in `tests/helpers/hme-native-harness.js`, `tests/native-hme.test.js`, `tests/hme-native-wire.test.js`.
   - Update `tests/hme-system-field.test.js` to validate multi-alias list + `appendAndSelect` + `HmeSiteRulesSection`, while still enforcing zero `TextField(` for email entry, Apple receiver invariants, misregistration warnings, alert confirmation, and `FileProtectionType.complete` before write.
   - Add en/ja keys symmetrically in `ExperimentalHme.strings` (no `実験機能`/`Experimental feature` wording per `tests/hme-release-copy.test.js`!).

### Verification Commands (WP3)
```bash
bun run test:hme
node --test tests/public-hme-flavor.test.js tests/public-hme-release.test.js tests/ios-simulator-typecheck.test.js tests/release-flavor.test.js
node scripts/release/release.mjs preflight --root .
node scripts/check-source-size.mjs
```

---

## WP4: Keyboard Split-Field & Editing Keys

### File Ownership & Line Budgets (<= 399)
| File | Action | Current → Target Lines |
|---|---|---|
| [release/keyboard/ProfileDataset.swift](../../release/keyboard/ProfileDataset.swift) | Modify | 105 → ~115 |
| [release/keyboard/KeyboardViewController.swift](../../release/keyboard/KeyboardViewController.swift) | Modify | 142 → ~245 |
| [release/keyboard/en.lproj/Localizable.strings](../../release/keyboard/en.lproj/Localizable.strings) | Modify | 10 → 17 |
| [release/keyboard/ja.lproj/Localizable.strings](../../release/keyboard/ja.lproj/Localizable.strings) | Modify | 10 → 17 |
| [scripts/keyboard-core.test.mjs](../../scripts/keyboard-core.test.mjs) | Modify | 203 → ~215 |
| [tests/native-keyboard/DatasetChecks.swift](../../tests/native-keyboard/DatasetChecks.swift) | Modify | 105 → ~115 |

**Explicitly untouched**:
- [release/keyboard/KeyboardAliasPresenter.swift](../../release/keyboard/KeyboardAliasPresenter.swift) (already clean & UIKit-free), [release/keyboard/AliasSelection.swift](../../release/keyboard/AliasSelection.swift), [release/keyboard/Info.plist](../../release/keyboard/Info.plist) (`RequestsOpenAccess` remains `<false/>`!).

### Technical Design
1. **Split Fields in `ProfileDataset.swift`**:
   - Extend `GeneratedProfile` while preserving `fullJapaneseName`, `townAddress`, and `completeAddress` as computed properties:
     ```swift
     struct GeneratedProfile {
         let familyName: String
         let givenName: String
         let postalCode: String
         let prefecture: String
         let city: String
         let town: String
         var fullJapaneseName: String { familyName + " " + givenName }
         var townAddress: String { prefecture + city + town }
         var completeAddress: String { "〒" + postalCode + " " + townAddress }
     }
     ```
   - Update `profile(row:prefecture:familyName:givenName:)` to populate all 6 fields from existing `families[family]`, `givenNames[given]`, `file.prefecture`, and `row[0..2]` (preserving row validation and equal weighting).
2. **Split-Field Buttons & Editing Keys (`KeyboardViewController.swift`)**:
   - **Scrollable action stack** (preserving existing `nameButton`, `addressButton`, `emailButton` and their exact identifiers):
     - Full-width buttons: `nameButton` (`ifakerxKeyboardInsertName`), `addressButton` (`ifakerxKeyboardInsertAddress`), `emailButton` (`ifakerxKeyboardInsertEmail`).
     - Compact 2-column horizontal `UIStackView` rows for the 5 split fields (`.fillEqually`, spacing `8`, min height `46`):
       - Row 1: `familyButton` (`ifakerxKeyboardInsertFamily`, `keyboard.family`) | `givenButton` (`ifakerxKeyboardInsertGiven`, `keyboard.given`)
       - Row 2: `postalButton` (`ifakerxKeyboardInsertPostal`, `keyboard.postal`) | `prefectureButton` (`ifakerxKeyboardInsertPrefecture`, `keyboard.prefecture`)
       - Row 3: `cityButton` (`ifakerxKeyboardInsertCity`, `keyboard.city`)
     - Each split button uses the existing `configure(_:title:value:)` helper so disabled state (`value == nil`) and `accessibilityValue` stay consistent with `nameButton`/`addressButton`.
   - **Pinned bottom controls bar** (below `UIScrollView`, always reachable):
     - Existing `nextButton` (`ifakerxNextKeyboard`, hidden when `!needsInputModeSwitchKey`) + `reload` (`ifakerxKeyboardReload`).
     - New `deleteButton` (`ifakerxKeyboardDelete`, `keyboard.delete`) → `@objc private func deleteBackward() { textDocumentProxy.deleteBackward() }`.
     - New `returnButton` (`ifakerxKeyboardReturn`, `keyboard.return`) → `@objc private func insertReturn() { textDocumentProxy.insertText("\n") }`.
   - **Strict `scripts/keyboard-core.test.mjs` invariants preserved**:
     - Zero forbidden symbols (no `documentContext`, no `UIPasteboard`, no network/write APIs, no `@available/#available(iOS 17..19)`, no logging).
     - `status.accessibilityValue = "fullAccess=" + String(hasFullAccess)` appears **exact 2 times** (`refreshAlias` and `showInvalidatedAlias`).
     - `RequestsOpenAccess` stays `<false/>` in `Info.plist`.
     - Update the exact sorted identifier allowlist in `scripts/keyboard-core.test.mjs` to include the 7 new `ifakerxKeyboard*` IDs (`ifakerxKeyboardDelete`, `ifakerxKeyboardInsertCity`, `ifakerxKeyboardInsertFamily`, `ifakerxKeyboardInsertGiven`, `ifakerxKeyboardInsertPostal`, `ifakerxKeyboardInsertPrefecture`, `ifakerxKeyboardReturn`).
3. **Localization (`release/keyboard/{en,ja}.lproj/Localizable.strings`)**:
   - Add symmetrically: `keyboard.family` (`"Family name"` / `"姓"`), `keyboard.given` (`"Given name"` / `"名"`), `keyboard.postal` (`"Postal code"` / `"郵便番号"`), `keyboard.prefecture` (`"Prefecture"` / `"都道府県"`), `keyboard.city` (`"City"` / `"市区町村"`), `keyboard.delete` (`"Delete"` / `"削除"`), `keyboard.return` (`"Return"` / `"改行"`).
4. **Tests**:
   - `tests/native-keyboard/DatasetChecks.swift`: Verify `familyName`, `givenName`, `postalCode`, `prefecture`, `city`, `town`, and computed `fullJapaneseName`/`townAddress`/`completeAddress`.
   - `scripts/keyboard-core.test.mjs`: Update exact `ifakerx*` identifier assertion + verify `deleteBackward()` and `insertText("\n")` exist in `KeyboardViewController.swift`.

### Verification Commands (WP4)
```bash
node --test scripts/keyboard-core.test.mjs tests/ios-simulator-typecheck.test.js
node scripts/check-source-size.mjs
```

---

## WP5: Additional UI Tests (`UI-P1-1`, `UI-P1-2`, WP2 & WP3 UI Checks)

### File Ownership & Line Budgets (<= 399)
| File | Action | Target Lines |
|---|---|---|
| `scripts/native-host-ui/80-ValidationAndLargeTextTests.swift` | **New** | ~230 |
| `scripts/native-host-ui/90-GuideFallbackAndHmeMultiAliasTests.swift` | **New** | ~220 |

**Explicitly untouched**: All existing `scripts/native-host-ui/00..70-*.swift` files (`scripts/native-host-ui-project.rb` automatically concatenates every `*.swift` file in alphabetical order). Note `40-NavigationAndHmeTests.swift` is already 322 lines, so placing new tests in `80-` and `90-` keeps every file comfortably `< 400` lines.

### Technical Design
1. **`80-ValidationAndLargeTextTests.swift`**:
   - **`UI-P1-1`: `testWhitelistErrorRecoveryAndPasswordClassLock`**:
     - **Whitelist invalid/duplicate recovery**:
       1. Open `tab-whitelist` → tap `excluded-add` → type invalid `http://not-https.example.org` → tap `excluded-save`.
       2. Assert sheet stays open (`excluded-origin` exists), `native-input-error` appears, cancel via `editor-cancel`, assert `excluded-add` remains enabled and list stays editable (`!native-error.exists`).
       3. Add valid `https://recover-a.example.org`, verify row exists.
       4. Tap `excluded-add`, type duplicate `https://RECOVER-A.example.org/path`, tap `excluded-save` → assert `native-input-error` appears; replace text with `https://recover-b.example.org`, tap `excluded-save` → assert both `https://recover-a.example.org` and `https://recover-b.example.org` appear; delete both via `excluded-delete-*`.
     - **Password-class lock**:
       1. Open `tab-settings` → `site-behavior-link` → `defaults-link`: turn off `defaults-digits`, `defaults-lowercase`, `defaults-uppercase` → assert `defaults-symbols` is disabled (`!isEnabled`), restore all 4.
       2. Return to `site-behavior-link`, tap `site-add`, enter `https://pwlock.example.org`, turn off all 4 `site-{digits,lowercase,uppercase,symbols}` toggles → assert `site-password-footer` warns and `site-save` is disabled; re-enable one class → assert `site-save` becomes enabled; tap `editor-cancel`.
   - **`UI-P1-2`: `testAccessibilityXXXLWalkAcrossSettings`**:
     - Launch with `largeText: true` (`UICTContentSizeCategoryAccessibilityXXXL`) for `"ja"` and `"en"` (runs on `older-iphone` iPhone SE 3rd gen as well as iPhone/iPad):
       1. **Whitelist**: `tab-whitelist` → `excluded-add` hittable → open sheet → verify `excluded-origin`, `editor-cancel`, `excluded-save` reachable → cancel.
       2. **Defaults**: `tab-settings` → `site-behavior-link` → `defaults-link` → scroll through `defaults-trigger`, `defaults-mode`, `defaults-password`, `defaults-phone`, `defaults-length` → navigate Back.
       3. **HME Setup** (`#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)`, with `restoreHmeSettingOnTeardown()`): open `hme-settings-link`, toggle `hme-enabled` ON, open `hme-setup-address`, scroll `hme-setup-scroll` to `hme-retry` while `hme-cancel`/`hme-use` stay in nav bar, cancel, verify `hme-excluded-add` reachable, toggle OFF.
       4. **Keyboard Settings** (guarded on `settingsRow("keyboard-settings-link").exists`): open `keyboard-settings-link` → scroll `keyboard-settings-detail` to `keyboard-open-settings` and verify hittable.
2. **`90-GuideFallbackAndHmeMultiAliasTests.swift`**:
   - **WP2 UI Check (`testGuideFailedFallbackBehavior`)**:
     - For `en` and `ja`: `launch(language, guide: true)`, capture `intro = app.buttons["guide-next"].frame`, advance to step 2 (`extensionSettings`), wait for `guide-manual-enabled` or settled `guide-extension-status`.
     - If `guide-extension-status` settled to `"Extension status unavailable"` / `"状態を確認できません"`:
       - Assert `app.buttons["guide-next"].isEnabled == false` and `app.buttons["guide-next"].frame == intro`.
       - Assert `app.buttons["guide-skip-fallback"].exists && isHittable`.
       - Tap `guide-skip-fallback` → `assertGuideDismissed()` and `app.staticTexts["extension-status"].waitForExistence(timeout: 10)`.
     - Otherwise (`.enabled`, `.disabled`, or `guide-manual-enabled` on older iOS):
       - Assert `!app.buttons["guide-skip-fallback"].exists`.
   - **WP3 UI Check (`testHmeMultiAliasAndPerSiteExclusions`)** (`#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)`):
     - Register teardown cleanup turning HME off and deleting test aliases/excluded origins.
     - Enable HME, add `alias-a@icloud.com` via `openHmeSetup()` + `enterHmeCandidate` + confirm → assert `hme-selected-address == alias-a`.
     - Add `alias-b@icloud.com` → assert both `hme-alias-select-alias-a` and `hme-alias-select-alias-b` exist and `hme-selected-address == alias-b`.
     - Tap `hme-alias-select-alias-a` → assert `hme-selected-address == alias-a`; relaunch and confirm persistence.
     - Tap `hme-alias-delete-alias-b` → assert `alias-b` removed while `alias-a` stays selected.
     - Per-site HME exclusions: tap `hme-excluded-add` → submit `http://bad.example.org` → assert `hme-excluded-input-error` appears → enter `https://bank.example.org/login` → tap `hme-excluded-save` → assert `https://bank.example.org` appears; relaunch and verify persistence; delete via `hme-excluded-delete-https://bank.example.org`.

### Verification Commands (WP5)
```bash
node --test tests/native-source-layout.test.js
node scripts/check-source-size.mjs
# Simulator XCUITest (after WP2 + WP3 land and a prepared project exists):
# IFAKERX_NATIVE_ARTIFACT_FLAVOR=public-hme IFAKERX_TEST_DEVICE=older-iphone scripts/test-native-host-ui.sh <prepared-xcodeproj> <out-dir> NativeHostFlowTests/NativeHostFlowTests/testWhitelistErrorRecoveryAndPasswordClassLock NativeHostFlowTests/NativeHostFlowTests/testAccessibilityXXXLWalkAcrossSettings
# IFAKERX_NATIVE_ARTIFACT_FLAVOR=public-hme IFAKERX_TEST_DEVICE=iphone scripts/test-native-host-ui.sh <prepared-xcodeproj> <out-dir> NativeHostFlowTests/NativeHostFlowTests/testGuideFailedFallbackBehavior NativeHostFlowTests/NativeHostFlowTests/testHmeMultiAliasAndPerSiteExclusions
```

---

## Final Integration Gate (After All 5 WPs Merge)
```bash
node scripts/check-source-size.mjs
node --test tests/*.test.js scripts/*.test.mjs
bun run test:hme
node scripts/release/release.mjs preflight --root .
```
