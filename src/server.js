'use strict';

require('dotenv').config();

const pino = require('pino');
const logger = pino({ level: 'info' }, pino.destination({ dest: 1, sync: false }));

async function main() {
  const { execFile } = require('child_process');
  const path = require('path');
  const initPath = path.join(__dirname, 'db', 'init.js');

  await new Promise((resolve, reject) => {
    execFile(process.execPath, [initPath], { env: process.env }, (err, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (err) return reject(err);
      resolve();
    });
  });

  const config = require('./config/env');
  const app = require('./app');
  const dockerService = require('./services/dockerService');

  // Log Docker command resolution early to diagnose shell/path isolation issues.
  const dockerInfo = dockerService.getDockerCommandInfo();
  logger.info({ docker: dockerInfo }, 'Docker command resolution');
  try {
    const dockerAvailable = await dockerService.isDockerAvailable();
    if (dockerAvailable) {
      logger.info('Docker daemon check passed');
    } else {
      logger.warn('Docker daemon check failed (docker info not reachable)');
    }
  } catch (err) {
    logger.warn({ err }, 'Docker availability check threw an error');
  }

  // Prune old logs on startup and then once a day.
  const pruneLogs = () => {
    try {
      const settingsService = require('./services/settingsService');
      const { pruneOldTraffic } = require('./middleware/analyticsMiddleware');
      const systemLogService = require('./services/systemLogService');

      const retentionDays = parseInt(settingsService.getSetting('log_retention_days', '30'), 10) || 30;
      const analyticsRetention = parseInt(settingsService.getSetting('analytics_retention_days', '7'), 10) || 7;
      systemLogService.pruneOldLogs(retentionDays);
      pruneOldTraffic(analyticsRetention);
    } catch (err) {
      logger.warn({ err }, 'Failed to prune old logs');
    }
  };
  pruneLogs();
  setInterval(pruneLogs, 24 * 60 * 60 * 1000).unref();

  // Periodic metrics collection every 30 seconds
  const metricsService = require('./services/metricsService');
  setInterval(async () => {
    try {
      await metricsService.collectSystemMetrics();
    } catch {}
  }, 30 * 1000);

  // Health checks every 5 minutes
  const healthService = require('./services/healthService');
  setInterval(async () => {
    try {
      await healthService.checkAllApps();
    } catch {}
  }, 5 * 60 * 1000);

  // Conservative automatic repo update checks.
  try {
    const settingsService = require('./services/settingsService');
    const autoUpdateEnabled = settingsService.getSetting('auto_update_check', '1') !== '0';
    const configuredHours = parseInt(settingsService.getSetting('auto_update_interval', '24'), 10) || 24;
    const intervalHours = Math.max(configuredHours, 24);

    if (autoUpdateEnabled) {
      setInterval(async () => {
        try {
          const appService = require('./services/appService');
          await appService.checkForRepoUpdates();
        } catch {}
      }, intervalHours * 60 * 60 * 1000);
      logger.info(`Automatic repo update checks enabled every ${intervalHours} hour(s)`);
    } else {
      logger.info('Automatic repo update checks disabled');
    }
  } catch (err) {
    logger.warn({ err }, 'Failed to configure automatic repo update checks');
  }

  // Periodic ReHoster panel self-update checks (every 6 hours)
  try {
    const updateService = require('./services/updateService');
    setInterval(async () => {
      try {
        await updateService.checkForUpdates();
        logger.debug('ReHoster update check completed');
      } catch (err) {
        logger.debug({ err }, 'ReHoster update check error (non-fatal)');
      }
    }, 6 * 60 * 60 * 1000);
    logger.info('ReHoster self-update checks scheduled every 6 hours');
  } catch (err) {
    logger.warn({ err }, 'Failed to configure ReHoster self-update checks');
  }

  app.listen(config.port, () => {
    logger.info(`ReHoster panel running on port ${config.port} [${config.nodeEnv}]`);
    logger.info(`Open: http://localhost:${config.port}`);
  });
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
