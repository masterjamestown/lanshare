import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Api, removeDir, startTestServer, sha256, waitFor } from './helpers.js';

describe('persistence and restarts', () => {
  test('files, folders, metadata, settings and passwords survive a server restart', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanshare-persist-'));
    try {
      let srv = await startTestServer({ dataDir });
      let api = new Api(srv.url, { clientId: 'client-pers-0001', name: 'Laptop 2' });
      const folder = (await api.post('/api/folders', { parentId: 'root', name: 'Coursework' })).body.folder;
      const data = Buffer.concat([Buffer.from('PK'), crypto.randomBytes(300_000)]);
      const up = await api.upload([{ name: 'essay.docx', data }], folder.id);
      const fileId = up.body.files[0].id;
      await api.patch(`/api/files/${fileId}`, { name: 'final essay.docx' });
      await (await api.raw(`/api/files/${fileId}/download`)).arrayBuffer();
      await api.request('PUT', '/api/settings', { maxFileSizeBytes: 5 * 1024 * 1024, accessPassword: 'persist-me', protectionEnabled: true });
      await srv.stop();

      srv = await startTestServer({ dataDir });
      api = new Api(srv.url, { clientId: 'client-pers-0001', name: 'Laptop 2' });
      assert.equal((await api.get('/api/files')).status, 401, 'protection setting persisted');
      const token = (await api.post('/api/auth/login', { password: 'persist-me' })).body.token;
      api = api.with({ token });
      const folders = (await api.get('/api/folders')).body.folders;
      assert.ok(folders.some((f: any) => f.id === folder.id && f.name === 'Coursework'));
      const meta = (await api.get(`/api/files/${fileId}`)).body.file;
      assert.equal(meta.name, 'final essay.docx');
      assert.equal(meta.size, data.length);
      assert.equal(meta.folderId, folder.id);
      assert.equal(meta.downloadCount, 1);
      assert.equal(meta.uploadedBy, 'Laptop 2');
      const dl = await api.raw(`/api/files/${fileId}/download`);
      assert.equal(sha256(Buffer.from(await dl.arrayBuffer())), sha256(data));
      assert.equal((await api.get('/api/settings')).body.maxFileSizeBytes, 5 * 1024 * 1024);
      const log = (await api.get('/api/activity?pageSize=200')).body.items;
      assert.ok(log.some((e: any) => e.type === 'file.upload'), 'activity log persisted');
      assert.equal(log.filter((e: any) => e.type === 'server.start').length, 2);
      assert.equal((await api.get('/api/dashboard')).body.stats.files, 1);
      await srv.stop();
    } finally {
      removeDir(dataDir);
    }
  });

  test('transfers cut off by a restart are marked interrupted and stale temp files removed', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanshare-interrupt-'));
    try {
      let srv = await startTestServer({ dataDir });
      const id = srv.running.ctx.transfers.start('upload', 'half.zip', 1000, { id: 'client-x-00001', ip: '127.0.0.1', name: 'X' });
      fs.writeFileSync(path.join(dataDir, 'tmp', 'stale.part'), 'partial');
      assert.equal(srv.running.ctx.transfers.active().length, 1);
      srv.running.server.closeAllConnections();
      await new Promise<void>((r) => srv.running.server.close(() => r()));
      srv.running.ctx.close();

      srv = await startTestServer({ dataDir });
      const api = new Api(srv.url);
      const t = (await api.get('/api/transfers')).body.items.find((x: any) => x.id === id);
      assert.equal(t.status, 'interrupted');
      assert.match(t.error, /restarted/);
      assert.equal(fs.readdirSync(path.join(dataDir, 'tmp')).length, 0);
      await srv.stop();
    } finally {
      removeDir(dataDir);
    }
  });

  test('an upload aborted by the client is recorded as interrupted and leaves no data behind', async () => {
    const srv = await startTestServer();
    try {
      const api = new Api(srv.url, { clientId: 'client-abort-0001', name: 'Flaky laptop' });
      const boundary = '----lanshareTestBoundary';
      const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cut.zip"\r\nContent-Type: application/zip\r\n\r\nPK`;
      const url = new URL(srv.url);
      await new Promise<void>((resolve) => {
        const req = http.request({
          host: url.hostname, port: url.port, path: '/api/files/upload?folderId=root', method: 'POST',
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(50_000_000), 'X-LANSHARE-Client': '1', 'X-Client-Id': 'client-abort-0001' },
        });
        req.on('error', () => {});
        req.write(head);
        req.write(Buffer.alloc(200_000, 1));
        setTimeout(() => {
          req.destroy();
          resolve();
        }, 300);
      });
      const t = await waitFor(async () => (await api.get('/api/transfers')).body.items.find((x: any) => x.status === 'interrupted' && x.fileName === 'cut.zip'), 4000, 'interrupted transfer');
      assert.equal(t.kind, 'upload');
      assert.equal((await api.get('/api/files')).body.total, 0);
      assert.equal(fs.readdirSync(path.join(srv.dataDir, 'files')).length, 0);
      assert.equal(fs.readdirSync(path.join(srv.dataDir, 'tmp')).length, 0);
      const retry = await api.upload([{ name: 'cut.zip', data: 'PKretry' }]);
      assert.equal(retry.status, 201);
    } finally {
      await srv.destroy();
    }
  });

  test('server refuses to start twice on the same port and shuts down cleanly', async () => {
    const srv = await startTestServer();
    try {
      const { loadConfig } = await import('../src/config.js');
      const { startServer } = await import('../src/server.js');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanshare-port-'));
      await assert.rejects(startServer(loadConfig({ host: '127.0.0.1', port: srv.running.port, dataDir: dir, silent: true, staticDir: null })), /EADDRINUSE/);
      removeDir(dir);
    } finally {
      await srv.destroy();
    }
  });
});
