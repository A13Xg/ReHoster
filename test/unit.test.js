'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  isValidRepoUrl, isValidBranchName, sanitizeAppName, validateAppInput,
} = require('../src/utils/validation');
const { safeEqual, jsonForScript } = require('../src/utils/security');
const { canSymlink } = require('./helpers');

test('isValidRepoUrl accepts GitHub https/ssh and rejects others', () => {
  assert.equal(isValidRepoUrl('https://github.com/A13Xg/ReHoster'), true);
  assert.equal(isValidRepoUrl('https://github.com/A13Xg/ReHoster.git'), true);
  assert.equal(isValidRepoUrl('git@github.com:A13Xg/ReHoster.git'), true);
  assert.equal(isValidRepoUrl('https://evil.example/A13Xg/ReHoster'), false);
  assert.equal(isValidRepoUrl('https://github.com/A13Xg/ReHoster; rm -rf /'), false);
  assert.equal(isValidRepoUrl('file:///etc'), false);
});

test('isValidBranchName blocks option-like and malformed names', () => {
  for (const ok of ['main', 'feature/x', 'release-1.2', 'v1_0']) assert.equal(isValidBranchName(ok), true, ok);
  for (const bad of ['', '-x', '--upload-pack', 'a..b', 'a b', 'a;b', '/main', 'main/', 'x.lock', 'a'.repeat(101)]) {
    assert.equal(isValidBranchName(bad), false, bad);
  }
});

test('validateAppInput reports branch problems', () => {
  const base = { name: 'x', repoUrl: 'https://github.com/a/b', containerPort: '3000' };
  assert.equal(validateAppInput({ ...base, branch: 'main' }).valid, true);
  assert.equal(validateAppInput({ ...base, branch: '--force' }).valid, false);
});

test('sanitizeAppName produces docker/path safe names', () => {
  assert.equal(sanitizeAppName('My Cool App!!'), 'my-cool-app');
  assert.equal(sanitizeAppName('../../etc'), 'etc');
  assert.ok(sanitizeAppName('x'.repeat(500)).length <= 50);
});

test('safeEqual compares strings in constant time semantics', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual(undefined, 'abc'), false);
});

test('jsonForScript cannot close a <script> element', () => {
  const out = jsonForScript('</script><script>alert(1)</script>');
  assert.ok(!out.includes('<'));
  assert.equal(JSON.parse(out), '</script><script>alert(1)</script>');
});

function makePathsFixture() {
  // paths.js loads config; give it harmless defaults.
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-0123456789abcdef';
  const { safeJoin } = require('../src/utils/paths');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rehoster-paths-'));
  const base = path.join(root, 'app');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(base, 'sub'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(base, 'ok.txt'), 'ok');
  return { safeJoin, root, base, outside };
}

test('safeJoin blocks lexical traversal', () => {
  const { safeJoin, base } = makePathsFixture();
  assert.equal(safeJoin(base, 'ok.txt'), path.join(base, 'ok.txt'));
  assert.equal(safeJoin(base, 'sub/new-file.txt'), path.join(base, 'sub', 'new-file.txt'));
  assert.throws(() => safeJoin(base, '../outside/secret.txt'), /Path traversal/);
});

test('safeJoin blocks symlink escapes', { skip: !canSymlink() && 'symlinks not permitted on this host' }, () => {
  const { safeJoin, root, base, outside } = makePathsFixture();
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(base, 'leak'));
  fs.symlinkSync(outside, path.join(base, 'leakdir'));
  fs.symlinkSync(path.join(base, 'ok.txt'), path.join(base, 'inner-link'));
  fs.symlinkSync(path.join(root, 'does-not-exist'), path.join(base, 'dangling'));

  assert.equal(safeJoin(base, 'inner-link'), path.join(base, 'inner-link'));
  assert.throws(() => safeJoin(base, 'leak'), /Path traversal/);
  assert.throws(() => safeJoin(base, 'leakdir/secret.txt'), /Path traversal/);
  assert.throws(() => safeJoin(base, 'leakdir/new.txt'), /Path traversal/);
  assert.throws(() => safeJoin(base, 'dangling'), /Path traversal/);
});

test('SqliteSessionStore persists sessions across store instances and drops expired ones', async () => {
  const Database = require('better-sqlite3');
  const SqliteSessionStore = require('../src/config/sessionStore');
  const db = new Database(':memory:');
  const call = (store, method, ...args) => new Promise((resolve, reject) => {
    store[method](...args, (err, val) => (err ? reject(err) : resolve(val)));
  });
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 1000).toISOString();

  const first = new SqliteSessionStore(db, { pruneIntervalMs: 0 });
  await call(first, 'set', 'live', { cookie: { expires: future }, userId: 1 });
  await call(first, 'set', 'stale', { cookie: { expires: past }, userId: 2 });

  // A fresh store on the same database simulates a panel restart.
  const second = new SqliteSessionStore(db, { pruneIntervalMs: 0 });
  assert.equal((await call(second, 'get', 'live')).userId, 1);
  assert.equal(await call(second, 'get', 'stale'), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1, 'expired row pruned on start');

  await call(second, 'destroy', 'live');
  assert.equal(await call(second, 'get', 'live'), null);
  db.close();
});
