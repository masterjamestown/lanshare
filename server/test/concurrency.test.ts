import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Api, startTestServer, sha256, type TestServer } from './helpers.js';

describe('concurrent clients', () => {
  let srv: TestServer;
  let clients: Api[];
  before(async () => {
    srv = await startTestServer();
    clients = [1, 2, 3].map((n) => new Api(srv.url, { clientId: `client-conc-000${n}`, name: `Laptop ${n + 1}` }));
  });
  after(() => srv.destroy());

  test('30 simultaneous uploads from 3 clients all succeed with intact content', async () => {
    const payloads = Array.from({ length: 30 }, (_, i) => ({
      name: `parallel-${i}.zip`,
      data: Buffer.concat([Buffer.from('PK'), crypto.randomBytes(20_000 + i * 997)]),
    }));
    const results = await Promise.all(payloads.map((p, i) => clients[i % 3].upload([p])));
    for (const r of results) assert.equal(r.status, 201);
    for (let i = 0; i < payloads.length; i++) {
      const file = results[i].body.files[0];
      const dl = await clients[(i + 1) % 3].raw(`/api/files/${file.id}/download`);
      assert.equal(sha256(Buffer.from(await dl.arrayBuffer())), sha256(payloads[i].data), `file ${i}`);
    }
    assert.equal((await clients[0].get('/api/files?pageSize=200')).body.total, 30);
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'tmp')).length, 0, 'no temp files left over');
  });

  test('simultaneous uploads of the same name never overwrite each other', async () => {
    const f = (await clients[0].post('/api/folders', { parentId: 'root', name: 'Same name' })).body.folder;
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => clients[i % 3].upload([{ name: 'same.txt', data: `content-${i}` }], f.id)),
    );
    assert.ok(results.every((r) => r.status === 201));
    const names = results.map((r) => r.body.files[0].name);
    assert.equal(new Set(names.map((n: string) => n.toLowerCase())).size, 12, 'all names unique');
    const contents = new Set<string>();
    for (const r of results) contents.add(await (await clients[0].raw(`/api/files/${r.body.files[0].id}/download`)).text());
    assert.equal(contents.size, 12, 'every upload kept its own data');
  });

  test('racing folder creation yields exactly one winner', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => clients[i % 3].post('/api/folders', { parentId: 'root', name: 'Race' })));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 9);
  });

  test('racing renames to one target: one wins, others conflict', async () => {
    const up = await clients[0].upload(Array.from({ length: 6 }, (_, i) => ({ name: `r${i}.txt`, data: String(i) })));
    const results = await Promise.all(up.body.files.map((f: any, i: number) => clients[i % 3].patch(`/api/files/${f.id}`, { name: 'winner.txt' })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 5);
  });

  test('concurrent downloads of one large file by three clients', async () => {
    const data = Buffer.concat([Buffer.from('PK'), crypto.randomBytes(8 * 1024 * 1024)]);
    const up = await clients[0].upload([{ name: 'shared-big.zip', data }]);
    const id = up.body.files[0].id;
    const hashes = await Promise.all(
      [0, 1, 2, 0, 1, 2].map(async (c) => sha256(Buffer.from(await (await clients[c].raw(`/api/files/${id}/download`)).arrayBuffer()))),
    );
    assert.ok(hashes.every((h) => h === sha256(data)));
    const dls = (await clients[0].get('/api/transfers?status=completed&pageSize=200')).body.items.filter((t: any) => t.kind === 'download' && t.fileName === 'shared-big.zip');
    assert.equal(dls.length, 6);
    assert.equal((await clients[0].get(`/api/files/${id}`)).body.file.downloadCount, 6);
  });

  test('uploading into a folder that is deleted mid-flight leaves no orphan data', async () => {
    const f = (await clients[0].post('/api/folders', { parentId: 'root', name: 'Vanishing' })).body.folder;
    const before = fs.readdirSync(path.join(srv.dataDir, 'files')).length;
    const big = Buffer.concat([Buffer.from('PK'), crypto.randomBytes(6 * 1024 * 1024)]);
    const [up, del] = await Promise.all([
      clients[1].upload([{ name: 'late.zip', data: big }], f.id),
      (async () => {
        await new Promise((r) => setTimeout(r, 5));
        return clients[2].del(`/api/folders/${f.id}?confirm=true`);
      })(),
    ]);
    assert.equal(del.status, 200);
    assert.ok(up.status === 201 || up.status === 404, `upload status ${up.status}`);
    assert.equal(fs.readdirSync(path.join(srv.dataDir, 'files')).length, before);
    assert.equal((await clients[0].get('/api/files?q=late.zip')).body.total, 0);
  });
});
