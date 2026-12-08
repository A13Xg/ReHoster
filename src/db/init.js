'use strict';

require('dotenv').config();

const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');
const config = require('../config/env');

const DEFAULT_SETTINGS = {
  theme: 'dark',
  panel_name: 'ReHoster',
  locale: config.locale || 'en-US',
  timezone: config.timezone || 'UTC',
  auto_update_check: '1',
  auto_update_interval: '24',
  // Seeded from APP_PORT_START / APP_PORT_END / DOCKER_RESTART_POLICY.
  port_range_start: String(config.appPortStart),
  port_range_end: String(config.appPortEnd),
  docker_restart_policy: config.dockerRestartPolicy,
  analytics_retention_days: '7',
  log_retention_days: '30',
};

function addColumnIfMissing(db, table, column, definition) {
  const cols = db.pragma(`table_info(${table})`);
  const exists = cols.some((c) => c.name === column);
  if (!exists) {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
    console.log(`Added column ${column} to ${table}`);
  }
}

async function init() {
  const dbPath = path.resolve(config.databasePath);
  const dbDir = path.dirname(dbPath);

  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
    console.log(`Created data directory: ${dbDir}`);
  }

  const managedAppsDir = path.resolve(config.managedAppsDir);
  if (!fs.existsSync(managedAppsDir)) {
    fs.mkdirSync(managedAppsDir, { recursive: true });
    console.log(`Created managed-apps directory: ${managedAppsDir}`);
  }

  const logsDir = path.resolve('./logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
    console.log(`Created logs directory: ${logsDir}`);
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  const statements = schema.split(';').map((s) => s.trim()).filter((s) => s.length > 0);
  for (const statement of statements) {
    db.prepare(statement).run();
  }
  console.log('Database schema initialized');

  // Migration: add new columns to pre-existing tables
  addColumnIfMissing(db, 'admin_users', 'force_password_change', 'INTEGER DEFAULT 0');
  addColumnIfMissing(db, 'apps', 'description', 'TEXT');
  addColumnIfMissing(db, 'apps', 'group_id', 'INTEGER');
  addColumnIfMissing(db, 'apps', 'public_hostname', 'TEXT');
  addColumnIfMissing(db, 'apps', 'service_type', "TEXT DEFAULT 'auto'");
  addColumnIfMissing(db, 'apps', 'detected_frameworks', 'TEXT');
  addColumnIfMissing(db, 'apps', 'last_health_check', 'DATETIME');
  addColumnIfMissing(db, 'apps', 'health_status', 'TEXT');
  addColumnIfMissing(db, 'apps', 'cpu_limit', 'TEXT');
  addColumnIfMissing(db, 'apps', 'memory_limit', 'TEXT');
  addColumnIfMissing(db, 'apps', 'tags', 'TEXT');
  addColumnIfMissing(db, 'apps', 'webhook_url', 'TEXT');
  addColumnIfMissing(db, 'apps', 'restart_schedule', 'TEXT');
  addColumnIfMissing(db, 'apps', 'post_start_command', 'TEXT');

  // Seed default settings (INSERT OR IGNORE = won't overwrite existing)
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, value);
  }
  console.log('Default settings seeded');

  // One-time migration: before this version the Settings page values for the port
  // range and restart policy were saved but ignored, and the environment values
  // applied. Copy the environment values in once so upgrades keep behaving the same;
  // from then on the Settings page is the source of truth.
  const synced = db.prepare('SELECT value FROM settings WHERE key = ?').get('runtime_settings_migrated');
  if (!synced) {
    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    upsert.run('port_range_start', String(config.appPortStart));
    upsert.run('port_range_end', String(config.appPortEnd));
    upsert.run('docker_restart_policy', config.dockerRestartPolicy);
    upsert.run('runtime_settings_migrated', '1');
    console.log('Port range and restart policy copied from environment into settings');
  }

  const existing = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(config.adminUsername);
  if (!existing) {
    const hash = await bcrypt.hash(config.adminPassword, 12);
    db.prepare('INSERT INTO admin_users (username, password_hash, force_password_change) VALUES (?, ?, 1)').run(config.adminUsername, hash);
    console.log(`Admin user "${config.adminUsername}" created`);
  } else {
    console.log(`Admin user "${config.adminUsername}" already exists`);
  }

  db.close();
  console.log('Database initialization complete');
}

init().catch((err) => {
  console.error('DB init failed:', err);
  process.exit(1);
});
