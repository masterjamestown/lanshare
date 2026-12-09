import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Api, SseClient, startTestServer, type TestServer } from './helpers.js';

describe('access protection', () => {
  let srv: TestServer;
  let anon: Api;
  before(async () => {
    srv = await startTestServer({ password: 'correct horse' });
    anon = new Api(srv.url, { clientId: 'client-auth-0001' });
  });
  after(() => srv.destroy());

  test('public endpoints stay open, everything else needs a session', async () => {
    assert.equal((await anon.get('/api/health')).status, 200);
    const st = await anon.get('/api/auth/status');
    assert.deepEqual(st.body, { protectionEnabled: true, authenticated: false });
    for (const p of ['/api/files', '/api/folders', '/api/dashboard', '/api/devices', '/api/activity', '/api/transfers', '/api/settings']) {
      assert.equal((await anon.get(p)).status, 401, p);
    }
    assert.equal((await anon.post('/api/folders', { name: 'x' })).status, 401);
    assert.equal((await anon.upload([{ name: 'a.txt', data: 'a' }])).status, 401);
    await assert.rejects(SseClient.connect(anon, 'client-auth-0001'), /401/);
  });

  test('wrong password is refused, correct password works via bearer token and cookie', async () => {
    assert.equal((await anon.post('/api/auth/login', { password: 'nope' })).status, 401);
    assert.equal((await anon.post('/api/auth/login', {})).status, 401);
    const ok = await anon.post('/api/auth/login', { password: 'correct horse' });
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    const authed = anon.with({ token: ok.body.token });
    assert.equal((await authed.get('/api/files')).status, 200);
    assert.equal((await authed.upload([{ name: 'secret.txt', data: 's' }])).status, 201);
    const viaCookie = await fetch(`${srv.url}/api/files`, { headers: { Cookie: cookie.split(';')[0] } });
    assert.equal(viaCookie.status, 200);
    await viaCookie.arrayBuffer();
    const id = (await authed.get('/api/files')).body.files[0].id;
    assert.equal((await anon.raw(`/api/files/${id}/download`)).status, 401);
    const dl = await fetch(`${srv.url}/api/files/${id}/download`, { headers: { Cookie: cookie.split(';')[0] } });
    assert.equal(await dl.text(), 's');
    assert.equal((await authed.post('/api/auth/logout')).status, 200);
    assert.equal((await authed.get('/api/files')).status, 401);
  });

  test('sessions can be revoked by changing the password; other sessions are logged out', async () => {
    const a = anon.with({ token: (await anon.post('/api/auth/login', { password: 'correct horse' })).body.token });
    const b = anon.with({ token: (await anon.post('/api/auth/login', { password: 'correct horse' })).body.token });
    const r = await a.request('PUT', '/api/settings', { accessPassword: 'a brand new one' });
    assert.equal(r.status, 200);
    assert.equal((await a.get('/api/files')).status, 200, 'current session survives');
    assert.equal((await b.get('/api/files')).status, 401, 'other sessions are revoked');
    assert.equal((await anon.post('/api/auth/login', { password: 'correct horse' })).status, 401);
    assert.equal((await anon.post('/api/auth/login', { password: 'a brand new one' })).status, 200);
  });

  test('brute force is throttled by lockout', async () => {
    const fresh = await startTestServer({ password: 'secret-pass' });
    try {
      const c = new Api(fresh.url, { clientId: 'client-brute-0001' });
      for (let i = 0; i < 8; i++) assert.equal((await c.post('/api/auth/login', { password: `guess${i}` })).status, 401);
      const locked = await c.post('/api/auth/login', { password: 'secret-pass' });
      assert.equal(locked.status, 429, 'even the correct password is refused while locked out');
      assert.ok(Number(locked.headers.get('retry-after')) > 0);
    } finally {
      await fresh.destroy();
    }
  });

  test('protection can be disabled again by an authenticated user', async () => {
    const fresh = await startTestServer({ password: 'secret-pass' });
    try {
      const c = new Api(fresh.url);
      const token = (await c.post('/api/auth/login', { password: 'secret-pass' })).body.token;
      const authed = c.with({ token });
      assert.equal((await authed.request('PUT', '/api/settings', { protectionEnabled: false })).status, 200);
      assert.equal((await c.get('/api/files')).status, 200);
      assert.equal((await c.request('PUT', '/api/settings', { protectionEnabled: true })).status, 200, 're-enable with stored password');
      assert.equal((await c.get('/api/files')).status, 401);
    } finally {
      await fresh.destroy();
    }
  });
});
