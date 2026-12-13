/* Emergency access with approval.
   Without it, one family or emergency contact can open an emergency alone. With it switched on (per owner), they must ask instead:
     1. verifying  the contact enters a 6-digit code that was emailed to them, so a stolen session alone is not enough
     2. waiting    the owner is told and has a window (1 to 72 hours) to approve or deny. Silence opens it when the window ends,
                   and, if the owner asked for it, only once other trusted contacts have agreed as well
     3. released   the emergency opens exactly as if it had been declared, and the audit trail says how
   Requests also end as denied, cancelled (by the contact) or expired. Every step is written to the owner's hash-chained audit log. */
'use strict';
const crypto = require('crypto');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const D = require('./domain');
const mailer = require('./mailer');
const E = require('../public/assets/js/engine.js');
const { route } = require('./router');

const HOUR = 3600000, DAY = 86400000;
const HOURS = [1, 6, 12, 24, 48, 72];
const CODE_TTL = 10 * 60000, CODE_TRIES = 5, MAX_SENDS = 3, RESEND_GAP = 30000, VERIFY_WINDOW = 30 * 60000, WAIT_KEEP = 7 * DAY, SHOW_CLOSED = 3 * DAY;

const first = (n) => String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0];
const isDemoAddr = (c) => /@nexus\.demo$/i.test((c && c.email) || '');
/* the code is shown on screen only in development: when the address is a demo one, or when no mail server is set up to deliver it */
const showCode = (c) => !!(cfg.ALLOW_DEMO && (isDemoAddr(c) || !cfg.SMTP));
const label = (id) => (E.SCENARIOS[id] || {}).label || id;
const getReq = (id) => db.get('SELECT * FROM access_requests WHERE id=?', id);
const approvalsOf = (r) => { try { const a = JSON.parse(r.approvals); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const codeHash = (id, code) => U.sha256(cfg.SECRET + ':access:' + id + ':' + code);
const canAsk = (l) => l.role === 'family' || l.role === 'emergency';
const hoursText = (h) => h + (h === 1 ? ' hour' : ' hours');

function settingsOf(ownerId) {
  const r = db.get('SELECT * FROM access_settings WHERE owner_id=?', ownerId);
  return r ? { approval: !!r.approval, hours: r.hours, extra: r.extra } : { approval: false, hours: 24, extra: 0 };
}
const approvalOn = (ownerId) => settingsOf(ownerId).approval;
/* contacts who could vouch for a request: active, with an account, and allowed to declare an emergency themselves */
const approvers = (ownerId, exceptId) => db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active' AND user_id IS NOT NULL AND role IN ('family','emergency') AND id<>?", ownerId, exceptId || '');

/* ---------- what each side is shown ---------- */
function shape(r, now) {
  const c = db.get('SELECT id, name, relation FROM contacts WHERE id=?', r.contact_id) || { id: r.contact_id, name: 'A contact', relation: '' };
  const apps = approvalsOf(r).map((id) => { const x = db.get('SELECT name FROM contacts WHERE id=?', id); return { id, name: x ? x.name : 'A contact' }; });
  return {
    id: r.id, status: r.status, scenario: r.scenario, scenarioLabel: label(r.scenario), note: r.note || '', contact: { id: c.id, name: c.name, relation: c.relation || '' },
    created: r.created, verifiedAt: r.verified_at, releaseAt: r.release_at, need: r.need, approvals: apps, decidedAt: r.decided_at, decidedBy: r.decided_by, now: now || Date.now()
  };
}
function view(owner, now) {
  now = now || Date.now();
  const rows = db.all("SELECT * FROM access_requests WHERE owner_id=? AND (status IN ('verifying','waiting') OR COALESCE(decided_at, created) > ?) ORDER BY created DESC LIMIT 12", owner.id, now - SHOW_CLOSED);
  return { settings: settingsOf(owner.id), approvers: approvers(owner.id).length, requests: rows.map((r) => shape(r, now)), hoursChoices: HOURS, now };
}
function forContact(c) {
  const set = settingsOf(c.owner_id), now = Date.now();
  const mine = db.get("SELECT * FROM access_requests WHERE owner_id=? AND contact_id=? AND (status IN ('verifying','waiting') OR COALESCE(decided_at, created) > ?) ORDER BY created DESC LIMIT 1", c.owner_id, c.id, now - DAY);
  const peer = canAsk(c) && c.user_id ? db.all("SELECT * FROM access_requests WHERE owner_id=? AND status='waiting' AND contact_id<>?", c.owner_id, c.id).filter((r) => approvalsOf(r).length < r.need && !approvalsOf(r).includes(c.id)).map((r) => shape(r, now)) : [];
  return { approval: set.approval, hours: set.hours, extra: set.extra, mine: mine ? shape(mine, now) : null, toApprove: peer, now };
}

/* tell everyone involved to refresh what they show */
function pushAll(r) {
  const owner = db.get('SELECT id FROM users WHERE id=?', r.owner_id), c = db.get('SELECT user_id FROM contacts WHERE id=?', r.contact_id), data = { id: r.id };
  if (owner) D.push(owner.id, 'access', data);
  if (c && c.user_id) D.push(c.user_id, 'access', data);
  approvers(r.owner_id, r.contact_id).forEach((a) => D.push(a.user_id, 'access', data));
}

/* ---------- steps ---------- */
function deliver(owner, c, code, scenarioLabel) {
  if (!isDemoAddr(c)) mailer.send(mailer.templates.accessCode(owner, c, code, scenarioLabel)).catch(() => {});
  if (!cfg.PROD && !cfg.SMTP) console.log('[access] sign-in code for ' + c.name + ': ' + code);
}
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

async function start(owner, link, user, b) {
  const set = settingsOf(owner.id);
  if (!set.approval) throw new U.HttpError(409, owner.name + ' does not ask for approval. You can declare the emergency directly.');
  const scenario = String(b.scenario || 'medical-crisis'); if (!E.SCENARIOS[scenario]) throw U.bad('Choose what happened from the list.');
  const ws = D.ensureWs(owner); if (ws.emergency && ws.emergency.active) throw new U.HttpError(409, 'An emergency is already active.');
  if (db.get("SELECT 1 AS x FROM access_requests WHERE owner_id=? AND contact_id=? AND status IN ('verifying','waiting')", owner.id, link.id)) throw new U.HttpError(409, 'You already have a request open.');
  if (!U.allow('acc:' + link.id, 4, 3600000)) throw new U.HttpError(429, 'You have asked a few times already. Try again in an hour.');
  const id = U.uid('ar_', 8), code = newCode(), now = Date.now();
  db.run('INSERT INTO access_requests(id,owner_id,contact_id,scenario,note,status,created,code_hash,code_expires,last_send) VALUES(?,?,?,?,?,?,?,?,?,?)', id, owner.id, link.id, scenario, U.clean(b.note, 300), 'verifying', now, codeHash(id, code), now + CODE_TTL, now);
  D.log(owner.id, user.name, 'access.request', label(scenario));
  deliver(owner, link, code, label(scenario));
  const r = getReq(id); pushAll(r);
  return { req: r, code };
}

/* the code was right: start the owner's window and tell the people who need to know */
function confirmed(r, owner, contact, actor) {
  const set = settingsOf(owner.id), now = Date.now(), need = Math.min(set.extra, approvers(owner.id, contact.id).length);
  const res = db.run("UPDATE access_requests SET status='waiting', verified_at=?, release_at=?, need=?, approvals='[]', code_hash=NULL WHERE id=? AND status='verifying'", now, now + set.hours * HOUR, need, r.id);
  if (!res.changes) return;
  const sc = label(r.scenario);
  D.log(owner.id, actor || contact.name, 'access.verify', 'identity confirmed');
  D.notify(owner.id, { kind: 'access', tone: 'danger', icon: 'key', title: contact.name + ' asked for emergency access', text: sc + '. It opens in ' + hoursText(set.hours) + ' unless you respond.', href: 'emergency.html?request=' + r.id, dedupe: 'acc:' + r.id });
  if (!isDemoAddr(owner) && !owner.demo) mailer.send(mailer.templates.accessPending(owner, contact, sc, set.hours)).catch(() => {});
  if (need > 0) approvers(owner.id, contact.id).forEach((a) => D.notify(a.user_id, { kind: 'access', tone: 'warn', icon: 'key', title: contact.name + ' asked to open an emergency for ' + first(owner.name), text: 'Your approval is needed. ' + (need === 1 ? 'One other person has to agree.' : need + ' other people have to agree.'), href: 'shared.html', dedupe: 'accp:' + r.id + ':' + a.id }));
  pushAll(getReq(r.id));
}

async function verify(user, link, id, codeIn) {
  const r = getReq(id);
  if (!r || r.owner_id !== link.owner_id || r.contact_id !== link.id) throw new U.HttpError(404, 'That request was not found.');
  if (r.status === 'waiting') return shape(r);
  if (r.status !== 'verifying') throw new U.HttpError(409, 'This request is no longer open. Start a new one if you still need access.');
  const now = Date.now(), code = String(codeIn == null ? '' : codeIn).replace(/\s+/g, '');
  if (now > r.code_expires) throw new U.HttpError(410, 'That code has expired. Send a new one.');
  if (!/^\d{6}$/.test(code) || !U.safeEq(codeHash(r.id, code), r.code_hash)) {
    db.run('UPDATE access_requests SET tries=tries+1 WHERE id=?', r.id);
    const left = CODE_TRIES - (r.tries + 1);
    if (left <= 0) { db.run("UPDATE access_requests SET status='expired', decided_at=?, decided_by='system' WHERE id=?", now, r.id); D.log(r.owner_id, 'system', 'access.expire', 'too many wrong codes'); pushAll(getReq(r.id)); throw new U.HttpError(429, 'Too many wrong codes. Start a new request.'); }
    throw U.bad('That code is not right. ' + left + (left === 1 ? ' try' : ' tries') + ' left.');
  }
  const owner = db.get('SELECT * FROM users WHERE id=?', r.owner_id), contact = db.get('SELECT * FROM contacts WHERE id=?', r.contact_id);
  confirmed(r, owner, contact);
  return shape(getReq(r.id));
}

function resend(link, id) {
  const r = getReq(id);
  if (!r || r.owner_id !== link.owner_id || r.contact_id !== link.id) throw new U.HttpError(404, 'That request was not found.');
  if (r.status !== 'verifying') throw new U.HttpError(409, 'This request does not need a code any more.');
  const now = Date.now();
  if (r.sends >= MAX_SENDS) throw new U.HttpError(429, 'No more codes for this request. Cancel it and start again.');
  if (now - (r.last_send || 0) < RESEND_GAP) throw new U.HttpError(429, 'Wait a few seconds before asking for another code.');
  const code = newCode(), owner = db.get('SELECT * FROM users WHERE id=?', r.owner_id);
  db.run('UPDATE access_requests SET code_hash=?, code_expires=?, sends=sends+1, last_send=?, tries=0 WHERE id=?', codeHash(r.id, code), now + CODE_TTL, now, r.id);
  deliver(owner, link, code, label(r.scenario));
  return { demoCode: showCode(link) ? code : undefined };
}

function cancel(user, link, id) {
  const r = getReq(id);
  if (!r || r.owner_id !== link.owner_id || r.contact_id !== link.id) throw new U.HttpError(404, 'That request was not found.');
  const res = db.run("UPDATE access_requests SET status='cancelled', decided_at=?, decided_by='contact', code_hash=NULL WHERE id=? AND status IN ('verifying','waiting')", Date.now(), r.id);
  if (!res.changes) throw new U.HttpError(409, 'This request is already closed.');
  D.log(r.owner_id, user.name, 'access.cancel', 'withdrew the request');
  if (r.status === 'waiting') D.notify(r.owner_id, { kind: 'access', tone: 'ok', icon: 'check-circle', title: link.name + ' withdrew the request', text: 'No emergency was opened.', href: 'emergency.html' });
  pushAll(getReq(r.id));
}

/* open the emergency, once, whatever ends the wait */
async function release(r, how) {
  const now = Date.now();
  if (!db.run("UPDATE access_requests SET status='released', decided_at=?, decided_by=? WHERE id=? AND status='waiting'", now, how, r.id).changes) return false;
  const owner = db.get('SELECT * FROM users WHERE id=?', r.owner_id), contact = db.get('SELECT * FROM contacts WHERE id=?', r.contact_id) || { name: 'A contact', role: 'family' };
  const hrs = Math.max(1, Math.round((r.release_at - r.verified_at) / HOUR));
  const names = approvalsOf(r).map((id) => { const x = db.get('SELECT name FROM contacts WHERE id=?', id); return x ? first(x.name) : null; }).filter(Boolean);
  const via = how === 'owner' ? 'approved by ' + first(owner.name) : how === 'quorum' ? 'approved by ' + (names.join(' and ') || 'other contacts') + ' after the ' + hoursText(hrs) + ' wait' : how === 'timer' ? 'after the ' + hoursText(hrs) + ' wait' : 'opened another way';
  try {
    await D.declareEmergency(owner, r.scenario, { note: r.note }, { name: contact.name, role: contact.role, via });
  } catch (e) {
    if (!(e instanceof U.HttpError && e.status === 409)) { db.run("UPDATE access_requests SET status='waiting', decided_at=NULL, decided_by=NULL WHERE id=?", r.id); throw e; } // anything unexpected: stay waiting, try again on the next pass
  }
  D.log(owner.id, 'system', 'access.release', contact.name + ' (' + via + ')');
  if (contact.user_id) D.notify(contact.user_id, { kind: 'access', tone: 'ok', icon: 'unlock', title: 'Emergency access is open', text: 'Your request for ' + first(owner.name) + ' was ' + via + '.', href: 'shared.html', dedupe: 'accr:' + r.id });
  pushAll(getReq(r.id));
  return true;
}

async function ownerDecide(owner, id, approve) {
  const r = getReq(id);
  if (!r || r.owner_id !== owner.id) throw new U.HttpError(404, 'That request was not found.');
  if (r.status !== 'waiting' && r.status !== 'verifying') throw new U.HttpError(409, 'This request is already closed.');
  if (approve) {
    if (r.status !== 'waiting') throw new U.HttpError(409, 'They have not confirmed their identity yet.');
    await release(r, 'owner'); return shape(getReq(id));
  }
  if (!db.run("UPDATE access_requests SET status='denied', decided_at=?, decided_by='owner', code_hash=NULL WHERE id=? AND status IN ('verifying','waiting')", Date.now(), r.id).changes) throw new U.HttpError(409, 'This request is already closed.');
  const contact = db.get('SELECT * FROM contacts WHERE id=?', r.contact_id);
  D.log(owner.id, owner.name, 'access.deny', contact ? contact.name : 'a contact');
  if (contact && contact.user_id) D.notify(contact.user_id, { kind: 'access', tone: 'warn', icon: 'lock', title: first(owner.name) + ' denied your request', text: 'No emergency was opened. If it is real, try to reach them another way.', href: 'shared.html', dedupe: 'accd:' + r.id });
  pushAll(getReq(id)); return shape(getReq(id));
}

async function peerApprove(user, link, id) {
  const r = getReq(id);
  if (!r || r.owner_id !== link.owner_id) throw new U.HttpError(404, 'That request was not found.');
  if (!canAsk(link) || !link.user_id) throw new U.HttpError(403, 'Only family and emergency contacts can approve.');
  if (r.contact_id === link.id) throw new U.HttpError(409, 'You made this request. Someone else has to approve it.');
  if (r.status !== 'waiting') throw new U.HttpError(409, 'This request is no longer waiting for approval.');
  const apps = approvalsOf(r);
  if (apps.includes(link.id)) return shape(r);
  if (apps.length >= r.need) throw new U.HttpError(409, 'This request already has all the approvals it needs.');
  apps.push(link.id);
  db.run('UPDATE access_requests SET approvals=? WHERE id=?', JSON.stringify(apps), r.id);
  const asker = db.get('SELECT name FROM contacts WHERE id=?', r.contact_id);
  D.log(r.owner_id, user.name, 'access.approve', 'agreed with ' + (asker ? asker.name : 'the request'));
  D.notify(r.owner_id, { kind: 'access', tone: 'warn', icon: 'user-check', title: user.name + ' agreed with the request', text: apps.length + ' of ' + r.need + ' other contacts agree.', href: 'emergency.html?request=' + r.id });
  const fresh = getReq(r.id);
  if (apps.length >= r.need && Date.now() >= r.release_at) await release(fresh, 'quorum');
  pushAll(getReq(r.id)); return shape(getReq(r.id));
}

function expire(r, now) {
  if (!db.run("UPDATE access_requests SET status='expired', decided_at=?, decided_by='system', code_hash=NULL WHERE id=? AND status IN ('verifying','waiting')", now, r.id).changes) return;
  D.log(r.owner_id, 'system', 'access.expire', r.status === 'waiting' ? 'no decision in 7 days' : 'identity was not confirmed');
  pushAll(getReq(r.id));
}

/* run often and safely: closes what ran out of time, opens what has earned it */
async function tick(now) {
  now = now || Date.now(); let n = 0;
  for (const r of db.all("SELECT * FROM access_requests WHERE status IN ('verifying','waiting')")) {
    try {
      if (r.status === 'verifying') { if (now > r.created + VERIFY_WINDOW) { expire(r, now); n++; } continue; }
      if (now - r.verified_at > WAIT_KEEP) { expire(r, now); n++; continue; }
      if (now >= r.release_at && approvalsOf(r).length >= r.need && await release(r, r.need > 0 ? 'quorum' : 'timer')) n++;
    } catch (e) { console.error('[access] ' + e.message); }
  }
  return n;
}
/* a contact who loses the role (or is removed) cannot leave a request behind */
function contactChanged(ownerId, contactId, role) {
  if (role === 'family' || role === 'emergency') return;
  db.all("SELECT * FROM access_requests WHERE owner_id=? AND contact_id=? AND status IN ('verifying','waiting')", ownerId, contactId).forEach((r) => {
    db.run("UPDATE access_requests SET status='cancelled', decided_at=?, decided_by='system', code_hash=NULL WHERE id=?", Date.now(), r.id); pushAll(getReq(r.id));
  });
}
/* the presenter's clock skip: the owner's waiting requests move closer to their release time */
function shift(ownerId, ms) {
  return db.run("UPDATE access_requests SET release_at=release_at-?, verified_at=verified_at-? WHERE owner_id=? AND status='waiting'", ms, ms, ownerId).changes;
}
/* presenter shortcut: ask as a contact and confirm in one step, written into the audit log as such */
async function presenterRequest(owner, link, user, b) {
  const { req } = await start(owner, link, user, b);
  confirmed(getReq(req.id), owner, link, 'Presenter shortcut');
  return shape(getReq(req.id));
}

module.exports = function register() {
  const linkFor = (c) => {
    const l = db.get("SELECT * FROM contacts WHERE user_id=? AND owner_id=? AND status='active'", c.user.id, c.params.ownerId);
    if (!l) throw new U.HttpError(403, 'That person has not shared anything with you.');
    return l;
  };
  const ownerOf = (l) => db.get('SELECT * FROM users WHERE id=?', l.owner_id);

  /* the owner */
  route('GET', '/api/access', ['owner'], async (c) => view(c.user));
  route('PUT', '/api/access', ['owner'], async (c) => {
    const b = await c.json(), cur = settingsOf(c.user.id);
    const approval = b.approval == null ? cur.approval : !!b.approval;
    const hours = b.hours == null ? cur.hours : parseInt(b.hours, 10), extra = b.extra == null ? cur.extra : parseInt(b.extra, 10);
    if (!HOURS.includes(hours)) throw U.bad('Choose 1, 6, 12, 24, 48 or 72 hours.');
    if (!(extra >= 0 && extra <= 2)) throw U.bad('Ask for 0, 1 or 2 other contacts to agree.');
    const pool = approvers(c.user.id).length;
    if (approval && extra > Math.max(0, pool - 1)) throw U.bad('Asking ' + extra + ' other ' + (extra === 1 ? 'contact' : 'contacts') + ' to agree needs at least ' + (extra + 1) + ' family or emergency contacts who have joined. You have ' + pool + '.');
    db.run('INSERT INTO access_settings(owner_id,approval,hours,extra,updated) VALUES(?,?,?,?,?) ON CONFLICT(owner_id) DO UPDATE SET approval=excluded.approval, hours=excluded.hours, extra=excluded.extra, updated=excluded.updated', c.user.id, approval ? 1 : 0, hours, extra, Date.now());
    D.log(c.user.id, c.user.name, 'access.settings', approval ? 'approval required, ' + hoursText(hours) + (extra ? ', ' + extra + ' other ' + (extra === 1 ? 'contact' : 'contacts') + ' must agree' : '') : 'approval off');
    D.push(c.user.id, 'access', {});
    /* contacts with the page open must stop showing a button that no longer does what it says */
    db.all("SELECT user_id FROM contacts WHERE owner_id=? AND status='active' AND user_id IS NOT NULL", c.user.id).forEach((x) => D.push(x.user_id, 'access', {}));
    return view(c.user);
  });
  route('POST', '/api/access/:id/approve', ['owner'], async (c) => { await ownerDecide(c.user, c.params.id, true); return view(c.user); });
  route('POST', '/api/access/:id/deny', ['owner'], async (c) => { await ownerDecide(c.user, c.params.id, false); return view(c.user); });

  /* the contact */
  route('POST', '/api/shared/:ownerId/access', 'any', async (c) => {
    const l = linkFor(c), b = await c.json();
    if (!canAsk(l)) throw new U.HttpError(403, 'Only family and emergency contacts can ask to open an emergency.');
    const { req, code } = await start(ownerOf(l), l, c.user, b);
    return { request: shape(req), demoCode: showCode(l) ? code : undefined };
  });
  route('POST', '/api/shared/:ownerId/access/:id/verify', 'any', async (c) => {
    const l = linkFor(c), b = await c.json();
    if (!U.allow('accv:' + c.user.id, 20, 3600000)) throw new U.HttpError(429, 'Too many tries. Wait a while and ask for a new code.');
    return { request: await verify(c.user, l, c.params.id, b.code) };
  });
  route('POST', '/api/shared/:ownerId/access/:id/resend', 'any', async (c) => resend(linkFor(c), c.params.id));
  route('POST', '/api/shared/:ownerId/access/:id/cancel', 'any', async (c) => { cancel(c.user, linkFor(c), c.params.id); return { ok: true }; });
  route('POST', '/api/shared/:ownerId/access/:id/approve', 'any', async (c) => ({ request: await peerApprove(c.user, linkFor(c), c.params.id) }));
};
Object.assign(module.exports, { tick, view, forContact, settingsOf, approvalOn, contactChanged, shift, presenterRequest, shape, getReq, start, verify, resend, cancel, ownerDecide, peerApprove });
