/* Demo accounts and the sample workspace. Safe to run on every start: it only creates what is missing. */
'use strict';
const db = require('./db');
const auth = require('./auth');
const D = require('./domain');
const audit = require('./audit');
const U = require('./util');
const E = require('../public/assets/js/engine.js');

const DEMO_PASSWORD = 'Demo@1234';
const PEOPLE = [
  { id: 'u_ananya', email: 'ananya@nexus.demo', name: 'Ananya Rao', role: 'owner' },
  { id: 'u_karthik', email: 'karthik@nexus.demo', name: 'Karthik Rao', role: 'contact' },
  { id: 'u_meera', email: 'meera@nexus.demo', name: 'Meera Rao', role: 'contact' },
  { id: 'u_iyer', email: 'dr.iyer@nexus.demo', name: 'Dr. Sunita Iyer', role: 'contact' },
  { id: 'u_admin', email: 'admin@nexus.demo', name: 'Administrator', role: 'admin' },
  { id: 'u_priya', email: 'priya@nexus.demo', name: 'Priya Nair', role: 'owner' }
];
/* when someone last signed in, so the admin table has a believable week: [hours ago] */
const LOGIN_AGO = { u_ananya: 1, u_karthik: 4, u_meera: 48, u_iyer: 240, u_admin: 0.02, u_priya: 72 };
/* Raise this when the demo owner's sample data changes: an existing demo database is then re-seeded once, on the next start. */
const DEMO_REV = 12;
/* the second demo owner: a friend whose emergency contact is Karthik, so one trusted-contact login can switch between two vaults. Her data is separate from Ananya's and is never reseeded with it. */
const PRIYA_REV = 1;
const LINKED = { c_karthik: 'u_karthik', c_meera: 'u_meera', c_doc: 'u_iyer' };
const HOURS = 3600000;
const Places = require('../public/assets/js/places.js');

/* The demo owner's own sharing rules, as in the film's Access matrix. Family sees everything; the doctor sees medical records and knows
   the insurance exists; the lawyer sees legal papers and knows the financial ones exist. Written as a custom rule set, so the global default stays as it was. */
function demoPolicy() {
  const p = E.defaultPolicy();
  ['day', 'emergency'].forEach((m) => {
    E.POLICY_KEYS.forEach((k) => { p[m].family[k.key] = 'view'; p[m].doctor[k.key] = 'hidden'; });
    p[m].doctor['doc:medical'] = 'view'; p[m].doctor['doc:insurance'] = 'summary'; p[m].doctor.contact = 'summary';
  });
  ['doc:identity', 'doc:medical', 'doc:insurance', 'doc:purchases', 'doc:travel'].forEach((k) => { p.day.representative[k] = 'hidden'; });
  p.day.representative['doc:financial'] = 'summary'; p.day.representative['doc:legal'] = 'view';
  return p;
}
/* location is on, with three stops: [city, latitude, longitude, how long ago, why] */
function demoLocation(now) {
  const stops = [['Bengaluru', 12.97, 77.59, 4 * 60000, 'checkin'], ['Mysuru', 12.3, 76.64, 50 * HOURS, 'manual'], ['Chennai', 13.08, 80.27, 6 * 24 * HOURS, 'checkin']];
  return { on: true, precise: false, trail: stops.map((s) => { const r = Places.round(s[1], s[2], false); return { lat: r.lat, lng: r.lng, place: Places.label(r.lat, r.lng), ts: now - s[3], why: s[4], src: 'typed' }; }) };
}
const keepZone = (u) => { const p = D.parse(u.prefs, {}); return p.tzOffset == null ? {} : { tzOffset: p.tzOffset }; };
function seedOwner(owner) {
  const now = Date.now();
  // a fresh demo must not inherit the "asked too many times" limits of the last rehearsal
  db.all('SELECT id, user_id FROM contacts WHERE owner_id=?', owner.id).forEach((c) => { U.forget('acc:' + c.id); if (c.user_id) U.forget('accv:' + c.user_id); });
  db.run('DELETE FROM contacts WHERE owner_id=?', owner.id);
  db.run('DELETE FROM audit WHERE chain=?', owner.id); db.run('DELETE FROM audit_tamper WHERE chain=?', owner.id);
  db.run('DELETE FROM notifications WHERE user_id=?', owner.id); db.run('DELETE FROM score_history WHERE owner_id=?', owner.id); db.run('DELETE FROM checkins WHERE owner_id=?', owner.id);
  db.run('DELETE FROM access_requests WHERE owner_id=?', owner.id); db.run('DELETE FROM access_settings WHERE owner_id=?', owner.id); db.run('DELETE FROM letters WHERE owner_id=?', owner.id);
  db.run('DELETE FROM links WHERE owner_id=?', owner.id); /* share links made during a rehearsal go too (their view log goes with them) */
  db.run('UPDATE users SET last_login=? WHERE id=?', now, owner.id); // a presenter skip moves this back too, so a reset has to bring it forward again
  db.all('SELECT id FROM docs WHERE owner_id=?', owner.id).forEach((d) => D.removeDocFile(owner.id, d.id));
  const ws = E.sample(owner.name, now); ws.policy = demoPolicy(); ws.emergency = { active: false }; ws.location = demoLocation(now);
  D.saveWs(owner.id, ws);
  /* the details on the emergency card */
  /* a reset also puts the settings back (the Cloud AI switches are on for demo accounts, so they are simply not set); only the device's time zone is kept */
  db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(Object.assign(keepZone(owner), { ecDob: '1992-03-14', ecBlood: 'B positive', ecAllergies: 'Penicillin' })), owner.id);
  const stats = { c_karthik: [14, 5 * HOURS], c_meera: [6, 52 * HOURS], c_doc: [3, 240 * HOURS], c_lawyer: [0, null], c_priya: [0, null] };
  E.SAMPLE_CONTACTS.forEach((c, i) => {
    const s = stats[c.id];
    db.run('INSERT INTO contacts(id,owner_id,node_id,name,relation,role,status,email,phone,user_id,invited_at,accepted_at,last_view,views) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      c.id, owner.id, c.id, c.name, c.relation, c.role, c.status, c.email, c.phone, LINKED[c.id] || null, now - (20 - i) * 86400000, c.status === 'active' ? now - (19 - i) * 86400000 : null, s[1] ? now - s[1] : null, s[0]);
  });
  /* a believable history, chained properly */
  const R = [['Ananya Rao', 'auth.login', 'web'], ['Ananya Rao', 'document.upload', 'Passport'], ['system', 'document.classify', 'Passport → Identity'], ['system', 'graph.link', 'Passport → 3 nodes'],
    ['Karthik Rao', 'contact.view', 'Insurance policies'], ['system', 'disclosure.filter', 'family: 3 shown, 2 hidden'], ['Ananya Rao', 'simulation.run', 'Lost phone'], ['Ananya Rao', 'policy.update', 'doctor / medical → view'],
    ['Meera Rao', 'contact.view', 'Contacts'], ['Ananya Rao', 'search.query', 'topic: records'], ['system', 'score.recompute', '62 → 80'], ['Ananya Rao', 'contact.invite', 'Adv. Ramesh Nair'],
    ['Dr. Sunita Iyer', 'contact.view', 'Medical documents'], ['system', 'disclosure.filter', 'doctor: 2 shown, 4 hidden'], ['Ananya Rao', 'document.upload', 'Lab report'], ['system', 'document.classify', 'Lab report → Medical']];
  let ts = now - 13 * 86400000;
  for (let i = 0; i < 40; i++) {
    const a = R[i % R.length]; ts += Math.round((0.18 + ((i * 37) % 55) / 100) * 86400000 / 3 * 2);
    if (ts > now - 600000) ts = now - (40 - i) * 600000;
    audit.append(owner.id, a[0], a[1], a[2], ts);
  }
  D.notify(owner.id, { kind: 'access', tone: 'info', icon: 'eye', title: 'Karthik Rao viewed Insurance policies', text: 'Summary view, logged.', href: 'audit.html', ts: now - 5 * HOURS });
  D.notify(owner.id, { kind: 'invite', tone: 'ai', icon: 'user-check', title: 'Adv. Ramesh Nair has not accepted the invite', text: 'Resend it from Trusted contacts.', href: 'contacts.html', ts: now - 30 * HOURS });
}

/* A believable day of traffic for the admin chart, so a fresh demo is not a flat line with one spike at the end.
   Only past hours that have no counts yet are filled, and only when the demo is on; real requests add to the current hour as usual. */
function seedTraffic() {
  const nowH = Math.floor(Date.now() / 3600000);
  if (db.get('SELECT COUNT(*) AS n FROM reqstats WHERE hour>=? AND hour<?', nowH - 23, nowH).n) return;
  const shape = [2, 1, 1, 1, 1, 2, 4, 8, 14, 18, 20, 17, 15, 16, 19, 21, 18, 14, 12, 10, 8, 6, 4, 3], mix = { owner: 1, contact: 0.32, admin: 0.12, anon: 0.2 };
  db.tx(() => {
    for (let i = 23; i >= 1; i--) {
      const h = nowH - i, hod = new Date(h * 3600000).getHours();
      Object.keys(mix).forEach((role, k) => {
        const n = Math.round(shape[hod] * mix[role] * (0.8 + ((h * 7 + k * 13) % 5) * 0.1));
        if (n > 0) db.run('INSERT OR IGNORE INTO reqstats(hour,role,n) VALUES(?,?,?)', h, role, n);
      });
    }
  });
}

async function seedDemo() {
  const hash = await auth.hashPassword(DEMO_PASSWORD);
  PEOPLE.forEach((p) => {
    if (db.get('SELECT 1 AS x FROM users WHERE id=?', p.id)) return;
    const at = Date.now() - LOGIN_AGO[p.id] * HOURS;
    db.run('INSERT INTO users(id,email,name,role,pw_hash,email_verified,onboarded,demo,created,last_active,last_login) VALUES(?,?,?,?,?,1,1,1,?,?,?)', p.id, p.email, p.name, p.role, hash, Date.now() - 20 * 86400000, at, at);
  });
  let owner = db.get('SELECT * FROM users WHERE id=?', 'u_ananya');
  const fresh = !D.getWs(owner.id), stale = db.setting('demoRev', 0) < DEMO_REV;
  if (fresh || stale) { if (stale && !fresh) refreshAccounts(); seedOwner(owner); markOwnerAccount(); db.setSetting('demoRev', DEMO_REV); owner = db.get('SELECT * FROM users WHERE id=?', 'u_ananya'); }
  seedExtras(owner);
  try { seedPriya(); } catch (e) { /* the second owner is a convenience: the first demo never depends on it */ console.error('Priya demo:', e.message); }
  try { seedTraffic(); } catch (e) { /* a missing chart history is never a reason to stop the server */ }
  if (!audit.count('system')) {
    audit.append('system', 'system', 'system.start', 'NEXUS started', Date.now() - 2 * 86400000);
    audit.append('system', 'Administrator', 'auth.login', 'web', Date.now() - 86400000);
  }
}
/* The demo owner has signed in with Google and uses two-step codes, so Settings has something real to show.
   The sample codes are public (see E.DEMO_RECOVERY): the demo password sign-in does not ask for a code, so they open nothing. */
function markOwnerAccount() {
  db.run('UPDATE users SET google_sub=COALESCE(google_sub, ?), totp_secret=COALESCE(totp_secret, ?), totp_enabled=1, recovery=? WHERE id=?', 'demo-google-ananya', auth.newTotpSecret(), JSON.stringify(E.DEMO_RECOVERY.map(U.sha256)), 'u_ananya');
}
/* an existing demo database: names and sign-in times follow the current demo, so the admin table matches the rest */
function refreshAccounts() {
  PEOPLE.forEach((p) => {
    const at = Date.now() - LOGIN_AGO[p.id] * HOURS;
    if (db.get('SELECT 1 AS x FROM users WHERE id=?', p.id)) db.run('UPDATE users SET name=?, last_login=?, last_active=? WHERE id=? AND demo=1', p.name, at, at, p.id);
  });
}
/* The demo owner's contact details (a note, the order to call, a test, a time limit) and four sealed letters, so every part of the new pages has something to show.
   Idempotent: contacts the demo user already changed (a call order is set) and an existing set of letters are left alone. */
function seedPeople(owner) {
  const now = Date.now(), DAYMS = 86400000, letters = require('./letters');
  const X = { c_karthik: [1, 'Has a spare key to the flat and knows the safe code.', null, null], c_meera: [2, 'Prefers a phone call to a message. Speaks Kannada and Hindi.', null, null], c_doc: [3, 'Holds my medical history. The clinic closes at 7 pm.', now - 40 * DAYMS, null],
    c_lawyer: [4, 'Handles the will and the property papers.', null, now + 90 * DAYMS], c_priya: [5, 'Lives two streets away.', null, null] };
  Object.keys(X).forEach((id) => db.run('UPDATE contacts SET priority=?, note=?, tested=?, until=? WHERE id=? AND owner_id=? AND priority=0', X[id][0], X[id][1], X[id][2], X[id][3], id, owner.id));
  if (db.get('SELECT 1 AS x FROM letters WHERE owner_id=?', owner.id)) return;
  const L = [
    ['l_demo_karthik', 'c_karthik', 'If you are reading this', 'emergency', null, 'Karthik,\n\nIf NEXUS has opened this for you, something has happened and I could not tell you myself. Breathe first. You are not alone in this: Amma and Dr. Iyer know too.\n\nEverything you need is in what I shared with you: the policies, the bank details, the lease. The spare key is in the blue tin by the door. Call Dr. Iyer before you call anyone else about my health.\n\nLook after Amma. And please, no arguing about the house.\n\nAnanya'],
    ['l_demo_meera', 'c_meera', 'For Amma', 'checkin', null, 'Amma,\n\nIf you are reading this, I have not checked in and the app has told you so. Most likely my phone is lost, or I have been careless again. Try calling me before you worry.\n\nIf you cannot reach me, call Karthik. He has everything. I love you, and I am sorry for the fright.\n\nAnanya'],
    ['l_demo_doc', 'c_doc', 'My wishes about treatment', 'emergency', null, 'Dr. Iyer,\n\nIf an emergency has been opened for me, my allergies (penicillin), my current medication and my cardiologist’s name are in the medical folder. Please speak with Karthik first. He knows what I want.\n\nThank you for always being straight with me.\n\nAnanya'],
    ['l_demo_priya', 'c_priya', 'Open on New Year’s Day', 'date', new Date(new Date(now).getFullYear() + 1, 0, 1, 9).getTime(), 'Priya,\n\nA small note for the first morning of the year. Whatever it has brought so far, coffee at mine is on me.\n\nAnanya']
  ];
  L.forEach((l, i) => db.run('INSERT INTO letters(id,owner_id,contact_id,title,body_enc,words,rule,release_at,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', l[0], owner.id, l[1], l[2], letters.seal(l[5], owner.id, l[0]), (l[5].match(/\S+/g) || []).length, l[3], l[4], now - (6 + i * 2) * DAYMS, now - (6 + i * 2) * DAYMS));
}
/* the demo owner's score history and check-in switch. Idempotent, so an existing demo database picks them up on the next start too. */
function seedExtras(owner) {
  const db2 = db, now = Date.now(), DAYMS = 86400000;
  seedPeople(owner);
  if (!db2.get('SELECT 1 AS x FROM score_history WHERE owner_id=?', owner.id)) {
    let cur = 80, docs = 12;
    try { const ctx = D.ctxOf(owner); cur = E.score(ctx.g, ctx.contacts, ctx.ws.have).score; docs = ctx.g.nodes.filter((n) => n.type === 'document').length; } catch (e) { /* use the defaults */ }
    /* [days ago, score, what changed it]: a score that climbs in steps as records and people were added */
    const M = [[90, 18, 'Created your vault'], [84, 28, 'Uploaded your Passport'], [77, 37, 'Uploaded Aadhaar and PAN'], [70, 45, 'Added health insurance'], [61, 53, 'Invited Karthik Rao'], [52, 61, 'Uploaded bank statements'],
      [43, 68, 'Added the vehicle RC'], [33, cur - 6, 'Meera Rao accepted'], [24, cur - 4, 'Uploaded a lab report'], [15, cur - 2, 'Set up emergency access'], [8, cur - 1, 'Added warranty records'], [3, cur, 'Reviewed your sharing rules']];
    let k = 0, v = M[0][1], note = null;
    for (let d = 90; d >= 1; d--) {
      note = null;
      while (k < M.length && M[k][0] >= d) { if (M[k][0] === d) note = M[k][2]; v = Math.min(M[k][1], cur); k++; }
      const day = new Date(now - d * DAYMS).toISOString().slice(0, 10), n = Math.max(1, Math.round(docs * v / Math.max(cur, 1)));
      db2.run('INSERT OR IGNORE INTO score_history(owner_id,day,score,docs,note) VALUES(?,?,?,?,?)', owner.id, day, v, n, note);
    }
  }
  if (!db2.get('SELECT 1 AS x FROM checkins WHERE owner_id=?', owner.id)) {
    db2.run("INSERT INTO checkins(owner_id,enabled,interval_days,grace_days,auto_emergency,count_login,last_checkin,stage,stage_since,updated) VALUES(?,?,?,?,?,?,?,?,?,?)", owner.id, 1, 7, 2, 0, 1, now - HOURS, 'ok', now - HOURS, now);
  }
  /* the demo owner asks contacts for approval: 24 hours to answer, and silence opens it. Existing demo databases pick this up on the next start. */
  if (!db2.get('SELECT 1 AS x FROM access_settings WHERE owner_id=?', owner.id)) db2.run('INSERT INTO access_settings(owner_id,approval,hours,extra,updated) VALUES(?,?,?,?,?)', owner.id, 1, 24, 0, now);
}
/* Priya Nair: an owner with eight sample records, her own sharing rules, and Karthik as her emergency contact (he was invited after Ananya, so Ananya stays his first vault). */
function seedPriya() {
  if (db.setting('priyaRev', 0) >= PRIYA_REV) return;
  const u = db.get("SELECT * FROM users WHERE id='u_priya' AND demo=1"); if (!u) return;
  const now = Date.now(), DAYMS = 86400000, iso = (d) => new Date(now + d * DAYMS).toISOString();
  db.run("UPDATE users SET role='owner', name='Priya Nair', onboarded=1 WHERE id='u_priya'");
  const owner = db.get("SELECT * FROM users WHERE id='u_priya'");
  db.run('DELETE FROM contacts WHERE owner_id=?', owner.id); db.run('DELETE FROM letters WHERE owner_id=?', owner.id); db.run('DELETE FROM audit WHERE chain=?', owner.id); db.run('DELETE FROM audit_tamper WHERE chain=?', owner.id); db.run('DELETE FROM score_history WHERE owner_id=?', owner.id);
  db.run('DELETE FROM links WHERE owner_id=?', owner.id); db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(keepZone(owner)), owner.id);
  const doc = (id, label, cat, issued, expires, number, pages, kb, source) => ({ id, type: 'document', label, sub: E.catLabel(cat).split(' ')[0], sample: true, cat, issued: iso(issued), expires: expires == null ? null : iso(expires), number, pages, kb, source, conf: 0.97, added: iso(Math.min(-3, issued + 2)) });
  const ws = E.emptyWorkspace(owner.name);
  ws.nodes.push(doc('pd_passport', 'Passport', 'identity', -1200, 2400, 'N•••3821', 2, 410, 'Scan'), doc('pd_aadhaar', 'Aadhaar card', 'identity', -2500, null, '•••• •••• 4417', 2, 280, 'Photo'),
    doc('pd_bank', 'Savings account statement', 'financial', -9, null, 'A/c ••••2208', 3, 310, 'Bank PDF'), doc('pd_health', 'Health insurance policy', 'insurance', -200, 165, 'POL-HI-77310', 4, 760, 'Insurer PDF'),
    doc('pd_term', 'Term life policy', 'insurance', -400, 330, 'POL-TL-20418', 3, 540, 'Insurer PDF'), doc('pd_lab', 'Lab report (October)', 'medical', -35, null, 'LR-5531', 3, 360, 'Lab PDF'),
    doc('pd_rent', 'Rental agreement', 'legal', -300, 65, 'RA-2291', 6, 920, 'Scan'), doc('pd_phone', 'Phone invoice', 'purchases', -150, 215, 'INV-88219', 1, 180, 'Email'));
  ws.nodes.forEach((n) => { if (n.type === 'document') ws.edges.push({ a: 'me', b: n.id, rel: 'holds' }); });
  /* her rules differ from Ananya's: an emergency contact sees only a summary day to day, and the medical, identity and insurance records once an emergency is open */
  const p = E.defaultPolicy();
  ['doc:identity', 'doc:medical', 'doc:insurance'].forEach((k) => { p.day.emergency[k] = 'summary'; p.emergency.emergency[k] = 'view'; });
  p.emergency.emergency['doc:financial'] = 'summary'; p.day.family['doc:legal'] = 'hidden';
  ws.policy = p; ws.emergency = { active: false };
  const stops = [['Pune', 18.52, 73.86, 2 * 3600000, 'checkin'], ['Mumbai', 19.08, 72.88, 3 * DAYMS, 'manual']];
  ws.location = { on: true, precise: false, trail: stops.map((x) => { const r = Places.round(x[1], x[2], false); return { lat: r.lat, lng: r.lng, place: Places.label(r.lat, r.lng), ts: now - x[3], why: x[4], src: 'typed' }; }) };
  D.saveWs(owner.id, ws);
  const link = (id, name, rel, role, uid, prio, invited, views, last) => db.run('INSERT INTO contacts(id,owner_id,node_id,name,relation,role,status,email,phone,user_id,invited_at,accepted_at,last_view,views,priority,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, owner.id, id, name, rel, role, 'active', uid ? 'karthik@nexus.demo' : 'neha@example.com', uid ? '+91 98•• ••4210' : '+91 98•• ••6612', uid, now - invited * DAYMS, now - (invited - 1) * DAYMS, last ? now - last : null, views, prio, uid ? 'Lives near the clinic. Has my spare key.' : 'My sister, in Pune.');
  link('c_pk_karthik', 'Karthik Rao', 'Friend', 'emergency', 'u_karthik', 1, 6, 2, 30 * 3600000);
  link('c_pk_neha', 'Neha Nair', 'Family', 'family', null, 2, 9, 0, null);
  const letters = require('./letters'), body = 'Karthik,\n\nIf you are reading this, I asked NEXUS to pass it on. My landlord has the second set of keys, and the policy numbers are in the insurance folder. Thank you for being the person I could name.\n\nPriya';
  db.run('INSERT INTO letters(id,owner_id,contact_id,title,body_enc,words,rule,release_at,released_at,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)', 'l_priya_karthik', owner.id, 'c_pk_karthik', 'For when you need it', letters.seal(body, owner.id, 'l_priya_karthik'), (body.match(/\S+/g) || []).length, 'manual', null, now - 2 * DAYMS, now - 4 * DAYMS, now - 2 * DAYMS);
  const R = [['Priya Nair', 'auth.login', 'web'], ['Priya Nair', 'document.upload', 'Passport'], ['system', 'document.classify', 'Passport → Identity'], ['Priya Nair', 'contact.invite', 'Karthik Rao'], ['Karthik Rao', 'invite.accept', 'Karthik Rao'], ['Priya Nair', 'policy.update', 'emergency / medical → view']];
  R.forEach((r, i) => audit.append(owner.id, r[0], r[1], r[2], now - (7 - i) * DAYMS));
  db.setSetting('priyaRev', PRIYA_REV); /* no check-in switch for her: the demo's check-in clock belongs to Ananya */
}
const DEMO_ROLE_USER = { owner: 'u_ananya', contact: 'u_karthik', doctor: 'u_iyer', admin: 'u_admin' };
module.exports = { seedDemo, seedOwner, seedExtras, seedPriya, demoPolicy, DEMO_PASSWORD, DEMO_ROLE_USER, PEOPLE };
