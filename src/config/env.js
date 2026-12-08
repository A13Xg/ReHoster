'use strict';

require('dotenv').config();

const crypto = require('crypto');

// Placeholder values shipped in .env.example and the launch scripts. They are
// public, so they must never be used to sign sessions in production.
const PLACEHOLDER_SECRETS = new Set([
  'dev-secret-change-in-production',
  'replace-this-with-a-long-random-secret',
  'please-replace-with-a-long-random-secret',
]);

function requireEnv(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseCookieSecure(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return 'auto';
}

function parseTrustProxy(value) {
  const v = String(value || '').trim();
  if (!v || v.toLowerCase() === 'false' || v === '0') return false;
  if (v.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  return v; // e.g. "loopback", "10.0.0.0/8"
}

const config = {
  nodeEnv: requireEnv('NODE_ENV', 'development'),
  port: parseInt(requireEnv('PORT', '3000'), 10),
  locale: requireEnv('LOCALE', 'en-US'),
  timezone: requireEnv('TIMEZONE', 'UTC'),
  sessionSecret: requireEnv('SESSION_SECRET', 'dev-secret-change-in-production'),
  // 'auto' (default): Secure cookie only when the request arrived over HTTPS.
  // 'true' / 'false' force the flag on or off.
  cookieSecure: parseCookieSecure(process.env.COOKIE_SECURE),
  // Express "trust proxy" setting. Unset/false = do not trust X-Forwarded-*.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  adminUsername: requireEnv('ADMIN_USERNAME', 'Admin'),
  adminPassword: requireEnv('ADMIN_PASSWORD', 'ReHostPassword'),
  databasePath: requireEnv('DATABASE_PATH', './data/hosting-panel.sqlite'),
  managedAppsDir: requireEnv('MANAGED_APPS_DIR', './managed-apps'),
  appPortStart: parseInt(requireEnv('APP_PORT_START', '4000'), 10),
  appPortEnd: parseInt(requireEnv('APP_PORT_END', '4999'), 10),
  baseHost: requireEnv('BASE_HOST', 'http://localhost'),
  defaultContainerPort: parseInt(requireEnv('DEFAULT_CONTAINER_PORT', '3000'), 10),
  dockerRestartPolicy: requireEnv('DOCKER_RESTART_POLICY', 'unless-stopped'),
  // Host the health checker uses to reach apps' published ports. 'localhost' when
  // the panel runs on the host; 'host.docker.internal' when it runs in Docker.
  healthCheckHost: requireEnv('HEALTH_CHECK_HOST', 'localhost'),
  // Base image for generated Node/static app Dockerfiles.
  appNodeImage: requireEnv('APP_NODE_IMAGE', 'node:24-alpine'),
  // Opt-in: let the panel run install-prereqs.sh/.ps1 when Docker is unreachable.
  dockerAutoRepair: ['true', '1', 'yes'].includes(String(process.env.DOCKER_AUTO_REPAIR || '').trim().toLowerCase()),
  panelVersion: (() => { try { return require('../../package.json').version || '1.0.0'; } catch { return '1.0.0'; } })(),
};

if (isNaN(config.port) || config.port < 1 || config.port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}
// Interpolated into generated Dockerfiles; allow only image-reference characters.
if (!/^[a-z0-9][a-z0-9._/:@-]*$/i.test(config.appNodeImage)) {
  throw new Error(`Invalid APP_NODE_IMAGE value: ${config.appNodeImage}`);
}
if (!/^[a-z0-9.:[\]-]+$/i.test(config.healthCheckHost)) {
  throw new Error(`Invalid HEALTH_CHECK_HOST value: ${config.healthCheckHost}`);
}
if (isNaN(config.appPortStart) || isNaN(config.appPortEnd)) {
  throw new Error('APP_PORT_START and APP_PORT_END must be valid integers');
}
if (config.appPortStart >= config.appPortEnd) {
  throw new Error('APP_PORT_START must be less than APP_PORT_END');
}

const weakSecret = PLACEHOLDER_SECRETS.has(config.sessionSecret) || config.sessionSecret.length < 16;
if (weakSecret) {
  if (config.nodeEnv === 'production') {
    // Never sign production sessions with a publicly known secret. Use a random
    // per-process secret instead (sessions reset on restart) and warn loudly.
    config.sessionSecret = crypto.randomBytes(32).toString('hex');
    config.sessionSecretEphemeral = true;
    console.warn('WARNING: SESSION_SECRET is missing, a placeholder or too short. Using a random per-process secret; '
      + 'sessions will not survive restarts. Set a long random SESSION_SECRET in .env.');
  } else {
    console.warn('WARNING: SESSION_SECRET is missing or a placeholder. This is only acceptable for local development.');
  }
}

module.exports = config;
