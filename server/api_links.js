/* Secure share links: a time-limited, optionally passcode-protected, view-only window onto chosen documents, for someone who has no NEXUS account
   (a hospital front desk, a bank officer, a landlord). The owner creates and revokes them; every open is logged. */
'use strict';
const db = require('./db');
const cfg = require('./config');
const U = require('./util');
const auth = require('./auth');
const D = require('./domain');
const preview = require('./preview');
const E = require('../public/assets/js/engine.js');
const { route } = require('./router');

const HOUR = 3600000, MAX_DOCS = 12, MAX_ACTIVE = 30, SESSION_MIN = 30;
const EXPIRY = { '1h': HOUR, '24h': 24 * HOUR, '7d': 7 * 24 * HOUR, '30d': 30 * 24 * HOUR, never: null };

const hashToken = (t) => U.sha256('link:' + t);
const status = (l, now) => (l.revoked ? 'revoked' : l.expires && l.expires <= now ? 'expired' : l.max_views && l.views >= l.max_views ? 'used' : 'active');
const STATE_TEXT = {
  revoked: 'The owner turned this link off.', expired: 'This link has expired.', used: 'This link has been opened the number of times the owner allowed.'
};
function maskIp(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.split('.').slice(0, 3).join('.') + '.x';
  return ip.split(':').slice(0, 3).join(':') + '::';
}
function browser(ua) {
  ua = String(ua || ''); const b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return b + (o ? ' on ' + o : '');
}
const logEvent = (link, c, event) => db.run('INSERT INTO link_log(link_id,ts,event,ip,ua) VALUES(?,?,?,?,?)', link.id, Date.now(), event, maskIp(c.ip), browser(c.req.headers['user-agent']));

const urlOf = (l) => cfg.APP_URL + '/s/' + U.decText(l.token_enc);
function shape(l, now) {
  const st = status(l, now), ids = D.parse(l.doc_ids, []);
  return {
    id: l.id, kind: l.kind || 'share', label: l.label, note: l.note || '', url: urlOf(l), status: st, docIds: ids, withContacts: !!l.with_contacts, locked: !!l.pass_hash, allowDownload: !!l.allow_download,
    expires: l.expires, maxViews: l.max_views, views: l.views, lastView: l.last_view, created: l.created, revoked: l.revoked
  };
}
const cookieName = (l) => 'nxl_' + l.id;
function viewer(c, link) {
  const tok = U.parseCookies(c.req.headers.cookie)[cookieName(link)], p = tok && auth.verifyJwt(tok);
  return !!(p && p.l === link.id);
}

/* ---------- Crisis Link helpers (also used when an emergency ends) ---------- */
function crisisOf(owner) {
  const ws = D.ensureWs(owner), cr = ws.crisis; if (!cr || !cr.id) return null;
  const l = db.get('SELECT * FROM links WHERE id=? AND owner_id=?', cr.id, owner.id); return l ? shape(l, Date.now()) : null;
}
function revokeCrisis(owner, quiet, sinceTs) {
  const ws = D.ensureWs(owner), cr = ws.crisis; if (!cr || !cr.id) return false;
  if (sinceTs && cr.created < sinceTs) return false; /* a link made before the emergency is the owner's own choice: it stays */
  const l = db.get('SELECT * FROM links WHERE id=? AND owner_id=?', cr.id, owner.id), was = !!(l && !l.revoked);
  if (was) db.run('UPDATE links SET revoked=? WHERE id=?', Date.now(), l.id);
  ws.crisis = null; D.saveWs(owner.id, ws);
  if (was && !quiet) D.log(owner.id, owner.name, 'crisislink.revoke', 'Crisis Link turned off');
  return was;
}
async function createCrisis(owner, o) {
  const hours = [1, 24, 168, 720].includes(Number(o.hours)) ? Number(o.hours) : 24, opens = [1, 2, 3, 5, 10].includes(Number(o.opens)) ? Number(o.opens) : 5;
  revokeCrisis(owner, true);
  const ws = D.ensureWs(owner), now = Date.now(), token = U.token(24), id = U.uid('l_', 8), pass = String(require('crypto').randomInt(0, 1000000)).padStart(6, '0');
  db.run('INSERT INTO links(id,owner_id,token_hash,token_enc,label,note,doc_ids,with_contacts,pass_hash,expires,max_views,allow_download,created,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, owner.id, hashToken(token), U.encText(token), 'Crisis Link', null, '[]', 1, await auth.hashPassword(pass), now + hours * HOUR, opens, 0, now, 'crisis');
  ws.crisis = { id, created: now }; D.saveWs(owner.id, ws);
  D.log(owner.id, owner.name, 'crisislink.create', 'works for ' + (hours === 1 ? '1 hour' : hours === 24 ? '24 hours' : hours / 24 + ' days') + ', ' + opens + ' opens, passcode');
  return { link: shape(db.get('SELECT * FROM links WHERE id=?', id), now), passcode: pass };
}

module.exports = function register() {
  /* ---------- owner: manage links ---------- */
  route('GET', '/api/links', ['owner'], async (c) => {
    const now = Date.now(), rows = db.all('SELECT * FROM links WHERE owner_id=? ORDER BY created DESC LIMIT 100', c.user.id);
    return { links: rows.map((l) => shape(l, now)), limits: { docs: MAX_DOCS, active: MAX_ACTIVE } };
  });
  route('POST', '/api/links', ['owner'], async (c) => {
    if (!U.allow('link:' + c.user.id, 30, HOUR)) throw new U.HttpError(429, 'That is a lot of links in an hour. Try again shortly.');
    const b = await c.json(), ctx = D.ctxOf(c.user), now = Date.now();
    const mine = {}; ctx.ws.nodes.forEach((n) => { if (n.type === 'document') mine[n.id] = n; });
    const ids = [...new Set(Array.isArray(b.docIds) ? b.docIds.map(String) : [])];
    if (ids.length > MAX_DOCS) throw U.bad('Share up to ' + MAX_DOCS + ' documents in one link.');
    ids.forEach((id) => { if (!mine[id]) throw U.bad('One of those documents is not in your Vault.'); });
    const withContacts = !!b.withContacts;
    if (!ids.length && !withContacts) throw U.bad('Choose at least one document to share.');
    if (!(b.expiresIn in EXPIRY)) throw U.bad('Choose how long the link should work.');
    let maxViews = null; if (b.maxViews != null && b.maxViews !== '') { maxViews = parseInt(b.maxViews, 10); if (!(maxViews >= 1 && maxViews <= 500)) throw U.bad('Views must be between 1 and 500.'); }
    let pass = null; if (b.passcode) { const p = String(b.passcode); if (p.length < 4 || p.length > 64) throw U.bad('A passcode needs 4 to 64 characters.'); pass = await auth.hashPassword(p); }
    const label = U.clean(b.label, 80) || (ids.length === 1 ? mine[ids[0]].label : ids.length ? ids.length + ' documents' : 'Emergency card');
    const active = db.get('SELECT COUNT(*) AS n FROM links WHERE owner_id=? AND revoked IS NULL AND (expires IS NULL OR expires>?)', c.user.id, now).n;
    if (active >= MAX_ACTIVE) throw new U.HttpError(409, 'You have ' + MAX_ACTIVE + ' active links. Turn some off to make more.');
    const token = U.token(24), id = U.uid('l_', 8), exp = EXPIRY[b.expiresIn] ? now + EXPIRY[b.expiresIn] : null;
    db.run('INSERT INTO links(id,owner_id,token_hash,token_enc,label,note,doc_ids,with_contacts,pass_hash,expires,max_views,allow_download,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, c.user.id, hashToken(token), U.encText(token), label, U.clean(b.note, 300) || null, JSON.stringify(ids), withContacts ? 1 : 0, pass, exp, maxViews, b.allowDownload ? 1 : 0, now);
    D.log(c.user.id, c.user.name, 'link.create', label + ' (' + (b.expiresIn === 'never' ? 'no expiry' : 'expires in ' + b.expiresIn) + (pass ? ', passcode' : '') + ')');
    return { link: shape(db.get('SELECT * FROM links WHERE id=?', id), now) };
  });
  const own = (c) => { const l = db.get('SELECT * FROM links WHERE id=? AND owner_id=?', c.params.id, c.user.id); if (!l) throw new U.HttpError(404, 'That link was not found.'); return l; };
  route('DELETE', '/api/links/:id', ['owner'], async (c) => {
    const l = own(c); if (!l.revoked) { db.run('UPDATE links SET revoked=? WHERE id=?', Date.now(), l.id); D.log(c.user.id, c.user.name, 'link.revoke', l.label); }
    return { link: shape(db.get('SELECT * FROM links WHERE id=?', l.id), Date.now()) };
  });
  route('GET', '/api/links/:id/log', ['owner'], async (c) => {
    const l = own(c); return { log: db.all('SELECT ts, event, ip, ua FROM link_log WHERE link_id=? ORDER BY id DESC LIMIT 60', l.id) };
  });

  /* ---------- the Crisis Link: the emergency card as a page, behind a passcode that is shown once ---------- */
  route('GET', '/api/crisis-link', ['owner'], async (c) => ({ link: crisisOf(c.user) }));
  route('POST', '/api/crisis-link', ['owner'], async (c) => {
    if (!U.allow('crisis:' + c.user.id, 12, HOUR)) throw new U.HttpError(429, 'That is a lot of Crisis Links in an hour. Try again shortly.');
    const b = await c.json(); return createCrisis(c.user, b || {});
  });
  route('DELETE', '/api/crisis-link', ['owner'], async (c) => { const had = revokeCrisis(c.user, false); return { link: null, revoked: had }; });

  /* ---------- public: what the person with the link sees ---------- */
  function find(c) {
    if (!U.allow('lk:' + c.ip, 120, 60000)) throw new U.HttpError(429, 'Too many requests. Wait a moment and try again.');
    const t = String(c.params.token || ''); if (!/^[A-Za-z0-9_-]{20,64}$/.test(t)) throw new U.HttpError(404, 'This link does not exist.');
    const l = db.get('SELECT * FROM links WHERE token_hash=?', hashToken(t));
    if (!l) throw new U.HttpError(404, 'This link does not exist. Check that you copied all of it.');
    return l;
  }
  const ownerOf = (l) => db.get('SELECT id, name, status FROM users WHERE id=?', l.owner_id);
  function gone(l, st) {
    const o = ownerOf(l); return new U.HttpError(410, STATE_TEXT[st], { state: st, ownerName: o ? o.name : '' });
  }
  route('GET', '/api/public/links/:token', 'public', async (c) => {
    const l = find(c), st = status(l, Date.now()), o = ownerOf(l);
    if (!o || o.status !== 'active') throw new U.HttpError(404, 'This link does not exist.');
    if (st !== 'active') throw gone(l, st);
    return { state: 'ok', kind: l.kind || 'share', ownerName: o.name, label: l.label, locked: !!l.pass_hash, expires: l.expires, viewsLeft: l.max_views ? l.max_views - l.views : null };
  });
  route('POST', '/api/public/links/:token/open', 'public', async (c) => {
    const l = find(c), b = await c.json(), now = Date.now(), o = ownerOf(l);
    if (!o || o.status !== 'active') throw new U.HttpError(404, 'This link does not exist.');
    if (!U.allow('lo:' + c.ip + ':' + l.id, 12, 10 * 60000) || !U.allow('lo-all:' + l.id, 60, HOUR)) throw new U.HttpError(429, 'Too many attempts. Wait ten minutes and try again.');
    const st = status(l, now); if (st !== 'active') throw gone(l, st);
    if (l.pass_hash) {
      const ok = b.passcode && await auth.verifyPassword(String(b.passcode).slice(0, 200), l.pass_hash);
      if (!ok) { logEvent(l, c, 'denied'); D.log(l.owner_id, 'Link visitor', 'link.denied', l.label); throw new U.HttpError(403, b.passcode ? 'That passcode is not right.' : 'Enter the passcode the owner gave you.', { needPasscode: true }); }
    }
    /* count the open and re-check the limit in one step, so two people opening a one-time link together cannot both get in */
    const taken = db.tx(() => {
      const fresh = db.get('SELECT * FROM links WHERE id=?', l.id); if (status(fresh, Date.now()) !== 'active') return null;
      db.run('UPDATE links SET views=views+1, last_view=? WHERE id=?', Date.now(), l.id); return db.get('SELECT * FROM links WHERE id=?', l.id);
    });
    if (!taken) throw gone(db.get('SELECT * FROM links WHERE id=?', l.id), status(db.get('SELECT * FROM links WHERE id=?', l.id), Date.now()));
    logEvent(l, c, 'open'); D.log(l.owner_id, 'Link visitor', 'link.open', l.label);
    D.notify(l.owner_id, { kind: 'access', tone: 'info', icon: 'link', title: 'Your link “' + l.label + '” was opened', text: browser(c.req.headers['user-agent']) + ' · ' + maskIp(c.ip) + '. Turn it off any time from Share links.', href: 'links.html', dedupe: 'lk:' + l.id + ':' + Math.floor(now / HOUR) });
    D.push(l.owner_id, 'link', { id: l.id });
    c.res.setCookie(U.cookie(cookieName(l), auth.signJwt({ l: l.id }, SESSION_MIN * 60), { maxAge: SESSION_MIN * 60 }).replace('Path=/;', 'Path=/api/public;'));
    const ctx = D.ctxOf(o), nodes = {}; ctx.ws.nodes.forEach((n) => { nodes[n.id] = n; });
    const docs = [];
    for (const id of D.parse(l.doc_ids, [])) {
      const n = nodes[id]; if (!n || n.type !== 'document') continue;
      const info = await preview.describe(o.id, n, o.name);
      docs.push({ id: n.id, label: n.label, cat: n.cat, catLabel: E.catLabel(n.cat), number: n.number || null, issued: n.issued || null, expires: n.expires || null, kind: info.kind, pages: info.pages, original: !!info.original });
    }
    let contacts = null;
    if (l.with_contacts) contacts = db.all("SELECT name, relation, phone FROM contacts WHERE owner_id=? AND status<>'revoked' AND phone IS NOT NULL AND phone<>'' ORDER BY invited_at LIMIT 8", o.id).map((x) => ({ name: x.name, relation: x.relation, phone: x.phone }));
    return { kind: l.kind || 'share', card: l.kind === 'crisis' ? D.emergencyCard(o) : null, ownerName: o.name, label: l.label, note: l.note || '', docs, contacts, allowDownload: !!l.allow_download, expires: l.expires, viewsLeft: l.max_views ? Math.max(0, l.max_views - taken.views) : null, sessionMinutes: SESSION_MIN };
  });
  /* pages of one shared document: needs the cookie from /open, and the link must still be on */
  function doc(c) {
    const l = find(c), now = Date.now(), st = status(l, now); if (st !== 'active' && st !== 'used') throw gone(l, st);
    if (!viewer(c, l)) throw new U.HttpError(401, 'Open the link again to keep reading.', { needOpen: true });
    if (!D.parse(l.doc_ids, []).includes(c.params.id)) throw new U.HttpError(404, 'That document is not part of this link.');
    const o = ownerOf(l); if (!o || o.status !== 'active') throw new U.HttpError(404, 'This link does not exist.');
    const n = D.ctxOf(o).ws.nodes.find((x) => x.id === c.params.id && x.type === 'document'); if (!n) throw new U.HttpError(404, 'That document is no longer available.');
    return { l, o, n };
  }
  route('GET', '/api/public/links/:token/docs/:id/preview', 'public', async (c) => { const { o, n } = doc(c); const info = await preview.describe(o.id, n, o.name); if (c.q.text === '1') info.text = preview.textOf(o.id, n, o.name).slice(0, 40000); info.original = false; return info; }); /* the page decides about downloads from the link, not from the file */
  route('GET', '/api/public/links/:token/docs/:id/page/:n', 'public', async (c) => { const { o, n } = doc(c); await preview.serve(c, o.id, o.name, n, c.params.n, false); });
  route('GET', '/api/public/links/:token/docs/:id/thumb', 'public', async (c) => { const { o, n } = doc(c); await preview.serve(c, o.id, o.name, n, 1, true); });
  route('GET', '/api/public/links/:token/docs/:id/find', 'public', async (c) => { const { o, n } = doc(c); return preview.find(o.id, n, o.name, c.q.q); });
  route('GET', '/api/public/links/:token/docs/:id/file', 'public', async (c) => {
    const { l, o, n } = doc(c); if (!l.allow_download) throw new U.HttpError(403, 'The owner did not allow downloads for this link.');
    logEvent(l, c, 'download'); D.log(o.id, 'Link visitor', 'link.download', n.label);
    preview.sendOriginal(c, o.id, n.id, n.label, false);
  });
};
module.exports.crisisOf = crisisOf;
module.exports.revokeCrisis = revokeCrisis;
module.exports.createCrisis = createCrisis;
