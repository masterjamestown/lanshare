import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  staticDir: string | null;
  disconnectGraceMs: number;
  silent: boolean;
  initialPassword: string | null;
}

export const VERSION = '1.0.0';
export const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

interface FileConfig {
  host?: unknown;
  port?: unknown;
  dataDir?: unknown;
}

function readFileConfig(): FileConfig {
  const file = process.env.LANSHARE_CONFIG ?? path.join(ROOT_DIR, 'lanshare.config.json');
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as FileConfig;
  } catch (err) {
    throw new Error(`Cannot parse ${file}: ${(err as Error).message}`);
  }
}

export function parsePort(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid port "${String(value)}" (must be 1-65535)`);
  }
  return n;
}

export function parseHost(value: unknown): string {
  const s = String(value).trim();
  if (net.isIPv4(s) || s === 'localhost') return s;
  throw new Error(`Invalid host "${s}" (use an IPv4 address such as 192.168.10.10 or 0.0.0.0)`);
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const file = readFileConfig();
  const host = parseHost(process.env.LANSHARE_HOST ?? file.host ?? '0.0.0.0');
  const port = parsePort(process.env.LANSHARE_PORT ?? file.port ?? 8080);
  const dataDirRaw = String(process.env.LANSHARE_DATA_DIR ?? file.dataDir ?? 'data');
  const dataDir = path.resolve(ROOT_DIR, dataDirRaw);
  const staticCandidate = path.join(ROOT_DIR, 'client', 'dist');
  return {
    host,
    port,
    dataDir,
    staticDir: fs.existsSync(path.join(staticCandidate, 'index.html')) ? staticCandidate : null,
    disconnectGraceMs: 4000,
    silent: false,
    initialPassword: process.env.LANSHARE_ACCESS_PASSWORD?.trim() || null,
    ...overrides,
  };
}
