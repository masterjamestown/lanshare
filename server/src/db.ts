import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;
export const ROOT_FOLDER_ID = 'root';

const MIGRATIONS: string[] = [
  `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES folders(id),
    name TEXT NOT NULL COLLATE NOCASE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    created_by TEXT
  );
  CREATE UNIQUE INDEX ux_folders_parent_name ON folders(parent_id, name) WHERE parent_id IS NOT NULL;
  CREATE INDEX ix_folders_parent ON folders(parent_id);
  INSERT INTO folders(id, parent_id, name, created_at, updated_at) VALUES ('root', NULL, '', 0, 0);

  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL REFERENCES folders(id),
    name TEXT NOT NULL COLLATE NOCASE,
    ext TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    uploaded_by TEXT,
    uploaded_by_ip TEXT,
    download_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX ux_files_folder_name ON files(folder_id, name);
  CREATE INDEX ix_files_created ON files(created_at DESC);
  CREATE INDEX ix_files_size ON files(size);
  CREATE INDEX ix_files_ext ON files(ext);

  CREATE TABLE transfers (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('upload','download')),
    file_id TEXT,
    file_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    transferred INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('active','completed','failed','interrupted')),
    error TEXT,
    client_id TEXT,
    client_name TEXT,
    client_ip TEXT,
    started_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX ix_transfers_started ON transfers(started_at DESC);
  CREATE INDEX ix_transfers_status ON transfers(status);

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    client_id TEXT,
    client_name TEXT,
    client_ip TEXT
  );
  CREATE INDEX ix_activity_ts ON activity(ts DESC);
  CREATE INDEX ix_activity_type ON activity(type);

  CREATE TABLE clients (
    id TEXT PRIMARY KEY,
    name TEXT,
    ip TEXT,
    user_agent TEXT,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );
  CREATE INDEX ix_clients_last_seen ON clients(last_seen DESC);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT
  );
  `,
  `
  ALTER TABLE folders ADD COLUMN status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1));
  ALTER TABLE folders ADD COLUMN deleted_at INTEGER;
  ALTER TABLE files ADD COLUMN status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1));
  ALTER TABLE files ADD COLUMN deleted_at INTEGER;

  DROP INDEX ux_folders_parent_name;
  CREATE UNIQUE INDEX ux_folders_parent_name ON folders(parent_id, name) WHERE parent_id IS NOT NULL AND status = 1;
  CREATE INDEX ix_folders_status ON folders(status);

  DROP INDEX ux_files_folder_name;
  CREATE UNIQUE INDEX ux_files_folder_name ON files(folder_id, name) WHERE status = 1;
  CREATE INDEX ix_files_status ON files(status);
  `,
];

export function openDatabase(dataDir: string): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'lanshare.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}

export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
