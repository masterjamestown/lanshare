# LANSHARE — Architecture & Database Schema

## 1. System Architecture

LANSHARE uses a single-server, centralized-repository architecture hosted on **Laptop 1**. In production, the Express server serves both the compiled React SPA (`client/dist`) and the `/api/*` endpoints from the same origin (`http://<server-ip>:<port>`). Because all API and SSE requests are relative (`/api/...`), client laptops never depend on hardcoded server IP addresses or external internet resources.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Unmanaged Ethernet Switch                       │
└───────┬────────────────────┬────────────────────┬───────────────────┬───┘
        │                    │                    │                   │
┌───────▼───────────┐  ┌─────▼─────┐        ┌─────▼─────┐       ┌─────▼─────┐
│ Laptop 1 (Server) │  │ Laptop 2  │        │ Laptop 3  │       │ Laptop 4  │
│ 192.168.10.10     │  │ .10.11    │        │ .10.12    │       │ .10.13    │
│                   │  │ Browser   │        │ Browser   │       │ Browser   │
│ Express + TS      │  └───────────┘        └───────────┘       └───────────┘
│ ├─ client/dist    │
│ ├─ REST API       │
│ ├─ SSE Hub        │
│ ├─ SQLite (WAL)   │
│ └─ data/files/    │
└───────────────────┘
```

### Core Server Modules (`server/src/`)

| Module | Responsibility |
| --- | --- |
| `config.ts` | Loads host, port, `dataDir`, and optional initial password from env / `lanshare.config.json` / defaults. |
| `db.ts` | Opens `data/lanshare.db` via `node:sqlite`, enables WAL + foreign keys + `busy_timeout`, runs versioned migrations (`PRAGMA user_version`), and provides `transaction()`. |
| `names.ts` & `filetypes.ts` | Strict Windows-safe filename validation, upload sanitization, server-side MIME/category table, magic-byte verification, and permanent blocklist of executable extensions. |
| `http.ts` | Security headers (CSP, `nosniff`, `SAMEORIGIN`), per-IP rate limiting, CSRF custom header check (`X-LANSHARE-Client: 1`), client identification, auth guard, and centralized JSON error handler. |
| `services/library.ts` | Atomic CRUD for folders and files, duplicate name suffixing (`name (1).ext`), recursive breadcrumbs and tree deletion, search/filter/sort/pagination, and dashboard aggregates. |
| `services/transfers.ts` | Tracks active transfers in memory + SQLite history; throttles SSE progress broadcasts to 250 ms; marks orphaned `active` transfers as `interrupted` on restart. |
| `services/hub.ts` | Manages Server-Sent Events connections, 15s keep-alive heartbeats, device presence, and disconnect grace period (4s) to avoid false disconnects on page reloads. |
| `services/auth.ts` | `scrypt` password hashing (via `settings.ts`), SHA-256 hashed session tokens in SQLite, `HttpOnly; SameSite=Strict` cookies, and per-IP brute-force lockout (8 failures / 5 min). |
| `routes/upload.ts` | Streams `multipart/form-data` via `busboy` directly to `data/tmp/<uuid>.part`, meters bytes, verifies magic bytes, atomically renames to `data/files/<uuid>`, and cleans up on error or client abort. |
| `routes/download.ts` | Streams files with `fs.createReadStream`, supports HTTP `Range` (206 Partial Content / 416), RFC 5987 UTF-8 `Content-Disposition`, and safe inline previews. |

---

## 2. Security Design

1. **Zero Trust of Client Filenames & Paths**: Client filenames are sanitized (directory segments stripped, forbidden Windows characters replaced, reserved names like `CON`/`NUL` rejected). Files are stored on disk strictly under server-generated UUIDs (`data/files/<uuid>`), making path traversal impossible.
2. **Server-Side File Type & Content Validation**: Client-supplied MIME types are ignored. Extensions are checked against a configurable allowlist and a permanent executable blocklist (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.dll`, `.vbs`, etc.). Binary formats (PNG, JPEG, GIF, WebP, PDF, ZIP/Office) must match magic-byte headers.
3. **Streaming Size Enforcement**: `busboy` enforces per-file size limits (`maxFileSizeBytes`) and per-request file count limits (50) while streaming; oversized uploads are aborted and temporary `.part` files are deleted immediately.
4. **Access Protection & CSRF**: Optional shared-password mode issues `HttpOnly; SameSite=Strict` cookies (plus Bearer token support for API clients). All state-changing requests require the `X-LANSHARE-Client: 1` header.
5. **Destructive Confirmation**: Single deletes require `?confirm=true`; batch deletes require `{ "confirm": true }` in JSON, backed by confirmation modals in the UI.
6. **Concurrency Safety**: SQLite runs in `WAL` mode with `IMMEDIATE` transactions for name uniqueness checks, renames, moves, and folder deletion.

---

## 3. Database Schema (`data/lanshare.db`)

Managed automatically by `server/src/db.ts` (`PRAGMA user_version = 2`):

### `folders`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | `'root'` or UUID v4 |
| `parent_id` | `TEXT REFERENCES folders(id)` | `NULL` only for `'root'` |
| `name` | `TEXT NOT NULL COLLATE NOCASE` | Unique per `parent_id` among active rows (`ux_folders_parent_name` where `status = 1`) |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `updated_at` | `INTEGER NOT NULL` | Epoch ms |
| `created_by` | `TEXT` | Device label |
| `status` | `INTEGER NOT NULL DEFAULT 1` | `1` = active, `0` = soft-deleted |
| `deleted_at` | `INTEGER` | Epoch ms when soft-deleted (`NULL` while active) |

### `files`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | UUID v4 (matches blob filename in `data/files/`) |
| `folder_id` | `TEXT NOT NULL REFERENCES folders(id)` | Parent folder ID |
| `name` | `TEXT NOT NULL COLLATE NOCASE` | Unique per `folder_id` among active rows (`ux_files_folder_name` where `status = 1`) |
| `ext` | `TEXT NOT NULL` | Lowercase extension without dot |
| `mime` | `TEXT NOT NULL` | Server-assigned MIME type |
| `size` | `INTEGER NOT NULL` | Exact byte length |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `updated_at` | `INTEGER NOT NULL` | Epoch ms |
| `uploaded_by` | `TEXT` | Client device label |
| `uploaded_by_ip` | `TEXT` | Client IPv4 address |
| `download_count` | `INTEGER NOT NULL DEFAULT 0` | Completed download count |
| `status` | `INTEGER NOT NULL DEFAULT 1` | `1` = active, `0` = soft-deleted |
| `deleted_at` | `INTEGER` | Epoch ms when soft-deleted (`NULL` while active) |

### `transfers`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | UUID v4 |
| `kind` | `TEXT NOT NULL` | `'upload'` or `'download'` |
| `file_id` | `TEXT` | Associated file UUID (nullable on failed upload) |
| `file_name` | `TEXT NOT NULL` | Display filename |
| `size` | `INTEGER NOT NULL` | Expected/final byte size |
| `transferred` | `INTEGER NOT NULL DEFAULT 0` | Bytes transferred |
| `status` | `TEXT NOT NULL` | `'active'`, `'completed'`, `'failed'`, `'interrupted'` |
| `error` | `TEXT` | Failure/interruption reason |
| `client_id`, `client_name`, `client_ip` | `TEXT` | Originating device info |
| `started_at`, `finished_at` | `INTEGER` | Epoch ms |

### `activity`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Monotonic event ID |
| `ts` | `INTEGER NOT NULL` | Epoch ms |
| `type` | `TEXT NOT NULL` | e.g., `file.upload`, `folder.create`, `client.connect`, `auth.login` |
| `message` | `TEXT NOT NULL` | Human-readable summary (max 500 chars) |
| `client_id`, `client_name`, `client_ip` | `TEXT` | Originating device info |

### `clients`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | Persistent browser UUID (`X-Client-Id`) or `ip-<addr>` |
| `name` | `TEXT` | User-configurable device label |
| `ip` | `TEXT` | Last observed IPv4 address |
| `user_agent` | `TEXT` | Browser User-Agent (truncated to 200 chars) |
| `first_seen`, `last_seen` | `INTEGER NOT NULL` | Epoch ms |

### `settings` & `sessions`
- `settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`: stores `maxFileSizeBytes`, `allowedExtensions`, `protectionEnabled`, and `passwordHash` (never returned in API responses).
- `sessions(token_hash TEXT PRIMARY KEY, created_at INTEGER, expires_at INTEGER, ip TEXT)`: stores SHA-256 hashes of active 12-hour session tokens.
