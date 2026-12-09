import path from 'node:path';

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const MAX_NAME_LENGTH = 180;

export type NameResult = { ok: true; name: string } | { ok: false; error: string };

export function validateName(raw: unknown): NameResult {
  if (typeof raw !== 'string') return { ok: false, error: 'Name must be a string' };
  const name = raw.normalize('NFC').trim();
  if (!name) return { ok: false, error: 'Name cannot be empty' };
  if (name.length > MAX_NAME_LENGTH) return { ok: false, error: `Name is longer than ${MAX_NAME_LENGTH} characters` };
  if (name === '.' || name === '..') return { ok: false, error: 'Name is not allowed' };
  FORBIDDEN.lastIndex = 0;
  if (FORBIDDEN.test(name)) return { ok: false, error: 'Name contains characters that are not allowed: < > : " / \\ | ? *' };
  if (name.endsWith('.')) return { ok: false, error: 'Name cannot end with a dot' };
  if (RESERVED.test(name)) return { ok: false, error: 'Name is a reserved Windows device name' };
  return { ok: true, name };
}

export function sanitizeUploadName(raw: unknown): NameResult {
  if (typeof raw !== 'string') return { ok: false, error: 'Missing file name' };
  const base = raw.normalize('NFC').split(/[\\/]/).pop() ?? '';
  let cleaned = base.replace(FORBIDDEN, '_').trim().replace(/[. ]+$/, '');
  if (cleaned.length > MAX_NAME_LENGTH) {
    const ext = path.extname(cleaned);
    cleaned = cleaned.slice(0, MAX_NAME_LENGTH - ext.length) + ext;
  }
  return validateName(cleaned);
}

export function extensionOf(name: string): string {
  return path.extname(name).slice(1).toLowerCase();
}

export function withSuffix(name: string, n: number): string {
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  return `${stem} (${n})${ext}`;
}

export function normalizeExtension(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().replace(/^\./, '').toLowerCase();
  if (e === '*') return '*';
  return /^[a-z0-9]{1,12}$/.test(e) ? e : null;
}
