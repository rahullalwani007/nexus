/* Workspace, contacts, sharing, notifications and live events: the business logic behind the API. */
'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const audit = require('./audit');
const mailer = require('./mailer');
const E = require('../public/assets/js/engine.js');

/* ---------- live events (Server-Sent Events) ---------- */
const clients = new Map();
function subscribe(userId, res) {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(res);
  res.on('close', () => { const s = clients.get(userId); if (s) { s.delete(res); if (!s.size) clients.delete(userId); } });
}
function push(userId, type, data) {
  const s = clients.get(userId); if (!s) return;
  const msg = 'event: ' + type + '\ndata: ' + JSON.stringify(data || {}) + '\n\n';
  s.forEach((r) => { try { r.write(msg); } catch (e) { /* closed */ } });
}
setInterval(() => clients.forEach((s) => s.forEach((r) => { try { r.write(': ping\n\n'); } catch (e) { /* closed */ } })), 25000).unref();
const onlineCount = () => clients.size;

/* ---------- users ---------- */
const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, avatar: u.avatar || null, verified: !!u.email_verified, twofa: !!u.totp_enabled, recoveryLeft: u.totp_enabled ? parse(u.recovery, []).length : 0, demo: !!u.demo,
    onboarded: !!u.onboarded, prefs: parse(u.prefs, {}), created: u.created, hasPassword: !!u.pw_hash, google: !!u.google_sub, since: u.created
  };
}

/* ---------- workspace ---------- */
function getWs(ownerId) {
  const r = db.get('SELECT json FROM workspaces WHERE owner_id=?', ownerId);
  const ws = r ? parse(r.json, null) : null;
  if (!ws) return null;
  ws.nodes = ws.nodes || []; ws.edges = ws.edges || []; ws.have = ws.have || []; ws.emergency = ws.emergency || { active: false };
  return ws;
}
function saveWs(ownerId, ws) {
  db.run('INSERT INTO workspaces(owner_id,json,updated) VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET json=excluded.json, updated=excluded.updated', ownerId, JSON.stringify(ws), Date.now());
}
function ensureWs(user) {
  let ws = getWs(user.id);
  if (!ws) { ws = E.emptyWorkspace(user.name); ws.policy = null; ws.emergency = { active: false }; saveWs(user.id, ws); }
  return ws;
}
const template = () => db.setting('policyTemplate', null);
const dayKey = (t) => new Date(t || Date.now()).toISOString().slice(0, 10);
/* one row per owner per day: the score at the end of the day, plus what last changed it. The dashboard draws these as a line. */
function snapshotScore(owner, note) {
  try {
    const ctx = ctxOf(owner), sc = E.score(ctx.g, ctx.contacts, ctx.ws.have), docs = ctx.g.nodes.filter((n) => n.type === 'document').length, day = dayKey();
    const prev = db.get('SELECT note FROM score_history WHERE owner_id=? AND day=?', owner.id, day);
    db.run('INSERT INTO score_history(owner_id,day,score,docs,note) VALUES(?,?,?,?,?) ON CONFLICT(owner_id,day) DO UPDATE SET score=excluded.score, docs=excluded.docs, note=COALESCE(excluded.note, score_history.note)', owner.id, day, sc.score, docs, note ? U.clean(note, 120) : (prev && prev.note) || null);
    return sc.score;
  } catch (e) { return null; }
}
/* the owner's own rules, and the rules as they apply right now: a custom emergency opens only the kinds of record the owner chose, and only as far as each role already allows */
const basePolicy = (ws) => ws.policy || template() || E.defaultPolicy();
const effectivePolicy = (ws) => { const p = basePolicy(ws), em = ws.emergency; return em && em.active && Array.isArray(em.scope) && em.scope.length ? E.scopedPolicy(p, em.scope) : p; };

function shapeContact(c) {
  return {
    id: c.id, name: c.name, relation: c.relation || '', role: c.role, status: c.status, email: c.email, phone: c.phone || '', last: c.last_view || null, views: c.views || 0, linked: !!c.user_id, invitedAt: c.invited_at, node_id: c.id,
    note: c.note || '', priority: c.priority || 0, until: c.until || null, tested: c.tested || null, acceptedAt: c.accepted_at || null
  };
}
/* A contact whose end date has passed stops being able to see anything: the status changes, and every access rule already looks for 'active'.
   Called whenever contacts are read or shared records are opened, and by the background job, so it never depends on a timer having fired. */
let sweptAt = 0;
function expireContacts(now) {
  if (now == null) { now = Date.now(); if (now - sweptAt < 1000) return 0; }
  sweptAt = now;
  const rows = db.all("SELECT * FROM contacts WHERE until IS NOT NULL AND until<=? AND status IN ('active','invited')", now);
  rows.forEach((c) => {
    if (!db.run("UPDATE contacts SET status='expired' WHERE id=? AND status IN ('active','invited')", c.id).changes) return;
    try { require('./access').contactChanged(c.owner_id, c.id, 'expired'); } catch (e) { /* nothing open to cancel */ }
    const owner = db.get('SELECT name FROM users WHERE id=?', c.owner_id);
    log(c.owner_id, 'system', 'contact.expire', c.name);
    notify(c.owner_id, { kind: 'access', tone: 'warn', icon: 'clock', title: c.name + '’s access has ended', text: 'The end date you set has passed. Extend it from Trusted contacts if you still want them covered.', href: 'contacts.html', dedupe: 'exp:' + c.id + ':' + c.until });
    push(c.owner_id, 'contact', { id: c.id });
    if (c.user_id) {
      notify(c.user_id, { kind: 'access', tone: 'info', icon: 'lock', title: 'Your access to ' + (owner ? owner.name.split(' ')[0] + '’s' : 'shared') + ' records has ended', text: 'The time limit set by the owner has passed.', href: 'shared.html', dedupe: 'expc:' + c.id + ':' + c.until });
      push(c.user_id, 'emergency', { ownerId: c.owner_id, active: false, refresh: true });
    }
  });
  return rows.length;
}
const ownerContacts = (ownerId) => { expireContacts(); return db.all("SELECT * FROM contacts WHERE owner_id=? AND status<>'revoked' ORDER BY (priority=0), priority, invited_at ASC", ownerId).map(shapeContact); };
function ctxOf(owner) {
  const ws = ensureWs(owner), contacts = ownerContacts(owner.id), g = E.graph(ws, contacts);
  return { owner, ws, contacts, g, have: ws.have, policy: effectivePolicy(ws), now: Date.now() };
}
function log(ownerId, actor, action, target, ts) { return audit.append(ownerId, actor, action, target, ts); }

/* ---------- notifications ---------- */
function notify(userId, n) {
  const row = { id: U.uid('n_', 8), user_id: userId, kind: n.kind || 'info', tone: n.tone || 'info', icon: n.icon || 'bell', title: n.title, text: n.text || '', href: n.href || '', ts: n.ts || Date.now(), dedupe: n.dedupe || null };
  try { db.run('INSERT INTO notifications(id,user_id,kind,tone,icon,title,text,href,ts,dedupe) VALUES(?,?,?,?,?,?,?,?,?,?)', row.id, row.user_id, row.kind, row.tone, row.icon, row.title, row.text, row.href, row.ts, row.dedupe); } catch (e) { return null; }
  push(userId, 'notification', shapeNotif(row)); return row;
}
const shapeNotif = (r) => ({ id: r.id, kind: r.kind, tone: r.tone, icon: r.icon, title: r.title, text: r.text, href: r.href, ts: r.ts, read: !!r.read });
const notifications = (userId, n) => db.all('SELECT * FROM notifications WHERE user_id=? ORDER BY ts DESC LIMIT ?', userId, n || 40).map(shapeNotif);

/* ---------- sharing: what a trusted contact is allowed to see, decided here, never in the browser ---------- */
function shareView(c) {
  const owner = db.get('SELECT * FROM users WHERE id=?', c.owner_id); if (!owner) return null;
  const ctx = ctxOf(owner), em = ctx.ws.emergency || { active: false }, mode = em.active ? 'emergency' : 'day';
  const f = E.filter(ctx.policy, ctx.g.nodes, c.role, mode), day = E.filter(ctx.policy, ctx.g.nodes, c.role, 'day'), dayPerm = {};
  /* what the owner's rules say about this role for each kind of record, whether or not any record of that kind exists: the page names the kinds that are held back */
  const kinds = E.POLICY_KEYS.map((k) => ({ key: k.key, perm: E.perm(ctx.policy, c.role, k.key, mode), day: E.perm(ctx.policy, c.role, k.key, 'day') }));
  day.visible.forEach((v) => { dayPerm[v.node.id] = v.perm; });
  const files = {}; db.all('SELECT id FROM docs WHERE owner_id=?', owner.id).forEach((d) => { files[d.id] = 1; });
  const ids = {};
  const nodes = f.visible.map((v) => {
    ids[v.node.id] = 1;
    const n = v.perm === 'summary' ? E.redact(v.node) : Object.assign({}, v.node);
    n.perm = v.perm; n.dayPerm = dayPerm[v.node.id] || 'hidden'; if (v.perm === 'view' && (files[v.node.id] || (v.node.sample && v.node.type === 'document'))) n.hasFile = true; if (v.node.noThumb) n.noThumb = true;
    return n;
  });
  const edges = ctx.g.edges.filter((e) => ids[e.a] && ids[e.b]);
  let progress = null;
  if (em.active && (E.SCENARIOS[em.scenario] || em.scenario === 'custom')) { const run = E.runEmergency(ctx, em); progress = { done: (em.done || []).length, total: run ? run.steps.length : 0, stage: em.stage }; }
  /* family and emergency contacts are told when the owner has stopped checking in */
  let checkin = null;
  if (c.role === 'family' || c.role === 'emergency') { const st = require('./checkin').stateFor(owner); if (st.enabled && (st.stage === 'missed' || st.stage === 'escalated')) checkin = { stage: st.stage, daysSince: st.daysSince }; }
  return {
    checkin, ownerId: owner.id, ownerName: owner.name, contactId: c.id, role: c.role, relation: c.relation, mode, kinds, hidden: f.hidden, summary: f.summary,
    emergency: em.active ? { active: true, scenario: em.scenario, scenarioLabel: E.emergencyScenario(em).label, since: em.since, by: em.by, via: em.via || null, stage: em.stage, ctx: { note: (em.ctx || {}).note || '' } } : { active: false, last: em.last || null },
    progress, nodes, edges, canDeclare: c.role === 'family' || c.role === 'emergency', canLocate: !!(em.active && (c.role === 'family' || c.role === 'emergency') && ctx.ws.location && ctx.ws.location.on && ctx.ws.location.trail.length), access: require('./access').forContact(c)
  };
}
/* Everyone who trusts this person, the one who invited them first coming first: that owner is the default whenever a request names nobody. */
const sharesFor = (userId) => { expireContacts(); return db.all("SELECT * FROM contacts WHERE user_id=? AND status='active' ORDER BY COALESCE(invited_at, 0), rowid", userId); };
/* the link a request means: the one named, or the first when none is named. null when the person named is not one of theirs. */
function shareLink(userId, ownerId) {
  const links = sharesFor(userId); if (!ownerId) return { links, link: links[0] || null };
  const link = links.find((l) => l.owner_id === String(ownerId)); return { links, link: link || null };
}
/* the light list behind the "People who trust you" switcher: who, as what, and whether their emergency is open right now */
function ownersFor(userId) {
  return sharesFor(userId).map((l, i) => {
    const o = db.get('SELECT id, name FROM users WHERE id=?', l.owner_id); if (!o) return null;
    const ws = getWs(o.id), em = (ws && ws.emergency) || { active: false }, fam = l.role === 'family' || l.role === 'emergency';
    return { ownerId: o.id, name: o.name, role: l.role, relation: l.relation, primary: i === 0, emergencyActive: !!em.active, scenarioLabel: em.active ? E.emergencyScenario(em).label : null, canLocate: !!(em.active && fam && ws.location && ws.location.on && ws.location.trail.length) };
  }).filter(Boolean);
}
/* a person's own notification and AI choices (Settings), with defaults for anything never set */
function pref(userOrId, key, dflt) {
  const row = typeof userOrId === 'object' && userOrId ? userOrId : db.get('SELECT prefs FROM users WHERE id=?', userOrId);
  const p = parse(row && row.prefs, {}); return key in p ? p[key] : dflt;
}
/* The two cloud-AI switches in Settings: "aiClassify" lets Groq help sort an uploaded file, "aiAsk" lets it help answer questions and run the
   assistant. Both are OFF unless the person turned them on, and ON for the seeded demo accounts (synthetic data). An older single switch that was
   already saved keeps its value for questions too. */
function aiOn(userOrId, kind) {
  const row = typeof userOrId === 'object' && userOrId && userOrId.prefs !== undefined ? userOrId : db.get('SELECT prefs, demo FROM users WHERE id=?', typeof userOrId === 'object' && userOrId ? userOrId.id : userOrId);
  const p = parse(row && row.prefs, {}), key = kind === 'classify' ? 'aiClassify' : 'aiAsk';
  if (key in p) return !!p[key];
  if (kind === 'ask' && 'aiClassify' in p) return !!p.aiClassify;
  return !!(row && row.demo);
}
/* the browser says how far its clock is behind UTC (minutes) on each request; the server keeps the last value so reminders count days the way the person sees them */
const tzSeen = new Map();
function rememberTz(user, minutes) {
  if (tzSeen.get(user.id) === minutes) return;
  tzSeen.set(user.id, minutes);
  const p = parse(db.get('SELECT prefs FROM users WHERE id=?', user.id).prefs, {});
  if (p.tzOffset !== minutes) { p.tzOffset = minutes; db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(p), user.id); }
}
/* A share link names documents by id, and a replaced (or deleted-then-readded) document keeps its id. So when a document's file is replaced or deleted it is taken off every
   link that lists it, before anything else can be opened through that link. The link's other documents stay; a link left with nothing to show is turned off.
   Runs inside the caller's transaction, so a failed replacement revokes nothing. Returns [{ id, label, revoked, removed }] for the audit log and the screen. */
function unshareDocs(ownerId, ids) {
  const want = new Set(ids || []), out = [];
  if (!want.size) return out;
  db.all("SELECT id, label, doc_ids, with_contacts, revoked FROM links WHERE owner_id=? AND (revoked IS NULL OR revoked=0) AND (kind IS NULL OR kind<>'crisis')", ownerId).forEach((l) => {
    const list = parse(l.doc_ids, []), left = list.filter((x) => !want.has(x));
    if (left.length === list.length) return;
    const empty = left.length === 0 && !l.with_contacts; /* a link that also shows contact numbers still has something to show */
    db.run(empty ? 'UPDATE links SET doc_ids=?, revoked=? WHERE id=?' : 'UPDATE links SET doc_ids=? WHERE id=?', ...(empty ? [JSON.stringify(left), Date.now(), l.id] : [JSON.stringify(left), l.id]));
    out.push({ id: l.id, label: l.label, revoked: empty, removed: list.length - left.length });
  });
  return out;
}
/* links that currently show a document: what the upload screen warns about before a replacement */
function linksShowing(ownerId, docId) {
  return db.all("SELECT id, label, doc_ids FROM links WHERE owner_id=? AND (revoked IS NULL OR revoked=0) AND (kind IS NULL OR kind<>'crisis')", ownerId)
    .filter((l) => parse(l.doc_ids, []).includes(docId)).map((l) => ({ id: l.id, label: l.label, others: parse(l.doc_ids, []).length - 1 }));
}
/* names the privacy filter should hide before text leaves the server: the owner and the trusted contacts */
function aiNames(user) {
  const rows = db.all("SELECT name FROM contacts WHERE owner_id=? AND status<>'revoked'", user.id);
  /* people a document was filed for ("Someone else" in the upload review) are hidden too, whether or not they are a trusted contact */
  const ws = getWs(user.id), others = ws ? ws.nodes.filter((n) => n.holderName).map((n) => n.holderName) : [];
  return [user.name].concat(rows.map((r) => r.name), others).filter((n, i, a) => n && String(n).length > 2 && a.indexOf(n) === i);
}
/* the first look from a family or emergency contact is an answer. Count how many had been told by then: nobody after them is called. */
function ackEmergency(ownerId, ws, name) {
  const em = ws.emergency, now = Date.now();
  em.ackAt = now; em.ackBy = name;
  if (em.esc) {
    const byId = {}; db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active'", ownerId).forEach((r) => { byId[r.id] = r; });
    const order = em.esc.order.filter((id) => byId[id]).map((id) => ({ id, name: byId[id].name, role: byId[id].role }));
    em.esc.stopAfter = E.escalation(order, em.esc.startedAt, now, {}).told.length;
  }
  saveWs(ownerId, ws); log(ownerId, name, 'emergency.acknowledge', name + ' opened the checklist'); push(ownerId, 'emergency', { ownerId, active: true });
}
function logView(c, viewer) {
  db.run('UPDATE contacts SET views=views+1 WHERE id=?', c.id);
  /* while an emergency is open, or a check-in is missed, the first look from a family or emergency contact is an answer: the calling stops */
  let hot = false;
  if (c.role === 'family' || c.role === 'emergency') {
    const ws = getWs(c.owner_id), em = ws && ws.emergency;
    if (em && em.active) { hot = true; if (!em.ackAt) ackEmergency(c.owner_id, ws, viewer.name); }
    else { const st = require('./checkin').stateFor(db.get('SELECT * FROM users WHERE id=?', c.owner_id) || { id: c.owner_id }); if (st.enabled && (st.stage === 'missed' || st.stage === 'escalated')) hot = true; }
  }
  if (hot && c.last_view && Date.now() - c.last_view <= 10 * 60000) db.run('UPDATE contacts SET last_view=? WHERE id=?', Date.now(), c.id); /* a look that counts as an answer is remembered to the minute */
  if (!c.last_view || Date.now() - c.last_view > 10 * 60000) {
    db.run('UPDATE contacts SET last_view=? WHERE id=?', Date.now(), c.id);
    log(c.owner_id, viewer.name, 'contact.view', 'Shared records');
    const key = 'view:' + c.id + ':' + Math.floor(Date.now() / 3600000);
    if (pref(c.owner_id, 'notifyAccess', true)) notify(c.owner_id, { kind: 'access', tone: 'info', icon: 'eye', title: viewer.name + ' opened what you share', text: 'Logged in your audit trail.', href: 'audit.html', dedupe: key });
    push(c.owner_id, 'contact', { id: c.id });
  }
}

/* ---------- emergency ---------- */
const STAGES = ['triggered', 'assessing', 'checklist', 'recovery', 'resolved'];
const isDemoMail = (c) => /@nexus\.demo$/i.test(c.email || '');
function tellContact(owner, c, label, em) {
  if (c.user_id) { notify(c.user_id, { kind: 'emergency', tone: 'danger', icon: 'siren', title: owner.name + ' declared an emergency', text: label + '. More is now shared with you.', href: 'shared.html' }); push(c.user_id, 'emergency', { ownerId: owner.id, active: true }); }
  if (c.email && !isDemoMail(c)) mailer.send(mailer.templates.emergency(owner, c, label)).catch(() => {});
  log(owner.id, 'system', 'contact.notify', c.name);
}
/* Family and emergency contacts are called in order, one wait apart, and the calling stops when one of them answers (opens the checklist).
   Doctors and representatives are told at once: all they get is wider sight of their own kind of record. */
function escalate(owner, now) {
  now = now || Date.now();
  const ws = getWs(owner.id), em = ws && ws.emergency; if (!em || !em.active || !em.esc) return 0;
  const rows = db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active'", owner.id), byId = {}; rows.forEach((r) => { byId[r.id] = r; });
  const label = E.emergencyScenario(em).label, order = em.esc.order.filter((id) => byId[id]).map((id) => ({ id, name: byId[id].name, role: byId[id].role }));
  const plan = E.escalation(order, em.esc.startedAt, now, { stopAfter: em.esc.stopAfter == null ? null : em.esc.stopAfter });
  let n = 0;
  em.esc.alerted = em.esc.alerted || [];
  plan.steps.forEach((s) => { if (s.state === 'told' && !em.esc.alerted.includes(s.id)) { tellContact(owner, byId[s.id], label, em); em.esc.alerted.push(s.id); em.notified = (em.notified || []).concat(s.name); n++; } });
  if (n) { saveWs(owner.id, ws); push(owner.id, 'emergency', { ownerId: owner.id, active: true }); }
  return n;
}
async function declareEmergency(owner, scenario, ctxIn, by) {
  const ws = ensureWs(owner);
  if (ws.emergency && ws.emergency.active) throw new U.HttpError(409, 'An emergency is already active.');
  let custom = null;
  if (scenario === 'custom') { custom = E.customEmergency((ctxIn || {}).custom, ctxOf(owner)); if (custom.error) throw U.bad(custom.error); }
  else if (!E.SCENARIOS[scenario]) throw U.bad('Choose a scenario from the list.');
  const now = Date.now();
  const em = { active: true, scenario, ctx: { note: U.clean((ctxIn || {}).note, 400) }, since: now, stage: 'checklist', done: [], by: by.name, byRole: by.role, notified: [] };
  if (custom) { em.custom = { label: custom.label, keys: custom.keys, notify: custom.notify }; em.scope = custom.keys; if (!em.ctx.note && custom.note) em.ctx.note = U.clean(custom.note, 400); }
  if (by.via) em.via = U.clean(by.via, 80); // how it was opened when a contact had to ask first ("approved by Ananya", "after the 24-hour wait")
  const contacts = db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active'", owner.id);
  const wanted = (c) => !custom || custom.notify.includes(c.id);
  const staged = E.callOrder(ownerContacts(owner.id)).filter((c) => (c.role === 'family' || c.role === 'emergency') && wanted(c));
  em.esc = { startedAt: now, order: staged.map((c) => c.id), alerted: [], waitMin: E.ESC_WAIT_MIN };
  ws.emergency = Object.assign(em, ws.emergency && ws.emergency.last ? { last: ws.emergency.last } : {}); saveWs(owner.id, ws);
  const label = E.emergencyScenario(em).label;
  log(owner.id, by.name, by.role === 'owner' ? 'emergency.declare' : 'contact.declare', label); log(owner.id, 'system', 'checklist.generate', label);
  if (custom) log(owner.id, 'system', 'emergency.scope', custom.keys.length + ' kinds of record open, as each role allows');
  notify(owner.id, { kind: 'emergency', tone: 'danger', icon: 'siren', title: 'Emergency is active', text: label + (by.role === 'owner' ? '' : ', declared by ' + by.name), href: 'emergency.html' });
  /* the people who only see wider records are told now; the call order starts with the first family or emergency contact */
  for (const c of contacts.filter((x) => !(x.role === 'family' || x.role === 'emergency') && wanted(x))) { tellContact(owner, c, label, em); em.esc.alerted.push(c.id); em.notified.push(c.name); }
  saveWs(owner.id, ws);
  escalate(owner, now);
  const ws2 = getWs(owner.id); push(owner.id, 'emergency', { ownerId: owner.id, active: true });
  /* a custom emergency opens sealed letters only when the owner ticked the box for it; the five standard scenarios keep releasing letters that were set to open in an emergency */
  if (!custom || (ctxIn || {}).letters === true) { try { require('./letters').release(owner, 'emergency', by.name); } catch (e) { console.error('[letters] ' + e.message); } }
  return ws2.emergency;
}
function updateEmergency(owner, patch) {
  const ws = ensureWs(owner), em = ws.emergency;
  if (!em || !em.active) throw new U.HttpError(409, 'There is no active emergency.');
  if (patch.stage && STAGES.includes(patch.stage) && STAGES.indexOf(patch.stage) >= STAGES.indexOf(em.stage) && patch.stage !== 'resolved') em.stage = patch.stage;
  if (Array.isArray(patch.done)) {
    const before = em.done || [], next = Array.from(new Set(patch.done.map((x) => String(x).slice(0, 12)))).slice(0, 80);
    next.filter((x) => !before.includes(x)).forEach((x) => log(owner.id, owner.name, 'checklist.step', x));
    em.done = next;
  }
  if (patch.ack && !em.acked) { em.acked = true; log(owner.id, owner.name, 'checklist.acknowledge', E.emergencyScenario(em).label); }
  saveWs(owner.id, ws);
  db.all("SELECT user_id FROM contacts WHERE owner_id=? AND status='active' AND user_id IS NOT NULL", owner.id).forEach((c) => push(c.user_id, 'emergency', { ownerId: owner.id, active: true, progress: true }));
  return em;
}
/* Resolve (it is over, and was handled) or stand down (it was a false alarm, or is no longer needed). Either way, everything the emergency widened goes back:
   access returns to the owner's day-to-day rules, a Crisis Link stops working, and the audit chain records each part. */
function endEmergency(owner, outcome) {
  const ws = ensureWs(owner), em = ws.emergency;
  if (!em || !em.active) throw new U.HttpError(409, 'There is no active emergency.');
  outcome = outcome === 'cancelled' ? 'cancelled' : 'resolved';
  const label = E.emergencyScenario(em).label, ended = Date.now();
  const dayCtx = (() => { const c = ctxOf(owner); return c; })();
  const widened = db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active'", owner.id).filter((c) => E.whatOpens(E.scopedPolicy(basePolicy(ws), em.scope), c.role).opened.length);
  ws.emergency = { active: false, last: { scenario: em.scenario, label, outcome, since: em.since, ended, steps: (em.done || []).length } }; saveWs(owner.id, ws);
  log(owner.id, owner.name, outcome === 'cancelled' ? 'emergency.cancel' : 'emergency.resolve', label);
  log(owner.id, 'system', 'emergency.revoke', widened.length ? widened.length + ' contact' + (widened.length === 1 ? '' : 's') + ' back to day-to-day access' : 'nobody had wider access to take back');
  try { if (require('./api_links').revokeCrisis(owner, true, em.since)) log(owner.id, 'system', 'crisislink.revoke', 'Crisis Link turned off'); } catch (e) { console.error('[crisis] ' + e.message); }
  void dayCtx;
  db.all("SELECT user_id FROM contacts WHERE owner_id=? AND status='active' AND user_id IS NOT NULL", owner.id).forEach((c) => {
    notify(c.user_id, { kind: 'emergency', tone: 'ok', icon: 'check-circle', title: owner.name + '\'s emergency ' + (outcome === 'cancelled' ? 'was stood down' : 'is resolved'), text: 'Shared access is back to normal.', href: 'shared.html' });
    push(c.user_id, 'emergency', { ownerId: owner.id, active: false });
  });
  push(owner.id, 'emergency', { ownerId: owner.id, active: false });
  return ws.emergency;
}
/* demo only: move the call order on by one wait, so a walkthrough does not take half an hour */
function skipEscalation(owner) {
  const ws = ensureWs(owner), em = ws.emergency;
  if (!em || !em.active || !em.esc) throw new U.HttpError(409, 'There is no active emergency.');
  em.esc.startedAt -= (em.esc.waitMin || E.ESC_WAIT_MIN) * 60000; saveWs(owner.id, ws);
  log(owner.id, owner.name, 'escalation.skip', 'Demo: skipped ' + (em.esc.waitMin || E.ESC_WAIT_MIN) + ' minutes');
  const n = escalate(owner, Date.now()); return { told: n, emergency: getWs(owner.id).emergency };
}
/* every owner whose emergency is open: tell whoever has come due. Cheap: a text match first, work only for the few that match. */
function escalateAll(now) {
  let n = 0;
  db.all("SELECT owner_id FROM workspaces WHERE json LIKE '%\"emergency\":{\"active\":true%'").forEach((r) => { const o = db.get('SELECT * FROM users WHERE id=?', r.owner_id); if (o) { try { n += escalate(o, now); } catch (e) { console.error('[escalate] ' + e.message); } } });
  return n;
}

/* ---------- saved custom drills: a set of records to rehearse losing. They can be practised, never declared. ---------- */
function drillsOf(ws) { return Array.isArray(ws.drills) ? ws.drills : []; }
function saveDrill(owner, label, ids) {
  const ws = ensureWs(owner), list = drillsOf(ws), g = ctxOf(owner).g, have = {}; g.nodes.forEach((n) => { if (n.type !== 'person') have[n.id] = n; });
  ids = Array.from(new Set((Array.isArray(ids) ? ids : []).map(String))).filter((id) => have[id]).slice(0, 12);
  if (!ids.length) throw U.bad('Choose at least one record, device or account.');
  if (list.length >= E.DRILL_CAP) throw new U.HttpError(409, 'You have ' + E.DRILL_CAP + ' saved drills. Delete one to save another.');
  const key = ids.slice().sort().join(',');
  if (list.some((d) => d.ids.slice().sort().join(',') === key)) throw new U.HttpError(409, 'You already saved a drill with exactly these records.');
  label = U.clean(label, 60) || (ids.length === 1 ? 'Losing ' + have[ids[0]].label : 'Losing ' + have[ids[0]].label + ' and ' + (ids.length - 1) + ' more');
  const d = { id: U.uid('dr_', 6), label, ids, created: Date.now() };
  ws.drills = list.concat(d); saveWs(owner.id, ws);
  log(owner.id, owner.name, 'drill.save', label);
  return d;
}
function deleteDrill(owner, id) {
  const ws = ensureWs(owner), list = drillsOf(ws), d = list.find((x) => x.id === id);
  if (!d) throw new U.HttpError(404, 'That drill was not found.');
  ws.drills = list.filter((x) => x.id !== id); saveWs(owner.id, ws); log(owner.id, owner.name, 'drill.delete', d.label); return d;
}

/* ---------- location: opt-in, a short trail, named from a built-in list, shown to contacts only while an emergency is open ---------- */
const Places = require('../public/assets/js/places.js');
const locOf = (ws) => { const l = ws.location; return l && typeof l === 'object' ? { on: !!l.on, precise: !!l.precise, trail: Array.isArray(l.trail) ? l.trail : [] } : { on: false, precise: false, trail: [] }; };
function locationSettings(owner, b) {
  const ws = ensureWs(owner), l = locOf(ws), was = l.on;
  if (b.on != null) l.on = !!b.on;
  if (b.precise != null) l.precise = !!b.precise;
  if (!l.on) l.trail = []; /* turning it off clears what was kept */
  ws.location = l; saveWs(owner.id, ws);
  if (b.on != null && l.on !== was) log(owner.id, owner.name, l.on ? 'location.on' : 'location.off', l.on ? 'Location turned on' : 'Location turned off, history cleared');
  else if (b.precise != null) log(owner.id, owner.name, 'location.settings', l.precise ? 'Exact places' : 'About 1 km');
  return l;
}
function recordLocation(owner, b) {
  const ws = ensureWs(owner), l = locOf(ws);
  if (!l.on) throw new U.HttpError(409, 'Location is off. Turn it on in Settings first.');
  let lat = Number(b.lat), lng = Number(b.lng);
  const why = ['checkin', 'emergency', 'manual', 'demo'].includes(b.why) ? b.why : 'manual', typed = U.clean(b.label, 60);
  if (!Places.valid(lat, lng)) throw U.bad('That is not a place on Earth. Check the latitude and longitude.');
  const r = Places.round(lat, lng, l.precise), place = typed || Places.label(r.lat, r.lng);
  const row = { lat: r.lat, lng: r.lng, place, ts: Date.now(), why, src: b.src === 'browser' ? 'browser' : 'typed' };
  l.trail = [row].concat(l.trail).slice(0, E.LOCATION_KEEP); ws.location = l; saveWs(owner.id, ws);
  log(owner.id, owner.name, 'location.update', place + ' (' + ({ checkin: 'at check-in', emergency: 'when declaring', manual: 'updated by you', demo: 'demo' })[why] + ')');
  return l;
}
function clearLocation(owner) {
  const ws = ensureWs(owner), l = locOf(ws), n = l.trail.length; l.trail = []; ws.location = l; saveWs(owner.id, ws);
  log(owner.id, owner.name, 'location.clear', n + ' place' + (n === 1 ? '' : 's') + ' removed'); return l;
}
/* what a contact may see: only while an emergency is open, only for family and emergency contacts, only if the owner turned location on. */
function locationFor(link) {
  const owner = db.get('SELECT * FROM users WHERE id=?', link.owner_id); if (!owner) return null;
  const ws = getWs(owner.id), em = ws && ws.emergency;
  if (!em || !em.active || !(link.role === 'family' || link.role === 'emergency')) return { denied: true };
  const l = locOf(ws || {});
  if (!l.on) return { owner, available: false, reason: 'off', trail: [] };
  if (!l.trail.length) return { owner, available: false, reason: 'none', trail: [] };
  return { owner, available: true, trail: l.trail, precise: l.precise };
}

/* ---------- the emergency card, as the Crisis Link shows it ---------- */
function emergencyCard(owner) {
  const p = parse(owner.prefs, {}), ctx = ctxOf(owner), ppl = E.callOrder(ctx.contacts).filter((c) => c.role === 'family' || c.role === 'emergency');
  const phoneOf = (id) => (ctx.contacts.find((c) => c.id === id) || {}).phone || '';
  const health = ctx.g.nodes.find((n) => n.type === 'document' && n.cat === 'insurance' && /health|medical|mediclaim|medi/i.test(n.label + ' ' + (n.kind || '')));
  const pe = (c) => c ? { name: c.name, relation: c.relation, phone: phoneOf(c.id) } : null;
  const dr = ctx.contacts.find((c) => c.role === 'doctor' && (!c.status || c.status === 'active'));
  return { name: owner.name, dob: p.ecDob || '', doctor: dr ? dr.name : '', blood: p.ecBlood || '', allergies: p.ecAllergies || '', meds: p.ecMeds || '', note: p.ecNote || '', phone: p.phone || '', cover: health ? health.label + (health.number ? ' · ' + health.number : '') : '', first: pe(ppl[0]), then: pe(ppl[1]) };
}

/* ---------- files ---------- */
function removeDocFile(ownerId, id) {
  const d = db.get('SELECT id, path FROM docs WHERE owner_id=? AND id=?', ownerId, id);
  if (d && d.path) {
    try { fs.unlinkSync(d.path); } catch (e) { /* already gone */ }
    try { const dir = path.dirname(d.path); fs.readdirSync(dir).forEach((f) => { if (f.startsWith(d.id + '.') && f.endsWith('.png')) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* ignore */ } } }); } catch (e) { /* folder gone */ } // cached page images
  }
  db.run('DELETE FROM docs WHERE owner_id=? AND id=?', ownerId, id);
  require('./docindex').invalidate(ownerId);
}

/* a file that was read but not yet approved is kept (encrypted) for an hour, then removed */
function sweepPending(ownerId, olderThanMs) {
  const cut = Date.now() - (olderThanMs == null ? 3600000 : olderThanMs);
  /* a file read but never approved leaves a held copy: remove those past the hour, and any held copy whose waiting record is gone (a crash between the two writes) */
  db.all("SELECT id, owner_id FROM docs WHERE id LIKE 'p\\_%' ESCAPE '\\' AND created<? AND id NOT IN (SELECT id FROM pending)" + (ownerId ? ' AND owner_id=?' : ''), ...(ownerId ? [cut, ownerId] : [cut])).forEach((r) => removeDocFile(r.owner_id, r.id));
  db.all('SELECT id, owner_id FROM pending WHERE created<?' + (ownerId ? ' AND owner_id=?' : ''), ...(ownerId ? [cut, ownerId] : [cut])).forEach((r) => { removeDocFile(r.owner_id, r.id); db.run('DELETE FROM pending WHERE id=?', r.id); });
}

/* ---------- bootstrap payloads ---------- */
const publicConfig = () => ({
  googleClientId: cfg.GOOGLE_CLIENT_ID || null, demo: cfg.ALLOW_DEMO, tamperDemo: cfg.ALLOW_TAMPER_DEMO, maxUploadMb: Math.round(cfg.MAX_UPLOAD / 1048576),
  mail: cfg.SMTP ? 'smtp' : 'outbox', requireVerified: cfg.REQUIRE_VERIFIED_EMAIL
});
function bootstrap(user, ai, ownerHint) {
  const out = { user: publicUser(user), config: publicConfig(), serverTime: Date.now() };
  out.notifications = notifications(user.id);
  const shares = sharesFor(user.id); out.sharedCount = shares.length;
  /* a trusted contact is shown one person's vault at a time: the one they last chose (a hint, so a stale one falls back), else the first to invite them */
  const sel = shares.find((l) => l.owner_id === ownerHint) || shares[0] || null;
  if (user.role === 'owner') {
    const ctx = ctxOf(user);
    out.ws = { nodes: ctx.g.nodes, edges: ctx.g.edges, have: ctx.ws.have, policy: basePolicy(ctx.ws), customPolicy: !!ctx.ws.policy, emergency: ctx.ws.emergency, drills: drillsOf(ctx.ws), location: locOf(ctx.ws), crisis: ctx.ws.crisis ? { id: ctx.ws.crisis.id } : null };
    out.contacts = ctx.contacts; out.score = E.score(ctx.g, ctx.contacts, ctx.have); out.access = require('./access').view(user);
    out.audit = { recent: audit.recent(user.id, 80), count: audit.count(user.id), tampered: audit.isTampered(user.id), lastDrill: audit.lastOf(user.id, 'simulation.run') };
    out.ai = ai; out.ocr = require('./ocr').statusSync();
  } else if (user.role === 'contact') {
    out.shares = sel ? [shareView(sel)].filter(Boolean) : []; out.owners = ownersFor(user.id);
  } else if (user.role === 'admin') {
    out.ai = ai; out.system = { outage: !!db.setting('aiOutage', false) };
  }
  return out;
}
module.exports = { rememberTz, aiOn, aiNames, unshareDocs, linksShowing, expireContacts, snapshotScore, pref, subscribe, push, onlineCount, publicUser, getWs, saveWs, ensureWs, effectivePolicy, template, shapeContact, ownerContacts, ctxOf, log, notify, notifications, shapeNotif, shareView, sharesFor, shareLink, ownersFor, logView, declareEmergency, updateEmergency, endEmergency, skipEscalation, escalate, escalateAll, saveDrill, deleteDrill, drillsOf, locOf, locationSettings, recordLocation, clearLocation, locationFor, emergencyCard, basePolicy, removeDocFile, sweepPending, bootstrap, publicConfig, parse };
