# yohaku filming demo

Fictional Japanese reading-notes registration page for the iFakerX promotional video. All controls start blank. The page has no dummy-fill implementation: the real Safari extension must supply the confirmation and values during recording.

## Private preview

Run from the repository root:

```sh
HOST=100.119.207.36 PORT=8789 node probe/filming-server.js
```

Preview: <http://100.119.207.36:8789/> (Tailscale only). The server exposes only its three page assets and accepts only exact GET/HEAD routes. It rejects query strings and write methods without logging or storing form contents. The form also blocks submission through CSP and its submit handler.

## Checks

```sh
node --test tests/filming-site.test.js tests/filming-server.test.js
```

The jsdom integration test exercises the actual `extension/src/analyzer.ts`: name, postal code, prefecture, city, town, username, and password. This is not a real Safari extension test.

Responsive browser previews and lossless WebP manifests are in `artifacts/filming-site/`. Recording will use iPhone Simulator. Before recording, serve this page over trusted HTTPS for the permission-scoped release extension and verify genuine Safari confirmation/filling; the HTTP preview alone does not establish that behavior.
