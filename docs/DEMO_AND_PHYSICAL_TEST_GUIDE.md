# LANSHARE — Final Demonstration Guide & Physical LAN Validation Checklist

## 1. Final Demonstration Script (10–12 Minutes)

### Setup Before Demo
1. Connect all 4 laptops to the Ethernet switch and verify static IPs (`192.168.10.10`–`192.168.10.13 /24`).
2. On Laptop 1, run `.\scripts\start-server.ps1`.
3. Open `http://192.168.10.10:8080` on all 4 laptops and label them `Laptop 1 (Server)` through `Laptop 4` under **Devices**.

### Live Walkthrough
1. **Dashboard & Network Status (Laptop 1)**: Show real file counts, disk usage, server IPv4 address (`http://192.168.10.10:8080`), and 4 connected devices.
2. **Folder Creation & Live Sync (Laptop 2 → Laptops 1, 3, 4)**: Create a folder `Group Project` on Laptop 2; show it appearing automatically on Laptops 1, 3, and 4 without refreshing.
3. **Drag-and-Drop Multi-File Upload & Previews (Laptop 2 & Laptop 3)**: Drag a PDF, an image, and a text file into `Group Project`. Show live upload progress on **Transfers** and open inline previews + metadata.
4. **Concurrent Multi-Client Activity (Laptops 2, 3, 4)**: Upload files simultaneously from Laptops 2 and 3 while Laptop 4 downloads a large file. Show concurrent progress bars and verify the downloaded file opens cleanly.
5. **Security & Validation (Laptop 3)**:
   - Attempt to upload an `.exe` or `.bat` file → blocked (`415`).
   - Attempt to upload a `.txt` file renamed to `.png` → blocked (magic-byte mismatch).
   - Enable **Access Protection** in **Settings** with a shared password → show another laptop being prompted to sign in.
6. **Rename, Move & Confirmed Delete (Laptop 4)**: Rename a file, move it to another folder, then delete a test file (showing the confirmation dialog).
7. **Activity Log & Connected Devices (Laptop 1)**: Show the full audit trail of uploads, downloads, renames, deletes, and device connections.
8. **Persistence Across Restart (Laptop 1)**: Press `Ctrl+C` on Laptop 1 (other laptops show the yellow "Reconnecting…" banner), restart `.\scripts\start-server.ps1`, and show all browsers reconnect automatically with every file, folder, setting, and log preserved.

---

## 2. Physical Four-Laptop LAN Validation Checklist

> **Current Status: PENDING (Not Yet Executed)**  
> Automated tests verified the application over loopback (`127.0.0.1`) with simulated multi-client requests and SSE streams. Physical 4-laptop Ethernet switch validation **must be performed by the group** using the actual hardware before signing off.

| # | Verification Item | Expected Result | Status | Verified By / Notes |
| --- | --- | --- | --- | --- |
| 1 | **Ethernet Cables & Physical Connections** | All 4 laptops connected to the Ethernet switch with intact Cat5e/Cat6 cables. | **PENDING** | |
| 2 | **Switch Link Indicators** | Solid/blinking link LEDs on all 4 occupied switch ports. | **PENDING** | |
| 3 | **IPv4 Configuration (All 4 Laptops)** | Static IPs `192.168.10.10`–`.13` with mask `255.255.255.0` confirmed via `ipconfig` (no `169.254.x.x` APIPA). | **PENDING** | |
| 4 | **Firewall & Reachability** | `Test-NetConnection 192.168.10.10 -Port 8080` returns `TcpTestSucceeded : True` from Laptops 2, 3, and 4. | **PENDING** | |
| 5 | **Browser Access (Laptops 2–4)** | Opening `http://192.168.10.10:8080` loads LANSHARE cleanly on all 3 client laptops with zero internet access. | **PENDING** | |
| 6 | **Cross-Laptop Upload & Download** | File uploaded from Laptop 2 is downloaded intact on Laptop 3 and Laptop 4 (verify size/content). | **PENDING** | |
| 7 | **Simultaneous Multi-Client Access** | Laptops 2, 3, and 4 upload and download concurrently without errors or corruption. | **PENDING** | |
| 8 | **Live Synchronization** | Uploads, renames, folder creation, and deletes on one laptop appear automatically on the other 3 laptops. | **PENDING** | |
| 9 | **Disconnect & Reconnect Behavior** | Unplugging/replugging a client's Ethernet cable (or restarting Laptop 1's server) shows the Reconnecting banner and restores live sync + device status automatically. | **PENDING** | |
| 10 | **Access Protection on LAN** | Enabling password protection in Settings locks out unauthenticated client browsers until they sign in. | **PENDING** | |
