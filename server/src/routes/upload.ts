import fs from 'node:fs';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Router } from 'express';
import busboy from 'busboy';
import type { Context } from '../context.js';
import { HttpError, badRequest } from '../errors.js';
import { extensionOf, sanitizeUploadName } from '../names.js';
import { ALWAYS_BLOCKED, magicMatches } from '../filetypes.js';
import { isValidId, type FileView } from '../services/library.js';

const MAX_FILES_PER_REQUEST = 50;

interface UploadError {
  name: string;
  status: number;
  message: string;
}

export function uploadRoutes(ctx: Context): Router {
  const router = Router();

  router.post('/files/upload', async (req, res) => {
    const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : 'root';
    if (!isValidId(folderId)) throw badRequest('Invalid folder id', 'invalid_id');
    ctx.library.requireFolder(folderId);
    if (!req.is('multipart/form-data')) throw new HttpError(415, 'unsupported_media_type', 'Uploads must be multipart/form-data');

    const settings = ctx.settings.get();
    const allowAll = settings.allowedExtensions.includes('*');
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > settings.maxFileSizeBytes * MAX_FILES_PER_REQUEST + 1024 * 1024) {
      throw new HttpError(413, 'too_large', 'Upload is larger than the server allows');
    }

    const client = req.client;
    const errors: UploadError[] = [];
    const jobs: Promise<FileView | undefined>[] = [];
    const activeStreams = new Set<Readable>();
    let aborted = false;

    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        defParamCharset: 'utf8',
        preservePath: false,
        limits: { files: MAX_FILES_PER_REQUEST, fileSize: settings.maxFileSizeBytes + 1, fields: 10, parts: MAX_FILES_PER_REQUEST + 10 },
      });
    } catch {
      throw badRequest('Malformed multipart request', 'bad_multipart');
    }

    parser.on('file', (_field, stream, info) => {
      jobs.push(handleFile(stream, info.filename));
    });
    parser.on('filesLimit', () => errors.push({ name: '', status: 413, message: `At most ${MAX_FILES_PER_REQUEST} files per request` }));

    async function handleFile(stream: Readable, rawName: string | undefined): Promise<FileView | undefined> {
      const named = sanitizeUploadName(rawName);
      if (!named.ok) {
        stream.resume();
        errors.push({ name: String(rawName).slice(0, 100), status: 400, message: named.error });
        return;
      }
      const name = named.name;
      const ext = extensionOf(name);
      if (ALWAYS_BLOCKED.has(ext) || !ext || (!allowAll && !settings.allowedExtensions.includes(ext))) {
        stream.resume();
        errors.push({ name, status: 415, message: ext ? `File type ".${ext}" is not allowed` : 'Files without an extension are not allowed' });
        return;
      }

      const blobId = crypto.randomUUID();
      const tmp = `${ctx.tmpDir}/${blobId}.part`;
      const transferId = ctx.transfers.start('upload', name, declared || 0, client, null);
      let received = 0;
      const head: Buffer[] = [];
      let headLen = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          received += chunk.length;
          if (headLen < 16) {
            head.push(chunk.subarray(0, 16 - headLen));
            headLen += Math.min(chunk.length, 16 - headLen);
          }
          ctx.transfers.progress(transferId, received);
          cb(null, chunk);
        },
      });
      activeStreams.add(stream);
      try {
        await pipeline(stream, meter, fs.createWriteStream(tmp, { flags: 'wx' }));
        if (aborted) throw new Error('Connection lost');
        if (received > settings.maxFileSizeBytes) throw new HttpError(413, 'too_large', `"${name}" exceeds the ${settings.maxFileSizeBytes} byte limit`);
        if (!magicMatches(ext, Buffer.concat(head))) throw new HttpError(415, 'content_mismatch', `"${name}" content does not match its .${ext} extension`);
        await fs.promises.rename(tmp, ctx.blobPath(blobId));
        let file: FileView;
        try {
          file = ctx.library.insertFile({ id: blobId, folderId, name, size: received, by: client.name, ip: client.ip });
        } catch (err) {
          await ctx.removeBlobs([blobId]);
          throw err;
        }
        ctx.transfers.setFile(transferId, file.id, received);
        ctx.transfers.finish(transferId, 'completed');
        ctx.activity.log('file.upload', `Uploaded "${file.name}" (${received} bytes)`, client);
        ctx.hub.broadcast('files', { folderId, op: 'upload' });
        return file;
      } catch (err) {
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        const message = err instanceof Error ? err.message : 'Upload failed';
        const status = err instanceof HttpError ? err.status : aborted ? 499 : 500;
        ctx.transfers.finish(transferId, aborted ? 'interrupted' : 'failed', message);
        if (!aborted) ctx.activity.log('transfer.failed', `Upload of "${name}" failed: ${message}`, client);
        errors.push({ name, status, message: err instanceof HttpError ? message : aborted ? 'Connection lost during upload' : 'Upload failed' });
      } finally {
        activeStreams.delete(stream);
      }
    }

    req.on('close', () => {
      if (req.complete) return;
      aborted = true;
      for (const s of activeStreams) s.destroy(new Error('Connection lost'));
    });

    await new Promise<void>((resolve) => {
      parser.on('close', resolve);
      parser.on('error', (err) => {
        errors.push({ name: '', status: 400, message: (err as Error).message || 'Malformed upload' });
        for (const s of activeStreams) s.destroy(new Error('Malformed upload'));
        resolve();
      });
      req.pipe(parser);
    });
    const saved = (await Promise.all(jobs)).filter((f): f is FileView => !!f);
    if (aborted || res.headersSent) return;

    if (saved.length === 0 && errors.length === 0) throw badRequest('No file was uploaded', 'no_file');
    const status = saved.length > 0 ? 201 : errors[0].status;
    res.status(status).json({ files: saved, errors });
  });

  return router;
}
