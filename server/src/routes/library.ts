import { Router } from 'express';
import type { Context } from '../context.js';
import { badRequest } from '../errors.js';
import { isValidId } from '../services/library.js';

function requireConfirm(q: unknown) {
  if (q !== 'true') throw badRequest('Destructive actions need confirm=true', 'confirmation_required');
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function intIn(v: unknown, def: number, min: number, max: number): number {
  const n = Number.parseInt(str(v), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

function idList(v: unknown, label: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 500 || !v.every(isValidId)) throw badRequest(`${label} must be a list of valid ids`, 'invalid_id');
  return [...new Set(v as string[])];
}

export function libraryRoutes(ctx: Context): Router {
  const router = Router();
  const { library, activity, hub } = ctx;

  router.get('/files', (req, res) => {
    const folderId = str(req.query.folderId) || 'root';
    library.requireFolder(folderId);
    const sort = ['name', 'size', 'date', 'type'].includes(str(req.query.sort)) ? str(req.query.sort) : 'name';
    const result = library.list({
      folderId,
      q: str(req.query.q).slice(0, 100),
      category: str(req.query.type) || 'all',
      sort,
      order: str(req.query.order) === 'desc' ? 'desc' : 'asc',
      page: intIn(req.query.page, 1, 1, 100000),
      pageSize: intIn(req.query.pageSize, 50, 1, 200),
    });
    res.json({ ...result, folder: library.getFolder(folderId), breadcrumb: library.breadcrumb(folderId), page: intIn(req.query.page, 1, 1, 100000), pageSize: intIn(req.query.pageSize, 50, 1, 200) });
  });

  router.get('/folders', (_req, res) => {
    res.json({ folders: library.allFolders() });
  });

  router.get('/files/:id', (req, res) => {
    const file = library.requireFile(req.params.id);
    res.json({ file, breadcrumb: library.breadcrumb(file.folderId) });
  });

  router.post('/folders', (req, res) => {
    const body = req.body ?? {};
    const folder = library.createFolder(str(body.parentId) || 'root', body.name, req.client.name);
    activity.log('folder.create', `Created folder "${folder.name}"`, req.client);
    hub.broadcast('files', { folderId: folder.parentId, op: 'folder.create' });
    res.status(201).json({ folder });
  });

  router.patch('/folders/:id', (req, res) => {
    const body = req.body ?? {};
    const { folder, before } = library.updateFolder(req.params.id, { name: body.name, parentId: body.parentId });
    if (folder.name !== before.name) activity.log('folder.rename', `Renamed folder "${before.name}" to "${folder.name}"`, req.client);
    if (folder.parentId !== before.parentId) activity.log('folder.move', `Moved folder "${folder.name}"`, req.client);
    hub.broadcast('files', { folderId: folder.parentId, op: 'folder.update', also: before.parentId });
    res.json({ folder });
  });

  router.delete('/folders/:id', async (req, res) => {
    requireConfirm(req.query.confirm);
    const folder = library.requireFolder(req.params.id);
    const { fileIds, folders } = library.deleteFolderTree(folder.id);
    await ctx.removeBlobs(fileIds);
    activity.log('folder.delete', `Deleted folder "${folder.name}" (${folders - 1} subfolders, ${fileIds.length} files)`, req.client);
    hub.broadcast('files', { folderId: folder.parentId, op: 'folder.delete' });
    res.json({ deletedFiles: fileIds.length, deletedFolders: folders });
  });

  router.patch('/files/:id', (req, res) => {
    const body = req.body ?? {};
    const { file, before } = library.updateFile(req.params.id, { name: body.name, folderId: body.folderId });
    if (file.name !== before.name) activity.log('file.rename', `Renamed "${before.name}" to "${file.name}"`, req.client);
    if (file.folderId !== before.folderId) activity.log('file.move', `Moved "${file.name}"`, req.client);
    hub.broadcast('files', { folderId: file.folderId, op: 'file.update', also: before.folderId });
    res.json({ file });
  });

  router.delete('/files/:id', async (req, res) => {
    requireConfirm(req.query.confirm);
    const file = library.deleteFile(req.params.id);
    await ctx.removeBlobs([file.id]);
    activity.log('file.delete', `Deleted "${file.name}"`, req.client);
    hub.broadcast('files', { folderId: file.folderId, op: 'file.delete' });
    res.json({ deleted: file.id });
  });

  router.post('/batch/delete', async (req, res) => {
    const body = req.body ?? {};
    if (body.confirm !== true) throw badRequest('Destructive actions need confirm: true', 'confirmation_required');
    const fileIds = idList(body.fileIds, 'fileIds');
    const folderIds = idList(body.folderIds, 'folderIds');
    if (folderIds.includes('root')) throw badRequest('The root folder cannot be deleted', 'forbidden_target');
    let files = 0;
    let folders = 0;
    for (const id of fileIds) {
      const f = library.getFile(id);
      if (!f) continue;
      library.deleteFile(id);
      await ctx.removeBlobs([id]);
      files++;
    }
    for (const id of folderIds) {
      if (!library.getFolder(id)) continue;
      const r = library.deleteFolderTree(id);
      await ctx.removeBlobs(r.fileIds);
      files += r.fileIds.length;
      folders += r.folders;
    }
    activity.log('file.delete', `Deleted ${files} file(s) and ${folders} folder(s)`, req.client);
    hub.broadcast('files', { op: 'batch.delete' });
    res.json({ deletedFiles: files, deletedFolders: folders });
  });

  router.post('/batch/move', (req, res) => {
    const body = req.body ?? {};
    const target = str(body.targetFolderId);
    library.requireFolder(target);
    const fileIds = idList(body.fileIds, 'fileIds');
    const folderIds = idList(body.folderIds, 'folderIds');
    let moved = 0;
    const errors: { id: string; message: string }[] = [];
    for (const id of fileIds) {
      try { library.updateFile(id, { folderId: target }); moved++; } catch (e) { errors.push({ id, message: (e as Error).message }); }
    }
    for (const id of folderIds) {
      try { library.updateFolder(id, { parentId: target }); moved++; } catch (e) { errors.push({ id, message: (e as Error).message }); }
    }
    if (moved > 0) activity.log('file.move', `Moved ${moved} item(s) to "${library.getFolder(target)?.name || 'All files'}"`, req.client);
    hub.broadcast('files', { op: 'batch.move' });
    res.json({ moved, errors });
  });

  return router;
}
