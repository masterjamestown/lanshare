# LANSHARE — Files. Connected. Shared.

A professional, offline-capable web-based LAN file-sharing and management system designed for four Windows laptops connected through an Ethernet switch. **Laptop 1** hosts the web interface, API server, SQLite metadata database, and local file storage. **Laptops 2–4** connect using only a modern web browser — no client installation, no cloud services, and no internet connection required during operation.

---

## Key Features

- **Dashboard** — Real-time file and folder counts, storage usage and server disk capacity, active transfers, connected devices, recent uploads/downloads, and copyable LAN connection URLs.
- **File Management** — Single and multi-file upload, drag-and-drop, streaming download with HTTP Range resume support, rename (extension-locked), move, recursive folder creation/organization, full-text search, category filtering, sorting, pagination, metadata view, and safe inline previews (images, PDF, text/code, audio, video).
- **Transfer Management** — Client-side upload queue (up to 3 concurrent uploads with progress, cancel, and retry) plus server-wide transfer history with `active`, `completed`, `failed`, and `interrupted` tracking.
- **Live Synchronization** — Server-Sent Events (`/api/events`) keep all connected browsers synchronized in real time with automatic exponential-backoff reconnection and refresh-on-reconnect.
- **Connected Devices** — Live device list showing IPv4 address, custom device label, connection status, tab count, and last activity.
- **Activity Log** — Filterable, searchable audit log for file/folder operations, transfers, connections, authentication, and settings changes.
- **Settings & Access Protection** — Server info, storage location display, configurable maximum file size, configurable allowed file extensions (with permanent blocking of executable types), and optional shared-password access protection with HTTP-only session cookies and brute-force lockout.

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 8, TypeScript, Tailwind CSS v4, self-hosted `@fontsource-variable/inter` |
| Backend | Node.js (v22.13+ / v26), Express 5, TypeScript, `busboy` streaming multipart parser |
| Database | Built-in `node:sqlite` (`DatabaseSync`) with WAL mode and foreign keys |
| Storage | Local filesystem (`data/files/<uuid>`) with atomic temp-to-final rename |
| Live Updates | Server-Sent Events (SSE) |
| Automation | PowerShell 5.1 scripts (`scripts/`) |

---

## Quick Start (Laptop 1 — Server)

> **Prerequisites:** Node.js 22.13+ installed on Laptop 1. Run `npm install` and `npm run build` once while online (or copy a pre-built folder) before disconnecting from the internet.

```powershell
cd lanshare
npm install
npm run build
.\scripts\start-server.ps1
```

Or specify a LAN IPv4 address and port explicitly:

```powershell
.\scripts\start-server.ps1 -BindHost 192.168.10.10 -Port 8080
```

To allow Laptops 2–4 through Windows Defender Firewall (run PowerShell as **Administrator**):

```powershell
.\scripts\setup-firewall.ps1 -Port 8080
```

Then open `http://192.168.10.10:8080` in Chrome, Edge, or Firefox on Laptops 2–4.

---

## Configuration

Copy `lanshare.config.example.json` to `lanshare.config.json` (optional). Configuration precedence is:

1. Environment variables (`LANSHARE_HOST`, `LANSHARE_PORT`, `LANSHARE_DATA_DIR`, `LANSHARE_ACCESS_PASSWORD`)
2. `lanshare.config.json`
3. Defaults (`host: "0.0.0.0"`, `port: 8080`, `dataDir: "data"`)

---

## Scripts

| Command / Script | Purpose |
| --- | --- |
| `npm run build` | Type-check and build both `client/dist` and `server/dist` |
| `npm run typecheck` | Run TypeScript type-checking for server and client |
| `npm test` | Run all automated backend tests (`server/test/*.test.ts`) |
| `npm start` | Start the compiled production server (`node server/dist/index.js`) |
| `.\scripts\start-server.ps1` | Build if needed and start LANSHARE with optional host/port/dataDir parameters |
| `.\scripts\setup-firewall.ps1` | Add (or `-Remove`) Windows Defender Firewall inbound TCP rule |
| `.\scripts\configure-static-ip.ps1` | Set a static IPv4 address on an Ethernet adapter (or `-ResetToDHCP`) |

---

## Documentation

- [Architecture & Database Schema](docs/ARCHITECTURE.md)
- [REST & SSE API Reference](docs/API.md)
- [Network Topology, Windows Setup, Client Guide & Troubleshooting](docs/NETWORK_AND_DEPLOYMENT.md)
- [Final Demonstration Guide & Physical 4-Laptop LAN Checklist](docs/DEMO_AND_PHYSICAL_TEST_GUIDE.md)
- [Automated Test Report](docs/TEST_REPORT.md)
