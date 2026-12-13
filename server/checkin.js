/* The check-in safety switch (sometimes called a dead man's switch). The owner picks how often they will check in.
   ok      → inside the window, nothing happens
   due     → the date has passed: the owner is reminded, by app and email
   missed  → the grace period is over too: trusted contacts (family and emergency) are told
   escalated (only if the owner opted in) → two more days of silence: emergency access opens
   A check-in (or, if chosen, signing in) puts everything back to ok and tells anyone who was alerted. */
'use strict';
const db = require('./db');
const U = require('./util');
const D = require('./domain');
const mailer = require('./mailer');
const E = require('../public/assets/js/engine.js');
const { route } = require('./router');

const DAY = 86400000, ESCALATE_AFTER = 2 * DAY;
const rowOf = (ownerId) => db.get('SELECT * FROM checkins WHERE owner_id=?', ownerId);
const isDemoMail = (u) => !!u.demo || /@nexus\.demo$/i.test(u.email || '');

/* the most recent sign that the person is fine */
function signalAt(row, user) {
  let t = row.last_checkin || row.updated || 0;
  if (row.count_login && user && user.last_login) t = Math.max(t, user.last_login);
  return t;
}
function compute(row, user, now) {
  now = now || Date.now();
  if (!row || !row.enabled) return { enabled: false };
  const last = signalAt(row, user), due = last + row.interval_days * DAY, miss = due + row.grace_days * DAY, esc = miss + ESCALATE_AFTER;
  const stage = now < due ? 'ok' : now < miss ? 'due' : row.auto_emergency && now >= esc ? 'escalated' : 'missed';
  return {
    enabled: true, stage, last, dueAt: due, missAt: miss, escalateAt: row.auto_emergency ? esc : null, intervalDays: row.interval_days, graceDays: row.grace_days,
    autoEmergency: !!row.auto_emergency, countLogin: !!row.count_login, overdueDays: now > due ? Math.floor((now - due) / DAY) : 0, daysSince: Math.floor((now - last) / DAY)
  };
}
const stateFor = (user, now) => compute(rowOf(user.id), user, now);

const alertees = (ownerId) => db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active' AND role IN ('family','emergency')", ownerId);

/* The people who should know are told one at a time, in call order, a wait apart. When any of them looks (an answer), the calling stops.
   Safe to run as often as you like: each person is told once. */
async function alertStaged(user, st, now) {
  const row = rowOf(user.id); if (!row) return 0;
  const first = user.name.split(' ')[0], people = alertees(user.id), byId = {}; people.forEach((c) => { byId[c.id] = c; });
  const order = E.callOrder(D.ownerContacts(user.id)).filter((c) => byId[c.id]);
  const told = D.parse(row.alerted, []) || [], answered = people.map((c) => c.last_view || 0).filter((t) => t >= st.missAt).sort((a, b) => a - b)[0] || null;
  let stop = row.stopafter == null ? null : row.stopafter;
  if (stop == null && answered) { stop = E.escalation(order, st.missAt, answered, {}).told.length; db.run('UPDATE checkins SET stopafter=? WHERE owner_id=?', stop, user.id); } /* counted once, so skipping ahead cannot un-answer it */
  const plan = E.escalation(order, st.missAt, now, { stopAfter: stop });
  const names = [];
  for (const step of plan.steps) {
    if (step.state !== 'told' || told.includes(step.id)) continue;
    const c = byId[step.id];
    if (c.user_id) { D.notify(c.user_id, { kind: 'checkin', tone: 'danger', icon: 'alert', title: user.name + ' has not checked in', text: 'Last check-in ' + st.daysSince + ' days ago. Try to reach ' + first + '.', href: 'shared.html', dedupe: 'ci:miss:' + c.id + ':' + Math.floor(st.missAt / DAY) }); D.push(c.user_id, 'contact', { id: c.id }); }
    if (c.email && !isDemoMail(c)) mailer.send(mailer.templates.checkinMissed(user, c, st.daysSince)).catch(() => {});
    told.push(step.id); names.push(c.name);
    D.log(user.id, 'system', 'checkin.alert', c.name + (told.length > 1 ? ', ' + (told.length - 1) * E.ESC_WAIT_MIN + ' minutes after the first' : ''));
  }
  if (names.length) db.run('UPDATE checkins SET alerted=? WHERE owner_id=?', JSON.stringify(told), user.id);
  else if (!order.length && !told.length && !row.alerted) { db.run("UPDATE checkins SET alerted='[]' WHERE owner_id=?", user.id); D.log(user.id, 'system', 'checkin.alert', 'no contacts to alert'); }
  return names.length;
}

async function setStage(user, row, st, now) {
  const first = user.name.split(' ')[0], from = row.stage;
  db.run('UPDATE checkins SET stage=?, stage_since=? WHERE owner_id=?', st.stage, now, user.id);
  D.push(user.id, 'checkin', { stage: st.stage }); // an open dashboard shows the change straight away
  if (st.stage === 'ok') {
    const toldIds = D.parse(row.alerted, []) || [];
    db.run('UPDATE checkins SET alerted=NULL, stopafter=NULL WHERE owner_id=?', user.id);
    if (from === 'missed' || from === 'escalated') {
      for (const c of alertees(user.id).filter((x) => toldIds.includes(x.id))) { /* only the people who were told hear that you are back */
        if (c.user_id) { D.notify(c.user_id, { kind: 'checkin', tone: 'ok', icon: 'heart-pulse', title: user.name + ' checked in', text: 'No action is needed.', href: 'shared.html' }); D.push(c.user_id, 'contact', { id: c.id }); }
        if (c.email && !isDemoMail(c)) mailer.send(mailer.templates.checkinBack(user, c)).catch(() => {});
      }
      D.log(user.id, 'system', 'checkin.ok', 'contacts told you are back');
    }
    return;
  }
  if (st.stage === 'due') {
    D.notify(user.id, { kind: 'checkin', tone: 'warn', icon: 'heart-pulse', title: 'Time to check in', text: 'One tap tells your contacts you are fine.', href: 'dashboard.html?checkin=1', dedupe: 'ci:due:' + Math.floor(st.dueAt / DAY) });
    if (!isDemoMail(user)) mailer.send(mailer.templates.checkinDue(user, st.overdueDays, Math.max(1, Math.ceil((st.missAt - now) / DAY)))).catch(() => {});
    D.log(user.id, 'system', 'checkin.missed', 'reminder sent to you');
    return;
  }
  /* missed or escalated: tell the people who should know */
  if (from !== 'missed') {
    D.notify(user.id, { kind: 'checkin', tone: 'danger', icon: 'alert', title: 'You missed your check-in', text: 'Your trusted contacts were alerted. Check in to tell them you are fine.', href: 'dashboard.html?checkin=1', dedupe: 'ci:miss:' + Math.floor(st.missAt / DAY) });
    db.run('UPDATE checkins SET alerted=NULL, stopafter=NULL WHERE owner_id=?', user.id);
    await alertStaged(user, st, now);
    try { require('./letters').release(user, 'checkin', 'system'); } catch (e) { console.error('[letters] ' + e.message); } // letters set to open when a check-in is missed
  }
  if (st.stage === 'escalated') {
    try { require('./letters').release(user, 'checkin', 'system'); } catch (e) { console.error('[letters] ' + e.message); }
    const ws = D.ensureWs(user);
    if (!(ws.emergency && ws.emergency.active)) {
      try { await D.declareEmergency(user, 'medical-crisis', { note: 'Opened automatically: no check-in for ' + st.daysSince + ' days.' }, { name: 'NEXUS check-in', role: 'system' }); D.log(user.id, 'system', 'checkin.escalate', st.daysSince + ' days without a check-in'); }
      catch (e) { console.error('[checkin] could not open the emergency: ' + e.message); }
    }
  }
}

/* look at every owner who turned the switch on; safe to run as often as you like */
async function tick(now) {
  now = now || Date.now(); let changed = 0;
  const rows = db.all("SELECT c.* FROM checkins c JOIN users u ON u.id=c.owner_id WHERE c.enabled=1 AND u.status='active' AND u.role='owner'");
  for (const row of rows) {
    const user = db.get('SELECT * FROM users WHERE id=?', row.owner_id), st = compute(row, user, now);
    if (st.stage !== row.stage) { await setStage(user, row, st, now); changed++; }
    else if (st.stage === 'missed' || st.stage === 'escalated') { changed += await alertStaged(user, st, now); }
    else if (st.stage === 'due') D.notify(user.id, { kind: 'checkin', tone: 'warn', icon: 'heart-pulse', title: 'Still waiting for your check-in', text: 'Your contacts are told in ' + Math.max(1, Math.ceil((st.missAt - now) / DAY)) + ' day(s) if you do not.', href: 'dashboard.html?checkin=1', dedupe: 'ci:nudge:' + Math.floor(now / DAY) });
  }
  return changed;
}

/* between the half-hourly looks: tell whoever has come due in the call order of anyone whose check-in is missed */
async function tickStaged(now) {
  now = now || Date.now(); let n = 0;
  const rows = db.all("SELECT c.* FROM checkins c JOIN users u ON u.id=c.owner_id WHERE c.enabled=1 AND c.stage IN ('missed','escalated') AND u.status='active' AND u.role='owner'");
  for (const row of rows) { const user = db.get('SELECT * FROM users WHERE id=?', row.owner_id), st = compute(row, user, now); if (st.stage === 'missed' || st.stage === 'escalated') n += await alertStaged(user, st, now); }
  return n;
}

function view(user, now) {
  const st = stateFor(user, now), row = rowOf(user.id), people = alertees(user.id).map((c) => ({ name: c.name, relation: c.relation, status: c.status }));
  return { state: st, settings: row ? { enabled: !!row.enabled, intervalDays: row.interval_days, graceDays: row.grace_days, autoEmergency: !!row.auto_emergency, countLogin: !!row.count_login } : { enabled: false, intervalDays: 14, graceDays: 3, autoEmergency: false, countLogin: true }, alertees: people, now: now || Date.now() };
}

module.exports = function register() {
  route('GET', '/api/checkin', ['owner'], async (c) => view(c.user));
  route('PUT', '/api/checkin', ['owner'], async (c) => {
    const b = await c.json(), cur = rowOf(c.user.id), now = Date.now();
    const iv = b.intervalDays == null ? (cur ? cur.interval_days : 14) : parseInt(b.intervalDays, 10), gr = b.graceDays == null ? (cur ? cur.grace_days : 3) : parseInt(b.graceDays, 10);
    if (!(iv >= 1 && iv <= 90)) throw U.bad('Check in every 1 to 90 days.');
    if (!(gr >= 1 && gr <= 14)) throw U.bad('The grace period is 1 to 14 days.');
    const enabled = b.enabled == null ? !!(cur && cur.enabled) : !!b.enabled, auto = b.autoEmergency == null ? !!(cur && cur.auto_emergency) : !!b.autoEmergency, cl = b.countLogin == null ? (cur ? cur.count_login : 1) : (b.countLogin ? 1 : 0);
    if (auto && !alertees(c.user.id).length) throw U.bad('Add a family or emergency contact first. Automatic emergency access needs someone to alert.');
    if (enabled && !alertees(c.user.id).length && !(cur && cur.enabled)) { /* allowed: the owner still gets reminders, but say so in the response */ }
    const resetLast = enabled && (!cur || !cur.enabled);
    db.run(`INSERT INTO checkins(owner_id,enabled,interval_days,grace_days,auto_emergency,count_login,last_checkin,stage,stage_since,updated) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(owner_id) DO UPDATE SET enabled=excluded.enabled, interval_days=excluded.interval_days, grace_days=excluded.grace_days, auto_emergency=excluded.auto_emergency, count_login=excluded.count_login,
      last_checkin=CASE WHEN ? THEN excluded.last_checkin ELSE checkins.last_checkin END, stage=CASE WHEN ? THEN 'ok' ELSE checkins.stage END, stage_since=excluded.stage_since, updated=excluded.updated`,
    c.user.id, enabled ? 1 : 0, iv, gr, auto ? 1 : 0, cl, now, 'ok', now, now, resetLast ? 1 : 0, resetLast ? 1 : 0);
    D.log(c.user.id, c.user.name, 'checkin.settings', enabled ? 'every ' + iv + ' days, ' + gr + ' days grace' + (auto ? ', automatic emergency access' : '') : 'turned off');
    return view(c.user);
  });
  /* demo only: move the whole timeline on by one wait, so a walkthrough can show the next person being told */
  route('POST', '/api/checkin/skip', ['owner'], async (c) => {
    if (!require('./config').ALLOW_DEMO) throw new U.HttpError(403, 'Skipping ahead is only available in demo mode.');
    const row = rowOf(c.user.id); if (!row || !row.enabled) throw new U.HttpError(409, 'Turn on check-ins first.');
    db.run('UPDATE checkins SET last_checkin=? WHERE owner_id=?', (row.last_checkin || row.updated) - E.ESC_WAIT_MIN * 60000, c.user.id);
    D.log(c.user.id, c.user.name, 'checkin.skip', 'Demo: skipped ' + E.ESC_WAIT_MIN + ' minutes');
    await tick(Date.now()); return view(c.user);
  });
  route('POST', '/api/checkin', ['owner'], async (c) => {
    const row = rowOf(c.user.id), now = Date.now();
    if (!row || !row.enabled) throw new U.HttpError(409, 'Turn on check-ins first.');
    const was = row.stage;
    db.run("UPDATE checkins SET last_checkin=?, stage='ok', stage_since=? WHERE owner_id=?", now, now, c.user.id);
    D.log(c.user.id, c.user.name, 'checkin.ok', 'I am OK');
    if (was === 'missed' || was === 'escalated') await setStage(c.user, Object.assign({}, row, { stage: was }), { stage: 'ok' }, now);
    const ws = D.ensureWs(c.user), out = view(c.user, now); out.emergencyActive = !!(ws.emergency && ws.emergency.active);
    return out;
  });
};
module.exports.tick = tick;
module.exports.compute = compute;
module.exports.stateFor = stateFor;
module.exports.view = view;
module.exports.tickStaged = tickStaged;
