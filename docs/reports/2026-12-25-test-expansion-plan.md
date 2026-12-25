# iFakerX Cross-Review Test Expansion Plan

- **Date:** 2026-12-25
- **Baseline Commit:** `d73e8e6` (+ P0-1..P0-5 fixes in working tree)
- **Auditors:** Neon (`gemini-4-neon`), Opus (`claude-opus-5-6`), Astra (`gpt-6.3-astra`)
- **Round 1 Audit Reference:** [2026-12-25-test-audit-neon.md](2026-12-25-test-audit-neon.md)

---

## Baseline Test Metrics

| Suite / Runner | Command | Baseline Result | Notes / Known Env Caveats |
|---|---|---|---|
| Node Unit & Integration (`tests/*.test.{js,mjs}`) | `TMPDIR="$(realpath "$TMPDIR")" node --test tests/*.test.js tests/*.test.mjs` | **1,135 / 1,139 pass** | 3 pre-existing env failures: `address-source.test.mjs` (2 tests; `data/derived/postal-towns.json` not generated), `provisioning.test.js` (1 test; Homebrew `fastlane` 2.243.0 signature drift) |
| HME Suite (JS + Swift native) | `TMPDIR="$(realpath "$TMPDIR")" bun run test:hme` | **175 / 175 pass** | Requires `TMPDIR` resolved from `/var` symlink on macOS |
| Phone Data Suite | `bun run test:phones` | **13 Python + `--check` + 8 Node pass** | `asOf: 2026-12-01`, 90-day TTL (66 days left) |
| Release Preflight | `TMPDIR="$(realpath "$TMPDIR")" node scripts/release/release.mjs preflight --root .` | **Pass** | `minimumOS: 16.4`, `standard` flavor |
| Source Size Gate | `node scripts/check-source-size.mjs` | **Pass** | Every maintained file ≤ 399 lines |
| Native Host UI (`scripts/native-host-ui/`) | `scripts/test-native-host-ui.sh` | Not run in baseline | `40-NavigationAndHmeTests.swift` currently gates HME UI tests on `DEBUG && IFAKERX_HME_EXPERIMENT` only |

---

## Key Consensus Decisions (Round 2)

- **Extractions to maximize speed & determinism:**
  - **E1 (`HmeSetupState`)**: Extract pure Swift state transitions (candidate, attempt, pinned revision, confirmation, retry, conflict recovery) so logic is unit-tested deterministically while UI tests cover one end-to-end journey + large-text walk.
  - **E2 (`KeyboardAliasPresenter`)**: Extract UIKit-free coordinator so keyboard TOCTOU alias invalidation and transient read recovery are unit-tested in the existing macOS Swift harness.
  - **E3 (`NativeSettingsModel` input-error separation)**: Separate input validation errors from store errors so a whitelist typo/duplicate does not set `canEdit = false` and hide the whitelist.
- **Deferred / Dropped:**
  - `O-4` (single `native-busy` revoking all open tabs): deferred pending explicit product policy decision (keep current fail-closed coverage).
  - `A-15` (defaults not overwriting existing overrides): dropped (already covered by `NativeSettingsModel` tests).
  - `A-3` (`HostSafariState.refresh()` out-of-order): deferred (already has revision guard; low ROI vs static `SafariServices` wrapper).
  - `N-6(b)` (`confirmAsked` across `confirm -> auto` on live page): deferred (policy change revokes/stops live page).

---

## Prioritized Test Expansion Checklist

Legend: **T** = pure test addition · **F** = test + small production fix · **R** = test + small testability extraction

### Unit & Integration Tests — P0

- [x] `[UT-P0-1]` (**F**, S, `O-1`): `NativeHmeStore.locked` bounded retry under lock contention (`experimental/hme/native/HmeStore.swift`) — deterministic held-lock test + parallel readers succeed within retry window; permanently held lock fails closed.
- [x] `[UT-P0-2]` (**F**, M, `O-3 + A-5`): HME `authority.js` ignores `#fragment`-only URL changes and closes the port on invalidation; `selected-background.js` delayed conditional native read never posts to navigated/closed/disconnected/replaced contexts.
- [x] `[UT-P0-3]` (**F/R**, S, `O-6 + A-14`): `NativeSettingsModel.addExcluded` separates input validation errors from store errors so invalid/duplicate URLs keep `canEdit == true` and existing exclusions editable without reload.
- [x] `[UT-P0-4]` (**T**, M, `A-4`): Real JS `selected-client.js` ↔ Swift `HmeBridge.swift` JSON-lines bridge contract test (including prefs OFF→ON invalidating pinned read and catalog-only change).
- [x] `[UT-P0-5]` (**T**, S, `N-6 + O-8`): Real `public-hme` inline bundle (`buildHmeScripts().inline`) hidden→visible startup, single disclosed confirmation, and hide-during-eligibility safety.
- [x] `[UT-P0-6]` (**T**, M, `N-7`): Full-stack `page-controller` + `page-session` + `background` + `site-permissions` visibility-flapping and policy/exclusion change while hidden.
- [x] `[UT-P0-7]` (**T**, S, `A-1 + N-2`): `analyzer-values.js` boundary coverage (exact 6 groups / 24 quantifiers / 256 UTF-16 Japanese surrogate pairs, lazy ReDoS, escaped classes, per-field `incompatible` skips, Japanese kana/hint adaptation).
- [x] `[UT-P0-8]` (**R**, M, `E1 / O-2 + A-12 + N-12`): Extract pure `HmeSetupState` (wired into `composeHmeHostSource`) and add deterministic Swift unit tests for candidate, warning, choose-again, alert cancel, confirm, and catalog conflict retry.

### Unit & Integration Tests — P1

- [x] `[UT-P1-1]` (**F**, S, `N-1`): Tighten `selected-client.js` `validSelectedAlias` to canonical lowercase ASCII matching Swift stores + full forged-reply validation matrix.
- [x] `[UT-P1-2]` (**T**, S, `N-3 + O-7`): `selected-page.js` 10s eligibility/fill timeout (mock timers), dropped port, binding drift, malformed replies, and ordinary-fill independence.
- [x] `[UT-P1-3]` (**T**, S, `A-6 + N-5`): `page-session.js` all 3 wire slots occupied → stop/disconnect settles all promises, single invalidation, single stop-ack, transport exceptions, malformed stop frames.
- [x] `[UT-P1-4]` (**R**, M, `E2 / A-10 + N-10 + O-9`): Extract UIKit-free `KeyboardAliasPresenter` and add Swift unit tests for TOCTOU alias mismatch, transient read failure recovery, and repeated taps.
- [x] `[UT-P1-5]` (**T**, S, `A-9`): `ProfileDataset.swift` malformed shards (mismatched prefecture, empty rows, wrong tuple width, full-width postal digits, invalid indices) + valid Japanese row recovery.
- [x] `[UT-P1-6]` (**F**, S, `A-11`): `artifact-flavor.mjs` `validateCompileLog` requires distinct app and extension `-module-name` evidence (rejects duplicate app-only lines).
- [x] `[UT-P1-7]` (**F/T**, M, `A-8 + N-4 + N-11`): `NativePolicyIO.writeAtomically` real existing-directory failure (no `.tmp-*` leak, recovery) + `O_NOFOLLOW` symlink guard + `HmeStore` file-size/symlink/directory boundaries.
- [x] `[UT-P1-8]` (**T**, M, `N-9`): `iphonesimulator` iOS 16.4 `swiftc -typecheck` test across `standard`, `public-hme`, and `debug-hme` flavors.
- [x] `[UT-P1-9]` (**F**, M, `O-5`): Swift `NativeOrigin.normalize` vs JS `normalizeSiteOrigin` parity (variation selectors e.g. `辻󠄀.jp`, zero-width joiners) + shared policy vectors.

### UI Tests — P0 & P1

- [x] `[UI-P0-1]` (**F**, S, `O-12 + N-14`): Enable `IFAKERX_HME_PUBLIC` in [40-NavigationAndHmeTests.swift](../../scripts/native-host-ui/40-NavigationAndHmeTests.swift) and derive expected version from build metadata in [30-AboutLocaleAndSettingsTests.swift](../../scripts/native-host-ui/30-AboutLocaleAndSettingsTests.swift) and [70-StoreCaptureTests.swift](../../scripts/native-host-ui/70-StoreCaptureTests.swift).
- [x] `[UI-P0-2]` (**R**, M, `A-12 + N-12 + O-2`): Add stable accessibility identifiers to `HmeAppleSetupSheet` (`hme-setup-scroll`, `hme-retry`, `hme-cancel`, `hme-use`, `hme-confirm-use`, error text) + XCUITest setup journey.
- [ ] `[UI-P1-1]` (**T**, M, `A-14 + N-13 + O-6`): XCUITest whitelist invalid/duplicate correction (list stays editable) and password-class lock.
- [ ] `[UI-P1-2]` (**T**, M, `A-13 + N-14 + O-14`): XCUITest large-text (`AccessibilityXXXL`) walk on iPhone SE across HME setup, whitelist, defaults, and keyboard settings.

### Unit & Integration Tests — P2

- [x] `[UT-P2-1]` (**T**, M, `O-10 + N-4`): 6-process `NativeHmeStore` CAS save race with 6 distinct addresses (1 winner, no `.hme-*` leftovers).
- [x] `[UT-P2-2]` (**T**, S, `N-8 + O-13`): `NativePolicyStore` + `NativeHmeStore` shared-container isolation (corruption/reset in one leaves the other byte-for-byte intact).
- [x] `[UT-P2-3]` (**T**, S, `A-2`): `phone.js` `inspectPhoneData` 100,000 / 100,001 UTF-16 unit limit, impossible calendar date, and leap day.
- [ ] `[UT-P2-4]` (**F**, S, `A-7`): `HmeSettingsModel` / `HmeStore` stale-enabled save guard under coordinated lock order.
