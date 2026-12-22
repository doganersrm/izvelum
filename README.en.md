# Izvelum

**Know your network's rhythm. See what changes.**

English · [Türkçe](README.md)

Izvelum is a local network behavior analytics application for small IT and security teams. It compares each device's network traffic today with its own 14-day history and explains every deviation with a transparent score. Decisions and notifications stay in a local database, and nothing is sent to an external service.

> **Pilot release.** Izvelum is still being trialled in real organizations. Expect rough edges; there is no warranty (see [License](#license)). The interface is in Turkish.

![Home: every device is its own strand](docs/images/home-dark.png)

## What it does

| | |
|---|---|
| **A trace for every device** | Each device has its own line in the main chart. Click a line or a moment, and the whole screen filters to that device or that 15-minute slot. |
| **Explainable scores** | Volume increase +40 · new destination +25 · unusual time +20 · new service +15. The score tells you how much attention something needs, not how likely an attack is. |
| **Accounts and roles** | An administrator account is created on first run. The administrator adds users, groups devices and decides who sees which devices. |
| **Two-factor authentication** | Every account can turn on TOTP 2FA with Google Authenticator, Microsoft Authenticator or a similar app. It is optional. |
| **Alert rules and notifications** | Passive hours, high volume, high usage, daily total, new destination and anomaly score rules. Notifications collect under the bell in the header. |
| **Incident review** | Every incident shows the real connections of that 15 minutes as a draggable map. Clicking a node opens the Connections window filtered to that destination. |
| **Connections** | Search and sort by program, destination, port and domain, from 15 minutes up to 7 days. |
| **Reports** | Interactive 7- and 30-day reports, pilot metrics and a downloadable A4 PDF. |
| **Windows agent** | Install with a one-line PowerShell command or GPO; per-program, per-destination measurement without reading packet contents. |
| **HTTPS on your network** | A one-time setup password, address and port selection, and a root certificate of its own. Data stays in SQLite, and there are no external calls. |

<p>
  <img src="docs/images/device-profile.png" width="49%" alt="Device profile: behavior dial and heat map">
  <img src="docs/images/incident.png" width="49%" alt="Incident: connection flow and priority score">
</p>

## Quick start

> **To install on a server**, double-click **Kur.cmd** in the folder: it installs Izvelum, runs it in the background and picks up GitHub updates on its own. Details: [Running in the background](#running-in-the-background-on-a-server). The steps below are for development and trying it out.

You need Node.js 24+ and npm 11+. Rust stable is only needed to build the agent, not the web application.

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\uygulama'
npm ci
npm run demo
```

On start, the server prints its addresses, the certificate page and a **one-time setup password**:

```text
İzvelum hazır:
  https://192.168.1.20:4310
  https://127.0.0.1:4310
Sertifika sayfası: http://192.168.1.20:4311
Kök sertifika SHA-256: 28:3A:0C:…
┌──────────────────────────────────────────────────────────┐
│  İLK KURULUM ŞİFRESİ (tek kullanımlık)                   │
│  AbCdE-fGhJk-…                                           │
└──────────────────────────────────────────────────────────┘
Bu şifre ayrıca data/kurulum-sifresi.txt dosyasına yazıldı.
```

On first start, Izvelum serves **HTTPS on all network interfaces**, so you can run setup from another computer on the same network.

### First run (3 steps)

1. **Setup password.** Enter the password from the console or from `data/kurulum-sifresi.txt`. It is single-use: it stops working once the first administrator exists, and the file is deleted. If the server restarts before setup finishes, a new password is generated.
2. **Administrator account.** Set your name, username and permanent password (at least 10 characters, with a letter and a digit).
3. **Network and certificate.** Choose the address and port Izvelum serves on, and download the root certificate. You can skip this step and keep the defaults.

<p>
  <img src="docs/images/setup.png" width="49%" alt="One-time setup password">
  <img src="docs/images/setup-admin.png" width="49%" alt="Administrator account">
</p>

## Network and certificate

Installed on a server or a desktop, Izvelum stays reachable from the network for as long as it runs. Change the settings in the last setup step, or later under **Account → Network and certificate**:

- **All network interfaces (automatic):** reachable on every IP address of the machine, and keeps working when DHCP changes the address. This is the default.
- **A specific address:** pick an interface from the list or type an IP. Use this on machines with several network cards or a static IP.
- **HTTPS port** (default 4310) and **certificate page port** (default 4311, 0 turns it off).
- **Extra host names:** DNS names that point to the server (e.g. `izvelum.company.local`). They are added to the certificate as well.

**A wrong setting can't lock you out.** A change is tried immediately and the browser moves to the new address. If the new address isn't confirmed within 60 seconds, the previous setting comes back on its own.

<p>
  <img src="docs/images/setup-network.png" width="49%" alt="Network step during setup">
  <img src="docs/images/network-trying.png" width="49%" alt="Trying the new address, confirm within 60 seconds">
</p>

### Root certificate

On first start, Izvelum creates its own root certificate (CA) and signs the server certificate with it. Add the root certificate to your browser or operating system **once**, and Izvelum opens without warnings. If the IP address, port or host name changes, you don't need to add it again: the server certificate is re-signed by the same root.

- **Certificate page:** `http://<server>:4311` serves the root certificate together with setup steps for Chrome/Edge, Firefox, macOS and Linux. Every other request on that port is redirected to HTTPS.
- You can also download the certificate from the Network and certificate screen. Before adding it, check that its SHA-256 fingerprint matches the one Izvelum shows.
- **Windows (Chrome and Edge):** double-click the file → Install Certificate → Current User → Trusted Root Certification Authorities.
- **Firefox:** Settings → Privacy & Security → View Certificates → Authorities → Import → “Trust this CA to identify websites”.

<p>
  <img src="docs/images/network-settings.png" width="49%" alt="Network and certificate settings">
  <img src="docs/images/cert-page.png" width="49%" alt="Certificate download page">
</p>

## Running in the background on a server

`npm run demo` keeps Izvelum running only while the console window stays open. To keep it running on a server, install it as a service.

### Windows (one-click install)

No commands needed. Double-click the files in the Izvelum folder:

| File | What it does |
|---|---|
| **Kur.cmd** | Installs, runs in the background and turns on automatic updates. Safe to run again. |
| **Guncelle.cmd** | Checks GitHub for the latest version right away and installs it if there is one. |
| **Kaldir.cmd** | Uninstalls. Asks before deleting data. |

Windows asks for administrator permission (UAC). **Kur.cmd** does the following:

1. Installs Node.js with `winget` if it is missing or too old.
2. Checks that it can reach the repository on GitHub. The repository is public, so no token is needed. (If you install from your own private copy, it asks for a read token; see below.)
3. Copies and builds the app under `C:\Program Files\Izvelum`. Data lives in `C:\ProgramData\Izvelum\veri`. If an earlier install ran from the repository folder, its database and certificate are moved here, so accounts and the root certificate you added to browsers stay the same.
4. Adds two Task Scheduler tasks:
   - **Izvelum:** runs the server when Windows starts, with nobody signed in, under the low-privilege **LOCAL SERVICE** account. If the server stops, it restarts within seconds.
   - **IzvelumGuncelleme:** checks GitHub for a new version every 10 minutes (depending on the channel, see below).
5. Opens the HTTPS and certificate page ports in the firewall for Domain and Private networks.
6. Starts Izvelum and shows its addresses, plus the one-time setup password on a fresh install.

#### Automatic updates

The server follows one of two channels:

| Channel | What arrives | For |
|---|---|---|
| **kararlı** (stable) | Released versions only: the highest `v1.2.3` tag on GitHub | Default for new installs; organizations |
| **deneme** (test) | Every push to `main`, within 10 minutes | Development and test servers |

Switch with `npm run service:channel:stable` or `npm run service:channel:test` in the `uygulama` folder. The stable channel never moves to older code than what is running. Releases are listed on the [Releases](https://github.com/doganersrm/izvelum/releases) page.

Updates are equally careful on both channels:

1. The new version is downloaded to its own folder, built and **tested**. If any of these fail, the running version is left alone.
2. If the tests pass, the service stops, **the database is backed up** and the new version starts.
3. If the new version does not answer within 90 seconds, Izvelum **rolls back to the old version and the database backup on its own**. That version is not tried again.

The last 3 versions and the last 5 database backups are kept. Update log: `C:\ProgramData\Izvelum\guncelleme\guncelleme.log`.

#### GitHub read token for a private copy

This repository is public, so no token is needed. If you install from a private copy (the `depo` value in `C:\ProgramData\Izvelum\guncelleme\ayarlar.json`), the server needs read access:

1. GitHub > **Settings** > **Developer settings** > **Fine-grained tokens** > **Generate new token**.
2. **Repository access:** *Only select repositories* > your repository.
3. **Permissions:** *Contents* > **Read-only**. Grant nothing else.
4. Create it and paste it when Kur.cmd asks.

The token is encrypted with Windows DPAPI and stored in a folder only administrators and SYSTEM can open.

#### Commands (optional)

In the `uygulama` folder:

| Command | What it does |
|---|---|
| `npm run service:status` | Version, state, addresses, last update check |
| `npm run service:logs` | Recent log lines |
| `npm run service:update` | Checks for an update right away |
| `npm run service:restart` | Restarts |
| `npm run service:stop` | Stops |
| `npm run service:firewall` | Updates the firewall rule after a port change |
| `npm run service:channel:stable` / `service:channel:test` | Switches the update channel |
| `npm run service:support` | Writes a support bundle (diagnostic logs) to the desktop; no database, keys or passwords |

To turn automatic updates off: `powershell -ExecutionPolicy Bypass -File scripts\izvelum.ps1 otomatik-kapat` (`otomatik-ac` turns them back on).

> If you change the port in the interface, run `npm run service:firewall` so remote computers can still connect. Otherwise the firewall keeps the new port closed, the 60-second confirmation never arrives, and the old setting comes back.

### Linux (systemd)

Follow the steps at the top of `scripts/izvelum.service`. In short: create an `izvelum` system user, put the application under `/opt/izvelum`, copy the unit to `/etc/systemd/system/` and run `sudo systemctl enable --now izvelum`. Use `journalctl -u izvelum -f` for logs.

### Firewall (manual)

The service install adds the firewall rule for you. If you run Izvelum from a console instead, Windows may ask whether Node.js can accept connections. Allow it on **private networks**, or add the rule yourself:

```powershell
New-NetFirewallRule -DisplayName 'Izvelum' -Direction Inbound -Protocol TCP -LocalPort 4310,4311 -Action Allow -Profile Private
```

### Recovery and environment variables

| Variable | Effect |
|---|---|
| `IZVELUM_BIND` | `all` or an IP. Overrides the stored address. |
| `IZVELUM_PORT` | HTTPS port. |
| `IZVELUM_HTTP_PORT` | Certificate page port (`0` = off). |
| `IZVELUM_DB` | Path of the database file. Certificates and the setup password go to the same folder. |

While any of the network variables is set, the network setting can't be changed from the interface. For example, if a setting has left you unable to connect:

```powershell
$env:IZVELUM_BIND = '127.0.0.1'; $env:IZVELUM_PORT = '4310'; npm run demo
```

If the stored address can't be opened (for example, the chosen IP no longer exists on the machine), the server starts with the default setting.

## Incident review

The **Olaylar** (incidents) page lists every incident by priority and decision. Open one to see:

- **Connection map:** each destination the source computer contacted in that 15-minute slot is a node; its size and ripple follow the amount of data sent. Drag nodes around; hover for a one-line summary of what was sent and received.
- Clicking a node opens the **Bağlantılar** (connections) window filtered to that destination. Search and sort by program, destination, port and domain, and widen the window from 15 minutes to 7 days.
- **Decision:** in review, planned activity, suspicious or false alarm. Decisions are stored with a note and a version.

<p>
  <img src="docs/images/events.png" width="49%" alt="Incident list">
  <img src="docs/images/traffic.png" width="49%" alt="Connections window">
</p>

## Real data from computers: the Windows agent

`izvelum-ajan.exe` runs on each computer as a small Windows service (`IzvelumAjan`). It reads which program sends how much data to which address from Windows' own event tracing (ETW), summarizes it every minute and sends it to Izvelum, compressed. It does not capture packets or read content. If the server is unreachable it queues data on disk (up to 50 MB). The Izvelum server downloads the agent from GitHub Releases and hands it out to computers itself.

1. In Izvelum: account menu → **Ajanlar ve depolama** → **Windows Key**. Pick the address computers can reach. The panel gives two lines containing the server address, the root certificate fingerprint and the key (shown once).
2. **Try one computer:** paste line 1 into an administrator PowerShell.
3. **All computers (Active Directory):** a logon script cannot install services, so use a task that runs as the computer. In a new GPO: **Computer Configuration → Preferences → Control Panel Settings → Scheduled Tasks → New → Immediate Task (At least Windows 7)**; user `NT AUTHORITY\System`, run whether or not a user is signed in, with highest privileges; action: start `powershell.exe` with line 2 as arguments.

The line runs on every policy refresh; it does nothing if the agent is current and installs a newer one if the server has it. On a computer: `izvelum-ajan.exe durum` (status), `dene` (collects for 70 s without installing), `kaldir` (uninstall; `--veriyi-sil` also removes settings and queue).

> The agent is currently not code-signed. Some antivirus products may flag it; add an exclusion for `C:\Program Files\IzvelumAjan\izvelum-ajan.exe` if needed. Every release ships a `.sha256` file. The build signs the agent automatically once `WINDOWS_CERT_PFX` and `WINDOWS_CERT_PASSWORD` secrets are set.

![Agents and storage panel](docs/images/agents.png)

### What the agent collects, and what it doesn't

| Collected | Not collected |
|---|---|
| Computer name, domain, Windows machine ID, OS, agent version, last IP | Packet, file, email, message or web page content; passwords |
| The program making the connection (`chrome.exe`) | Full URLs: only the domain name is seen, HTTPS is not decrypted |
| Remote address, port, protocol and DNS name | The signed-in user's name |
| Bytes sent and received, connection count | Screen, camera, microphone, keyboard, clipboard, location |
| Queried domain names and counts | Loopback, link-local and multicast traffic |

Data goes only to the organization's own Izvelum server over HTTPS pinned to its own root certificate; never to the developers or a cloud service. The full wire format: `agent/src/protocol.rs`.

**Retention (defaults, adjustable in Ajanlar ve depolama):** program, destination and domain details 30 days; 15-minute summaries 395 days; per-device daily totals forever; intervals that are evidence for an incident until the incident is deleted.

**Stopping and deleting:** **İptal et** (revoke) stops an agent from sending; **Geri al** re-enables it. After revoking, **Verisini sil** on the same row (type `SİL` to confirm) permanently deletes everything the server holds for that computer in one transaction; the audit log keeps only the fact of the deletion. A deleted agent is no longer recognized and stops collecting.

**Personal data:** the agent collects no user names, but when a computer is assigned to an employee the data can be linked to that person. The organization that deploys Izvelum is the data controller: inform employees before installing the agent (purpose, data collected, retention, who has access, how to make requests) and have incidents reviewed by an authorized person before any decision about someone.

## Users, groups and assignments

Say you run a 1,000-device network and want each analyst to watch 100 devices. Or you want one person on servers and another on workstations. Here is how:

- In **Device groups**, put devices into groups. One click selects every device of a kind (server, workstation, laptop…) or a zone.
- In **Users**, assign one or more groups to each analyst. You can also assign single devices on top of the groups.
- **Administrators** see every device. **Analysts** see the data, incidents and notifications of their assigned groups and devices only. The server enforces this, not just the interface.
- New users get a temporary password, and they must change it at first sign-in.

<p>
  <img src="docs/images/user-form.png" width="49%" alt="Add user: group and device assignment">
  <img src="docs/images/group-form.png" width="49%" alt="Create a device group">
</p>

## Two-factor authentication (2FA)

Go to **Account → Security → Create QR code**. Scan the code with an authenticator app and enter the 6-digit code it shows. From then on, every sign-in asks for a code after the password. Turning 2FA off requires the password, and an administrator can reset 2FA for a user who lost their phone.

![2FA setup](docs/images/mfa-qr.png)

## Alert rules and notifications

Rules run against the current day's 15-minute send records. Each rule creates at most one notification per device per day, so you won't get flooded. A rule covers all devices or a single group, and its severity is **Low**, **Medium** or **High**.

| Rule | Fires when | Settings |
|---|---|---|
| Passive-hours traffic | Traffic over a threshold during set hours (e.g. 22:00–07:00) | Start, end, minimum MB per 15 min |
| High volume | One 15-minute slot sends more than the threshold | Threshold (MB) |
| High usage | Sending rises to a multiple of the device's own normal | Multiplier, minimum MB |
| Daily total | The day's total sending passes the threshold | Daily threshold (MB) |
| New destination | A connection to a destination not seen in the previous 14 days | – |
| Anomaly score | The analysis engine's score passes the threshold | Minimum score |

Notifications collect under the **bell** in the header, and the unread count refreshes every minute. Clicking a notification opens the device's profile at the matching 15-minute slot.

<p>
  <img src="docs/images/notifications.png" width="49%" alt="Notifications">
  <img src="docs/images/alert-rules.png" width="49%" alt="Alert rules">
</p>

## Reports

**Raporlar** (reports) summarizes the last 7 or 30 days: total data sent, active devices, daily volume and incidents, an hourly heat map, top devices, programs and domains, incident breakdown and highlighted incidents. **Pilot metrics** show the share of incidents reviewed and closed, the false-alarm rate and the median time from an incident opening to its first decision. **PDF indir** downloads the same data as a print-ready A4 report. Analysts only see reports for the devices assigned to them.

<p>
  <img src="docs/images/reports.png" width="49%" alt="Reports screen">
  <img src="docs/images/report-pdf.png" width="49%" alt="Downloaded PDF report">
</p>

## Account menu

The avatar in the top-right corner opens the account menu. It holds:

- **Profile:** display name, email and profile photo. The photo is cropped square and scaled to 160 px in the browser.
- **Security:** 2FA and password change.
- **Notifications** and **Alert rules.**
- **Sources:** the connection plan (Active Directory, Sysmon, Wazuh, FortiGate…).
- **Administration** (administrators only): users and device groups.

<p>
  <img src="docs/images/account-menu.png" width="49%" alt="Account menu">
  <img src="docs/images/home-light.png" width="49%" alt="Light theme">
</p>

On mobile, the same features fit a 390 px layout:

<p>
  <img src="docs/images/mobile.png" width="260" alt="Mobile view: overview">
  <img src="docs/images/mobile-reports.png" width="260" alt="Mobile view: reports">
</p>

## Security model

- Passwords are hashed with **scrypt** (N=2¹⁵, r=8, p=1, random salt).
- The session cookie is `HttpOnly` and `SameSite=Strict`, and only its SHA-256 hash is stored. A session ends after 12 hours, or after 2 hours idle.
- Five failed sign-ins lock the account for 15 minutes. Sign-in, setup, 2FA and password endpoints also have tight rate limits.
- TOTP follows RFC 6238 (SHA-1, 30 s, 6 digits). The same code cannot be used twice.
- Connections use HTTPS (TLS 1.2+, ECDSA P-256), and cookies are `Secure`. The root certificate's private key is stored in `data/tls/ca.key` and is never sent anywhere. Protect this file.
- The setup password is never stored in plain text, only its SHA-256 hash.
- The server checks Host and Origin, protects against CSRF with double-submit tokens, and applies a strict Content Security Policy, parameterized SQL and request size limits.
- Every account and rule change is written to the audit log.

### Reporting a vulnerability

Please don't open a public issue for security problems. Report them privately via **Security → Report a vulnerability** on the GitHub repository page.

## Reporting a problem

1. On the server, in the `uygulama` folder, run `npm run service:status` and `npm run service:logs`.
2. `npm run service:support` writes a support bundle (`Izvelum-destek-<date>.zip`) to the desktop: status, version, system info, recent logs and task info. It contains **no** database, certificate keys or passwords. Logs may include device names and IP addresses; check before sharing.
3. Open a GitHub issue: what you did, what you expected, what happened, when, and the version (shown in the "İzvelum hakkında" window or by `service:status`).

For agent problems, `C:\ProgramData\IzvelumAjan\ajan.log` on the computer helps too.

## Checks

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\uygulama'
npm run typecheck
npm run build
npm test
```

If you have the Rust toolchain:

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\agent'
cargo test
```

## Repository layout

```text
uygulama/   React interface, Fastify API, analysis engine, SQLite and tests
agent/      Windows agent (Rust, ETW)
collector/  Versioned telemetry validation and batch processing
docs/       Screenshots
ornek/      Deterministic synthetic inventory and measurements
marka/      Logo, local fonts and their licenses
referans/   Desktop, mobile, light and dark design references
Kur.cmd     Windows install + automatic updates (Guncelle.cmd, Kaldir.cmd)
```

`Izvelum.html` is the original interactive design prototype. The application itself lives in `uygulama/`.

## Data and status

The demo data is synthetic. Every run produces the same 24 devices, 4 incidents and scores of 80, 45, 40 and 25. Don't commit real organization logs, packet captures, passwords, certificates or databases. Generated SQLite files are excluded by `.gitignore`.

## License

Copyright (C) 2026 Izvelum contributors.

Izvelum is licensed under the [GNU Affero General Public License v3](LICENSE) (AGPL-3.0-or-later). You may use, modify and redistribute it. If you offer a modified version to others over a network, you must make that version's source code available to its users under the same license.

The software comes **without any warranty**; see sections 15 and 16 of the license. Izvelum is an alerting and review tool; it does not replace a firewall, endpoint protection or backups.

Fonts (SIL Open Font License 1.1) and icons (Lucide, ISC) are distributed under their own licenses: [marka/LISANSLAR.txt](marka/LISANSLAR.txt).
