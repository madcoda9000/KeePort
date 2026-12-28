<div align="center">

# 🚀 KeePort Deployment Guide

**From zero to synced KeePass vaults on your Synology, QNAP or Linux server.**

[Synology](#-synology-dsm) · [QNAP](#-qnap-qts--quts-hero) · [Linux server](#-linux-server-caddy--nginx) · [Trusted proxies](#-trust-your-reverse-proxy) · [HTTPS required](#-secure-connection-required) · [First steps](#-first-steps-in-the-admin-console) · [KeePass apps](#-connect-keepass-apps) · [Updates](#-updating) · [Backups](#-backup--restore) · [Troubleshooting](#-troubleshooting)

</div>

---

## 🧭 Choose your path

| You run… | Follow | Effort |
|---|---|---|
| 🟦 **Synology NAS** with DSM 7.2 or later | [Synology DSM](#-synology-dsm) | ~15 minutes, SSH or Container Manager |
| 🟩 **QNAP NAS** with QTS 5 or QuTS hero | [QNAP](#-qnap-qts--quts-hero) | ~15 minutes, SSH |
| 🐧 **Linux server or VPS** with Docker | [Linux server](#-linux-server-caddy--nginx) | ~10 minutes, plus Caddy or nginx |

All paths use the same `docker-compose.yml` and end with the same [first steps in the admin console](#-first-steps-in-the-admin-console). It starts the ready-made image of the release (`amd64` and `arm64`) from GitHub, so nothing has to be built on the NAS. See [the image](#-the-image) for Docker Hub, verifying the image and building it yourself.

> [!IMPORTANT]
> Always install a **release** (for example `v1.0.1`), not the development branch. The latest version is listed on the [Releases page](https://github.com/madcoda9000/KeePort/releases). The examples below use `v1.0.1`.

## 🧩 How the pieces fit together

```mermaid
flowchart LR
    subgraph Clients
        P["📱 KeePass apps"]
        W["🌐 Browser"]
        A["🛠️ Admin browser<br/><i>LAN / VPN only</i>"]
    end
    RP["🔒 Reverse proxy<br/>DSM · QTS · Caddy · nginx<br/>HTTPS :443"]
    subgraph Container["KeePort container"]
        V[":8080<br/>web vault + WebDAV"]
        AD[":8081<br/>admin console"]
        D[("/data<br/>keeport.db + vault/")]
    end
    P --> RP
    W --> RP
    RP --> V
    A --> AD
    V --- D
    AD --- D
```

| Port | Serves | Who should reach it |
|---|---|---|
| `8080` (host port configurable) | Web vault, WebDAV, health check | Your devices — through HTTPS if anything leaves your LAN |
| `8081` (host port configurable) | Admin console and admin API — **HTTPS** with a self-signed certificate | Only you, from your LAN or a VPN. **Never the internet.** |

### Ports already in use

Many NAS and servers already use `8080` or `8081`, for example for their own web interface, another container or a download manager. Docker then refuses to start KeePort with `Bind for 0.0.0.0:8081 failed: port is already allocated` or `address already in use`.

Check which ports are free before you install (on a NAS via SSH, with `sudo`):

```bash
sudo netstat -tln | grep -E ':(8080|8081) '     # no output: both ports are free
sudo ss -ltn | grep -E ':(8080|8081) '         # the same on Linux servers without netstat
```

Pick free host ports in `.env` — only the side on your NAS or server changes, inside the container KeePort keeps `8080` and `8081`:

```dotenv
KEEPORT_HTTP_HOST_PORT=8090      # web vault and WebDAV
KEEPORT_ADMIN_HOST_PORT=8444     # admin console
```

Then run `docker compose up -d` (with `sudo` on Synology). Everything that names the port changes with it:

- **Admin console:** `https://<nas-ip>:8444/admin` instead of `:8081`. The self-signed certificate stays the same, so there is no new warning.
- **Web vault and KeePass apps:** `http://<nas-ip>:8090` and `http://<nas-ip>:8090/webdav`, and the destination port of your reverse proxy rule.
- **SSH tunnel and Caddy/nginx** on a server: use the new host port, e.g. `ssh -L 8444:127.0.0.1:8444 user@server` and `reverse_proxy 127.0.0.1:8090`.

The examples in this guide use the defaults `8080` and `8081`; replace them with your ports.

### Who can reach the admin console?

`KEEPORT_ADMIN_BIND` decides on which network address of the host the admin port listens:

| `KEEPORT_ADMIN_BIND` | Admin console reachable from | Recommended for |
|---|---|---|
| `0.0.0.0` (default) | **Every network the host is connected to**: your whole home network (subnet), VPN and Docker networks — and the internet if the host has a public IP (VPS) or your router forwards the port | NAS at home behind a router |
| A LAN IP, e.g. `192.168.1.20` | Every device that can reach this IP — usually your whole home network | NAS with several network interfaces |
| A VPN IP, e.g. `10.8.0.1` | Only devices connected to that VPN | Remote administration |
| `127.0.0.1` | Only the host itself — from elsewhere via SSH tunnel | **Servers and VPS** |

> [!CAUTION]
> **Never make the admin console reachable from the internet.** Do not forward the admin port on your router and do not create a reverse proxy rule for it. On a server with a public IP (VPS), set `KEEPORT_ADMIN_BIND=127.0.0.1` or a VPN IP: Docker publishes ports past host firewalls such as `ufw` or `firewalld`, so a firewall rule on the host does **not** reliably block it.

### The admin certificate warning

The admin console uses HTTPS with a certificate that KeePort creates on first start (stored in `/data/tls/admin.pfx`, valid for 5 years, renewed automatically). It is not signed by a public authority, so your browser warns once — "Your connection is not private" / "Warning: Potential Security Risk". That is expected: choose **Advanced → Proceed** (Chrome/Edge) or **Advanced → Accept the Risk and Continue** (Firefox). The browser remembers the exception.

HTTPS is what makes your browser allow creating vaults ([why](#-secure-connection-required)). To make sure you are talking to your own KeePort, compare the fingerprint the browser shows (certificate details, SHA-256) with the one in the container log:

```bash
docker compose logs keeport | grep -i "fingerprint"   # with sudo on Synology
```

`KEEPORT_ADMIN_TLS_HOSTS` adds names or addresses to the certificate, e.g. `192.168.1.20, nas.local`. The warning stays — only a certificate from a trusted authority would remove it — but browsers then no longer complain about a name mismatch. If a reverse proxy terminates TLS for the admin console, set `KEEPORT_ADMIN_HTTPS=false` to serve plain HTTP on the admin port.

---

## 🟦 Synology DSM

> Tested layout for DSM 7.2+ with **Container Manager**. Menu names can differ slightly between DSM versions.

### 1. Prepare DSM

1. **Package Center** → install **Container Manager**. This also creates the shared folder `docker`.
2. **Control Panel → Terminal & SNMP** → enable **SSH service** (you can turn it off again afterwards).
3. Note your NAS's LAN IP, for example `192.168.1.20`.

### 2. Install KeePort

Connect with an account in the *administrators* group:

```bash
ssh your-user@192.168.1.20
cd /volume1/docker

# Download and unpack the release
curl -L https://github.com/madcoda9000/KeePort/archive/refs/tags/v1.0.1.tar.gz | tar xz
mv KeePort-1.0.1 keeport

# Data folder outside the app folder, writable by the container user (UID 1000)
sudo mkdir -p /volume1/docker/keeport-data
sudo chown -R 1000:1000 /volume1/docker/keeport-data

# Folder for KeePort's encrypted backups, best in another shared folder or on another volume
sudo mkdir -p /volume1/backup/keeport
sudo chown -R 1000:1000 /volume1/backup/keeport

cd keeport
cp .env.example .env
vi .env
```

Set these values in `.env` (adjust the IP):

```dotenv
KEEPORT_DATA=/volume1/docker/keeport-data
KEEPORT_BACKUP_PATH=/volume1/backup/keeport
KEEPORT_BACKUP_PASSPHRASE='a long passphrase only you know'
TZ=Europe/Berlin
KEEPORT_HTTP_HOST_PORT=8080
KEEPORT_ADMIN_HOST_PORT=8081
```

Keep the backup passphrase in your password manager or on paper as well: without it, no backup can be restored ([details](#-backup--restore)). `/volume1/backup` is a shared folder called `backup`; create it under **Control Panel → Shared Folder** or use any other folder.

If one of the ports is taken on your NAS, pick another one here ([how to check](#ports-already-in-use)).

Download the image and start:

```bash
sudo docker compose up -d
sudo docker compose logs keeport | grep -i "setup token"
```

> [!NOTE]
> On older DSM versions the command may be `sudo docker-compose` instead of `sudo docker compose`.

<details>
<summary><b>Prefer clicking? Install with Container Manager instead of SSH</b></summary>

1. Download `Source code (tar.gz)` of the release from the [Releases page](https://github.com/madcoda9000/KeePort/releases), unpack it on your computer and rename the folder to `keeport`.
2. In `keeport`, copy `.env.example` to `.env`. Leave `KEEPORT_DATA` at its default — the GUI cannot set the folder owner to UID 1000, so the data stays in a Docker volume.
3. **File Station** → upload the `keeport` folder into the shared folder `docker`.
4. **Container Manager → Project → Create**: project name `keeport`, path `/docker/keeport`, choose the existing `docker-compose.yml`, then **Next → Done**. Container Manager downloads the image and starts the container.
5. **Container Manager → Container → keeport → Log**: search for `setup token`. The notice with the token repeats every 10 minutes until the administrator exists.

With Docker volumes, the data and the backups are not in a shared folder; download backups now and then from **Admin → Settings → Backups**, or move both into folders later ([how](#move-data-from-the-docker-volume-to-a-folder)).
</details>

### 3. Open the admin console

Open **`https://192.168.1.20:8081/admin`** — note the `https` — and accept the [certificate warning](#the-admin-certificate-warning) once. Enter the setup token and continue with [first steps](#-first-steps-in-the-admin-console).

Afterwards check **Admin → Settings → Data storage**: it must show **Host folder** with `/@syno/docker/keeport-data` (DSM's internal name for `/volume1/docker/keeport-data`). If it shows *Docker volume*, `KEEPORT_DATA` was not picked up — fix `.env` and [move the data](#move-data-from-the-docker-volume-to-a-folder).

The web vault is at `http://192.168.1.20:8080` for a first look. To **unlock vaults** in the web vault you need HTTPS ([why](#-secure-connection-required)) — set it up in the next step.

### 4. HTTPS with the DSM reverse proxy

Needed as soon as you use KeePort outside your LAN — and recommended inside it.

1. **Control Panel → Security → Certificate**: add a Let's Encrypt certificate for your domain, e.g. `vault.example.com` (requires that the domain points to your router and port 80/443 are forwarded).
2. **Control Panel → Login Portal → Advanced → Reverse Proxy → Create**:

   | Field | Value |
   |---|---|
   | Source protocol / hostname / port | `HTTPS` / `vault.example.com` / `443` |
   | Destination protocol / hostname / port | `HTTP` / `localhost` / `8080` |

3. **Control Panel → Security → Certificate → Settings**: assign the certificate to `vault.example.com`.
4. In `.env`, set `KEEPORT_COOKIE_SECURE=true`, then run `sudo docker compose up -d`.
5. Set `KEEPORT_TRUSTED_PROXIES=gateway` in `.env` and run `sudo docker compose up -d`, so KeePort sees each device's own IP address instead of the proxy's ([details](#-trust-your-reverse-proxy)).

Create a reverse proxy rule **only for the web vault** (port `8080`). The admin console stays in your LAN at `https://<nas-ip>:8081/admin` — never publish it.

### 5. Backups

KeePort backs itself up every day (at 21:00 by default) into `KEEPORT_BACKUP_PATH`, encrypted with your passphrase ([details](#-backup--restore)). Add the folder `backup/keeport` to a **Hyper Backup** task that copies it to another device or the cloud; KeePort does not need to be stopped for that, because a backup file only appears once it is complete and checked.

---

## 🟩 QNAP QTS / QuTS hero

> Written for QTS 5.x / QuTS hero with **Container Station 3**. Menu names can differ slightly between firmware versions.

> [!WARNING]
> QTS uses port **8080** for its own web interface by default. Pick another host port for KeePort, such as `8090`, as shown below.

### 1. Prepare QTS

1. **App Center** → install **Container Station**. It creates the shared folder `Container`.
2. **Control Panel → Network & File Services → Telnet / SSH** → enable SSH.
3. Note your NAS's LAN IP, for example `192.168.1.30`.

### 2. Install KeePort

```bash
ssh admin@192.168.1.30
cd /share/Container

curl -L https://github.com/madcoda9000/KeePort/archive/refs/tags/v1.0.1.tar.gz | tar xz
mv KeePort-1.0.1 keeport

mkdir -p /share/Container/keeport-data
chown -R 1000:1000 /share/Container/keeport-data

# Folder for KeePort's encrypted backups, best in another shared folder or on another volume
mkdir -p /share/Backup/keeport
chown -R 1000:1000 /share/Backup/keeport

cd keeport
cp .env.example .env
vi .env
```

Set these values in `.env`:

```dotenv
KEEPORT_DATA=/share/Container/keeport-data
KEEPORT_BACKUP_PATH=/share/Backup/keeport
KEEPORT_BACKUP_PASSPHRASE='a long passphrase only you know'
TZ=Europe/Berlin
KEEPORT_HTTP_HOST_PORT=8090
KEEPORT_ADMIN_HOST_PORT=8081
```

Keep the backup passphrase in your password manager or on paper as well: without it, no backup can be restored. `/share/Backup` is a shared folder called `Backup`; any other folder works too.

If `8081` is taken as well, pick another admin port here ([how to check](#ports-already-in-use)).

Download the image and start:

```bash
docker compose up -d
docker compose logs keeport | grep -i "setup token"
```

If `docker` is not found, open Container Station once so it finishes its setup, then reconnect via SSH.

### 3. Open the admin console

Open **`https://192.168.1.30:8081/admin`**, accept the [certificate warning](#the-admin-certificate-warning) once, enter the setup token and continue with [first steps](#-first-steps-in-the-admin-console). Then check that **Admin → Settings → Data storage** shows **Host folder** (`/Container/keeport-data` or similar). The web vault is at `http://192.168.1.30:8090`; unlocking vaults there needs HTTPS through the reverse proxy below ([why](#-secure-connection-required)). The container also shows up in Container Station, where you can see its logs and restart it.

### 4. HTTPS with the QTS reverse proxy

1. Set up a certificate for your domain in the QTS certificate settings (Let's Encrypt is supported; in QTS 5 under **Control Panel → Security → SSL Certificate & Private Key**).
2. **Control Panel → Network & File Services → Network Access → Reverse Proxy → Add**:

   | Field | Value |
   |---|---|
   | Source | `HTTPS`, domain `vault.example.com`, port `443` |
   | Destination | `HTTP`, `localhost`, port `8090` |

3. In `.env`, set `KEEPORT_COOKIE_SECURE=true`, then run `docker compose up -d`.
4. Set `KEEPORT_TRUSTED_PROXIES=gateway` in `.env` and run `docker compose up -d`, so KeePort sees each device's own IP address instead of the proxy's ([details](#-trust-your-reverse-proxy)).

As on Synology: no reverse proxy rule for the admin port. It stays in your LAN at `https://<nas-ip>:8081/admin`; for remote administration use QNAP's **QVPN Service**.

### 5. Backups

KeePort backs itself up every day into `KEEPORT_BACKUP_PATH` ([details](#-backup--restore)). Add `Backup/keeport` to a **Hybrid Backup Sync** job that copies it to another device or the cloud; KeePort keeps running.

---

## 🐧 Linux server (Caddy / nginx)

For a home server or VPS with Docker Engine and the Compose v2 plugin.

```bash
mkdir keeport && cd keeport
curl -fsSLO https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/.env.example -o .env
docker compose up -d
docker compose logs keeport | grep -i "setup token"
```

The admin console listens on all addresses of the host by default (`https://<server>:8081/admin`). **On a server with a public IP, restrict it first:** set `KEEPORT_ADMIN_BIND=127.0.0.1` in `.env`, run `docker compose up -d`, and reach it through an SSH tunnel:

```bash
ssh -L 8081:127.0.0.1:8081 user@your-server
# then open https://localhost:8081/admin and accept the certificate warning once
```

To keep data in a folder instead of a Docker volume, set `KEEPORT_DATA=/srv/keeport/data` in `.env` and prepare it with `sudo mkdir -p /srv/keeport/data && sudo chown -R 1000:1000 /srv/keeport/data`.

For the daily backups, set `KEEPORT_BACKUP_PASSPHRASE` (at least 16 characters) and `TZ` (e.g. `Europe/Berlin`) in `.env`, and ideally `KEEPORT_BACKUP_PATH` to a folder on another disk, prepared the same way ([details](#-backup--restore)).

Terminate TLS in a reverse proxy, forward the vault host to `127.0.0.1:8080`, set `KEEPORT_COOKIE_SECURE=true` and — for a proxy on the same host — `KEEPORT_TRUSTED_PROXIES=gateway` ([details](#-trust-your-reverse-proxy)).

<details>
<summary><b>Caddy</b> — automatic HTTPS</summary>

```caddy
vault.example.com {
    reverse_proxy 127.0.0.1:8080
}

# Optional: admin console only from LAN/VPN networks (with KEEPORT_ADMIN_HTTPS=false)
admin.example.com {
    @not_vpn not remote_ip 192.168.1.0/24 10.0.0.0/8
    respond @not_vpn 404
    reverse_proxy 127.0.0.1:8081
}
```
</details>

<details>
<summary><b>nginx</b></summary>

```nginx
server {
    listen 443 ssl;
    server_name vault.example.com;

    # ssl_certificate / ssl_certificate_key from your ACME client

    client_max_body_size 50m;   # room for vaults with attachments

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
</details>

Keep `/admin` and `/api/admin` off the public vault host. If you must share one hostname, route those paths to port `8081` and restrict them with IP allowlists or VPN-only access.

---

## 🔐 Secure connection required

KeePort encrypts and decrypts vaults in the browser with the Web Crypto API. Browsers only provide it in a **secure context**: pages served over **HTTPS**, or from **`http://localhost`**. Over plain `http://` with an IP address or host name (e.g. `http://192.168.1.20:8080`) it is missing, so KeePort disables these actions and shows a "Secure connection required" notice — on the web vault's sign-in page, when unlocking a vault, and in the admin console's "Create a vault" card:

| Needs a secure connection | Works over plain HTTP |
|---|---|
| Create KDBX (admin console — served over HTTPS by default, so this works out of the box) | Sign-in, users, permissions, WebDAV credentials, settings, logs |
| Unlock, edit and save vaults (web vault) | Uploading and downloading `.kdbx` files |

KeePass apps syncing via WebDAV are not affected — they encrypt on the device.

Ways to get a secure connection:

| Option | How |
|---|---|
| **Web vault: HTTPS through your reverse proxy** | See the HTTPS steps for [Synology](#4-https-with-the-dsm-reverse-proxy), [QNAP](#4-https-with-the-qts-reverse-proxy) or [Caddy/nginx](#-linux-server-caddy--nginx). The web vault has no HTTPS of its own. |
| **Admin console: built-in HTTPS** (default) | Open `https://<host>:<admin port>/admin` and accept the [certificate warning](#the-admin-certificate-warning). Only if you set `KEEPORT_ADMIN_HTTPS=false` do you need HTTPS from a reverse proxy instead. |
| **SSH tunnel to `localhost`** | `localhost` counts as secure, e.g. `ssh -L 8080:127.0.0.1:8080 user@<host>`, then `http://localhost:8080`. |
| **Create the vault elsewhere** | Create the `.kdbx` in KeePassXC or a mobile KeePass app and upload it under **Vault files → Upload a vault**. |

## 🛰️ Trust your reverse proxy

A reverse proxy forwards every request to KeePort itself and passes the device's real address in the `X-Forwarded-For` header. KeePort only believes that header from proxies you list in `KEEPORT_TRUSTED_PROXIES`. Without the entry, KeePort sees the **proxy's** address for every device: the WebDAV log shows that address, and all devices share one rate-limit quota.

The proxy usually does **not** connect from `127.0.0.1`, even when it runs on the same NAS or server: requests reach the container through Docker's network, from the network's gateway address (for example `172.22.0.1`). That address can change whenever the network is recreated, e.g. after `docker compose down`.

### Proxy on the same NAS or server (Synology, QNAP, Caddy/nginx on the host)

Use the keyword `gateway`. KeePort looks up its current Docker gateway on every start and trusts exactly that one address — no need to look it up or update it later.

```dotenv
KEEPORT_TRUSTED_PROXIES=gateway
```

```bash
docker compose up -d   # with sudo on Synology
```

Check the container log: it shows the resolved address,

```text
2026-12-07 09:13:58 INFO  [Start] Trusted proxies: loopback, 172.22.0.1 (gateway)
```

and after a sync, **Admin → Logs → WebDAV logs** shows each device's own address instead of `172.x.0.1`.

> [!IMPORTANT]
> With `gateway`, everything that reaches the container **through the gateway** may name its own address in `X-Forwarded-For` — not only your proxy. Depending on the Docker setup, that includes requests to the published port `8080` from other devices, e.g. over IPv6 or from the host itself. Someone in your network could then pretend to be another address and get a fresh sign-in quota with every request. So when the proxy runs on the same host, publish the web vault's port only on the host itself:
>
> ```dotenv
> KEEPORT_HTTP_HOST_PORT=127.0.0.1:8080
> ```
>
> The proxy then still reaches KeePort at `http://localhost:8080`, and nothing else does. *Since 0.35.1*, wrong second-factor codes are also limited per account, so a faked address no longer gives more guesses.

### Devices at home show your own public IP

If a phone in your Wi-Fi shows your **own public IP address** in the WebDAV log (the one your provider gives your router), the proxy setting is working. The address comes from the way the request travels:

1. The device uses the public name, e.g. `vault.example.com`, even at home. DNS returns your public IP.
2. The request goes to your router, which forwards it back to the NAS (*NAT reflection* or *hairpin NAT*). On the way, the router replaces the device's address with its own public one.
3. The reverse proxy only sees that address and passes it on to KeePort.

On mobile data the log shows the device's real address. As long as the router rewrites the address, all devices at home also share one [rate-limit](#-troubleshooting) quota.

**Fix: local DNS (split DNS).** Let your home network resolve the public name to the NAS's LAN address, e.g. `192.168.1.20`. Devices at home then connect to the NAS directly, and the log shows their LAN addresses:

- **OPNsense / pfSense:** **Services → Unbound DNS → Overrides** (OPNsense) or **Services → DNS Resolver → Host Overrides** (pfSense), add the name with the NAS's LAN IP.
- **Pi-hole / AdGuard Home:** add a local DNS record (*Local DNS → DNS Records* or *Filters → DNS rewrites*).
- **Routers without this option** (e.g. FRITZ!Box): use Pi-hole or AdGuard Home as the DNS server of your network.

The HTTPS certificate stays valid because the name does not change, so nothing has to be changed in the apps. Android's **Private DNS** (*Settings → Network → Private DNS*) bypasses your local DNS server; set it to *Automatic* or *Off* on devices that should use the override.

### Proxy on another machine or in another container

List the address the proxy connects from:

1. Open KeePort once through the proxy (for example sync a KeePass app).
2. Read the **Client IP** of that request in **Admin → Logs → WebDAV logs**. The container log names it, too:

   ```text
   Ignored X-Forwarded-For from 192.168.1.10: it is not a trusted proxy … add it to KEEPORT_TRUSTED_PROXIES.
   ```

3. Add it to `.env`, e.g. `KEEPORT_TRUSTED_PROXIES=192.168.1.10`, and run `docker compose up -d`.

Several entries are separated by commas and can be combined with `gateway`; networks use CIDR notation, e.g. `gateway, 192.168.1.10, 10.10.0.0/16`. Loopback is always trusted.

> [!WARNING]
> List only your proxy, not whole networks such as your LAN or `172.16.0.0/12`. Every trusted address can claim any client address — a device in a trusted network could fake its IP and bypass the rate limits that slow down password guessing. KeePort refuses to start with `0.0.0.0/0` or `::/0`.

> [!NOTE]
> Chained proxies (e.g. Cloudflare in front of the NAS proxy) are not supported yet; only the last hop is evaluated. `gateway` only works inside the Docker container; outside Docker KeePort refuses to start with it.

---

## 👣 First steps in the admin console

1. **Create the administrator** with the setup token from the log. As long as no administrator exists, the log ends with this notice; it repeats every 10 minutes, so you never need to scroll far or restart the container:

   ```text
   2026-12-07 09:13:58 WARN  [Setup] ============================================================
   2026-12-07 09:13:58 WARN  [Setup] KeePort first-run setup: no administrator exists yet.
   2026-12-07 09:13:58 WARN  [Setup] 1. Open https://<this server>:8081/admin
   2026-12-07 09:13:58 WARN  [Setup] 2. Enter the one-time setup token: Xy3…
   2026-12-07 09:13:58 WARN  [Setup] 3. Create the administrator account.
   ```

   The setup page of the admin console also says where to find it. The token stays valid until the administrator exists, also across restarts, and then works no more. Wrong tokens appear in the log and the audit log as `SetupFailed`.
2. **Users → Create a user** for every person. Admin accounts can only use the admin console; the web vault and WebDAV need a regular user.
3. **Vault files** → create a new vault in the browser or upload an existing `.kdbx`.
4. **Permissions** on each vault → `Read only` or `Read and write` per user.
5. **WebDAV credentials** → one app password per device (for example "Pixel 8" or "iPhone").

After signing in, the admin console opens on the **Dashboard**. It shows whether KeePort runs, its version and uptime, the container's addresses and ports, the admin certificate, where the data is stored, the number of vaults, accounts and conflict copies, successful and failed sign-ins of the last 24 hours and 7 days, and WebDAV activity. A **Needs attention** box lists what to look at, such as conflict copies, data outside a host folder, failed admin sign-ins or backups that do not work. On a fresh install without vaults, the dashboard offers to restore a backup. KeePort only counts sign-ins and keeps the counts for 30 days. It stores no names or IP addresses. Docker's own status is not visible from inside the container. Use an external monitor if you need to know when the whole container is down.

Users now sign in to the web vault with their account and unlock vaults with the vault's master password, which never leaves the browser.

## ✉️ E-mail (optional)

KeePort can send e-mails through any SMTP server — your own mail server, Synology MailPlus, your provider's mailbox or a service such as Brevo or Mailjet. With e-mail set up, KeePort can:

- **invite** new users: they choose their own password through a link, so the administrator never knows it;
- send **"Forgot password?"** links to users (never to administrators);
- **confirm** e-mail addresses with a 6-digit code;
- **notify** users about sign-ins from a new browser, password changes, a changed e-mail address and new WebDAV app passwords;
- **warn** administrators about many failed sign-ins, an expiring admin certificate, data outside a host folder and low disk space.

Set it up in **Admin → Settings → E-mail**:

| Field | Example |
|---|---|
| SMTP server / Port / Security | `smtp.example.com`, `587` with **STARTTLS**, or `465` with **SSL/TLS** |
| Username / Password | The mailbox or SMTP credentials, if the server needs them. The password is stored encrypted (key in `/data/keys`) and never shown again. |
| Sender address / name | `keeport@example.com`, `KeePort` |
| Web vault address | `https://vault.example.com` — links in e-mails point here. It must be reachable from where users open their mail; never enter the admin console. |

Click **Send test e-mail** to check the settings; the server's answer is shown if it fails. E-mails go through a queue and are retried after 1, 5, 15 and 60 minutes. **Admin → Logs → E-mail log** lists every e-mail with recipient, status and the mail server's error; **Keep e-mail log (days)** sets how long sent and given-up e-mails stay there (default 30). The container log also shows each failed attempt (`Could not send the … e-mail`). E-mails never contain passwords or vault content — links carry one-time tokens only (invitation 48 hours, password reset 30 minutes), and those are part of the address after `#`, so they do not reach the reverse proxy's logs.

Users confirm their address in the web vault under **Profile**; administrators in the admin console under **Profile**. Only confirmed addresses get notifications, warnings and reset links.

## 🔐 Two-factor sign-in

Every account can protect its sign-in with a second factor under **Profile → Two-factor sign-in**:

- **Authenticator app** (TOTP): scan the QR code with Aegis, 2FAS, Google Authenticator, KeePassXC or a similar app, then enter one code to turn it on.
- **Codes by e-mail**: a 6-digit code goes to the confirmed address at each sign-in. Needs [e-mail](#-e-mail-optional). E-mail is weaker than an app, so by default only users may use it, not administrators.
- **10 recovery codes** are shown once when the first factor is turned on. Each works once; new ones can be created in the profile.

WebDAV is not affected: KeePass apps keep signing in with their app passwords.

**Admin → Settings → Two-factor sign-in** sets the rules: whether administrators and/or users **must** set up a second factor (accounts without one see only the setup after signing in), and who may use codes by e-mail. **Users** shows who uses two-factor sign-in; **Reset 2FA** turns it off for an account that lost its phone and signs it out everywhere.

A user who forgot the password and uses an authenticator app needs a code from it (or a recovery code) as well as the reset link — *since 0.35.1* also with an invitation link sent again.

*Since 0.35.1*, wrong second-factor codes count per account: after ten wrong codes within 15 minutes, the account's codes are refused for 15 minutes, however many times someone signs in with the password again. Changing the e-mail address needs the account password, and changing the password signs out all other browsers. A session lasts at most 7 days, then the account signs in again.

### Passkeys

Users and administrators can add **passkeys** under **Profile → Two-factor sign-in**: fingerprint, face or device PIN, a password manager with passkeys, or a security key. A passkey signs in on its own (**Sign in with a passkey**, no username or password), and after a password it counts as second factor — accounts with a passkey can no longer sign in with the password alone.

Browsers offer passkeys only on a **domain name with HTTPS** (or `localhost`), never on an IP address. Behind your reverse proxy (`https://vault.example.com`) they work without any setting. The admin console on `https://192.168.1.20:8081` with its self-signed certificate shows a short note instead; it gets passkeys only if you reach it under a name with a valid certificate.

A passkey belongs to the domain it was created on. If you later move KeePort to another domain, add the passkeys again. If your reverse proxy hides the domain from KeePort (passkeys fail with "could not be checked"), set `KEEPORT_PASSKEY_RP_ID` and `KEEPORT_PASSKEY_ORIGINS` ([configuration](#️-configuration-reference)).

### Locked out as the only administrator

If the only administrator lost both the phone and the recovery codes, turn two-factor sign-in off from the container's command line:

```bash
docker compose exec keeport keeport-admin reset-mfa <username>
# or, without the compose folder (e.g. Synology over SSH):
sudo docker exec keeport keeport-admin reset-mfa <username>
```

The account is signed out everywhere and can sign in with the password alone; the reset appears in the audit log. Set up a second factor again right away.

## 🔗 Sharing secrets (optional)

Users can share an entry with someone without a KeePort account through a link (*since 0.26*). It is **off** until an administrator turns it on under **Admin → Settings → Sharing secrets**: for all users or only selected ones, with the longest validity (default 7 days), the most views per link (default 5), an optional password requirement, and the two e-mail ways below. Single vaults can be excluded; sharing always needs read-write access.

The entry is encrypted in the sender's browser (AES-256-GCM). The key is the part of the link after `#`, which browsers never send to the server or a reverse proxy. KeePort stores only the ciphertext and deletes it after the last view, on expiry or when the link is revoked. A recipient password is stretched with Argon2id; a wrong password does not use up a view, and ten wrong attempts lock the link.

The recipient opens `https://<vault host>/s/<id>#<key>`. This page and its API (`/s/…`, `/api/share/…`) are part of the **web vault**, so the reverse proxy rule for the web vault already covers them; nothing else needs to be published. The page has a strict Content-Security-Policy and is never cached or indexed.

With [e-mail](#-e-mail-optional) set up, two options can be allowed:

- **KeePort e-mails the link.** The server then sees the key for a moment, as does the mail provider, so a recipient password is required and never sent by KeePort. The e-mail body is deleted from the database once it is sent.
- **The recipient confirms the address.** Before the secret is released, KeePort sends a six-digit code to the recipient's address, so a forwarded link alone is not enough.

## 📱 Connect KeePass apps

| Setting | Value |
|---|---|
| Server / URL | `https://vault.example.com/webdav` (or `http://<nas-ip>:<port>/webdav` in the LAN) |
| Username | The generated WebDAV username from **WebDAV credentials** |
| Password | The WebDAV app password — **not** the vault master password |

| App | Platform | Notes |
|---|---|---|
| **KeePass2Android** | Android | Connects directly via WebDAV. Saving, syncing and merging verified on a device. |
| **KeePassium** | iOS / iPadOS | Direct WebDAV connection ([guide](https://support.keepassium.com/kb/sync-webdav/)). Editing and syncing verified on a device. |
| **KeePassDX** | Android | Uses Android's file picker; add KeePort in a provider such as [DAVx⁵ WebDAV Mounts](https://manual.davx5.com/webdav_mounts.html). Not yet verified. |

> [!TIP]
> Create **one app password per device**. KeePort remembers which version each app password downloaded last and uses it to detect stale saves.

<details>
<summary><b>How KeePort protects against overwrites (technical details)</b></summary>

- Every vault has a revision and an ETag. Clients that send `If-Match` are checked against it. Clients that never send it, such as KeePass2Android, are checked against the version their app password last downloaded with `GET`. Without either, KeePort answers `428` and stores nothing.
- A stale save never overwrites the vault: KeePort answers `412` (REST: `409`) and keeps the submitted file as `<name>.conflict-<UTC timestamp>-<client>-<id>.kdbx` without access grants. Administrators can download, share or delete it in **Vault files**.
- Transactional saves are supported: a `PUT` to `<vault>.kdbx.tmp.<suffix>` or `<vault>_tmp_<suffix>.kdbx` is held for up to 15 minutes (at most 4 per app password) and only becomes the vault when the client sends `MOVE` onto exactly that vault. `MOVE` cannot rename vaults and `DELETE` on a vault is forbidden.
- KeePort does not keep server-side WebDAV locks. `LOCK` returns a token that is not stored and `UNLOCK` returns `204`; ETags are the conflict protection.
- Every WebDAV request is logged (method, path, status, credential, client IP, `If-Match`, `Depth`, `Destination`, `Overwrite`, size, duration — never passwords or file contents). Admins see the latest 5,000 under **Logs → WebDAV logs**.
</details>

## 🧩 Browser extension

*Since 0.31.* **KeePort Connect** fills and copies logins from your vaults in Chrome, Edge, Brave and Firefox. It opens the vaults like a KeePass app: over WebDAV with an app password, and decrypted only inside the extension with your master password.

**1. Create an app password.** In the admin console, **WebDAV credentials → Create**, for the user and a label such as `Laptop – Chrome`. Note the username and password; one app password per browser lets you revoke each on its own, and its requests appear in **Logs → WebDAV logs**.

**2. Install the extension.**

| Browser | How |
|---|---|
| Chrome, Edge, Brave | Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/keeport-connect/ffjhbcoajeocklbenmjalhmbjiadcikg) (Edge: allow **extensions from other stores** when asked). It updates itself. |
| Firefox 140 or newer (desktop) | Install it from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/keeport-connect/). It updates itself. |

Without the store, e.g. to test a release before it is published there: unpack `keeport-connect-chromium-<version>.zip` from the Releases page, open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**, click **Load unpacked** and choose the unpacked folder.

**3. Set it up.** Click the KeePort Connect icon → **Open settings**, enter the address of your web vault (e.g. `https://vault.example.com`), the WebDAV username and the app password, and click **Test connection**. The browser asks once for permission to reach exactly this address — the extension has no access to other sites. Choose the vault to unlock first and click **Save**.

**4. Use it.** On a login page, click the icon, enter the master password of the vault (with a key file: **Unlock with a key file…** opens a small window) and click **Fill** next to the matching entry. **Fill code** fills the current TOTP code; the copy buttons copy the username, the password or the TOTP code. *Since 0.36* the shortcut **Alt+Shift+L** fills right away when exactly one entry fits the page (on a page with only a code field, the TOTP code), otherwise it opens the popup; **Alt+Shift+K** opens the popup. Change them under `chrome://extensions/shortcuts` (Edge: `edge://extensions/shortcuts`) or in Firefox under **Add-ons → gear icon → Manage Extension Shortcuts**.

What to know:

- **HTTPS only.** The extension refuses plain `http://` addresses (except `localhost`), because the app password would travel unencrypted.
- **What is stored:** the address, the WebDAV username and the app password, in the extension's storage of this browser profile — like a KeePass app stores them. The master password and key files are never stored; the decrypted vault exists only in the extension's memory.
- **Locking:** after 15 minutes without use (changeable in the settings), when the screen locks and when the last browser window closes — also if the browser keeps running in the background, as Edge does with its startup boost. Copied passwords and codes leave the clipboard after 30 seconds (changeable), as long as the browser allows it.
- **Which entries fit a page:** the entry's URL must belong to the same site — the same host, a subdomain or the same registrable domain (`accounts.google.com` fits `https://google.com`, `google.com.evil.example` does not). IP addresses and names without a dot must match exactly, including the port. On an `http://` page the extension asks before filling an entry of an `https://` site, and *since 0.36* also when the entry fits only through the registrable domain (another subdomain, e.g. an entry for `accounts.example.com` on `forum.example.com`). Search finds all entries, but only matching ones can be filled.
- **The extension reaches a page only when you click its icon or press its shortcut there** (`activeTab`); it never reads pages on its own and never submits a form.
- **Login forms in embedded frames** (*since 0.36*) are filled when the frame's own address fits the entry. A frame of another site (for example a sign-in frame of another subdomain) needs your permission once: the popup asks, the browser confirms, and you can withdraw it in the browser's settings for the extension. A frame of a site that does not fit the entry never gets anything.
- **Saving and editing** (*since 0.32*): **New login → Take from this page** saves what you typed into a page's form; **Edit** changes title, username, password, website, notes and TOTP. Changes are written to the vault over WebDAV with the same conflict protection as KeePass apps, so the app password needs `read-write` permission on the vault.
- **Not yet:** offering to save a login automatically after a form is submitted.

<details>
<summary><b>For maintainers: packages, source code and the browser stores</b></summary>

- For every release tag the release workflow builds the extension and attaches three files to the GitHub release: `keeport-connect-chromium-<version>.zip`, `keeport-connect-firefox-<version>.zip` and `keeport-connect-source-<version>.zip` (the source code addons.mozilla.org asks for, with [`BUILD.md`](../web/extension/BUILD.md)). The ZIPs are reproducible: building from the source package gives byte-identical files.
- The texts, permission justifications, reviewer notes and images for the Chrome Web Store and addons.mozilla.org are in [`web/extension/store`](../web/extension/store/listing.md), the privacy policy in [`web/extension/PRIVACY.md`](../web/extension/PRIVACY.md). Keep them in step with the extension, especially when permissions change.
- Each new version is uploaded to both stores by hand; the steps are at the end of `listing.md`.
</details>

## 🔄 Updating

Read the [changelog](../CHANGELOG.md) and make a [backup](#-backup--restore) first (**Admin → Settings → Backups → Back up now**). Your `.env` and data are kept.

Since 0.29, KeePort tells administrators about a new version itself: after signing in to the admin console, with a link to the release notes and the update command, and by e-mail once per version if e-mail is set up. **Admin → Settings → Updates** shows the last check and can turn it off ([what is sent](#-what-the-server-can-and-cannot-see)).

**Synology / QNAP — with the update script (recommended):**

```bash
cd /volume1/docker                         # QNAP: cd /share/Container
sudo bash keeport/scripts/keeport-update.sh          # latest release
sudo bash keeport/scripts/keeport-update.sh v1.0.1   # or a specific one
```

On QNAP, prefix the command with `BASE_DIR=/share/Container`. The script:

1. Finds the latest release on GitHub, or uses the version you pass. *Since 0.35*, pre-releases are only installed when you pass them by name.
2. Reads `KEEPORT_DATA` from your `.env` and warns if your data is in a Docker volume ([why that matters](#move-data-from-the-docker-volume-to-a-folder)).
3. Warns if your `docker-compose.yml` has own changes that the update would replace ([use an override file](#own-additions-to-docker-composeyml)).
4. Stops KeePort and backs up the data to `keeport-backups/keeport-data-v<old>-<time>.tgz`.
5. Moves the old version to `keeport-old-v<old>-<time>`, unpacks the new release as `keeport`, and keeps your `.env`, your `docker-compose.override.yml` and your data. Data and backup folders inside the KeePort folder (e.g. `KEEPORT_BACKUP_PATH=/volume1/docker/keeport/backups`) are moved into the new version; a missing backup folder is created for UID 1000. Folders outside the KeePort folder are still the safer choice.
6. Downloads the image of the new release and starts KeePort, then waits until it reports healthy. If the image cannot be downloaded, it builds it from the source code instead (or always, with `BUILD=1`). **If the start fails or the container does not become healthy, it restores the previous version automatically** — with its previous image, so nothing has to be built or downloaded for that. *Since 0.35*, it also puts the data back as it was before the update, since the new version may already have changed it; the data as the new version left it is kept next to the data folder (`<data folder>.failed-<version>-<time>`) or, for a Docker volume, in `keeport-backups/keeport-data-failed-<version>-<time>.tgz`.

It never deletes anything — it prints the cleanup commands at the end. *Since 0.35.3* the data copies in `keeport-backups/` are only readable by root; they are **not encrypted**, so delete older ones you no longer need. If `.env` contains `KEEPORT_VERSION`, the script warns you: that line keeps the image at one version. Set `YES=1` to skip the confirmation prompt, e.g. in a scheduled task (for a password manager, updating by hand after reading the changelog is the safer habit).

### Versions and going back

KeePort uses [semantic versioning](https://semver.org): `1.2.3` is major `1`, minor `2`, patch `3`. Patch releases fix bugs, minor releases add features, and only a new major version may require you to change something.

These stay compatible within a major version (all `1.x`):

- the settings in `.env` and `docker-compose.yml`, and the ports,
- the data folder: every `1.x` starts on the data of an earlier `1.x` and of the last `0.x`, and brings it up to date by itself,
- the WebDAV addresses and app passwords, so KeePass apps keep working,
- backups: every `1.x` restores the backups of earlier `1.x` versions and of the last `0.x`,
- KeePort Connect: the extension from the stores works with every `1.x` server,
- the `LoginFailed` line in the [container log](#-reading-the-log), for fail2ban.

The web vault's and admin console's internal API and the other log lines may change in any release.

**Going back to an older version** is not possible once a newer one has started on your data. *Since 0.35*, KeePort records the version of its database layout and refuses to start on data of a newer layout. The log then says `The data in /data was last used by KeePort …`, and nothing is changed. Start the newer version again, or [restore a backup](#restore) made with the older version into an empty data folder. Within the same layout (usually between patch releases), going back works.

The update script makes a copy of the data before every update (`keeport-backups/keeport-data-v<old>-<time>.tgz`). If the new version does not start, it goes back to the previous version with that copy by itself.

### Updating from 0.x to 1.0

*Since 1.0.* Nothing has to be changed by hand: update as usual with the update script (or the steps below). KeePort brings the data folder of any `0.x` release with a published image (0.28 or newer) up to date at the first start; older installations update to the last `0.x` first.

1. Make a backup first (**Admin → Settings → Backups → Back up now**) and keep the file on another device. The update script also keeps a copy of the data folder.
2. Update. The first start of 1.0 may take a few seconds longer while the database is brought up to date.
3. Check the container log: it names the new version, e.g. `KeePort 1.0.1 starting`, and, at the end, `KeePort is ready.`

Going back to `0.x` after 1.0 has started on your data is not supported ([why](#versions-and-going-back)). If you need to, restore the backup from step 1 into an empty data folder with the old version.

### Own additions to docker-compose.yml

*Since 0.33.1.* Every update replaces `docker-compose.yml` with the one of the new release. Put your own additions — an extra network such as the one of a Cloudflare tunnel, labels for a reverse proxy, more volumes — into **`docker-compose.override.yml`** in the same folder instead. Docker Compose reads it automatically and merges it with `docker-compose.yml`, and the update script carries it over like `.env`.

Example: KeePort in the existing network of a `cloudflared` container:

```yaml
# docker-compose.override.yml
services:
  keeport:
    networks:
      - tunnel-network
networks:
  tunnel-network:
    external: true
```

As soon as `networks:` is listed, KeePort is only in these networks; add `- default` to keep the network of the KeePort project as well. Check the combined result with `sudo docker compose config` and apply it with `sudo docker compose up -d`.

Before it stops KeePort, the update script compares your `docker-compose.yml` with the original of the installed version. If you changed it, it shows the changes and asks whether to drop them (with `YES=1` it stops instead; `IGNORE_COMPOSE_CHANGES=1` updates anyway). After the update it checks that the new `docker-compose.yml` and your override fit together, and restores the previous version if they do not.

<details>
<summary><b>Synology / QNAP — by hand</b></summary>

```bash
cd /volume1/docker                # QNAP: cd /share/Container
mv keeport keeport-old
curl -L https://github.com/madcoda9000/KeePort/archive/refs/tags/v1.0.1.tar.gz | tar xz
mv KeePort-1.0.1 keeport
cp keeport-old/.env keeport/
cp keeport-old/docker-compose.override.yml keeport/ 2>/dev/null || true   # if you have one
cd keeport
sudo docker compose up -d         # QNAP: without sudo
```

Delete `keeport-old` once everything works. If you installed via Container Manager without SSH, upload the new release folder the same way and start the project again.
</details>

**Linux server:**

```bash
cd keeport
curl -fsSLO https://raw.githubusercontent.com/madcoda9000/KeePort/v1.0.1/docker-compose.yml   # .env stays
docker compose up -d
```

If you cloned the repository and build yourself: `git fetch --tags && git checkout v1.0.1 && docker compose up -d --build`.

## 📦 The image

Each release is published as a ready-made image for `linux/amd64` and `linux/arm64`, built on GitHub from the release tag:

| Registry | Image | Note |
|---|---|---|
| GitHub (default) | `ghcr.io/madcoda9000/keeport` | no download limits |
| Docker Hub | `docker.io/madcoda9000/keeport` | also found by the Synology Container Manager registry search |

Tags: the exact version (`1.0.1`), the newest patch of a minor version (`1.0`), the newest release of a major version (`1`, a safe choice that stays compatible), and `latest`. Pre-releases (e.g. `1.1.0-rc.1`) only get their exact tag. `docker-compose.yml` names the exact version of its release, so an update never happens by accident. To use Docker Hub, set `KEEPORT_IMAGE=docker.io/madcoda9000/keeport` in `.env`.

**Verify an image.** GitHub keeps a signed record of the commit and workflow each image was built from. With the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify oci://ghcr.io/madcoda9000/keeport:1.0.1 -R madcoda9000/KeePort
```

The digest is the same on both registries, so the check also covers the Docker Hub image.

**Without `docker-compose.yml`** (e.g. `docker run`, Portainer, Unraid or the Synology Container Manager wizard), set the admin port yourself. *Since 0.35.1*, KeePort does not start without one and says so in the log (`KeePort cannot start: no admin port is set`), because the admin console would otherwise answer on the web vault's port:

```bash
docker run -d --name keeport --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges:true \
  -p 8080:8080 -p 192.168.1.20:8081:8081 -v /volume1/docker/keeport-data:/data \
  -e KeePort__AdminPorts__0=8081 -e ASPNETCORE_URLS="http://+:8080;http://+:8081" \
  ghcr.io/madcoda9000/keeport:1.0.1
```

Publish the admin port only on an address of your local network or VPN ([who can reach it](#who-can-reach-the-admin-console)). KeePort runs as UID 1000, needs no Linux capabilities and cannot change its own program files; *since 0.35.3* `docker-compose.yml` also drops all capabilities and sets `no-new-privileges`, as in the example.

**Build it yourself.** With the full source code (release archive or `git clone`), `docker compose up -d --build` builds the image from the `Dockerfile` instead of downloading it; the update script does the same with `BUILD=1`.

## 💾 Backup & restore

*Since 0.33.* KeePort backs itself up: every day it writes all data into one encrypted file in the backup folder, checks the file, deletes old ones and tells administrators when something goes wrong. A restore wizard in the admin console shows exactly what a restore would add, overwrite or remove before anything changes.

### Set up backups

Three settings in `.env`, then `docker compose up -d` (with `sudo` on Synology):

```dotenv
# Where the backup files go (a folder writable by UID/GID 1000), best on another disk or share
KEEPORT_BACKUP_PATH=/volume1/backup/keeport
# Encrypts the backups; at least 16 characters. Single quotes if it contains $ or #.
KEEPORT_BACKUP_PASSPHRASE='a long passphrase only you know'
# The time zone of the daily backup (default UTC)
TZ=Europe/Berlin
```

- **Keep the passphrase outside KeePort as well** — in your password manager or on paper. KeePort never stores it in `/data`; it only reads it from the environment. Without it, no backup can be restored, not even by KeePort's developers. If you change it, older backups still need the old one; the backup list marks them with *Other passphrase*.
- **Docker secret instead of `.env`:** set `KEEPORT_BACKUP_PASSPHRASE_FILE=/run/secrets/keeport_backup` and mount the secret there; the passphrase then does not show up in `docker inspect`.
- Without `KEEPORT_BACKUP_PATH`, backups go to the Docker volume `keeport-backups`. That works, but NAS backup tools do not see it, and a broken disk takes data and backups at once; **Admin → Settings → Backups** says so.
- Without a passphrase (or one shorter than 16 characters) no backups are made; the dashboard and the backup page show why.

**Admin → Settings → Backups** shows the passphrase state (with a short key ID), the folder and its free space, the last and the next backup, the time of the daily backup (default **21:00**, in the time zone from `TZ`) and how many days backups are kept (default **90**; the newest one always stays). **Back up now** makes a backup right away, e.g. before an update.

### What a backup contains

One file `keeport-backup-<date>-<time>-v<version>.kpbak` with everything in `/data`:

| Path | Contents |
|---|---|
| `keeport.db` | Users, vault metadata, permissions, WebDAV credential hashes, settings, secret links, the **audit log**, the **WebDAV log**, the e-mail log and the backup history |
| `vault/` | The encrypted `.kdbx` files |
| `vault-versions/` | Earlier versions of each vault (by default 30 per vault, at most 90 days; **Admin → Settings → Vault versions**) |
| `tls/` | The admin console's self-signed certificate |
| `keys/` | The key that encrypts the stored SMTP password and the authenticator app secrets |

KeePort copies the database with SQLite's online backup and reads the vault files while no vault can be saved (saves wait a moment, they do not fail), so the backup is one consistent state while KeePort keeps running. Half-uploaded WebDAV files are left out. *Since 0.35.3* this unencrypted copy is made in `/data/.backup-staging`, readable only by KeePort, and removed right after; only the encrypted `.kpbak` is written to the backup folder (older versions made the copy in the backup folder). The data volume therefore needs room for a second copy of the vaults while a backup runs.

**Encryption:** the file is gzip-compressed and encrypted with AES-256-GCM in blocks; a random key per backup is wrapped with a key derived from the passphrase with Argon2id (64 MiB, 3 passes). Every block is bound to its position and to the file's header, so a changed, removed, reordered or cut-off block is detected. The readable header names only the format, the date, the KeePort version and the key ID — no users, vaults or paths.

**Checks:** right after writing, KeePort reads the whole file back and compares every file with the backup's table of contents; once a week it checks the newest backup again. **Check now** in the backup list does it on demand.

**Notices:** a failed backup or check is e-mailed to every administrator with a confirmed address, and so is the warning "no successful backup for two days" (can be turned off in **Admin → Settings → E-mail**). There is no e-mail when a backup works; the dashboard shows the last backup. Every backup, check, download, deletion and restore is in the audit log (area *Backups*); the container log has a line for each run.

### Restore

**Admin → Settings → Backups → Restore** next to a backup, or **Upload backup** for a `.kpbak` file from elsewhere (e.g. from another server or your Hyper Backup copy). For a backup made with another passphrase, KeePort asks for it.

KeePort then decrypts and checks the backup and shows **what would change**, without changing anything yet. *Since 0.35.3* it also refuses a backup whose contents KeePort would never write (file names outside the vault folder, SQL triggers, foreign key files), that has more than 200,000 files, needs a key derivation above 256 MiB or 10 passes, or does not fit on the data volume with 512 MiB to spare.

- **Accounts:** added, different (role, e-mail, password, two-factor sign-in, passkeys, app passwords, permissions) or only present now.
- **Vaults:** revision and last change now and in the backup; a vault that was changed after the backup is marked *Newer now*.
- **Settings** that differ (secrets only as "changed"), **secret links**, and the **logs** with their number of entries and time range.
- **Export CSV** saves the comparison.

Then choose:

- **Complete restore:** afterwards everything is as in the backup. What exists only now is removed.
- **Choose what to restore:** tick single accounts, vaults, the settings, missing secret links, and per log *keep*, *merge* (add the backup's missing entries) or *replace*. Nothing is removed. A vault is either **overwritten** — the backup's content becomes a new revision, so KeePass apps reload it, and the current state stays available under **Vault files → Versions** — or **added as a copy** under a new name.

Your own account is never overwritten: its password, two-factor sign-in and passkeys stay. An account with the same name in the backup is not restored; its vault permissions and app passwords go to your account.

After you confirm with your account password, KeePort backs up the current state (trigger *Before a restore*), **restarts** and applies the restore before it serves anything again; this takes about a minute. The `restart: unless-stopped` in `docker-compose.yml` starts the container again — if you run KeePort without a restart policy, start it yourself. Everyone except you is signed out, KeePass apps keep working with their app passwords, and administrators get an e-mail. After a complete restore the previous state stays in `/data/.before-restore-<time>` for 7 days. If applying fails, the previous state is kept and the reason is in the container log, the audit log and the e-mail. *Since 0.35.3*, if KeePort stops in the moment it swaps the data (power cut, killed container), the next start puts the previous state back and says so in the log; start the restore again.

**Moving to a new server or starting over:** install KeePort as usual, with the same `KEEPORT_BACKUP_PASSPHRASE` (or enter it in the wizard) and the backup folder mounted or the backup file at hand. Create the administrator with the setup token; the dashboard then offers **Restore from a backup**. A backup can only be restored by a KeePort of the same or a newer version.

### Without the built-in backup

KeePort's own backups do not replace a copy on another device. If you prefer your own tool, back up `/data` directly:

- **Data in a folder** (`KEEPORT_DATA=/path`): back up that folder with Hyper Backup, Hybrid Backup Sync, restic or borg, ideally while KeePort is stopped.
- **Data in the Docker volume** (default): stop the container and archive the volume:

  ```bash
  docker compose stop keeport
  docker run --rm \
    -v keeport_keeport-data:/data:ro \
    -v "$PWD/backups:/backup" \
    alpine tar czf /backup/keeport-$(date +%F).tgz -C /data .
  docker compose start keeport
  ```

To restore such a copy, stop KeePort, put the files back into the data folder or a fresh volume, make sure they belong to UID/GID `1000:1000`, and start KeePort again. Without `keys/`, enter the SMTP password again, and accounts with an authenticator app must sign in with a recovery code (or an administrator resets their two-factor sign-in).

**Admin → Settings → Data storage** shows where `/data` is on the host: a **host folder** (set via `KEEPORT_DATA`, included in NAS backups) or a **Docker volume** (the default without `KEEPORT_DATA`, which NAS backup tools don't see). While the data is in a Docker volume or not mounted at all, the admin console shows a warning on every page, and the container log warns on every start.

> [!TIP]
> Your `.kdbx` files are ordinary KeePass files. Downloading them now and then from **Vault files** gives you an extra copy that any KeePass app can open.

### Move data from the Docker volume to a folder

If **Admin → Settings → Data storage** shows *Docker volume* — typically because `KEEPORT_DATA` was missing from `.env` during installation — move the data into a folder so Hyper Backup or Hybrid Backup Sync can include it. Example for Synology (QNAP: `/share/Container/…`, without `sudo`):

```bash
cd /volume1/docker/keeport

# 1. Stop KeePort
sudo docker compose stop

# 2. Copy the volume's contents into the folder and hand it to the container user
sudo mkdir -p /volume1/docker/keeport-data
sudo docker run --rm -v keeport_keeport-data:/from:ro -v /volume1/docker/keeport-data:/to alpine sh -c 'cp -a /from/. /to/'
sudo chown -R 1000:1000 /volume1/docker/keeport-data
sudo ls -la /volume1/docker/keeport-data      # keeport.db, vault/ and tls/ must be there
```

3. Set the folder in `.env` (an absolute path, without `#` in front):

   ```dotenv
   KEEPORT_DATA=/volume1/docker/keeport-data
   ```

4. Start KeePort and check that the folder is used — the output must read `bind /volume1/docker/keeport-data -> /data`:

   ```bash
   sudo docker compose up -d
   sudo docker inspect -f '{{range .Mounts}}{{.Type}} {{.Source}} -> {{.Destination}}{{"\n"}}{{end}}' keeport
   ```

5. Check that users, vaults and WebDAV credentials are still there and that a KeePass app still syncs. **Only then** remove the old volume: `sudo docker volume rm keeport_keeport-data`.

Use an absolute path for `KEEPORT_DATA`. A relative path such as `./keeport-data` is relative to the folder with `docker-compose.yml` and therefore ends up **inside** the KeePort folder, not next to it.

## ⚙️ Configuration reference

| Variable in `.env` | Default | Purpose |
|---|---|---|
| `KEEPORT_HTTP_HOST_PORT` | `8080` | Host port for the web vault and WebDAV. Use e.g. `8090` on QNAP, or `127.0.0.1:8080` when a reverse proxy on the same host is the only way in ([why](#proxy-on-the-same-nas-or-server-synology-qnap-caddynginx-on-the-host)). |
| `KEEPORT_DATA` | `keeport-data` | Docker volume name, or a folder for a bind mount (must belong to UID 1000). Use an absolute path; `./…` is relative to the KeePort folder. Check the result in **Admin → Settings → Data storage**. |
| `KEEPORT_BACKUP_PATH` | `keeport-backups` | Folder (or Docker volume) for the encrypted backups, mounted at `/backups`; must belong to UID 1000. Best on another disk or share, and not inside the KeePort folder or the `keeport-backups` folder of the update script. See [Backup & restore](#-backup--restore). |
| `KEEPORT_BACKUP_PASSPHRASE` | *(empty: no backups)* | Encrypts the backups, at least 16 characters. Keep it outside KeePort as well; without it no backup can be restored. |
| `KEEPORT_BACKUP_PASSPHRASE_FILE` | *(empty)* | Instead of the passphrase: a file inside the container that holds it, e.g. a Docker secret (`/run/secrets/keeport_backup`). |
| `TZ` | `UTC` | The server's time zone, e.g. `Europe/Berlin`; the daily backup runs at its time in this zone, also across the change to summer time. The times in the container log use it as well. |
| `KEEPORT_LOG_LEVEL` | `info` | How much KeePort writes to the container log: `debug`, `info`, `warning` or `error`. See [Reading the log](#-reading-the-log). |
| `KEEPORT_ADMIN_BIND` | `0.0.0.0` | Host address for the admin port — every network of the host by default; `127.0.0.1` or a VPN IP on servers with a public IP. See [who can reach the admin console](#who-can-reach-the-admin-console). |
| `KEEPORT_ADMIN_HTTPS` | `true` | Serve the admin console over HTTPS with a self-signed certificate. `false` if a reverse proxy does TLS. |
| `KEEPORT_ADMIN_TLS_HOSTS` | *(empty)* | Extra names/IPs for the admin certificate, comma-separated, e.g. `192.168.1.20, nas.local`. |
| `KEEPORT_FAVICON_DOWNLOAD` | `true` | Lets users store a website's icon in a vault entry ("Save website icon"). KeePort then fetches the icon once from the public site, only over HTTPS and never from addresses in your network. Set to `false` if the server has no internet access or must not contact other sites. |
| `KEEPORT_UPDATE_CHECK` | `true` | Every 12 hours KeePort reads its release list from `api.github.com` and tells administrators (and, if they want, web vault users) about a new version; administrators also get one e-mail per version if e-mail is set up. Administrators can turn it off under **Admin → Settings → Updates**; `false` turns it off for good, e.g. for a server without internet access. |
| `KEEPORT_ADMIN_HOST_PORT` | `8081` | Host port for the admin console, e.g. `8444` if `8081` is taken ([details](#ports-already-in-use)). The container side is always `8081`. |
| `KEEPORT_COOKIE_SECURE` | `false` | Set to `true` once KeePort is served over HTTPS (`yes`/`no` also work). |
| `KEEPORT_PASSKEY_RP_ID` / `KEEPORT_PASSKEY_ORIGINS` | *(empty: the page's domain)* | Only if passkeys fail behind your proxy: the domain (e.g. `vault.example.com`) and the address(es) users open (e.g. `https://vault.example.com`, comma-separated). |
| `KEEPORT_TRUSTED_PROXIES` | *(empty: loopback only)* | Reverse proxies whose `X-Forwarded-For` is accepted — `gateway` for a proxy on the same host, or IPs/CIDR networks, comma-separated. See [Trust your reverse proxy](#-trust-your-reverse-proxy). |

After changing `.env`, run `docker compose up -d` (with `sudo` on Synology).

### Request limits

Sign-in and first-run setup share a limit of **10 requests per minute per IP**; session checks and sign-out are exempt. WebDAV has its own limit of **60 requests per minute per IP**, applied before authentication. Change both at runtime in **Admin → Settings**; they are stored in SQLite and apply immediately. A `429 Too Many Requests` response includes `Retry-After`.

Limits apply per client address. Behind a reverse proxy, [trust the proxy](#-trust-your-reverse-proxy) — otherwise all devices share one quota.

## 📜 Reading the log

*Since 0.34* KeePort writes one line per event, with the time in the server's time zone (`TZ`), the level and the area:

```text
2026-12-07 09:13:58 INFO  [Start] KeePort 0.34.0 starting (time zone Europe/Berlin)
2026-12-07 09:13:58 INFO  [Start] Web vault and WebDAV: http on port 8080
2026-12-07 09:13:58 INFO  [Start] Admin console: https on port 8081 with a stored self-signed certificate (SHA-256 fingerprint AB:CD:…, valid until 2031-12-06). …
2026-12-07 09:13:58 INFO  [Start] Data: /data is the host folder /volume1/docker/keeport-data, 12 accounts, 9 vaults
2026-12-07 09:13:58 INFO  [Start] Backups: daily at 21:00 to /backups, kept 90 days, last successful backup 2026-12-06 21:00
2026-12-07 09:13:58 INFO  [Start] E-mail: smtp.example.com:587 starttls
2026-12-07 09:13:58 INFO  [Start] Trusted proxies: loopback, 172.22.0.1 (gateway)
2026-12-07 09:13:58 INFO  [Start] KeePort is ready.
2026-12-07 09:14:03 INFO  [Auth] LoginSucceeded: by anna, session Web vault, from 192.168.1.23
2026-12-07 09:15:41 WARN  [Auth] LoginFailed: by bob, session Admin console, Wrong password, from 192.168.1.50
2026-12-07 09:16:10 INFO  [WebDAV] WebDAV PUT /webdav/family.kdbx -> 201 (credential: anna/phone, …)
2026-12-07 09:16:10 INFO  [Vault] VaultSaved: by anna, vault family.kdbx, WebDAV · revision 42, from 192.168.1.23
```

Show it with `docker compose logs -f keeport` (with `sudo` on Synology), in **Container Manager → Container → keeport → Log** or in **Container Station → keeport → Logs**.

- **Start:** a summary of the version, ports, admin certificate, data, backups, e-mail and trusted proxies, then `KeePort is ready.` Before the first administrator exists, the [setup notice](#-first-steps-in-the-admin-console) with the token follows and repeats every 10 minutes.
- **Events:** everything the audit log (**Admin → Logs → Audit log**) records — sign-ins, changes by administrators, vault saves, secret links, backups and restores — as a short line with the account, the object and the IP address. Failures and changes to access (deleted users, changed roles, reset two-factor sign-in, restores) are `WARN`. The audit log in the admin console keeps the details and can be searched.
- **Background:** sent and failed e-mails (kind only, never the address), warnings to administrators, removed old versions and expired links, a new KeePort version.
- **WebDAV:** every request of a KeePass app, as before.
- **Errors:** an unexpected error is written with an ID such as `Error ID 1a2b3c4d`; the browser shows the same ID.

**Never in the log:** passwords, app passwords, session cookies, two-factor codes and secrets, vault contents, the SMTP password, the backup passphrase, e-mail addresses and the IDs of secret links. The only secret is the setup token, until the first administrator exists.

`KEEPORT_LOG_LEVEL=warning` keeps only warnings and errors; `debug` adds details for troubleshooting.

**fail2ban:** failed sign-ins look like `LoginFailed: by <name>, session <channel>, <reason>, from <IP>`, e.g. with the filter `failregex = \[Auth\] LoginFailed: .*, from <HOST>$`. Behind a reverse proxy, [trust it](#-trust-your-reverse-proxy) so the line shows the device's address.

## 🧯 Troubleshooting

| Symptom | What to do |
|---|---|
| "Secure connection required" or `randomBytes is not a function` | The page was opened over plain `http://` with an IP or host name. Use HTTPS or an SSH tunnel to `localhost` ([details](#-secure-connection-required)). |
| Data folder is empty in File Station, but the admin console shows vaults | The data is in a Docker volume because `KEEPORT_DATA` is not set. **Admin → Settings → Data storage** confirms it; [move it to a folder](#move-data-from-the-docker-volume-to-a-folder). |
| Container restarts again and again | Read the first lines of the log (`sudo docker compose logs keeport`, or **Container Manager → Container → keeport → Log**). A line starting with `KeePort cannot start:` names the setting in `.env` to fix. |
| No `setup token` in the log | An administrator already exists — the log says `First administrator … created; the setup token is no longer valid.` Sign in at `/admin`. |
| A request fails with "Error ID 1a2b3c4d" | Search the container log for the ID (`docker compose logs keeport \| grep 1a2b3c4d`); the line below it names the cause. Include it when you report a bug. |
| `The data in /data was last used by KeePort …` and the container stops | An older image was started on data of a newer KeePort. Set the newer version again (`KEEPORT_VERSION` in `.env`, or run the update script) — nothing was changed ([details](#versions-and-going-back)). |
| `KeePort cannot start: no admin port is set` | The container was started without `docker-compose.yml` and without an admin port. Use the `docker-compose.yml` of the release, or set `KeePort__AdminPorts__0=8081` and `ASPNETCORE_URLS=http://+:8080;http://+:8081` ([details](#-the-image)). |
| "Too many wrong codes for this account" | Ten wrong second-factor codes in 15 minutes lock the codes of that account for 15 minutes (*since 0.35.1*). Wait, then sign in again. If it was not you, change your password: someone knows it. |
| `KeePort cannot write to data directory` on start | The data folder must belong to UID/GID `1000:1000` (`chown -R 1000:1000 <folder>`). |
| `port is already allocated` or `address already in use` on start | Another program uses `8080` or `8081` on the host. Set `KEEPORT_HTTP_HOST_PORT` or `KEEPORT_ADMIN_HOST_PORT` in `.env` to a free port and run `docker compose up -d` ([details](#ports-already-in-use)). |
| Admin console returns `404` on port 8080 | Expected — the admin console only answers on the admin port (`8081`, or `KEEPORT_ADMIN_HOST_PORT`). |
| Admin console not reachable from your PC | Use **`https://`** — plain `http://` to the admin port fails ("connection reset", "sent an invalid response"). Check `KEEPORT_ADMIN_BIND` and that the admin host port matches. |
| Browser warns "connection is not private" on the admin console | Expected with the self-signed certificate — accept it once ([details](#the-admin-certificate-warning)). |
| Signed out right after signing in | You open KeePort over plain HTTP while `KEEPORT_COOKIE_SECURE=true`. Use the HTTPS address, or set it to `false` for LAN-only HTTP. |
| A KeePass app cannot save | Open **Logs → WebDAV logs** and check the `PUT`/`MOVE` right after the attempt: `404` on a temporary name = unknown naming pattern, `428` = the app neither sent `If-Match` nor downloaded the vault first, `412` = the vault changed on the server. |
| `412 Precondition Failed` | Someone saved in between. In KeePass2Android choose **Merge**; an admin can provide the conflict copy if needed. |
| `428 Precondition Required` | Reopen the vault from the server in the app, then save again. |
| `429 Too Many Requests` | Wait for `Retry-After`; *since 0.30* the sign-in pages show a card with a countdown. If all devices show the same address in the WebDAV log, [trust your reverse proxy](#-trust-your-reverse-proxy); otherwise raise the limits in **Admin → Settings**. |
| All devices show the same Client IP in the WebDAV log | That is your reverse proxy. Set `KEEPORT_TRUSTED_PROXIES=gateway` if it runs on the same host, otherwise add its address ([how](#-trust-your-reverse-proxy)). |
| Devices in your Wi-Fi show your own public IP in the WebDAV log | Your router sends the requests back in (NAT reflection) and replaces the address. Set up local DNS for the public name ([how](#devices-at-home-show-your-own-public-ip)). |
| No "Sign in with a passkey" button, or "Passkeys need the address with a domain name" | Open KeePort with its domain name over HTTPS, not with an IP address ([details](#passkeys)). |
| An e-mail does not arrive | Open **Logs → E-mail log**: *Sent* means the mail server accepted it (check spam and the right mailbox); *Retrying* or *Given up* shows the server's error. No entry at all: the e-mail was not due — security notifications go only to confirmed addresses, sign-in notices only for a new browser. |
| Lost phone, no recovery codes left | An administrator clicks **Reset 2FA** in **Users**. If you are the only administrator, run `keeport-admin reset-mfa <username>` in the container ([how](#locked-out-as-the-only-administrator)). |
| `KeePort cannot start: invalid KEEPORT_TRUSTED_PROXIES` | Fix the named entry: use `gateway` (only inside Docker), single IPs or CIDR networks such as `10.10.0.0/16`; catch-all entries like `0.0.0.0/0` are refused. |

## 🔍 What the server can and cannot see

| KeePort sees | KeePort never sees |
|---|---|
| Encrypted `.kdbx` bytes | Master passwords and key files |
| File names, sizes, revisions, timestamps | Entry titles, usernames, passwords |
| Users, permissions, WebDAV app password hashes | URLs, notes, TOTP secrets, attachments |
| WebDAV request metadata (see logs) | Anything inside the vault — decryption happens only in the browser or the KeePass app |
| Shared secrets: label, owner, vault, validity, views, recipient address | The content of a shared secret and the key in its link (unless KeePort e-mails the link; a recipient password is then required) |

**Outgoing connections.** By itself, the server contacts only `api.github.com`: every 12 hours it reads KeePort's public release list to tell administrators about new versions. GitHub sees the server's IP address — no version number, users or vault data are sent — and the release notes are not shown, only whether a release contains security fixes. Turn it off in **Admin → Settings → Updates** or for good with `KEEPORT_UPDATE_CHECK=false`. Everything else (website icons, e-mail) happens only when you set it up or a user asks for it.
