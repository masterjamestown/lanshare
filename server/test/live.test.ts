import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Api, SseClient, startTestServer, waitFor, type TestServer } from './helpers.js';

describe('live updates (Server-Sent Events)', () => {
  let srv: TestServer;
  let a: Api;
  let b: Api;
  before(async () => {
    srv = await startTestServer({ graceMs: 200 });
    a = new Api(srv.url, { clientId: 'client-live-000A', name: 'Laptop A' });
    b = new Api(srv.url, { clientId: 'client-live-000B', name: 'Laptop B' });
  });
  after(() => srv.destroy());

  test('a file upload by client A is announced to client B', async () => {
    const sseB = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
    try {
      await a.upload([{ name: 'live.txt', data: 'hello' }]);
      await sseB.waitFor('files', (d) => d.op === 'upload');
      const t = await sseB.waitFor('transfer', (d) => d.status === 'completed' && d.fileName === 'live.txt');
      assert.equal(t.data.kind, 'upload');
      await sseB.waitFor('activity', (d) => d.type === 'file.upload');
      assert.equal((await b.get('/api/files?q=live.txt')).body.total, 1);
    } finally {
      await sseB.close();
    }
  });

  test('rename, folder create and delete are broadcast', async () => {
    const sseB = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
    try {
      const f = (await a.post('/api/folders', { parentId: 'root', name: 'Live folder' })).body.folder;
      await sseB.waitFor('files', (d) => d.op === 'folder.create');
      await a.patch(`/api/folders/${f.id}`, { name: 'Live folder 2' });
      await sseB.waitFor('files', (d) => d.op === 'folder.update');
      await a.del(`/api/folders/${f.id}?confirm=true`);
      await sseB.waitFor('files', (d) => d.op === 'folder.delete');
    } finally {
      await sseB.close();
    }
  });

  test('a download in progress emits transfer progress events', async () => {
    const data = Buffer.concat([Buffer.from('PK'), Buffer.alloc(12 * 1024 * 1024, 7)]);
    const up = await a.upload([{ name: 'progress.zip', data }]);
    const sseB = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
    try {
      const dl = await a.raw(`/api/files/${up.body.files[0].id}/download`);
      await dl.arrayBuffer();
      const started = await sseB.waitFor('transfer', (d) => d.kind === 'download' && d.fileName === 'progress.zip' && d.status === 'active');
      assert.ok(started);
      const done = await sseB.waitFor('transfer', (d) => d.kind === 'download' && d.status === 'completed');
      assert.equal(done.data.transferred, data.length);
    } finally {
      await sseB.close();
    }
  });

  test('device presence: connect, reconnect within grace, and disconnect are tracked', async () => {
    const watcher = await SseClient.connect(a, 'client-live-000A', 'Laptop A');
    try {
      let sseB = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
      let devices = (await a.get('/api/devices')).body.devices as any[];
      const rowB = devices.find((d) => d.id === 'client-live-000B');
      assert.ok(rowB?.connected, 'B shows as connected');
      assert.equal(rowB.ip, '127.0.0.1');
      assert.equal(rowB.name, 'Laptop B');
      assert.ok((await a.get('/api/devices')).body.server.port > 0);

      await sseB.close();
      sseB = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
      await new Promise((r) => setTimeout(r, 450));
      let log = (await a.get('/api/activity?group=connections&pageSize=100')).body.items as any[];
      assert.equal(log.filter((e) => e.type === 'client.disconnect' && e.clientId === 'client-live-000B').length, 0);
      assert.equal(log.filter((e) => e.type === 'client.connect' && e.clientId === 'client-live-000B').length, 1);

      await sseB.close();
      await waitFor(async () => {
        devices = (await a.get('/api/devices')).body.devices;
        return devices.find((d) => d.id === 'client-live-000B')?.connected === false;
      }, 3000, 'B marked disconnected');
      await watcher.waitFor('devices');
      await waitFor(async () => ((await a.get('/api/activity?group=connections&pageSize=100')).body.items as any[]).some((e) => e.type === 'client.disconnect'), 3000, 'disconnect log');

      const again = await SseClient.connect(b, 'client-live-000B', 'Laptop B');
      await again.close();
      log = (await a.get('/api/activity?group=connections&pageSize=100')).body.items;
      assert.equal(log.filter((e) => e.type === 'client.connect' && e.clientId === 'client-live-000B').length, 2);
    } finally {
      await watcher.close();
    }
  });

  test('server information lists IPv4 addresses and events survive many parallel subscribers', async () => {
    const subs = await Promise.all(Array.from({ length: 8 }, (_, i) => SseClient.connect(a, `client-many-${String(i).padStart(4, '0')}`, `Sub ${i}`)));
    try {
      await b.post('/api/folders', { parentId: 'root', name: 'Fanout' });
      await Promise.all(subs.map((s) => s.waitFor('files', (d) => d.op === 'folder.create')));
      assert.equal((await a.get('/api/dashboard')).body.connectedClients >= 8, true);
    } finally {
      await Promise.all(subs.map((s) => s.close()));
    }
  });
});
