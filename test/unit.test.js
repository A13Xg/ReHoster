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
