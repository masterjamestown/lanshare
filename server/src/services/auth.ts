import crypto from 'node:crypto';
import type { Request } from 'express';
import type { DB } from '../db.js';

export const COOKIE_NAME = 'lanshare_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 8;
const FAILURE_WINDOW_MS = 5 * 60 * 1000;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export class AuthService {
  private failures = new Map<string, number[]>();

  constructor(private db: DB) {
    this.purgeExpired();
  }

  purgeExpired() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  lockedOutFor(ip: string): number {
    const now = Date.now();
    const recent = (this.failures.get(ip) ?? []).filter((t) => now - t < FAILURE_WINDOW_MS);
    this.failures.set(ip, recent);
    if (recent.length < MAX_FAILURES) return 0;
    return Math.ceil((recent[0] + FAILURE_WINDOW_MS - now) / 1000);
  }

  recordFailure(ip: string) {
    const list = this.failures.get(ip) ?? [];
    list.push(Date.now());
    this.failures.set(ip, list);
  }

  clearFailures(ip: string) {
    this.failures.delete(ip);
  }

  createSession(ip: string): { token: string; maxAgeSeconds: number } {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.prepare('INSERT INTO sessions(token_hash, created_at, expires_at, ip) VALUES(?,?,?,?)').run(sha256(token), now, now + SESSION_TTL_MS, ip);
    return { token, maxAgeSeconds: SESSION_TTL_MS / 1000 };
  }

  tokenFrom(req: Request): string | null {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice(7).trim();
    return parseCookies(req.headers.cookie)[COOKIE_NAME] ?? null;
  }

  isValid(token: string | null): boolean {
    if (!token) return false;
    const row = this.db.prepare('SELECT expires_at AS e FROM sessions WHERE token_hash = ?').get(sha256(token)) as { e: number } | undefined;
    return !!row && row.e > Date.now();
  }

  revoke(token: string | null) {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  revokeAllExcept(token: string | null) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash <> ?').run(token ? sha256(token) : '');
  }
}
