/* Presenter tools for the demo accounts: skip ahead in time, and ask for access as the demo family member.
   Only for demo accounts, and only while demo mode is on. Nothing here exists on a real account or in production.
   The clock is never changed. A skip moves the dates stored for this one owner (last check-in, when a request's wait ends) back by the same amount,
   so every rule still runs on the real clock, and each skip is written to the audit trail. */
'use strict';
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const D = require('./domain');
const checkin = require('./checkin');
const access = require('./access');
const { route } = require('./router');

const HOUR = 3600000, DAY = 86400000;
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

module.exports = function register() {
  const guard = (c) => { if (!cfg.ALLOW_DEMO || !c.user.demo) throw new U.HttpError(403, 'Presenter tools only work on the demo accounts.'); };
  const fresh = (c) => db.get('SELECT * FROM users WHERE id=?', c.user.id);

  route('POST', '/api/demo/skip', ['owner'], async (c) => {
    guard(c);
    const b = await c.json(), ms = Math.round((Number(b.days) || 0) * DAY + (Number(b.hours) || 0) * HOUR);
    if (!(ms >= HOUR && ms <= 60 * DAY)) throw U.bad('Skip between 1 hour and 60 days.');
    const id = c.user.id, row = db.get('SELECT * FROM checkins WHERE owner_id=?', id);
    if (row && row.enabled) {
      db.run('UPDATE checkins SET last_checkin=COALESCE(last_checkin, updated)-? WHERE owner_id=?', ms, id);
      db.run('UPDATE users SET last_login=last_login-? WHERE id=? AND last_login IS NOT NULL', ms, id);
    }
    const waiting = access.shift(id, ms);
    const text = ms % DAY === 0 ? plural(ms / DAY, 'day') : ms < DAY ? plural(Math.round(ms / HOUR), 'hour') : plural(Math.round(ms / HOUR), 'hour');
    D.log(id, 'Presenter', 'demo.skip', text);
    await checkin.tick(); await access.tick();
    D.push(id, 'checkin', {}); D.push(id, 'access', {});
    const me = fresh(c);
    return { ok: true, skipped: text, waiting, checkin: checkin.view(me), access: access.view(me) };
  });

  /* ask for emergency access as the demo family member (Karthik), already past the code step, so one window can show the whole story */
  route('POST', '/api/demo/contact-request', ['owner'], async (c) => {
    guard(c);
    if (!access.approvalOn(c.user.id)) throw new U.HttpError(409, 'Turn on approval first, in Emergency mode.');
    const l = db.get("SELECT * FROM contacts WHERE owner_id=? AND id='c_karthik' AND status='active' AND user_id IS NOT NULL", c.user.id), u = l && db.get('SELECT * FROM users WHERE id=?', l.user_id);
    if (!l || !u) throw new U.HttpError(409, 'The demo family member is not set up on this account. Reset the demo.');
    const b = await c.json(), r = await access.presenterRequest(fresh(c), l, u, { scenario: b.scenario || 'medical-crisis', note: 'Presenter: Karthik cannot reach ' + c.user.name.split(' ')[0] + ' and is worried.' });
    return { request: r, access: access.view(fresh(c)) };
  });
};
