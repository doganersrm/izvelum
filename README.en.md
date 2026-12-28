# Izvelum

**Know your network's rhythm. See what changes.**

English · [Türkçe](README.md)

Izvelum is a self-hosted network behavior analytics app for small IT and security teams. It compares each computer's traffic with its own history and explains deviations with a transparent score. Data stays on the organization's own server; no telemetry is sent anywhere. The interface is in Turkish.

> **Pilot release.** Being trialled in real organizations; expect rough edges. No warranty.

![Overview](docs/images/home-dark.png)

## Features

- **Per-device baseline:** each computer is compared with its own last 14 days. Volume increase, new destination, unusual hour and new service add up to a score.
- **Incident review:** the real connections of that 15-minute slot appear as a draggable map; clicking a node filters the connection list to that destination.
- **Browse the past:** step through days with the arrows or pick one in the calendar; charts, numbers and lists follow. Days with incidents are marked.
- **Fast triage:** the list opens on open incidents, saving moves on to the next one, and several can be decided at once. Hover a closed incident to see the decision, who made it and the note.
- **Alert rules:** passive hours, high volume, high usage, daily total, new destination, new program, silent agent.
- **Reports:** interactive 7- and 30-day reports, pilot metrics (false-alarm rate, decision time) and an A4 PDF.
- **Windows agent:** deploy with a one-line PowerShell command or GPO. Never reads packet contents.
- **Accounts:** roles, device groups, group-based access, TOTP two-factor authentication, audit log.
- **Install and update:** one-click Windows install, HTTPS with its own root certificate, tested automatic updates with rollback.

![Incident log: open and closed incidents](docs/images/events.png)

<p>
  <img src="docs/images/incident.png" width="49%" alt="Incident page with connection map">
  <img src="docs/images/traffic.png" width="49%" alt="Connections window">
</p>
<p>
  <img src="docs/images/reports.png" width="49%" alt="Reports">
  <img src="docs/images/reports-pilot.png" width="49%" alt="Pilot metrics and highlighted incidents">
</p>
<p>
  <img src="docs/images/report-pdf.png" width="49%" alt="Downloaded PDF report">
  <img src="docs/images/agents.png" width="49%" alt="Agents and storage">
</p>

## Install (Windows server)

1. Download the repository and double-click **Kur.cmd** (asks for administrator rights). It installs Node.js if needed, sets Izvelum up as a background task and opens ports 4310 (HTTPS) and 4311 (certificate page) for Domain and Private networks.
2. Open the address it prints: `https://<server>:4310`. To remove the browser warning, add the root certificate once from `http://<server>:4311`.
3. Enter the setup password (shown on screen and in `C:\ProgramData\Izvelum\veri\kurulum-sifresi.txt`) and create the administrator account.

**Updates:** the server checks GitHub every 10 minutes. The default **stable** channel only takes released `v*` versions; the **test** channel follows `main`. The Windows agent follows the same channel. A new version is tested first and the database is backed up; if it fails to start, Izvelum rolls back on its own.

| Command (in `uygulama`) | What it does |
|---|---|
| `npm run service:status` / `service:logs` | Status, version, recent logs |
| `npm run service:update` | Checks for an update now |
| `npm run service:channel:stable` / `service:channel:test` | Switches channel |
| `npm run service:support` | Writes a support bundle to the desktop (no database or passwords) |

Uninstall with **Kaldir.cmd**. For Linux see `uygulama/scripts/izvelum.service`.

## Windows agent

1. In Izvelum: account menu → **Ajanlar ve depolama** → **Windows Key**. Pick the address computers can reach; the panel gives a two-line command.
2. **One computer:** run line 1 in an administrator PowerShell.
3. **All computers:** GPO → Computer Configuration → Preferences → Scheduled Tasks → **Immediate Task**; user `NT AUTHORITY\System`, highest privileges; action `powershell.exe` with line 2 as arguments.

The agent (0.3.0 and later) checks the server hourly and updates itself. A new version is tested first and rolled back if it repeatedly fails to start. For older agents installed by hand, run line 1 once more; GPO installs move over on their own. The agent is not code-signed yet; if antivirus complains, add an exclusion for `C:\Program Files\IzvelumAjan\izvelum-ajan.exe`.

**Collects:** computer name and IP, the program making the connection, remote address, port, domain, bytes sent and received.
**Never collects:** content, full URLs, user names, screen, keyboard. Data only goes to the organization's own server.

Details are kept 30 days and 15-minute summaries 395 days (adjustable). After revoking an agent, **Verisini sil** permanently deletes everything stored for that computer.

**Privacy:** the organization deploying Izvelum is the data controller. Inform employees before installing the agent, and have incidents reviewed by an authorized person before any decision about someone.

## Development

Requires Node.js 24+. Rust for the agent.

```powershell
cd uygulama
npm ci
npm run demo      # runs with sample data
npm test
```

```text
uygulama/   Interface (React), API (Fastify), analysis engine, SQLite, tests
agent/      Windows agent (Rust, ETW)
collector/  Telemetry validation
marka/      Logo, fonts and their licenses
```

## Reporting issues and vulnerabilities

Open a GitHub issue and attach the support bundle from `npm run service:support` (check it before sharing). Don't post security problems publicly; report them privately via **Security → Report a vulnerability** on the repository page.

<p>
  <img src="docs/images/mobile.png" width="200" alt="Mobile: overview">
  <img src="docs/images/mobile-reports.png" width="200" alt="Mobile: reports">
</p>

## License

[GNU AGPL-3.0](LICENSE). You may use, modify and redistribute it; if you offer a modified version over a network, you must share its source under the same license. No warranty. Font and icon licenses: [marka/LISANSLAR.txt](marka/LISANSLAR.txt).
