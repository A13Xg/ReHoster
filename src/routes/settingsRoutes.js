'use strict';

const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const settingsService = require('../services/settingsService');
const timeService = require('../services/timeService');

const router = express.Router();

const ALLOWED_SETTINGS = [
  'theme', 'panel_name', 'locale', 'timezone', 'auto_update_check', 'auto_update_interval',
  'port_range_start', 'port_range_end', 'docker_restart_policy',
  'analytics_retention_days', 'log_retention_days',
];

function isValidLocaleAndTimezone(locale, timezone) {
  try {
    // Throws RangeError for unknown locales/time zones; an invalid value would
    // otherwise break date formatting on every page.
    new Intl.DateTimeFormat(locale, { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function pickAllowedSettings(source, { trim }) {
  const updates = {};
  for (const key of ALLOWED_SETTINGS) {
    if (source[key] !== undefined) {
      updates[key] = trim ? String(source[key]).trim() : String(source[key]);
    }
  }
  const current = settingsService.getAllSettings();
  const locale = updates.locale !== undefined ? updates.locale : (current.locale || 'en-US');
  const timezone = updates.timezone !== undefined ? updates.timezone : (current.timezone || 'UTC');
  if (!isValidLocaleAndTimezone(locale, timezone)) {
    const err = new Error(`Invalid locale or timezone: "${locale}" / "${timezone}"`);
    err.status = 400;
    throw err;
  }
  if (updates.theme !== undefined && !['dark', 'light'].includes(updates.theme)) {
    const err = new Error('Theme must be "dark" or "light"');
    err.status = 400;
    throw err;
  }
  return updates;
}

// Scope the auth gate to /admin so it does not swallow routes from routers mounted later.
router.use('/admin', requireAuth);

router.get('/admin/settings', async (req, res, next) => {
  try {
    const settings = settingsService.getAllSettings();
    let networkTime = null;
    let networkTimeSource = null;
    let timeError = null;

    try {
      const serverTime = await timeService.getTimeFromServer();
      networkTime = serverTime.utcIso;
      networkTimeSource = serverTime.source;
    } catch (err) {
      timeError = err.message;
    }

    res.render('settings', {
      title: 'Settings',
      settings,
      saved: req.query.saved === '1',
      networkTime,
      networkTimeSource,
      timeError,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/settings', (req, res, next) => {
  try {
    const updates = pickAllowedSettings(req.body || {}, { trim: true });
    settingsService.setMany(updates);
    res.redirect('/admin/settings?saved=1');
  } catch (err) {
    next(err);
  }
});

router.get('/admin/settings/export', (req, res, next) => {
  try {
    const settings = settingsService.getAllSettings();
    const json = JSON.stringify(settings, null, 2);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="rehoster-settings.json"');
    res.send(json);
  } catch (err) {
    next(err);
  }
});

router.post('/admin/settings/import', express.json(), (req, res, next) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') throw new Error('Invalid JSON');
    const updates = pickAllowedSettings(body, { trim: false });
    settingsService.setMany(updates);
    res.redirect('/admin/settings?saved=1');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.isValidLocaleAndTimezone = isValidLocaleAndTimezone;
