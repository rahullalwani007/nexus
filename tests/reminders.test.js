/* Renewal reminders, the notification links, time zones and the cleanup of abandoned uploads: tested in-process on a throwaway database.
   Each check here is a regression test for a bug that was found and fixed.
   Run:  node tests/reminders.test.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-rem-'));
process.env.SECRET = 'reminders-test-secret-that-is-long-enough-0123456789';
const db = require('../server/db'), seed = require('../server/seed'), D = require('../server/domain'), jobs = require('../server/jobs');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 300) : '')); } };
const DAY = 86400000, ID = 'u_ananya', realNow = Date.now.bind(Date);
const owner = () => db.get('SELECT * FROM users WHERE id=?', ID);
const dayKey = (t, tz) => new Date(t - (tz || 0) * 60000).toISOString().slice(0, 10);
const notes = () => db.all("SELECT * FROM notifications WHERE user_id=? AND kind='deadline' ORDER BY ts", ID);
const clear = () => db.run('DELETE FROM notifications WHERE user_id=?', ID);
function setDeadline(id, day) { const ws = D.ensureWs(owner()), n = ws.nodes.find((x) => x.id === id); n.date = day + 'T12:00:00.000Z'; D.saveWs(ID, ws); }
function setPrefs(o) { const p = D.parse(owner().prefs, {}); Object.assign(p, o); db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(p), ID); }
const only = (id) => notes().filter((x) => x.dedupe && x.dedupe.startsWith('dl:' + id + ':'));
const addDays = (n) => dayKey(realNow() + n * DAY);

(async () => {
  await seed.seedDemo();
  const ws0 = D.ensureWs(owner());
  ['dl_health', 'dl_car', 'dl_rent', 'dl_lapwar', 'dl_phonewar', 'dl_dl'].forEach((id) => { const n = ws0.nodes.find((x) => x.id === id); if (n) n.date = dayKey(realNow() + 900 * DAY) + 'T12:00:00.000Z'; });
  D.saveWs(ID, ws0); setPrefs({ tzOffset: 0 });

  console.log('\nThe reminder carries the date');
  clear(); setDeadline('dl_passport', addDays(10));
  await jobs.reminders(ID);
  let a = only('dl_passport');
  ok(a.length === 1 && a[0].dedupe === 'dl:dl_passport:' + addDays(10) + ':14', 'one reminder, keyed by deadline, date and bucket', a.map((x) => x.dedupe));
  ok(a[0].href === 'calendar.html?d=' + addDays(10), 'it opens the calendar on that date (not the retired timeline page)', a[0].href);
  await jobs.reminders(ID); await jobs.reminders(ID);
  ok(only('dl_passport').length === 1, 'running the job again and again creates nothing new');

  console.log('\nRenewing moves the reminders');
  setDeadline('dl_passport', addDays(400));
  await jobs.reminders(ID);
  ok(only('dl_passport').length === 0, 'when the date moves far out, the unread reminder for the old date disappears');
  setDeadline('dl_passport', addDays(12));
  await jobs.reminders(ID);
  a = only('dl_passport');
  ok(a.length === 1 && a[0].dedupe === 'dl:dl_passport:' + addDays(12) + ':14', 'a new date in the same bucket starts a new reminder (it used to be treated as already sent)', a.map((x) => x.dedupe));
  db.run('UPDATE notifications SET read=1 WHERE id=?', a[0].id);
  setDeadline('dl_passport', addDays(13)); await jobs.reminders(ID);
  ok(only('dl_passport').some((x) => x.id === a[0].id) && only('dl_passport').length === 2, 'a reminder you already read is kept; the new date gets its own', only('dl_passport').map((x) => x.dedupe + (x.read ? ' (read)' : '')));
  clear(); setDeadline('dl_passport', addDays(12)); await jobs.reminders(ID);
  const old = only('dl_passport')[0]; db.run('UPDATE notifications SET dedupe=? WHERE id=?', 'dl:dl_passport:14', old.id);
  await jobs.reminders(ID);
  a = only('dl_passport');
  ok(a.length === 1 && a[0].dedupe === 'dl:dl_passport:' + addDays(12) + ':14', 'a reminder saved by the older version is adopted, not repeated', a.map((x) => x.dedupe));
  const ws1 = D.ensureWs(owner()); ws1.nodes = ws1.nodes.filter((n) => n.id !== 'dl_passport'); ws1.edges = ws1.edges.filter((e) => e.a !== 'dl_passport' && e.b !== 'dl_passport'); D.saveWs(ID, ws1);
  await jobs.reminders(ID);
  ok(only('dl_passport').length === 0, 'a reminder for a deadline that no longer exists is removed');
  seed.seedDemo && void 0;

  console.log('\nOld links keep working');
  db.run("INSERT INTO notifications(id,user_id,kind,tone,icon,title,text,href,ts,dedupe) VALUES('n_old1',?,'deadline','info','calendar','Old','x','timeline.html',?,NULL)", ID, realNow());
  jobs.housekeeping();
  ok(db.get("SELECT href FROM notifications WHERE id='n_old1'").href === 'calendar.html', 'reminders saved with the old timeline link now open the calendar');

  console.log('\nTime zones');
  const ws2 = D.ensureWs(owner());
  if (!ws2.nodes.find((n) => n.id === 'dl_passport')) { ws2.nodes.push({ id: 'dl_passport', type: 'deadline', label: 'Passport expires', sub: '', date: '2026-12-13T12:00:00.000Z' }); D.saveWs(ID, ws2); }
  const T = Date.UTC(2026, 11, 12, 20, 0, 0); /* 20:00 UTC on 12 Dec is 01:30 on 13 Dec in India */
  Date.now = () => T;
  try {
    setDeadline('dl_passport', '2026-12-13'); clear(); setPrefs({ tzOffset: -330 });
    await jobs.reminders(ID);
    ok(only('dl_passport').length === 1 && /expires today/.test(only('dl_passport')[0].title), 'in India at 01:30 on the 13th, a passport expiring on the 13th is "today"', only('dl_passport').map((x) => x.title));
    clear(); setPrefs({ tzOffset: 0 });
    await jobs.reminders(ID);
    ok(only('dl_passport').length === 1 && /in 1 day/.test(only('dl_passport')[0].title), 'the same moment counted in UTC is "in 1 day": the owner’s own time zone decides', only('dl_passport').map((x) => x.title));
    ok(/13 Dec 2026/.test(only('dl_passport')[0].text), 'the date in the text is the stored day, whatever the server’s own time zone');
  } finally { Date.now = realNow; }
  D.rememberTz(owner(), -330);
  ok(D.parse(owner().prefs, {}).tzOffset === -330, 'the server remembers the time zone the browser reports');

  console.log('\nAbandoned uploads');
  const t2h = realNow() - 2 * 3600000;
  db.run("INSERT INTO docs(id,owner_id,filename,mime,size,path,sha256,text,ocr,created) VALUES('p_orphan1',?,'x.pdf','application/pdf',10,?, 'abc', NULL, 'none', ?)", ID, path.join(process.env.DATA_DIR, 'nope.bin'), t2h);
  db.run("INSERT INTO docs(id,owner_id,filename,mime,size,path,sha256,text,ocr,created) VALUES('p_fresh1',?,'y.pdf','application/pdf',10,?, 'abd', NULL, 'none', ?)", ID, path.join(process.env.DATA_DIR, 'nope2.bin'), realNow());
  D.sweepPending();
  ok(!db.get("SELECT id FROM docs WHERE id='p_orphan1'"), 'a held copy with no waiting record, older than an hour, is removed');
  ok(!!db.get("SELECT id FROM docs WHERE id='p_fresh1'"), 'a fresh one is left alone');
  db.run("INSERT INTO docs(id,owner_id,filename,mime,size,path,sha256,text,ocr,created) VALUES('p_old2',?,'z.pdf','application/pdf',10,?, 'abe', NULL, 'none', ?)", ID, path.join(process.env.DATA_DIR, 'nope3.bin'), t2h);
  db.run("INSERT INTO pending(id,owner_id,json,created) VALUES('p_old2',?,'{}',?)", ID, t2h);
  D.sweepPending();
  ok(!db.get("SELECT id FROM docs WHERE id='p_old2'") && !db.get("SELECT id FROM pending WHERE id='p_old2'"), 'a waiting upload nobody approved for an hour is deleted with its record');

  console.log('\nWording');
  const up = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'js', 'upload.js'), 'utf8');
  ok(!/Nothing is saved until you approve/.test(up) && /Held encrypted until you approve/.test(up) && /deleted if you cancel or leave it for an hour/.test(up), 'the upload card says what really happens: the file is held, encrypted, and deleted if not approved');
  const cal = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'js', 'pages', 'calendar.js'), 'utf8');
  ok(/\[\?&\]d=/.test(cal), 'the calendar page reads ?d=YYYY-MM-DD');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
