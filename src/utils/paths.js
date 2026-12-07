'use strict';

const path = require('path');
const fs = require('fs');
const config = require('../config/env');

function getAppDir(safeName) {
  return path.join(path.resolve(config.managedAppsDir), safeName);
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function isInside(base, target) {
  return target === base || target.startsWith(base + path.sep);
}

/**
 * Join path segments onto base and guarantee the result stays inside base.
 *
 * Two checks are applied:
 *  1. Lexical: the resolved path must be inside base (blocks "../" tricks).
 *  2. Physical: the real path of the target (or, if it does not exist yet, of
 *     its nearest existing ancestor) must be inside the real path of base. This
 *     blocks symlinks inside a cloned repository that point elsewhere on the
 *     host (e.g. `leak -> /etc/passwd`). Dangling symlinks are rejected.
 */
function safeJoin(base, ...parts) {
  const resolvedBase = path.resolve(base);
  const joined = path.resolve(resolvedBase, ...parts);
  if (!isInside(resolvedBase, joined)) {
    throw new Error(`Path traversal detected: ${joined} is outside ${resolvedBase}`);
  }

  let realBase;
  try {
    realBase = fs.realpathSync(resolvedBase);
  } catch {
    // Base does not exist yet; nothing below it can be a symlink.
    return joined;
  }

  let probe = joined;
  for (;;) {
    let exists = false;
    try {
      fs.lstatSync(probe);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) break;
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  let realProbe;
  try {
    realProbe = fs.realpathSync(probe);
  } catch {
    throw new Error(`Path traversal detected: ${joined} is a dangling symlink`);
  }
  if (!isInside(realBase, realProbe)) {
    throw new Error(`Path traversal detected: ${joined} resolves outside ${resolvedBase}`);
  }
  return joined;
}

module.exports = { getAppDir, ensureDir, safeJoin };
