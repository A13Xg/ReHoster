'use strict';

const { setupEnv, startServer, Client, loginAndChangePassword, canSymlink } = require('./helpers');

const tmp = setupEnv();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

let server;
let baseUrl;

test.before(async () => {
  ({ server, baseUrl } = await startServer());
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test('login page renders', async () => {
  const res = await new Client(baseUrl).get('/login');
  assert.equal(res.status, 200);
  assert.match(res.text, /Sign In/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('admin pages and JSON endpoints require a session', async () => {
  const c = new Client(baseUrl);
  for (const p of ['/admin/apps', '/admin/settings', '/status', '/status.json', '/metrics.json', '/analytics.json', '/api/system-logs']) {
    const res = await c.get(p);
    assert.equal(res.status, 302, p);
    assert.equal(res.location, '/login', p);
  }
});

test('unknown routes return 404 without a stack trace', async () => {
  const res = await new Client(baseUrl).get('/definitely-not-here');
  assert.equal(res.status, 404);
  assert.doesNotMatch(res.text, /node_modules|at \w+ \(/);
});

test('wrong credentials are rejected', async () => {
  const res = await new Client(baseUrl).login('Admin', 'wrong');
  assert.equal(res.status, 200);
  assert.match(res.text, /Invalid username or password/);
});

test('forced password change cannot be skipped', async () => {
  const c = new Client(baseUrl);
  const login = await c.login();
  assert.equal(login.status, 302);
  assert.equal(login.location, '/admin/change-password');

  const page = await c.get('/admin/apps');
  assert.equal(page.status, 302);
  assert.equal(page.location, '/admin/change-password');

  const api = await c.get('/admin/apps/1/status', { headers: { accept: 'application/json' } });
  assert.equal(api.status, 403);

  const form = await c.get('/admin/change-password');
  assert.equal(form.status, 200);
});

test('POSTs without a CSRF token are rejected; with one they succeed', async () => {
  const c = new Client(baseUrl);
  await loginAndChangePassword(c);

  const denied = await c.post('/admin/groups', { form: { name: 'no-token' } });
  assert.equal(denied.status, 403);
  assert.doesNotMatch(denied.text, /at csrfMiddleware/);

  const token = await c.csrfToken('/admin/groups');
  const ok = await c.post('/admin/groups', { form: { _csrf: token, name: 'with-token', color: '#123456' } });
  assert.equal(ok.status, 302);
  const list = await c.get('/admin/groups');
  assert.match(list.text, /with-token/);
});

test('authenticated pages render after the password change', async () => {
  const c = new Client(baseUrl);
  await c.login('Admin', 'a-much-better-password');
  for (const p of ['/admin/apps', '/admin/apps/new', '/admin/groups', '/admin/metrics', '/admin/analytics', '/admin/upgrade', '/status']) {
    const res = await c.get(p);
    assert.equal(res.status, 200, p);
  }
  const status = await c.get('/status.json');
  assert.equal(status.status, 200);
  assert.equal(JSON.parse(status.text).dbOk, true);
});

test('settings reject an invalid timezone and accept a valid one', async () => {
  const c = new Client(baseUrl);
  await c.login('Admin', 'a-much-better-password');
  const token = await c.csrfToken('/admin/groups');
  const bad = await c.post('/admin/settings', { form: { _csrf: token, locale: 'en-US', timezone: 'Not/AZone' } });
  assert.equal(bad.status, 400);
  const good = await c.post('/admin/settings', { form: { _csrf: token, locale: 'en-GB', timezone: 'Europe/London' } });
  assert.equal(good.status, 302);
  const after = await c.get('/admin/groups');
  assert.equal(after.status, 200);
});

test('Settings page port range and restart policy are validated and take effect', async () => {
  const c = new Client(baseUrl);
  await c.login('Admin', 'a-much-better-password');
  const token = await c.csrfToken('/admin/groups');
  const post = (form) => c.post('/admin/settings', { form: { _csrf: token, ...form } });

  assert.equal((await post({ port_range_start: '6000', port_range_end: '5000' })).status, 400);
  assert.equal((await post({ port_range_start: 'abc', port_range_end: '5000' })).status, 400);
  assert.equal((await post({ docker_restart_policy: 'sometimes' })).status, 400);

  assert.equal((await post({ port_range_start: '5200', port_range_end: '5300', docker_restart_policy: 'always' })).status, 302);
  const runtimeSettings = require('../src/services/runtimeSettings');
  const portService = require('../src/services/portService');
  assert.deepEqual(runtimeSettings.getPortRange(), { start: 5200, end: 5300 });
  assert.equal(runtimeSettings.getRestartPolicy(), 'always');
  assert.equal(portService.assignPort(), 5200);
  assert.throws(() => portService.assignPort(4100), /out of range \(5200-5300\)/);

  // Restore the defaults for later tests.
  assert.equal((await post({ port_range_start: '4000', port_range_end: '4999', docker_restart_policy: 'unless-stopped' })).status, 302);
});

test('file editor saves files larger than 100 KB and blocks symlink escapes', async (t) => {
  const db = require('../src/config/db');
  const appDir = path.join(tmp, 'managed-apps', 'files-app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'big.txt'), 'x');
  fs.writeFileSync(path.join(tmp, 'outside-secret.txt'), 'top secret');
  const symlinks = canSymlink();
  if (symlinks) fs.symlinkSync(path.join(tmp, 'outside-secret.txt'), path.join(appDir, 'leak.txt'));
  const { lastInsertRowid: id } = db.prepare(
    `INSERT INTO apps (name, safe_name, repo_url, branch, local_path, port, container_port, container_name, image_name, status)
     VALUES ('files-app', 'files-app', 'https://github.com/a/b', 'main', ?, 4500, 3000, 'rehoster-files-app', 'rehoster-img-files-app', 'stopped')`
  ).run(appDir);

  const c = new Client(baseUrl);
  await c.login('Admin', 'a-much-better-password');
  const token = await c.csrfToken('/admin/groups');

  const content = 'y'.repeat(300 * 1024);
  const save = await c.post(`/admin/apps/${id}/files/save`, {
    json: { path: 'big.txt', content },
    headers: { 'x-csrf-token': token },
  });
  assert.equal(save.status, 200, save.text.slice(0, 200));
  assert.equal(fs.readFileSync(path.join(appDir, 'big.txt'), 'utf8').length, content.length);

  if (!symlinks) {
    t.diagnostic('symlinks not permitted on this host; symlink-escape checks skipped');
    return;
  }

  const view = await c.get(`/admin/apps/${id}/files/view?path=leak.txt`);
  assert.equal(view.status, 400);
  assert.doesNotMatch(view.text, /top secret/);

  const dl = await c.get(`/admin/apps/${id}/files/download?path=leak.txt`);
  assert.equal(dl.status, 400);

  const write = await c.post(`/admin/apps/${id}/files/save`, {
    json: { path: 'leak.txt', content: 'pwned' },
    headers: { 'x-csrf-token': token },
  });
  assert.equal(write.status, 400);
  assert.equal(fs.readFileSync(path.join(tmp, 'outside-secret.txt'), 'utf8'), 'top secret');
});
