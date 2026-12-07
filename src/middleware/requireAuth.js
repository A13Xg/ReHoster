'use strict';

const CHANGE_PASSWORD_PATH = '/admin/change-password';

function wantsJson(req) {
  if (req.xhr) return true;
  const accept = String(req.headers.accept || '');
  return accept.includes('application/json') && !accept.includes('text/html');
}

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    // The seeded admin account uses publicly documented default credentials and
    // is flagged for a mandatory password change. Block everything else until done.
    if (req.session.forcePasswordChange) {
      const pathOnly = String(req.originalUrl || '').split('?')[0];
      if (pathOnly !== CHANGE_PASSWORD_PATH) {
        if (wantsJson(req)) {
          return res.status(403).json({ error: 'Password change required' });
        }
        return res.redirect(CHANGE_PASSWORD_PATH);
      }
    }
    return next();
  }
  if (req.session && req.method === 'GET') {
    req.session.returnTo = req.originalUrl;
  }
  return res.redirect('/login');
}

module.exports = requireAuth;
