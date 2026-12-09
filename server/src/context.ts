import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, type DB } from './db.js';
import type { AppConfig } from './config.js';
import { SettingsService } from './services/settings.js';
import { AuthService } from './services/auth.js';
import { ActivityService } from './services/activity.js';
import { Hub } from './services/hub.js';
import { TransferService } from './services/transfers.js';
import { Library, isValidId } from './services/library.js';

export interface Context {
  config: AppConfig;
  db: DB;
  settings: SettingsService;
  auth: AuthService;
  activity: ActivityService;
  hub: Hub;
  transfers: TransferService;
  library: Library;
  filesDir: string;
  tmpDir: string;
  startedAt: number;
  blobPath(id: string): string;
  removeBlobs(ids: string[]): Promise<void>;
  close(): void;
}

export function createContext(config: AppConfig): Context {
  const filesDir = path.join(config.dataDir, 'files');
  const tmpDir = path.join(config.dataDir, 'tmp');
  fs.mkdirSync(filesDir, { recursive: true });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  const db = openDatabase(config.dataDir);
  const settings = new SettingsService(db, config);
  const auth = new AuthService(db);
  const activity = new ActivityService(db);
  const hub = new Hub(db, activity, config.disconnectGraceMs);
  activity.onLog = (entry) => hub.broadcast('activity', entry);
  const transfers = new TransferService(db, hub);
  const library = new Library(db);

  return {
    config, db, settings, auth, activity, hub, transfers, library, filesDir, tmpDir, startedAt: Date.now(),
    blobPath(id) {
      if (!isValidId(id) || id === 'root') throw new Error('Invalid blob id');
      return path.join(filesDir, id);
    },
    async removeBlobs(ids) {
      await Promise.all(ids.map((id) => fs.promises.rm(path.join(filesDir, id), { force: true }).catch(() => {})));
    },
    close() {
      hub.closeAll();
      db.close();
    },
  };
}
