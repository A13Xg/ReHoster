'use strict';

const pino = require('pino');
const config = require('../config/env');
const logger = pino({ name: 'error-handler' });

function errorHandler(err, req, res, next) {
  const status = err.status || err.statusCode || 500;
  const message = err.message || 'Internal Server Error';

  logger.error({ err, url: req.url, method: req.method }, message);

  if (res.headersSent) {
    return next(err);
  }

  // Only show stack traces to logged-in admins on development installs; they
  // contain absolute paths and internals that anonymous visitors must not see.
  const showStack = config.nodeEnv === 'development' && !!(req.session && req.session.userId);

  if (req.accepts('html')) {
    return res.status(status).render('error', {
      title: `Error ${status}`,
      status,
      message,
      stack: showStack ? err.stack : null,
    });
  }

  return res.status(status).json({ error: message });
}

module.exports = errorHandler;
