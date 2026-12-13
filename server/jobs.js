/* Background work: renewal reminders and housekeeping. Runs at start and then every 6 hours. */
'use strict';
const db = require('./db');
const D = require('./domain');
const mailer = require('./mailer');
const audit = require('./audit');
const U = require('./util');
const E = require('../public/assets/js/engine.js');
const checkin = require('./checkin');
const ics = require('./ics');

const BUCKETS = [0, 1, 7, 14, 30, 45];
const DAY = 86400000, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayDiff = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);
const dayLabel = (k) => { const p = k.split('-'); return +p[2] + ' ' + MON[+p[1] - 1] + ' ' + p[0]; };

/* One notification (and at most one email) per deadline, per date, per bucket, however often this runs.
   The date is part of the key: when a renewal moves a deadline to next year, its reminders start again instead of being treated as already sent.
   Days are counted in the owner's own time zone (the browser reports it; see D.rememberTz), not the server's.
   Reminders for a date that no longer exists, or that has changed, are removed while they are still unread. */
async function reminders(onlyUserId) {
  let sent = 0;
  const owners = db.all("SELECT * FROM users WHERE role='owner' AND status='active'" + (onlyUserId ? ' AND id=?' : ''), ...(onlyUserId ? [onlyUserId] : []));
  for (const u of owners) {
    let ctx; try { ctx = D.ctxOf(u); } catch (e) { continue; }
    const prefs = D.parse(u.prefs, {}), email = prefs.emailReminders !== false && !u.demo && !/@nexus\.demo$/i.test(u.email);
    const inApp = prefs.notifyExpiry !== false, tz = Number.isFinite(prefs.tzOffset) ? prefs.tzOffset : 0, todayKey = ics.dayOf(Date.now(), tz);
    if (prefs.notifyDrill === true && ctx.g.nodes.length > 1) { /* monthly readiness reminder, only if they asked for it */
      const last = audit.lastOf(u.id, 'simulation.run');
      if (!last || Date.now() - last > 30 * DAY) { if (D.notify(u.id, { kind: 'drill', tone: 'info', icon: 'sparkles', title: 'Time for a readiness drill', text: 'It has been a while. Rehearse one scenario; it takes about a minute.', href: 'simulator.html', dedupe: 'drill:' + new Date().toISOString().slice(0, 7) })) sent++; }
    }
    const live = new Map(); ctx.g.nodes.forEach((n) => { if (n.type === 'deadline' && n.date) live.set(n.id, ics.dayOf(n.date, tz)); });
    /* tidy: reminders written before the date was part of the key keep their meaning; ones for a changed or removed date go while unread */
    db.all("SELECT id, dedupe, read FROM notifications WHERE user_id=? AND dedupe LIKE 'dl:%'", u.id).forEach((r) => {
      const m = /^dl:([^:]+):(\d{4}-\d{2}-\d{2}):([^:]+)$/.exec(r.dedupe), old = !m && /^dl:([^:]+):([^:]+)$/.exec(r.dedupe), nid = m ? m[1] : old ? old[1] : null;
      if (!nid) return;
      if (old && live.has(nid)) { try { db.run('UPDATE notifications SET dedupe=? WHERE id=?', 'dl:' + nid + ':' + live.get(nid) + ':' + old[2], r.id); } catch (e) { /* already there */ } return; }
      if (!r.read && (!live.has(nid) || (m && live.get(nid) !== m[2]))) db.run('DELETE FROM notifications WHERE id=?', r.id);
    });
    for (const n of ctx.g.nodes) {
      if (!inApp) break;
      if (n.type !== 'deadline' || !n.date) continue;
      const day = live.get(n.id); if (!day) continue;
      const days = dayDiff(todayKey, day);
      let key = null;
      if (days < 0) key = days >= -30 ? 'over' : null;
      else key = BUCKETS.find((b) => days <= b);
      if (key == null) continue;
      const overdue = key === 'over', soon = !overdue && days <= 7;
      const title = U.deadlinePhrase(n.label, days);
      const made = D.notify(u.id, { kind: 'deadline', tone: overdue || days <= 1 ? 'danger' : soon ? 'warn' : 'info', icon: 'calendar', title, text: dayLabel(day) + '. Renewing early keeps you covered.', href: 'calendar.html?d=' + day, dedupe: 'dl:' + n.id + ':' + day + ':' + key });
      if (made) {
        sent++;
        if (email) mailer.send(mailer.templates.reminder(u, n.label, days)).catch(() => {});
      }
    }
  }
  return sent;
}

function housekeeping() {
  const now = Date.now();
  db.run('DELETE FROM tokens WHERE expires < ? OR used = 1', now - DAY);
  db.run('DELETE FROM sessions WHERE expires < ? OR (revoked = 1 AND created < ?)', now - 30 * DAY, now - 7 * DAY);
  db.run('DELETE FROM outbox WHERE ts < ?', now - 60 * DAY);
  db.run('DELETE FROM notifications WHERE ts < ? AND read = 1', now - 180 * DAY);
  D.sweepPending();
  db.run("UPDATE notifications SET href='calendar.html' WHERE href='timeline.html'"); /* the page was renamed: old reminders open the calendar */
}

let lastRun = 0;
async function tick() {
  lastRun = Date.now();
  try { housekeeping(); const n = await reminders(); if (n) console.log('[jobs] created ' + n + ' reminder' + (n === 1 ? '' : 's')); } catch (e) { console.error('[jobs] ' + e.message); }
}
async function checkins() { lastRun = Date.now(); try { const n = await checkin.tickStaged(Date.now()); if (n) console.log('[jobs] ' + n + ' check-in change' + (n === 1 ? '' : 's')); } catch (e) { console.error('[jobs] check-in: ' + e.message); } }
/* emergency access requests: a cheap look at the few that are open, twice a minute, so a wait that ends opens on time */
async function accessRequests() { lastRun = Date.now(); try { const n = await require('./access').tick(); const esc = D.escalateAll(Date.now()); if (esc) console.log('[jobs] ' + esc + ' contact' + (esc === 1 ? '' : 's') + ' told in call order'); await checkin.tick(); D.expireContacts(Date.now()); const l = require('./letters').tick(); if (l) console.log('[jobs] ' + l + ' letter' + (l === 1 ? '' : 's') + ' released'); if (n) console.log('[jobs] ' + n + ' access request' + (n === 1 ? '' : 's') + ' moved on'); } catch (e) { console.error('[jobs] access: ' + e.message); } }
function start() { setTimeout(() => { try { D.sweepPending(); } catch (e) { /* ignore */ } }, 1000).unref(); setInterval(() => { try { D.sweepPending(); } catch (e) { /* ignore */ } }, 10 * 60000).unref(); setTimeout(tick, 1500).unref(); setInterval(tick, 6 * 3600000).unref(); setTimeout(checkins, 3000).unref(); setInterval(checkins, 30 * 60000).unref(); setTimeout(accessRequests, 4000).unref(); setInterval(accessRequests, 30000).unref(); }
/* when any background job last ran (0 before the first run): the admin overview says how long ago */
const ranAt = () => lastRun;
module.exports = { start, tick, reminders, housekeeping, checkins, accessRequests, ranAt };
