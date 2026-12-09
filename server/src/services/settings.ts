import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';
import { DEFAULT_ALLOWED, ALWAYS_BLOCKED } from '../filetypes.js';
import { normalizeExtension } from '../names.js';
import { badRequest } from '../errors.js';
import type { DB } from '../db.js';

export interface Settings {
  maxFileSizeBytes: number;
  allowedExtensions: string[];
  protectionEnabled: boolean;
}

const MIN_FILE_SIZE = 1024;
const MAX_FILE_SIZE = 100 * 1024 ** 3;
export const MIN_PASSWORD_LENGTH = 6;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function checkPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export class SettingsService {
  private cache = new Map<string, string>();

  constructor(
    private db: DB,
    config: AppConfig,
  ) {
    for (const row of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
      this.cache.set(row.key, row.value);
    }
    if (!this.cache.has('maxFileSizeBytes')) this.set('maxFileSizeBytes', String(1024 ** 3));
    if (!this.cache.has('allowedExtensions')) this.set('allowedExtensions', JSON.stringify(DEFAULT_ALLOWED));
    if (!this.cache.has('protectionEnabled')) {
      if (config.initialPassword && config.initialPassword.length >= MIN_PASSWORD_LENGTH) {
        this.set('passwordHash', hashPassword(config.initialPassword));
        this.set('protectionEnabled', 'true');
      } else {
        this.set('protectionEnabled', 'false');
      }
    }
  }

  private set(key: string, value: string) {
    this.cache.set(key, value);
    this.db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  get(): Settings {
    return {
      maxFileSizeBytes: Number(this.cache.get('maxFileSizeBytes')),
      allowedExtensions: JSON.parse(this.cache.get('allowedExtensions') ?? '[]') as string[],
      protectionEnabled: this.cache.get('protectionEnabled') === 'true',
    };
  }

  verifyPassword(password: string): boolean {
    const stored = this.cache.get('passwordHash');
    return !!stored && checkPassword(password, stored);
  }

  update(patch: Record<string, unknown>): { passwordChanged: boolean } {
    const next: Partial<Settings> = {};
    let newPassword: string | null = null;

    if (patch.maxFileSizeBytes !== undefined) {
      const n = Number(patch.maxFileSizeBytes);
      if (!Number.isInteger(n) || n < MIN_FILE_SIZE || n > MAX_FILE_SIZE) {
        throw badRequest('Maximum file size must be between 1 KB and 100 GB', 'invalid_setting');
      }
      next.maxFileSizeBytes = n;
    }
    if (patch.allowedExtensions !== undefined) {
      if (!Array.isArray(patch.allowedExtensions) || patch.allowedExtensions.length > 300) {
        throw badRequest('Allowed file types must be a list of extensions', 'invalid_setting');
      }
      const out = new Set<string>();
      for (const raw of patch.allowedExtensions) {
        const e = normalizeExtension(raw);
        if (!e) throw badRequest(`Invalid file extension: ${String(raw).slice(0, 20)}`, 'invalid_setting');
        if (ALWAYS_BLOCKED.has(e)) throw badRequest(`".${e}" files can never be allowed (executable type)`, 'invalid_setting');
        out.add(e);
      }
      if (out.size === 0) throw badRequest('Allow at least one file type', 'invalid_setting');
      next.allowedExtensions = [...out].sort();
    }
    if (patch.accessPassword !== undefined) {
      if (typeof patch.accessPassword !== 'string' || patch.accessPassword.length < MIN_PASSWORD_LENGTH || patch.accessPassword.length > 128) {
        throw badRequest(`Password must be ${MIN_PASSWORD_LENGTH}-128 characters`, 'invalid_setting');
      }
      newPassword = patch.accessPassword;
    }
    if (patch.protectionEnabled !== undefined) {
      if (typeof patch.protectionEnabled !== 'boolean') throw badRequest('protectionEnabled must be true or false', 'invalid_setting');
      next.protectionEnabled = patch.protectionEnabled;
      if (next.protectionEnabled && !newPassword && !this.cache.has('passwordHash')) {
        throw badRequest('Set an access password to enable protection', 'invalid_setting');
      }
    }

    if (next.maxFileSizeBytes !== undefined) this.set('maxFileSizeBytes', String(next.maxFileSizeBytes));
    if (next.allowedExtensions !== undefined) this.set('allowedExtensions', JSON.stringify(next.allowedExtensions));
    if (newPassword) this.set('passwordHash', hashPassword(newPassword));
    if (next.protectionEnabled !== undefined) this.set('protectionEnabled', String(next.protectionEnabled));
    return { passwordChanged: newPassword !== null };
  }
}
