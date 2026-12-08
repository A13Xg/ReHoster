'use strict';

// express-session store backed by the panel's SQLite database, so logins
// survive panel restarts (the default MemoryStore drops them and leaks memory).

const session = require('express-session');

const PRUNE_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor(db, { pruneIntervalMs = PRUNE_INTERVAL_MS } = {}) {
    super();
    this.db = db;
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expires INTEGER NOT NULL
    )`).run();
    db.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires)').run();

    this.stmts = {
      get: db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?'),
      set: db.prepare(`INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires`),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      prune: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
    };

    this.prune();
    if (pruneIntervalMs > 0) {
      this.pruneTimer = setInterval(() => this.prune(), pruneIntervalMs);
      this.pruneTimer.unref();
    }
  }

  static expiryOf(sess) {
    const cookieExpires = sess && sess.cookie && sess.cookie.expires;
    const t = cookieExpires ? new Date(cookieExpires).getTime() : NaN;
    return Number.isFinite(t) ? t : Date.now() + DEFAULT_TTL_MS;
  }

  prune() {
    try {
      this.stmts.prune.run(Date.now());
    } catch (err) {
      console.error('Session prune failed:', err.message);
    }
  }

  get(sid, cb) {
    try {
      const row = this.stmts.get.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb = () => {}) {
    try {
      this.stmts.set.run(sid, JSON.stringify(sess), SqliteSessionStore.expiryOf(sess));
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  touch(sid, sess, cb = () => {}) {
    try {
      this.stmts.touch.run(SqliteSessionStore.expiryOf(sess), sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  destroy(sid, cb = () => {}) {
    try {
      this.stmts.destroy.run(sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }
}

module.exports = SqliteSessionStore;
