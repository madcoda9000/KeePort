# Security review before KeePort 1.0

This report describes the security review of KeePort done before version 1.0: what was looked at, what was found and what happened to each finding. It is published so that anyone running KeePort can judge it for themselves.

| | |
|---|---|
| **Reviewed version** | 0.35.0 (commit `05b5ff1`, 2026-12-08) |
| **Fixes released in** | 0.35.1, 0.35.2 and 0.35.3 (all 2026-12-08) |
| **Kind of review** | Internal, AI-assisted review of the whole source code by the maintainer. It is **not** an independent audit or penetration test. |
| **Result** | No critical or high-severity findings. 8 medium and 25 low findings: all medium and 24 low findings are fixed; one low finding and some minor notes are accepted, with the reasons below. |

## Scope

Everything in this repository that ships to users:

- **Server** (ASP.NET Core, SQLite): sign-in, sessions, two-factor sign-in, passkeys, account e-mails, the REST API of the web vault and the admin console, WebDAV, secret links, outgoing requests (website icons, update check, e-mail), the audit log and container log, encrypted backups (`.kpbak`) and restore.
- **Web vault and admin console** (React): handling of vault data in the browser, content security policy and other headers, storage in the browser, auto-lock, imports and exports.
- **Browser extension** *KeePort Connect* (Manifest V3, Chrome and Firefox): permissions, messages between its parts, which site gets which login, where keys are kept.
- **Operation**: `Dockerfile`, `docker-compose.yml`, the update script `scripts/keeport-update.sh` and the release workflow in `.github/workflows`.
- **Dependencies**: NuGet and npm packages.

Out of scope, as in [SECURITY.md](../SECURITY.md): attackers who already control the host, the container or the `/data` folder; KeePass apps and the KDBX format; the security of the reverse proxy and the host.

## Method

The review was done by the maintainer with an AI coding assistant (Claude by Anthropic). The assistant read the code area by area, in five parts reviewed separately; the maintainer decided what to fix and how. The code was read with the question what three kinds of attacker could do:

1. someone on the internet without an account,
2. a signed-in user with few rights (one vault, read-only, an app password),
3. someone who has a single piece of data: a share link's ID, a leaked password, a session left open in a browser, a backup file.

Administrators of the admin console are trusted, but not with more than the console offers: an administrator should not be able to read files of the container or the host, for example.

Every finding was checked again against the exact code path before it was counted; possible findings that turned out not to apply are not listed. AI review can miss problems like any other review, which is one more reason this report does not replace an independent audit. Each fix comes with an automated test where possible: 252 server tests, 81 browser-code tests and 36 browser checks, including an update check that starts the published images of 0.28.0, 0.31.1, 0.33.0 and 0.34.0, fills them with data and updates them to the new version, restoring their backups as well.

Dependencies were checked with `dotnet list package --vulnerable --include-transitive` and `npm audit` against the lock files of all npm projects: **no known vulnerabilities** at the time of the review.

## Severity

| Severity | Meaning |
|---|---|
| Critical | Anyone on the internet can read vault data or take over accounts. |
| High | An attacker with little access gets vault data, another account or control of the server. |
| Medium | A real attack with a precondition (a leaked password, an open session, an administrator account, a particular setup), or a denial of service by a signed-in user. |
| Low | Limited impact, a hard-to-meet precondition, or defense in depth. |

## Findings

### Medium

| ID | Finding | Fixed in |
|---|---|---|
| M1 | **The admin console could be on the web vault's port.** Started without `docker-compose.yml` (plain `docker run`, container templates) and without an admin port, the admin console, its sign-in and the first-run setup answered on the web vault's port, which is usually published through a reverse proxy. KeePort now refuses to start without an admin port and says how to set it. | 0.35.1 |
| M2 | **Second-factor codes could be guessed with a known password.** Every new sign-in gave five new attempts, and the request limit counted each IPv6 address separately, which a client can change within its network. Wrong codes are now counted per account (10 per 15 minutes), attempts are counted before the code is checked, and IPv6 clients share a limit per /64 network. | 0.35.1 |
| M3 | **A session alone could take over the account.** Changing the e-mail address needed no password, so someone at a browser left open could move the account to their mailbox and reset the password. A new address now needs the current password. | 0.35.1 |
| M4 | **`KEEPORT_TRUSTED_PROXIES=gateway` trusts more than the proxy.** Depending on the Docker setup, other connections that reach the container through the gateway (IPv6 via Docker's proxy, the host itself) may set their own address. The documentation now explains this and recommends publishing the web vault's port on `127.0.0.1` when the proxy runs on the same host; the per-account limit of M2 removes the main gain. | 0.35.1 (documentation) |
| M5 | **A crafted backup could reach files in the container.** A restore trusted the file names in the backup's database. An administrator (with the account password) could restore a backup that names files outside the vault folder, adds SQL triggers or foreign data-protection keys. Backups are now checked before use, and paths built from the database must stay in their folder. | 0.35.3 |
| M6 | **Backup runs left an unencrypted copy in the backup folder.** The database, the data-protection keys and the admin certificate were copied there before encryption, and the copy stayed after an interrupted run. The backup folder is often synced elsewhere. The copy is now made inside `/data`, readable only by KeePort. | 0.35.3 |
| M7 | **The update script's data copies were readable by every user of the host.** They hold the whole data folder unencrypted and are never deleted. They are now readable only by root, and the script reminds you to delete old ones. | 0.35.3 |
| M8 | **A user with write access could fill the disk.** Every outdated save was kept as a conflict copy of up to 200 MB, without a limit. At most 10 conflict copies are now kept per vault, and saves from the web vault count towards the request limit. | 0.35.2 |

### Low

| ID | Finding | Status |
|---|---|---|
| L-A1 | The limits for password-reset and confirmation e-mails did not work, because each new link removed the previous one from the count. | Fixed in 0.35.1 |
| L-A2 | Failed sign-ins answered faster for unknown usernames (web vault, admin console, WebDAV). | Fixed in 0.35.1 |
| L-A3 | Changing your own password did not sign out other browsers. | Fixed in 0.35.1 |
| L-A4 | Disabling an account or changing its role kept its sessions; they worked again after enabling it. | Fixed in 0.35.1 |
| L-A5 | A session used regularly never ended. It now ends after 7 days at most. | Fixed in 0.35.1 |
| L-A6 | Requests without a file (including the sign-in) could be 200 MB. They are now limited to 1 MiB. | Fixed in 0.35.1 |
| L-A7 | An invitation sent again to an account with an authenticator app did not need its code, unlike a password reset. | Fixed in 0.35.1 |
| L-W1 | A vault restored from the recycle bin could get the same name as a newer one, and WebDAV then found either of them. | Fixed in 0.35.2 |
| L-W2 | WebDAV answered differently for vaults without read access and for names that do not exist, so app passwords could probe vault names. | Fixed in 0.35.2 |
| L-W3 | Temporary WebDAV uploads of revoked app passwords were never removed. | Fixed in 0.35.2 |
| L-S1 | Knowing a secret link's ID (for example from a proxy's access log) was enough to lock it with wrong attempts, to trigger code e-mails and to see the sender's name. The whole link is now needed. | Fixed in 0.35.2 |
| L-S2 | Deleted content (sent e-mails with links and codes) could remain in free pages of the database and therefore in backups. | Fixed in 0.35.2 |
| L-S3 | A stolen admin session could send the stored SMTP password to another server with "Send test e-mail". The password must now be entered again when the server changes. | Fixed in 0.35.2 |
| L-S4 | Downloading a website icon and the update check had no time limit for the body of the answer. | Fixed in 0.35.2 |
| L-F1 | Vault files and API answers could be stored in the browser's disk cache. | Fixed in 0.35.2 |
| L-F2 | The key of a secret link stayed in the address bar and the browser history. | Fixed in 0.35.2 |
| L-F3 | The web vault only locked in a background tab, never while the tab was in front. | Fixed in 0.35.2 |
| L-F4 | The browser extension fills logins on a sibling subdomain (same registrable domain) without asking. | Accepted for now, see below |
| L-F5 | The CSV export of the restore preview did not protect cells against spreadsheet formulas. | Fixed in 0.35.2 |
| L-B1 | A foreign backup could ask for a key derivation of 1 GiB and 20 passes, enough to stall a small NAS. The limit is now 256 MiB and 10 passes. | Fixed in 0.35.3 |
| L-B2 | Unpacking a backup had no limit on size or number of files. | Fixed in 0.35.3 |
| L-B3 | The update script used the target version unchecked in a shell command. | Fixed in 0.35.3 |
| L-B4 | The program files in the container belonged to the user KeePort runs as; Linux capabilities were not dropped. | Fixed in 0.35.3 |
| L-B5 | Files restored from a backup (including the admin certificate's private key) were readable by every user of the host. | Fixed in 0.35.3 |
| L-B6 | A complete restore interrupted while swapping the data left an empty data folder. The next start now puts the previous state back. | Fixed in 0.35.3 |

### Accepted

These were found and deliberately not changed. Each is a documented trade-off or has a small impact; they are reviewed again for later versions.

| Finding | Why it stays |
|---|---|
| **L-F4** Filling on a sibling subdomain without asking | The extension never fills without a click, matches only the same registrable domain (with the public suffix list, so `*.github.io` pages are kept apart) and asks before filling an `https` login on an `http` page. A question for every sibling subdomain is planned with the next extension release. |
| Large WebDAV uploads are held in memory | Needs write access to a vault and is bounded by the request limits and the upload size of 200 MB. |
| E-mails per secret link are not limited | Only the owner of a share can send it, the content is fixed, and the sending is in the audit log. |
| `If-Match: *` skips the conflict check | Part of WebDAV; KeePass apps send real ETags. |
| Vault names are not Unicode-normalized | Only administrators name vaults; the risk is confusion, not access. |
| The backup key ID uses a fixed salt | Guessing the passphrase from the ID costs as much as from the backup itself (Argon2id). It lets KeePort tell which backups a passphrase opens without trying each file. |
| Confirming a restore needs the password, not the second factor | Only administrators can restore, they are signed in with their second factor, and the current state is backed up first. |
| The update script uses the `alpine` image without a fixed digest | Only for copying the data of a Docker volume; the script runs on the administrator's own host. |
| "Send link by e-mail" lets the server see the link key | Documented; this way requires a recipient password, which never reaches the server. |
| The extension keeps the app password in the browser's extension storage | Documented in the extension's privacy policy; vault keys stay in memory only and are cleared when the vault locks. |

## What was found sound

- **Passwords and sessions:** passwords hashed with Argon2id; session tokens of 256 bits, stored only as a hash, separate for the web vault and the admin console; a new token at every sign-in; CSRF tokens on every change.
- **Two-factor sign-in:** TOTP with protection against reusing a code; recovery codes used once; passkeys bound to the stored relying-party ID; e-mail codes valid 10 minutes and used once.
- **Access to vaults:** every admin route checks the role; every access to a vault checks the permission on that vault; SQL is parameterized throughout; WebDAV never builds a file path from what a client sends.
- **Secret links:** AES-256-GCM with a fresh key and nonce per link, keys derived with HKDF and Argon2id, the link key only in the part of the URL after `#`; one-time use and expiry enforced on the server.
- **Outgoing requests:** website icons are fetched only from public addresses, checked after DNS resolution and on every redirect.
- **E-mail:** every value in templates is encoded; links are built from the configured address, never from the request's `Host` header.
- **Backup format:** AES-256-GCM in blocks bound to their position and to the file header, so changed, removed, reordered or cut-off blocks are detected; the archive contains only regular files from a fixed list, each checked against a SHA-256 in the table of contents.
- **Web pages:** no HTML from vault data is ever rendered; a strict Content-Security-Policy without `unsafe-eval`; framing forbidden; no referrer sent; no secrets in browser storage.
- **Browser extension:** no content scripts, no messages from web pages, host access only for the KeePort server.
- **Release:** every GitHub Action pinned by commit hash, minimal permissions per job, signed build provenance for every image.

## Reporting

Please report security problems privately as described in [SECURITY.md](../SECURITY.md).
