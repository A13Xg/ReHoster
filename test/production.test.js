'use strict';

const { setupEnv, startServer, Client } = require('./helpers');

// Mirrors docker-compose: NODE_ENV=production served over plain HTTP, with the
// placeholder secret from .env.example.
setupEnv({ NODE_ENV: 'production', SESSION_SECRET: 'replace-this-with-a-long-random-secret' });

const test = require('node:test');
const assert = require('node:assert/strict');

let server;
let baseUrl;

test.before(async () => {
  ({ server, baseUrl } = await startServer());
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test('placeholder session secret is replaced in production', () => {
  const config = require('../src/config/env');
  assert.notEqual(config.sessionSecret, 'replace-this-with-a-long-random-secret');
  assert.equal(config.sessionSecretEphemeral, true);
});

test('login works over plain HTTP in production (cookie not forced Secure)', async () => {
  const c = new Client(baseUrl);
  const res = await c.login();
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().find((h) => h.startsWith('rehoster.sid='));
  assert.ok(cookie, 'session cookie set');
  assert.doesNotMatch(cookie, /;\s*Secure/i);
  const page = await c.get('/admin/change-password');
  assert.equal(page.status, 200);
});

test('production errors do not leak stack traces', async () => {
  const res = await new Client(baseUrl).post('/admin/groups', { form: { name: 'x' } });
  assert.equal(res.status, 403); // CSRF check runs before auth
  assert.doesNotMatch(res.text, /node_modules|at csrfMiddleware/);
});
