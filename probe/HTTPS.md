# Managed HTTPS fixture

The isolated Worker is test-only. Never enter personal information or reused passwords. It is not an account service and must not be used for product authentication.

- Native forms use POST and 303 redirects, `username`/`new-password`/`current-password`. A human must check the synthetic-data box and submit. The extension never submits.
- Names, addresses and telephone values are discarded. A randomly salted PBKDF2-SHA256 hash (50,000 iterations, synthetic high-entropy credentials only) and username are AES-GCM sealed into a browser-local account cookie. HKDF separates account/auth/access purposes; a new 96-bit nonce is generated for each seal. No plaintext password is persisted or echoed.
- Secure HttpOnly SameSite=Strict host-only cookies expire after 30 minutes, checked server-side. Logout removes auth, not the account. Login does not extend expiry. Re-entering the gate changes the access context. Signup replaces this browser's previous account.
- No shared database, KV, Durable Object, R2, analytics or remote assets. This does not test cross-device account lookup. Replayed captured cookies remain valid until their absolute expiry: there is no server-side revocation, one-time gate guarantee or distributed rate limiter.
- The high-entropy entry URL is sensitive and kept in a mode0600 local file. It immediately redirects to a clean URL. Worker observability/Logpush are disabled; provider infrastructure may still retain request metadata. Do not publish the entry token or claim zero provider logs.
- Requests require exact HTTPS Origin and access-bound CSRF. Referrer-Policy is `same-origin`, not `no-referrer`, to preserve the native form POST Origin. Bodies are measured while streaming and limited to8192 bytes before password hashing.
- Worker service expires after24 hours even if left enabled. No existing routes or services are modified. Local deployment journal records intent before upload; an uncertain outcome must be inspected rather than automatically redeployed.

## Create

Use existing `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` environment variables. Never put their values in arguments or source. Creation is an external write and requires explicit user authorization.

```sh
node --test tests/https-fixture.test.js tests/https-deploy.test.js
node scripts/deploy-https-fixture.mjs --create artifacts/https-fixture-NEW
```

The script reports only nonsecret metadata and writes `entry-url.txt` privately. It does not retry uploads, upgrade a plan, create paid storage or change credentials. Keep the report and source hash for the native verification record. A fresh creation generates fresh secrets; do not create duplicates to resolve an unknown network result.

## Coverage and gates

`/signup`, `/login`, `/welcome`, `/logout`, and `/frame` are provided. Dynamic/multistep cases remain in the local corpus, not this minimal deployed fixture. A second isolated Worker is needed for sibling-host/cross-origin-frame native cases. workers.dev does not provide an arbitrary alternate TLS port; the different-port loading contract remains unverified here. Do not add a custom domain or change TLS trust to force that test.

Node tests prove request/cookie logic only. Actual Worker resource limits, native Safari Origin, permission/document lifecycle, layout and Apple/1Password saving/refill require separate observation. A successful HTTP login is not password-manager proof. Compare empty login → manager-specific refill → separate successful submission and retain screenshots without revealing the password.

Official API references: [multipart metadata](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/), [upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [workers.dev enablement](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/subdomain/methods/create/), [Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/).
