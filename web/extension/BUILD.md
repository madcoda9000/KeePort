# Building KeePort Connect from source

This archive holds the source code of the KeePort Connect browser extension: `web/extension` and the code it shares
with the KeePort web vault in `web/shared`. The project lives at https://github.com/madcoda9000/KeePort; each release
tag (`v<version>`) contains exactly these files.

## Requirements

- Linux or macOS (the release packages are built on Ubuntu 24.04)
- Node.js 26 (LTS) with npm 11
- `zip` (Info-ZIP), for the packed `.zip` files

No other tools and no network access besides the npm registry for `npm ci`.

## Build

```sh
cd web/extension
npm ci          # installs the exact versions from package-lock.json
npm run build   # type check (tsc), Vite build, then scripts/package.mjs
```

Results:

| Path | What |
|---|---|
| `dist/firefox/` | the Firefox extension, unpacked |
| `dist/keeport-connect-firefox-<version>.zip` | the same, packed as uploaded to addons.mozilla.org |
| `dist/chromium/`, `dist/keeport-connect-chromium-<version>.zip` | the package for Chrome, Edge and other Chromium browsers |

The build is reproducible: file names, contents, order, times and permissions do not depend on the machine, so the
packed ZIP is byte-identical to the one uploaded. To compare:

```sh
sha256sum dist/keeport-connect-firefox-<version>.zip
# or, file by file:
mkdir /tmp/uploaded && unzip -q keeport-connect-firefox-<version>.zip -d /tmp/uploaded
diff -r /tmp/uploaded dist/firefox
```

## What is in the package

- `background.js`, `popup.html`, `options.html` and `assets/`: the extension, built by Vite from `src/` (TypeScript and
  React). The code is bundled and minified, not obfuscated; there are no source maps.
- Argon2 from the npm package `argon2-browser` 1.18.0, used to derive the key of KDBX 4 vaults. It is WebAssembly,
  embedded by that package as base64 in its JavaScript and therefore part of `assets/vault-host-*.js`; that is why the
  manifest allows `wasm-unsafe-eval`.
- `manifest.json`: written by `scripts/package.mjs`.
- Fonts and icons are part of the package; the extension loads no code or other files from the internet.

Third-party code comes only from npm, at the versions pinned in `package-lock.json`.
