'use strict';

// Shared test setup: isolated temp data dirs + an initialised SQLite DB.
// Must be required BEFORE any module under src/ (config is read at load time).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function setupEnv(overrides = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rehoster-test-'));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    ADMIN_USERNAME: 'Admin',
    ADMIN_PASSWORD: 'ReHostPassword',
    DATABASE_PATH: path.join(tmp, 'data', 'test.sqlite'),
    MANAGED_APPS_DIR: path.join(tmp, 'managed-apps'),
    DOCKER_AUTO_REPAIR: 'false',
  }, overrides);

  execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'db', 'init.js')], {
    env: process.env,
    cwd: tmp,
    stdio: 'ignore',
  });
  return tmp;
}

async function startServer() {
  const app = require('../src/app');
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

// Minimal fetch wrapper with a cookie jar and no automatic redirects.
class Client {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  async request(method, urlPath, { body, headers = {}, form, json } = {}) {
    const h = { ...headers };
    if (this.cookies.size) {
      h.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    let payload = body;
    if (form) {
      h['content-type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(form).toString();
    } else if (json !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(json);
    }
    const res = await fetch(this.baseUrl + urlPath, { method, headers: h, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get('location') };
  }

  get(p, opts) { return this.request('GET', p, opts); }
  post(p, opts) { return this.request('POST', p, opts); }

  async csrfToken(pagePath = '/admin/change-password') {
    const res = await this.get(pagePath);
    const m = res.text.match(/name="csrf-token" content="([a-f0-9]+)"/)
      || res.text.match(/name="_csrf" value="([a-f0-9]+)"/);
    if (!m) throw new Error(`No CSRF token on ${pagePath} (status ${res.status})`);
    return m[1];
  }

  async login(username = 'Admin', password = 'ReHostPassword') {
    return this.post('/login', { form: { username, password } });
  }
}

async function loginAndChangePassword(client, newPassword = 'a-much-better-password') {
  await client.login();
  const token = await client.csrfToken('/admin/change-password');
  const res = await client.post('/admin/change-password', {
    form: { _csrf: token, currentPassword: 'ReHostPassword', newPassword, confirmPassword: newPassword },
  });
  if (res.status !== 302) throw new Error(`Password change failed: ${res.status}`);
  return newPassword;
}

// Windows without Developer Mode/admin rights refuses to create symlinks (EPERM).
// Symlink-escape assertions are skipped there; CI (Linux) always runs them.
let symlinkSupport;
function canSymlink() {
  if (symlinkSupport !== undefined) return symlinkSupport;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rehoster-symlink-probe-'));
  try {
    fs.writeFileSync(path.join(dir, 'target'), '');
    fs.symlinkSync(path.join(dir, 'target'), path.join(dir, 'link'));
    symlinkSupport = true;
  } catch {
    symlinkSupport = false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return symlinkSupport;
}

module.exports = { setupEnv, startServer, Client, loginAndChangePassword, canSymlink };
