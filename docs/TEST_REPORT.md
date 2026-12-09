# LANSHARE — Automated Test & Verification Report

**Date:** 2026-12-09  
**Environment:** Windows 11 (`Microsoft Windows NT 10.0.26300.0`), Node.js `v26.10.0`, npm `11.19.1`

---

## 1. Build & Type-Check Verification

| Check | Command | Result | Details |
| --- | --- | --- | --- |
| Server TypeScript Check | `npm run typecheck -w server` | **PASS** | `tsc -p tsconfig.json --noEmit` exited `0` |
| Client TypeScript Check | `npm run typecheck -w client` | **PASS** | `tsc --noEmit` exited `0` |
| Frontend Production Build | `npm run build -w client` | **PASS** | Vite 8.4.2 built in `1.00s`: `index.html` (0.53 kB), `index.css` (29.13 kB / 6.47 kB gzip), `index.js` (293.43 kB / 88.75 kB gzip), self-hosted Inter woff2 fonts |
| Backend Production Build | `npm run build -w server` | **PASS** | Compiled cleanly to `server/dist/` |
| Production Server Smoke Test | `node server/dist/index.js` on `127.0.0.1:18080` | **PASS** | Verified `200 OK` on `/` (HTML title `LANSHARE`), JS bundle (`293435 B`), CSS bundle (`29139 B`), `/api/health` (`status: ok`), and `/api/dashboard` (`status: online`, disk metrics returned) |

---

## 2. Automated Backend & Integration Test Suite (`npm test`)

Command: `node --import tsx --test --test-force-exit --test-timeout=120000 --test-concurrency=1 test/*.test.ts`  
**Total:** `55` tests across `7` suites — **55 PASSED, 0 FAILED** (`duration: 17.84s`).

| Suite | File | Tests | Result | Coverage Summary |
| --- | --- | --- | --- | --- |
| Access Protection | `server/test/auth.test.ts` | 5 | **PASS** | Unauthenticated rejection (`401`), wrong/correct password, `HttpOnly; SameSite=Strict` cookies & Bearer tokens, session revocation on password change, brute-force lockout (`429` + `Retry-After`), disabling/re-enabling protection |
| Concurrent Clients | `server/test/concurrency.test.ts` | 6 | **PASS** | 30 simultaneous uploads across 3 simulated clients with SHA-256 verification, duplicate-name collision handling, racing folder creation, racing file renames, 6 concurrent downloads of an 8 MB file, mid-flight upload into deleted folder cleanup |
| Names & Ranges (Unit) | `server/test/files.test.ts` | 4 | **PASS** | `validateName` illegal/reserved Windows names, `sanitizeUploadName` path stripping, `withSuffix`, `parseRange` byte-range parsing |
| File Management | `server/test/files.test.ts` | 16 | **PASS** | Health check, upload/download SHA-256 integrity, multi-file upload, duplicate suffixing, Unicode RFC 5987 filenames, HTTP `206`/`416` range resume, 48 MB streaming upload/download, rename (extension lock/conflict/invalid), nested folders/breadcrumbs/cycle protection/move, search/filter/sort/pagination/LIKE escaping, confirmed delete + disk cleanup, recursive folder delete, batch delete, inline previews vs `415`, dashboard counts, activity log recording |
| Live Updates (SSE) | `server/test/live.test.ts` | 5 | **PASS** | Cross-client upload/transfer/activity broadcasts, rename/folder/delete broadcasts, download progress SSE events, device connect/grace-period reconnect/disconnect tracking, 8 parallel SSE subscribers fanout |
| Persistence & Restarts | `server/test/persistence.test.ts` | 4 | **PASS** | Files, folders, metadata, download counts, settings, passwords, and logs survive server restart; in-flight transfers marked `interrupted` and stale `.part` files cleaned on restart; client-aborted upload marked `interrupted` with no leaked blobs; duplicate port bind `EADDRINUSE` handling |
| Security & Validation | `server/test/security.test.ts` | 15 | **PASS** | Path traversal neutralization & UUID disk naming, reserved/malformed upload names, executable & unlisted extension blocking, magic-byte mismatch detection, partial batch success, file size limit enforcement + temp cleanup, oversized `Content-Length` rejection, settings validation & no password hash leakage, invalid IDs, CSRF custom-header enforcement (`403`), malformed/oversized JSON, missing folder/non-multipart uploads, security headers (CSP, `nosniff`, no `X-Powered-By`), 50-file per-request cap |

---

## 3. Tests Not Executed & Why

| Test Category | Status | Reason |
| --- | --- | --- |
| **Physical 4-Laptop Ethernet Switch LAN Validation** | **PENDING** | Requires the group's physical 4 Windows laptops, Cat5e/Cat6 cables, and unmanaged Ethernet switch. Cannot be certified from a single sandboxed machine. See `docs/DEMO_AND_PHYSICAL_TEST_GUIDE.md` for the group checklist. |
| **Interactive Browser UI E2E (Playwright / Headless Browser)** | **NOT EXECUTED** | No browser E2E runner was added to keep dependencies minimal and offline-friendly; frontend TypeScript compilation, Vite production bundling, and production HTTP serving of all UI assets were verified, and all backend API/SSE flows were verified via Node integration tests. |
