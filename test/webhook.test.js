'use strict';

const { setupEnv, startServer, Client } = require('./helpers');

setupEnv();

const test = require('node:test');
const assert = require('node:assert/strict');

let server;
let baseUrl;
let appId;
const token = 'a'.repeat(48);

test.before(async () => {
  ({ server, baseUrl } = await startServer());
  const db = require('../src/config/db');
  const info = db.prepare(
    `INSERT INTO apps (name, safe_name, repo_url, branch, local_path, port, container_port, container_name, image_name, status, webhook_url)
     VALUES ('hook-app', 'hook-app', 'https://github.com/a/b', 'main', '/nonexistent', 4600, 3000, 'rehoster-hook-app', 'rehoster-img-hook-app', 'running', ?)`
  ).run(`http://localhost:3000/api/webhooks/deploy/1/${token}`);
  appId = info.lastInsertRowid;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test('webhook rejects a bad token with JSON 403 (not CSRF, not a login redirect)', async () => {
  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/wrong`, { json: {} });
  assert.equal(res.status, 403);
  assert.deepEqual(JSON.parse(res.text), { error: 'Invalid webhook token' });
});

test('webhook gives the same answer for unknown apps', async () => {
  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/999999/${token}`, { json: {} });
  assert.equal(res.status, 403);
});

test('webhook ping with a valid token succeeds without a session', async () => {
  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/${token}`, {
    json: { zen: 'hi' },
    headers: { 'x-github-event': 'ping' },
  });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.text).message, 'Webhook reachable');
  assert.equal(res.headers.getSetCookie().length, 0);
});

test('webhook push for another branch is skipped', async () => {
  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/${token}`, {
    json: { ref: 'refs/heads/other' },
    headers: { 'x-github-event': 'push' },
  });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.text).skipped, true);
});

test('per-app lock rejects concurrent operations', async () => {
  const appService = require('../src/services/appService');
  let release;
  const first = appService.withAppLock(appId, () => new Promise((r) => { release = r; }));
  assert.equal(appService.isOperationInProgress(appId), true);
  await assert.rejects(appService.withAppLock(appId, async () => {}), { code: 'operation_in_progress' });

  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/${token}`, {
    json: { ref: 'refs/heads/main' },
    headers: { 'x-github-event': 'push' },
  });
  assert.equal(JSON.parse(res.text).reason, 'deployment_in_progress');

  release();
  await first;
  assert.equal(appService.isOperationInProgress(appId), false);
});
