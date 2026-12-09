import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { Context } from './context.js';
import type { ClientInfo } from './services/activity.js';
import { HttpError } from './errors.js';

declare module 'express-serve-static-core' {
  interface Request {
    client: ClientInfo;
  }
}

export function remoteIp(req: Request): string {
  const raw = req.socket.remoteAddress ?? 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  });
  next();
};

export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs);
  sweep.unref();
  return (req, res, next) => {
    const ip = remoteIp(req);
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, (h = { count: 0, reset: now + windowMs }));
    if (++h.count > max) {
      res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      next(new HttpError(429, 'rate_limited', 'Too many requests, slow down'));
      return;
    }
    next();
  };
}

export const requireCustomHeader: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-lanshare-client') !== '1') return next(new HttpError(403, 'csrf', 'Missing X-LANSHARE-Client header'));
  next();
};

const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export const identifyClient: RequestHandler = (req, _res, next) => {
  const ip = remoteIp(req);
  const rawId = req.get('x-client-id') ?? (typeof req.query.clientId === 'string' ? req.query.clientId : '');
  const rawName = req.get('x-client-name') ?? (typeof req.query.name === 'string' ? req.query.name : '');
  let name = '';
  try {
    name = decodeURIComponent(rawName);
  } catch {
    name = '';
  }
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40);
  req.client = {
    id: CLIENT_ID_RE.test(rawId) ? rawId : `ip-${ip}`,
    ip,
    name: name || `Device ${ip}`,
  };
  next();
};

export function requireAuth(ctx: Context): RequestHandler {
  return (req, _res, next) => {
    if (!ctx.settings.get().protectionEnabled) return next();
    if (ctx.auth.isValid(ctx.auth.tokenFrom(req))) return next();
    next(new HttpError(401, 'unauthorized', 'Access password required'));
  };
}

export function trackClient(ctx: Context): RequestHandler {
  return (req, _res, next) => {
    ctx.hub.touch(req.client, req.get('user-agent'));
    next();
  };
}

export const errorHandler = (silent: boolean): ErrorRequestHandler => (err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  void next;
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  const e = err as { type?: string; status?: number };
  if (e.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'too_large', message: 'Request body too large' } });
    return;
  }
  if (e.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON body' } });
    return;
  }
  if (!silent) console.error('[error]', err);
  res.status(500).json({ error: { code: 'internal', message: 'Internal server error' } });
};
