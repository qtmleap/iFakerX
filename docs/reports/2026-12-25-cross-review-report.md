# iFakerX Cross-Review & Repository Brush-Up Report

- **Date:** 2026-12-25
- **Base Commit:** `d73e8e6` (`master`)
- **Reviewers:** Neon (`gemini-4-neon`), Opus (`claude-opus-5-6`), Astra (`gpt-6.3-astra`)
- **Individual Round 1 Reports:**
  - [2026-12-25-review-neon.md](2026-12-25-review-neon.md)
  - [2026-12-25-review-opus.md](2026-12-25-review-opus.md)
  - [2026-12-25-review-astra.md](2026-12-25-review-astra.md)
- **Synthesis & P0 Design:**
  - [2026-12-25-cross-review-summary.md](2026-12-25-cross-review-summary.md)
  - [2026-12-25-p0-design.md](2026-12-25-p0-design.md)
- **Test Expansion Plan:**
  - [2026-12-25-test-expansion-plan.md](2026-12-25-test-expansion-plan.md)

---

## 3-Agent Score Summary (10-Point Scale)

| Dimension | Neon | Opus | Astra | Mean |
|---|---:|---:|---:|---:|
| Japan Market & Data Quality | 7.5 | 6.5 | 8.5 | **7.5** |
| Form Recognition & DOM Analysis | 6.0 | 4.5 | 7.0 | **5.8** |
| Security, Privacy & Permissions | 8.0 | 8.0 | 7.5 | **7.8** |
| UX & Onboarding | 5.0 | 5.0 | 6.0 | **5.3** |
| Differentiation & Unique Value | 6.5 | 6.5 | 8.0 | **7.0** |
| Operations, Maintainability & Release Readiness | 5.5 | 5.0 | 5.0 | **5.2** |
| **Overall** | **6.5** | **6.0** | **7.0** | **6.5** |

---

## Execution Checklist (Non-UI)

### P0 — Critical / Release-Blocking (Completed)
- [x] `[P0-1]` Phone data 90-day TTL, MIC refresh (`2026-12-01`), `crypto.subtle` forwarding, `preflight` & test-clock separation (`UI: No`)
- [x] `[P0-2]` Per-field constraint matching/skipping (`buildPlan`), ReDoS linear check + backtracking cap, iOS 16.4 `v`→`u` fallback (`UI: No`)
- [x] `[P0-3]` HME email rollback fix (remove document-wide `MutationObserver` / `outerHTML`), form-scoped witness, `registration.clear()` cleanup (`UI: No`)
- [x] `[P0-4]` Background tab recovery (`page-controller.js`) & abort-then-retry bounded FIFO queue (`page-session.js` × `background.js`) (`UI: No`)
- [x] `[P0-5]` HME confirm dialog disclosure + consent binding + `HmeSettingsView.swift` personal Apple ID mis-registration guard (`UI: No` / approved in P0)

### P1 — Non-UI Reliability, Form Recall, Performance & Ops Hygiene
- [x] `[P1-1a]` `address-data.js` bounded LRU prefecture cache (max 12 entries) (`Cost: S / ~0.5h`) — Prevent unbounded memory growth across prefecture switches | DoD: LRU eviction unit test passes.
- [x] `[P1-1b]` Move 608KB `name-data.js` out of `inline.js` to on-demand background generation (matching `address-data.js` architecture) (`Cost: M / ~3h`) — Cut `inline.js` payload by ~90% on all HTTPS pages | DoD: `inline.js` size drops dramatically, `preflight` & all standard/HME tests pass.
- [x] `[P1-2a]` Suppress confirmation dialog when executable plan has 0 fillable fields (`Cost: S / ~1h`) — Avoid prompting user when e.g. only password field exists with password opt-in OFF | DoD: unit/integration test confirms zero prompts when no fillable fields exist.
- [x] `[P1-3a]` Japanese real-site form recognition & honeypot hardening (`Cost: M / ~2h`) — Strip `<option>` text in `<label><select>`, treat `value="0"`/placeholder `<option>` as empty, recognize annotated Japanese labels (`姓 (全角)`, `フリガナ（セイ）`, `携帯電話番号`, `ご住所`), exclude `opacity: 0`/off-screen honeypots in standard & HME | DoD: new regression tests + all 107 corpus tests pass.
- [x] `[P1-4a]` Ops hygiene: `TMPDIR` symlink resolution in release/native test helpers, doc sync (`README.md`, `docs/phone-data.md`), and `.github/workflows/integration.yaml` CI workflow (`Cost: M / ~2h`) — Tests pass without manual `TMPDIR` override; docs match 90-day TTL & 1.0.0 build 12; CI gates enforce source-size, tests, and commitlint | DoD: `node --test` passes without `TMPDIR` env hack, workflow YAML valid.

### P2 — Non-UI Code Quality, Statistical Accuracy & Edge-Case Hardening
- [x] `[P2-1a]` `ProfileDataset.swift` statistical bias fix (`Cost: S / ~1h`) — Weight prefecture selection by row count (matching extension) and given-name selection by `male/female/neutral` total counts | DoD: deterministic statistical/weighting tests in `DatasetChecks.swift` pass.
- [x] `[P2-2a]` JS edge-case & security hardening (`Cost: S / ~1h`) — `form.getAttribute('action') || ''` DOM Clobbering fix in `analyzer-signup.js`, `maxConsecutive === 1` placement fix in `password-form.js`, add `'birthday'` to manual fields in `page-controller.js` | DoD: regression tests for all 3 fixes pass.
- [x] `[P2-2b]` `NativePolicyIO.swift` durability hardening (`Cost: S / ~0.5h`) — Parent directory `fsync` after atomic rename + iOS `FileProtectionType.completeUntilFirstUserAuthentication` | DoD: `native-policy.test.js` & `ios-simulator-typecheck.test.js` pass.

---

## Deferred UI Consultation Queue (`UI: Yes` — Held for User Approval)

| # | Item | Problem | Proposed UI Change | Priority | Cost / Effort | Recommended |
|---|---|---|---|---|---|---|
| 1 | Safari Popup UX (`extension/popup.html`, `popup.js`) | Popup shows only version text; no manual fill, preview, skip reason, or site exclusion toggle. | Add 1-click fill/regenerate, candidate preview, fill/skip summary, site exclude toggle, and open host settings button. | P1 | M / ~1d | Yes |
| 2 | iOS 26.2+ First-Run Guide Fallback (`HostGuideView.swift`) | `.failed` state can trap users in the initial onboarding guide without a skip path. | Add a skip / continue-to-app fallback button when extension state check fails. | P1 | S / ~1h | Yes |
| 3 | Per-Site HME Control & Multi-Alias UI (`HmeSettingsView.swift`, `NativeSiteBehaviorsView.swift`) | Single anonymous email alias is shared across all non-excluded sites. | Add per-site HME ON/OFF override and optional multi-alias management in host settings. | P1 | L / ~2d | Yes (phased) |
| 4 | Keyboard Split-Field & Editing Keys (`KeyboardViewController.swift`) | Keyboard lacks individual split buttons (family/given/postal/prefecture/city) and delete/return keys. | Add split-field action buttons and delete/return keys; evaluate `RequestsOpenAccess` policy. | P2 | M / ~1d | After policy review |
| 5 | `NativeDefaultsEditor` / `HostRootView` UI Test Expansion (`UI-P1-1`, `UI-P1-2`) | Additional XCUITest journeys for whitelist typo recovery & SE Accessibility XXXL walk. | Add UI tests once any host settings UI adjustments are settled. | P1 | M / ~0.5d | Yes |
