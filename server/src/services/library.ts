import crypto from 'node:crypto';
import { ROOT_FOLDER_ID, transaction, likeEscape, type DB } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { extensionOf, validateName, withSuffix } from '../names.js';
import { extensionsForCategory, infoFor, KNOWN_EXTENSIONS, type Category, type PreviewKind } from '../filetypes.js';

export interface FolderView {
  id: string;
  parentId: string | null;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface FileView {
  id: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  category: Category;
  preview: PreviewKind | null;
  folderId: string;
  createdAt: number;
  updatedAt: number;
  uploadedBy: string | null;
  uploadedByIp: string | null;
  downloadCount: number;
}

interface FileRow {
  id: string; folder_id: string; name: string; ext: string; mime: string; size: number;
  created_at: number; updated_at: number; uploaded_by: string | null; uploaded_by_ip: string | null; download_count: number;
}
interface FolderRow {
  id: string; parent_id: string | null; name: string; created_at: number; updated_at: number;
}

const FILE_COLS = 'id, folder_id, name, ext, mime, size, created_at, updated_at, uploaded_by, uploaded_by_ip, download_count';
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isValidId(id: unknown): id is string {
  return typeof id === 'string' && (id === ROOT_FOLDER_ID || ID_RE.test(id));
}

export function toFileView(r: FileRow): FileView {
  const info = infoFor(r.ext);
  return {
    id: r.id, name: r.name, ext: r.ext, mime: r.mime, size: r.size, category: info.category, preview: info.preview ?? null,
    folderId: r.folder_id, createdAt: r.created_at, updatedAt: r.updated_at, uploadedBy: r.uploaded_by,
    uploadedByIp: r.uploaded_by_ip, downloadCount: r.download_count,
  };
}

const toFolderView = (r: FolderRow): FolderView => ({
  id: r.id, parentId: r.parent_id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at,
});

export interface ListQuery {
  folderId: string;
  q: string;
  category: string;
  sort: string;
  order: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export class Library {
  constructor(private db: DB) {}

  getFolder(id: string): FolderView | null {
    const r = this.db.prepare('SELECT id, parent_id, name, created_at, updated_at FROM folders WHERE id = ? AND status = 1').get(id) as FolderRow | undefined;
    return r ? toFolderView(r) : null;
  }

  requireFolder(id: string): FolderView {
    if (!isValidId(id)) throw badRequest('Invalid folder id', 'invalid_id');
    const f = this.getFolder(id);
    if (!f) throw notFound('Folder not found');
    return f;
  }

  allFolders(): FolderView[] {
    const rows = this.db.prepare('SELECT id, parent_id, name, created_at, updated_at FROM folders WHERE status = 1 ORDER BY name').all() as unknown as FolderRow[];
    return rows.map(toFolderView);
  }

  breadcrumb(id: string): FolderView[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE up(id, parent_id, name, created_at, updated_at, depth) AS (
           SELECT id, parent_id, name, created_at, updated_at, 0 FROM folders WHERE id = ? AND status = 1
           UNION ALL
           SELECT f.id, f.parent_id, f.name, f.created_at, f.updated_at, up.depth + 1 FROM folders f JOIN up ON f.id = up.parent_id WHERE f.status = 1
         ) SELECT id, parent_id, name, created_at, updated_at FROM up WHERE id <> 'root' ORDER BY depth DESC`,
      )
      .all(id) as unknown as FolderRow[];
    return rows.map(toFolderView);
  }

  private descendantFolderIds(id: string): string[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE sub(id) AS (
           SELECT id FROM folders WHERE id = ? AND status = 1
           UNION ALL SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id WHERE f.status = 1
         ) SELECT id FROM sub`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private nameTaken(folderId: string, name: string, excludeFileId?: string, excludeFolderId?: string): boolean {
    const f = this.db.prepare('SELECT 1 AS x FROM files WHERE folder_id = ? AND name = ? AND id <> ? AND status = 1').get(folderId, name, excludeFileId ?? '');
    if (f) return true;
    const d = this.db.prepare('SELECT 1 AS x FROM folders WHERE parent_id = ? AND name = ? AND id <> ? AND status = 1').get(folderId, name, excludeFolderId ?? '');
    return !!d;
  }

  createFolder(parentId: string, rawName: unknown, by: string | null): FolderView {
    const v = validateName(rawName);
    if (!v.ok) throw badRequest(v.error, 'invalid_name');
    return transaction(this.db, () => {
      this.requireFolder(parentId);
      if (this.nameTaken(parentId, v.name)) throw conflict(`"${v.name}" already exists in this folder`);
      const id = crypto.randomUUID();
      const now = Date.now();
      this.db.prepare('INSERT INTO folders(id, parent_id, name, created_at, updated_at, created_by) VALUES(?,?,?,?,?,?)').run(id, parentId, v.name, now, now, by);
      return this.getFolder(id)!;
    });
  }

  updateFolder(id: string, patch: { name?: unknown; parentId?: unknown }): { folder: FolderView; before: FolderView } {
    if (id === ROOT_FOLDER_ID) throw badRequest('The root folder cannot be changed', 'forbidden_target');
    return transaction(this.db, () => {
      const before = this.requireFolder(id);
      let name = before.name;
      let parentId = before.parentId!;
      if (patch.name !== undefined) {
        const v = validateName(patch.name);
        if (!v.ok) throw badRequest(v.error, 'invalid_name');
        name = v.name;
      }
      if (patch.parentId !== undefined) {
        if (!isValidId(patch.parentId)) throw badRequest('Invalid destination folder', 'invalid_id');
        this.requireFolder(patch.parentId);
        if (this.descendantFolderIds(id).includes(patch.parentId)) throw badRequest('A folder cannot be moved into itself', 'invalid_move');
        parentId = patch.parentId;
      }
      if (this.nameTaken(parentId, name, undefined, id)) throw conflict(`"${name}" already exists in the destination`);
      this.db.prepare('UPDATE folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ?').run(name, parentId, Date.now(), id);
      return { folder: this.getFolder(id)!, before };
    });
  }

  deleteFolderTree(id: string): { fileIds: string[]; folders: number } {
    if (id === ROOT_FOLDER_ID) throw badRequest('The root folder cannot be deleted', 'forbidden_target');
    return transaction(this.db, () => {
      this.requireFolder(id);
      const ids = this.descendantFolderIds(id);
      const ph = ids.map(() => '?').join(',');
      const now = Date.now();
      const fileIds = (this.db.prepare(`SELECT id FROM files WHERE folder_id IN (${ph}) AND status = 1`).all(...ids) as { id: string }[]).map((r) => r.id);
      this.db.prepare(`UPDATE files SET status = 0, deleted_at = ?, updated_at = ? WHERE folder_id IN (${ph}) AND status = 1`).run(now, now, ...ids);
      this.db.prepare(`UPDATE folders SET status = 0, deleted_at = ?, updated_at = ? WHERE id IN (${ph}) AND status = 1`).run(now, now, ...ids);
      return { fileIds, folders: ids.length };
    });
  }

  getFile(id: string): FileView | null {
    const r = this.db.prepare(`SELECT ${FILE_COLS} FROM files WHERE id = ? AND status = 1`).get(id) as FileRow | undefined;
    return r ? toFileView(r) : null;
  }

  requireFile(id: string): FileView {
    if (!isValidId(id) || id === ROOT_FOLDER_ID) throw badRequest('Invalid file id', 'invalid_id');
    const f = this.getFile(id);
    if (!f) throw notFound('File not found');
    return f;
  }

  insertFile(args: { id: string; folderId: string; name: string; size: number; by: string | null; ip: string | null }): FileView {
    const ext = extensionOf(args.name);
    const info = infoFor(ext);
    return transaction(this.db, () => {
      this.requireFolder(args.folderId);
      let name = args.name;
      for (let n = 1; this.nameTaken(args.folderId, name); n++) name = withSuffix(args.name, n);
      const now = Date.now();
      this.db
        .prepare(`INSERT INTO files(${FILE_COLS}) VALUES(?,?,?,?,?,?,?,?,?,?,0)`)
        .run(args.id, args.folderId, name, ext, info.mime, args.size, now, now, args.by, args.ip);
      return this.getFile(args.id)!;
    });
  }

  updateFile(id: string, patch: { name?: unknown; folderId?: unknown }): { file: FileView; before: FileView } {
    return transaction(this.db, () => {
      const before = this.requireFile(id);
      let name = before.name;
      let folderId = before.folderId;
      if (patch.name !== undefined) {
        const v = validateName(patch.name);
        if (!v.ok) throw badRequest(v.error, 'invalid_name');
        if (extensionOf(v.name) !== before.ext) throw badRequest(`The file extension must stay ".${before.ext}"`, 'invalid_name');
        name = v.name;
      }
      if (patch.folderId !== undefined) {
        if (!isValidId(patch.folderId)) throw badRequest('Invalid destination folder', 'invalid_id');
        this.requireFolder(patch.folderId);
        folderId = patch.folderId;
      }
      if (this.nameTaken(folderId, name, id)) throw conflict(`"${name}" already exists in the destination`);
      this.db.prepare('UPDATE files SET name = ?, folder_id = ?, updated_at = ? WHERE id = ?').run(name, folderId, Date.now(), id);
      return { file: this.getFile(id)!, before };
    });
  }

  deleteFile(id: string): FileView {
    return transaction(this.db, () => {
      const f = this.requireFile(id);
      const now = Date.now();
      this.db.prepare('UPDATE files SET status = 0, deleted_at = ?, updated_at = ? WHERE id = ? AND status = 1').run(now, now, id);
      return f;
    });
  }

  countDownload(id: string) {
    this.db.prepare('UPDATE files SET download_count = download_count + 1 WHERE id = ? AND status = 1').run(id);
  }

  list(q: ListQuery) {
    const search = q.q.trim();
    const where: string[] = ['status = 1'];
    const params: (string | number)[] = [];
    if (search) {
      where.push("name LIKE ? ESCAPE '\\'");
      params.push(`%${likeEscape(search)}%`);
    } else {
      where.push('folder_id = ?');
      params.push(q.folderId);
    }
    const folderWhere = search ? "status = 1 AND name LIKE ? ESCAPE '\\' AND id <> 'root'" : 'status = 1 AND parent_id = ?';
    const folderParams = [search ? `%${likeEscape(search)}%` : q.folderId];

    if (q.category && q.category !== 'all') {
      if (q.category === 'other') {
        where.push(`ext NOT IN (${KNOWN_EXTENSIONS.map(() => '?').join(',')})`);
        params.push(...KNOWN_EXTENSIONS);
      } else {
        const exts = extensionsForCategory(q.category as Category);
        where.push(`ext IN (${exts.map(() => '?').join(',') || "''"})`);
        params.push(...exts);
      }
    }
    const dir = q.order === 'desc' ? 'DESC' : 'ASC';
    const sortCol = { name: 'name COLLATE NOCASE', size: 'size', date: 'created_at', type: 'ext' }[q.sort] ?? 'name COLLATE NOCASE';
    const clause = `WHERE ${where.join(' AND ')}`;
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM files ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT ${FILE_COLS} FROM files ${clause} ORDER BY ${sortCol} ${dir}, name COLLATE NOCASE ASC, id LIMIT ? OFFSET ?`)
      .all(...params, q.pageSize, (q.page - 1) * q.pageSize) as unknown as FileRow[];

    let folders: FolderView[] = [];
    if (!q.category || q.category === 'all') {
      const frows = this.db
        .prepare(`SELECT id, parent_id, name, created_at, updated_at FROM folders WHERE ${folderWhere} ORDER BY name COLLATE NOCASE ${q.sort === 'name' ? dir : 'ASC'} LIMIT 500`)
        .all(...folderParams) as unknown as FolderRow[];
      folders = frows.map(toFolderView);
    }
    return { files: rows.map(toFileView), folders, total };
  }

  stats() {
    const totals = this.db.prepare('SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM files WHERE status = 1').get() as { files: number; bytes: number };
    const folders = (this.db.prepare("SELECT COUNT(*) AS n FROM folders WHERE id <> 'root' AND status = 1").get() as { n: number }).n;
    const byExt = this.db.prepare('SELECT ext, COUNT(*) AS n, SUM(size) AS bytes FROM files WHERE status = 1 GROUP BY ext').all() as { ext: string; n: number; bytes: number }[];
    const byCategory: Record<string, { count: number; bytes: number }> = {};
    for (const r of byExt) {
      const c = infoFor(r.ext).category;
      const e = (byCategory[c] ??= { count: 0, bytes: 0 });
      e.count += r.n;
      e.bytes += r.bytes;
    }
    return { files: totals.files, bytes: totals.bytes, folders, byCategory };
  }

  recentFiles(limit: number): FileView[] {
    return (this.db.prepare(`SELECT ${FILE_COLS} FROM files WHERE status = 1 ORDER BY created_at DESC LIMIT ?`).all(limit) as unknown as FileRow[]).map(toFileView);
  }
}
