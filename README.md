<div align="center">

# 🔐 KeePort

**Your KeePass vaults, self-hosted. Open them in the browser, sync them to your phone, share them with your family or team — without the server ever seeing a single password.**

[![Release](https://img.shields.io/github/v/release/madcoda9000/KeePort?include_prereleases&label=release&color=2ea44f)](https://github.com/madcoda9000/KeePort/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![.NET 10](https://img.shields.io/badge/.NET-10.0-512BD4?logo=dotnet&logoColor=white)](https://dotnet.microsoft.com/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Docker image](https://img.shields.io/docker/v/madcoda9000/keeport?sort=semver&label=image&logo=docker&logoColor=white&color=2496ED)](#-quickstart)
[![KDBX 3.1 / 4](https://img.shields.io/badge/KDBX-3.1%20%2F%204-6c757d)](#-compatibility)

[Quickstart](#-quickstart) · [Features](#-features) · [Screenshots](#-screenshots) · [How it works](#-how-it-works) · [📖 User manual](https://github.com/madcoda9000/KeePort/wiki) · [Deployment guide](docs/DEPLOYMENT.md) · [Changelog](CHANGELOG.md)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-entries-dark.webp">
  <img src="docs/images/vault-entries-light.webp" alt="KeePort web vault with the unlocked family.kdbx: folder tree, tags, security report and entries with copy buttons" width="100%">
</picture>

</div>

> [!NOTE]
> **KeePort 1.0** (`v1.0.1`) is stable: settings, data folder, WebDAV addresses and backups stay compatible across all `1.x` releases ([what is promised](docs/DEPLOYMENT.md#versions-and-going-back)). Set a backup passphrase so KeePort backs up your data every day, and keep copies of the backups on another device.
>
> The **[user manual](https://github.com/madcoda9000/KeePort/wiki)** in the wiki explains every page of the admin console and the web vault step by step.

---

## ✨ Why KeePort?

KeePass files are great: open format, strong encryption, dozens of apps. Keeping them in sync across browser, phone and several people is not.

Generic cloud drives and plain WebDAV shares (like Nextcloud) treat `.kdbx` files as dumb blobs — if two devices save at the same time, one overwrites the other silently. Older browser clients like KeeWeb lack multi-user permissions, server-side version history and modern KDBX 4 / TOTP workflows. KeePort closes that gap:

- **One place for your `.kdbx` files** on your own NAS or server — without the overhead of a full cloud suite.
- **A modern web vault** that opens them in any browser — decryption happens on your device only.
- **Conflict-safe WebDAV sync** with ETag checks, automatic conflict copies and 30-day version history.
- **Granular sharing** — give family members or teammates `read` or `read-write` access per vault, with separate per-device app passwords.

## 🚀 Features

### 🧠 Web Vault & Daily Workflow
| | |
|---|---|
| **Zero-knowledge vault** | Unlock, search, edit and save KDBX 3.1 / 4.x files (Argon2id, key files, attachments up to 10 MiB) in the browser — secrets never leave your device. |
| **Fast daily use** | One-click copy for users, passwords and live TOTP codes, auto-clearing clipboard, password/passphrase generator, custom columns and keyboard shortcuts (`/` to search, `Ctrl+K` command palette). |
| **Rich entry details** | Full folder tree, recycle bin, tags, entry history with restore, KeePass2Android templates (cards, IDs), custom protected fields, expiry reminders and stored website icons. |
| **Security report** | Client-side audit for weak, reused, old and expired passwords, plus an opt-in k-anonymity check against Have I Been Pwned. |
| **Browser-side import/export** | Migrate from Bitwarden, 1Password, Apple Passwords, Chrome, Edge, Brave, Firefox, KeePassXC, Proton Pass or custom CSVs with duplicate detection — parsed locally in your browser. |

### 📱 Sync, Sharing & Mobile
| | |
|---|---|
| **WebDAV for mobile apps** | Native sync with KeePass2Android and KeePassium, including transactional saves and merging. |
| **Per-vault permissions** | Assign `read` or `read-write` access per user and vault across the web vault, API and WebDAV, with revocable per-device WebDAV app passwords. |
| **Conflict-safe saves** | ETag and revision checks prevent silent overwrites; conflicting edits are preserved as admin-only conflict copies alongside 30 server-side vault snapshots. |
| **Encrypted secret links** | Share single entries externally via browser-encrypted, time- and view-limited links (optional password or e-mail PIN) — disabled until allowed per user and vault by an admin. |
| **Browser extension** | *KeePort Connect* for Chrome, Edge, Brave and Firefox fills, copies, saves and edits logins and TOTP codes on the matching site — also in embedded login frames and with keyboard shortcuts — decrypting vaults only inside the extension ([Chrome Web Store](https://chromewebstore.google.com/detail/keeport-connect/ffjhbcoajeocklbenmjalhmbjiadcikg), [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/keeport-connect/), [setup](docs/DEPLOYMENT.md#-browser-extension)). |

### 🔒 Security & Administration
| | |
|---|---|
| **Passkeys & 2FA** | Passwordless sign-in via WebAuthn passkeys, TOTP authenticator apps or e-mail codes with recovery codes; enforceable by admins. |
| **Admin console** | Dashboard for storage, sign-ins, backups and WebDAV request logs; manage users, vaults, permissions, rate limits and backups. |
| **Encrypted backups & restore** | Daily backup of all data — accounts, vaults with versions, settings, audit and WebDAV logs — into one AES-256-GCM file protected by your passphrase, checked weekly; a restore wizard shows what would be added, overwritten or removed and restores everything or just single accounts and vaults ([details](docs/DEPLOYMENT.md#-backup--restore)). |
| **Audit log & alerts** | Filterable, CSV-exportable audit trail of all admin and login events, optional SMTP notifications/invites and in-app GitHub release alerts. A readable container log with a start summary, sign-ins and changes, one line each (fail2ban-friendly). |
| **Crash-safe & self-contained** | Single Docker image with atomic writes (`temp → fsync → rename`), separate HTTPS admin port and UI in English, German and French. |

## 📸 Screenshots

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-entry-dark.webp">
        <img src="docs/images/vault-entry-light.webp" alt="Entry details with live TOTP code, decrypted only in the browser">
      </picture>
      <p align="center"><b>Entry details & TOTP</b><br><sub>Edit entries and copy one-time codes — decrypted only in your browser.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-history-dark.webp">
        <img src="docs/images/vault-history-light.webp" alt="Entry history with an earlier version opened and a restore button">
      </picture>
      <p align="center"><b>Entry history</b><br><sub>See what changed, view old values and restore any version.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-security-dark.webp">
        <img src="docs/images/vault-security-light.webp" alt="Security report with tiles for weak, reused, old, empty, expired and breached passwords">
      </picture>
      <p align="center"><b>Security report</b><br><sub>Weak, reused and old passwords at a glance — checked only in your browser.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-card-dark.webp">
        <img src="docs/images/vault-card-light.webp" alt="A KeePass2Android credit card with its template fields">
      </picture>
      <p align="center"><b>Templates & custom fields</b><br><sub>Credit cards and other KeePass2Android templates show their own fields.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/admin-dashboard-dark.webp">
        <img src="docs/images/admin-dashboard-light.webp" alt="Admin dashboard with status, sign-ins and WebDAV activity">
      </picture>
      <p align="center"><b>Admin dashboard</b><br><sub>Status, storage, sign-ins and sync activity at a glance.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/admin-vaults-dark.webp">
        <img src="docs/images/admin-vaults-light.webp" alt="Admin console listing stored vault files">
      </picture>
      <p align="center"><b>Vault files</b><br><sub>Create, upload, rename, restore and download KDBX files.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/admin-permissions-dark.webp">
        <img src="docs/images/admin-permissions-light.webp" alt="Per-user vault permissions in the admin console">
      </picture>
      <p align="center"><b>Per-vault permissions</b><br><sub>Read only or read and write, per user and vault.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/admin-webdav-logs-dark.webp">
        <img src="docs/images/admin-webdav-logs-light.webp" alt="WebDAV request log with a KeePass2Android-style save">
      </picture>
      <p align="center"><b>WebDAV logs</b><br><sub>See exactly what each KeePass app sends when syncing.</sub></p>
    </td>
  </tr>
</table>

<sub>Screenshots use fictional demo data. Light and dark versions follow your GitHub theme.</sub>

## ⚡ Quickstart

> [!TIP]
> **Running a Synology or QNAP NAS?** Follow the step-by-step guides for [Synology DSM](docs/DEPLOYMENT.md#-synology-dsm) and [QNAP](docs/DEPLOYMENT.md#-qnap-qts--quts-hero), including HTTPS with the NAS's built-in reverse proxy and backups.

**Requirements:** Docker with Compose v2, on `amd64` or `arm64` (for example a Raspberry Pi 4/5 or an ARM-based NAS).

```bash
mkdir keeport && cd keeport

# Two files of the latest release - the ready-made image is downloaded from GitHub
curl -fsSLO https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/.env.example -o .env
docker compose up -d

# One-time token for creating the first administrator
docker compose logs keeport | grep -i "setup token"
```

For the daily encrypted backups, set `KEEPORT_BACKUP_PASSPHRASE` (at least 16 characters) and `TZ` in `.env` and run `docker compose up -d` again ([details](docs/DEPLOYMENT.md#-backup--restore)).

The image is published for every release on GitHub (`ghcr.io/madcoda9000/keeport`) and [Docker Hub](https://hub.docker.com/r/madcoda9000/keeport) (`madcoda9000/keeport`), with the tags `1.0.1`, `1.0`, `1` and `latest`. To use Docker Hub, set `KEEPORT_IMAGE=docker.io/madcoda9000/keeport` in `.env`. Every image carries a signed record of the commit it was built from:

```bash
gh attestation verify oci://ghcr.io/madcoda9000/keeport:1.0.1 -R madcoda9000/KeePort
```

<details>
<summary><b>Prefer to build the image yourself?</b></summary>

```bash
git clone --branch v1.0.1 https://github.com/madcoda9000/KeePort.git
cd KeePort
cp .env.example .env
docker compose up -d --build
```
</details>

| What | Where |
|---|---|
| 🌐 Web vault | `http://<host>:8080` — use HTTPS via your reverse proxy to unlock vaults |
| 📂 WebDAV | `http://<host>:8080/webdav` |
| 🛠️ Admin console | **`https://<host>:8081/admin`** (self-signed certificate, LAN only) |

Port `8080` or `8081` already taken on your host? Set `KEEPORT_HTTP_HOST_PORT` and `KEEPORT_ADMIN_HOST_PORT` in `.env`, e.g. `8090` and `8444`, and open the admin console at `https://<host>:8444/admin` ([details](docs/DEPLOYMENT.md#ports-already-in-use)).

Open the admin console with **`https://`**. Your browser warns once about the self-signed certificate — accept it ([details](docs/DEPLOYMENT.md#the-admin-certificate-warning)). HTTPS is what lets the browser create encrypted vaults.

**First steps in the admin console:** create the administrator → create a user → create or upload a vault and grant access → create a WebDAV app password per device.

> [!CAUTION]
> The admin console listens on every network of the host by default — fine for a NAS behind your home router, but **never forward port `8081` or publish it through a reverse proxy**. On a server with a public IP (VPS), set `KEEPORT_ADMIN_BIND=127.0.0.1` in `.env` and use an SSH tunnel (`ssh -L 8081:127.0.0.1:8081 user@server`, then `https://localhost:8081/admin`) — Docker publishes ports past host firewalls such as `ufw` ([details](docs/DEPLOYMENT.md#who-can-reach-the-admin-console)).

> [!NOTE]
> Unlocking vaults in the web vault needs HTTPS (or `http://localhost`), because browsers only offer their encryption functions there. Publish the web vault through a reverse proxy with HTTPS; over plain `http://<ip>` KeePort shows a warning instead ([details](docs/DEPLOYMENT.md#-secure-connection-required)).

### Updating to a new release

```bash
cd keeport
# Replace docker-compose.yml with the one of the release you want (see the Releases page); .env stays
curl -fsSLO https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/docker-compose.yml
docker compose up -d
```

If you build it yourself: `git fetch --tags && git checkout v1.0.1 && docker compose up -d --build`.

On a NAS, the update script does all of this for you, including a backup and an automatic rollback: `sudo bash keeport/scripts/keeport-update.sh` ([details](docs/DEPLOYMENT.md#-updating)).

Your data stays in the `keeport-data` volume (or the folder set in `KEEPORT_DATA`; **Admin → Settings → Data storage** shows which). Read the [changelog](CHANGELOG.md) before updating and [make a backup](docs/DEPLOYMENT.md#-backup--restore) first (**Admin → Settings → Backups → Back up now**). NAS update steps are in the [deployment guide](docs/DEPLOYMENT.md#-updating).

## 🧩 How it works

```mermaid
flowchart LR
    subgraph Devices["Your devices"]
        B["🌐 Browser<br/>KeePort web vault<br/><i>decrypts locally</i>"]
        M["📱 KeePass apps<br/>KeePass2Android, KeePassium"]
    end

    subgraph Server["KeePort container"]
        API["ASP.NET Core<br/>REST API · WebDAV · Admin"]
        DB[("SQLite<br/>users, ACLs, metadata")]
        FS[("/data/vault<br/>encrypted .kdbx files")]
    end

    subgraph Internet["Internet — only if users opt in"]
        HIBP["Have I Been Pwned<br/>range API"]
        WEB["Websites<br/>favicons"]
    end

    B -- "encrypted KDBX + ETag" --> API
    M -- "WebDAV (Basic auth, app password)" --> API
    API --> DB
    API --> FS
    B -. "5-character hash prefix" .-> HIBP
    B -. "load website icons" .-> WEB
    API -. "Save website icon (host name only)" .-> WEB
```

- The server stores `.kdbx` files as **opaque encrypted blobs**. It never parses vault contents and never receives a master password or key file.
- Every vault has a **revision and an ETag**. A write is only accepted if it is based on the current version; otherwise the original stays untouched and the submitted file becomes a **conflict copy** for an administrator.
- WebDAV clients that do not send `If-Match` (such as KeePass2Android) are checked against the version their app password **last downloaded**, so they get the same protection.
- Website icons are **off by default**. Icons stored in the vault (for example by KeePassXC) are always shown. Users who switch on "Load website icons" let their browser fetch each site's favicon directly; the site then sees their IP address. The KeePort server never sees the URLs — except the host name of an entry for which a user clicks **Save website icon**: the server then downloads that icon once (public HTTPS sites only, never addresses in your network) and the browser stores it in the vault.
- The **breach check** against Have I Been Pwned is **off by default** and turned on per user. It uses k-anonymity: the browser sends only the first 5 characters of each password's SHA-1 hash and compares the rest locally. Neither the passwords nor the KeePort server are involved.

## 📱 Compatibility

| Client | Platform | Connection | Status |
|---|---|---|---|
| KeePort web vault | Any modern browser | Built in | ✅ Open, edit, save, delete, folders, tags, history, templates, custom fields, attachments, TOTP |
| [KeePass2Android](https://github.com/PhilippC/keepass2android) | Android | WebDAV | ✅ Save, sync and merge verified on a device |
| [KeePassium](https://keepassium.com/) | iOS / iPadOS | WebDAV | ✅ Edit and sync verified on a device |
| [KeePassXC](https://keepassxc.org/) | Desktop | File (download/upload) | ✅ KDBX files, TOTP and attachments verified with 2.7.6 |
| [KeePassDX](https://www.keepassdx.com/) | Android | WebDAV via a storage provider such as DAVx⁵ | ⚪ Expected to work, not yet verified |

Setup instructions per client are in the [deployment guide](docs/DEPLOYMENT.md#-connect-keepass-apps). If a client cannot save, **Admin → Logs → WebDAV logs** shows exactly which requests it sent.

## 🔒 Security model

Before 1.0 the whole code was reviewed for security; the [security review](docs/SECURITY-REVIEW-1.0.md) lists what was checked, what was found and how each finding was fixed.

- **Zero knowledge:** decryption, editing and re-encryption happen only in the browser or KeePass app.
- **Separate roles:** admin accounts can only use the admin console; the web vault and WebDAV require a regular user account.
- **Separate WebDAV credentials:** one app password per device, stored as an Argon2id hash and revocable at any time.
- **Hardened sessions:** `HttpOnly`/`SameSite` cookies, CSRF tokens, Argon2id password hashing and configurable per-IP rate limits for sign-in and WebDAV.
- **Two-factor sign-in:** passkeys (WebAuthn, phishing-resistant), optional or required TOTP or e-mail codes; TOTP secrets are encrypted at rest, a code works only once, recovery codes are stored as hashes.
- **Explicit proxy trust:** client addresses from `X-Forwarded-For` are only accepted from reverse proxies you list; catch-all entries are refused.
- **Admin isolation:** admin endpoints only answer on the admin port, which is served over HTTPS with a self-signed certificate created on first start.
- **Encrypted backups:** backup files are encrypted with AES-256-GCM under a key derived from your passphrase with Argon2id; the passphrase comes from the environment and is never stored by KeePort, and the file header names no users or vaults. Restoring needs the account password, keeps the signed-in administrator and backs up the current state first.
- **Privacy-aware logging:** WebDAV logs record method, path, status and headers such as `If-Match`; the audit log records who did what to which user, vault or setting — never passwords, tokens or file contents. The container log repeats these events in one line each, without e-mail addresses; the only secret in it is the one-time setup token until the first administrator exists.
- **Outside contact only on request:** website icons and the breach check are off until a user turns them on. The one automatic contact is the update check: twice a day the server asks `api.github.com` for KeePort's release list — GitHub sees the server's IP address, not the version, users or vaults — and administrators can turn it off (`KEEPORT_UPDATE_CHECK=false` turns it off for good). Icon downloads by the server reach public HTTPS sites only — addresses in your network, loopback and reserved ranges are refused, also after redirects — and can be turned off with `KEEPORT_FAVICON_DOWNLOAD=false`.
- **Browser hardening:** a strict Content-Security-Policy, copied secrets cleared from the clipboard after 30 seconds (configurable) and when the vault locks, and auto-lock after the set time without use, in the background or in front.

Use HTTPS (for example behind a reverse proxy) before exposing the web vault or WebDAV beyond your LAN. The [deployment guide](docs/DEPLOYMENT.md) covers HTTPS with the Synology and QNAP reverse proxies as well as Caddy and nginx.

## ⚙️ Configuration

Copy `.env.example` to `.env` and adjust as needed:

| Variable | Default | Purpose |
|---|---|---|
| `KEEPORT_HTTP_HOST_PORT` | `8080` | Host port of the web vault and WebDAV (e.g. `8090` on QNAP, where QTS uses 8080). |
| `KEEPORT_DATA` | `keeport-data` | Docker volume name, or a folder path for a bind mount owned by UID 1000. |
| `KEEPORT_ADMIN_BIND` | `0.0.0.0` | Host address the admin port is published on; `127.0.0.1` on a VPS. |
| `KEEPORT_ADMIN_HTTPS` | `true` | HTTPS with a self-signed certificate for the admin console; `false` if a reverse proxy does TLS. |
| `KEEPORT_ADMIN_TLS_HOSTS` | *(empty)* | Extra names/IPs for the admin certificate, e.g. `192.168.1.20, nas.local`. |
| `KEEPORT_ADMIN_HOST_PORT` | `8081` | Host port of the admin console (the container side is always `8081`). |
| `KEEPORT_COOKIE_SECURE` | `false` | Set to `true` when KeePort is served over HTTPS. |
| `KEEPORT_TRUSTED_PROXIES` | *(empty)* | `gateway` for a reverse proxy on the same host (NAS proxy, Caddy, nginx), or the proxy's IP/network, so KeePort sees each device's own address ([details](docs/DEPLOYMENT.md#-trust-your-reverse-proxy)). |
| `KEEPORT_FAVICON_DOWNLOAD` | `true` | Allow "Save website icon": the server fetches a site's icon once (public HTTPS sites only). |
| `KEEPORT_UPDATE_CHECK` | `true` | Look for new KeePort versions on GitHub twice a day and show a notice; `false` turns it off for good. |

Sign-in and WebDAV rate limits are changed at runtime in **Admin → Settings**. Everything else — NAS setup, backups, reverse proxy examples, troubleshooting — is in the [deployment guide](docs/DEPLOYMENT.md).

## 🛠️ Development

Requires the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) (pinned in `global.json`) and Node.js 22 or later; the unit tests (`node --test`) need Node.js 26.

```bash
# Backend with a local data directory (the default /data is meant for the container)
export KeePort__DataDir="$PWD/.data" KeePort__CookieSecure=false
dotnet run --project src/KeePort.Api

# Frontend dev servers
cd web/vault && npm install && npm run dev
cd web/admin && npm install && npm run dev

# Browser extension: unpacked packages in web/extension/dist/chromium and dist/firefox, plus the release ZIPs
cd web/extension && npm install && npm run build

# Serve the built frontends from the backend
./scripts/build-web.sh
dotnet run --project src/KeePort.Api

# Tests and lint
dotnet test
node --test web/vault/src/lib/*.test.mjs web/shared/*.test.mjs web/shared/kdbx/*.test.mjs web/shared/i18n/*.test.mjs web/extension/src/lib/*.test.mjs
(cd web/vault && npm run lint) && (cd web/admin && npm run lint) && (cd web/extension && npm run lint)
```

The web vault is served at `/`, the admin console at `/admin` and WebDAV at `/webdav`.

```text
src/KeePort.Api           ASP.NET Core backend: REST API, WebDAV, SQLite data layer
web/vault                 React + TypeScript web vault (shadcn/ui)
web/admin                 React + TypeScript admin console (shadcn/ui)
web/extension             KeePort Connect browser extension (Chromium and Firefox, Manifest V3)
web/shared                Shared components, translations and KDBX helpers
tests/KeePort.Api.Tests   xUnit integration tests
scripts/                  build-web.sh, keeport-update.sh (NAS update with backup and rollback)
docs/                     Deployment guide and images
```

## 🗺️ Roadmap

- **Browser extension, next steps** — offering to save a login automatically after a form is submitted.

Ideas and bug reports are welcome in the [issue tracker](https://github.com/madcoda9000/KeePort/issues); how to help with code and translations is described in [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## 📄 License

KeePort is released under the [MIT License](LICENSE). It includes the EFF Large Wordlist (CC BY 3.0, Electronic Frontier Foundation) and a list of common passwords from SecLists (MIT); see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
