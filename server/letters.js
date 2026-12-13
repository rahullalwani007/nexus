/* Sealed letters: words an owner leaves for one trusted contact, opened only when the owner's own rule says so.
   A letter is written in the browser and stored here encrypted (AES-256-GCM, a fresh key per letter derived from the server secret and bound to the owner and the letter,
   so a copied database or a letter moved to another account cannot be read). It stays sealed until its rule fires:
     emergency  an emergency is opened for the owner, by anyone or any rule
     checkin    the owner missed a check-in and their contacts were alerted
     date       a day the owner picked
     manual     only when the owner releases it
   Once released a letter stays released; the owner can still delete it until it is opened. Only the person it is addressed to can open it, only while their access is active.
   Every step is written to the owner's hash-chained audit log, without the title or the words. */
'use strict';
const crypto = require('crypto');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const D = require('./domain');
const { route } = require('./router');

const RULES = ['emergency', 'checkin', 'date', 'manual'];
const RULE_TEXT = { emergency: 'when an emergency is opened', checkin: 'if a check-in is missed', date: 'on a date', manual: 'when you release it' };
const MAX_BODY = 5000, MAX_TITLE = 80, MAX_ALL = 40, MAX_PER_CONTACT = 8, DAY = 86400000;
const first = (n) => String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0];

/* ---------- sealing ---------- */
function key(salt) { return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(cfg.SECRET), salt, 'nexus-letter-v1', 32)); }
function seal(plain, ownerId, id) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(salt), iv);
  c.setAAD(Buffer.from(ownerId + ':' + id));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return Buffer.concat([salt, iv, c.getAuthTag(), ct]).toString('base64url');
}
function open(env, ownerId, id) {
  try {
    const b = Buffer.from(String(env), 'base64url'), salt = b.subarray(0, 16), iv = b.subarray(16, 28), tag = b.subarray(28, 44), d = crypto.createDecipheriv('aes-256-gcm', key(salt), iv);
    d.setAAD(Buffer.from(ownerId + ':' + id)); d.setAuthTag(tag);
    return Buffer.concat([d.update(b.subarray(44)), d.final()]).toString('utf8');
  } catch (e) { return null; }
}
const wordsOf = (t) => (String(t).trim().match(/\S+/g) || []).length;

/* ---------- shapes ---------- */
const getRow = (id) => db.get('SELECT * FROM letters WHERE id=?', id);
function stateOf(r) { return r.opened_at ? 'opened' : r.released_at ? 'released' : 'sealed'; }
function shapeOwner(r, withBody) {
  const c = db.get('SELECT name, relation, status FROM contacts WHERE id=?', r.contact_id), body = open(r.body_enc, r.owner_id, r.id);
  const o = {
    id: r.id, contactId: r.contact_id, contactName: c ? c.name : 'Someone you removed', contactRelation: c ? c.relation || '' : '', contactStatus: c ? c.status : 'revoked', title: r.title, rule: r.rule, ruleText: RULE_TEXT[r.rule],
    releaseAt: r.release_at || null, state: stateOf(r), created: r.created, updated: r.updated, releasedAt: r.released_at || null, releasedBy: r.released_by || null, openedAt: r.opened_at || null, words: r.words,
    snippet: body == null ? '' : body.replace(/\s+/g, ' ').slice(0, 110), readable: body != null
  };
  if (withBody) o.body = body == null ? '' : body;
  return o;
}
function shapeInbox(r) {
  const owner = db.get('SELECT name FROM users WHERE id=?', r.owner_id);
  return { id: r.id, ownerId: r.owner_id, ownerName: owner ? owner.name : 'Someone', title: r.title, rule: r.rule, releasedAt: r.released_at, releasedBy: r.released_by || null, openedAt: r.opened_at || null, words: r.words };
}
const ownerRows = (ownerId) => db.all('SELECT * FROM letters WHERE owner_id=? ORDER BY created DESC', ownerId);

/* ---------- releasing ---------- */
function releaseRow(r, by) {
  if (!db.run('UPDATE letters SET released_at=?, released_by=? WHERE id=? AND released_at IS NULL', Date.now(), by, r.id).changes) return false;
  const owner = db.get('SELECT * FROM users WHERE id=?', r.owner_id), c = db.get('SELECT * FROM contacts WHERE id=?', r.contact_id);
  D.log(r.owner_id, by === 'owner' ? (owner ? owner.name : 'owner') : 'system', 'letter.release', (c ? c.name : 'a contact') + ' (' + RULE_TEXT[r.rule] + ')');
  D.notify(r.owner_id, { kind: 'letter', tone: 'info', icon: 'mail', title: 'A letter to ' + (c ? first(c.name) : 'a contact') + ' was released', text: by === 'owner' ? 'You released it.' : 'It was set to open ' + RULE_TEXT[r.rule] + '.', href: 'letters.html' });
  D.push(r.owner_id, 'letter', { id: r.id });
  if (c && c.status === 'active' && c.user_id) {
    D.notify(c.user_id, { kind: 'letter', tone: 'ok', icon: 'mail', title: 'A letter from ' + (owner ? first(owner.name) : 'someone') + ' is waiting for you', text: 'It was left for you to read.', href: 'inbox.html', dedupe: 'letter:' + r.id });
    D.push(c.user_id, 'letter', { id: r.id });
  }
  return true;
}
/* every sealed letter of this owner that waits for this rule */
function release(owner, rule, by) {
  let n = 0;
  db.all('SELECT * FROM letters WHERE owner_id=? AND rule=? AND released_at IS NULL', owner.id, rule).forEach((r) => { if (releaseRow(r, by || 'system')) n++; });
  return n;
}
/* letters set for a date open on that date, whether or not anyone is looking */
function tick(now) {
  now = now || Date.now(); let n = 0;
  db.all("SELECT * FROM letters WHERE rule='date' AND released_at IS NULL AND release_at IS NOT NULL AND release_at<=?", now).forEach((r) => { if (releaseRow(r, 'system')) n++; });
  return n;
}

/* ---------- input ---------- */
function clean(b, cur) {
  const out = {};
  if (b.title != null || !cur) { out.title = U.clean(b.title, MAX_TITLE); if (out.title.length < 2) throw U.bad('Give the letter a title of at least two characters.'); }
  if (b.body != null || !cur) {
    const body = String(b.body == null ? '' : b.body).replace(/\r\n/g, '\n').trim();
    if (body.length < 5) throw U.bad('Write at least a few words.');
    if (body.length > MAX_BODY) throw U.bad('A letter can be up to ' + MAX_BODY.toLocaleString() + ' characters.');
    out.body = body;
  }
  if (b.rule != null || !cur) { if (!RULES.includes(b.rule)) throw U.bad('Choose when it should open.'); out.rule = b.rule; }
  const rule = out.rule || (cur && cur.rule);
  if (rule === 'date') {
    const at = b.releaseAt != null ? Number(b.releaseAt) : cur && cur.release_at;
    if (!Number.isFinite(at) || at < Date.now() + 3600000) throw U.bad('Pick a date at least an hour from now.');
    if (at > Date.now() + 40 * 365 * DAY) throw U.bad('Pick a date within the next 40 years.');
    out.releaseAt = Math.round(at);
  } else if (rule) out.releaseAt = null;
  return out;
}
function recipient(owner, id) {
  const c = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status<>'revoked'", String(id || ''), owner.id);
  if (!c) throw U.bad('Choose who the letter is for.');
  return c;
}

module.exports = function register() {
  /* ----- the owner ----- */
  route('GET', '/api/letters', ['owner'], async (c) => {
    tick();
    const ws = D.ensureWs(c.user), approval = require('./access').approvalOn(c.user.id);
    return { letters: ownerRows(c.user.id).map((r) => shapeOwner(r)), limits: { all: MAX_ALL, perContact: MAX_PER_CONTACT, body: MAX_BODY, title: MAX_TITLE }, approval, emergencyActive: !!(ws.emergency && ws.emergency.active) };
  });
  /* letters from one person at a time: the one named in ?owner= (a 403 if that person is not one who trusts you), else the first to invite you */
  route('GET', '/api/letters/inbox', 'any', async (c) => {
    tick(); const { link } = D.shareLink(c.user.id, c.q.owner ? String(c.q.owner) : null);
    if (c.q.owner && !link) throw new U.HttpError(403, 'That person has not shared anything with you.');
    if (!link) return { letters: [] };
    const rows = db.all("SELECT l.* FROM letters l JOIN contacts k ON k.id=l.contact_id WHERE k.user_id=? AND k.owner_id=? AND k.status='active' AND l.released_at IS NOT NULL ORDER BY l.released_at DESC LIMIT 50", c.user.id, link.owner_id);
    return { letters: rows.map(shapeInbox) };
  });
  route('GET', '/api/letters/inbox/:id', 'any', async (c) => {
    D.expireContacts();
    const r = db.get("SELECT l.* FROM letters l JOIN contacts k ON k.id=l.contact_id WHERE l.id=? AND k.user_id=? AND k.status='active' AND l.released_at IS NOT NULL", c.params.id, c.user.id);
    if (!r) throw new U.HttpError(404, 'That letter was not found, or it is not open to you.');
    if (c.q.owner && String(c.q.owner) !== r.owner_id) throw new U.HttpError(403, 'That letter is not from that person.');
    const body = open(r.body_enc, r.owner_id, r.id); if (body == null) throw new U.HttpError(500, 'This letter could not be opened.');
    if (!r.opened_at && db.run('UPDATE letters SET opened_at=? WHERE id=? AND opened_at IS NULL', Date.now(), r.id).changes) {
      const owner = db.get('SELECT * FROM users WHERE id=?', r.owner_id);
      D.log(r.owner_id, c.user.name, 'letter.open', 'a letter to ' + c.user.name);
      D.notify(r.owner_id, { kind: 'letter', tone: 'info', icon: 'mail', title: first(c.user.name) + ' opened your letter', text: 'Logged in your audit trail.', href: 'letters.html' });
      D.push(r.owner_id, 'letter', { id: r.id });
      if (owner) D.push(c.user.id, 'letter', { id: r.id });
    }
    return { letter: Object.assign(shapeInbox(getRow(r.id)), { body }) };
  });
  route('GET', '/api/letters/:id', ['owner'], async (c) => {
    const r = db.get('SELECT * FROM letters WHERE id=? AND owner_id=?', c.params.id, c.user.id);
    if (!r) throw new U.HttpError(404, 'That letter was not found.');
    return { letter: shapeOwner(r, true) };
  });
  route('POST', '/api/letters', ['owner'], async (c) => {
    const b = await c.json(), to = recipient(c.user, b.contactId), v = clean(b, null);
    if (db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=?', c.user.id).n >= MAX_ALL) throw new U.HttpError(409, 'You can keep up to ' + MAX_ALL + ' letters.');
    if (db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=? AND contact_id=?', c.user.id, to.id).n >= MAX_PER_CONTACT) throw new U.HttpError(409, 'That is the most letters one person can hold (' + MAX_PER_CONTACT + ').');
    const id = 'l_' + U.uid('', 8), now = Date.now();
    db.run('INSERT INTO letters(id,owner_id,contact_id,title,body_enc,words,rule,release_at,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', id, c.user.id, to.id, v.title, seal(v.body, c.user.id, id), wordsOf(v.body), v.rule, v.releaseAt || null, now, now);
    D.log(c.user.id, c.user.name, 'letter.create', 'to ' + to.name + ', ' + RULE_TEXT[v.rule]);
    return { letter: shapeOwner(getRow(id), true) };
  });
  route('PATCH', '/api/letters/:id', ['owner'], async (c) => {
    const r = db.get('SELECT * FROM letters WHERE id=? AND owner_id=?', c.params.id, c.user.id);
    if (!r) throw new U.HttpError(404, 'That letter was not found.');
    if (r.released_at) throw new U.HttpError(409, 'This letter has been released, so it can no longer change. You can delete it if nobody has opened it.');
    const b = await c.json(), v = clean(b, r); let to = null;
    if (b.contactId != null && b.contactId !== r.contact_id) {
      to = recipient(c.user, b.contactId);
      if (db.get('SELECT COUNT(*) AS n FROM letters WHERE owner_id=? AND contact_id=?', c.user.id, to.id).n >= MAX_PER_CONTACT) throw new U.HttpError(409, 'That is the most letters one person can hold (' + MAX_PER_CONTACT + ').');
    }
    db.run('UPDATE letters SET title=?, body_enc=?, words=?, rule=?, release_at=?, contact_id=?, updated=? WHERE id=?',
      v.title != null ? v.title : r.title, v.body != null ? seal(v.body, c.user.id, r.id) : r.body_enc, v.body != null ? wordsOf(v.body) : r.words, v.rule || r.rule, v.releaseAt !== undefined ? v.releaseAt : r.release_at, to ? to.id : r.contact_id, Date.now(), r.id);
    const fresh = getRow(r.id); D.log(c.user.id, c.user.name, 'letter.update', 'to ' + (shapeOwner(fresh).contactName));
    return { letter: shapeOwner(fresh, true) };
  });
  route('POST', '/api/letters/:id/release', ['owner'], async (c) => {
    const r = db.get('SELECT * FROM letters WHERE id=? AND owner_id=?', c.params.id, c.user.id);
    if (!r) throw new U.HttpError(404, 'That letter was not found.');
    if (r.released_at) throw new U.HttpError(409, 'This letter has already been released.');
    const to = db.get("SELECT status FROM contacts WHERE id=?", r.contact_id);
    if (!to || to.status === 'revoked') throw new U.HttpError(409, 'The person this letter is for was removed. Choose someone else first.');
    releaseRow(r, 'owner');
    return { letter: shapeOwner(getRow(r.id)) };
  });
  route('DELETE', '/api/letters/:id', ['owner'], async (c) => {
    const r = db.get('SELECT * FROM letters WHERE id=? AND owner_id=?', c.params.id, c.user.id);
    if (!r) throw new U.HttpError(404, 'That letter was not found.');
    if (r.opened_at) throw new U.HttpError(409, 'This letter has been opened, so it cannot be taken back.');
    const to = db.get('SELECT name FROM contacts WHERE id=?', r.contact_id);
    db.run('DELETE FROM letters WHERE id=?', r.id);
    D.log(c.user.id, c.user.name, 'letter.delete', 'to ' + (to ? to.name : 'a contact'));
    return { ok: true };
  });
};
/* everything an owner has written, in readable form, for their own data download */
function exportFor(ownerId) {
  return ownerRows(ownerId).map((r) => { const o = shapeOwner(r, true); return { to: o.contactName, title: o.title, rule: o.ruleText, opensOn: o.releaseAt ? new Date(o.releaseAt).toISOString() : null, state: o.state, created: new Date(o.created).toISOString(), releasedAt: o.releasedAt ? new Date(o.releasedAt).toISOString() : null, openedAt: o.openedAt ? new Date(o.openedAt).toISOString() : null, words: o.words, text: o.body }; });
}
Object.assign(module.exports, { release, tick, seal, open, exportFor, RULES, RULE_TEXT });
