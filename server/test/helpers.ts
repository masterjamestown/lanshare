import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { startServer, type RunningServer } from '../src/server.js';

export function removeDir(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* temp dir is left behind; harmless */
  }
}

export interface TestServer {
  running: RunningServer;
  url: string;
  dataDir: string;
  stop(): Promise<void>;
  destroy(): Promise<void>;
}

export async function startTestServer(opts: { dataDir?: string; password?: string; graceMs?: number } = {}): Promise<TestServer> {
  const dataDir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lanshare-test-'));
  const config = loadConfig({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    silent: true,
    staticDir: null,
    disconnectGraceMs: opts.graceMs ?? 150,
    initialPassword: opts.password ?? null,
  });
  const running = await startServer(config);
  return {
    running,
    url: `http://127.0.0.1:${running.port}`,
    dataDir,
    stop: () => running.stop(),
    async destroy() {
      await running.stop();
      removeDir(dataDir);
    },
  };
}

export interface ApiOptions {
  token?: string;
  clientId?: string;
  name?: string;
  headers?: Record<string, string>;
  noCsrf?: boolean;
}

export class Api {
  constructor(
    public base: string,
    public opts: ApiOptions = {},
  ) {}

  with(opts: ApiOptions): Api {
    return new Api(this.base, { ...this.opts, ...opts });
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra, ...this.opts.headers };
    if (!this.opts.noCsrf) h['X-LANSHARE-Client'] = '1';
    if (this.opts.token) h.Authorization = `Bearer ${this.opts.token}`;
    if (this.opts.clientId) h['X-Client-Id'] = this.opts.clientId;
    if (this.opts.name) h['X-Client-Name'] = encodeURIComponent(this.opts.name);
    return h;
  }

  async request(method: string, url: string, body?: unknown): Promise<{ status: number; body: any; headers: Headers }> {
    const init: RequestInit = { method, headers: this.headers(body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
    if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
    const res = await fetch(this.base + url, init);
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  get = (url: string) => this.request('GET', url);
  post = (url: string, body?: unknown) => this.request('POST', url, body ?? {});
  patch = (url: string, body: unknown) => this.request('PATCH', url, body);
  del = (url: string) => this.request('DELETE', url);

  async upload(files: { name: string; data: Buffer | string | Uint8Array }[], folderId = 'root') {
    const form = new FormData();
    for (const f of files) form.append('file', new Blob([f.data as BlobPart]), f.name);
    const res = await fetch(`${this.base}/api/files/upload?folderId=${folderId}`, { method: 'POST', headers: this.headers(), body: form });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  raw(url: string, init: RequestInit = {}) {
    return fetch(this.base + url, { ...init, headers: this.headers((init.headers as Record<string, string>) ?? {}) });
  }
}

export const sha256 = (b: Buffer | Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

export async function waitFor<T>(fn: () => T | Promise<T>, ms = 4000, label = 'condition'): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

export interface SseEvent {
  event: string;
  data: any;
}

export class SseClient {
  events: SseEvent[] = [];
  private controller = new AbortController();
  private done: Promise<void> = Promise.resolve();

  static async connect(api: Api, clientId: string, name = 'Test'): Promise<SseClient> {
    const c = new SseClient();
    const res = await fetch(`${api.base}/api/events?clientId=${clientId}&name=${encodeURIComponent(name)}`, {
      headers: api.opts.token ? { Authorization: `Bearer ${api.opts.token}` } : {},
      signal: c.controller.signal,
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      throw new Error(`SSE connect failed: ${res.status}`);
    }
    c.done = c.pump(res.body!.getReader());
    await c.waitFor('hello');
    return c;
  }

  private async pump(reader: ReadableStreamDefaultReader<Uint8Array>) {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev && data) this.events.push({ event: ev, data: JSON.parse(data) });
        }
      }
    } catch {
      /* aborted */
    }
  }

  waitFor(event: string, pred: (d: any) => boolean = () => true, ms = 4000): Promise<SseEvent> {
    return waitFor(() => this.events.find((e) => e.event === event && pred(e.data)), ms, `SSE "${event}"`);
  }

  async close() {
    this.controller.abort();
    await this.done;
  }
}
