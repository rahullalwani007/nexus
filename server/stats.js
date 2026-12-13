/* Request counts per hour and role, for the admin traffic chart. Counted in memory, written to SQLite every 20 seconds. */
'use strict';
const db = require('./db');

let pending = new Map();
function hit(role) { const k = Math.floor(Date.now() / 3600000) + '|' + (role || 'anon'); pending.set(k, (pending.get(k) || 0) + 1); }
function flush() {
  if (!pending.size) return;
  const rows = pending; pending = new Map();
  try {
    db.tx(() => rows.forEach((n, k) => { const [h, r] = k.split('|'); db.run('INSERT INTO reqstats(hour,role,n) VALUES(?,?,?) ON CONFLICT(hour,role) DO UPDATE SET n=n+excluded.n', +h, r, n); }));
    db.run('DELETE FROM reqstats WHERE hour < ?', Math.floor(Date.now() / 3600000) - 24 * 14);
  } catch (e) { rows.forEach((n, k) => pending.set(k, (pending.get(k) || 0) + n)); }
}
setInterval(flush, 20000).unref();
module.exports = { hit, flush };
