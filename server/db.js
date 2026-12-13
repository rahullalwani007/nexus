/* SQLite through Node's built-in node:sqlite (Node 22.13+). Synchronous, so every write is atomic and ordered. */
'use strict';
const path = require('path');
const cfg = require('./config');

const emit = process.emitWarning;
process.emitWarning = function (w) { if (/SQLite/i.test(String(w && w.message || w))) return; return emit.apply(process, arguments); };
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) {
  console.error('\nNEXUS needs Node.js 22.13 or newer (it uses the built-in SQLite). You have ' + process.version + '.\nInstall the current LTS from https://nodejs.org and run again.\n');
  process.exit(1);
}

const file = path.join(cfg.DATA, 'nexus.db');
const raw = new DatabaseSync(file);
raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000; PRAGMA synchronous = NORMAL;');

raw.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner',
  pw_hash TEXT, google_sub TEXT UNIQUE, avatar TEXT, email_verified INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, recovery TEXT,
  prefs TEXT NOT NULL DEFAULT '{}', onboarded INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, last_active INTEGER, last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, expires INTEGER NOT NULL,
  ip TEXT, ua TEXT, revoked INTEGER NOT NULL DEFAULT 0, last_seen INTEGER, method TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS tokens (
  hash TEXT PRIMARY KEY, user_id TEXT, kind TEXT NOT NULL, payload TEXT, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS workspaces (owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, json TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, filename TEXT, mime TEXT, size INTEGER, path TEXT,
  sha256 TEXT, text TEXT, ocr TEXT, created INTEGER NOT NULL, PRIMARY KEY (owner_id, id)
);
CREATE TABLE IF NOT EXISTS pending (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, json TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pending_owner ON pending(owner_id);
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, node_id TEXT, name TEXT NOT NULL, relation TEXT, role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'invited', email TEXT NOT NULL, phone TEXT, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT, invited_at INTEGER, accepted_at INTEGER, last_view INTEGER, views INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS contacts_owner ON contacts(owner_id);
CREATE INDEX IF NOT EXISTS contacts_user ON contacts(user_id);
CREATE TABLE IF NOT EXISTS audit (
  chain TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '',
  prev TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (chain, seq)
);
CREATE TABLE IF NOT EXISTS audit_tamper (chain TEXT NOT NULL, seq INTEGER NOT NULL, original TEXT NOT NULL, PRIMARY KEY (chain, seq));
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT, tone TEXT, icon TEXT, title TEXT NOT NULL, text TEXT, href TEXT,
  ts INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, dedupe TEXT
);
CREATE INDEX IF NOT EXISTS notif_user ON notifications(user_id, ts);
CREATE UNIQUE INDEX IF NOT EXISTS notif_dedupe ON notifications(user_id, dedupe) WHERE dedupe IS NOT NULL;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reqstats (hour INTEGER NOT NULL, role TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour, role));
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, token_enc TEXT NOT NULL,
  label TEXT NOT NULL, note TEXT, doc_ids TEXT NOT NULL DEFAULT '[]', with_contacts INTEGER NOT NULL DEFAULT 0, pass_hash TEXT,
  expires INTEGER, max_views INTEGER, views INTEGER NOT NULL DEFAULT 0, allow_download INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, revoked INTEGER, last_view INTEGER
);
CREATE INDEX IF NOT EXISTS links_owner ON links(owner_id);
CREATE TABLE IF NOT EXISTS link_log (id INTEGER PRIMARY KEY AUTOINCREMENT, link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE, ts INTEGER NOT NULL, event TEXT NOT NULL, ip TEXT, ua TEXT);
CREATE INDEX IF NOT EXISTS link_log_link ON link_log(link_id, ts);
CREATE TABLE IF NOT EXISTS checkins (
  owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0, interval_days INTEGER NOT NULL DEFAULT 14, grace_days INTEGER NOT NULL DEFAULT 3,
  auto_emergency INTEGER NOT NULL DEFAULT 0, count_login INTEGER NOT NULL DEFAULT 1, last_checkin INTEGER, stage TEXT NOT NULL DEFAULT 'ok', stage_since INTEGER, updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS score_history (owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, score INTEGER NOT NULL, docs INTEGER NOT NULL DEFAULT 0, note TEXT, PRIMARY KEY (owner_id, day));
CREATE TABLE IF NOT EXISTS access_settings (owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, approval INTEGER NOT NULL DEFAULT 0, hours INTEGER NOT NULL DEFAULT 24, extra INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, contact_id TEXT NOT NULL, scenario TEXT NOT NULL, note TEXT,
  status TEXT NOT NULL, created INTEGER NOT NULL, code_hash TEXT, code_expires INTEGER, tries INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 1, last_send INTEGER,
  verified_at INTEGER, release_at INTEGER, need INTEGER NOT NULL DEFAULT 0, approvals TEXT NOT NULL DEFAULT '[]', decided_at INTEGER, decided_by TEXT
);
CREATE INDEX IF NOT EXISTS access_owner ON access_requests(owner_id, created);
CREATE INDEX IF NOT EXISTS access_open ON access_requests(status);
CREATE TABLE IF NOT EXISTS letters (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, contact_id TEXT NOT NULL, title TEXT NOT NULL, body_enc TEXT NOT NULL, words INTEGER NOT NULL DEFAULT 0,
  rule TEXT NOT NULL, release_at INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL, released_at INTEGER, released_by TEXT, opened_at INTEGER
);
CREATE INDEX IF NOT EXISTS letters_owner ON letters(owner_id);
CREATE INDEX IF NOT EXISTS letters_contact ON letters(contact_id);
CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, to_addr TEXT, subject TEXT, html TEXT, text TEXT, kind TEXT, link TEXT, ts INTEGER NOT NULL, status TEXT, error TEXT);
`);

try { raw.exec("ALTER TABLE links ADD COLUMN kind TEXT"); } catch (e) { /* already there */ }
try { raw.exec("ALTER TABLE checkins ADD COLUMN alerted TEXT"); } catch (e) { /* already there */ }
try { raw.exec("ALTER TABLE checkins ADD COLUMN stopafter INTEGER"); } catch (e) { /* already there */ }
/* columns added after the first release: older databases pick them up here, newer ones already have them */
['note TEXT', 'priority INTEGER NOT NULL DEFAULT 0', 'until INTEGER', 'tested INTEGER'].forEach((col) => { try { raw.exec('ALTER TABLE contacts ADD COLUMN ' + col); } catch (e) { /* already there */ } });
/* an earlier build had a per-person "Use Google Cloud Vision OCR" switch in prefs; it is gone, so a leftover value is removed (nothing else is touched) */
try { raw.exec("UPDATE users SET prefs = json_remove(prefs, '$.ocrGoogle') WHERE json_valid(prefs) AND json_extract(prefs, '$.ocrGoogle') IS NOT NULL"); } catch (e) { /* nothing to remove */ }

const cache = new Map();
function stmt(sql) { let s = cache.get(sql); if (!s) { s = raw.prepare(sql); cache.set(sql, s); } return s; }
const db = {
  raw,
  get: (sql, ...p) => stmt(sql).get(...p),
  all: (sql, ...p) => stmt(sql).all(...p),
  run: (sql, ...p) => stmt(sql).run(...p),
  tx(fn) {
    raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { try { raw.exec('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
  },
  setting(key, dflt) { const r = db.get('SELECT value FROM settings WHERE key=?', key); if (!r) return dflt; try { return JSON.parse(r.value); } catch (e) { return dflt; } },
  setSetting(key, value) { db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value)); }
};
module.exports = db;
