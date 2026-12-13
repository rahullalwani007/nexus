/* Check-in switch and score history, tested in-process against a throwaway database with a fake clock.
   Run:  node tests/checkin.test.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ci-'));
process.env.DATA_DIR = dir; process.env.SECRET = 'checkin-test-secret-that-is-long-enough-0123456789';
const db = require('../server/db'), seed = require('../server/seed'), D = require('../server/domain'), checkin = require('../server/checkin'), E = require('../public/assets/js/engine.js');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const DAY = 86400000, t0 = Date.now();
const notes = (uid, like) => db.all('SELECT * FROM notifications WHERE user_id=? AND title LIKE ?', uid, like);
const audits = (owner, action) => db.all('SELECT * FROM audit WHERE chain=? AND action=?', owner, action);
const row = () => db.get('SELECT * FROM checkins WHERE owner_id=?', 'u_ananya');
const set = (o) => { const r = Object.assign({}, row(), o); db.run('UPDATE checkins SET enabled=?, interval_days=?, grace_days=?, auto_emergency=?, count_login=?, last_checkin=?, stage=? WHERE owner_id=?', r.enabled, r.interval_days, r.grace_days, r.auto_emergency, r.count_login, r.last_checkin, r.stage, 'u_ananya'); };

(async () => {
  await seed.seedDemo();
  const owner = () => db.get('SELECT * FROM users WHERE id=?', 'u_ananya');
  console.log('\nThe clock (pure maths)');
  const C = checkin.compute, base = { enabled: 1, interval_days: 14, grace_days: 3, auto_emergency: 0, count_login: 0, last_checkin: t0, updated: t0 };
  ok(C(null, null, t0).enabled === false && C({ enabled: 0 }, null, t0).enabled === false, 'a missing or switched-off row is simply "off"');
  ok(C(base, null, t0 + 13 * DAY).stage === 'ok', 'inside the interval: ok');
  ok(C(base, null, t0 + 14 * DAY + 1).stage === 'due', 'just past the interval: due');
  ok(C(base, null, t0 + 17 * DAY - 1).stage === 'due', 'still due until the grace period ends');
  ok(C(base, null, t0 + 17 * DAY + 1).stage === 'missed', 'after the grace period: missed');
  ok(C(base, null, t0 + 40 * DAY).stage === 'missed', 'without auto-emergency it never goes beyond missed');
  ok(C(Object.assign({}, base, { auto_emergency: 1 }), null, t0 + 18 * DAY).stage === 'missed', 'auto-emergency waits two more days after "missed"');
  ok(C(Object.assign({}, base, { auto_emergency: 1 }), null, t0 + 19 * DAY + 1).stage === 'escalated', 'then it escalates');
  ok(C(Object.assign({}, base, { count_login: 1 }), { last_login: t0 + 16 * DAY }, t0 + 17 * DAY + 1).stage === 'ok', 'a recent sign-in counts when that is switched on');
  ok(C(base, { last_login: t0 + 16 * DAY }, t0 + 17 * DAY + 1).stage === 'missed', 'and does not when it is switched off');
  ok(C(base, null, t0 + 3 * DAY).daysSince === 3 && C(base, null, t0 + 16 * DAY).overdueDays === 2, 'days since and days overdue are whole days');

  console.log('\nThe demo owner starts switched on');
  const st0 = checkin.stateFor(owner(), t0);
  ok(st0.enabled && st0.stage === 'ok' && st0.intervalDays === 7 && st0.graceDays === 2, 'seeded: on, every 7 days with a 48-hour wait, ok', st0);
  const hist = db.all('SELECT * FROM score_history WHERE owner_id=? ORDER BY day', 'u_ananya');
  ok(hist.length >= 85 && hist.length <= 91, 'about 90 days of score history were seeded (' + hist.length + ')');
  ok(hist.every((r, i) => i === 0 || r.day > hist[i - 1].day), 'history days are unique and in order');
  ok(hist[0].score < hist[hist.length - 1].score && hist.every((r) => r.score >= 0 && r.score <= 100), 'the score climbs, and stays between 0 and 100');
  ok(hist.filter((r) => r.note).length >= 8, 'milestones carry a note about what changed');
  const sc = D.snapshotScore(owner(), 'Test note'); const today = db.get('SELECT * FROM score_history WHERE owner_id=? AND day=?', 'u_ananya', new Date().toISOString().slice(0, 10));
  ok(today && today.score === sc && today.note === 'Test note', 'a snapshot writes today with its note');
  D.snapshotScore(owner()); const again = db.get('SELECT * FROM score_history WHERE owner_id=? AND day=?', 'u_ananya', today.day);
  ok(again.note === 'Test note' && db.get('SELECT COUNT(*) AS n FROM score_history WHERE owner_id=? AND day=?', 'u_ananya', today.day).n === 1, 'a second snapshot the same day keeps one row and keeps the note');
  seed.seedExtras(owner()); ok(db.get('SELECT COUNT(*) AS n FROM score_history WHERE owner_id=?', 'u_ananya').n === hist.length + (hist[hist.length - 1].day === today.day ? 0 : 1), 'seeding again adds nothing');

  console.log('\nStages, with a fake clock');
  set({ last_checkin: t0, count_login: 0, auto_emergency: 0, stage: 'ok', interval_days: 14, grace_days: 3 }); /* the walk below uses the longer rhythm */
  ok(await checkin.tick(t0 + 5 * DAY) === 0, 'nothing happens inside the interval');
  ok(await checkin.tick(t0 + 14 * DAY + 3600000) === 1 && row().stage === 'due', 'the first tick past the date moves to due');
  const due = notes('u_ananya', 'Time to check in');
  ok(due.length === 1, 'the owner gets one reminder', due.length);
  ok(notes('u_karthik', '%checked%').length === 0 && notes('u_karthik', '%not checked in%').length === 0, 'contacts are not told yet');
  await checkin.tick(t0 + 14 * DAY + 7200000); ok(notes('u_ananya', 'Time to check in').length === 1, 'running the job again does not repeat the reminder');
  const sv = (cid) => D.shareView(db.get('SELECT * FROM contacts WHERE id=?', cid));
  ok(sv('c_karthik').checkin === null, 'no banner for family while the owner is only reminded');

  ok(await checkin.tick(t0 + 17 * DAY + 60000) === 1 && row().stage === 'missed', 'after the grace period it moves to missed');
  const order = E.callOrder(D.ownerContacts('u_ananya')).filter((c) => c.role === 'family' || c.role === 'emergency').map((c) => c.id);
  const uid = { c_karthik: 'u_karthik', c_meera: 'u_meera' };
  ok(notes(uid[order[0]], '%has not checked in%').length === 1, 'the first person in the call order is told at once', order);
  ok(order.slice(1).every((id) => !uid[id] || notes(uid[id], '%has not checked in%').length === 0), 'and nobody else yet');
  ok(notes('u_iyer', '%checked%').length === 0, 'the family doctor is not alerted (wrong role)');
  ok(audits('u_ananya', 'checkin.alert').length === 1, 'the alert is written to the audit log');
  await checkin.tickStaged(t0 + 17 * DAY + 29 * 60000); ok(audits('u_ananya', 'checkin.alert').length === 1, 'nobody else is told inside the 30-minute wait');
  await checkin.tickStaged(t0 + 17 * DAY + 31 * 60000); ok(audits('u_ananya', 'checkin.alert').length === 2 && notes(uid[order[1]], '%has not checked in%').length === 1, 'the second person is told a wait later');
  await checkin.tickStaged(t0 + 17 * DAY + 61 * 60000); ok(audits('u_ananya', 'checkin.alert').length === order.length, 'and the third after another wait, each logged once');
  const mail = db.all("SELECT * FROM outbox WHERE to_addr='priya@example.com' AND subject LIKE '%check%'");
  ok(mail.length === 1, 'a real address gets an email', mail.map((m) => m.subject));
  ok(db.all("SELECT * FROM outbox WHERE to_addr LIKE '%@nexus.demo'").length === 0, 'demo addresses are never emailed');
  /* shareView reads the real clock, so for the banner checks the silence is moved into the past instead of the clock into the future */
  const keep = row().last_checkin; set({ last_checkin: Date.now() - 17 * DAY - 3600000, stage: 'missed' });
  const b = sv('c_karthik').checkin; ok(b && b.stage === 'missed' && b.daysSince === 17, 'the family view carries the banner', b);
  ok(sv('c_priya').checkin && sv('c_priya').checkin.stage === 'missed', 'so does the emergency contact view');
  ok(sv('c_doc').checkin === null, 'the doctor view does not');
  set({ last_checkin: keep });
  await checkin.tick(t0 + 17 * DAY + 7200000); ok(notes('u_karthik', '%has not checked in%').length === 1 && audits('u_ananya', 'checkin.alert').length === order.length, 'alerts are not repeated while it stays missed');

  console.log('\nBack again');
  set({ last_checkin: t0 + 17 * DAY + 10800000 });
  ok(await checkin.tick(t0 + 17 * DAY + 11000000) === 1 && row().stage === 'ok', 'a check-in puts it back to ok');
  ok(notes('u_karthik', 'Ananya Rao checked in').length === 1, 'the people who were alerted are told');
  ok(sv('c_karthik').checkin === null, 'and the banner disappears');
  ok(db.all("SELECT * FROM outbox WHERE to_addr='priya@example.com'").length === 2, 'the all-clear email goes out too');

  console.log('\nSigning in as a check-in');
  set({ last_checkin: t0, count_login: 1, stage: 'ok' }); db.run('UPDATE users SET last_login=? WHERE id=?', t0 + 20 * DAY, 'u_ananya');
  ok(await checkin.tick(t0 + 21 * DAY) === 0 && row().stage === 'ok', 'a recent sign-in keeps it ok');
  db.run('UPDATE users SET last_login=? WHERE id=?', t0, 'u_ananya'); set({ count_login: 0 });
  ok(await checkin.tick(t0 + 21 * DAY) === 1 && row().stage === 'missed', 'with that switched off the same silence is missed');

  console.log('\nAutomatic emergency access');
  set({ last_checkin: t0, count_login: 0, auto_emergency: 0, stage: 'ok' }); await checkin.tick(t0 + 17 * DAY + 1);
  await checkin.tickStaged(t0 + 18 * DAY); /* everyone in the call order has been told by now */
  ok(await checkin.tick(t0 + 60 * DAY) === 0, 'opt-out: it stays at missed forever, emergency never opens');
  ok(!(D.getWs('u_ananya').emergency || {}).active, 'no emergency was declared');
  set({ auto_emergency: 1, stage: 'missed' });
  ok(await checkin.tick(t0 + 19 * DAY + 1) === 1 && row().stage === 'escalated', 'opt-in: two more days and it escalates');
  const em = D.getWs('u_ananya').emergency; ok(em && em.active && em.by === 'NEXUS check-in', 'emergency access opened, attributed to the check-in', em && em.by);
  ok(audits('u_ananya', 'checkin.escalate').length === 1, 'and logged');
  set({ last_checkin: Date.now() - 20 * DAY });
  ok(sv('c_karthik').checkin && sv('c_karthik').checkin.stage === 'escalated' && sv('c_karthik').mode === 'emergency', 'family now see the emergency view with the banner', sv('c_karthik').checkin);
  set({ last_checkin: t0 });
  await checkin.tick(t0 + 25 * DAY); ok(audits('u_ananya', 'checkin.escalate').length === 1, 'it only escalates once');

  console.log('\nSwitched off');
  set({ enabled: 0, stage: 'ok', last_checkin: t0 - 90 * DAY });
  ok(await checkin.tick(t0 + 200 * DAY) === 0, 'an owner who turned it off is never touched');
  ok(checkin.stateFor(owner(), t0).enabled === false && sv('c_karthik').checkin === null, 'and shows no banner');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
