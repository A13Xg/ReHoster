'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SqliteSessionStore = require('./config/sessionStore');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const appRoutes = require('./routes/appRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const statusRoutes = require('./routes/statusRoutes');
const groupRoutes = require('./routes/groupRoutes');
const metricsRoutes = require('./routes/metricsRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const upgradeRoutes = require('./routes/upgradeRoutes');
const apiRoutes = require('./routes/apiRoutes');
const errorHandler = require('./middleware/errorHandler');
const settingsMiddleware = require('./middleware/settingsMiddleware');
const { analyticsMiddleware } = require('./middleware/analyticsMiddleware');
const { safeEqual } = require('./utils/security');

const app = express();

if (config.trustProxy) {
  app.set('trust proxy', config.trustProxy);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/media', express.static(path.join(__dirname, '..', 'media')));
// The deploy webhook reads its own raw body (to verify GitHub signatures), so
// the global parsers skip it.
const WEBHOOK_PATH = /^\/api\/webhooks\//;
const globalFormParser = express.urlencoded({ extended: true });
app.use((req, res, next) => (WEBHOOK_PATH.test(req.path) ? next() : globalFormParser(req, res, next)));

// The file editor's save route parses its own (much larger) JSON body, so skip
// the global JSON parser (100 KB default limit) for it too.
const OWN_JSON_PARSER_PATHS = [/^\/admin\/apps\/\d+\/files\/save$/, WEBHOOK_PATH];
const globalJsonParser = express.json();
app.use((req, res, next) => (OWN_JSON_PARSER_PATHS.some((re) => re.test(req.path))
  ? next()
  : globalJsonParser(req, res, next)));

app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="80" font-size="90" text-anchor="middle" fill="#818cf8">⚡</text></svg>');
});

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  // Legacy XSS auditors are deprecated and can introduce vulnerabilities; disable explicitly.
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(session({
  store: new SqliteSessionStore(require('./config/db')),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  name: 'rehoster.sid',
  cookie: {
    httpOnly: true,
    // 'auto' sets Secure only for HTTPS requests, so plain-HTTP installs
    // (e.g. docker-compose on :3000) can still log in. See COOKIE_SECURE.
    secure: config.cookieSecure,
    maxAge: 24 * 60 * 60 * 1000,
    sameSite: 'lax',
  },
}));

// Rate limiting for admin POST routes
const adminPostLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method !== 'POST',
});
const adminReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'POST',
});
app.use('/admin', adminPostLimiter);
app.use('/admin', adminReadLimiter);

// CSRF
const CSRF_SKIP_PATHS = new Set(['/login']);
// Webhooks are called by external services and authenticate with a per-app token.
const CSRF_SKIP_PREFIXES = ['/api/webhooks/'];

function generateCsrfToken(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function csrfMiddleware(req, res, next) {
  // Machine-to-machine endpoints get no session token (avoids creating a
  // server-side session for every webhook call).
  if (CSRF_SKIP_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return next();
  res.locals.csrfToken = generateCsrfToken(req);
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!CSRF_SKIP_PATHS.has(req.path)) {
      // req.body may be undefined for content types not handled by the global body
      // parsers (e.g. application/octet-stream for binary uploads). Guard before
      // property access so those requests fall through to the header-based check.
      const token = (req.body && req.body._csrf) || req.headers['x-csrf-token'] || req.headers['csrf-token'];
      if (!token || !safeEqual(String(token), req.session.csrfToken)) {
        const err = new Error('Invalid CSRF token');
        err.status = 403;
        return next(err);
      }
    }
  }
  next();
}

app.use(csrfMiddleware);

// Settings middleware — puts settings/panelName/theme in res.locals
app.use(settingsMiddleware);

// Analytics middleware for admin routes
app.use('/admin', analyticsMiddleware);

app.use((req, res, next) => {
  res.locals.username = req.session.username || null;
  res.locals.panelVersion = config.panelVersion;
  next();
});

app.get('/', (req, res) => {
  if (req.session && req.session.userId) return res.redirect('/admin');
  res.redirect('/login');
});

// apiRoutes holds the public webhook endpoint; its other routes use requireAuth individually.
app.use('/', apiRoutes);
app.use('/', authRoutes);
app.use('/', adminRoutes);
app.use('/', appRoutes);
app.use('/', settingsRoutes);
app.use('/', statusRoutes);
app.use('/', groupRoutes);
app.use('/', metricsRoutes);
app.use('/', analyticsRoutes);
app.use('/', upgradeRoutes);

app.use((req, res) => {
  res.status(404).render('error', { title: 'Not Found', status: 404, message: `Cannot ${req.method} ${req.path}`, stack: null });
});

app.use(errorHandler);

module.exports = app;
