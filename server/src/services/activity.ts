import type { DB } from '../db.js';

export interface ClientInfo {
  id: string;
  ip: string;
  name: string;
}

export interface ActivityEntry {
  id: number;
  ts: number;
  type: string;
  message: string;
  clientId: string | null;
  clientName: string | null;
  clientIp: string | null;
}

const MAX_ROWS = 5000;

export class ActivityService {
  onLog: (entry: ActivityEntry) => void = () => {};
  private inserts = 0;

  constructor(private db: DB) {}

  log(type: string, message: string, client?: Partial<ClientInfo> | null): ActivityEntry {
    const ts = Date.now();
    const res = this.db
      .prepare('INSERT INTO activity(ts, type, message, client_id, client_name, client_ip) VALUES(?,?,?,?,?,?)')
      .run(ts, type, message.slice(0, 500), client?.id ?? null, client?.name ?? null, client?.ip ?? null);
    const entry: ActivityEntry = {
      id: Number(res.lastInsertRowid),
      ts,
      type,
      message,
      clientId: client?.id ?? null,
      clientName: client?.name ?? null,
      clientIp: client?.ip ?? null,
    };
    if (++this.inserts % 200 === 0) {
      this.db.prepare('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - ?').run(MAX_ROWS);
    }
    this.onLog(entry);
    return entry;
  }

  list(opts: { page: number; pageSize: number; group?: string; q?: string }) {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.group === 'files') where.push("(type LIKE 'file.%' OR type LIKE 'folder.%' OR type LIKE 'transfer.%')");
    else if (opts.group === 'connections') where.push("(type LIKE 'client.%' OR type LIKE 'auth.%')");
    else if (opts.group === 'system') where.push("(type LIKE 'settings.%' OR type LIKE 'server.%')");
    if (opts.q) {
      where.push("message LIKE ? ESCAPE '\\'");
      params.push(`%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM activity ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(
        `SELECT id, ts, type, message, client_id AS clientId, client_name AS clientName, client_ip AS clientIp
         FROM activity ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, opts.pageSize, (opts.page - 1) * opts.pageSize) as unknown as ActivityEntry[];
    return { total, items: rows.map((r) => ({ ...r })) };
  }
}
