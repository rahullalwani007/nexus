/* Sealed letters and contact time limits, tested in-process against a throwaway database with a fake clock.
   Covers what the HTTP tests cannot reach: the encryption itself, every release rule (emergency, missed check-in, date),
   what is and is not written to the audit trail, and a contact's end date running out.
   Run:  node tests/letters.test.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-lt-'));
process.env.DATA_DIR = dir; process.env.SECRET = 'letters-test-secret-that-is-long-enough-0123456789';
const db = require('../server/db'), seed = require('../server/seed'), D = require('../server/domain'), checkin = require('../server/checkin'), letters = require('../server/letters');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const DAY = 86400000, t0 = Date.now(), OWNER = 'u_ananya';
const user = () => db.get('SELECT * FROM users WHERE id=?', OWNER);
const row = (id) => db.get('SELECT * FROM letters WHERE id=?', id);
const audits = (action) => db.all('SELECT * FROM audit WHERE chain=? AND action=?', OWNER, action);
const notes = (uid, like) => db.all('SELECT * FROM notifications WHERE user_id=? AND title LIKE ?', uid, like);
const words = (t) => (t.match(/\S+/g) || []).length;
function mk(id, contact, rule, at, body) {
  body = body || 'Quietly sealed words for ' + id + ' — café ✓';
  db.run('INSERT INTO letters(id,owner_id,contact_id,title,body_enc,words,rule,release_at,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', id, OWNER, contact, 'Title ' + id, letters.seal(body, OWNER, id), words(body), rule, at || null, t0, t0);
  return id;
}
const setCheckin = (o) => { const r = Object.assign({}, db.get('SELECT * FROM checkins WHERE owner_id=?', OWNER), o); db.run('UPDATE checkins SET enabled=?, interval_days=?, grace_days=?, auto_emergency=?, count_login=?, last_checkin=?, stage=? WHERE owner_id=?', r.enabled, r.interval_days, r.grace_days, r.auto_emergency, r.count_login, r.last_checkin, r.stage, OWNER); };

(async () => {
  await seed.seedDemo();
  ok(db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=?', OWNER).n === 4, 'the demo owner starts with four sealed letters');
  ok(db.all('SELECT body_enc FROM letters WHERE owner_id=?', OWNER).every((r) => !/Amma|Karthik|checked in/.test(Buffer.from(r.body_enc, 'base64url').toString('latin1'))), 'and none of their words are readable in the database');
  db.run('DELETE FROM letters WHERE owner_id=?', OWNER);

  console.log('\nSealing');
  const plain = 'Dear Karthik,\n\nThe spare key is in the blue tin. — Ananya ✓ 你好';
  const env = letters.seal(plain, OWNER, 'l_x');
  ok(letters.open(env, OWNER, 'l_x') === plain, 'a letter opens to exactly what was written, line breaks and all');
  ok(letters.seal(plain, OWNER, 'l_x') !== env, 'sealing the same words twice gives different bytes (fresh salt and IV)');
  const raw = Buffer.from(env, 'base64url');
  ok(!raw.toString('latin1').includes('spare key') && !raw.toString('utf8').includes('blue tin'), 'the stored bytes do not contain the words');
  ok(letters.open(env, 'u_someone_else', 'l_x') === null, 'it will not open for a different owner');
  ok(letters.open(env, OWNER, 'l_y') === null, 'nor under a different letter id (a copied value cannot be moved to another letter)');
  const flip = (i) => { const b = Buffer.from(raw); b[i] ^= 1; return b.toString('base64url'); };
  ok(letters.open(flip(60), OWNER, 'l_x') === null, 'one changed byte in the text and it refuses to open');
  ok(letters.open(flip(30), OWNER, 'l_x') === null, 'one changed byte in the authentication tag and it refuses to open');
  ok(letters.open(flip(2), OWNER, 'l_x') === null, 'one changed byte in the salt and it refuses to open');
  ok(letters.open('', OWNER, 'l_x') === null && letters.open('nonsense', OWNER, 'l_x') === null && letters.open(raw.subarray(0, 20).toString('base64url'), OWNER, 'l_x') === null && letters.open(null, OWNER, 'l_x') === null, 'empty, nonsense and truncated values give nothing instead of an error');
  ok(letters.open(letters.seal('', OWNER, 'l_e'), OWNER, 'l_e') === '', 'an empty string still round-trips');

  console.log('\nA date');
  mk('l_d1', 'c_doc', 'date', t0 + DAY); mk('l_d2', 'c_lawyer', 'date', t0 + 30 * DAY); mk('l_m1', 'c_priya', 'manual');
  ok(letters.tick(t0) === 0 && !row('l_d1').released_at, 'nothing opens before its day');
  ok(letters.tick(t0 + 2 * DAY) === 1 && row('l_d1').released_at && row('l_d1').released_by === 'system', 'on its day the letter is released by the system');
  ok(!row('l_d2').released_at && !row('l_m1').released_at, 'a later date and a manual letter stay sealed');
  ok(letters.tick(t0 + 2 * DAY) === 0, 'running it again releases nothing twice');
  ok(letters.tick(t0 + 31 * DAY) === 1 && row('l_d2').released_at, 'the later one opens on its own day');
  ok(!row('l_m1').released_at, 'but a manual letter never opens by itself, however long it waits');
  ok(letters.tick(t0 + 4000 * DAY) === 0 && !row('l_m1').released_at, 'not even years later');
  ok(audits('letter.release').length === 2, 'each release is in the audit trail once', audits('letter.release').length);

  console.log('\nA missed check-in');
  mk('l_k1', 'c_meera', 'checkin'); mk('l_k2', 'c_karthik', 'checkin'); mk('l_e0', 'c_karthik', 'emergency');
  setCheckin({ enabled: 1, interval_days: 14, grace_days: 3, auto_emergency: 0, count_login: 0, last_checkin: t0, stage: 'ok' });
  await checkin.tick(t0 + 5 * DAY); ok(!row('l_k1').released_at, 'nothing opens while the owner is simply on time');
  await checkin.tick(t0 + 14 * DAY + 3600000); ok(!row('l_k1').released_at, 'nor when they are only reminded ("due")');
  await checkin.tick(t0 + 17 * DAY + 3600000);
  ok(row('l_k1').released_at && row('l_k2').released_at && row('l_k1').released_by === 'system', 'when the check-in is missed and contacts are alerted, check-in letters are released');
  ok(!row('l_e0').released_at, 'an emergency letter is not touched by a missed check-in alone');
  ok(notes('u_karthik', 'A letter from Ananya%').length === 1 && notes('u_meera', 'A letter from Ananya%').length === 1, 'each person is told once that a letter is waiting');
  ok(notes(OWNER, 'A letter to % was released').length >= 2, 'the owner is told it happened');
  await checkin.tick(t0 + 17 * DAY + 7200000); ok(notes('u_karthik', 'A letter from Ananya%').length === 1 && audits('letter.release').length === 4, 'staying missed does not release or notify again');

  console.log('\nAn emergency');
  mk('l_e1', 'c_karthik', 'emergency'); mk('l_e2', 'c_meera', 'emergency'); mk('l_e3', 'c_doc', 'emergency');
  db.run("INSERT INTO contacts(id,owner_id,node_id,name,relation,role,status,email,invited_at) VALUES('c_inv',?,'c_inv','Ivy Invited','Friend','family','invited','ivy@example.com',?)", OWNER, t0);
  mk('l_e4', 'c_inv', 'emergency'); mk('l_m2', 'c_karthik', 'manual');
  const before = audits('letter.release').length;
  await D.declareEmergency(user(), 'medical-crisis', { note: 'test' }, { name: 'Karthik Rao', role: 'family' });
  const rel = ['l_e0', 'l_e1', 'l_e2', 'l_e3', 'l_e4'].map(row);
  ok(rel.every((r) => r.released_at && r.released_by === 'Karthik Rao'), 'opening an emergency releases every emergency letter, recording who opened it', rel.map((r) => r.released_by));
  ok(!row('l_m2').released_at, 'a manual letter still waits for the owner');
  ok(audits('letter.release').length === before + 5, 'five more releases in the audit trail');
  ok(notes('u_karthik', 'A letter from Ananya%').length === 3, 'the family member is told once per released letter (check-in, two emergency), not once per event (' + notes('u_karthik', 'A letter from Ananya%').length + ')');
  ok(notes('u_iyer', 'A letter from Ananya%').length === 2, 'the doctor is told about both letters left for them (the date one and the emergency one)');
  ok(letters.release(user(), 'emergency', 'system') === 0, 'releasing the same rule again does nothing');
  await D.endEmergency(user(), 'resolved');
  ok(['l_e0', 'l_e1', 'l_e2'].every((id) => row(id).released_at), 'ending the emergency does not take a released letter back');

  console.log('\nWhat the audit trail knows');
  const L = ['letter.release', 'letter.create', 'letter.open', 'letter.update', 'letter.delete'].flatMap((a) => audits(a));
  ok(L.length >= 7 && L.every((e) => !/Quietly sealed|Title l_|café/.test(e.target + e.actor)), 'letter entries name the person and the rule, never the title or the words');
  ok(L.some((e) => /when an emergency is opened/.test(e.target)) && L.some((e) => /if a check-in is missed/.test(e.target)) && L.some((e) => /on a date/.test(e.target)), 'they say which rule fired');
  const chain = require('../server/audit').verify(OWNER);
  ok(chain.ok === true, 'and the audit chain still verifies', chain);

  console.log('\nA time limit on a contact');
  const kar = () => db.get('SELECT * FROM contacts WHERE id=?', 'c_karthik');
  db.run('UPDATE contacts SET until=? WHERE id=?', t0 + 3 * DAY, 'c_karthik'); db.run('UPDATE contacts SET until=NULL WHERE id=?', 'c_meera');
  ok(kar().status === 'active' && D.expireContacts(t0 + 2 * DAY) === 0 && kar().status === 'active', 'before the end date the contact is untouched');
  ok(D.sharesFor('u_karthik').filter((l) => l.owner_id === 'u_ananya').length === 1, 'and still sees what is shared with them');
  ok(D.expireContacts(t0 + 3 * DAY + 1000) === 1 && kar().status === 'expired', 'once the end date passes the status becomes expired');
  ok(D.sharesFor('u_karthik').filter((l) => l.owner_id === 'u_ananya').length === 0, 'and they are shut out of the owner’s records at once');
  ok(db.get("SELECT status FROM contacts WHERE id='c_meera'").status === 'active', 'a contact with no end date is unaffected');
  ok(D.expireContacts(t0 + 4 * DAY) === 0 && notes(OWNER, '% access has ended').length === 1, 'it happens once, with one notice to the owner');
  ok(notes('u_karthik', 'Your access to%has ended').length === 1, 'and one to the person');
  ok(audits('contact.expire').length === 1, 'and one line in the audit trail');
  ok(D.ownerContacts(OWNER).some((c) => c.id === 'c_karthik' && c.status === 'expired'), 'the owner still sees them, marked as expired, so they can extend it');
  ok(db.get("SELECT status FROM letters l JOIN contacts k ON k.id=l.contact_id WHERE l.id='l_m2'").status === 'expired', 'a letter left for them is held back with them (the inbox only serves active contacts)');
  db.run("UPDATE contacts SET status='invited', until=? WHERE id='c_inv'", t0 + 1 * DAY);
  ok(D.expireContacts(t0 + 2 * DAY) === 1 && db.get("SELECT status FROM contacts WHERE id='c_inv'").status === 'expired', 'someone who never accepted can run out too');

  console.log('\nRemoving the account removes the letters');
  ok(db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=?', OWNER).n >= 10, 'the letters are there');
  db.run('DELETE FROM users WHERE id=?', OWNER);
  ok(db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=?', OWNER).n === 0, 'and they go with the account');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
