# Docker Hub texts

Texts for the repository page on Docker Hub (hub.docker.com → `madcoda9000/keeport`). Docker Hub does not take them
from GitHub: paste them by hand after a release that changes the quick start, the tags or the description.

- **Short description** (General → Short description, at most 100 characters): the line below.
- **Overview** (General → Repository overview, Markdown): everything under "Overview" below, without that heading.

Update the version in the quick start (`v1.0.1`) with every release, like the README.

## Short description

Self-hosted web vault and WebDAV sync server for KeePass files, decrypted only in your browser.

## Overview

**Self-hosted web vault and WebDAV sync server for KeePass (KDBX) files.** Keep your vaults on your own NAS or server, open them in the browser, and sync them to KeePass apps (KeePass2Android, KeePassium, KeePassXC, Strongbox …) over WebDAV. Vaults are decrypted only in the browser or app — the server never sees a master password.

- Web vault with folders, tags, history, templates, TOTP codes, password generator, security report and import from other password managers
- Admin console (on its own port, HTTPS): users, permissions, app passwords per device, two-factor sign-in with passkeys, audit log, encrypted daily backups with restore
- Browser extension **KeePort Connect** for Chrome, Edge, Brave and Firefox
- English, German and French

### Quick start

```bash
mkdir keeport && cd keeport
curl -fsSLO https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/.env.example -o .env
docker compose up -d
docker compose logs keeport | grep -i "setup token"
```

Open `https://<server>:8081/admin`, enter the setup token and create the administrator. KeePort needs the admin port (`KeePort__AdminPorts__0`) — `docker-compose.yml` sets it.

### Tags

`1.0.1` (exact), `1.0` (newest patch), `1` (newest compatible 1.x), `latest`. Images for `linux/amd64` and `linux/arm64`, with signed build provenance. The same images are on `ghcr.io/madcoda9000/keeport`.

### Links

- Source, README and releases: https://github.com/madcoda9000/KeePort
- Deployment guide (Synology, QNAP, Linux, reverse proxies, backups): https://github.com/madcoda9000/KeePort/blob/main/docs/DEPLOYMENT.md
- User manual: https://github.com/madcoda9000/KeePort/wiki
- Security: https://github.com/madcoda9000/KeePort/blob/main/SECURITY.md

MIT licence.
