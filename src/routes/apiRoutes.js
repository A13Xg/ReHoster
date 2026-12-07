'use strict';

const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const systemLogService = require('../services/systemLogService');
const appService = require('../services/appService');

const router = express.Router();

router.post('/api/webhooks/deploy/:id/:token', express.json({ type: '*/*' }), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const token = String(req.params.token || '');
    const app = Number.isInteger(id) && id > 0 ? appService.getApp(id) : null;
    // Same response for unknown app and bad token, so ids cannot be enumerated.
    if (!app || !appService.validateWebhookToken(app, token)) {
      return res.status(403).json({ error: 'Invalid webhook token' });
    }

    const event = String(req.headers['x-github-event'] || req.headers['x-gitlab-event'] || 'push').toLowerCase();
    if (event.includes('ping')) {
      return res.json({ ok: true, message: 'Webhook reachable' });
    }

    const ref = req.body && typeof req.body.ref === 'string' ? req.body.ref : null;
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
