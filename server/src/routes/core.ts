import fs from 'node:fs';
import os from 'node:os';
import { Router } from 'express';
import type { Context } from '../context.js';
import { COOKIE_NAME } from '../services/auth.js';
import { HttpError, badRequest } from '../errors.js';
import { lanAddresses } from '../netinfo.js';
import { VERSION } from '../config.js';
import { ALWAYS_BLOCKED } from '../filetypes.js';
import { remoteIp } from '../http.js';

const intIn = (v: unknown, def: number, min: number, max: number) => {
  const n = Number.parseInt(typeof v === 'string' ? v : '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function publicRoutes(ctx: Context): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', name: 'LANSHARE', version: VERSION, uptimeSeconds: Math.round((Date.now() - ctx.startedAt) / 1000) });
  });

  router.get('/auth/status', (req, res) => {
    const protectionEnabled = ctx.settings.get().protectionEnabled;
    res.json({ protectionEnabled, authenticated: !protectionEnabled || ctx.auth.isValid(ctx.auth.tokenFrom(req)) });
  });

  router.post('/auth/login', (req, res) => {
    const ip = remoteIp(req);
    const wait = ctx.auth.lockedOutFor(ip);
    if (wait > 0) {
      res.set('Retry-After', String(wait));
      throw new HttpError(429, 'locked_out', `Too many failed attempts. Try again in ${wait} seconds.`);
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || !ctx.settings.verifyPassword(password)) {
      ctx.auth.recordFailure(ip);
      ctx.activity.log('auth.failed', `Failed login attempt from ${ip}`, req.client);
      throw new HttpError(401, 'bad_password', 'Incorrect password');
    }
    ctx.auth.clearFailures(ip);
    const { token, maxAgeSeconds } = ctx.auth.createSession(ip);
    res.cookie(COOKIE_NAME, token, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: maxAgeSeconds * 1000 });
    ctx.activity.log('auth.login', `${req.client.name} (${ip}) signed in`, req.client);
    res.json({ authenticated: true, token });
  });

  router.post('/auth/logout', (req, res) => {
    ctx.auth.revoke(ctx.auth.tokenFrom(req));
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ authenticated: false });
  });

  return router;
}

export function appRoutes(ctx: Context): Router {
  const router = Router();

  router.get('/events', (req, res) => {
    if (ctx.hub.connectionsFromIp(req.client.ip) >= 20) throw new HttpError(429, 'too_many_streams', 'Too many live connections from this device');
    ctx.hub.connect(res, req.client, req.get('user-agent'));
  });

  router.get('/dashboard', async (req, res) => {
    const stats = ctx.library.stats();
    let disk: { free: number; total: number } | null = null;
    try {
      const s = await fs.promises.statfs(ctx.config.dataDir);
      disk = { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) };
    } catch {
      disk = null;
    }
    const recentDownloads = ctx.db
      .prepare("SELECT file_name AS fileName, client_name AS clientName, client_ip AS clientIp, finished_at AS at FROM transfers WHERE kind='download' AND status='completed' ORDER BY finished_at DESC LIMIT 8")
      .all();
    res.json({
      stats,
      disk,
      recentUploads: ctx.library.recentFiles(8),
      recentDownloads,
      activeTransfers: ctx.transfers.active(),
      connectedClients: ctx.hub.connectedCount(),
      server: {
        status: 'online',
        version: VERSION,
        startedAt: ctx.startedAt,
        host: ctx.config.host,
        port: ctx.config.port,
        addresses: lanAddresses(ctx.config.host),
        yourIp: req.client.ip,
      },
    });
  });

  router.get('/devices', (req, res) => {
    res.json({
      devices: ctx.hub.devices(),
      you: { id: req.client.id, ip: req.client.ip },
      server: { hostname: os.hostname(), port: ctx.config.port, host: ctx.config.host, addresses: lanAddresses(ctx.config.host) },
    });
  });

  router.get('/activity', (req, res) => {
    const q = req.query;
    res.json(
      ctx.activity.list({
        page: intIn(q.page, 1, 1, 100000),
        pageSize: intIn(q.pageSize, 50, 1, 200),
        group: typeof q.group === 'string' ? q.group : undefined,
        q: typeof q.q === 'string' ? q.q.slice(0, 100) : undefined,
      }),
    );
  });

  router.get('/transfers', (req, res) => {
    const q = req.query;
    res.json(
      ctx.transfers.list({
        page: intIn(q.page, 1, 1, 100000),
        pageSize: intIn(q.pageSize, 50, 1, 200),
        status: typeof q.status === 'string' ? q.status : undefined,
      }),
    );
  });

  const settingsView = () => {
    const s = ctx.settings.get();
    return {
      ...s,
      blockedExtensions: [...ALWAYS_BLOCKED].sort(),
      server: {
        version: VERSION,
        host: ctx.config.host,
        port: ctx.config.port,
        hostname: os.hostname(),
        addresses: lanAddresses(ctx.config.host),
        storagePath: ctx.config.dataDir,
        startedAt: ctx.startedAt,
      },
    };
  };

  router.get('/settings', (_req, res) => {
    res.json(settingsView());
  });

  router.put('/settings', (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Settings body must be an object', 'invalid_setting');
    const { passwordChanged } = ctx.settings.update(body);
    if (passwordChanged) ctx.auth.revokeAllExcept(ctx.auth.tokenFrom(req));
    ctx.activity.log('settings.update', `Settings updated${passwordChanged ? ' (access password changed)' : ''}`, req.client);
    ctx.hub.broadcast('settings', {});
    res.json(settingsView());
  });

  return router;
}
