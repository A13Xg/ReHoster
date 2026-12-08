'use strict';

// Effective values for settings that can be changed on the Settings page.
// The database (Settings page) is the source of truth; the APP_PORT_* and
// DOCKER_RESTART_POLICY environment values seed it on first init and are the
// fallback if a stored value is missing or invalid.

const config = require('../config/env');
const settingsService = require('./settingsService');

const RESTART_POLICIES = ['no', 'always', 'unless-stopped', 'on-failure'];

function parsePort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function getPortRange() {
  const start = parsePort(settingsService.getSetting('port_range_start'));
  const end = parsePort(settingsService.getSetting('port_range_end'));
  if (start !== null && end !== null && start < end) return { start, end };
  return { start: config.appPortStart, end: config.appPortEnd };
}

function getRestartPolicy() {
  const policy = settingsService.getSetting('docker_restart_policy');
  return RESTART_POLICIES.includes(policy) ? policy : config.dockerRestartPolicy;
}

module.exports = { getPortRange, getRestartPolicy, parsePort, RESTART_POLICIES };
