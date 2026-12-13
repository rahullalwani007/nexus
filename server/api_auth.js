/* Sign-up, sign-in (email and Google), two-factor, password reset, email verification, invitations, profile and sessions. */
'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const auth = require('./auth');
const audit = require('./audit');
const mailer = require('./mailer');
const D = require('./domain');
const seed = require('./seed');
const { route } = require('./router');

const HOME = { owner: 'app/dashboard.html', contact: 'app/shared.html', admin: 'app/admin.html' };
const ROLES = { family: 'Family', doctor: 'Doctor', representative: 'Representative', emergency: 'Emergency only' };

function devLink(r, link) { return !cfg.PROD && r && r.mode === 'outbox' ? link : undefined; }
function maskEmail(e) { const [a, b] = String(e).split('@'); return a.slice(0, 2) + '•••@' + b; }

/* link a signed-in user to the person who invited them */
function acceptInvite(user, raw) {
  const t = auth.peekToken('invite', raw);
  if (!t) return { error: 'This invitation is no longer valid. Ask for a new one.' };
  const c = db.get('SELECT * FROM contacts WHERE id=?', t.payload.contactId);
  if (!c || c.status === 'revoked') return { error: 'This invitation was withdrawn.' };
  if (c.owner_id === user.id) return { error: 'You cannot accept your own invitation.' };
  if (U.normEmail(c.email) !== U.normEmail(user.email)) return { error: 'This invitation was sent to ' + maskEmail(c.email) + '. Sign in with that address.' };
  auth.consumeToken('invite', raw);
  db.run("UPDATE contacts SET user_id=?, status='active', accepted_at=? WHERE id=?", user.id, Date.now(), c.id);
  const owner = db.get('SELECT * FROM users WHERE id=?', c.owner_id);
  D.log(c.owner_id, user.name, 'contact.accept', ROLES[c.role] || c.role);
  D.notify(c.owner_id, { kind: 'invite', tone: 'ok', icon: 'user-check', title: user.name + ' accepted your invitation', text: 'They can now see what you share as ' + (ROLES[c.role] || c.role).toLowerCase() + '.', href: 'contacts.html' });
  D.push(c.owner_id, 'contact', { id: c.id });
  return { ok: true, ownerName: owner ? owner.name : '' };
}

function startSession(c, user, method) {
  auth.createSession(c.res, user.id, c.req, method);
  audit.append('system', user.name, 'auth.login', method);
  if (user.role === 'owner') D.log(user.id, user.name, 'auth.login', method === 'google' ? 'google' : 'web');
}
function sessionReply(c, user, extra) {
  const fresh = db.get('SELECT * FROM users WHERE id=?', user.id);
  return Object.assign({ user: D.publicUser(fresh), next: HOME[fresh.role] }, extra || {});
}
function checkRate(c, key, max, ms, msg) { if (!U.allow(key, max, ms)) throw new U.HttpError(429, msg || 'Too many attempts. Wait a few minutes and try again.'); }
function newUser(o) {
  const id = U.uid('u_', 8);
  db.run('INSERT INTO users(id,email,name,role,pw_hash,google_sub,avatar,email_verified,onboarded,created,last_active) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, o.email, o.name, o.role, o.pw || null, o.sub || null, o.avatar || null, o.verified ? 1 : 0, o.role === 'owner' ? 0 : 1, Date.now(), Date.now());
  const u = db.get('SELECT * FROM users WHERE id=?', id);
  if (u.role === 'owner') D.ensureWs(u);
  audit.append('system', u.name, 'auth.register', u.role + (o.sub ? ' (google)' : ''));
  return u;
}
const roleFor = (email, invited) => (invited ? 'contact' : cfg.BOOTSTRAP_ADMIN_EMAIL && cfg.BOOTSTRAP_ADMIN_EMAIL === email ? 'admin' : 'owner');

module.exports = function register() {
  route('GET', '/api/config', 'public', async () => D.publicConfig());

  route('GET', '/api/auth/me', 'public', async (c) => ({ user: c.user ? D.publicUser(c.user) : null, config: D.publicConfig() }));

  route('GET', '/api/invites/:token', 'public', async (c) => {
    const t = auth.peekToken('invite', c.params.token);
    const ct = t && db.get('SELECT * FROM contacts WHERE id=?', t.payload.contactId);
    if (!ct || ct.status === 'revoked') throw new U.HttpError(404, 'This invitation is no longer valid. Ask for a new one.');
    const owner = db.get('SELECT name FROM users WHERE id=?', ct.owner_id);
    const exists = !!db.get('SELECT 1 AS x FROM users WHERE email=?', ct.email);
    return { ownerName: owner ? owner.name : '', relation: ct.relation, role: ct.role, roleLabel: ROLES[ct.role], email: ct.email, hasAccount: exists };
  });

  route('POST', '/api/auth/register', 'public', async (c) => {
    checkRate(c, 'reg:' + c.ip, 10, 3600000, 'Too many sign-ups from this network. Try again later.');
    const b = await c.json(), name = U.clean(b.name, 80);
    let email = U.normEmail(b.email), invited = null;
    if (name.length < 2) throw U.bad('Enter your full name.');
    if (b.invite) {
      const t = auth.peekToken('invite', b.invite), ct = t && db.get('SELECT * FROM contacts WHERE id=?', t.payload.contactId);
      if (!ct || ct.status === 'revoked') throw U.bad('This invitation is no longer valid. Ask for a new one.');
      invited = ct; email = U.normEmail(ct.email);
    }
    if (!U.EMAIL_RE.test(email)) throw U.bad('Enter a valid email address.');
    const pwErr = auth.passwordProblem(b.password, email, name); if (pwErr) throw U.bad(pwErr);
    if (db.get('SELECT 1 AS x FROM users WHERE email=?', email)) throw new U.HttpError(409, 'An account with this email already exists. Sign in instead.');
    const user = newUser({ email, name, role: roleFor(email, invited), pw: await auth.hashPassword(b.password), verified: !!invited });
    let mail = null;
    if (!invited) { const t = auth.issueToken('verify', user.id, null, 86400000); mail = await mailer.send(mailer.templates.verify(user, t)); mail.link = mailer.templates.verify(user, t).button.url; }
    startSession(c, user, 'password');
    const inv = invited ? acceptInvite(user, b.invite) : null;
    return sessionReply(c, user, { invite: inv, devLink: devLink(mail, mail && mail.link) });
  });

  route('POST', '/api/auth/login', 'public', async (c) => {
    const b = await c.json(), email = U.normEmail(b.email), pw = String(b.password || '');
    checkRate(c, 'login:' + c.ip, 30, 900000); checkRate(c, 'loginE:' + email, 12, 900000);
    if (!email || !pw) throw U.bad('Enter your email and password.');
    const user = db.get('SELECT * FROM users WHERE email=?', email);
    if (user && user.locked_until > Date.now()) throw new U.HttpError(429, 'Too many wrong passwords. Try again in ' + Math.ceil((user.locked_until - Date.now()) / 60000) + ' minutes, or reset your password.');
    const ok = await auth.verifyPassword(pw, user && user.pw_hash);
    if (!ok) {
      if (user) { const f = user.failed + 1; db.run('UPDATE users SET failed=?, locked_until=? WHERE id=?', f >= 8 ? 0 : f, f >= 8 ? Date.now() + 10 * 60000 : 0, user.id); }
      throw new U.HttpError(401, user && !user.pw_hash && user.google_sub ? 'This email signs in with Google. Use the Google button.' : 'The email or password is incorrect.');
    }
    if (user.status !== 'active') throw new U.HttpError(403, 'This account is suspended. Contact an administrator.');
    if (user.demo && !cfg.ALLOW_DEMO) throw new U.HttpError(403, 'Demo accounts are switched off on this server.');
    if (cfg.REQUIRE_VERIFIED_EMAIL && !user.email_verified) throw new U.HttpError(403, 'Confirm your email first. Check your inbox for the link.');
    /* the demo owner shows two-step as on, but a shared demo password must still open the demo without a code */
    if (user.totp_enabled && !user.demo) return { needs2fa: true, ticket: auth.signJwt({ sub: user.id, step: '2fa', invite: b.invite || null }, 300) };
    startSession(c, user, 'password');
    return sessionReply(c, user, { invite: b.invite ? acceptInvite(user, b.invite) : null });
  });

  route('POST', '/api/auth/2fa', 'public', async (c) => {
    const b = await c.json(), t = auth.verifyJwt(b.ticket);
    checkRate(c, '2fa:' + c.ip, 15, 900000);
    if (!t || t.step !== '2fa') throw new U.HttpError(401, 'That sign-in expired. Start again.');
    const user = db.get('SELECT * FROM users WHERE id=?', t.sub);
    if (!user || user.status !== 'active' || !user.totp_enabled) throw new U.HttpError(401, 'That sign-in expired. Start again.');
    const code = String(b.code || '').trim();
    let ok = auth.verifyTotp(user.totp_secret, code);
    if (!ok) { // one-time recovery code
      const hashes = D.parse(user.recovery, []), h = U.sha256(code.toLowerCase());
      if (hashes.includes(h)) { ok = true; db.run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(hashes.filter((x) => x !== h)), user.id); }
    }
    if (!ok) throw new U.HttpError(401, 'That code is not right. Check the time on your phone and try again.');
    startSession(c, user, 'password + 2fa');
    return sessionReply(c, user, { invite: t.invite ? acceptInvite(user, t.invite) : null });
  });

  route('POST', '/api/auth/google', 'public', async (c) => {
    checkRate(c, 'google:' + c.ip, 30, 900000);
    const b = await c.json(), g = await auth.verifyGoogleToken(b.credential);
    let user = db.get('SELECT * FROM users WHERE google_sub=?', g.sub), isNew = false;
    if (!user) {
      const byEmail = db.get('SELECT * FROM users WHERE email=?', g.email);
      if (byEmail) {
        if (byEmail.email_verified) db.run('UPDATE users SET google_sub=?, avatar=COALESCE(avatar,?) WHERE id=?', g.sub, g.picture, byEmail.id);
        else { // an unverified password account on this address could belong to someone else: Google proves ownership, so it takes over
          db.run('UPDATE users SET google_sub=?, avatar=COALESCE(avatar,?), pw_hash=NULL, email_verified=1 WHERE id=?', g.sub, g.picture, byEmail.id); auth.revokeAll(byEmail.id);
        }
        user = db.get('SELECT * FROM users WHERE id=?', byEmail.id);
      } else {
        let invited = null;
        if (b.invite) { const t = auth.peekToken('invite', b.invite); const ct = t && db.get('SELECT * FROM contacts WHERE id=?', t.payload.contactId); if (ct && U.normEmail(ct.email) === g.email) invited = ct; }
        user = newUser({ email: g.email, name: g.name, role: roleFor(g.email, invited), sub: g.sub, avatar: g.picture, verified: true }); isNew = true;
      }
    }
    if (user.status !== 'active') throw new U.HttpError(403, 'This account is suspended. Contact an administrator.');
    startSession(c, user, 'google');
    return sessionReply(c, user, { isNew, invite: b.invite ? acceptInvite(user, b.invite) : null });
  });

  route('POST', '/api/auth/demo', 'public', async (c) => {
    if (!cfg.ALLOW_DEMO) throw new U.HttpError(403, 'Demo accounts are switched off on this server.');
    checkRate(c, 'demo:' + c.ip, 60, 900000);
    const b = await c.json(), id = seed.DEMO_ROLE_USER[b.role];
    if (!id) throw U.bad('Choose owner, contact, doctor or admin.');
    const user = db.get('SELECT * FROM users WHERE id=?', id);
    if (!user || user.status !== 'active') throw new U.HttpError(404, 'That demo account is not available.');
    startSession(c, user, 'demo');
    return sessionReply(c, user);
  });

  route('POST', '/api/auth/logout', 'public', async (c) => {
    if (c.session) { db.run('UPDATE sessions SET revoked=1 WHERE id=?', c.session.id); require('./assistant').forgetSession(c.session.id); } /* the assistant's conversation goes with the sign-in */
    auth.clearSession(c.res); return { ok: true };
  });

  route('POST', '/api/auth/forgot', 'public', async (c) => {
    const b = await c.json(), email = U.normEmail(b.email);
    checkRate(c, 'forgot:' + c.ip, 8, 3600000); checkRate(c, 'forgotE:' + email, 4, 3600000);
    if (!U.EMAIL_RE.test(email)) throw U.bad('Enter a valid email address.');
    const user = db.get('SELECT * FROM users WHERE email=?', email);
    let out = { ok: true };
    if (user && user.status === 'active' && !user.demo) { /* shared demo accounts never get a reset link: anyone could take them over */
      if (user.pw_hash || !user.google_sub) {
        const t = auth.issueToken('reset', user.id, null, 3600000), m = mailer.templates.reset(user, t), r = await mailer.send(m);
        out.devLink = devLink(r, m.button.url);
      } else await mailer.send(mailer.templates.googleOnly(user));
    }
    return out; // same answer whether or not the account exists
  });

  route('POST', '/api/auth/reset', 'public', async (c) => {
    const b = await c.json(); checkRate(c, 'reset:' + c.ip, 20, 3600000);
    const t = auth.peekToken('reset', b.token); if (!t) throw U.bad('This reset link has expired or was already used. Ask for a new one.');
    const user = db.get('SELECT * FROM users WHERE id=?', t.userId); if (!user) throw U.bad('This reset link is no longer valid.');
    if (user.demo) throw new U.HttpError(403, 'This is a shared demo account, so its password cannot be changed.');
    const pwErr = auth.passwordProblem(b.password, user.email, user.name); if (pwErr) throw U.bad(pwErr);
    auth.consumeToken('reset', b.token);
    db.run('UPDATE users SET pw_hash=?, email_verified=1, failed=0, locked_until=0 WHERE id=?', await auth.hashPassword(b.password), user.id);
    auth.revokeAll(user.id); audit.append('system', user.name, 'auth.reset', 'password changed');
    return { ok: true };
  });

  route('GET', '/api/auth/reset/:token', 'public', async (c) => { const t = auth.peekToken('reset', c.params.token); if (!t) throw new U.HttpError(404, 'This reset link has expired or was already used.'); return { ok: true }; });

  route('POST', '/api/auth/verify', 'public', async (c) => {
    const b = await c.json(), t = auth.consumeToken('verify', b.token);
    if (!t) throw U.bad('This confirmation link has expired or was already used.');
    db.run('UPDATE users SET email_verified=1 WHERE id=?', t.userId); return { ok: true };
  });
  route('POST', '/api/auth/resend-verification', 'any', async (c) => {
    checkRate(c, 'resendv:' + c.user.id, 4, 3600000);
    if (c.user.email_verified) return { ok: true, already: true };
    const t = auth.issueToken('verify', c.user.id, null, 86400000), m = mailer.templates.verify(c.user, t), r = await mailer.send(m);
    return { ok: true, devLink: devLink(r, m.button.url) };
  });

  /* ---------- profile ---------- */
  /* the demo accounts are shared by everyone who tries NEXUS, so what could lock others out or change who they are is switched off */
  const noDemo = (u) => { if (u.demo) throw new U.HttpError(403, 'This is a shared demo account, so that is switched off. Create your own account to change it.'); };
  route('PATCH', '/api/me', 'any', async (c) => {
    const b = await c.json(), u = c.user;
    if (b.name != null) { noDemo(u); const n = U.clean(b.name, 80); if (n.length < 2) throw U.bad('Enter your full name.'); db.run('UPDATE users SET name=? WHERE id=?', n, u.id); const ws = D.getWs(u.id); if (ws) { const me = ws.nodes.find((x) => x.id === 'me'); if (me) { me.label = n; D.saveWs(u.id, ws); } } }
    if (b.prefs && typeof b.prefs === 'object') {
      const prefs = D.parse(u.prefs, {});
      Object.keys(b.prefs).slice(0, 40).forEach((k) => { const v = b.prefs[k]; if (/^[a-zA-Z0-9_]{1,40}$/.test(k) && (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string' || v === null)) { if (v === null) delete prefs[k]; else prefs[k] = typeof v === 'string' ? v.slice(0, 200) : v; } });
      db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(prefs), u.id);
    }
    if (b.onboarded === true) db.run('UPDATE users SET onboarded=1 WHERE id=?', u.id);
    return { user: D.publicUser(db.get('SELECT * FROM users WHERE id=?', u.id)) };
  });

  route('POST', '/api/me/password', 'any', async (c) => {
    const b = await c.json(), u = c.user; noDemo(u); checkRate(c, 'pw:' + u.id, 8, 900000);
    if (u.pw_hash && !(await auth.verifyPassword(String(b.current || ''), u.pw_hash))) throw new U.HttpError(400, 'Your current password is not right.');
    const pwErr = auth.passwordProblem(b.password, u.email, u.name); if (pwErr) throw U.bad(pwErr);
    db.run('UPDATE users SET pw_hash=? WHERE id=?', await auth.hashPassword(b.password), u.id);
    auth.revokeAll(u.id, c.session.id); audit.append('system', u.name, 'auth.password', 'changed');
    return { ok: true };
  });

  route('GET', '/api/me/sessions', 'any', async (c) => ({
    sessions: db.all('SELECT * FROM sessions WHERE user_id=? AND revoked=0 AND expires>? ORDER BY last_seen DESC', c.user.id, Date.now()).map((s) => ({ id: s.id, current: s.id === c.session.id, ip: s.ip, ua: s.ua, created: s.created, lastSeen: s.last_seen, method: s.method }))
  }));
  route('DELETE', '/api/me/sessions/:id', 'any', async (c) => {
    if (c.params.id === 'others') { auth.revokeAll(c.user.id, c.session.id); return { ok: true }; }
    db.run('UPDATE sessions SET revoked=1 WHERE id=? AND user_id=?', c.params.id, c.user.id); return { ok: true };
  });

  route('POST', '/api/me/2fa/setup', 'any', async (c) => {
    noDemo(c.user); if (c.user.totp_enabled) throw new U.HttpError(409, 'Two-factor sign-in is already on.');
    const secret = auth.newTotpSecret(); db.run('UPDATE users SET totp_secret=? WHERE id=?', secret, c.user.id);
    return { secret, uri: auth.otpauth(secret, c.user.email) };
  });
  route('POST', '/api/me/2fa/enable', 'any', async (c) => {
    const b = await c.json(), u = c.user; noDemo(u); checkRate(c, '2fae:' + u.id, 10, 900000);
    if (!u.totp_secret) throw U.bad('Start the setup first.');
    if (!auth.verifyTotp(u.totp_secret, b.code)) throw U.bad('That code is not right. Check the time on your phone and try again.');
    const rc = auth.newRecoveryCodes();
    db.run('UPDATE users SET totp_enabled=1, recovery=? WHERE id=?', JSON.stringify(rc.hashes), u.id);
    audit.append('system', u.name, 'auth.2fa', 'enabled'); if (u.role === 'owner') D.log(u.id, u.name, 'auth.2fa', 'enabled');
    return { ok: true, recoveryCodes: rc.codes };
  });
  route('POST', '/api/me/2fa/disable', 'any', async (c) => {
    const b = await c.json(), u = c.user;
    if (u.pw_hash && !(await auth.verifyPassword(String(b.password || ''), u.pw_hash))) throw U.bad('Your password is not right.');
    if (!auth.verifyTotp(u.totp_secret, b.code)) throw U.bad('That code is not right.');
    db.run('UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery=NULL WHERE id=?', u.id);
    audit.append('system', u.name, 'auth.2fa', 'disabled'); if (u.role === 'owner') D.log(u.id, u.name, 'auth.2fa', 'disabled');
    return { ok: true };
  });

  route('GET', '/api/me/export', 'any', async (c) => {
    const u = c.user, out = { exportedAt: new Date().toISOString(), user: D.publicUser(u) };
    if (u.role === 'owner') {
      const ctx = D.ctxOf(u);
      out.workspace = { nodes: ctx.g.nodes, edges: ctx.g.edges, policy: ctx.policy };
      out.contacts = ctx.contacts.map((x) => ({ name: x.name, relation: x.relation, role: x.role, status: x.status, email: x.email, note: x.note, callOrder: x.priority || null, accessEnds: x.until ? new Date(x.until).toISOString() : null }));
      out.letters = require('./letters').exportFor(u.id);
      out.audit = audit.all(u.id); out.files = db.all('SELECT id, filename, mime, size, created FROM docs WHERE owner_id=?', u.id);
    }
    out.notifications = D.notifications(u.id, 200);
    c.res.setHeader('Content-Disposition', 'attachment; filename="nexus-export.json"');
    return out;
  });

  route('DELETE', '/api/me', 'any', async (c) => {
    const b = await c.json(), u = c.user; noDemo(u);
    if (b.confirm !== 'DELETE') throw U.bad('Type DELETE to confirm.');
    if (u.pw_hash && !(await auth.verifyPassword(String(b.password || ''), u.pw_hash))) throw U.bad('Your password is not right.');
    if (u.role === 'admin' && db.get("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").n <= 1) throw new U.HttpError(409, 'You are the only administrator. Make someone else an admin first.');
    db.all('SELECT id FROM docs WHERE owner_id=?', u.id).forEach((d) => D.removeDocFile(u.id, d.id));
    try { fs.rmSync(path.join(cfg.DATA, 'files', u.id), { recursive: true, force: true }); } catch (e) { /* nothing left to remove */ }
    db.run("UPDATE contacts SET status='revoked', user_id=NULL WHERE user_id=?", u.id);
    audit.append('system', u.name, 'user.delete', 'account closed');
    db.run('DELETE FROM audit WHERE chain=?', u.id); db.run('DELETE FROM audit_tamper WHERE chain=?', u.id); db.run('DELETE FROM users WHERE id=?', u.id);
    require('./assistant').forgetUser(u.id); require('./docindex').invalidate(u.id);
    auth.clearSession(c.res); return { ok: true };
  });

  route('POST', '/api/me/reset-demo', ['owner'], async (c) => {
    if (!c.user.demo) throw new U.HttpError(403, 'Only the demo account can be reset. Use "Delete my data" for your own account.');
    /* the second demo owner is her own small workspace, not a copy of Ananya's: resetting her puts her own sample records, rules and letter back */
    require('./assistant').forgetUser(c.user.id); require('./docindex').invalidate(c.user.id); /* a reset starts the conversation and the document index over too */
    if (c.user.id === 'u_priya') { db.setSetting('priyaRev', 0); seed.seedPriya(); return { ok: true }; }
    seed.seedOwner(c.user); seed.seedExtras(c.user); return { ok: true };
  });
};
module.exports.acceptInvite = acceptInvite;
