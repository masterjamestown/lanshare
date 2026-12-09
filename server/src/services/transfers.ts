import crypto from 'node:crypto';
import type { DB } from '../db.js';
import type { ClientInfo } from './activity.js';
import type { Hub } from './hub.js';

export type TransferStatus = 'active' | 'completed' | 'failed' | 'interrupted';

export interface TransferView {
  id: string;
  kind: 'upload' | 'download';
  fileId: string | null;
  fileName: string;
  size: number;
  transferred: number;
  status: TransferStatus;
  error: string | null;
  clientId: string | null;
  clientName: string | null;
  clientIp: string | null;
  startedAt: number;
  finishedAt: number | null;
}

const COLS = `id, kind, file_id AS fileId, file_name AS fileName, size, transferred, status, error,
  client_id AS clientId, client_name AS clientName, client_ip AS clientIp, started_at AS startedAt, finished_at AS finishedAt`;
const KEEP_FINISHED = 1000;

export class TransferService {
  private live = new Map<string, TransferView>();
  private lastEmit = new Map<string, number>();
  private finishedCount = 0;

  constructor(
    private db: DB,
    private hub: Hub,
  ) {
    this.db
      .prepare("UPDATE transfers SET status='interrupted', error='Server restarted during transfer', finished_at=? WHERE status='active'")
      .run(Date.now());
  }

  start(kind: 'upload' | 'download', fileName: string, size: number, client: ClientInfo, fileId: string | null = null): string {
    const t: TransferView = {
      id: crypto.randomUUID(),
      kind,
      fileId,
      fileName,
      size,
      transferred: 0,
      status: 'active',
      error: null,
      clientId: client.id,
      clientName: client.name,
      clientIp: client.ip,
      startedAt: Date.now(),
      finishedAt: null,
    };
    this.db
      .prepare(
        'INSERT INTO transfers(id, kind, file_id, file_name, size, transferred, status, client_id, client_name, client_ip, started_at) VALUES(?,?,?,?,?,0,?,?,?,?,?)',
      )
      .run(t.id, kind, fileId, fileName, size, 'active', client.id, client.name, client.ip, t.startedAt);
    this.live.set(t.id, t);
    this.hub.broadcast('transfer', t);
    return t.id;
  }

  progress(id: string, transferred: number) {
    const t = this.live.get(id);
    if (!t) return;
    t.transferred = transferred;
    const now = Date.now();
    if (now - (this.lastEmit.get(id) ?? 0) >= 250) {
      this.lastEmit.set(id, now);
      this.hub.broadcast('transfer', t);
    }
  }

  setFile(id: string, fileId: string, size?: number) {
    const t = this.live.get(id);
    if (!t) return;
    t.fileId = fileId;
    if (size !== undefined) t.size = size;
  }

  finish(id: string, status: Exclude<TransferStatus, 'active'>, error: string | null = null) {
    const t = this.live.get(id);
    if (!t) return;
    t.status = status;
    t.error = error;
    t.finishedAt = Date.now();
    if (status === 'completed') {
      t.transferred = t.size = Math.max(t.size, t.transferred);
    }
    this.db
      .prepare('UPDATE transfers SET status=?, error=?, transferred=?, size=?, file_id=?, finished_at=? WHERE id=?')
      .run(status, error, t.transferred, t.size, t.fileId, t.finishedAt, id);
    this.live.delete(id);
    this.lastEmit.delete(id);
    this.hub.broadcast('transfer', t);
    if (++this.finishedCount % 100 === 0) {
      this.db
        .prepare("DELETE FROM transfers WHERE status <> 'active' AND id NOT IN (SELECT id FROM transfers ORDER BY started_at DESC LIMIT ?)")
        .run(KEEP_FINISHED);
    }
  }

  active(): TransferView[] {
    return [...this.live.values()].map((t) => ({ ...t }));
  }

  list(opts: { page: number; pageSize: number; status?: string }) {
    const clause = opts.status && opts.status !== 'all' ? 'WHERE status = ?' : '';
    const params = clause ? [opts.status as string] : [];
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM transfers ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT ${COLS} FROM transfers ${clause} ORDER BY started_at DESC LIMIT ? OFFSET ?`)
      .all(...params, opts.pageSize, (opts.page - 1) * opts.pageSize) as unknown as TransferView[];
    const items = rows.map((r) => ({ ...(this.live.get(r.id) ?? r) }));
    return { total, items };
  }
}
