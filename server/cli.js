#!/usr/bin/env node
/* Small admin helper for the person running the server. It talks to the same database the server uses.
     node server/cli.js users                      list accounts
     node server/cli.js make-admin <email>         give an account the administrator role
     node server/cli.js reset-link <email>         print a one-time password-reset link (valid for 1 hour)
   Set DATA_DIR to point at a different data folder. */
'use strict';
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');
const audit = require('./audit');
const U = require('./util');

const [cmd, arg] = process.argv.slice(2);
const find = (email) => db.get('SELECT * FROM users WHERE email=?', U.normEmail(email || ''));
const need = (email) => { const u = find(email); if (!u) { console.error('No account with the email ' + (email || '(none given)') + '.'); process.exit(1); } return u; };

if (cmd === 'users') {
  const rows = db.all('SELECT email, name, role, status, created FROM users ORDER BY created');
  if (!rows.length) console.log('No accounts yet.');
  rows.forEach((u) => console.log(u.role.padEnd(8) + u.status.padEnd(11) + u.email.padEnd(34) + u.name));
} else if (cmd === 'make-admin') {
  const u = need(arg);
  if (u.demo) { console.error('That is a shared demo account. Use a real one.'); process.exit(1); }
  db.run("UPDATE users SET role='admin' WHERE id=?", u.id);
  audit.append('system', 'system', 'user.role', u.name + ' → admin (command line)');
  console.log(u.email + ' is now an administrator. They may need to sign in again.');
} else if (cmd === 'reset-link') {
  const u = need(arg);
  if (u.demo) { console.error('Shared demo accounts cannot be reset.'); process.exit(1); }
  const t = auth.issueToken('reset', u.id, null, 3600000);
  audit.append('system', 'system', 'user.reset', u.email + ' (command line)');
  console.log(cfg.APP_URL + '/forgot-password.html?token=' + t);
} else {
  console.log('Usage:\n  node server/cli.js users\n  node server/cli.js make-admin <email>\n  node server/cli.js reset-link <email>');
  process.exit(cmd ? 1 : 0);
}
process.exit(0);
