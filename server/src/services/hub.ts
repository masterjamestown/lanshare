import type { Response } from 'express';
import type { DB } from '../db.js';
import type { ActivityService, ClientInfo } from './activity.js';

interface Conn {
  res: Response;
  client: ClientInfo;
}

export interface DeviceRow {
  id: string;
  name: string;
  ip: string;
  userAgent: string | null;
  firstSeen: number;
  lastSeen: number;
  connected: boolean;
  connections: number;
}

export class Hub {
  private conns = new Map<number, Conn>();
  private nextId = 1;
  private lastTouch = new Map<string, number>();
  private graceTimers = new Map<string, NodeJS.Timeout>();
  private heartbeat: NodeJS.Timeout;

  constructor(
    private db: DB,
    private activity: ActivityService,
    private graceMs: number,
  ) {
    this.heartbeat = setInterval(() => this.write(': ping\n\n'), 15000);
    this.heartbeat.unref();
  }

  connectionsFromIp(ip: string): number {
    let n = 0;
    for (const c of this.conns.values()) if (c.client.ip === ip) n++;
    return n;
  }

  connectionCount(clientId: string): number {
    let n = 0;
    for (const c of this.conns.values()) if (c.client.id === clientId) n++;
    return n;
  }

  touch(client: ClientInfo, userAgent?: string) {
    const now = Date.now();
    const last = this.lastTouch.get(client.id) ?? 0;
    if (now - last < 5000) return;
    this.lastTouch.set(client.id, now);
    this.db
      .prepare(
        `INSERT INTO clients(id, name, ip, user_agent, first_seen, last_seen) VALUES(?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, ip = excluded.ip,
           user_agent = COALESCE(excluded.user_agent, user_agent), last_seen = excluded.last_seen`,
      )
      .run(client.id, client.name, client.ip, userAgent?.slice(0, 200) ?? null, now, now);
  }

  connect(res: Response, client: ClientInfo, userAgent?: string) {
    const id = this.nextId++;
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.socket?.setNoDelay(true);
    res.write(`retry: 2000\n\n`);

    const timer = this.graceTimers.get(client.id);
    const wasConnected = this.connectionCount(client.id) > 0 || !!timer;
    if (timer) {
      clearTimeout(timer);
      this.graceTimers.delete(client.id);
    }
    this.conns.set(id, { res, client });
    this.lastTouch.delete(client.id);
    this.touch(client, userAgent);
    res.write(`event: hello\ndata: ${JSON.stringify({ serverTime: Date.now() })}\n\n`);
    if (!wasConnected) {
      this.activity.log('client.connect', `${client.name} (${client.ip}) connected`, client);
      this.broadcast('devices', {});
    }

    res.on('close', () => {
      this.conns.delete(id);
      if (this.connectionCount(client.id) > 0) return;
      const t = setTimeout(() => {
        this.graceTimers.delete(client.id);
        if (this.connectionCount(client.id) > 0) return;
        this.activity.log('client.disconnect', `${client.name} (${client.ip}) disconnected`, client);
        this.broadcast('devices', {});
      }, this.graceMs);
      t.unref();
      this.graceTimers.set(client.id, t);
      this.broadcast('devices', {});
    });
  }

  broadcast(event: string, data: unknown) {
    this.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  private write(chunk: string) {
    for (const { res } of this.conns.values()) {
      if (!res.writableEnded) res.write(chunk);
    }
  }

  devices(limit = 100): DeviceRow[] {
    const rows = this.db
      .prepare('SELECT id, name, ip, user_agent AS userAgent, first_seen AS firstSeen, last_seen AS lastSeen FROM clients ORDER BY last_seen DESC LIMIT ?')
      .all(limit) as unknown as Omit<DeviceRow, 'connected' | 'connections'>[];
    return rows.map((r) => {
      const connections = this.connectionCount(r.id);
      return { ...r, connected: connections > 0, connections };
    });
  }

  connectedCount(): number {
    return new Set([...this.conns.values()].map((c) => c.client.id)).size;
  }

  closeAll() {
    clearInterval(this.heartbeat);
    for (const t of this.graceTimers.values()) clearTimeout(t);
    this.graceTimers.clear();
    for (const { res } of this.conns.values()) res.end();
    this.conns.clear();
  }
}
