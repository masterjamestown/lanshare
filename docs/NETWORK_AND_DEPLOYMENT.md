# LANSHARE — Network Topology, Windows Setup, Client Guide & Troubleshooting

## 1. Network Topology

Four Windows laptops are connected via straight-through Cat5e/Cat6 Ethernet cables to a single unmanaged Ethernet switch. No router, DHCP server, or internet connection is required.

```
Laptop 1 (Server)  ──[Ethernet]──┐
  192.168.10.10 / 255.255.255.0  │
                                 ├──► [ Unmanaged Ethernet Switch ]
Laptop 2 (Client)  ──[Ethernet]──┤
  192.168.10.11 / 255.255.255.0  │
                                 │
Laptop 3 (Client)  ──[Ethernet]──┤
  192.168.10.12 / 255.255.255.0  │
                                 │
Laptop 4 (Client)  ──[Ethernet]──┘
  192.168.10.13 / 255.255.255.0
```

---

## 2. IPv4 Addressing Plan (Configurable, Not Hardcoded)

Because an unmanaged switch does not provide DHCP, assign static IPv4 addresses on the Ethernet adapter of each laptop. Leave **Default Gateway** and **DNS Server** blank (no internet routing is needed).

| Device | Role | IPv4 Address | Subnet Mask (Prefix) | Gateway / DNS |
| --- | --- | --- | --- | --- |
| **Laptop 1** | LANSHARE Server | `192.168.10.10` | `255.255.255.0` (`/24`) | Blank |
| **Laptop 2** | Client (Browser) | `192.168.10.11` | `255.255.255.0` (`/24`) | Blank |
| **Laptop 3** | Client (Browser) | `192.168.10.12` | `255.255.255.0` (`/24`) | Blank |
| **Laptop 4** | Client (Browser) | `192.168.10.13` | `255.255.255.0` (`/24`) | Blank |

> Any private RFC 1918 subnet works (for example `10.0.0.10–13 /24`), as long as all four laptops share the same subnet and unique host addresses.

### Option A: PowerShell Script (Administrator)

Run in an **Administrator PowerShell** window on each laptop (replace `"Ethernet"` with your adapter name from `Get-NetAdapter` if different):

```powershell
# Laptop 1 (Server)
.\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -IPAddress 192.168.10.10 -PrefixLength 24

# Laptop 2
.\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -IPAddress 192.168.10.11 -PrefixLength 24

# Laptop 3
.\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -IPAddress 192.168.10.12 -PrefixLength 24

# Laptop 4
.\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -IPAddress 192.168.10.13 -PrefixLength 24
```

To restore automatic IP (DHCP) after the demo:
```powershell
.\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -ResetToDHCP
```

### Option B: Windows Settings GUI
1. Open **Settings → Network & internet → Ethernet**.
2. Click **Edit** next to **IP assignment** → select **Manual** → turn on **IPv4**.
3. Enter the IP address (e.g., `192.168.10.10`) and Subnet mask (`255.255.255.0` or prefix length `24`). Leave Gateway and DNS empty.
4. Click **Save**.

---

## 3. Windows Server Setup (Laptop 1)

### Step 1 — Prepare Offline Build (Before Disconnecting from Internet)
1. Install **Node.js 22.13+ LTS** (or newer) on Laptop 1.
2. Open PowerShell in the `lanshare` folder:
   ```powershell
   npm install
   npm run build
   ```
3. (Optional) Copy `lanshare.config.example.json` to `lanshare.config.json` to customize `host`, `port`, or `dataDir`. Leaving `"host": "0.0.0.0"` binds all interfaces so both `localhost` and `192.168.10.10` work automatically.

### Step 2 — Configure Windows Defender Firewall
Windows blocks incoming connections to Node.js on port 8080 by default. Run PowerShell as **Administrator** on Laptop 1:

```powershell
cd lanshare
.\scripts\setup-firewall.ps1 -Port 8080
```

This creates an inbound TCP rule for port `8080` on both `Private` and `Public` profiles (Windows often classifies an isolated switch network as `Public` / "Unidentified network").

### Step 3 — Start & Stop the Server
- **Start**:
  ```powershell
  cd lanshare
  .\scripts\start-server.ps1
  ```
  (Or bind explicitly to `192.168.10.10`: `.\scripts\start-server.ps1 -BindHost 192.168.10.10 -Port 8080`.)
- **Verify startup**: The console prints the local URL (`http://localhost:8080`) and all LAN URLs (`http://192.168.10.10:8080`).
- **Shutdown cleanly**: Press `Ctrl+C` in the server PowerShell window. LANSHARE closes active SSE streams, flushes SQLite WAL, and exits cleanly.

### Step 4 — Persistent Storage & Backups
All persistent data lives inside `lanshare/data/` (or your configured `dataDir`):
- `data/lanshare.db` — SQLite metadata, folders, activity log, transfer history, settings, sessions.
- `data/files/` — Stored file contents named by server-generated UUIDs.
- `data/tmp/` — Temporary partial uploads (cleared automatically on startup).

To back up LANSHARE, stop the server and copy the entire `data/` directory.

---

## 4. Client Instructions (Laptops 2–4)

No software installation is needed on Laptops 2–4.

1. Plug the Ethernet cable into the switch and verify the static IPv4 address (`192.168.10.11`, `.12`, or `.13`).
2. Open **Microsoft Edge**, **Google Chrome**, or **Mozilla Firefox**.
3. Type the server URL in the address bar:
   ```
   http://192.168.10.10:8080
   ```
4. If Access Protection is enabled, enter the shared password provided by the Laptop 1 operator.
5. (Recommended) Open **Devices** in the left sidebar and set a clear label such as `Laptop 2 - Alex` so uploads and activity logs identify each laptop clearly.

---

## 5. Troubleshooting

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| Browser on Laptop 2–4 times out (`ERR_CONNECTION_TIMED_OUT`) | Windows Firewall on Laptop 1 is blocking port `8080` (especially on `Public` profile). | Run `.\scripts\setup-firewall.ps1 -Port 8080` as Administrator on Laptop 1. Verify with `Test-NetConnection 192.168.10.10 -Port 8080` from Laptop 2. |
| `ping 192.168.10.10` fails (`Request timed out` or `Destination host unreachable`) | Wrong subnet, cable unplugged, or Windows assigned an APIPA `169.254.x.x` address. | Check Ethernet link LEDs on the switch. Run `ipconfig` on both laptops and confirm both are in `192.168.10.x` with mask `255.255.255.0`. Note: Windows Firewall may block ICMP echo (ping) even when TCP 8080 works—test with `Test-NetConnection 192.168.10.10 -Port 8080`. |
| Server prints `EADDRINUSE` on startup | Another program is already using port `8080`. | Stop the conflicting process or start LANSHARE on another port: `.\scripts\start-server.ps1 -Port 8090` (and add a firewall rule for `8090`). |
| Server prints `EADDRNOTAVAIL` | `LANSHARE_HOST` / `host` is set to an IP not assigned to any adapter on Laptop 1. | Check `ipconfig` or use `-BindHost 0.0.0.0`. |
| Upload fails with `413` or `415` | File exceeds configured size limit, extension is not in the allowlist, extension is a blocked executable, or file content doesn't match its extension. | Check **Settings → Upload limits & allowed file types** on Laptop 1. |
| Live updates show "Reconnecting…" | Ethernet cable unplugged or server restarted. | Reconnect cable or restart server. LANSHARE automatically reconnects and refreshes the current page once the server responds. |
| Laptop still tries to use Wi-Fi instead of Ethernet | Conflicting Wi-Fi subnet (`192.168.10.x`) or lower metric. | Temporarily turn off Wi-Fi during the offline LAN demo, or use an unused subnet like `192.168.50.x`. |
