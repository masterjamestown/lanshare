import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Api, startTestServer, sha256, type TestServer } from './helpers.js';
import { sanitizeUploadName, validateName, withSuffix } from '../src/names.js';
import { parseRange } from '../src/routes/download.js';

describe('names and ranges (unit)', () => {
  test('validateName rejects unsafe names', () => {
    for (const bad of ['', '  ', '.', '..', 'a/b', 'a\\b', 'CON', 'nul.txt', 'x:y', 'a<b', 'trail.', 'q?', 'a\u0000b', 'x'.repeat(300)]) {
      assert.equal(validateName(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
    }
    assert.deepEqual(validateName('  Report 2024.pdf '), { ok: true, name: 'Report 2024.pdf' });
    assert.equal(validateName(42).ok, false);
  });
  test('sanitizeUploadName strips directories', () => {
    assert.deepEqual(sanitizeUploadName('../../etc/passwd.txt'), { ok: true, name: 'passwd.txt' });
    assert.deepEqual(sanitizeUploadName('C:\\Windows\\evil.txt'), { ok: true, name: 'evil.txt' });
    assert.equal(sanitizeUploadName('..').ok, false);
    assert.equal(sanitizeUploadName('aux.txt').ok, false);
  });
  test('withSuffix', () => {
    assert.equal(withSuffix('a.txt', 2), 'a (2).txt');
    assert.equal(withSuffix('noext', 1), 'noext (1)');
  });
  test('parseRange', () => {
    assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 });
    assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
    assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
    assert.deepEqual(parseRange('bytes=5-500', 100), { start: 5, end: 99 });
    assert.equal(parseRange('bytes=100-', 100), 'invalid');
    assert.equal(parseRange('bytes=9-2', 100), 'invalid');
    assert.equal(parseRange('items=1-2', 100), 'invalid');
    assert.equal(parseRange(undefined, 100), null);
  });
});

describe('file management', () => {
  let srv: TestServer;
  let api: Api;
  before(async () => {
    srv = await startTestServer();
    api = new Api(srv.url, { clientId: 'client-aaaa-0001', name: 'Laptop A' });
  });
  after(() => srv.destroy());

  test('health endpoint is available', async () => {
    const r = await api.get('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'LANSHARE');
  });

  test('upload stores a file and download returns identical bytes', async () => {
    const data = crypto.randomBytes(200_000);
    const up = await api.upload([{ name: 'data.zip', data: Buffer.concat([Buffer.from('PK'), data]) }]);
    assert.equal(up.status, 201);
    const file = up.body.files[0];
    assert.equal(file.name, 'data.zip');
    assert.equal(file.size, data.length + 2);
    assert.equal(file.uploadedBy, 'Laptop A');
    const dl = await api.raw(`/api/files/${file.id}/download`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition')!, /attachment; filename="data.zip"/);
    assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.equal(sha256(buf), sha256(Buffer.concat([Buffer.from('PK'), data])));
  });

  test('multiple files in one request, metadata is persisted in listing', async () => {
    const up = await api.upload([
      { name: 'a.txt', data: 'alpha' },
      { name: 'b.txt', data: 'bravo!' },
      { name: 'c.csv', data: 'x,y\n1,2' },
    ]);
    assert.equal(up.status, 201);
    assert.equal(up.body.files.length, 3);
    const list = await api.get('/api/files?q=.txt');
    const names = list.body.files.map((f: any) => f.name);
    assert.ok(names.includes('a.txt') && names.includes('b.txt'));
    const meta = await api.get(`/api/files/${up.body.files[1].id}`);
    assert.equal(meta.body.file.size, 6);
    assert.equal(meta.body.file.mime, 'text/plain');
    assert.equal(meta.body.file.category, 'document');
  });

  test('duplicate names get a numeric suffix instead of overwriting', async () => {
    await api.upload([{ name: 'dup.txt', data: 'one' }]);
    const second = await api.upload([{ name: 'dup.txt', data: 'two' }]);
    assert.equal(second.body.files[0].name, 'dup (1).txt');
    const first = (await api.get('/api/files?q=dup')).body.files.find((f: any) => f.name === 'dup.txt');
    assert.equal(await (await api.raw(`/api/files/${first.id}/download`)).text(), 'one');
  });

  test('unicode file names round-trip', async () => {
    const up = await api.upload([{ name: 'résumé – 报告.txt', data: 'hi' }]);
    assert.equal(up.body.files[0].name, 'résumé – 报告.txt');
    const dl = await api.raw(`/api/files/${up.body.files[0].id}/download`);
    assert.match(dl.headers.get('content-disposition')!, /filename\*=UTF-8''r%C3%A9sum%C3%A9/);
    await dl.arrayBuffer();
  });

  test('range downloads support resuming', async () => {
    const data = crypto.randomBytes(5000);
    const up = await api.upload([{ name: 'range.zip', data: Buffer.concat([Buffer.from('PK'), data]) }]);
    const id = up.body.files[0].id;
    const part = await api.raw(`/api/files/${id}/download`, { headers: { Range: 'bytes=1000-1999' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 1000-1999/5002');
    assert.equal(Buffer.from(await part.arrayBuffer()).length, 1000);
    const bad = await api.raw(`/api/files/${id}/download`, { headers: { Range: 'bytes=99999-' } });
    assert.equal(bad.status, 416);
    await bad.arrayBuffer();
  });

  test('large file (48 MB) streams in and out intact', async () => {
    const big = crypto.randomBytes(48 * 1024 * 1024);
    big[0] = 0x50; big[1] = 0x4b;
    const up = await api.upload([{ name: 'big.zip', data: big }]);
    assert.equal(up.status, 201);
    assert.equal(up.body.files[0].size, big.length);
    const dl = await api.raw(`/api/files/${up.body.files[0].id}/download`);
    assert.equal(sha256(Buffer.from(await dl.arrayBuffer())), sha256(big));
    await api.del(`/api/files/${up.body.files[0].id}?confirm=true`);
  });

  test('rename file: success, extension locked, conflict, invalid name', async () => {
    const up = await api.upload([{ name: 'old.txt', data: 'x' }, { name: 'taken.txt', data: 'y' }]);
    const id = up.body.files[0].id;
    const ok = await api.patch(`/api/files/${id}`, { name: 'new name.txt' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.file.name, 'new name.txt');
    assert.equal((await api.patch(`/api/files/${id}`, { name: 'new name.pdf' })).status, 400);
    assert.equal((await api.patch(`/api/files/${id}`, { name: 'TAKEN.txt' })).status, 409);
    assert.equal((await api.patch(`/api/files/${id}`, { name: '../x.txt' })).status, 400);
  });

  test('folders: create, nest, duplicate, move, breadcrumb, cycle protection', async () => {
    const a = (await api.post('/api/folders', { parentId: 'root', name: 'Projects' })).body.folder;
    const b = (await api.post('/api/folders', { parentId: a.id, name: 'Year 1' })).body.folder;
    assert.equal((await api.post('/api/folders', { parentId: 'root', name: 'projects' })).status, 409);
    const up = await api.upload([{ name: 'inner.txt', data: 'inside' }], b.id);
    assert.equal(up.status, 201);
    const listing = await api.get(`/api/files?folderId=${b.id}`);
    assert.deepEqual(listing.body.breadcrumb.map((f: any) => f.name), ['Projects', 'Year 1']);
    assert.equal(listing.body.files[0].name, 'inner.txt');
    assert.equal((await api.patch(`/api/folders/${a.id}`, { parentId: b.id })).status, 400);
    assert.equal((await api.patch(`/api/folders/${b.id}`, { name: 'Year 2' })).body.folder.name, 'Year 2');
    const c = (await api.post('/api/folders', { parentId: 'root', name: 'Archive' })).body.folder;
    const mv = await api.post('/api/batch/move', { targetFolderId: c.id, fileIds: [up.body.files[0].id], folderIds: [] });
    assert.equal(mv.body.moved, 1);
    assert.equal((await api.get(`/api/files?folderId=${c.id}`)).body.files.length, 1);
    assert.equal((await api.get(`/api/files?folderId=${b.id}`)).body.files.length, 0);
    assert.equal((await api.patch('/api/folders/root', { name: 'x' })).status, 400);
  });

  test('search, type filter, sorting and pagination', async () => {
    const f = (await api.post('/api/folders', { parentId: 'root', name: 'Listing' })).body.folder;
    const files = Array.from({ length: 12 }, (_, i) => ({ name: `item${String(i).padStart(2, '0')}.txt`, data: 'x'.repeat(i + 1) }));
    await api.upload(files, f.id);
    await api.upload([{ name: 'pic.png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(10)]) }], f.id);
    const p1 = (await api.get(`/api/files?folderId=${f.id}&pageSize=5&page=1&sort=name`)).body;
    const p3 = (await api.get(`/api/files?folderId=${f.id}&pageSize=5&page=3&sort=name`)).body;
    assert.equal(p1.total, 13);
    assert.equal(p1.files.length, 5);
    assert.equal(p3.files.length, 3);
    const bySize = (await api.get(`/api/files?folderId=${f.id}&sort=size&order=desc&pageSize=3`)).body.files.map((x: any) => x.size);
    assert.deepEqual(bySize, [...bySize].sort((x, y) => y - x));
    const imgs = (await api.get(`/api/files?folderId=${f.id}&type=image`)).body;
    assert.equal(imgs.total, 1);
    assert.equal(imgs.files[0].name, 'pic.png');
    const search = (await api.get('/api/files?q=item1')).body;
    assert.ok(search.files.every((x: any) => x.name.includes('item1')));
    assert.equal(search.total, 2);
    const percent = (await api.get('/api/files?q=%25')).body;
    assert.equal(percent.total, 0, 'LIKE wildcards in the query are escaped');
  });

  test('delete requires confirmation, soft-deletes in database (status 1 -> 0), and allows re-uploading same name', async () => {
    const up = await api.upload([{ name: 'gone.txt', data: 'bye' }]);
    const id = up.body.files[0].id;
    const activeRow = srv.running.ctx.db.prepare('SELECT status, deleted_at FROM files WHERE id = ?').get(id) as { status: number; deleted_at: number | null };
    assert.equal(activeRow.status, 1);
    assert.equal(activeRow.deleted_at, null);
    assert.equal((await api.del(`/api/files/${id}`)).status, 400);
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'files', id)));
    assert.equal((await api.del(`/api/files/${id}?confirm=true`)).status, 200);
    assert.equal(fs.existsSync(path.join(srv.dataDir, 'files', id)), false);
    assert.equal((await api.get(`/api/files/${id}`)).status, 404);
    assert.equal((await api.raw(`/api/files/${id}/download`)).status, 404);
    // Row remains in SQLite with status = 0 and deleted_at set
    const deletedRow = srv.running.ctx.db.prepare('SELECT status, deleted_at FROM files WHERE id = ?').get(id) as { status: number; deleted_at: number | null };
    assert.equal(deletedRow.status, 0);
    assert.ok(typeof deletedRow.deleted_at === 'number' && deletedRow.deleted_at > 0);
    // Uploading a new file with the same name succeeds without suffix collision
    const again = await api.upload([{ name: 'gone.txt', data: 'back' }]);
    assert.equal(again.status, 201);
    assert.equal(again.body.files[0].name, 'gone.txt');
    await api.del(`/api/files/${again.body.files[0].id}?confirm=true`);
  });

  test('folder delete is recursive, soft-deletes rows (status = 0), and cleans every blob', async () => {
    const top = (await api.post('/api/folders', { parentId: 'root', name: 'Doomed' })).body.folder;
    const sub = (await api.post('/api/folders', { parentId: top.id, name: 'Deeper' })).body.folder;
    const u1 = await api.upload([{ name: 'one.txt', data: '1' }], top.id);
    const u2 = await api.upload([{ name: 'two.txt', data: '2' }], sub.id);
    assert.equal((await api.del(`/api/folders/${top.id}`)).status, 400);
    const r = await api.del(`/api/folders/${top.id}?confirm=true`);
    assert.equal(r.body.deletedFiles, 2);
    assert.equal(r.body.deletedFolders, 2);
    for (const u of [u1, u2]) {
      assert.equal(fs.existsSync(path.join(srv.dataDir, 'files', u.body.files[0].id)), false);
      const row = srv.running.ctx.db.prepare('SELECT status, deleted_at FROM files WHERE id = ?').get(u.body.files[0].id) as { status: number; deleted_at: number | null };
      assert.equal(row.status, 0);
      assert.ok(row.deleted_at);
    }
    const fRow = srv.running.ctx.db.prepare('SELECT status, deleted_at FROM folders WHERE id = ?').get(top.id) as { status: number; deleted_at: number | null };
    assert.equal(fRow.status, 0);
    assert.ok(fRow.deleted_at);
    // Re-creating a folder with the same name succeeds
    const recreated = await api.post('/api/folders', { parentId: 'root', name: 'Doomed' });
    assert.equal(recreated.status, 201);
    await api.del(`/api/folders/${recreated.body.folder.id}?confirm=true`);
    assert.equal((await api.del('/api/folders/root?confirm=true')).status, 400);
  });

  test('batch delete', async () => {
    const f = (await api.post('/api/folders', { parentId: 'root', name: 'Batch' })).body.folder;
    const up = await api.upload([{ name: 'b1.txt', data: '1' }, { name: 'b2.txt', data: '2' }]);
    assert.equal((await api.post('/api/batch/delete', { fileIds: [], folderIds: [f.id] })).status, 400);
    const r = await api.post('/api/batch/delete', { confirm: true, fileIds: up.body.files.map((x: any) => x.id), folderIds: [f.id] });
    assert.equal(r.body.deletedFiles, 2);
    assert.equal(r.body.deletedFolders, 1);
  });

  test('previews: inline for supported types, refused otherwise', async () => {
    const txt = (await api.upload([{ name: 'p.txt', data: '<script>alert(1)</script>' }])).body.files[0];
    const pr = await api.raw(`/api/files/${txt.id}/preview`);
    assert.equal(pr.status, 200);
    assert.equal(pr.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.match(pr.headers.get('content-disposition')!, /^inline/);
    await pr.arrayBuffer();
    const zip = (await api.upload([{ name: 'p.zip', data: 'PKxx' }])).body.files[0];
    const r = await api.raw(`/api/files/${zip.id}/preview`);
    assert.equal(r.status, 415);
    await r.arrayBuffer();
  });

  test('dashboard reports real counts', async () => {
    const d = (await api.get('/api/dashboard')).body;
    assert.ok(d.stats.files > 0);
    assert.ok(d.stats.bytes > 0);
    assert.equal(d.server.status, 'online');
    assert.ok(Array.isArray(d.recentUploads));
    assert.equal(typeof d.connectedClients, 'number');
  });

  test('activity log records file operations', async () => {
    const log = (await api.get('/api/activity?group=files&pageSize=200')).body;
    const types = new Set(log.items.map((i: any) => i.type));
    for (const t of ['file.upload', 'file.rename', 'file.delete', 'file.download', 'folder.create']) assert.ok(types.has(t), `missing ${t}`);
  });
});
