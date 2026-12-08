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

test('webhook verifies X-Hub-Signature-256 when GitHub sends one', async () => {
  const crypto = require('crypto');
  const body = JSON.stringify({ ref: 'refs/heads/other' });
  const sign = (key) => 'sha256=' + crypto.createHmac('sha256', key).update(body).digest('hex');
  const send = (signature) => new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/${token}`, {
    body,
    headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-hub-signature-256': signature },
  });

  const good = await send(sign(token));
  assert.equal(good.status, 200);
  assert.equal(JSON.parse(good.text).skipped, true);

  const bad = await send(sign('some-other-secret'));
  assert.equal(bad.status, 403);
  assert.deepEqual(JSON.parse(bad.text), { error: 'Invalid webhook signature' });
});

test('webhook accepts GitHub form-encoded deliveries, signed or not', async () => {
  const crypto = require('crypto');
  const body = new URLSearchParams({ payload: JSON.stringify({ ref: 'refs/heads/other' }) }).toString();
  const signature = 'sha256=' + crypto.createHmac('sha256', token).update(body).digest('hex');
  const res = await new Client(baseUrl).post(`/api/webhooks/deploy/${appId}/${token}`, {
    body,
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-github-event': 'push', 'x-hub-signature-256': signature },
  });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.text).reason, 'branch_mismatch:other');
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
