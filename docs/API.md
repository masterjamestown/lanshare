# LANSHARE — API Documentation

All API endpoints are prefixed with `/api`.

### Common Headers
- `X-LANSHARE-Client: 1` — **Required** on all state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) for CSRF protection.
- `X-Client-Id: <uuid>` — Optional persistent device identifier (8–64 alphanumeric/hyphen chars).
- `X-Client-Name: <url-encoded-name>` — Optional device display label (max 40 chars).
- `Authorization: Bearer <token>` or `lanshare_session` HTTP-only cookie — Required when Access Protection is enabled (except on public endpoints).

### Error Format
All errors return JSON:
```json
{
  "error": {
    "code": "invalid_name",
    "message": "Name cannot be empty"
  }
}
```

---

## 1. Public Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns `{ status: "ok", name: "LANSHARE", version, uptimeSeconds }`. |
| `GET` | `/api/auth/status` | Returns `{ protectionEnabled, authenticated }`. |
| `POST` | `/api/auth/login` | Body: `{ "password": "..." }`. Sets `HttpOnly; SameSite=Strict` cookie and returns `{ authenticated: true, token }`. Returns `429` with `Retry-After` after 8 failed attempts in 5 minutes. |
| `POST` | `/api/auth/logout` | Revokes the current session and clears the cookie. |

---

## 2. Dashboard, Devices, Transfers & Activity

| Method | Path | Query Parameters / Notes |
| --- | --- | --- |
| `GET` | `/api/dashboard` | Returns `stats`, `disk` (`free`, `total`), `recentUploads`, `recentDownloads`, `activeTransfers`, `connectedClients`, and `server` info. |
| `GET` | `/api/devices` | Returns `{ devices, you, server }` with live connection status and IPv4 addresses. |
| `GET` | `/api/transfers` | `status` (`all`\|`active`\|`completed`\|`failed`\|`interrupted`), `page`, `pageSize` (max 200). |
| `GET` | `/api/activity` | `group` (`all`\|`files`\|`connections`\|`system`), `q`, `page`, `pageSize` (max 200). |

---

## 3. Files & Folders

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/files` | List folder contents or search globally. Query: `folderId` (default `root`), `q`, `type` (`all`\|`image`\|`document`\|`video`\|`audio`\|`archive`\|`code`\|`other`), `sort` (`name`\|`size`\|`date`\|`type`), `order` (`asc`\|`desc`), `page`, `pageSize`. |
| `GET` | `/api/files/:id` | Returns `{ file, breadcrumb }`. |
| `POST` | `/api/files/upload` | `multipart/form-data` streaming upload. Query: `folderId` (default `root`). Up to 50 files per request. Returns `201` with `{ files, errors }`. |
| `GET` | `/api/files/:id/download` | Streams file as `attachment`. Supports `Range: bytes=start-end` (`206 Partial Content` / `416`). Increments `downloadCount`. |
| `GET` | `/api/files/:id/preview` | Streams supported file types (`image`, `pdf`, `text`, `audio`, `video`) as `inline`. Returns `415` for unsupported types. |
| `PATCH` | `/api/files/:id` | Body: `{ name?, folderId? }`. Extension cannot be changed on rename. Returns `{ file }`. |
| `DELETE` | `/api/files/:id?confirm=true` | Permanently deletes file metadata and disk blob. Returns `400` without `confirm=true`. |
| `GET` | `/api/folders` | Returns all folders `{ folders }` for move/tree navigation. |
| `POST` | `/api/folders` | Body: `{ parentId?, name }`. Creates a folder. Returns `201` with `{ folder }`. |
| `PATCH` | `/api/folders/:id` | Body: `{ name?, parentId? }`. Renames or moves folder (prevents moving into own subtree). |
| `DELETE` | `/api/folders/:id?confirm=true` | Recursively deletes folder, subfolders, and all contained file blobs. |
| `POST` | `/api/batch/delete` | Body: `{ confirm: true, fileIds: [], folderIds: [] }`. |
| `POST` | `/api/batch/move` | Body: `{ targetFolderId, fileIds: [], folderIds: [] }`. |

---

## 4. Settings

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/settings` | Returns `maxFileSizeBytes`, `allowedExtensions`, `blockedExtensions`, `protectionEnabled`, and `server` metadata. Never exposes password hashes. |
| `PUT` | `/api/settings` | Body: `{ maxFileSizeBytes?, allowedExtensions?, protectionEnabled?, accessPassword? }`. Changing `accessPassword` revokes all other sessions. |

---

## 5. Live Synchronization (Server-Sent Events)

- **Endpoint**: `GET /api/events?clientId=<id>&name=<name>`
- **Content-Type**: `text/event-stream; charset=utf-8`
- **Heartbeat**: `: ping` comment every 15 seconds.
- **Events**:
  - `hello` — `{ serverTime }` sent immediately upon connection.
  - `files` — `{ folderId?, op, also? }` sent on upload, download, rename, move, folder create/update, or delete.
  - `transfer` — Full `TransferView` object on start, progress (throttled to 250 ms), and completion/failure/interruption.
  - `activity` — New `ActivityEntry` object.
  - `devices` — `{}` when a device connects or disconnects.
  - `settings` — `{}` when settings are updated.
