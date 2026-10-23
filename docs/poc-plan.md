# Safari Autofill Probe Implementation Plan

**Goal:** Produce a local Safari extension and independent registration/login fixture, and distinguish proven password-manager behavior from untested behavior.

**Architecture:** Local-only MV3 extension plus a loopback Node server. Apple packaging/build and native UI verification run on the Mac. Japan Post data preparation is independent of password-manager testing.

**Spec:** `docs/poc-design.md`

## Global constraints

No production account creation, cloud publication, Git commits, existing secret inspection, extension credential persistence, or automatic form submission. Keep secrets out of logs and evidence. User-approved probe execution is already authorized; browser security changes require action-time confirmation.

## Review focus

- Login forms must not receive a newly generated password.
- Existing values, hidden fields and unrelated forms must remain unchanged.
- A recognized label must not cause filling of an unrelated registration field.
- Wrong passwords and malformed requests must fail without leaking secrets.
- Password-manager refill evidence must be independent of extension or site state.

## Tasks

- [ ] Obtain independent LocalGPT and Claude plan reviews; resolve material findings.
- [ ] Verify Claude shares this exact directory with a native-file SHA256 probe.
- [ ] Claude: add generator, DOM detection/filling, popup and local fixture server with meaningful tests; demonstrate failing tests before implementation and passing tests after. Own `extension/`, `probe/`, `tests/`, `package.json` and packaging helper only.
- [ ] Codex: prepare and measure Japan Post dataset with a reproducible script, provenance, one-to-many and leading-zero checks. Own `scripts/prepare-postal-data.py`, data metadata and documents.
- [ ] Codex: run all tests natively, package Apple project and compile available targets. Preserve command output as evidence.
- [ ] Independent Claude reviewer: inspect actual files, tests and changes read-only; Codex resolves material findings.
- [ ] Codex: exercise the actual Safari extension and fixture in native UI. Save/refill must be observed, not inferred. Record any permissions, unlock, missing-manager, physical-device or transport blockers precisely.
- [ ] Codex: write verification matrix and data distribution recommendation, then report what passed and what needs the user's action.
