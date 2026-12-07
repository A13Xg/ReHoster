'use strict';

// Validate GitHub repo URLs without backtracking-prone alternation regex.
// Accepts: https://github.com/owner/repo[.git] or git@github.com:owner/repo[.git]
function isValidRepoUrl(url) {
  const s = String(url).trim();
  // Must start with one of two known prefixes
  if (s.startsWith('https://github.com/')) {
    const path = s.slice('https://github.com/'.length);
    return /^[A-Za-z0-9][\w.-]{0,98}\/[\w.-]{1,100}(\.git)?$/.test(path);
  }
  if (s.startsWith('git@github.com:')) {
    const path = s.slice('git@github.com:'.length);
    return /^[A-Za-z0-9][\w.-]{0,98}\/[\w.-]{1,100}(\.git)?$/.test(path);
  }
  return false;
}

const SERVICE_TYPES = ['auto', 'node', 'static', 'python'];

// Conservative branch-name check. Besides the character whitelist, reject names
// that git could parse as an option (leading "-") or that git itself forbids.
function isValidBranchName(branch) {
  const b = String(branch || '').trim();
  if (!b || b.length > 100) return false;
  if (/[^a-zA-Z0-9\-_./]/.test(b)) return false;
  if (b.startsWith('-') || b.startsWith('/') || b.endsWith('/') || b.endsWith('.')) return false;
  if (b.includes('..') || b.includes('//') || b.endsWith('.lock')) return false;
  return true;
}

function sanitizeAppName(name) {
  const s = String(name).toLowerCase();
  const MAX = 50;
  // Cap input processing to avoid unbounded iteration on user-controlled length
  const limit = Math.min(s.length, MAX * 4);
  let result = '';
  let prevDash = false;
  for (let i = 0; i < limit; i++) {
    const c = s[i];
    if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
      result += c;
      prevDash = false;
    } else if (!prevDash && result.length > 0) {
      result += '-';
      prevDash = true;
    }
  }
  // Trim trailing dash
  while (result.length > 0 && result[result.length - 1] === '-') {
    result = result.slice(0, -1);
  }
  return result.slice(0, MAX);
}

function validateAppInput(body) {
  const errors = [];

  if (!body.name || String(body.name).trim().length < 1) {
    errors.push('App name is required');
  } else if (String(body.name).trim().length > 50) {
    errors.push('App name must be 50 characters or fewer');
  }

  if (!body.repoUrl || String(body.repoUrl).trim().length < 1) {
    errors.push('Repository URL is required');
  } else if (!isValidRepoUrl(String(body.repoUrl).trim())) {
    errors.push('Repository URL must be a valid GitHub URL (https or SSH)');
  }

  if (body.branch && String(body.branch).trim().length > 100) {
    errors.push('Branch name is too long');
  } else if (body.branch && String(body.branch).trim() && !isValidBranchName(body.branch)) {
    errors.push('Branch name contains invalid characters');
  }

  if (body.port && String(body.port).trim().length > 0) {
    const hostPort = parseInt(String(body.port).trim(), 10);
    if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) {
      errors.push('External host port must be a valid port number (1-65535)');
    }
  }

  if (!body.containerPort || String(body.containerPort).trim().length === 0) {
    errors.push('Internal container port is required');
  } else {
    const containerPort = parseInt(String(body.containerPort).trim(), 10);
    if (!Number.isInteger(containerPort) || containerPort < 1 || containerPort > 65535) {
      errors.push('Internal container port must be a valid port number (1-65535)');
    }
  }

  return { valid: errors.length === 0, errors };
}

function isValidPort(port, start, end) {
  const p = parseInt(port, 10);
  return Number.isInteger(p) && p >= start && p <= end;
}

module.exports = {
  SERVICE_TYPES,
  sanitizeAppName,
  isValidRepoUrl,
  isValidBranchName,
  validateAppInput,
  isValidPort,
};
