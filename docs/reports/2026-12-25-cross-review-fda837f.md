# Repo Cross-Review Report — `iFakerX` (`fda837f`)

- **Date:** 2026-12-25
- **Base Commit / Branch:** `fda837f` (`feat/brushup-ui-tests`, PR #1)
- **Reviewers:** Lead (Neon `gemini-4-neon`), Opus (`claude-opus-5-6`), Astra (`gpt-6.3-astra`)
- **Mode:** Independent Round 1 + Round 2 cross-review (no screenshots; code & CI execution verified)
- **Consensus Total:** **64.0 / 100** (**Strong Beta** — 2 P0 blockers: red CI on PR #1 & undocumented name-dataset rights)

---

## 1. 3-Agent 100-Point Scorecard (Round 1 → Final)

| # | Axis | Lead (Neon) | Opus | Astra | Mean (Final) |
|---|---|---:|---:|---:|---:|
| 1 | Core Functionality & Completeness | 7 → 7 | 7 → 7 | 7 → 7 | **7.0** |
| 2 | Differentiation & Competitive Moat | 8 → 8 | 8 → 8 | 8 → 8 | **8.0** |
| 3 | UX, Visual Polish & HIG / UI Guidelines | 5 → 5 | 6 → 5 | 7 → 6 | **5.3** |
| 4 | Onboarding & Usability | 6 → 6 | 6 → 6 | 6 → 6 | **6.0** |
| 5 | Monetization & Market Readiness | 4 → 4 | 3 → 3 | 5 → 4 | **3.7** |
| | **Product & UX Subtotal (`/50`)** | 30 → **30** | 30 → **29** | 33 → **31** | **30.0 / 50** |
| 6 | Architecture & Modularity | 7 → 7 | 6 → 6 | 8 → 7 | **6.7** |
| 7 | Code Quality & Maintainability | 8 → 8 | 7 → 7 | 7 → 7 | **7.3** |
| 8 | Performance & Resource Efficiency | 6 → 6 | 6 → 6 | 7 → 6 | **6.0** |
| 9 | Security, Privacy & Data Integrity | 9 → 8 | 8 → 8 | 8 → 8 | **8.0** |
| 10 | Testing, CI/CD & Release Readiness | 7 → 6 | 6 → 6 | 7 → 6 | **6.0** |
| | **Engineering & Quality Subtotal (`/50`)** | 37 → **35** | 33 → **33** | 37 → **34** | **34.0 / 50** |
| | **Total (`/100`)** | 67 → **65** | 63 → **62** | 70 → **65** | **64.0 / 100** |

---

## 2. Consensus Priority Matrix (`P0` → `P1` → `P2`)

### P0 — Merge & Distribution Blockers

- [x] `[P0-1]` **Red CI on PR #1** (`Code`, `execution-verified`, Cost: S–M, `UI: No`) — Fix 2 cross-runtime origin normalization failures (doubled joiners) + `provisioning.test.js` gem resolution + fastlane 2.243.0 `resend:` compatibility; split HME & preflight into independent CI jobs in [.github/workflows/integration.yaml](../../.github/workflows/integration.yaml).
- [ ] `[P0-2]` **Name dataset distribution rights undocumented** (`Product`, `static code read`, Cost: S–M, `UI: No`) — Owner to record source/redistribution rights for [data/names/metadata.json](../../data/names/metadata.json) (commercial distribution gate; requires owner legal attestation).

### P1 — Launch-Critical Correctness, Security & UX

- [x] `[P1-1]` **Popup preview accuracy & repeat Fill safety** (`Code / UI`, `execution-verified`, Cost: M, `UI: Yes`) — Compute real write plan (`buildPlan`) during scan in [extension/popup.js](../../extension/popup.js) / [extension/analyzer.js](../../extension/analyzer.js), show actual adapted values & skip reasons, hide password preview/Show when password filling is off, disable Fill when plan is empty, require explicit 2nd click after regenerate.
- [x] `[P1-2]` **Automatic approval survives origin change** (`Security`, `static code read`, Cost: S, `UI: Yes`) — Clear `autoApproved` when normalized origin changes in [release/host/Settings/NativeSettingsModel.swift](../../release/host/Settings/NativeSettingsModel.swift) / [NativeSiteBehaviorsView.swift](../../release/host/Settings/NativeSiteBehaviorsView.swift) and require fresh confirmation naming the new host.
- [x] `[P1-3]` **Unconfirmed destructive row deletes (4 views)** (`UI / Security`, `static code read`, Cost: S–M, `UI: Yes`) — Add confirmation dialogs naming the deleted item with red destructive button in [NativeExcludedSitesView.swift](../../release/host/Settings/NativeExcludedSitesView.swift), [NativeSiteBehaviorsView.swift](../../release/host/Settings/NativeSiteBehaviorsView.swift), [HmeSettingsView.swift](../../experimental/hme/native/HmeSettingsView.swift), and [HmeSiteRulesView.swift](../../experimental/hme/native/HmeSiteRulesView.swift); update XCUITests.
- [x] `[P1-4]` **Honest extension vs website-access copy & always-available guide skip** (`UI`, `static code read`, Cost: S–M, `UI: Yes`) — Clarify extension-enabled vs website-access messaging in [release/host/en.lproj/Localizable.strings](../../release/host/en.lproj/Localizable.strings) & [ja.lproj/Localizable.strings](../../release/host/ja.lproj/Localizable.strings), and allow skipping setup in [HostModels.swift](../../release/host/App/HostModels.swift) / [HostGuideView.swift](../../release/host/App/HostGuideView.swift) when extension is disabled or failed on iOS 26.2+.
- [x] `[P1-5]` **Eliminate redundant native reads on form-less pages** (`Code`, `execution-verified`, Cost: M, `UI: No`) — Check locally for candidate `<form>` / form controls in [extension/inline-controller.js](../../extension/inline-controller.js) & [experimental/hme/selected-page.js](../../experimental/hme/selected-page.js) before authorizing / connecting HME; keep fresh authorization right before filling.
- [x] `[P1-6]` **Fastlane 2.243.0 compatibility & CI hardening** (`Code`, `execution-verified`, Cost: S–M, `UI: No`) — Accept `resend:` kwarg in [fastlane/provisioning_spaceship.rb](../../fastlane/provisioning_spaceship.rb) and ensure CI passes end-to-end.
- [x] `[P1-7]` **Japanese split postal (3+4) & `<input type="date">` / split birthday support** (`Product`, `execution-verified`, Cost: M–L, `UI: No`) — Support unambiguous split postal code (3+4) and native `<input type="date">` / split birthday controls in [extension/analyzer-roles.js](../../extension/analyzer-roles.js) & [extension/analyzer-values.js](../../extension/analyzer-values.js) with whole-group validation and tests.
- [x] `[P1-8]` **Hide permanently disabled debug controls in shipped popup** (`UI`, `static code read`, Cost: S, `UI: Yes`) — Hide permanently disabled checkboxes and explanatory prose in production [extension/popup.html](../../extension/popup.html) / [extension/popup.js](../../extension/popup.js), keeping a concise policy summary + "Open iFakerX" action.
- [ ] `[P1-9]` **Store basics & monetization decisions** (`Product`, `static code read`, Cost: M, `UI: Yes`) — Owner decision required (pricing model, privacy/support URLs, final app display name).

### P2 — Performance, Maintainability & Polish

- `[P2-1]` Toast overlays for transient notices (`NativePolicyNotice.swift`, `popup.js`)
- `[P2-2]` Offload synchronous `flock`/`fsync` I/O off `@MainActor` after profiling
- `[P2-3]` `pageshow` (bfcache) recovery, partial inline fill feedback, stale editor rebase
- `[P2-4]` Explicit feature hooks replacing `build.mjs` text replacement, remove dead HME journal, add Biome/SwiftFormat gates
- `[P2-5]` Uniform `FileProtectionType`, consolidated HME native read, scheduled phone-expiry check, English singular forms & README sync
