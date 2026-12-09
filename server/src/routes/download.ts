import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Router, type Request } from 'express';
import type { Context } from '../context.js';
import { HttpError, notFound } from '../errors.js';

export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

export function contentDisposition(kind: 'attachment' | 'inline', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

export function downloadRoutes(ctx: Context): Router {
  const router = Router();

  async function serve(req: Request, res: import('express').Response, disposition: 'attachment' | 'inline') {
    const file = ctx.library.requireFile(req.params.id as string);
    if (disposition === 'inline' && !file.preview) throw new HttpError(415, 'no_preview', 'This file type cannot be previewed');
    const path = ctx.blobPath(file.id);
    let size: number;
    try {
      size = (await fs.promises.stat(path)).size;
    } catch {
      ctx.activity.log('file.missing', `Stored data for "${file.name}" is missing on disk`, req.client);
      throw notFound('The stored file data is missing on the server');
    }
    const range = parseRange(req.headers.range, size);
    if (range === 'invalid') {
      res.status(416).set('Content-Range', `bytes */${size}`).end();
      return;
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    const length = size === 0 ? 0 : end - start + 1;

    const mime = file.preview === 'text' ? 'text/plain; charset=utf-8' : file.mime;
    res.status(range ? 206 : 200).set({
      'Content-Type': disposition === 'attachment' ? 'application/octet-stream' : mime,
      'Content-Length': String(length),
      'Accept-Ranges': 'bytes',
      'Content-Disposition': contentDisposition(disposition, file.name),
      'Cache-Control': 'private, no-cache',
    });
    if (range) res.set('Content-Range', `bytes ${start}-${end}/${size}`);
    if (req.method === 'HEAD' || length === 0) {
      res.end();
      return;
    }

    const track = disposition === 'attachment';
    const transferId = track ? ctx.transfers.start('download', file.name, length, req.client, file.id) : null;
    let sent = 0;
    const stream = fs.createReadStream(path, { start, end });
    stream.on('data', (c) => {
      sent += c.length;
      if (transferId) ctx.transfers.progress(transferId, sent);
    });
    try {
      await pipeline(stream, res);
      if (transferId) {
        ctx.transfers.finish(transferId, 'completed');
        ctx.library.countDownload(file.id);
        ctx.activity.log('file.download', `Downloaded "${file.name}"`, req.client);
        ctx.hub.broadcast('files', { folderId: file.folderId, op: 'download' });
      }
    } catch {
      if (transferId) {
        ctx.transfers.finish(transferId, 'interrupted', 'Connection closed before the download finished');
      }
    }
  }

  router.get('/files/:id/download', (req, res) => serve(req, res, 'attachment'));
  router.get('/files/:id/preview', (req, res) => serve(req, res, 'inline'));
  return router;
}
