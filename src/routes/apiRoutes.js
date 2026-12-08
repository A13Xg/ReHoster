'use strict';

const crypto = require('crypto');
const express = require('express');
const { safeEqual } = require('../utils/security');
const requireAuth = require('../middleware/requireAuth');
const systemLogService = require('../services/systemLogService');
const appService = require('../services/appService');

const router = express.Router();

// Keep the raw body so an optional GitHub HMAC signature can be verified.
const webhookRawBody = express.raw({ type: () => true, limit: '1mb' });

// GitHub sends X-Hub-Signature-256 when the webhook's "Secret" is set. If the
// header is present it must match HMAC-SHA256(token, body); set the GitHub
// Secret to the same token that is in the webhook URL to enable this.
function hasValidSignature(req, token) {
  const header = req.headers['x-hub-signature-256'];
  if (header === undefined) return true;
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const expected = 'sha256=' + crypto.createHmac('sha256', token).update(raw).digest('hex');
  return safeEqual(String(header), expected);
}

// GitHub delivers either application/json or a form with a `payload` field
// holding the JSON. Returns {} for an empty or unparseable body.
function parseWebhookPayload(req) {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!raw.trim()) return {};
  try {
    if (String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) {
      const payload = new URLSearchParams(raw).get('payload');
      return payload ? JSON.parse(payload) : {};
    }
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

router.post('/api/webhooks/deploy/:id/:token', webhookRawBody, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const token = String(req.params.token || '');
    const app = Number.isInteger(id) && id > 0 ? appService.getApp(id) : null;
    // Same response for unknown app and bad token, so ids cannot be enumerated.
    if (!app || !appService.validateWebhookToken(app, token)) {
      return res.status(403).json({ error: 'Invalid webhook token' });
    }
    if (!hasValidSignature(req, token)) {
      return res.status(403).json({ error: 'Invalid webhook signature' });
    }

    const event = String(req.headers['x-github-event'] || req.headers['x-gitlab-event'] || 'push').toLowerCase();
    if (event.includes('ping')) {
      return res.json({ ok: true, message: 'Webhook reachable' });
    }

    const body = parseWebhookPayload(req);
    const ref = body && typeof body.ref === 'string' ? body.ref : null;
    const branchFromPayload = ref && ref.startsWith('refs/heads/') ? ref.replace('refs/heads/', '') : null;
    if (branchFromPayload && app.branch && branchFromPayload !== app.branch) {
      return res.json({ ok: true, skipped: true, reason: `branch_mismatch:${branchFromPayload}` });
    }

    if (appService.isOperationInProgress(id)) {
      return res.json({ ok: true, skipped: true, reason: 'deployment_in_progress' });
    }

    appService.pullAndRedeploy(id).catch((err) => {
      console.error(`Webhook redeploy error for app ${id}:`, err.message);
    });

    return res.json({ ok: true, queued: true });
  } catch (err) {
    next(err);
  }
});

router.get('/api/system-logs', requireAuth, (req, res, next) => {
  try {
    const since = req.query.since ? String(req.query.since) : null;
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const logs = systemLogService.getRecentLogs(limit, since);
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/apps/:id/bulk-action', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = String(req.body.action || '');
    if (action === 'start') await appService.startApp(id);
    else if (action === 'stop') await appService.stopApp(id);
    else if (action === 'restart') await appService.restartApp(id);
    else throw new Error(`Unknown action: ${action}`);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
