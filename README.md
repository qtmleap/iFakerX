# iFakerX Safari autofill probe

Safari-permission-scoped HTTPS beta implementation with separate local-only debug profiles. See `docs/poc-design.md` and `docs/poc-plan.md`.
Synthetic credentials only; the fixture server is not a real service.

## Layout
- `extension/` MV3 Safari Web Extension (TypeScript modules in `extension/src/`). `src/analyzer.ts` is the DOM analyzer; `build.ts` generates the
  private `inline.js` (page suggestions) and `background-entry.js` (authority). Legacy `content.js` is inert.
  **After editing bundled modules run `bun run build`** (tests reject stale bundles).
- `probe/server.js` loopback fixture (`127.0.0.1:8769`): `/signup`, `/signup-dynamic` (click to mount), `/signup-multistep`, `/login`, `/welcome`.
- `tests/` `node:test` + jsdom. `scripts/package-safari.sh` creates the Xcode project (macOS only).

## Commands

Use [Bun](https://bun.sh/) for dependency installation and package scripts. The test scripts still use Node.js's test runner; data preparation also requires Python 3. Native packaging requires macOS and Xcode.

```
bun install          # jsdom only
bun run test
bun run test:data
bun run serve        # PORT=8769 by default
scripts/package-safari.sh   # macOS + Xcode
```

Experimental device runners use `IFAKERX_DEVICE_UDID` to select an explicitly connected test device.

## Behaviour
Popup (Japanese): generate candidate → scan page → preview destinations and candidate values → optional password/invalid test telephone → explicit fill.
Inline default: touch an eligible registration field → Safari asks “ダミーデータを入力しますか？” → OK fills empty fields, without opening the toolbar popup. Cancel, suppressed dialogs and exceptions never fill or retry in that document. Password/invalid-phone choices come from site settings; the dialog has no candidate preview.
Eligible Safari-permitted registration pages ask before filling when opened. Each generation uses fresh random names and a coherent postal/address tuple. Per-origin focus/load settings remain available. ホワイトリスト means exact origins where input assistance is excluded, not an activation list. Native app settings are shared with the extension through the local App Group, not Apple Account synchronization.

Birthday fields with clear birthday semantics receive a fresh valid synthetic date from 1970-01-01 through 2000-12-31. This is an arbitrary demo range, not age verification. Supported shapes are one text field with an explicit `YYYY/MM/DD` hint, a native date input, and separate year, month and day controls. Other date formats and conflicting date labels remain untouched. A postal code split into 3+4 digits is supported too. Split values are filled completely or not at all.
Name presets use 5,000 surnames, 5,000 male given names, 5,000 female given names and 1,000 neutral given names with paired kana/romaji. Surnames and given names are drawn independently on each generation. They do not infer gender or fill gender fields.
Never submits, stores, logs or copies secrets. Fills only empty, visible, enabled, editable inputs in the single recognized
signup form (`autocomplete=new-password`, or strong scoped registration context). Login, password-reset, account-edit and payment context is refused. The fill re-scans and refuses
if targets changed since the snapshot. Confirmation mode freshly authorizes before and after the blocking dialog; one attempt never submits the form. Top-frame only. Production supports public HTTPS. Root debug accepts only loopback HTTP. Exclusions and overrides do not extend to subdomains or non-default ports.

## Fixture
In-memory salted scrypt accounts, 30-minute account/session expiry, HttpOnly SameSite=Lax session cookie, Host/Origin checks,
8192-byte URL-encoded bodies, no logging. The welcome page proves **fixture authentication only** – not that a password
manager saved or refilled anything. Record manager observations separately and manually.

The separately deployed managed HTTPS fixture is described in `probe/HTTPS.md`. It uses short-lived sealed browser-local account cookies, not the loopback server's memory store. Its HTTP smoke test does not prove Safari or password-manager integration.

## Registration demo

Build the 107-case catalog into a new, isolated directory with `node scripts/build-registration-demo.mjs NEW_OUTPUT_DIRECTORY`.
It provides searchable categories and individual form pages from the registration corpus. Observed, derived and synthetic cases are labelled separately.
The pages never submit or save field values and do not embed the extension's analyzer. Origin, candidate-value and scan-time mutation cases are labelled with their extra test requirements; viewing them does not reproduce those conditions.
Use a Tailscale-only static preview for browsing. Native extension checks require a Safari-permitted HTTPS origin; an HTTP Tailscale IP preview is not an extension test.

The permanent HTTPS demo also accepts `/1` through `/107` in manifest/list order, without redirects. Build it with `node scripts/build-registration-demo.mjs NEW_OUTPUT_DIRECTORY --numbered-navigation` so list and previous/next links use numbered URLs. Existing `/cases/<id>.html` URLs remain available. Omit the flag for a standalone static preview with file-based links. Check its worker locally with `node scripts/deploy-registration-demo.mjs SITE_DIRECTORY NEW_REPORT_DIRECTORY check`. The explicit `deploy` operation updates the two existing managed demo workers using configured Cloudflare credentials, backing up both workers and journaling each upload; inspect that journal instead of replaying an uncertain upload.

## Limitations
- jsdom tests do not prove Safari dialog presentation, visibility or password-manager integration. Earlier panel screenshots are historical, not evidence for the standard-confirmation build. See the device matrix and `artifacts/standard-confirm-20261016/progress.md` for current native results.
- The product stores site preferences in the local App Group; generated names/passwords and page values are not persisted. Safari controls static bootstrap loading. Excluded/denied pages and unavailable or invalid settings must perform no form analysis, proposal, generation or filling. Guard code may still load. Exclusion removal requires a new page; it does not resume stopped documents or grant Safari access.
- `popup.js` uses the `browser.*` namespace; bundled resource fetches use only `browser.runtime.getURL`. No CDN or remote address lookup is used.
- Visibility checks read declared styles: `display`, `visibility`, `hidden`, `opacity: 0`, `content-visibility: hidden`, clipped or off-screen positions and closed `<details>`. Concealed headings, buttons and payment fields still count against a form.
- Passwords require the `new-password` token or a registration-context-bound single field/clear confirmation pair. Current-password labels and visible card autocomplete fields veto the form. Password entry remains opt-in.
- Password generation intersects the new-password and confirmation fields' `minlength`/`maxlength`, supported ASCII `pattern` rules, Safari `passwordrules`, and recognized adjacent hints. It adjusts the configured length within 8–128 characters and compatible character sets before confirmation; stored settings are unchanged. Known required classes take precedence for this attempt. Unknown patterns use configured defaults and are still checked before writing. Contradictory, unsupported passwordrules, or deterministic one-character alphabets skip only the password pair. One generated value is shared by both fields; displayed candidates are never truncated or replaced.
- Supported patterns are a single ASCII character class, `\\d`, `\\w`, or dot with a simple repetition and optional positive character/length lookaheads. General regex inversion, alternation, backreferences and Unicode-set operations are not attempted. Passwordrules support allowed/required classes or custom ASCII sets, minimum/maximum length and maximum consecutive repeats. Parsing and generation attempts are bounded.
- Pattern constraints are checked with the HTML-compatible RegExp `v` flag. Older Safari versions without that flag conservatively skip fields containing `pattern`; legacy-device compatibility still needs UI verification.
- Multistep: the hidden step is skipped; the user rescans after advancing (no state carryover). Because the signal is form-level, a
  visible step lacking password inputs still scans as long as the form holds a new-password field.
- Loopback HTTP may not be offered save/refill by the manager; that is a result to record, not a bug to bypass.

## Physical-device LAN probe

The iOS device's localhost does not refer to the Mac. An optional token-gated HTTP proxy can serve the same disposable fixture on one explicitly selected private IPv4 interface. It stops after 30 minutes. Use only synthetic credentials; this is not a production HTTPS compatibility test.

```sh
bun run serve
```

In a second terminal, substitute the Mac's actual assigned private IPv4 address:

```sh
node scripts/lan-extension.mjs --address 192.168.1.115 --port 8770
node scripts/lan-probe.mjs --address 192.168.1.115 --port 8770
```

The first command creates a separate extension copy under ignored `artifacts/` restricted to the selected LAN host and port, preserving the loopback source. Package that generated folder for physical devices. The second command prints a per-run entry URL; open that URL on each device to establish the temporary gate cookie. The address is specific to this verification host and must be replaced if its interface changes. Do not ship this generated LAN profile.

For the currently generated Apple projects, build with Xcode scheme `iFakerXProbe (macOS)` or `iFakerXProbe (iOS)`. These old artifacts are historical only. New builds require iOS/iPadOS16.4 or later; iPhone7/iPadAir2 are excluded. The signed LAN variant uses `iFakerXLanProbe (iOS)`. App icons are intentionally absent from this disposable probe; the packager reports icon warnings.

When generating a new LAN profile directory, create a fresh packager project with `--copy-resources`. Rebuilding an existing project may retain its previous profile's resource paths. Verify the built extension resources and all address-shard hashes before installation; the currently verified paths are recorded in the device matrix.

## Data sources

| Data | Source and bundled content | Provenance |
| --- | --- | --- |
| Names | User-supplied fictional-name files: `given_names.csv`, `surnames.csv`, `ifakerx_surnames.json`. Selected pools: 5,000 surnames, 5,000 male names, 5,000 female names and 1,000 neutral names. | Originals: `data/names/source/`. Counts, normalization and SHA-256: `data/names/metadata.json`. No separate data license was supplied; fictional names can coincidentally match real people. See [name data](docs/name-data-research.md). |
| Postal codes and addresses | [Japan Post's nationwide UTF-8 postal-code data](https://www.post.japanpost.jp/service/search/zipcode/download/utf-zip.html). Bundled as 115,909 filtered rows across 47 prefectures, keeping postal code, prefecture, city and town together. These are real localities, not guaranteed fictional addresses; house numbers are not generated. | Source, processing, [redistribution terms](https://www.post.japanpost.jp/service/search/zipcode/download/utf-readme.html) and hashes: `extension/data/index.json`. See [address data](docs/address-data.md). |
| Optional telephone numbers | [MIC telecommunications number allocation data](https://www.soumu.go.jp/main_sosiki/joho_tsusin/top/tel_number/number_shitei.html), limited to explicitly unassigned 070 prefixes. The bundled snapshot has 32 prefixes, with an index reference date of 2026-12-01; it expires 90 days after that date. | Sources, hashes and expiry: `data/phones/metadata.json`. Unassigned does not mean permanently reserved or guaranteed unused. Expired, future-dated or unverifiable data stops telephone input. See [phone data](docs/phone-data.md). |

Birthdays and passwords use local generation rules, not external personal records. Birthday dates use the demo range described above. All dictionaries are bundled; filling a form does not contact the data providers. Data refresh is a developer operation, shipped through app updates.

### Regenerate and verify

```sh
bun run build:names
bun run test:names
python3 scripts/prepare-postal-data.py
node scripts/bundle-addresses.mjs
bun run test:data
bun run update:phones
bun run test:phones
bun run build
```

Postal preparation downloads the official archive only when the local cache is absent. Telephone refresh explicitly retrieves the official allocation snapshot and fails rather than extending an unverified expiry. Source paths and processing details are documented in the linked data notes.

## Address and registration evidence

`python3 scripts/prepare-postal-data.py` prepares the official Japan Post source (downloading only when the archive is absent). Then `node scripts/bundle-addresses.mjs` creates the bundled 47 plain-JSON prefecture shards. The extension can fill coherent postal/prefecture/city/town fields, never house numbers or billing/shipping. Initial data is bundled and replaced with app updates. See [data strategy](docs/address-data.md) and [device verification matrix](docs/device-verification.md).

The [registration corpus](docs/registration-patterns.md) contains 107 local scenarios. The original 100 field/safety cases remain, with the card-form expectation tightened to refusal; six separately observed semantic reproductions cover additional registration structures, and one more covers a label. MUJI's email-only stage intentionally returns `nothing-to-fill`. These are not live-site compatibility claims.

Node tests cover the extension, fixture, corpus and LAN boundary; Python tests cover postal-code preservation and special town labels. Neither proves password-manager saving or refill. Safari required manual extension activation; biometric and unresponsive manager menus may need user interaction. Do not weaken browser protections to automate them.

## Beta preparation

See [TestFlight readiness](docs/testflight-readiness.md), `release/config.json` and `scripts/release/` for the permission-scoped HTTPS Release packaging path (version 1.0.0, build 12; minimum iOS/iPadOS16.4). It excludes the LAN debug profile and development tooling and does not upload or invite testers. App Store Connect identity/metadata, final native verification and publisher declarations remain separate gates.

## Development keyboard

The explicit `debug-hme` keyboard build embeds `jp.qleap.ifakerx.Keyboard` in the main app. Prepare with `prepareHmeDevelopment`, then use `scripts/release/keyboard-development.mjs build <prepared> <output> <three-profile-signing.json> <device-UDID> [absolute-DerivedData-path]` and `install <output>`. Normal archive/export rejects this extra extension.

Add iFakerX in Settings → General → Keyboard → Keyboards. Full Access is not required. Tap a value to fill one field: name and coherent address come from the canonical bundled data; email uses the app's selected anonymous address and stops if it is unavailable or changed. Secure fields and apps that prohibit custom keyboards are unsupported. The Safari whitelist cannot be applied to keyboard input because the keyboard does not receive the website's host.

Focused checks: `node --test scripts/keyboard-*.test.mjs` and `python3 -m unittest discover -s scripts -p test_main_keyboard_device.py`. The real-writer Swift contract must run on a Mac; a missing Swift compiler is not a native pass. The physical acceptance runner is under `experimental/keyboard-device-tests`; it retains boolean results, not aliases or screenshots.
