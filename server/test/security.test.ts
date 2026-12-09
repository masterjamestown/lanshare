import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Api, startTestServer, type TestServer } from './helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('input validation and upload restrictions', () => {
  let srv: TestServer;
  let api: Api;
  before(async () => {
    srv = await startTestServer();
    api = new Api(srv.url, { clientId: 'client-sec-0001', name: 'Sec' });
  });
  after(() => srv.destroy());

  test('path traversal in upload file names is neutralised; disk names are server-generated UUIDs', async () => {
    const attempts = ['../../evil.txt', '..\\..\\evil2.txt', '/etc/passwd.txt', 'C:\\Windows\\win.txt', 'a/../../b.txt'];
    const up = await api.upload(attempts.map((name) => ({ name, data: 'x' })));
    assert.equal(up.status, 201);
    const names = up.body.files.map((f: any) => f.name);
    assert.deepEqual(names, ['evil.txt', 'evil2.txt', 'passwd.txt', 'win.txt', 'b.txt']);
    const onDisk = fs.readdirSync(path.join(srv.dataDir, 'files'));
    assert.equal(onDisk.length, 5);
    for (const n of onDisk) assert.match(n, UUID);
    assert.equal(fs.existsSync(path.join(srv.dataDir, '..', 'evil.txt')), false);
  });

  test('reserved and malformed upload names are rejected', async () => {
    for (const name of ['con.txt', 'NUL', '..', '']) {
      const up = await api.upload([{ name, data: 'x' }]);
      assert.ok(up.status >= 400 && up.status < 500, `${JSON.stringify(name)} -> ${up.status}`);
    }
  });

  test('executable and unlisted file types are refused', async () => {
    const stored = fs.readdirSync(path.join(srv.dataDir, 'files')).length;
    for (const name of ['setup.exe', 'run.BAT', 'script.ps1', 'noextension', 'weird.xyz']) {
      const up = await api.upload([{ name, data: 'MZ' }]);
      assert.equal(up.status, 415, name);
      assert.equal(up.body.files.length, 0);
    }
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'files')).length, stored);
  });

  test('content must match the claimed extension for known formats', async () => {
    const up = await api.upload([{ name: 'fake.png', data: 'this is not a png' }]);
    assert.equal(up.status, 415);
    assert.equal(up.body.errors[0].message.includes('does not match'), true);
    const real = await api.upload([{ name: 'real.png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(8)]) }]);
    assert.equal(real.status, 201);
  });

  test('a rejected file does not prevent valid files in the same request', async () => {
    const up = await api.upload([{ name: 'ok.txt', data: 'fine' }, { name: 'bad.exe', data: 'MZ' }]);
    assert.equal(up.status, 201);
    assert.equal(up.body.files.length, 1);
    assert.equal(up.body.errors.length, 1);
  });

  test('size limit is enforced, partial data is removed, valid size still works', async () => {
    const s = await api.request('PUT', '/api/settings', { maxFileSizeBytes: 4096 });
    assert.equal(s.status, 200);
    const before = fs.readdirSync(path.join(srv.dataDir, 'files')).length;
    const big = await api.upload([{ name: 'toobig.txt', data: Buffer.alloc(10_000, 97) }]);
    assert.equal(big.status, 413);
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'files')).length, before);
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'tmp')).length, 0);
    assert.equal((await api.get('/api/files?q=toobig')).body.total, 0);
    const exact = await api.upload([{ name: 'exact.txt', data: Buffer.alloc(4096, 97) }]);
    assert.equal(exact.status, 201);
    const transfers = (await api.get('/api/transfers?status=failed')).body.items;
    assert.ok(transfers.some((t: any) => t.fileName === 'toobig.txt'));
  });

  test('an enormous declared body is refused up-front', async () => {
    const url = new URL(srv.url);
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: url.hostname, port: url.port, path: '/api/files/upload', method: 'POST',
          headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(10 * 1024 ** 4), 'X-LANSHARE-Client': '1' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
          req.destroy();
        },
      );
      req.on('error', (e) => (/ECONNRESET|socket hang up/.test(String(e)) ? undefined : reject(e)));
      req.write('--x');
    });
    assert.equal(status, 413);
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'tmp')).length, 0);
  });

  test('settings: executable types cannot be allowed, values are validated', async () => {
    assert.equal((await api.request('PUT', '/api/settings', { allowedExtensions: ['txt', 'exe'] })).status, 400);
    assert.equal((await api.request('PUT', '/api/settings', { allowedExtensions: ['../x'] })).status, 400);
    assert.equal((await api.request('PUT', '/api/settings', { allowedExtensions: [] })).status, 400);
    assert.equal((await api.request('PUT', '/api/settings', { maxFileSizeBytes: -5 })).status, 400);
    assert.equal((await api.request('PUT', '/api/settings', { maxFileSizeBytes: 'abc' })).status, 400);
    assert.equal((await api.request('PUT', '/api/settings', { protectionEnabled: true })).status, 400, 'needs a password');
    assert.equal((await api.request('PUT', '/api/settings', { accessPassword: '123' })).status, 400);
    const ok = await api.request('PUT', '/api/settings', { allowedExtensions: ['txt', '.PDF'] });
    assert.deepEqual(ok.body.allowedExtensions, ['pdf', 'txt']);
    assert.equal((await api.upload([{ name: 'now.csv', data: 'a' }])).status, 415);
    assert.equal((await api.upload([{ name: 'now.txt', data: 'a' }])).status, 201);
  });

  test('settings never expose password data or the filesystem layout of the database', async () => {
    const s = JSON.stringify((await api.get('/api/settings')).body);
    assert.equal(/passwordHash|scrypt|lanshare\.db/.test(s), false);
  });

  test('invalid ids and folder names are rejected', async () => {
    for (const id of ['..', '..%2F..%2Fetc', 'not-a-uuid', '%00']) {
      const r = await api.get(`/api/files/${id}`);
      assert.ok([400, 404].includes(r.status), `${id} -> ${r.status}`);
      assert.ok([400, 404].includes((await api.raw(`/api/files/${id}/download`)).status));
    }
    assert.equal((await api.get('/api/files?folderId=../..')).status, 400);
    for (const name of ['..', 'a/b', 'a\\b', 'CON', '', 'x'.repeat(500)]) {
      assert.equal((await api.post('/api/folders', { parentId: 'root', name })).status, 400, JSON.stringify(name).slice(0, 20));
    }
    assert.equal((await api.post('/api/folders', { parentId: '../..', name: 'x' })).status, 400);
    assert.equal((await api.post('/api/folders', { parentId: '00000000-0000-4000-8000-000000000000', name: 'x' })).status, 404);
    assert.equal((await api.post('/api/folders', { parentId: 'root' })).status, 400);
  });

  test('state-changing requests without the custom header are rejected (CSRF)', async () => {
    const naked = api.with({ noCsrf: true });
    const r = await naked.post('/api/folders', { parentId: 'root', name: 'csrf' });
    assert.equal(r.status, 403);
    assert.equal((await naked.get('/api/health')).status, 200);
  });

  test('malformed and oversized JSON bodies are rejected with JSON errors', async () => {
    const bad = await api.request('POST', '/api/folders', '{not json');
    assert.equal(bad.status, 400);
    const huge = await api.request('POST', '/api/folders', JSON.stringify({ name: 'x'.repeat(200_000) }));
    assert.equal(huge.status, 413);
  });

  test('uploads to a missing folder or without multipart fail cleanly', async () => {
    assert.equal((await api.upload([{ name: 'a.txt', data: 'a' }], '00000000-0000-4000-8000-000000000000')).status, 404);
    const r = await api.raw('/api/files/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 415);
    await r.arrayBuffer();
  });

  test('security headers are present and unknown API routes return JSON 404', async () => {
    const r = await api.raw('/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
    assert.equal(r.headers.get('x-powered-by'), null);
    await r.arrayBuffer();
    const nf = await api.get('/api/nothing-here');
    assert.equal(nf.status, 404);
    assert.equal(nf.body.error.code, 'not_found');
  });

  test('many files at once are accepted up to the per-request cap, extras are reported', async () => {
    await api.request('PUT', '/api/settings', { allowedExtensions: ['txt'] });
    const files = Array.from({ length: 55 }, (_, i) => ({ name: `bulk${i}.txt`, data: String(i) }));
    const up = await api.upload(files);
    assert.equal(up.status, 201);
    assert.equal(up.body.files.length, 50);
    assert.ok(up.body.errors.some((e: any) => /At most 50/.test(e.message)));
  });
});
