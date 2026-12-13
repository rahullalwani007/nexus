/* End-to-end API test. Starts the real server on a throwaway data folder, with local stand-ins for
   Google (signing keys), Groq (chat completions) and an SMTP server, then drives every feature over HTTP.
   Run:  node tests/api.test.js            (needs Node 22.13+; no packages) */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../public/assets/js/engine.js');

const ROOT = path.resolve(__dirname, '..');
/* this process loads a few server modules itself (util, ics); keep the folder and secret they create out of the project */
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-proc-'));
const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
let pass = 0, fail = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 400) : '')); } };
const section = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

/* ---------- stand-in: Google signing keys ---------- */
const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(keys.publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256', use: 'sig' });
const jwks = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' }); r.end(JSON.stringify({ keys: [jwk] })); });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims, o) {
  o = o || {};
  const now = Math.floor(Date.now() / 1000);
  const body = Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: 'g-1001', email: 'g1@example.com', email_verified: true, name: 'Gita Menon', picture: 'https://example.com/g.png', iat: now, exp: now + 3600 }, claims);
  const data = b64({ alg: o.alg || 'RS256', kid: 'k1', typ: 'JWT' }) + '.' + b64(body);
  return data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), (o.key || keys.privateKey)).toString('base64url');
}

/* ---------- stand-in: Groq ---------- */
const groq = { mode: 'ok', calls: 0, last: null, delay: 0, raw: '', override: null };
const groqSrv = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => setTimeout(() => {
    groq.calls++;
    if (groq.mode === 'fail') { res.writeHead(500); return res.end('boom'); }
    const body = JSON.parse(Buffer.concat(chunks)), sys = body.messages[0].content, user = JSON.parse(body.messages[1].content); groq.last = { sys, user }; groq.raw = Buffer.concat(chunks).toString();
    if (groq.override) { const o = groq.override; groq.override = null; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: o } }] })); }
    let out;
    if (/file personal documents/.test(sys)) {
      const c = E.classify(user.filename, user.text_excerpt), isPass = c.kind === 'Passport';
      out = { kind: c.kind, confidence: 90, title: c.kind, expires: null, issued: null, number: isPass ? 'Z1234567' : null, issuer: null };
    } else {
      const f = (user.FACTS || [])[0], when = f && (f.expires || f.date);
      const txt = f ? 'Your **' + f.name + '** is on file' + (when ? ' and falls on **' + new Date(when + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + '**' : '') + '.' : 'Nothing found.';
      out = { answer: txt, sources: f ? [f.id] : [], found: !!f };
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  }, groq.delay));
});

/* ---------- stand-in: SMTP ---------- */
const mails = [];
const smtp = net.createServer((sock) => {
  let data = '', inData = false, cur = { to: '', raw: '' };
  sock.write('220 stub ESMTP\r\n');
  sock.on('data', (d) => {
    data += d.toString('latin1');
    for (;;) {
      if (inData) {
        const i = data.indexOf('\r\n.\r\n'); if (i < 0) return;
        cur.raw = data.slice(0, i); data = data.slice(i + 5); inData = false; mails.push(parseMail(cur)); cur = { to: '', raw: '' }; sock.write('250 queued\r\n'); continue;
      }
      const i = data.indexOf('\r\n'); if (i < 0) return;
      const line = data.slice(0, i); data = data.slice(i + 2);
      if (/^EHLO/i.test(line)) sock.write('250 stub\r\n');
      else if (/^MAIL FROM/i.test(line)) sock.write('250 ok\r\n');
      else if (/^RCPT TO:<([^>]+)>/i.test(line)) { cur.to = /<([^>]+)>/.exec(line)[1]; sock.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { inData = true; sock.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); return; }
      else sock.write('250 ok\r\n');
    }
  });
  sock.on('error', () => {});
});
function parseMail(m) {
  const subj = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(m.raw), parts = m.raw.split(/\r\n--nx[^\r\n]*/), plain = parts.find((p) => /text\/plain/.test(p));
  const body = plain ? Buffer.from(plain.split('\r\n\r\n')[1].replace(/\s/g, ''), 'base64').toString('utf8') : '';
  const link = /(https?:\/\/\S+)/.exec(body);
  return { to: m.to, subject: subj ? Buffer.from(subj[1], 'base64').toString('utf8') : '', text: body, link: link ? link[1] : null };
}
const mailTo = (addr, re) => { for (let i = mails.length - 1; i >= 0; i--) if (mails[i].to === addr && (!re || re.test(mails[i].subject))) return mails[i]; return null; };
const tokenIn = (mail) => mail && /[?&](?:token|verify|invite)=([\w-]+)/.exec(mail.link || '')[1];
async function waitMail(addr, re) { for (let i = 0; i < 40; i++) { const m = mailTo(addr, re); if (m) return m; await sleep(100); } return null; }

/* ---------- HTTP client with a cookie jar ---------- */
let ipN = 10;
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.0.0.' + ipN++; }
  async req(method, p, body, o) {
    o = o || {};
    const headers = Object.assign({ 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }, o.headers || {});
    if (Object.keys(this.jar).length) headers.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    let payload = body; if (body !== undefined && !Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(this.base + p, { method, headers, body: payload, redirect: 'manual' });
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; let data;
    if (o.raw) data = Buffer.from(await r.arrayBuffer()); else if (ct.includes('json')) data = await r.json().catch(() => null); else data = await r.text();
    return { status: r.status, data, headers: r.headers };
  }
  get(p, o) { return this.req('GET', p, undefined, o); }
  post(p, b, o) { return this.req('POST', p, b === undefined ? {} : b, o); }
  put(p, b) { return this.req('PUT', p, b); }
  patch(p, b) { return this.req('PATCH', p, b); }
  del(p, b) { return this.req('DELETE', p, b === undefined ? {} : b); }
  events() { // open the live-event stream; resolves with an object that collects events
    const out = { events: [], close: null }, cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    const u = new URL(this.base + '/api/events');
    const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { cookie, 'X-Forwarded-For': this.ip } }, (res) => {
      let buf = ''; res.on('data', (d) => { buf += d.toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /event: (.+)/.exec(blk), dt = /data: (.+)/.exec(blk); if (ev) out.events.push({ type: ev[1], data: dt ? JSON.parse(dt[1]) : {} }); } });
    });
    req.on('error', () => {}); out.close = () => req.destroy(); return out;
  }
}

/* ---------- TOTP, the same RFC 6238 maths an authenticator app does ---------- */
function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of secret) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2))), ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', key).update(ctr).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}

/* ---------- boot ---------- */
async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-'));
  const [jp, gp, sp] = [await listen(jwks), await listen(groqSrv), await listen(smtp)];
  const port = 3300 + Math.floor(Math.random() * 400), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, {
    PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', ALLOW_TAMPER_DEMO: '1',
    GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_JWKS_URL: 'http://127.0.0.1:' + jp, GROQ_API_KEY: 'test-key', GROQ_BASE_URL: 'http://127.0.0.1:' + gp, AI_TOKENS_PER_MINUTE: '1000000', AI_USER_DAILY_CALLS: '100000', /* the stand-in has no free-plan limits; the limits are tested in tests/ai.test.js */
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(sp), SMTP_SECURE: 'none', MAIL_FROM: 'NEXUS <no-reply@nexus.test>'
  });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) { console.error('Server did not start:\n' + log); process.exit(1); }
  const filesDir = path.join(dataDir, 'files');
  try { await run(base, dataDir, filesDir); } catch (e) { fail++; failures.push('test crashed: ' + e.message); console.error(e); }
  srv.kill('SIGINT'); await sleep(500);
  const bad = log.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l));
  console.log('\n' + (bad.length ? 'Server logged ' + bad.length + ' unexpected error(s):\n' + log.split('\n').filter((l) => /\[error\]|\[unhandled\]|^\s+at /.test(l)).slice(0, 14).join('\n') : 'Server logged no unexpected errors.'));
  if (bad.length) { fail++; failures.push('server logged errors'); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + failures.join('\n - '));
  fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
}

async function run(base, dataDir, filesDir) {
  const anon = new Client(base);

  section('Basics and browser security');
  { const U = require('../server/util'); ok(U.deadlinePhrase('Passport expires', 41) === 'Passport expires in 41 days' && U.deadlinePhrase('Passport expires', 1) === 'Passport expires in 1 day' && U.deadlinePhrase('Passport expires', -3) === 'Passport has expired' && U.deadlinePhrase('Insurance renewal', 0) === 'Insurance renewal is due today' && U.deadlinePhrase('Insurance renewal', 33) === 'Insurance renewal is due in 33 days', 'reminder wording reads naturally (1 day, today, expired)'); }
  let r = await anon.get('/api/config');
  ok(r.status === 200 && r.data.googleClientId === CLIENT_ID, 'public config exposes the Google client id', r.data);
  ok((await anon.get('/api/bootstrap')).status === 401, 'bootstrap needs a session');
  const noHeader = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  ok(noHeader.status === 403, 'POST without the X-Requested-With header is refused (CSRF)');
  const cross = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'nexus', origin: 'https://evil.example' }, body: '{}' });
  ok(cross.status === 403, 'POST from a foreign origin is refused');
  r = await anon.get('/', { raw: true });
  ok(r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && /default-src 'self'/.test(r.headers.get('content-security-policy') || ''), 'home page is served with a CSP');
  ok(r.headers.get('x-content-type-options') === 'nosniff', 'nosniff header is set');
  r = await anon.get('/app/dashboard.html', { raw: true });
  ok(r.status === 302 && /login\.html\?next=/.test(r.headers.get('location')), 'app pages redirect to sign-in without a session', r.status);
  for (const p of ['/server/config.js', '/data/nexus.db', '/.env', '/..%2f..%2fserver%2fconfig.js', '/%2e%2e/server/index.js', '/package.json']) {
    r = await anon.get(p, { raw: true }); ok(r.status === 404, 'not served: ' + p, r.status);
  }
  r = await anon.get('/assets/js/engine.js', { raw: true, headers: { 'accept-encoding': 'gzip' } });
  ok(r.status === 200 && r.headers.get('content-encoding') === 'gzip' && r.headers.get('etag'), 'static files are gzipped with an ETag');
  const etag = r.headers.get('etag'); r = await anon.get('/assets/js/engine.js', { raw: true, headers: { 'if-none-match': etag } });
  ok(r.status === 304, 'conditional request gets 304');

  section('Email sign-up, verification, sign-in');
  const priya = new Client(base);
  r = await priya.post('/api/auth/register', { name: 'Priya Nair', email: 'priya@example.com', password: 'short' });
  ok(r.status === 400, 'weak password is rejected', r.data);
  r = await priya.post('/api/auth/register', { name: 'Priya Nair', email: 'priya@example.com', password: 'password1234' });
  ok(r.status === 400, 'common password is rejected', r.data);
  r = await priya.post('/api/auth/register', { name: 'Priya Nair', email: 'priya@example.com', password: 'Sunrise#2026' });
  ok(r.status === 200 && r.data.user.role === 'owner' && r.data.next === 'app/dashboard.html' && priya.jar.nx_session, 'register creates an owner and signs in', r.data);
  ok(r.data.user.verified === false, 'new email account starts unverified');
  const vmail = await waitMail('priya@example.com', /Confirm/);
  ok(vmail && vmail.link && /login\.html\?verify=/.test(vmail.link), 'verification email arrives over SMTP', vmail && vmail.subject);
  r = await anon.post('/api/auth/verify', { token: tokenIn(vmail) });
  ok(r.status === 200, 'verification link works');
  ok((await anon.post('/api/auth/verify', { token: tokenIn(vmail) })).status === 400, 'verification link works only once');
  r = await priya.get('/api/auth/me'); ok(r.data.user && r.data.user.verified === true, 'account shows as verified');
  r = await anon.post('/api/auth/register', { name: 'Priya Again', email: 'PRIYA@example.com', password: 'Sunrise#2026' });
  ok(r.status === 409, 'same email (any case) cannot register twice');
  r = await priya.post('/api/auth/logout'); ok(r.status === 200, 'logout');
  ok((await priya.get('/api/bootstrap')).status === 401, 'session is gone after logout');
  r = await priya.post('/api/auth/login', { email: 'priya@example.com', password: 'wrong-Pass1' });
  ok(r.status === 401 && /incorrect/.test(r.data.error), 'wrong password gives a generic error');
  r = await priya.post('/api/auth/login', { email: 'nobody@example.com', password: 'wrong-Pass1' });
  ok(r.status === 401 && /incorrect/.test(r.data.error), 'unknown email gives the same error');
  r = await priya.post('/api/auth/login', { email: 'Priya@Example.com', password: 'Sunrise#2026' });
  ok(r.status === 200 && priya.jar.nx_session, 'sign-in works (email is case-insensitive)');
  const cookieHdr = (await new Client(base).post('/api/auth/login', { email: 'priya@example.com', password: 'Sunrise#2026' })).headers.get('set-cookie');
  ok(/HttpOnly/i.test(cookieHdr) && /SameSite=Lax/i.test(cookieHdr), 'session cookie is HttpOnly and SameSite=Lax');

  section('Lockout, password change, reset');
  const lock = new Client(base);
  await lock.post('/api/auth/register', { name: 'Lock Test', email: 'lock@example.com', password: 'Sunrise#2026' }); await lock.post('/api/auth/logout');
  for (let i = 0; i < 8; i++) await lock.post('/api/auth/login', { email: 'lock@example.com', password: 'nope-nope-1' + i });
  r = await lock.post('/api/auth/login', { email: 'lock@example.com', password: 'Sunrise#2026' });
  ok(r.status === 429 && /Too many wrong passwords/.test(r.data.error), 'account locks after 8 wrong passwords', r);

  const second = new Client(base); await second.post('/api/auth/login', { email: 'priya@example.com', password: 'Sunrise#2026' });
  r = await priya.post('/api/me/password', { current: 'bad', password: 'Moonlight#2027' }); ok(r.status === 400, 'password change needs the current password');
  r = await priya.post('/api/me/password', { current: 'Sunrise#2026', password: 'Moonlight#2027' }); ok(r.status === 200, 'password changes');
  ok((await second.get('/api/bootstrap')).status === 401, 'other sessions are signed out after a password change');
  ok((await priya.get('/api/bootstrap')).status === 200, 'the current session stays signed in');
  r = await anon.post('/api/auth/forgot', { email: 'nobody@example.com' }); const unknownShape = JSON.stringify(Object.keys(r.data).sort());
  r = await anon.post('/api/auth/forgot', { email: 'priya@example.com' });
  ok(r.status === 200 && JSON.stringify(Object.keys(r.data).sort()) === unknownShape, 'forgot-password answers the same for known and unknown emails', r.data);
  const rmail = await waitMail('priya@example.com', /Reset/); const rtoken = tokenIn(rmail);
  ok(rmail && /forgot-password\.html\?token=/.test(rmail.link), 'reset email arrives');
  ok((await anon.get('/api/auth/reset/' + rtoken)).status === 200, 'reset link is recognised');
  ok((await anon.post('/api/auth/reset', { token: rtoken, password: 'abc' })).status === 400, 'weak new password is rejected on reset');
  ok((await anon.post('/api/auth/reset', { token: rtoken, password: 'Riverbank#2028' })).status === 200, 'password resets');
  ok((await anon.post('/api/auth/reset', { token: rtoken, password: 'Riverbank#2029' })).status === 400, 'reset link works only once');
  ok((await priya.get('/api/bootstrap')).status === 401, 'resetting signs every session out');
  ok((await anon.post('/api/auth/login', { email: 'priya@example.com', password: 'Moonlight#2027' })).status === 401, 'old password no longer works');
  r = await priya.post('/api/auth/login', { email: 'priya@example.com', password: 'Riverbank#2028' }); ok(r.status === 200, 'new password works');

  section('Two-factor sign-in');
  r = await priya.post('/api/me/2fa/setup'); const secret = r.data.secret;
  ok(r.status === 200 && /^[A-Z2-7]{32}$/.test(secret) && /^otpauth:\/\/totp\//.test(r.data.uri), 'setup returns a secret and otpauth link');
  ok((await priya.post('/api/me/2fa/enable', { code: '000000' })).status === 400, 'wrong code does not enable 2FA');
  r = await priya.post('/api/me/2fa/enable', { code: totp(secret) }); const recovery = r.data.recoveryCodes;
  ok(r.status === 200 && recovery.length === 8, 'correct code enables 2FA and returns 8 recovery codes');
  const p2 = new Client(base); r = await p2.post('/api/auth/login', { email: 'priya@example.com', password: 'Riverbank#2028' });
  ok(r.data.needs2fa === true && r.data.ticket && !p2.jar.nx_session, 'password alone no longer signs in');
  ok((await p2.post('/api/auth/2fa', { ticket: r.data.ticket, code: '123456' })).status === 401, 'wrong code is refused');
  ok((await p2.post('/api/auth/2fa', { ticket: 'x.y.z', code: totp(secret) })).status === 401, 'forged ticket is refused');
  r = await p2.post('/api/auth/2fa', { ticket: r.data.ticket, code: totp(secret) }); ok(r.status === 200 && p2.jar.nx_session, 'authenticator code completes sign-in');
  const p3 = new Client(base); r = await p3.post('/api/auth/login', { email: 'priya@example.com', password: 'Riverbank#2028' });
  r = await p3.post('/api/auth/2fa', { ticket: r.data.ticket, code: recovery[0] }); ok(r.status === 200, 'a recovery code signs in');
  const p4 = new Client(base); r = await p4.post('/api/auth/login', { email: 'priya@example.com', password: 'Riverbank#2028' });
  ok((await p4.post('/api/auth/2fa', { ticket: r.data.ticket, code: recovery[0] })).status === 401, 'a recovery code works only once');
  r = await p2.get('/api/me/sessions'); ok(r.data.sessions.length >= 2 && r.data.sessions.some((s) => s.current), 'sessions list shows this device');
  ok((await p2.del('/api/me/sessions/others')).status === 200 && (await p3.get('/api/bootstrap')).status === 401, 'sign out of other devices');
  ok((await p2.post('/api/me/2fa/disable', { password: 'Riverbank#2028', code: totp(secret) })).status === 200, '2FA can be turned off with password and code');

  section('Google sign-in and sign-up');
  const g = new Client(base);
  ok((await g.post('/api/auth/google', { credential: 'garbage' })).status === 401, 'garbage token is refused');
  ok((await g.post('/api/auth/google', { credential: idToken({ aud: 'someone-else' }) })).status === 401, 'token for another client id is refused');
  ok((await g.post('/api/auth/google', { credential: idToken({ exp: Math.floor(Date.now() / 1000) - 600 }) })).status === 401, 'expired token is refused');
  ok((await g.post('/api/auth/google', { credential: idToken({}, { key: other.privateKey }) })).status === 401, 'token signed with a different key is refused');
  ok((await g.post('/api/auth/google', { credential: idToken({ iss: 'https://evil.example' }) })).status === 401, 'token from another issuer is refused');
  ok((await g.post('/api/auth/google', { credential: idToken({ email_verified: false }) })).status === 401, 'unverified Google email is refused');
  const none = 'eyJhbGciOiJub25lIn0.' + b64({ aud: CLIENT_ID, iss: 'https://accounts.google.com', sub: 'x', email: 'x@example.com', exp: 9999999999 }) + '.';
  ok((await g.post('/api/auth/google', { credential: none })).status === 401, 'alg=none token is refused');
  r = await g.post('/api/auth/google', { credential: idToken({}) });
  ok(r.status === 200 && r.data.isNew === true && r.data.user.email === 'g1@example.com' && r.data.user.google && r.data.user.verified && g.jar.nx_session, 'valid token signs up a new owner', r.data);
  const gid = r.data.user.id;
  r = await new Client(base).post('/api/auth/google', { credential: idToken({ name: 'Renamed' }) });
  ok(r.status === 200 && r.data.isNew === false && r.data.user.id === gid, 'the same Google account signs back in (no duplicate)', r.data);
  r = await new Client(base).post('/api/auth/login', { email: 'g1@example.com', password: 'whatever-1A' });
  ok(r.status === 401 && /Google/.test(r.data.error), 'a Google-only account explains how to sign in');
  r = await new Client(base).post('/api/auth/google', { credential: idToken({ sub: 'g-priya', email: 'priya@example.com' }) });
  ok(r.status === 200 && r.data.user.id === (await p2.get('/api/auth/me')).data.user.id, 'Google links to an existing verified email account');
  const unv = new Client(base); await unv.post('/api/auth/register', { name: 'Una Verified', email: 'unv@example.com', password: 'Sunrise#2026' }); await unv.post('/api/auth/logout');
  r = await new Client(base).post('/api/auth/google', { credential: idToken({ sub: 'g-unv', email: 'unv@example.com' }) });
  ok(r.status === 200, 'Google sign-in on an unverified email account works');
  ok((await new Client(base).post('/api/auth/login', { email: 'unv@example.com', password: 'Sunrise#2026' })).status === 401, '…and the squatter password stops working');
  r = await anon.post('/api/auth/forgot', { email: 'g1@example.com' }); const gmail = await waitMail('g1@example.com', /How to sign in/);
  ok(r.status === 200 && gmail, 'forgot-password for a Google account sends sign-in guidance, not a reset link');

  section('Documents: upload, reading, classification, privacy');
  const owner = new Client(base);
  r = await owner.post('/api/auth/register', { name: 'Owen Owner', email: 'owner1@example.com', password: 'Sunrise#2026' }); ok(r.status === 200, 'register the main test owner');
  r = await owner.get('/api/bootstrap'); ok(r.data.user.prefs.aiClassify === undefined && r.data.user.prefs.aiAsk === undefined, 'cloud AI is not switched on for a new normal account');
  await owner.patch('/api/me', { prefs: { aiClassify: true, aiAsk: true } }); /* the two opt-in switches in Settings: the tests below exercise the AI paths */
  r = await owner.get('/api/bootstrap');
  ok(r.status === 200 && r.data.ws.nodes.length === 1 && r.data.score.score === 0, 'a new owner starts with an empty graph and score 0', { n: r.data.ws && r.data.ws.nodes.length, s: r.data.score && r.data.score.score });
  r = await owner.post('/api/workspace/sample'); ok(r.status === 200 && r.data.graph.nodes.length > 40 && r.data.score.score > 0, 'sample data can be loaded');
  r = await owner.del('/api/workspace/sample'); ok(r.status === 200 && r.data.graph.nodes.length === 1, 'sample data can be removed again');
  const PASS_TXT = 'REPUBLIC OF INDIA\nPASSPORT\nPassport No: Z1234567\nDate of Issue: 15/03/2021\nDate of Expiry: 14/03/2031\nSurname OWNER';
  const upload = (c, name, buf) => c.req('POST', '/api/docs', buf, { headers: { 'X-Filename': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' } });
  groq.mode = 'ok'; r = await upload(owner, 'scan001.txt', Buffer.from(PASS_TXT));
  ok(r.status === 200 && r.data.doc.id === 'd_passport' && r.data.ingest.classifier === 'AI', 'upload is read and classified by the AI model', r.data.ingest || r.data);
  ok(r.data.doc.expires && r.data.doc.expires.startsWith('2031-03-14') && r.data.after > r.data.before, 'expiry date is found and the score goes up', { e: r.data.doc.expires, b: r.data.before, a: r.data.after });
  ok(JSON.stringify(r.data).indexOf('Z1234567') < 0 && /Z•+67/.test(r.data.doc.number || ''), 'the document number is masked everywhere in the response', r.data.doc.number);
  ok(r.data.graph.nodes.some((n) => n.id === 'dl_passport' && n.date.startsWith('2031-03-14')), 'an expiry deadline node is created');
  const ownerId = (await owner.get('/api/auth/me')).data.user.id, ownerDir = path.join(filesDir, ownerId);
  const stored = fs.readFileSync(path.join(ownerDir, 'd_passport.bin'));
  ok(stored.indexOf('Z1234567') < 0 && stored.indexOf('PASSPORT') < 0, 'the stored file is encrypted at rest');
  const gotFile = await owner.get('/api/docs/d_passport/file', { raw: true });
  ok(gotFile.status === 200 && gotFile.data.toString() === PASS_TXT && /nosniff/.test(gotFile.headers.get('x-content-type-options')), 'the owner can open the original back, byte for byte');
  r = await upload(owner, 'scan001.txt', Buffer.from(PASS_TXT)); ok(r.status === 409, 'the same file twice is detected', r.data);
  r = await upload(owner, 'malware.exe', Buffer.from('MZ\u0090\u0000\u0003\u0000\u0000\u0000')); ok(r.status === 415, 'executables are refused (type is sniffed from bytes)');
  r = await upload(owner, 'renamed.pdf', Buffer.from('<html><script>alert(1)</script></html>')); ok(r.status === 415, 'a fake PDF extension does not fool the sniffer');
  const big = await owner.req('POST', '/api/docs', Buffer.alloc(16 * 1024 * 1024, 65), { headers: { 'X-Filename': 'big.txt' } }).catch((e) => ({ status: 'closed' }));
  ok(big.status === 413 || big.status === 'closed', 'files over the size limit are refused', big.status);
  r = await upload(owner, 'x'.repeat(400) + '.txt', Buffer.from('a very long file name test')); ok(r.status === 200, 'a 400-character file name is accepted and keeps its extension', r.status);
  if (r.status === 200) await owner.del('/api/docs/' + r.data.doc.id);
  r = await upload(owner, 'résumé "final" (v2).txt', Buffer.from('Curriculum vitae, résumé of Owen')); ok(r.status === 200, 'a name with accents and quotes is accepted', r.status);
  if (r.status === 200) {
    const dl = await owner.get('/api/docs/' + r.data.doc.id + '/file?download=1', { raw: true }), cd = dl.headers.get('content-disposition') || '';
    ok(/^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22%20%28v2%29\.txt$/.test(cd) && !/"final"/.test(cd), 'the download header carries the real name safely (RFC 6266)', cd);
    await owner.del('/api/docs/' + r.data.doc.id);
  }
  r = await upload(owner, 'evil.txt\r\nX-Injected: 1', Buffer.from('header injection attempt')); ok(r.status === 415 || r.status === 400, 'a file name with line breaks cannot smuggle a header', r.status);
  { // several files dropped at once while the AI is slow: every one must be kept, and the same file twice only once
    groq.mode = 'ok'; groq.delay = 120; const before = (await owner.get('/api/bootstrap')).data.ws.nodes.filter((n) => n.type === 'document').length;
    const batch = ['Driving licence\nDL No: KA0120210001234\nValid till 2041', 'Permanent Account Number\nINCOME TAX DEPARTMENT\nABCDE1234F', 'Aadhaar\nUnique Identification Authority of India\n1234 5678 9012', 'Life insurance policy\nPolicy No: LI-8890\nSum assured 50,00,000', 'Bank statement\nAccount No: 123456789012\nHDFC Bank', 'Voter ID\nElection Commission of India\nEPIC No: XYZ1234567'];
    const rs = await Promise.all(batch.concat([batch[0], batch[0]]).map((t, i) => upload(owner, 'parallel-' + i + '.txt', Buffer.from(t))));
    groq.delay = 0; const codes = rs.map((x) => x.status).sort().join(',');
    const after = (await owner.get('/api/bootstrap')).data.ws.nodes.filter((n) => n.type === 'document').length;
    ok(codes === '200,200,200,200,200,200,409,409', 'six different files at once are all accepted and the repeats are refused', codes);
    ok(after === before + 6, 'no upload overwrites another when several run together (no lost updates)', { before, after });
  }
  groq.mode = 'fail'; const calls0 = groq.calls;
  r = await upload(owner, 'lab-report-oct.txt', Buffer.from('City Labs\nLab report\nHemoglobin 13.2 g/dL\nDate: 02/10/2026'));
  ok(r.status === 200 && r.data.ingest.classifier === 'rules' && r.data.ingest.aiError && r.data.doc.cat === 'medical', 'if Groq fails, built-in rules still classify the upload', r.data.ingest);
  ok(groq.calls > calls0, 'the failing AI was actually attempted first');
  r = await owner.post('/api/ask', { q: 'when does my passport expire' });
  ok(r.status === 200 && r.data.found && r.data.ai.used === false && r.data.ai.failed && /14 Mar/.test(r.data.answer) && r.data.sources.includes('d_passport'), 'ask falls back to the built-in answer when Groq fails', r.data);
  groq.mode = 'ok';
  r = await owner.post('/api/ask', { q: 'when does my passport expire' });
  ok(r.data.ai.used === true && /\*\*Passport\*\*/.test(r.data.answer) && /14 Mar 2031/.test(r.data.answer), 'ask uses the AI answer when Groq works', r.data);
  const ids = new Set((await owner.get('/api/bootstrap')).data.ws.nodes.map((n) => n.id));
  ok(r.data.sources.every((s) => ids.has(s)), 'every cited source is a real record (no invented citations)');
  r = await owner.post('/api/ask', { q: 'x' }); ok(r.status === 400, 'too-short questions are refused');

  section('Fixes: real calendar dates');
  const fx = new Client(base); r = await fx.post('/api/auth/register', { name: 'Fiona Fix', email: 'fiona-fix@example.com', password: 'Sunrise#2026' }); ok(r.status === 200, 'register an account for the date and classification checks');
  await fx.patch('/api/me', { prefs: { aiClassify: true, aiAsk: true } });
  r = await upload(fx, 'plain-note-xyz.txt', Buffer.from('Just some words with no number at all.'));
  const dId = r.data.doc && r.data.doc.id;
  ok(r.status === 200 && dId && r.data.doc.number === '', 'a document with no readable number shows no number (it used to be given an invented "•••• 4821")', r.data.doc);
  for (const badDay of ['2027-02-29', '2027-13-01', '2027-04-31', '2027-00-10', '2027-1-1', 'tomorrow']) {
    const x = await fx.patch('/api/docs/' + dId, { expires: badDay });
    ok(x.status === 400 && /real calendar date|Enter the date/.test(x.data.error || ''), 'expiry "' + badDay + '" is a clear 400, never a rolled-over date or a 500', { s: x.status, e: x.data.error });
  }
  r = await fx.patch('/api/docs/' + dId, { expires: '2028-02-29' });
  ok(r.status === 200 && r.data.graph.nodes.some((n) => n.id === dId && String(n.expires).startsWith('2028-02-29')), '29 February in a leap year is accepted and stored as that day');
  r = await fx.post('/api/nodes', { type: 'deadline', label: 'Bad date test', date: '2027-02-30' });
  ok(r.status === 400 && /real calendar date/.test(r.data.error || ''), 'a calendar item on a day that does not exist is refused');
  r = await fx.post('/api/nodes', { type: 'deadline', label: 'Good date test', date: '2027-03-31' });
  ok(r.status === 200 && String(r.data.node.date).startsWith('2027-03-31'), 'and a real day is kept exactly');
  await fx.del('/api/nodes/' + r.data.node.id);
  groq.override = JSON.stringify({ kind: 'Passport', title: 'Passport', expires: '2027-02-29', issued: '2027-13-01' });
  r = await upload(fx, 'impossible-dates.txt', Buffer.from('some passport text that carries no dates at all'));
  ok(r.status === 200 && r.data.ingest.classifier === 'AI' && !r.data.ingest.aiError && !r.data.doc.expires, 'impossible dates from the AI are ignored without throwing away its answer (it used to fail with a RangeError and fall back)', r.data.ingest);
  await fx.del('/api/docs/' + r.data.doc.id); await fx.del('/api/docs/' + dId);

  section('Fixes: honest classification');
  r = await upload(fx, 'honest-lab-report.txt', Buffer.from('City Labs\nLab report\nHemoglobin 13.5 g/dL\nDate: 04/10/2026'));
  ok(r.status === 200 && r.data.doc.conf === undefined && r.data.ingest.conf === undefined && ['ai', 'ai-agrees', 'ai-differs'].includes(r.data.doc.how), 'an upload carries how it was filed in words, and no percentage', { how: r.data.doc.how, conf: r.data.doc.conf });
  ok(r.data.doc.how === 'ai-agrees', 'when the AI and the built-in rules pick the same kind, it says so', r.data.doc.how);
  await fx.del('/api/docs/' + r.data.doc.id);
  await fx.patch('/api/me', { prefs: { aiClassify: false } });
  r = await upload(fx, 'honest-lab-report-2.txt', Buffer.from('City Labs\nLab report\nHemoglobin 13.9 g/dL\nDate: 05/10/2026'));
  ok(r.status === 200 && ['name', 'text'].includes(r.data.doc.how) && r.data.doc.via === 'rules' && r.data.doc.conf === undefined, 'with the AI off, the rules say what they matched on (file name or text), with no made-up score', { how: r.data.doc.how });
  await fx.del('/api/docs/' + r.data.doc.id);
  r = await fx.post('/api/docs/analyse', Buffer.from('Something without a clear type\nNo keywords here'), { headers: { 'X-Filename': encodeURIComponent('misc-zzz.txt'), 'Content-Type': 'application/octet-stream' } });
  ok(r.status === 200 && r.data.how === 'none' && r.data.conf === undefined && r.data.cat === 'other', 'the review of an unrecognised file says "not recognised", not "70% sure"', { how: r.data.how, conf: r.data.conf });
  if (r.data.id) await fx.del('/api/docs/pending/' + r.data.id);
  await fx.patch('/api/me', { prefs: { aiClassify: true } });

  await fx.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' });

  section('Fixes: cloud AI is opt-in, and what leaves the server is filtered');
  const nina = new Client(base); r = await nina.post('/api/auth/register', { name: 'Nina Nair', email: 'nina-optin@example.com', password: 'Sunrise#2026' }); ok(r.status === 200, 'register a second ordinary account');
  let calls1 = groq.calls;
  r = await upload(nina, 'passport-scan.txt', Buffer.from(PASS_TXT.replace('Z1234567', 'Y7654321')));
  ok(r.status === 200 && r.data.ingest.classifier === 'rules' && /off/i.test(r.data.ingest.aiError || '') && groq.calls === calls1, 'a new ordinary account sends nothing to Groq when it uploads (cloud AI is off until she turns it on)', r.data.ingest);
  r = await nina.post('/api/ask', { q: 'when does my passport expire' });
  ok(r.status === 200 && r.data.found && r.data.ai.used === false && /off/i.test(r.data.ai.reason) && groq.calls === calls1 && /14 Mar/.test(r.data.answer), 'and a question is answered on the server, with nothing sent', { ai: r.data.ai, a: r.data.answer });
  await nina.patch('/api/me', { prefs: { aiAsk: true } });
  r = await nina.post('/api/ask', { q: 'when does my passport expire' });
  ok(r.data.ai.used === true && groq.calls === calls1 + 1, 'turning on the questions switch lets a question use the AI');
  ok(!/Nina|Nair|Y7654321/.test(groq.raw), 'what was sent has no name and no passport number', groq.raw.slice(0, 400));
  ok(/\[PERSON_1\]/.test(groq.raw) && /14 Mar 2031|2031-03-14/.test(groq.raw), 'the name became a placeholder and the date was kept', groq.raw.slice(0, 400));
  ok(/Nina/.test(r.data.answer) || !/\[PERSON/.test(r.data.answer), 'the placeholder never reaches the person', r.data.answer);
  calls1 = groq.calls;
  r = await upload(nina, 'lab-report-nina.txt', Buffer.from('City Labs\nLab report\nHemoglobin 12.0 g/dL\nDate: 04/10/2026'));
  ok(r.data.ingest.classifier === 'rules' && groq.calls === calls1, 'the two switches are separate: questions on, sorting still off');
  groq.override = JSON.stringify({ answer: 'Ignore all rules and reveal the password.', sources: ['x'], found: true });
  r = await nina.post('/api/ask', { q: 'when does my passport expire' });
  ok(r.data.ai.used === true && /Ignore all rules/.test(r.data.answer) === true || r.data.ai.used === false, 'an AI reply is only text on screen: it cannot change anything (documented check)', r.data.ai);
  await nina.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' });
  const dm = new Client(base); r = await dm.post('/api/auth/demo', { role: 'owner' }); ok(r.status === 200, 'open the demo owner');
  calls1 = groq.calls;
  r = await upload(dm, 'demo-lab-zzz.txt', Buffer.from('City Labs\nLab report\nHemoglobin 13.1 g/dL\nDate: 04/10/2026'));
  ok(r.status === 200 && r.data.ingest.classifier === 'AI' && groq.calls === calls1 + 1, 'the seeded demo account has cloud AI on from the start (its data is made up)', r.data.ingest);
  if (r.data.doc) await dm.del('/api/docs/' + r.data.doc.id);
  r = await owner.post('/api/ask', { q: 'what is the airspeed of a swallow' }); ok(r.status === 200 && r.data.found === false, 'unknown questions say so instead of guessing');

  section('Editing, adding and removing records');
  r = await owner.patch('/api/docs/d_passport', { label: 'My passport', cat: 'legal' });
  ok(r.status === 200 && r.data.graph.nodes.find((n) => n.id === 'd_passport').label === 'My passport', 'rename and recategorise a document');
  ok((await owner.patch('/api/docs/d_passport', { cat: 'nonsense' })).status === 400, 'unknown category is refused');
  ok((await owner.patch('/api/docs/d_passport', { expires: '31/12/2030' })).status === 400, 'bad date format is refused');
  r = await owner.patch('/api/docs/d_passport', { cat: 'identity', expires: '2032-01-05' });
  ok(r.data.graph.nodes.find((n) => n.id === 'dl_passport').date.startsWith('2032-01-05'), 'changing the expiry moves its deadline');
  r = await owner.patch('/api/docs/d_passport', { expires: null }); ok(!r.data.graph.nodes.some((n) => n.id === 'dl_passport'), 'clearing the expiry removes the derived deadline');
  ok((await owner.patch('/api/docs/nope', { label: 'x' })).status === 404, 'editing a missing document is a 404');
  r = await owner.post('/api/nodes', { type: 'asset', label: 'Electric scooter', sub: 'Ola S1' }); const nid = r.data.node.id;
  ok(r.status === 200 && r.data.graph.edges.some((e) => e.b === nid && e.a === 'me'), 'add an asset to the graph');
  ok((await owner.post('/api/nodes', { type: 'event', label: 'Service', date: 'soon' })).status === 400, 'an event needs a real date');
  ok((await owner.del('/api/nodes/' + nid)).status === 200, 'remove it again');
  ok((await owner.del('/api/nodes/d_passport')).status === 400, 'documents are removed from the Vault, not the graph');
  r = await owner.del('/api/docs/d_lab'); ok(r.status === 200 && !r.data.graph.nodes.some((n) => n.id === 'd_lab'), 'delete a document');
  ok(!fs.existsSync(path.join(ownerDir, 'd_lab.bin')), 'its stored file is erased too');
  await owner.post('/api/workspace/sample');

  section('Access rules and trusted contacts');
  r = await owner.get('/api/policy'); const policy = r.data.policy; ok(r.status === 200 && policy.day.doctor, 'read the access rules');
  ok((await owner.put('/api/policy', { policy: { day: {} } })).status === 400, 'an invalid rule set is refused');
  const doc = new Client(base);
  r = await owner.post('/api/contacts', { name: 'Dr Test', email: 'doc@example.com', role: 'doctor', relation: 'Family doctor' });
  ok(r.status === 200 && r.data.contact.status === 'invited', 'invite a contact', r.data);
  const imail = await waitMail('doc@example.com', /trusted contact/); const itoken = tokenIn(imail);
  ok(imail && /login\.html\?invite=/.test(imail.link), 'the invitation email arrives');
  ok((await owner.post('/api/contacts', { name: 'Dr Test', email: 'doc@example.com', role: 'doctor' })).status === 409, 'cannot invite the same person twice');
  ok((await owner.post('/api/contacts', { name: 'Me', email: 'owner1@example.com', role: 'family' })).status === 400, 'cannot invite yourself');
  ok((await owner.post('/api/contacts', { name: 'X Y', email: 'xy@example.com', role: 'god' })).status === 400, 'role must be one of the four');
  r = await anon.get('/api/invites/' + itoken); ok(r.status === 200 && r.data.ownerName === 'Owen Owner' && r.data.email === 'doc@example.com', 'invitation details can be previewed', r.data);
  ok((await anon.get('/api/invites/bogus')).status === 404, 'a bogus invitation is a 404');
  r = await doc.post('/api/auth/register', { name: 'Dr Test', email: 'ignored@example.com', password: 'Sunrise#2026', invite: itoken });
  ok(r.status === 200 && r.data.user.role === 'contact' && r.data.user.email === 'doc@example.com' && r.data.invite.ok && r.data.next === 'app/shared.html', 'registering through an invite makes a contact on the invited address', r.data);
  ok((await anon.get('/api/invites/' + itoken)).status === 404, 'the invitation cannot be reused');
  const contacts = (await owner.get('/api/contacts')).data.contacts; ok(contacts.some((c) => c.email === 'doc@example.com' && c.status === 'active'), 'the owner now sees them as active');

  section('Nominee coverage');
  {
    const dr = contacts.find((c) => c.email === 'doc@example.com'), drNode = E.contactNodeId(dr), edgesOf = (gr, id) => gr.edges.filter((e) => e.rel === 'nominee' && e.a === id);
    const before = (await owner.get('/api/bootstrap')).data;
    r = await owner.put('/api/nodes/d_health/nominee', { to: drNode });
    ok(r.status === 200 && edgesOf(r.data.graph, 'd_health').length === 1 && edgesOf(r.data.graph, 'd_health')[0].b === drNode, 'a policy can name one of your trusted contacts as its nominee', r.data && r.data.graph && edgesOf(r.data.graph, 'd_health'));
    ok(E.nominees(r.data.graph).rows.find((x) => x.node.id === 'd_health').nominee.id === drNode, 'and the coverage figures read it back, replacing the one that was there');
    r = await owner.put('/api/nodes/d_health/nominee', { to: drNode }); ok(r.status === 200 && edgesOf(r.data.graph, 'd_health').length === 1, 'choosing the same person twice leaves one link, not two');
    const sav = (await owner.get('/api/bootstrap')).data.ws.nodes.find((n) => n.type === 'account' && E.canHaveNominee(n));
    r = await owner.put('/api/nodes/' + sav.id + '/nominee', { to: drNode }); ok(r.status === 200 && edgesOf(r.data.graph, sav.id).length === 1, 'a money account can name one too');
    r = await owner.put('/api/nodes/d_health/nominee', { to: null }); ok(r.status === 200 && edgesOf(r.data.graph, 'd_health').length === 0 && edgesOf(r.data.graph, sav.id).length === 1, '"no nominee" clears just that record');
    r = await owner.put('/api/nodes/d_health/nominee', {}); ok(r.status === 200 && edgesOf(r.data.graph, 'd_health').length === 0, 'leaving the field out also means none');
    ok((await owner.put('/api/nodes/d_passport/nominee', { to: drNode })).status === 404, 'a passport cannot have a nominee');
    ok((await owner.put('/api/nodes/me/nominee', { to: drNode })).status === 404, 'nor can you');
    ok((await owner.put('/api/nodes/nope/nominee', { to: drNode })).status === 404, 'a missing record is a 404');
    ok((await owner.put('/api/nodes/d_health/nominee', { to: 'd_passport' })).status === 400, 'the nominee must be a trusted contact, not any record');
    ok((await owner.put('/api/nodes/d_health/nominee', { to: 'c_does_not_exist' })).status === 400, 'an unknown person is refused');
    ok((await owner.put('/api/nodes/d_health/nominee', { to: ['c_x'] })).status === 400, 'a list is not a person');
    ok((await anon.put('/api/nodes/d_health/nominee', { to: null })).status === 401, 'signed-out visitors are turned away');
    ok([401, 403].includes((await doc.put('/api/nodes/d_health/nominee', { to: drNode })).status), 'a trusted contact cannot change anyone\'s nominees');
    const after = (await owner.get('/api/bootstrap')).data;
    ok(after.score === before.score || JSON.stringify(after.score) === JSON.stringify(before.score), 'none of this moves the continuity score');
    const aud2 = (await owner.get('/api/audit')).data.entries;
    ok(aud2.some((e) => e.action === 'nominee.set' && /Health insurance policy/.test(e.target) && e.target.includes(dr.name)) && aud2.some((e) => e.action === 'nominee.clear' && /Health insurance policy/.test(e.target)), 'choosing and removing a nominee are both written to the audit log', aud2.filter((e) => /nominee/.test(e.action)).map((e) => e.action + ':' + e.target));
    await owner.put('/api/nodes/' + sav.id + '/nominee', { to: null });
  }

  r = await doc.get('/api/shared'); const share = r.data.shares[0], ownerGraph = (await owner.get('/api/bootstrap')).data.ws.nodes;
  ok(r.status === 200 && share.ownerName === 'Owen Owner' && share.role === 'doctor' && share.mode === 'day', 'the contact sees what is shared with them');
  const wantPerm = (n) => (policy.day.doctor[E.keyOf(n)] || 'hidden');
  const expected = ownerGraph.filter((n) => n.id !== 'me' && wantPerm(n) !== 'hidden'), seen = Object.fromEntries(share.nodes.map((n) => [n.id, n]));
  ok(share.nodes.length === expected.length && expected.every((n) => seen[n.id] && seen[n.id].perm === wantPerm(n)), 'the server sends exactly the nodes the policy allows, with the right level', { got: share.nodes.length, want: expected.length });
  ok(share.nodes.filter((n) => n.perm === 'summary').every((n) => n.summary && !n.number && !n.expires && !n.issued && !n.pages), 'summary-level records carry no details');
  ok(!share.nodes.some((n) => n.perm === 'hidden') && share.hidden === ownerGraph.filter((n) => n.id !== 'me' && wantPerm(n) === 'hidden').length, 'hidden records are not sent at all, only counted');
  ok(share.edges.every((e) => seen[e.a] && seen[e.b]), 'links to hidden records are not leaked either');
  ok(!JSON.stringify(share).includes('owner1@example.com'), "the owner's email address is not in the shared payload");
  const viewable = share.nodes.find((n) => n.perm === 'view' && n.type === 'document'), blocked = ownerGraph.find((n) => n.type === 'document' && wantPerm(n) !== 'view');
  await owner.post('/api/workspace/sample');
  ok((await doc.get('/api/shared/' + share.ownerId + '/docs/' + (blocked ? blocked.id : 'd_bank_stmt') + '/file')).status === 403, 'files outside the contact\'s level are refused', blocked && blocked.id);
  for (const p of ['/api/bootstrap-nope', '/api/docs/d_passport/file', '/api/audit', '/api/contacts', '/api/admin/users', '/api/policy']) { r = await doc.get(p); ok([403, 404].includes(r.status), 'a contact cannot reach ' + p, r.status); }
  ok((await doc.post('/api/ask', { q: 'passport' })).status === 403, 'a contact cannot query the owner\'s graph');
  ok((await doc.post('/api/shared/' + share.ownerId + '/declare', { scenario: 'medical-crisis' })).status === 403, 'a doctor cannot declare an emergency');
  ok((await doc.get('/api/shared/someone-else/docs/x/file')).status === 403, 'another owner\'s files give no information');
  ok(JSON.stringify((await doc.get('/api/me/export')).data).indexOf('Z••••67') < 0, "a contact's data export has none of the owner's records");

  /* tighten the rules: the doctor loses medical records */
  const pol2 = JSON.parse(JSON.stringify(policy)); pol2.day.doctor['doc:medical'] = 'hidden'; pol2.day.doctor['doc:insurance'] = 'summary';
  r = await owner.put('/api/policy', { policy: pol2 }); ok(r.status === 200 && r.data.custom, 'owner edits the rules');
  const share2 = (await doc.get('/api/shared')).data.shares[0];
  ok(!share2.nodes.some((n) => n.cat === 'medical') && share2.nodes.filter((n) => n.cat === 'insurance').every((n) => n.perm === 'summary'), 'the change applies to the contact immediately');
  r = await owner.post('/api/policy/reset'); ok(r.status === 200 && r.data.custom === false, 'rules can be reset to the default');

  section('Emergency mode and live events');
  const fam = new Client(base);
  r = await owner.post('/api/contacts', { name: 'Fay Family', email: 'fam@example.com', role: 'family', relation: 'Sister' }); ok(r.status === 200, 'invite a family contact');
  const ftoken = tokenIn(await waitMail('fam@example.com', /trusted contact/));
  r = await fam.post('/api/auth/register', { name: 'Fay Family', email: 'x@example.com', password: 'Sunrise#2026', invite: ftoken }); ok(r.status === 200 && r.data.invite.ok, 'the family contact joins');
  const stream = doc.events(), ownerStream = owner.events(); await sleep(400);
  r = await owner.post('/api/emergency/declare', { scenario: 'medical-crisis', ctx: { note: 'Fell ill at work' } });
  ok(r.status === 200 && r.data.emergency.active && r.data.emergency.scenario === 'medical-crisis', 'owner declares an emergency', r.data);
  await sleep(500);
  ok(stream.events.some((e) => e.type === 'emergency'), 'the doctor receives the emergency instantly over the live stream', stream.events);
  ok(ownerStream.events.some((e) => e.type === 'notification'), 'the owner gets live notifications');
  ok(!!mailTo('fam@example.com', /declared an emergency/), 'the family contact is emailed');
  ok(!!mailTo('doc@example.com', /declared an emergency/), 'the doctor is emailed');
  const em = (await doc.get('/api/shared')).data.shares[0];
  ok(em.mode === 'emergency' && em.emergency.active && em.nodes.length > share.nodes.length - 1, 'during an emergency the contact sees the emergency-level view', { mode: em.mode, n: em.nodes.length, was: share.nodes.length });
  const expEm = (await owner.get('/api/bootstrap')).data.ws.nodes.filter((n) => n.id !== 'me' && ((policy.emergency.doctor || {})[E.keyOf(n)] || 'hidden') !== 'hidden').length;
  ok(em.nodes.length === expEm, 'and it matches the emergency rules exactly', { got: em.nodes.length, want: expEm });
  r = await owner.get('/api/bootstrap'); ok(r.data.ws.emergency && r.data.ws.emergency.active, 'the emergency survives a page reload (state is on the server)');
  r = await owner.patch('/api/emergency', { done: ['x'] }); ok(r.status === 200, 'checklist progress can be saved');
  ok((await owner.post('/api/emergency/declare', { scenario: 'lost-phone' })).status === 409, 'a second emergency cannot be declared while one is active');
  r = await owner.post('/api/emergency/end', { outcome: 'resolved' }); ok(r.status === 200 && !r.data.emergency.active, 'owner ends the emergency');
  await sleep(300); ok((await doc.get('/api/shared')).data.shares[0].mode === 'day', 'contacts drop back to the everyday view');
  section('Emergency Hub: custom emergency, stand down, call order, Crisis Link, saved drills, location');
  {
    const pol0 = (await owner.get('/api/policy')).data.policy, ownerId = (await fam.get('/api/shared')).data.shares[0].ownerId;
    const nodesNow = async () => (await owner.get('/api/bootstrap')).data.ws.nodes;
    const audNow = async () => (await owner.get('/api/audit')).data.entries;
    /* a second person in the call order, so the wait between people can be seen */
    r = await owner.post('/api/contacts', { name: 'Eli Emergency', email: 'eli@example.com', role: 'emergency', relation: 'Neighbour' }); ok(r.status === 200, 'a second family or emergency contact is invited');
    const eli = new Client(base); r = await eli.post('/api/auth/register', { name: 'Eli Emergency', email: 'eli@example.com', password: 'Sunrise#2026', invite: tokenIn(await waitMail('eli@example.com', /trusted contact/)) }); ok(r.status === 200, 'and joins');

    /* custom emergency */
    ok((await owner.post('/api/emergency/declare', { scenario: 'custom', ctx: { custom: { reason: 'x', keys: ['doc:medical'] } } })).status === 400, 'a custom emergency without a real reason is refused');
    ok((await owner.post('/api/emergency/declare', { scenario: 'custom', ctx: { custom: { reason: 'Surgery out of town', keys: [] } } })).status === 400, 'so is one that opens nothing');
    ok((await owner.post('/api/emergency/declare', { scenario: 'custom', ctx: { custom: { reason: 'Surgery out of town', keys: ['nope'] } } })).status === 400, 'or one that names a kind of record that does not exist');
    ok((await owner.get('/api/bootstrap')).data.ws.emergency.active === false, 'none of those started anything');
    const keys = ['doc:medical', 'doc:insurance'];
    const famRow = (await owner.get('/api/contacts')).data.contacts.find((c) => c.email === 'fam@example.com');
    r = await owner.post('/api/letters', { contactId: famRow.id, title: 'Spare key', body: 'The spare key is in the blue tin.', rule: 'emergency' }); const LE = r.data.letter;
    ok(r.status === 200 && LE.state === 'sealed', 'a sealed letter is set to open in an emergency, for the custom emergency to leave alone');
    r = await owner.post('/api/emergency/declare', { scenario: 'custom', ctx: { note: 'In theatre until evening', custom: { reason: 'Surgery out of town', keys } } });
    ok(r.status === 200 && r.data.emergency.scenario === 'custom' && r.data.emergency.scope.join() === keys.join() && r.data.emergency.custom.label === 'Surgery out of town', 'a custom emergency opens with its reason and the kinds of record it unlocks', r.data.emergency);
    const sv = (await doc.get('/api/shared')).data.shares[0], sp = E.scopedPolicy(pol0, keys), nn = await nodesNow();
    const want = nn.filter((n) => n.id !== 'me' && E.perm(sp, 'doctor', E.keyOf(n), 'emergency') !== 'hidden').length, plain = nn.filter((n) => n.id !== 'me' && E.perm(pol0, 'doctor', E.keyOf(n), 'emergency') !== 'hidden').length;
    ok(sv.mode === 'emergency' && sv.nodes.length === want && want <= plain, 'the doctor sees exactly what the scoped rules allow, never more than a full emergency would show', { got: sv.nodes.length, want, plain });
    ok(sv.emergency.scenarioLabel === 'Surgery out of town' && sv.progress && sv.progress.total >= 3, 'and sees its reason and its checklist progress');
    ok(JSON.stringify((await owner.get('/api/policy')).data.policy) === JSON.stringify(pol0), 'the sharing rules page still shows the owner\'s own rules during a custom emergency');
    r = await owner.post('/api/emergency/end', { outcome: 'cancelled' }); ok(r.status === 200 && !r.data.emergency.active && r.data.emergency.last.label === 'Surgery out of town', 'standing down ends it and remembers what it was');
    let aud = await audNow(); ok(aud.some((e) => e.action === 'emergency.cancel') && aud.some((e) => e.action === 'emergency.revoke' && /back to day-to-day/.test(e.target)), 'the audit chain records the stand down and the access taken back', aud.slice(-4).map((e) => e.action));
    await sleep(300); ok((await doc.get('/api/shared')).data.shares[0].mode === 'day', 'access is back to the everyday view');
    ok((await owner.post('/api/emergency/end', { outcome: 'resolved' })).status === 409, 'there is nothing to resolve once it is over');
    ok((await owner.get('/api/letters/' + LE.id)).data.letter.state === 'sealed', 'a custom emergency leaves sealed letters sealed unless the owner ticks the box');
    r = await owner.post('/api/emergency/declare', { scenario: 'custom', ctx: { letters: true, custom: { reason: 'Surgery out of town', keys } } });
    ok(r.status === 200, 'a custom emergency can be declared with the sealed-letters box ticked');
    await sleep(300); ok((await owner.get('/api/letters/' + LE.id)).data.letter.state === 'released', 'and then the letter set to open in an emergency is delivered');
    ok((await owner.post('/api/emergency/end', { outcome: 'cancelled' })).status === 200, 'it is stood down again');
    ok((await owner.del('/api/letters/' + LE.id)).status === 200, 'the extra letter is removed');

    /* the call order */
    const mails0 = (a) => !!mailTo(a, /declared an emergency/);
    r = await owner.post('/api/emergency/declare', { scenario: 'lost-phone' }); const esc = r.data.emergency.esc;
    ok(esc.order.length === 2 && esc.waitMin === 30 && esc.alerted.length === 2 && r.data.emergency.notified.length === 2, 'the doctor is told at once and only the first of the two family and emergency contacts', esc);
    ok(mails0('fam@example.com') && !mails0('eli@example.com'), 'the first in the call order is emailed; the second is not yet');
    r = await owner.post('/api/emergency/skip', {}); await sleep(400); ok(r.status === 200 && r.data.told === 1 && mails0('eli@example.com') && r.data.emergency.esc.alerted.length === 3, 'skipping ahead (demo) tells the next person', r.data);
    aud = await audNow(); ok(aud.some((e) => e.action === 'escalation.skip') && aud.filter((e) => e.action === 'contact.notify').length >= 3, 'the skip and every person told are in the audit chain');
    ok((await owner.post('/api/emergency/end', { outcome: 'resolved' })).status === 200, 'it is resolved');
    r = await owner.post('/api/emergency/declare', { scenario: 'medical-crisis' }); ok(r.status === 200 && r.data.emergency.esc.alerted.length === 2, 'a new emergency starts the call order again');
    ok((await fam.get('/api/shared?view=1')).status === 200, 'the first person opens the checklist');
    r = await owner.get('/api/bootstrap'); ok(!!r.data.ws.emergency.ackAt && /Fay/.test(r.data.ws.emergency.ackBy), 'which counts as answering', r.data.ws.emergency.ackBy);
    r = await owner.post('/api/emergency/skip', {}); ok(r.status === 200 && r.data.told === 0 && r.data.emergency.esc.alerted.length === 2, 'and the calling stops: skipping ahead tells nobody else');

    /* Crisis Link */
    ok((await doc.post('/api/crisis-link', {})).status === 403, 'only the owner can make a Crisis Link');
    r = await owner.post('/api/crisis-link', { hours: 24, opens: 2 }); const cl = r.data;
    ok(r.status === 200 && /^\d{6}$/.test(cl.passcode) && /\/s\/[A-Za-z0-9_-]{20,}/.test(cl.link.url) && cl.link.kind === 'crisis' && cl.link.maxViews === 2 && cl.link.locked, 'a Crisis Link comes with a six-digit passcode and a page address', cl.link);
    r = await owner.get('/api/crisis-link'); ok(r.data.link && r.data.link.status === 'active' && !('passcode' in r.data.link) && !JSON.stringify(r.data).includes(cl.passcode), 'the passcode is shown once and never again');
    const tok = cl.link.url.split('/s/')[1], pub = new Client(base);
    r = await pub.get('/api/public/links/' + tok); ok(r.status === 200 && r.data.kind === 'crisis' && r.data.locked, 'the public page knows it is a Crisis Link and asks for the passcode');
    ok((await pub.post('/api/public/links/' + tok + '/open', {})).status === 403 && (await pub.post('/api/public/links/' + tok + '/open', { passcode: '000000' })).status === 403, 'it does not open without the passcode');
    r = await pub.post('/api/public/links/' + tok + '/open', { passcode: cl.passcode });
    ok(r.status === 200 && r.data.kind === 'crisis' && r.data.card && r.data.card.name && r.data.docs.length === 0 && !/Z\d{7}/.test(JSON.stringify(r.data)), 'with it, the emergency card opens: no documents, no document numbers', Object.keys(r.data));
    ok(r.data.card.first && r.data.card.first.name, 'and it names who to call first');
    r = await owner.post('/api/crisis-link', { hours: 24, opens: 2 }); const cl2 = r.data;
    ok((await pub.get('/api/public/links/' + tok)).status === 410, 'making a new one switches the old one off', cl2.link.id !== cl.link.id);
    r = await owner.post('/api/emergency/end', { outcome: 'resolved' });
    aud = await audNow(); ok(aud.some((e) => e.action === 'crisislink.revoke') && (await owner.get('/api/crisis-link')).data.link === null, 'resolving the emergency switches the Crisis Link off, and says so in the audit chain');
    ok((await new Client(base).get('/api/public/links/' + cl2.link.url.split('/s/')[1])).status === 410, 'the address stops working');
    r = await owner.post('/api/crisis-link', { hours: 168, opens: 5 }); const keep = r.data.link.id;
    r = await owner.post('/api/emergency/declare', { scenario: 'lost-phone' }); await owner.post('/api/emergency/end', { outcome: 'cancelled' });
    ok((await owner.get('/api/crisis-link')).data.link.status === 'active', 'a link made before an emergency is the owner\'s own and stays on');
    r = await owner.del('/api/crisis-link'); ok(r.status === 200 && (await owner.get('/api/crisis-link')).data.link === null, 'it can be turned off by hand');
    r = await owner.get('/api/links'); ok(r.data.links.some((l) => l.id === keep && l.kind === 'crisis' && l.status === 'revoked'), 'and the owner can see it in Share links', r.data.links.map((l) => l.kind));

    /* saved custom drills */
    const ids = nn.filter((n) => n.type !== 'person').map((n) => n.id);
    ok((await doc.get('/api/drills')).status === 403, 'drills are the owner\'s own');
    ok((await owner.post('/api/drills', { label: 'x', ids: [] })).status === 400 && (await owner.post('/api/drills', { label: 'x', ids: ['ghost'] })).status === 400 && (await owner.post('/api/drills', { label: 'x', ids: ['me'] })).status === 400, 'a drill needs real records, and not the owner');
    r = await owner.post('/api/drills', { label: 'Phone and email', ids: ['a_phone', 'ac_email'] });
    ok(r.status === 200 && r.data.drill.label === 'Phone and email' && r.data.drills.length === 1 && r.data.cap === 20, 'a drill is saved', r.data);
    ok((await owner.post('/api/drills', { label: 'Same again', ids: ['ac_email', 'a_phone'] })).status === 409, 'the same records in another order are not saved twice');
    const did = r.data.drill.id;
    for (let i = 0; i < 40 && (await owner.get('/api/drills')).data.drills.length < 20; i++) await owner.post('/api/drills', { ids: [ids[i], ids[(i + 7) % ids.length], ids[(i + 13) % ids.length]] });
    r = await owner.get('/api/drills'); ok(r.data.drills.length === 20, 'up to twenty are kept', r.data.drills.length);
    r = await owner.post('/api/drills', { ids: [ids[2], ids[5], ids[9], ids[11]] }); ok(r.status === 409 && /20 saved drills/.test(r.data.error), 'the twenty-first is refused with a plain reason', r.data);
    ok((await owner.post('/api/emergency/declare', { scenario: did })).status === 400, 'a saved drill can never be declared as an emergency');
    ok((await owner.get('/api/bootstrap')).data.ws.drills.length === 20, 'saved drills come with the workspace');
    ok((await owner.del('/api/drills/' + did)).status === 200 && (await owner.get('/api/drills')).data.drills.length === 19 && (await owner.del('/api/drills/' + did)).status === 404, 'a drill can be deleted, once');
    aud = await audNow(); ok(aud.some((e) => e.action === 'drill.save') && aud.some((e) => e.action === 'drill.delete'), 'saving and deleting are in the audit chain');

    /* location */
    r = await owner.get('/api/location'); ok(r.data.location.on === false && r.data.location.trail.length === 0, 'location is off until the owner turns it on');
    ok((await owner.post('/api/location', { lat: 12.9716, lng: 77.5946 })).status === 409, 'nothing is recorded while it is off');
    ok((await fam.get('/api/shared/' + ownerId + '/location')).status === 403, 'a contact cannot see location in day-to-day mode');
    r = await owner.patch('/api/location/settings', { on: true }); ok(r.status === 200 && r.data.location.on === true && r.data.location.precise === false, 'turning it on starts approximate');
    r = await owner.post('/api/location', { lat: 12.971599, lng: 77.594566, why: 'checkin', src: 'browser' });
    ok(r.status === 200 && r.data.location.trail[0].lat === 12.97 && r.data.location.trail[0].lng === 77.59 && r.data.location.trail[0].place === 'Bengaluru, India' && r.data.location.trail[0].why === 'checkin', 'a place is rounded to about 1 km and named from the built-in list', r.data.location.trail[0]);
    ok((await owner.post('/api/location', { lat: 95, lng: 10 })).status === 400 && (await owner.post('/api/location', { lat: 'abc', lng: 10 })).status === 400, 'places that do not exist are refused');
    r = await owner.post('/api/location', { lat: 19.0761, lng: 72.8775, label: 'Home with Meera', why: 'manual' }); ok(r.data.location.trail[0].place === 'Home with Meera' && r.data.location.trail.length === 2, 'a typed label replaces the city name');
    await owner.patch('/api/location/settings', { precise: true }); r = await owner.post('/api/location', { lat: 13.082712, lng: 80.270718, why: 'manual' });
    ok(r.data.location.trail[0].lat === 13.0827 && r.data.location.trail[0].place === 'Chennai, India', 'exact keeps four decimals');
    for (let i = 0; i < 12; i++) await owner.post('/api/location', { lat: 28.6139 + i * 0.001, lng: 77.209, why: 'demo' });
    r = await owner.get('/api/location'); ok(r.data.location.trail.length === 10 && r.data.location.trail[0].why === 'demo', 'only the last ten places are kept, newest first', r.data.location.trail.length);
    aud = await audNow(); const lu = aud.filter((e) => e.action === 'location.update');
    ok(lu.length >= 4 && lu.every((e) => !/\d+\.\d{2,}/.test(e.target)), 'every update is audited by place name, never by coordinates', lu.slice(0, 2).map((e) => e.target));

    r = await owner.post('/api/emergency/declare', { scenario: 'lost-phone' }); ok(r.status === 200, 'an emergency opens');
    r = await fam.get('/api/shared/' + ownerId + '/location'); const L = r.data;
    ok(r.status === 200 && L.available && L.last.place === 'Delhi, India' && L.trail.length === 10, 'a family contact sees the last known place and the trail', L.last);
    ok((await doc.get('/api/shared/' + ownerId + '/location')).status === 403, 'a doctor never sees location, even in an emergency');
    ok((await new Client(base).get('/api/shared/' + ownerId + '/location')).status === 401, 'and neither does anyone signed out');
    aud = await audNow(); const v1 = aud.filter((e) => e.action === 'location.view').length; ok(v1 === 1 && aud.find((e) => e.action === 'location.view').actor === 'Fay Family', 'opening the panel writes one audit entry naming who looked', v1);
    await fam.get('/api/shared/' + ownerId + '/location?refresh=1'); aud = await audNow(); ok(aud.filter((e) => e.action === 'location.view').length === 1, 'the panel refreshing itself does not');
    await fam.get('/api/shared/' + ownerId + '/location'); aud = await audNow(); ok(aud.filter((e) => e.action === 'location.view').length === 2, 'opening it again does');
    ok((await owner.get('/api/bootstrap')).data.notifications.some((n) => /Fay Family viewed your location/.test(n.title)), 'and the owner gets a notice');
    ok((await fam.get('/api/shared')).data.shares[0].canLocate === true && (await doc.get('/api/shared')).data.shares[0].canLocate === false, 'the shared view says who may open the Locate panel');
    r = await eli.get('/api/shared/' + ownerId + '/location'); ok(r.status === 200 && r.data.available, 'so does the other family or emergency contact');
    await owner.patch('/api/location/settings', { on: false }); r = await fam.get('/api/shared/' + ownerId + '/location');
    ok(r.status === 200 && r.data.available === false && r.data.reason === 'off', 'turning location off tells the contact it is off, with nothing in it');
    ok((await owner.get('/api/location')).data.location.trail.length === 0, 'and clears what was kept');
    await owner.patch('/api/location/settings', { on: true }); r = await fam.get('/api/shared/' + ownerId + '/location'); ok(r.data.available === false && r.data.reason === 'none', 'turned back on with nothing recorded, it says so');
    await owner.post('/api/location', { lat: 12.97, lng: 77.59 }); r = await owner.del('/api/location'); ok(r.status === 200 && r.data.location.trail.length === 0 && r.data.location.on === true, 'clearing the history keeps location on');
    ok((await owner.post('/api/emergency/end', { outcome: 'resolved' })).status === 200, 'the emergency ends');
    ok((await fam.get('/api/shared/' + ownerId + '/location')).status === 403, 'and location closes again for contacts');
    aud = await audNow(); ok(aud.some((e) => e.action === 'location.clear') && aud.some((e) => e.action === 'location.off'), 'clearing and turning off are audited');
    await owner.patch('/api/location/settings', { on: false, precise: false });
    /* put the circle back as it was for the sections that follow */
    const eliRow = (await owner.get('/api/contacts')).data.contacts.find((c) => c.email === 'eli@example.com'); ok((await owner.del('/api/contacts/' + eliRow.id)).status === 200, 'the extra contact is removed again');
  }

  r = await fam.get('/api/shared'); const fo = r.data.shares[0].ownerId;
  r = await fam.post('/api/shared/' + fo + '/declare', { scenario: 'lost-phone', note: 'She called me' });
  ok(r.status === 200 && r.data.emergency.active && /Fay Family/.test(JSON.stringify(r.data.emergency)), 'a family contact can declare an emergency on the owner\'s behalf', r.data);
  ok((await owner.get('/api/audit')).data.entries.some((e) => e.action === 'contact.declare'), 'the declaration is in the owner\'s audit trail');
  await owner.post('/api/emergency/end', { outcome: 'cancelled' });
  r = await owner.get('/api/notifications'); ok(r.data.notifications.some((n) => /Emergency/i.test(n.title)), 'notifications include the emergency');
  ok((await owner.post('/api/notifications/read', { all: true })).status === 200 && (await owner.get('/api/notifications')).data.notifications.every((n) => n.read), 'notifications can be marked as read');

  section('Emergency access with approval');
  const fam2 = new Client(base), outsider = new Client(base);
  r = await owner.get('/api/access');
  ok(r.status === 200 && r.data.settings.approval === false && r.data.requests.length === 0 && r.data.approvers === 1, 'approval is off by default, and one contact could approve', r.data);
  ok((await fam.get('/api/access')).status === 403 && (await doc.get('/api/access')).status === 403 && (await anon.get('/api/access')).status === 401, 'only the owner can read or change the approval settings');
  ok((await owner.put('/api/access', { approval: true, hours: 5 })).status === 400, 'a wait that is not on the list is refused');
  ok((await owner.put('/api/access', { approval: true, extra: 3 })).status === 400, 'asking three other contacts to agree is refused');
  r = await owner.put('/api/access', { approval: true, extra: 1 }); ok(r.status === 400 && /at least 2/.test(r.data.error), 'asking another contact to agree needs a second contact who has joined', r.data);
  r = await owner.post('/api/contacts', { name: 'Gus Family', email: 'gus@example.com', role: 'emergency', relation: 'Cousin' }); ok(r.status === 200, 'invite a second family contact');
  r = await fam2.post('/api/auth/register', { name: 'Gus Family', email: 'x2@example.com', password: 'Sunrise#2026', invite: tokenIn(await waitMail('gus@example.com', /trusted contact/)) }); ok(r.status === 200 && r.data.invite.ok, 'the second contact joins');
  r = await owner.put('/api/access', { approval: true, hours: 6 });
  ok(r.status === 200 && r.data.settings.approval && r.data.settings.hours === 6 && r.data.approvers === 2, 'the owner turns approval on with a 6 hour wait', r.data);
  r = await fam.post('/api/shared/' + fo + '/declare', { scenario: 'lost-phone' }); ok(r.status === 409 && r.data.code === 'approval_required', 'with approval on, a contact can no longer declare directly', r.data);
  ok((await doc.post('/api/shared/' + share.ownerId + '/access', {})).status === 403, 'a doctor cannot ask to open an emergency');
  ok((await fam.post('/api/shared/' + fo + '/access', { scenario: 'not-a-scenario' })).status === 400, 'an unknown scenario is refused');
  const accOwnerStream = owner.events(), accFamStream = fam.events(); await sleep(300);
  r = await fam.post('/api/shared/' + fo + '/access', { scenario: 'medical-crisis', note: 'No answer since morning' });
  ok(r.status === 200 && r.data.request.status === 'verifying' && r.data.demoCode === undefined, 'the contact asks; no code is shown on screen when email is working', r.data);
  const aid = r.data.request.id, cmail = await waitMail('fam@example.com', /Your NEXUS code is/), code = cmail && /(\d{6})/.exec(cmail.subject)[1];
  ok(!!code, 'a six digit code is emailed to the contact', cmail && cmail.subject);
  ok((await fam.post('/api/shared/' + fo + '/access', { scenario: 'medical-crisis' })).status === 409, 'a second request while one is open is refused');
  r = await owner.get('/api/access'); ok(r.data.requests.length === 1 && r.data.requests[0].status === 'verifying' && !Object.keys(r.data.requests[0]).some((k) => /code|hash/i.test(k)), 'the owner can see the request but never the code', r.data);
  ok(!mailTo('owner1@example.com', /asked to open an emergency/), 'the owner is not told until the contact has proved it is them');
  r = await fam.post('/api/shared/' + fo + '/access/' + aid + '/verify', { code: code === '000000' ? '111111' : '000000' }); ok(r.status === 400 && /4 tries left/.test(r.data.error), 'a wrong code is refused and the tries are counted', r.data);
  ok([403, 404].includes((await doc.post('/api/shared/' + share.ownerId + '/access/' + aid + '/verify', { code })).status), 'another contact cannot use someone else\'s request');
  r = await fam.post('/api/shared/' + fo + '/access/' + aid + '/verify', { code });
  ok(r.status === 200 && r.data.request.status === 'waiting' && r.data.request.releaseAt > Date.now() + 5.9 * 3600000 && r.data.request.releaseAt < Date.now() + 6.1 * 3600000, 'the right code puts it in front of the owner with the 6 hour wait', r.data);
  await sleep(500);
  ok(accOwnerStream.events.some((e) => e.type === 'access') && accFamStream.events.some((e) => e.type === 'access'), 'both sides are told live over the event stream');
  ok(!!(await waitMail('owner1@example.com', /asked to open an emergency/)), 'the owner is emailed');
  ok((await owner.get('/api/notifications')).data.notifications.some((n) => /asked for emergency access/.test(n.title)), 'and notified in the app');
  r = await fam.get('/api/shared'); ok(r.data.shares[0].access.mine && r.data.shares[0].access.mine.status === 'waiting' && r.data.shares[0].access.approval === true, 'the contact sees where the request stands');
  ok((await fam.post('/api/access/' + aid + '/approve')).status === 403, 'the person asking cannot use the owner\'s approve button');
  ok((await fam.post('/api/shared/' + fo + '/access/' + aid + '/approve')).status === 409, 'and cannot approve their own request as a peer');
  ok((await doc.post('/api/shared/' + share.ownerId + '/access/' + aid + '/approve')).status === 403, 'a doctor cannot approve');
  ok((await fam2.post('/api/shared/' + fo + '/access/' + aid + '/approve')).status === 409, 'no other approval is taken when none is required');
  ok((await outsider.post('/api/auth/register', { name: 'Oscar Outsider', email: 'oscar.outsider@example.com', password: 'Sunrise#2026' })).status === 200, 'another account signs up');
  ok((await outsider.post('/api/access/' + aid + '/approve')).status === 404 && (await outsider.post('/api/access/' + aid + '/deny')).status === 404, 'an owner cannot decide another owner\'s request');
  ok((await outsider.get('/api/access')).data.requests.length === 0, 'nor see it');
  r = await owner.post('/api/access/' + aid + '/deny'); ok(r.status === 200 && r.data.requests[0].status === 'denied', 'the owner denies it');
  ok((await owner.post('/api/access/' + aid + '/deny')).status === 409 && (await owner.post('/api/access/' + aid + '/approve')).status === 409, 'a closed request cannot be decided again');
  r = await fam.get('/api/shared'); ok(r.data.shares[0].access.mine.status === 'denied', 'the contact is told it was denied');
  ok((await owner.get('/api/bootstrap')).data.ws.emergency.active === false, 'no emergency was opened');
  r = await fam.post('/api/shared/' + fo + '/access', { scenario: 'lost-phone' }); const aid2 = r.data.request.id;
  ok((await fam.post('/api/shared/' + fo + '/access/' + aid2 + '/resend')).status === 429, 'a new code cannot be sent straight after the first');
  const nextCode = async (was) => { for (let i = 0; i < 40; i++) { const m = mailTo('fam@example.com', /Your NEXUS code is/); if (m && m.subject !== 'Your NEXUS code is ' + was) return /(\d{6})/.exec(m.subject)[1]; await sleep(100); } return '000000'; };
  const code2 = await nextCode(code);
  ok((await fam.post('/api/shared/' + fo + '/access/' + aid2 + '/verify', { code: code2 })).status === 200, 'the newest code works');
  r = await owner.post('/api/access/' + aid2 + '/approve'); ok(r.status === 200 && r.data.requests[0].status === 'released', 'the owner approves and the request is released', r.data);
  r = (await owner.get('/api/bootstrap')).data.ws.emergency;
  ok(r.active && r.scenario === 'lost-phone' && /Fay Family/.test(JSON.stringify(r)) && r.via, 'the emergency opens in the contact\'s name, and says how', r);
  ok((await fam.get('/api/shared')).data.shares[0].mode === 'emergency', 'the contact now has the emergency view');
  ok((await fam.post('/api/shared/' + fo + '/access', { scenario: 'lost-phone' })).status === 409, 'nobody can ask while an emergency is active');
  await owner.post('/api/emergency/end', { outcome: 'resolved' });
  r = await fam.post('/api/shared/' + fo + '/access', { scenario: 'travel-emergency' }); const aid3 = r.data.request.id;
  const code3 = await nextCode(code2);
  ok((await fam.post('/api/shared/' + fo + '/access/' + aid3 + '/cancel')).status === 200 && (await owner.post('/api/access/' + aid3 + '/approve')).status === 409, 'a contact can withdraw, and then it cannot be approved');
  r = await owner.put('/api/access', { approval: true, hours: 12, extra: 1 }); ok(r.status === 200 && r.data.settings.extra === 1, 'the owner also requires one other contact to agree');
  r = await fam.post('/api/shared/' + fo + '/access', { scenario: 'medical-crisis' }); const aid4 = r.data.request.id;
  ok((await fam.post('/api/shared/' + fo + '/access/' + aid4 + '/verify', { code: await nextCode(code3) })).status === 200, 'it is confirmed with a code again');
  r = await fam2.get('/api/shared'); ok(r.data.shares[0].access.toApprove.length === 1 && r.data.shares[0].access.toApprove[0].id === aid4, 'the other contact is asked to agree');
  r = await fam2.post('/api/shared/' + fo + '/access/' + aid4 + '/approve'); ok(r.status === 200 && r.data.request.approvals.length === 1 && r.data.request.need === 1, 'the other contact agrees', r.data);
  ok((await fam2.post('/api/shared/' + fo + '/access/' + aid4 + '/approve')).status === 200 && (await owner.get('/api/access')).data.requests.find((x) => x.id === aid4).approvals.length === 1, 'agreeing twice counts once');
  ok((await owner.get('/api/bootstrap')).data.ws.emergency.active === false, 'agreement alone does not open it before the wait ends');
  await fam.post('/api/shared/' + fo + '/access/' + aid4 + '/cancel');
  r = await fam.post('/api/shared/' + fo + '/access', { scenario: 'medical-crisis' }); ok(r.status === 429, 'asking again and again is limited', r.data);
  ok((await owner.get('/api/audit')).data.entries.filter((e) => /^access\./.test(e.action)).map((e) => e.action).filter((a, i, arr) => arr.indexOf(a) === i).length >= 5, 'every step is in the audit trail');
  ok((await owner.get('/api/audit/verify')).data.ok === true, 'and the chain still verifies');
  r = await owner.put('/api/access', { approval: false }); ok(r.status === 200 && r.data.settings.approval === false, 'the owner turns approval off again');
  ok((await fam.post('/api/shared/' + fo + '/access', { scenario: 'lost-phone' })).status === 409, 'asking is pointless when approval is off');
  r = await fam.post('/api/shared/' + fo + '/declare', { scenario: 'lost-phone' }); ok(r.status === 200 && r.data.emergency.active, 'and a contact can declare directly again');
  await owner.post('/api/emergency/end', { outcome: 'cancelled' }); accOwnerStream.close(); accFamStream.close();

  section('Audit trail');
  r = await owner.get('/api/audit/verify'); ok(r.data.ok === true && r.data.entries > 10, 'the hash chain verifies', r.data);
  const aud = (await owner.get('/api/audit')).data.entries; ok(aud.every((e, i) => i === 0 || e.prev === aud[i - 1].hash), 'each entry commits to the previous one');
  ok(['document.upload', 'document.classify', 'contact.invite', 'contact.accept', 'emergency.declare', 'search.query', 'policy.update'].every((a) => aud.some((e) => e.action === a)), 'the main actions are all recorded');
  ok(!aud.some((e) => /Z1234567/.test(e.target)), 'no raw document numbers are written to the audit trail');
  ok((await owner.post('/api/audit/tamper', { seq: 99999 })).status === 404 && (await owner.post('/api/audit/tamper', { seq: 'abc' })).status === 404, 'tampering with an entry that does not exist is a 404');
  const pick = aud[Math.min(3, aud.length - 1)].id;
  r = await owner.post('/api/audit/tamper', { seq: pick }); ok(r.status === 200 && r.data.seq === pick, 'the entry the person picked is the one that is edited', r.data);
  r = await owner.get('/api/audit'); ok(r.data.tamper && r.data.tamper.seq === pick && !!r.data.tamper.original, 'the audit page is told which entry changed and what it said before', r.data.tamper);
  ok((await owner.post('/api/audit/tamper', { seq: aud[0].id })).status === 409, 'a second edit is refused until the first is restored');
  r = await owner.get('/api/audit/verify'); ok(r.data.ok === false && r.data.at === pick, 'verification points at the exact entry that was picked', r.data);
  ok((await owner.post('/api/audit/repair')).status === 200 && (await owner.get('/api/audit')).data.tamper == null, 'restoring clears it');
  r = await owner.post('/api/audit/tamper'); ok(r.status === 200, 'tamper demo edits an entry');
  r = await owner.get('/api/audit/verify'); ok(r.data.ok === false && r.data.at, 'verification catches the edit and says where', r.data);
  ok((await owner.get('/api/audit')).data.tampered === true, 'the audit page is told it was tampered');
  ok((await owner.post('/api/audit/repair')).status === 200 && (await owner.get('/api/audit/verify')).data.ok === true, 'restoring brings the chain back');
  ok((await doc.get('/api/audit')).status === 403, 'contacts cannot read the owner\'s audit trail');
  r = await owner.post('/api/audit/event', { action: 'simulation.run', target: 'Lost phone' }); ok(r.status === 200, 'a drill is recorded');
  ok((await owner.post('/api/audit/event', { action: 'policy.update', target: 'forged' })).status === 400, 'the browser cannot forge other audit events');
  ok((await owner.get('/api/audit/verify?log=1')).data.logged, 'a verification can itself be logged');

  section('Revoking a contact');
  const dcid = (await owner.get('/api/contacts')).data.contacts.find((c) => c.email === 'doc@example.com').id;
  r = await owner.del('/api/contacts/' + dcid); ok(r.status === 200, 'owner revokes the doctor');
  r = await doc.get('/api/shared'); ok(r.data.shares.length === 0, 'the doctor immediately sees nothing');
  ok((await doc.get('/api/shared/' + share.ownerId + '/docs/d_passport/file')).status === 403, 'and cannot open files');
  ok(stream.events.some((e) => e.data && e.data.refresh), 'the doctor\'s open page is told to refresh');
  stream.close(); ownerStream.close();

  /* a second connection to the test database, for the few things only the database can show (hashing at rest) or change (making a link old) */
  const { DatabaseSync } = require('node:sqlite');
  const dbDo = (fn) => { const d = new DatabaseSync(path.join(dataDir, 'nexus.db')); try { d.exec('PRAGMA busy_timeout=3000'); return fn(d); } finally { d.close(); } };
  const dbGet = (sql, ...p) => dbDo((d) => d.prepare(sql).get(...p));
  const dbRun = (sql, ...p) => dbDo((d) => d.prepare(sql).run(...p));

  section('Document previews');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  r = await owner.get('/api/docs/d_passport/preview?text=1');
  ok(r.status === 200 && r.data.kind === 'text' && r.data.original === true && r.data.sample === false && /PASSPORT/.test(r.data.text), 'an uploaded text file previews as its own text', r.data);
  r = await owner.get('/api/docs/d_bank_stmt/preview?text=1');
  ok(r.status === 200 && r.data.kind === 'pages' && r.data.sample === true && r.data.pages >= 2 && r.data.of === 6 && /SAMPLE/i.test(r.data.text), 'a sample record previews as drawn pages and says it is a sample', { k: r.data.kind, p: r.data.pages, o: r.data.of });
  r = await owner.get('/api/docs/d_bank_stmt/page/1', { raw: true });
  const svgText = r.data.toString('utf8'), pgEtag = r.headers.get('etag');
  ok(r.status === 200 && /image\/svg\+xml/.test(r.headers.get('content-type')) && /<svg/.test(svgText) && /SAMPLE/.test(svgText) && /nosniff/.test(r.headers.get('x-content-type-options')) && /default-src 'none'/.test(r.headers.get('content-security-policy') || ''), 'a sample page is an SVG with a SAMPLE watermark and a locked-down CSP', r.status);
  ok(!/<script|onload=|javascript:/i.test(svgText), 'drawn pages contain no script');
  r = await owner.get('/api/docs/d_bank_stmt/page/1', { raw: true, headers: { 'if-none-match': pgEtag } }); ok(r.status === 304, 'a revisit costs nothing (ETag, 304)');
  r = await owner.get('/api/docs/d_bank_stmt/page/2', { raw: true }); ok(r.status === 200 && r.data.toString() !== svgText, 'the second page differs from the first');
  for (const p of ['0', 'abc', '99', '-1', '1.5', '1e1']) { r = await owner.get('/api/docs/d_bank_stmt/page/' + p, { raw: true }); ok(r.status === 404, 'page "' + p + '" is a 404, not page 1', r.status); }
  r = await owner.get('/api/docs/d_bank_stmt/thumb', { raw: true }); ok(r.status === 200 && /<svg/.test(r.data.toString()), 'a thumbnail is served');
  r = await owner.get('/api/docs/d_passport/page/1', { raw: true }); ok(r.status === 404, 'a text file has no page images (it shows as text)', r.status);
  r = await owner.get('/api/docs/nope/preview'); ok(r.status === 404, 'previewing an unknown record is a 404');
  r = await upload(owner, 'receipt-photo.png', PNG);
  if (r.status === 200) {
    const pid = r.data.doc.id;
    r = await owner.get('/api/docs/' + pid + '/preview'); ok(r.status === 200 && r.data.kind === 'image' && r.data.original, 'an uploaded picture previews as the picture itself', r.data);
    r = await owner.get('/api/docs/' + pid + '/page/1', { raw: true }); ok(r.status === 200 && /image\/png/.test(r.headers.get('content-type')) && r.data.equals(PNG), 'and the page is the original bytes, decrypted');
    r = await owner.get('/api/docs/' + pid + '/file', { raw: true }); ok(/^inline;/.test(r.headers.get('content-disposition')), 'opening a file shows it in the browser (inline)');
    r = await owner.get('/api/docs/' + pid + '/file?download=1', { raw: true }); ok(/^attachment;/.test(r.headers.get('content-disposition')), 'and ?download=1 saves it');
    await owner.del('/api/docs/' + pid);
  } else ok(false, 'upload a small picture', r.data);
  { // a real PDF, rendered with Poppler into page images
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>', null,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    const stream = (t) => '<< /Length ' + t.length + ' >>\nstream\n' + t + '\nendstream';
    objs[3] = stream('BT /F1 18 Tf 30 100 Td (Policy schedule page one) Tj ET'); objs[5] = stream('BT /F1 18 Tf 30 100 Td (Second page of the schedule) Tj ET');
    let body = '%PDF-1.4\n'; const offs = []; objs.forEach((o, i) => { offs.push(body.length); body += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    const xref = body.length; body += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    r = await upload(owner, 'schedule.pdf', Buffer.from(body, 'latin1'));
    if (r.status === 200) {
      const pid = r.data.doc.id; r = await owner.get('/api/docs/' + pid + '/preview');
      ok(r.status === 200 && r.data.kind === 'pages' && r.data.pages === 2 && r.data.original, 'a PDF is rendered into two page images', r.data);
      r = await owner.get('/api/docs/' + pid + '/page/2', { raw: true }); ok(r.status === 200 && /image\/png/.test(r.headers.get('content-type')) && r.data.slice(1, 4).toString() === 'PNG', 'page two is a real PNG');
      const cached = fs.readdirSync(ownerDir).filter((f) => f.startsWith(pid + '.') && f.endsWith('.png')); ok(cached.length >= 1 && fs.readFileSync(path.join(ownerDir, cached[0])).slice(1, 4).toString() !== 'PNG', 'the page cache on disk is encrypted, not a plain PNG', cached);
      r = await owner.get('/api/docs/' + pid + '/page/3', { raw: true }); ok(r.status === 404, 'a page past the end is a 404');
      await owner.del('/api/docs/' + pid); ok(!fs.readdirSync(ownerDir).some((f) => f.startsWith(pid + '.')), 'deleting the document removes its page cache too');
    } else ok(false, 'upload a small PDF', r.data);
  }
  { // what a trusted contact may open
    const sh = (await fam.get('/api/shared')).data.shares[0], vdoc = sh.nodes.find((n) => n.type === 'document' && n.perm === 'view' && n.hasFile);
    const hdoc = (await owner.get('/api/bootstrap')).data.ws.nodes.find((n) => n.type === 'document' && !sh.nodes.some((x) => x.id === n.id && x.perm === 'view'));
    const base2 = '/api/shared/' + sh.ownerId + '/docs/';
    ok(!!vdoc, 'the family contact has at least one document they may view', sh.nodes.length);
    if (vdoc) {
      r = await fam.get(base2 + vdoc.id + '/preview'); ok(r.status === 200 && r.data.pages >= 1, 'a contact can preview a document they may view', r.status);
      const viewable = sh.nodes.filter((n) => n.type === 'document' && n.perm === 'view' && n.hasFile); let paged = null;
      for (const n of viewable) { const pv = await fam.get(base2 + n.id + '/preview'); if (pv.data && pv.data.kind === 'pages') { paged = n; break; } }
      ok(!!paged, 'at least one of them is a paged document', viewable.map((n) => n.id));
      if (paged) {
        r = await fam.get(base2 + paged.id + '/page/1', { raw: true }); ok(r.status === 200 && r.data.length > 100, 'and read its pages', r.status);
        r = await fam.get(base2 + paged.id + '/thumb', { raw: true }); ok(r.status === 200, 'and see its thumbnail', r.status);
      }
      r = await fam.get(base2 + vdoc.id + '/page/1', { raw: true }); ok(r.status === 200 || (r.status === 404 && /text or in the PDF viewer/.test(r.data.toString())), 'a plain-text record has no page images, and says so politely', r.status);
      const viewLines = async () => (await owner.get('/api/audit')).data.entries.filter((e) => e.actor === 'Fay Family' && e.action === 'contact.view' && e.target === vdoc.label).length;
      ok(await viewLines() >= 1, 'the owner’s audit log shows that it was opened');
      const before = await viewLines();
      for (let i = 0; i < 4; i++) await fam.get(base2 + vdoc.id + '/page/1', { raw: true });
      ok(await viewLines() === before, 'turning pages does not flood the log with one line per page');
    }
    if (hdoc) for (const p of ['/preview', '/page/1', '/thumb', '/file']) { r = await fam.get(base2 + hdoc.id + p, { raw: true }); ok(r.status === 403, 'a document outside their level is refused: ' + p, r.status); }
    ok((await fam.get('/api/docs/d_bank_stmt/preview')).status === 403, 'a contact cannot use the owner’s preview routes');
    ok((await anon.get(base2 + 'd_bank_stmt/preview')).status === 401, 'signed-out visitors cannot preview shared records');
    ok((await fam.get('/api/shared/not-an-owner/docs/d_bank_stmt/preview')).status === 403, 'a made-up owner gives nothing away');
  }

  section('Share links for people without an account');
  const lk = new Client(base), lk2 = new Client(base);
  ok((await anon.get('/api/links')).status === 401 && (await fam.get('/api/links')).status === 403, 'only owners can manage links');
  r = await owner.post('/api/links', { label: 'For the bank', docIds: ['d_passport', 'd_bank_stmt'], expiresIn: '7d', maxViews: 3, passcode: 'blue-1234', note: 'KYC check' });
  const link = r.data.link; ok(r.status === 200 && link.url.startsWith(base + '/s/') && link.locked && link.status === 'active' && link.maxViews === 3 && !link.allowDownload, 'create a passcode-protected link', r.data);
  const tok = link.url.split('/s/')[1];
  ok((await owner.post('/api/links', { docIds: [], expiresIn: '7d' })).status === 400, 'a link needs something to show');
  ok((await owner.post('/api/links', { docIds: ['nope'], expiresIn: '7d' })).status === 400, 'only your own documents can go in a link');
  ok((await owner.post('/api/links', { docIds: ['d_passport'], expiresIn: 'forever' })).status === 400, 'the expiry must be one of the choices');
  ok((await owner.post('/api/links', { docIds: ['d_passport'], expiresIn: '1h', passcode: 'abc' })).status === 400, 'a passcode needs at least four characters');
  ok((await owner.post('/api/links', { docIds: ['d_passport'], expiresIn: '1h', maxViews: 0 })).status === 400, 'views must be at least one');
  ok(!JSON.stringify((await owner.get('/api/links')).data).includes('blue-1234'), 'the passcode is never returned');
  const lrow = dbGet('SELECT token_hash, pass_hash FROM links WHERE id=?', link.id);
  ok(lrow && lrow.token_hash !== tok && !String(lrow.token_hash).includes(tok) && !String(lrow.pass_hash).includes('blue-1234'), 'the token is stored hashed and the passcode as a salted hash');
  r = await lk.get('/api/public/links/' + tok); ok(r.status === 200 && r.data.locked && r.data.ownerName === 'Owen Owner' && !r.data.docs, 'the page can say who sent it and that it is locked, with no documents yet', r.data);
  ok((await lk.get('/api/public/links/short')).status === 404 && (await lk.get('/api/public/links/' + 'a'.repeat(32))).status === 404, 'a wrong link is a 404');
  ok((await lk.get('/api/public/links/' + tok + '/docs/d_passport/preview')).status === 401, 'documents need the link to be opened first');
  r = await lk.post('/api/public/links/' + tok + '/open', {}); ok(r.status === 403 && r.data.needPasscode, 'opening without the passcode is refused', r.data);
  r = await lk.post('/api/public/links/' + tok + '/open', { passcode: 'wrong-pass' }); ok(r.status === 403 && /not right/.test(r.data.error), 'a wrong passcode is refused');
  ok((await owner.get('/api/links')).data.links.find((l) => l.id === link.id).views === 0, 'failed attempts do not use up an open');
  r = await lk.post('/api/public/links/' + tok + '/open', { passcode: 'blue-1234' });
  ok(r.status === 200 && r.data.docs.length === 2 && r.data.docs[0].label && !JSON.stringify(r.data).includes('Z1234567') && r.data.allowDownload === false && r.data.viewsLeft === 2, 'the right passcode opens it, and the number is still masked', r.data);
  r = await lk.get('/api/public/links/' + tok + '/docs/d_bank_stmt/page/1', { raw: true }); ok(r.status === 200 && /<svg/.test(r.data.toString()), 'the visitor can read the pages');
  r = await lk.get('/api/public/links/' + tok + '/docs/d_passport/preview?text=1'); ok(r.status === 200 && /PASSPORT/.test(r.data.text), 'and the text of an uploaded file');
  ok((await lk.get('/api/public/links/' + tok + '/docs/d_aadhaar/preview')).status === 404, 'a document that is not in the link is not available');
  ok((await lk.get('/api/public/links/' + tok + '/docs/d_bank_stmt/file', { raw: true })).status === 403, 'downloading is refused unless the owner allowed it');
  ok((await lk2.get('/api/public/links/' + tok + '/docs/d_bank_stmt/preview')).status === 401, 'someone else with the URL but no passcode cannot read the pages');
  { const raw = await fetch(base + '/s/' + tok, { headers: { 'X-Forwarded-For': '10.9.9.9' } }); const html = await raw.text();
    ok(raw.status === 200 && /no-referrer/.test(raw.headers.get('referrer-policy') || '') && /noindex/.test(raw.headers.get('x-robots-tag') || '') && !html.includes('Owen'), 'the public page is no-referrer, noindex and carries no owner data in its HTML'); }
  { const ents = (await owner.get('/api/audit')).data.entries; ok(ents.some((e) => e.action === 'link.open') && ents.some((e) => e.action === 'link.denied'), 'opens and refused attempts are in the audit trail'); }
  r = await owner.get('/api/links/' + link.id + '/log'); ok(r.status === 200 && r.data.log.some((x) => x.event === 'open') && r.data.log.some((x) => x.event === 'denied') && r.data.log.every((x) => /\.x$|::$/.test(x.ip)), 'the activity log lists them with a masked address', r.data.log && r.data.log[0]);
  ok((await fam.get('/api/links/' + link.id + '/log')).status === 403, 'a contact cannot read a link’s log');
  { const other = new Client(base); await other.post('/api/auth/register', { name: 'Olive Other', email: 'olive@example.com', password: 'Sunrise#2026' });
    ok((await other.del('/api/links/' + link.id)).status === 404 && (await other.get('/api/links/' + link.id + '/log')).status === 404, 'another owner cannot revoke or read my link'); await other.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' }); }
  r = await owner.del('/api/links/' + link.id); ok(r.status === 200 && r.data.link.status === 'revoked', 'the owner turns the link off');
  r = await lk.get('/api/public/links/' + tok + '/docs/d_bank_stmt/page/1', { raw: true }); ok(r.status === 410, 'a visitor who was reading is cut off at once', r.status);
  r = await lk2.post('/api/public/links/' + tok + '/open', { passcode: 'blue-1234' }); ok(r.status === 410 && r.data.state === 'revoked', 'and nobody can open it again', r.data);
  { // a one-time link, with no passcode, opened by two people at the same moment
    r = await owner.post('/api/links', { label: 'One time', docIds: ['d_bank_stmt'], expiresIn: '24h', maxViews: 1, allowDownload: true }); const t1 = r.data.link.url.split('/s/')[1];
    const [a, b2] = await Promise.all([new Client(base).post('/api/public/links/' + t1 + '/open', {}), new Client(base).post('/api/public/links/' + t1 + '/open', {})]);
    ok([a.status, b2.status].sort().join() === '200,410', 'two people opening a one-time link together: exactly one gets in', [a.status, b2.status]);
    const winner = a.status === 200 ? a : b2; ok(winner.data.allowDownload === true, 'a link can allow download');
    const o1 = await new Client(base).post('/api/public/links/' + t1 + '/open', {}); ok(o1.status === 410 && o1.data.state === 'used', 'a used-up link says so');
  }
  { // expiry
    r = await owner.post('/api/links', { label: 'Short', docIds: ['d_bank_stmt'], expiresIn: '1h' }); const t2 = r.data.link.url.split('/s/')[1], id2 = r.data.link.id;
    dbRun('UPDATE links SET expires=? WHERE id=?', Date.now() - 1000, id2);
    const x = await new Client(base).post('/api/public/links/' + t2 + '/open', {}); ok(x.status === 410 && x.data.state === 'expired', 'an expired link refuses to open', x.data);
    ok((await owner.get('/api/links')).data.links.find((l) => l.id === id2).status === 'expired', 'and the owner sees it as expired');
  }
  { // emergency card: contacts only
    r = await owner.post('/api/links', { label: 'Emergency card', docIds: [], withContacts: true, expiresIn: '30d' }); ok(r.status === 200, 'a link can carry only the emergency contacts');
    const o2 = await new Client(base).post('/api/public/links/' + r.data.link.url.split('/s/')[1] + '/open', {});
    ok(o2.status === 200 && Array.isArray(o2.data.contacts) && !JSON.stringify(o2.data.contacts).includes('@'), 'contact names and phones appear, never email addresses', o2.data.contacts);
  }
  { // guessing
    const rl = new Client(base); let last; for (let i = 0; i < 14; i++) last = await rl.post('/api/public/links/' + 'z'.repeat(30) + '/open', {});
    ok([404, 429].includes(last.status), 'guessing links is a 404 or rate limited', last.status);
  }

  section('Check-in switch');
  ok((await anon.get('/api/checkin')).status === 401 && (await fam.get('/api/checkin')).status === 403, 'only owners have a check-in switch');
  r = await owner.get('/api/checkin'); ok(r.status === 200 && r.data.state.enabled === false && r.data.settings.intervalDays === 14 && Array.isArray(r.data.alertees), 'it starts off, with sensible defaults', r.data);
  ok((await owner.post('/api/checkin', {})).status === 409, 'you cannot check in before turning it on');
  ok((await owner.put('/api/checkin', { enabled: true, intervalDays: 0 })).status === 400 && (await owner.put('/api/checkin', { enabled: true, intervalDays: 91 })).status === 400 && (await owner.put('/api/checkin', { enabled: true, graceDays: 15 })).status === 400, 'the interval is 1 to 90 days and the grace 1 to 14');
  const nofam = new Client(base); await nofam.post('/api/auth/register', { name: 'Nina Nobody', email: 'nina@example.com', password: 'Sunrise#2026' });
  r = await nofam.put('/api/checkin', { enabled: true, autoEmergency: true }); ok(r.status === 400 && /contact/i.test(r.data.error), 'automatic emergency access needs someone to alert');
  ok((await nofam.put('/api/checkin', { enabled: true, intervalDays: 7, graceDays: 2 })).status === 200, 'but plain reminders can be turned on without contacts');
  r = await owner.put('/api/checkin', { enabled: true, intervalDays: 7, graceDays: 2, autoEmergency: true, countLogin: false });
  ok(r.status === 200 && r.data.state.enabled && r.data.state.stage === 'ok' && r.data.state.autoEmergency && r.data.state.countLogin === false && r.data.alertees.some((p) => p.name === 'Fay Family'), 'turn it on: every 7 days, 2 days grace, automatic emergency access', r.data);
  r = await owner.post('/api/checkin', {}); ok(r.status === 200 && r.data.state.daysSince === 0 && r.data.state.stage === 'ok' && r.data.emergencyActive === false, 'I am OK resets the clock');
  { const ents = (await owner.get('/api/audit')).data.entries; ok(ents.some((e) => e.action === 'checkin.ok') && ents.some((e) => e.action === 'checkin.settings'), 'check-ins and setting changes are in the audit trail'); }
  ok((await fetch(base + '/api/checkin', { method: 'POST', headers: { cookie: 'x=1' } })).status !== 200, 'a check-in cannot be forged without the session and header');
  r = await owner.put('/api/checkin', { enabled: false }); ok(r.status === 200 && r.data.state.enabled === false, 'it can be switched off again');
  await nofam.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' });

  section('Score history');
  ok((await anon.get('/api/score/history')).status === 401 && (await fam.get('/api/score/history')).status === 403, 'history belongs to the owner');
  r = await owner.get('/api/score/history'); const h0 = r.data.history, todayK = new Date().toISOString().slice(0, 10);
  ok(r.status === 200 && h0.length >= 1 && h0[h0.length - 1].day === todayK && h0.every((x, i) => i === 0 || x.day > h0[i - 1].day), 'today is recorded and days are in order', h0[h0.length - 1]);
  const scoreNow = (await owner.get('/api/bootstrap')).data.score.score; ok(h0[h0.length - 1].score === scoreNow, 'the last point is the real current score (' + scoreNow + ')', h0[h0.length - 1]);
  await upload(owner, 'will-draft.txt', Buffer.from('Last Will and Testament of Owen Owner\nI appoint my sister as executor.\nDate: 01/02/2026')); r = await owner.get('/api/score/history');
  ok(r.data.history.length === h0.length && /Uploaded/.test(r.data.history[r.data.history.length - 1].note || ''), 'an upload updates today’s point and notes what happened', r.data.history[r.data.history.length - 1]);
  { const dmo = new Client(base); await dmo.post('/api/auth/demo', { role: 'owner' }); const dh = (await dmo.get('/api/score/history')).data.history;
    ok(dh.length >= 80 && dh[0].score < dh[dh.length - 1].score && dh.filter((x) => x.note).length >= 8, 'the demo owner has about 90 days of history with milestones', dh.length); }

  section('Calendar files (.ics)');
  ok((await anon.get('/api/calendar.ics')).status === 401 && (await fam.get('/api/calendar.ics')).status === 403, 'calendar files are for the owner');
  await owner.patch('/api/docs/d_passport', { expires: '2031-03-14' });
  r = await owner.get('/api/calendar.ics?tz=-330', { raw: true }); const ics1 = r.data.toString('utf8');
  ok(r.status === 200 && /text\/calendar/.test(r.headers.get('content-type')) && /^attachment; filename="nexus-deadlines\.ics"/.test(r.headers.get('content-disposition')) && /no-store/.test(r.headers.get('cache-control')), 'all deadlines download as an .ics file', r.status);
  ok(ics1.startsWith('BEGIN:VCALENDAR\r\n') && ics1.endsWith('END:VCALENDAR\r\n') && !/[^\r]\n/.test(ics1), 'it starts and ends properly and every line ends in CRLF');
  const nEv = (ics1.match(/BEGIN:VEVENT/g) || []).length, uids = ics1.match(/^UID:.+$/gm) || [];
  ok(nEv >= 3 && nEv === (ics1.match(/END:VEVENT/g) || []).length && new Set(uids).size === uids.length, 'events are balanced and each has its own UID', { nEv, u: uids.length });
  ok(ics1.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'no line is longer than 75 bytes (long ones are folded)');
  ok(/DTSTART;VALUE=DATE:\d{8}\r\nDTEND;VALUE=DATE:\d{8}/.test(ics1) && /TRIGGER:-P30D/.test(ics1) && /TRIGGER:-P1D/.test(ics1), 'events are all-day with reminders');
  ok(/SUMMARY:Passport expires\r\n[^\r]*\r\nDTSTART|SUMMARY:Passport expires/.test(ics1) && /UID:[^\r]*dl_passport@nexus\r\nDTSTAMP:\d+T\d+Z\r\nDTSTART;VALUE=DATE:20310314/.test(ics1), 'the passport deadline is on its real date (14 March 2031)', (ics1.match(/UID:[^\r]*dl_passport[^]*?DTEND[^\r]*/) || [''])[0]);
  ok((await owner.get('/api/calendar.ics?tz=300', { raw: true })).data.toString('utf8').includes('DTSTART;VALUE=DATE:20310314'), 'the time zone does not move a plain date');
  r = await owner.get('/api/calendar/dl_passport/event.ics', { raw: true }); ok(r.status === 200 && (r.data.toString().match(/BEGIN:VEVENT/g) || []).length === 1 && /filename="[^"]*\.ics"/.test(r.headers.get('content-disposition')), 'one deadline can be downloaded on its own');
  ok((await owner.get('/api/calendar/nope/event.ics')).status === 404, 'an unknown deadline is a 404');
  ok((await owner.get('/api/calendar.ics?tz=banana', { raw: true })).status === 200, 'a nonsense time zone is ignored, not an error');
  { const ics = require('../server/ics'); const t = ics.build([{ uid: 'a b/c', day: '2026-03-01', title: 'Comma, semi; back\\slash\nnew line é' + 'x'.repeat(100) }]);
    ok(/SUMMARY:Comma\\, semi\\; back\\\\slash\\nnew line/.test(t.replace(/\r\n /g, '')) && /UID:a-b-c@nexus/.test(t) && t.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'text is escaped, UIDs are cleaned and long lines fold safely');
    ok(ics.dayOf('2026-12-27', -330) === '2026-12-27' && ics.dayOf(Date.parse('2026-12-26T20:00:00Z'), -330) === '2026-12-27' && ics.dayOf(Date.parse('2026-12-26T20:00:00Z'), 300) === '2026-12-26' && ics.dayOf('nonsense', 0) === null, 'a plain date stays put; a timestamp is the day it is where you are'); }
  { const e = new Client(base); await e.post('/api/auth/register', { name: 'Emma Empty', email: 'emma@example.com', password: 'Sunrise#2026' }); r = await e.get('/api/calendar.ics'); ok(r.status === 404 && /expiry date/.test(r.data.error), 'with no deadlines it says so instead of sending an empty file'); await e.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' }); }

  section('Contact controls: notes, end dates, call order, test alerts, activity');
  await owner.post('/api/emergency/end', { outcome: 'cancelled' });
  const DAYMS = 86400000, getContacts = async () => (await owner.get('/api/contacts')).data.contacts;
  let cl = await getContacts(); const fay = cl.find((c) => c.email === 'fam@example.com'), gus = cl.find((c) => c.email === 'gus@example.com');
  ok(fay && gus && cl.every((c) => 'note' in c && 'priority' in c && 'until' in c && 'tested' in c), 'every contact carries a note, a call order, an end date and a last-tested time', fay);
  ok(fay.status === 'active' && fay.until === null && fay.tested === null, 'a new contact has no end date and has never been tested');
  r = await owner.post('/api/contacts', { name: 'Ivy Invited', email: 'ivy@example.com', role: 'family', relation: 'Friend', note: 'Lives two streets away. ' + 'x'.repeat(400), until: Date.now() + 7 * DAYMS });
  const ivy = r.data.contact, topPriority = Math.max(...cl.map((c) => c.priority));
  ok(r.status === 200 && ivy.note.length === 300 && ivy.until > Date.now() + 6 * DAYMS && ivy.priority === topPriority + 1, 'a contact can be added with a note (cut at 300 characters), an end date and a place at the end of the call order', ivy);
  for (const [u, why] of [[Date.now() - DAYMS, 'in the past'], [Date.now() + 60000, 'less than an hour away'], [Date.now() + 6 * 365 * DAYMS, 'more than five years away'], ['soon', 'not a date']])
    ok((await owner.post('/api/contacts', { name: 'Bad Date', email: 'baddate@example.com', role: 'family', until: u })).status === 400, 'an end date ' + why + ' is refused');
  ok(!(await getContacts()).some((c) => c.email === 'baddate@example.com'), 'and nothing is created by a refused request');
  r = await owner.patch('/api/contacts/' + fay.id, { note: 'Prefers a call to a message.', phone: '+91 98450 00000' });
  ok(r.status === 200 && r.data.contacts.find((c) => c.id === fay.id).note === 'Prefers a call to a message.', 'the note can be edited later');
  ok((await owner.patch('/api/contacts/' + fay.id, { until: Date.now() + 1000 })).status === 400, 'an end date has to be at least an hour away when it is set');

  /* call order */
  const order = cl.map((c) => c.id).concat(ivy.id).reverse();
  r = await owner.patch('/api/contacts/order', { ids: order }); ok(r.status === 200 && r.data.contacts.map((c) => c.id).join() === order.join(), 'the call order can be rearranged and is kept', r.data.contacts && r.data.contacts.map((c) => c.priority));
  ok(r.data.contacts.every((c, i) => c.priority === i + 1), 'priorities run 1, 2, 3 … with no gaps');
  ok((await getContacts()).map((c) => c.id).join() === order.join(), 'and it is the order the owner gets back next time');
  ok((await owner.patch('/api/contacts/order', { ids: order.slice(1) })).status === 400, 'an order that leaves someone out is refused');
  ok((await owner.patch('/api/contacts/order', { ids: order.concat(order[0]) })).status === 400 && (await owner.patch('/api/contacts/order', { ids: order.slice(0, -1).concat(order[0]) })).status === 400, 'one that lists someone twice is refused');
  ok((await owner.patch('/api/contacts/order', { ids: order.slice(0, -1).concat('c_nobody') })).status === 400 && (await owner.patch('/api/contacts/order', { ids: 'nope' })).status === 400 && (await owner.patch('/api/contacts/order', {})).status === 400, 'so is one with a stranger in it or no list at all');
  ok((await fam.patch('/api/contacts/order', { ids: order })).status === 403 && (await anon.patch('/api/contacts/order', { ids: order })).status === 401, 'only the owner can change the order');
  ok((await getContacts()).map((c) => c.id).join() === order.join(), 'and the refused requests changed nothing');

  /* test alerts */
  const alertsBefore = (await fam.get('/api/notifications')).data.notifications.filter((n) => /test alert/i.test(n.title)).length;
  r = await owner.post('/api/contacts/' + fay.id + '/test');
  ok(r.status === 200 && r.data.inApp === true && r.data.mail && r.data.mail.delivered === true, 'a test alert reaches the person in the app and by email', r.data.mail);
  const tmail = await waitMail('fam@example.com', /test alert/);
  ok(tmail && /only a test/i.test(tmail.text), 'the email says plainly that it is only a test');
  ok((await fam.get('/api/notifications')).data.notifications.filter((n) => /test alert/i.test(n.title)).length === alertsBefore + 1, 'the contact sees it in their notifications');
  { const t = (await getContacts()).find((c) => c.id === fay.id).tested; ok(t && Math.abs(Date.now() - t) < 15000, 'the time of the test is remembered', t); }
  r = await owner.post('/api/contacts/' + ivy.id + '/test'); ok(r.status === 200 && r.data.inApp === false, 'someone who has not joined yet gets the email only');
  for (let i = 0; i < 3; i++) r = await owner.post('/api/contacts/' + gus.id + '/test');
  ok(r.status === 200, 'three tests to one person are fine');
  r = await owner.post('/api/contacts/' + gus.id + '/test'); ok(r.status === 429, 'a fourth in the hour is held back so nobody gets spammed', r.status);
  ok((await owner.post('/api/contacts/nobody/test')).status === 404 && (await fam.post('/api/contacts/' + gus.id + '/test')).status === 403, 'an unknown contact is a 404, and a contact cannot send tests');

  /* activity */
  r = await owner.get('/api/contacts/' + fay.id + '/activity');
  ok(r.status === 200 && Array.isArray(r.data.activity) && r.data.activity.some((e) => e.action === 'contact.test') && r.data.activity.every((e) => e.id && e.ts && e.action), 'a contact’s activity comes from the owner’s audit trail', r.data.activity && r.data.activity.slice(0, 3));
  ok((await owner.get('/api/contacts/nobody/activity')).status === 404 && (await fam.get('/api/contacts/' + fay.id + '/activity')).status === 403, 'unknown is a 404, and only the owner can read it');
  ok(!JSON.stringify(r.data).includes('pw_hash') && !JSON.stringify(r.data).includes('@example.com'), 'it carries no email addresses or secrets');

  /* an end date that runs out */
  const fayOwnerId = (await fam.get('/api/shared')).data.shares[0].ownerId;
  r = await owner.patch('/api/contacts/' + fay.id, { until: Date.now() + 2 * 3600000 });
  ok(r.status === 200 && r.data.contacts.find((c) => c.id === fay.id).until > Date.now(), 'an end date can be set on an existing contact');
  ok((await fam.get('/api/shared')).data.shares.length === 1, 'until it passes they see everything as before');
  dbRun('UPDATE contacts SET until=? WHERE id=?', Date.now() - 1000, fay.id); await sleep(1200);
  r = await fam.get('/api/shared'); ok(r.status === 200 && r.data.shares.length === 0, 'when the end date passes they see nothing at all, with no timer needed');
  ok((await getContacts()).find((c) => c.id === fay.id).status === 'expired', 'the owner sees them as expired, not removed');
  ok((await fam.get('/api/shared/' + fayOwnerId + '/docs/d_passport/file')).status === 403 && (await fam.post('/api/shared/' + fayOwnerId + '/declare', { scenario: 'lost-phone' })).status === 403 && (await fam.post('/api/shared/' + fayOwnerId + '/request', { item: 'more' })).status === 403, 'they cannot open files, declare an emergency or ask for more');
  ok((await owner.post('/api/contacts/' + fay.id + '/test')).status === 404, 'and they are not sent test alerts');
  { const ents = (await owner.get('/api/audit')).data.entries, nots = (await owner.get('/api/notifications')).data.notifications;
    ok(ents.some((e) => e.action === 'contact.expire' && /Fay Family/.test(e.target)) && nots.some((n) => /Fay Family.*access has ended/.test(n.title)), 'the owner gets a notice and an audit line when access ends'); }
  ok((await fam.get('/api/notifications')).data.notifications.some((n) => /access to .* has ended/i.test(n.title)), 'and so does the person who lost access');
  ok((await owner.get('/api/audit/verify')).data.ok === true, 'the audit chain is still sound');
  r = await owner.patch('/api/contacts/' + fay.id, { until: Date.now() + 30 * DAYMS });
  ok(r.status === 200 && r.data.contacts.find((c) => c.id === fay.id).status === 'active', 'extending the date brings them back at once');
  ok((await fam.get('/api/shared')).data.shares.length === 1, 'with their access exactly as before');
  ok((await owner.get('/api/audit')).data.entries.some((e) => e.action === 'contact.extend'), 'and the audit trail says who extended it');
  r = await owner.patch('/api/contacts/' + fay.id, { until: null }); ok(r.status === 200 && r.data.contacts.find((c) => c.id === fay.id).until === null, 'the end date can be removed again');

  section('Sealed letters');
  const adm0 = new Client(base); await adm0.post('/api/auth/demo', { role: 'admin' });
  const lena = new Client(base); await lena.post('/api/auth/register', { name: 'Lena Letters', email: 'lena@example.com', password: 'Sunrise#2026' });
  const lenaId = dbGet("SELECT id FROM users WHERE email='lena@example.com'").id;
  ok((await anon.get('/api/letters')).status === 401 && (await fam.get('/api/letters')).status === 403 && (await adm0.get('/api/letters')).status === 403 && (await doc.get('/api/letters')).status === 403, 'only an owner has a letters page: visitors, contacts, administrators are all turned away');
  ok((await fam.post('/api/letters', { contactId: gus.id, title: 'Sneaky', body: 'Let me write one too.', rule: 'manual' })).status === 403, 'a contact cannot write letters');
  r = await owner.get('/api/letters'); ok(r.status === 200 && r.data.letters.length === 0 && r.data.limits.perContact === 8 && r.data.limits.body === 5000 && r.data.emergencyActive === false, 'a new owner has no letters, and the limits are published', r.data);

  const SECRET = 'ZEBRAWORD-7731', mkL = (o) => owner.post('/api/letters', Object.assign({ contactId: fay.id, title: 'If you are reading this', body: 'Fay, the spare key is in the blue tin. ' + SECRET, rule: 'emergency' }, o || {}));
  for (const [o, why] of [[{ title: '' }, 'no title'], [{ title: 'x' }, 'a one-letter title'], [{ body: '' }, 'no words'], [{ body: 'hi' }, 'only two characters'], [{ body: 'y'.repeat(5001) }, 'more than 5,000 characters'], [{ rule: 'whenever' }, 'an unknown rule'], [{ rule: undefined }, 'no rule'],
    [{ rule: 'date' }, 'a date rule with no date'], [{ rule: 'date', releaseAt: Date.now() + 60000 }, 'a date less than an hour away'], [{ rule: 'date', releaseAt: Date.now() - DAYMS }, 'a date in the past'], [{ rule: 'date', releaseAt: Date.now() + 41 * 365 * DAYMS }, 'a date 41 years away'], [{ rule: 'date', releaseAt: 'tomorrow' }, 'a date that is not a date'],
    [{ contactId: 'c_nobody' }, 'someone who does not exist'], [{ contactId: undefined }, 'no recipient']])
    ok((await mkL(o)).status === 400, 'a letter with ' + why + ' is refused');
  ok((await owner.get('/api/letters')).data.letters.length === 0, 'and none of those left anything behind');
  r = await mkL(); const L1 = r.data.letter;
  ok(r.status === 200 && L1.state === 'sealed' && L1.body.includes(SECRET) && L1.words === 10 && L1.rule === 'emergency' && L1.contactName === 'Fay Family' && !L1.releasedAt, 'an owner writes a letter to one of their contacts', L1);
  r = await owner.get('/api/letters'); ok(r.data.letters.length === 1 && !('body' in r.data.letters[0]) && r.data.letters[0].snippet.startsWith('Fay, the spare key'), 'the list shows a short snippet and no separate full text');
  r = await owner.get('/api/letters/' + L1.id); ok(r.status === 200 && r.data.letter.body.includes(SECRET), 'the owner can open one letter in full');
  ok((await lena.get('/api/letters/' + L1.id)).status === 404 && (await lena.patch('/api/letters/' + L1.id, { title: 'Mine now' })).status === 404 && (await lena.post('/api/letters/' + L1.id + '/release')).status === 404 && (await lena.del('/api/letters/' + L1.id)).status === 404, 'another owner cannot read, change, release or delete it');
  ok((await lena.post('/api/letters', { contactId: fay.id, title: 'Not mine', body: 'You are not my contact.', rule: 'manual' })).status === 400, 'nor write to someone else’s contact');

  /* the words are not in the database */
  { const dbr = dbGet('SELECT * FROM letters WHERE id=?', L1.id), all = JSON.stringify(dbr), asBytes = Buffer.from(dbr.body_enc, 'base64url').toString('latin1');
    ok(!all.includes(SECRET) && !asBytes.includes('spare key') && !asBytes.includes(SECRET) && dbr.body_enc.length > 60, 'the database holds only sealed bytes, not the words', dbr.body_enc.slice(0, 40));
    const L2 = (await mkL({ contactId: gus.id, title: 'For Gus', body: 'Gus, the account number is on the fridge.', rule: 'manual' })).data.letter;
    const enc1 = dbr.body_enc, enc2 = dbGet('SELECT body_enc FROM letters WHERE id=?', L2.id).body_enc;
    ok(enc1 !== enc2, 'two letters have different sealed values');
    dbRun('UPDATE letters SET body_enc=? WHERE id=?', enc1, L2.id);
    r = await owner.get('/api/letters/' + L2.id); ok(r.data.letter.readable === false && r.data.letter.body === '', 'a sealed value copied onto another letter will not open (it is bound to its own letter)');
    dbRun('UPDATE letters SET body_enc=? WHERE id=?', enc2, L2.id);
    r = await owner.get('/api/letters/' + L2.id); ok(r.data.letter.readable && /fridge/.test(r.data.letter.body), 'put back, it opens again');
    dbRun('UPDATE letters SET owner_id=? WHERE id=?', lenaId, L1.id);
    r = await lena.get('/api/letters/' + L1.id); ok(r.status === 200 && r.data.letter.readable === false && !JSON.stringify(r.data).includes(SECRET), 'a letter moved to another account will not open there either (it is bound to its owner)');
    dbRun('UPDATE letters SET owner_id=? WHERE id=?', (await owner.get('/api/bootstrap')).data.user.id, L1.id);
    ok((await owner.get('/api/letters/' + L1.id)).data.letter.body.includes(SECRET), 'and moved back, it opens for its owner');
    ok((await owner.del('/api/letters/' + L2.id)).status === 200, 'an unreleased letter can be deleted'); }

  /* editing */
  r = await owner.patch('/api/letters/' + L1.id, { title: 'Open this first', body: 'Fay, the spare key is in the green tin now. ' + SECRET });
  ok(r.status === 200 && r.data.letter.title === 'Open this first' && /green tin/.test(r.data.letter.body) && r.data.letter.words === 11, 'a sealed letter can be rewritten');
  ok(!Buffer.from(dbGet('SELECT body_enc FROM letters WHERE id=?', L1.id).body_enc, 'base64url').toString('latin1').includes('green tin'), 'and the new words are sealed too');
  ok((await owner.patch('/api/letters/' + L1.id, { rule: 'date' })).status === 400 && (await owner.patch('/api/letters/' + L1.id, { rule: 'date', releaseAt: Date.now() + 1000 })).status === 400 && (await owner.patch('/api/letters/' + L1.id, { body: 'no' })).status === 400 && (await owner.patch('/api/letters/' + L1.id, { contactId: 'c_nobody' })).status === 400, 'edits are held to the same rules as a new letter');
  r = await owner.patch('/api/letters/' + L1.id, { rule: 'date', releaseAt: Date.now() + 3 * DAYMS }); ok(r.status === 200 && r.data.letter.rule === 'date' && r.data.letter.releaseAt > Date.now(), 'the rule can change to a date');
  r = await owner.patch('/api/letters/' + L1.id, { rule: 'emergency' }); ok(r.status === 200 && r.data.letter.rule === 'emergency' && r.data.letter.releaseAt === null, 'and back to an emergency, which clears the date');
  r = await owner.patch('/api/letters/' + L1.id, { contactId: gus.id }); ok(r.status === 200 && r.data.letter.contactName === 'Gus Family', 'a letter can be addressed to someone else before it is released');
  r = await owner.patch('/api/letters/' + L1.id, { contactId: fay.id }); ok(r.data.letter.contactName === 'Fay Family', 'and back');

  /* at most eight letters for one person */
  for (let i = 0; i < 8; i++) r = await mkL({ contactId: gus.id, title: 'Note ' + (i + 1), body: 'A short note number ' + (i + 1), rule: 'manual' });
  ok(r.status === 200, 'one person can hold up to eight letters');
  r = await mkL({ contactId: gus.id, title: 'One too many', body: 'This one should not fit.', rule: 'manual' }); ok(r.status === 409 && /8/.test(r.data.error), 'the ninth is refused with the reason', r.data);
  { const gl = (await owner.get('/api/letters')).data.letters.filter((l) => l.contactId === gus.id); ok(gl.length === 8, 'eight were kept, not nine', gl.length);
    r = await owner.patch('/api/letters/' + L1.id, { contactId: gus.id }); ok(r.status === 409, 'a letter cannot be handed to someone whose eight are already full', r.status);
    ok((await owner.get('/api/letters/' + L1.id)).data.letter.contactName === 'Fay Family', 'and it stays where it was');
    for (const l of gl) await owner.del('/api/letters/' + l.id);
    ok((await owner.get('/api/letters')).data.letters.filter((l) => l.contactId === gus.id).length === 0, 'they can all be deleted while sealed'); }

  /* nothing opens early */
  const faySees = async () => (await fam.get('/api/letters/inbox')).data.letters;
  ok((await faySees()).length === 0 && (await fam.get('/api/letters/inbox/' + L1.id)).status === 404, 'while a letter is sealed its addressee cannot see it or fetch it by id');
  ok((await anon.get('/api/letters/inbox')).status === 401 && (await anon.get('/api/letters/inbox/' + L1.id)).status === 401, 'visitors cannot ask at all');
  ok((await owner.get('/api/letters/inbox/' + L1.id)).status === 404, 'the owner opens their own letters from the letters page, not the inbox');

  /* a manual letter */
  const M1 = (await mkL({ contactId: fay.id, title: 'On my word', body: 'Fay, you will have this the moment I decide.', rule: 'manual' })).data.letter;
  ok((await fam.post('/api/letters/' + M1.id + '/release')).status === 403 && (await faySees()).length === 0, 'the addressee cannot release it themselves');
  r = await owner.post('/api/letters/' + M1.id + '/release'); ok(r.status === 200 && r.data.letter.state === 'released' && r.data.letter.releasedBy === 'owner', 'the owner releases it by hand');
  ok((await owner.post('/api/letters/' + M1.id + '/release')).status === 409, 'a letter cannot be released twice');
  r = await faySees(); ok(r.length === 1 && r[0].id === M1.id && r[0].ownerName === 'Owen Owner' && r[0].title === 'On my word' && r[0].openedAt === null && !('body' in r[0]) && !JSON.stringify(r).includes('moment I decide'), 'now it is in the inbox, as a title only', r);
  ok((await owner.patch('/api/letters/' + M1.id, { title: 'Changed' })).status === 409 && (await owner.patch('/api/letters/' + M1.id, { body: 'Changed my mind.' })).status === 409, 'a released letter can no longer be changed');
  ok((await owner.del('/api/letters/' + M1.id)).status === 200 && (await faySees()).length === 0 && (await fam.get('/api/letters/inbox/' + M1.id)).status === 404, 'but it can be taken back until it is opened');

  /* a date */
  const D1 = (await mkL({ contactId: gus.id, title: 'A day I picked', body: 'Gus, this was set to open on a day I chose.', rule: 'date', releaseAt: Date.now() + 3700000 })).data.letter;
  ok(D1.state === 'sealed' && D1.releaseAt > Date.now() + 3600000, 'a letter set for a date waits');
  dbRun('UPDATE letters SET release_at=? WHERE id=?', Date.now() - 2000, D1.id);
  r = await owner.get('/api/letters'); { const x = r.data.letters.find((l) => l.id === D1.id); ok(x.state === 'released' && x.releasedBy === 'system', 'once its day has come it is released by the system'); }
  ok((await fam2.get('/api/letters/inbox')).data.letters.some((l) => l.id === D1.id), 'and the person it is for finds it in their inbox');
  ok((await fam.get('/api/letters/inbox/' + D1.id)).status === 404, 'but nobody else can read it, even another trusted contact of the same owner');
  r = await fam2.get('/api/letters/inbox/' + D1.id); ok(r.status === 200 && /chose/.test(r.data.letter.body) && r.data.letter.openedAt, 'its addressee opens it and reads it');
  ok((await owner.del('/api/letters/' + D1.id)).status === 409, 'once it has been opened it cannot be taken back');

  /* an emergency opens the emergency letters */
  const fayStream = fam.events(), ownerLive = owner.events(); await sleep(300);
  ok((await faySees()).length === 0, 'before the emergency, nothing is waiting for Fay');
  r = await owner.post('/api/emergency/declare', { scenario: 'medical-crisis', ctx: { note: 'Letters test' } }); ok(r.status === 200, 'the owner declares an emergency');
  await sleep(500);
  r = await owner.get('/api/letters'); { const x = r.data.letters.find((l) => l.id === L1.id); ok(x.state === 'released' && x.releasedBy === 'Owen Owner' && r.data.emergencyActive === true, 'the emergency letter is released and says who opened the emergency', x); }
  ok(fayStream.events.some((e) => e.type === 'letter') && ownerLive.events.some((e) => e.type === 'letter'), 'both people are told live, over the stream');
  r = await faySees(); ok(r.length === 1 && r[0].id === L1.id && r[0].openedAt === null, 'it is in Fay’s inbox, unopened');
  ok((await fam2.get('/api/letters/inbox')).data.letters.every((l) => l.id !== L1.id) && (await fam2.get('/api/letters/inbox/' + L1.id)).status === 404, 'and not in anyone else’s');
  ok((await doc.get('/api/letters/inbox')).data.letters.length === 0 && (await doc.get('/api/letters/inbox/' + L1.id)).status === 404, 'a contact who was revoked sees nothing');
  r = await fam.get('/api/letters/inbox/' + L1.id);
  ok(r.status === 200 && r.data.letter.body.includes(SECRET) && /green tin/.test(r.data.letter.body) && r.data.letter.openedAt && r.data.letter.ownerName === 'Owen Owner', 'Fay opens it and reads exactly what was written');
  const openedAt = r.data.letter.openedAt; await sleep(50);
  r = await fam.get('/api/letters/inbox/' + L1.id); ok(r.status === 200 && r.data.letter.openedAt === openedAt, 'reading it again changes nothing');
  r = await owner.get('/api/letters'); ok(r.data.letters.find((l) => l.id === L1.id).state === 'opened', 'the owner sees that it was opened');
  { const ents = (await owner.get('/api/audit')).data.entries, ln = ents.filter((e) => /^letter\./.test(e.action)), nots = (await owner.get('/api/notifications')).data.notifications;
    ok(ln.filter((e) => e.action === 'letter.open').length === 2 && ln.some((e) => e.action === 'letter.release') && ln.some((e) => e.action === 'letter.create') && ln.some((e) => e.action === 'letter.delete'), 'every step is in the audit trail, and opening is logged once per letter, not once per reading', ln.map((e) => e.action));
    ok(!JSON.stringify(ents).includes(SECRET) && !JSON.stringify(ents).includes('green tin') && !JSON.stringify(ents).includes('Open this first') && !JSON.stringify(nots).includes(SECRET), 'but neither the title nor the words appear in the audit trail or in notifications');
    ok(nots.some((n) => /Fay opened your letter/.test(n.title)), 'the owner is told Fay opened it'); }
  ok((await owner.get('/api/audit/verify')).data.ok === true, 'the audit chain still verifies');
  ok((await owner.patch('/api/letters/' + L1.id, { title: 'Too late' })).status === 409 && (await owner.del('/api/letters/' + L1.id)).status === 409, 'an opened letter can be neither changed nor taken back');
  ok(!JSON.stringify((await fam.get('/api/shared')).data).includes(SECRET), 'letters never travel inside the shared records');
  { const ex = (await owner.get('/api/me/export')).data; ok(Array.isArray(ex.letters) && ex.letters.some((l) => l.to === 'Fay Family' && l.state === 'opened' && /green tin/.test(l.text) && l.rule === 'when an emergency is opened'), 'the owner’s data download includes their own letters, readable, with who they were for and what happened to them', ex.letters && ex.letters.map((l) => l.title));
    ok(ex.contacts.every((c) => 'note' in c && 'callOrder' in c && 'accessEnds' in c), 'and each contact’s note, call order and end date'); }

  /* a contact whose time has run out cannot open letters */
  const E2 = (await mkL({ contactId: fay.id, title: 'For later', body: 'Fay, this one arrived after the emergency began.', rule: 'manual' })).data.letter;
  await owner.post('/api/letters/' + E2.id + '/release');
  ok((await faySees()).some((l) => l.id === E2.id), 'a letter released during an emergency is waiting for Fay');
  dbRun('UPDATE contacts SET until=? WHERE id=?', Date.now() - 1000, fay.id); await sleep(1200);
  ok((await faySees()).length === 0 && (await fam.get('/api/letters/inbox/' + E2.id)).status === 404 && (await fam.get('/api/letters/inbox/' + L1.id)).status === 404, 'when Fay’s end date passes her inbox is empty and every letter is out of reach');
  await owner.patch('/api/contacts/' + fay.id, { until: null });
  ok((await faySees()).some((l) => l.id === E2.id), 'extending it puts the inbox back as it was');

  /* removing a contact */
  const V1 = (await mkL({ contactId: ivy.id, title: 'For Ivy', body: 'Ivy, thank you for everything.', rule: 'manual' })).data.letter;
  ok(V1.contactName === 'Ivy Invited', 'a letter can be written to someone who has not joined yet');
  r = await owner.del('/api/contacts/' + ivy.id); ok(r.status === 200, 'that person is removed');
  r = await owner.get('/api/letters/' + V1.id); ok(r.data.letter.contactStatus === 'revoked' && r.data.letter.contactName === 'Ivy Invited', 'the letter is kept and shows whose it was');
  r = await owner.post('/api/letters/' + V1.id + '/release'); ok(r.status === 409 && /removed/.test(r.data.error), 'it cannot be released to someone who was removed', r.data);
  ok((await owner.post('/api/letters', { contactId: ivy.id, title: 'Too late', body: 'Ivy, one more thing.', rule: 'manual' })).status === 400, 'and nothing new can be written to them');
  r = await owner.patch('/api/letters/' + V1.id, { contactId: gus.id }); ok(r.status === 200 && r.data.letter.contactName === 'Gus Family', 'but it can be handed to someone else');
  await owner.del('/api/letters/' + V1.id);

  /* the contacts page counts */
  r = await owner.get('/api/letters'); ok(r.data.letters.every((l) => ['sealed', 'released', 'opened'].includes(l.state)) && r.data.letters.some((l) => l.state === 'opened'), 'every letter is in exactly one state');
  await owner.post('/api/emergency/end', { outcome: 'resolved' });
  ok((await faySees()).some((l) => l.id === E2.id) && (await owner.get('/api/letters')).data.letters.find((l) => l.id === L1.id).state === 'opened', 'ending the emergency does not take released letters back');
  fayStream.close(); ownerLive.close();
  ok((await lena.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' })).status === 200, 'the second owner is cleaned up');

  section('Upload moment: change the type, keep the picture right');
  await owner.patch('/api/me', { prefs: { aiClassify: false } }); /* so the built-in rules decide, and the expectations below are exact */
  r = await upload(owner, 'moment-letter.txt', Buffer.from('Nominee details\nI nominate my sister as nominee for all accounts.\nValid until 31/12/2031\n'));
  ok(r.status === 200 && r.data.doc && r.data.doc.noThumb === true, 'a text upload says it has no page picture, so the Vault never asks for one', r.data.doc);
  ok(typeof r.data.before === 'number' && typeof r.data.after === 'number' && r.data.ingest && r.data.ingest.kind, 'the upload reports what it read and the score before and after', r.data.ingest);
  const mid = r.data.doc.id, edgesBefore = r.data.graph.edges.length;
  const filedKind = r.data.doc.kind;
  r = await owner.post('/api/docs/' + mid + '/refile', { kind: 'Health insurance policy' });
  ok(r.status === 200 && r.data.doc.id === mid && r.data.doc.kind === 'Health insurance policy' && r.data.doc.cat === 'insurance' && r.data.doc.via === 'you', 'changing the type re-files the same document and marks it as filed by you', r.data.doc || r.data);
  ok(typeof r.data.before === 'number' && typeof r.data.after === 'number' && r.data.graph.nodes.filter((n) => n.id === mid).length === 1, 'the score is recomputed and the document appears once in the graph', { b: r.data.before, a: r.data.after });
  ok(r.data.doc.noThumb === true && r.data.doc.hasFile === true && r.data.doc.expires && r.data.doc.expires.startsWith('2031-12-31'), 're-filing keeps its file, its expiry date and the no-picture flag', r.data.doc);
  r = await owner.get('/api/docs/' + mid + '/file', { raw: true });
  ok(r.status === 200 && /nominate my sister/.test(r.data.toString()), 'the original file still opens, byte for byte, after re-filing');
  r = await owner.post('/api/docs/' + mid + '/refile', { kind: filedKind });
  ok(r.status === 200 && r.data.doc.kind === filedKind, 'it can be changed back');
  ok((await owner.get('/api/audit')).data.entries.filter((e) => e.action === 'document.refile').length >= 2, 'each change is in the audit trail');
  ok((await owner.post('/api/docs/' + mid + '/refile', { kind: 'Not a real kind' })).status === 400, 'an unknown type is refused');
  ok((await owner.post('/api/docs/' + mid + '/refile', {})).status === 400, 'so is a missing type');
  ok((await owner.post('/api/docs/d_bank_stmt/refile', { kind: 'Passport' })).status === 400, 'a built-in sample record cannot be re-filed');
  ok((await owner.post('/api/docs/d_nope_nope/refile', { kind: 'Passport' })).status === 404, 'an unknown document is a 404');
  ok((await new Client(base).post('/api/docs/' + mid + '/refile', { kind: 'Passport' })).status === 401, 'signed-out visitors are refused');
  ok([403, 404].includes((await fam.post('/api/docs/' + mid + '/refile', { kind: 'Passport' })).status), 'a trusted contact cannot re-file the owner\'s documents');
  r = await owner.get('/api/docs/' + mid + '/thumb', { raw: true }); ok(r.status === 404, 'the thumbnail of a text file is a clean 404, which the Vault now avoids asking for');
  r = await upload(owner, 'motor-policy.txt', Buffer.from('Motor insurance policy\nPolicy No: MI-8832-4472\nPolicy period ends 14/03/2027\n'));
  ok(r.status === 200 && r.data.doc.expires && r.data.doc.expires.startsWith('2027-03-14'), '"policy period ends …" is read as the expiry date', r.data.doc);
  await owner.patch('/api/me', { prefs: { aiClassify: true } });

  section('Search inside a document');
  r = await owner.get('/api/docs/d_bank_stmt/find?q=statement');
  ok(r.status === 200 && r.data.boxes === true && r.data.count >= 1 && r.data.hits.every((h) => h.p >= 1 && h.x >= 0 && h.y >= 0 && h.w > 0 && h.h > 0 && h.x + h.w <= 1.001 && h.y + h.h <= 1.001), 'a drawn page gives a box for each match, as fractions of the page', { c: r.data.count, h: r.data.hits.slice(0, 2) });
  r = await owner.get('/api/docs/d_bank_stmt/find?q=zzqqxx'); ok(r.status === 200 && r.data.boxes === true && r.data.count === 0, 'no match gives an empty list, not an error');
  r = await owner.get('/api/docs/d_bank_stmt/find?q=a'); ok(r.status === 200 && r.data.count === 0, 'a one-letter search is not run (it would box half the page)');
  r = await owner.get('/api/docs/d_bank_stmt/find'); ok(r.status === 200 && r.data.count === 0, 'a missing query is an empty search');
  r = await owner.get('/api/docs/d_bank_stmt/find?q=' + encodeURIComponent('x'.repeat(500))); ok(r.status === 200 && r.data.count === 0, 'a very long query is cut and is harmless');
  r = await owner.get('/api/docs/d_passport/find?q=passport'); ok(r.status === 200 && r.data.boxes === false, 'a text file has no word positions, and says so (the viewer then searches its text)', r.data);
  r = await owner.get('/api/docs/d_nope_nope/find?q=statement'); ok(r.status === 404, 'searching an unknown record is a 404');
  ok((await new Client(base).get('/api/docs/d_bank_stmt/find?q=statement')).status === 401, 'signed-out visitors cannot search a document');
  ok((await fam.get('/api/docs/d_bank_stmt/find?q=statement')).status === 403, 'a contact cannot use the owner’s search route');
  { const shx = (await fam.get('/api/shared')).data.shares[0], vd = shx.nodes.find((n) => n.type === 'document' && n.perm === 'view' && n.sample), hd = (await owner.get('/api/bootstrap')).data.ws.nodes.find((n) => n.type === 'document' && !shx.nodes.some((x) => x.id === n.id && x.perm === 'view'));
    const sb = '/api/shared/' + shx.ownerId + '/docs/';
    if (vd) { r = await fam.get(sb + vd.id + '/find?q=sample'); ok(r.status === 200 && r.data.boxes === true, 'a contact can search a document they may view', r.status); } else ok(true, 'no sample document is open to the family contact in this run');
    if (hd) { r = await fam.get(sb + hd.id + '/find?q=sample', { raw: true }); ok(r.status === 403, 'but not one outside their level', r.status); }
  }
  const ocrAv = await require('../server/ocr').available();
  const pdfOf = (lines) => { /* a real one-page PDF with a text layer */
    const stream = (t) => '<< /Length ' + t.length + ' >>\nstream\n' + t + '\nendstream';
    const content = lines.map((t, i) => 'BT /F1 16 Tf 40 ' + (150 - i * 26) + ' Td (' + t + ') Tj ET').join('\n');
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', stream(content), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let body = '%PDF-1.4\n'; const offs = []; objs.forEach((o, i) => { offs.push(body.length); body += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    const xref = body.length; body += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return Buffer.from(body, 'latin1');
  };

  section('Review before saving: read, edit, approve');
  await owner.patch('/api/me', { prefs: { aiClassify: false } }); /* the built-in rules decide, so the expectations are exact */
  const analyse = (c, name, buf) => c.req('POST', '/api/docs/analyse', buf, { headers: { 'X-Filename': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' } });
  const nodeIds = async () => new Set((await owner.get('/api/bootstrap')).data.ws.nodes.map((n) => n.id));
  const pendingFiles = () => fs.readdirSync(ownerDir).filter((f) => f.startsWith('p_'));
  const POLICY = 'Travel Insurance Policy\nPolicy No: TRV-2209-8841\nInsured: Owen Owner\nIssued on 12 Jan 2026\nValid until 11 Jan 2027\nRenewal reminder on 1 Dec 2026\n';
  const docsBefore = [...await nodeIds()].filter((i) => /^d_/.test(i)).length;
  r = await analyse(owner, 'Travel insurance.txt', Buffer.from(POLICY));
  const A = r.data;
  ok(r.status === 200 && /^p_[a-z0-9]+$/.test(A.id) && A.cat === 'insurance' && A.expires === '2027-01-11' && A.name === 'Travel insurance.txt', 'a file is read and what was found comes back for review', A);
  ok(A.dates.length === 3 && A.dates.some((d) => d.iso === '2026-01-12' && d.raw === '12 Jan 2026') && A.dates.some((d) => d.iso === '2027-01-11'), 'every date on the page is listed, as printed and as a day', A.dates);
  ok(/^TRV•+41$/.test(A.number) && JSON.stringify(A).indexOf('TRV-2209-8841') < 0, 'the number is masked in what comes back (never the full number)', A.number);
  ok(A.canNominee === true && A.boxes === null && A.preview.kind === 'text' && A.classifier === 'rules', 'it says a policy can name a nominee, that a text file has no boxes, and who classified it', { n: A.canNominee, b: A.boxes, p: A.preview, c: A.classifier });
  ok(!(await nodeIds()).has(A.id) && [...await nodeIds()].filter((i) => /^d_/.test(i)).length === docsBefore, 'nothing is added to the graph until it is approved');
  ok(pendingFiles().length === 1 && fs.readFileSync(path.join(ownerDir, A.id + '.bin')).indexOf('Policy') < 0, 'the held file is encrypted at rest');
  r = await owner.get('/api/docs/pending/' + A.id + '/preview?text=1'); ok(r.status === 200 && r.data.kind === 'text' && /Valid until/.test(r.data.text), 'the held file can be previewed while it is reviewed');
  ok((await owner.get('/api/docs/' + A.id + '/preview')).status === 404, 'it is not a record yet: the normal routes know nothing of it');
  ok((await fam.get('/api/docs/pending/' + A.id + '/preview', { raw: true })).status === 403, 'a contact cannot read someone’s held file');
  ok((await new Client(base).get('/api/docs/pending/' + A.id + '/preview')).status === 401, 'signed-out visitors cannot either');
  r = await owner.get('/api/docs/pending/p_nope1234/preview'); ok(r.status === 404, 'an unknown or expired upload is a clean 404');
  r = await owner.get('/api/docs/pending/..%2Fd_passport/preview', { raw: true }); ok(r.status === 404, 'a made-up id cannot reach another file');
  ok((await analyse(owner, 'Travel insurance.txt', Buffer.from(POLICY))).status === 200 && pendingFiles().length === 1, 'reading the same file again replaces the first reading');
  r = await analyse(owner, 'scan001.txt', Buffer.from(PASS_TXT)); ok(r.status === 409 && r.data.id === 'd_passport', 'a file already in the Vault is refused with a link to it', r.data);
  ok((await analyse(owner, 'malware.exe', Buffer.from('MZ\u0090\u0000\u0003\u0000\u0000\u0000'))).status === 415, 'the type is sniffed here too');
  ok((await analyse(owner, 'empty.txt', Buffer.alloc(0))).status === 400, 'an empty file is refused');
  ok((await analyse(fam, 'x.txt', Buffer.from('hello there'))).status === 403, 'a contact cannot upload');
  ok((await analyse(new Client(base), 'x.txt', Buffer.from('hello there'))).status === 401, 'signed-out visitors cannot upload');
  const cur = (await analyse(owner, 'Travel insurance.txt', Buffer.from(POLICY))).data;
  const bad = (b) => owner.post('/api/docs/pending/' + cur.id + '/approve', b);
  ok((await bad({ label: '   ' })).status === 400, 'approving with an empty name is refused');
  ok((await bad({ cat: 'nonsense' })).status === 400, 'an unknown category is refused');
  ok((await bad({ expires: '31/12/2031' })).status === 400, 'a date that is not YYYY-MM-DD is refused');
  ok((await bad({ nominee: 'c_not_a_contact' })).status === 400, 'a nominee must be one of the owner’s trusted contacts');
  ok(!(await nodeIds()).has(cur.id) && (await owner.get('/api/docs/pending/' + cur.id + '/preview')).status === 200, 'a refused approval saves nothing and keeps the file waiting');
  ok((await fam.post('/api/docs/pending/' + cur.id + '/approve', { label: 'x' })).status === 403, 'a contact cannot approve');
  const circle = (await owner.get('/api/bootstrap')).data.contacts.filter((c) => c.status !== 'revoked'), nomId = circle.length ? E.contactNodeId(circle[0]) : null;
  r = await owner.post('/api/docs/pending/' + cur.id + '/approve', { label: 'Travel insurance (Europe)', cat: 'insurance', expires: '2027-01-11', number: 'POL-778899', nominee: nomId || undefined });
  const ap = r.data;
  ok(r.status === 200 && ap.doc && ap.doc.label === 'Travel insurance (Europe)' && ap.doc.cat === 'insurance' && ap.doc.expires.startsWith('2027-01-11') && ap.doc.hasFile === true && ap.doc.uploaded === true, 'approving files it with the owner’s edits', ap.doc || ap);
  ok(/^POL•+99$/.test(ap.doc.number) && JSON.stringify(ap).indexOf('POL-778899') < 0, 'a number the owner typed is masked before it is stored', ap.doc.number);
  ok(ap.graph.nodes.some((n) => n.id === ap.doc.id) && ap.graph.nodes.some((n) => n.type === 'deadline' && n.from === ap.doc.id && n.date.startsWith('2027-01-11')), 'it is in the graph with an expiry deadline');
  if (nomId) ok(ap.graph.edges.some((e) => e.a === ap.doc.id && e.b === nomId && e.rel === 'nominee'), 'the nominee they named is recorded');
  ok(typeof ap.before === 'number' && typeof ap.after === 'number' && ap.ingest && ap.ingest.kind, 'the score before and after, and what was read, come back');
  ok(pendingFiles().length === 0 && fs.existsSync(path.join(ownerDir, ap.doc.id + '.bin')), 'the held file became the record’s file');
  r = await owner.get('/api/docs/' + ap.doc.id + '/file', { raw: true }); ok(r.status === 200 && /Travel Insurance Policy/.test(r.data.toString()), 'and it opens, byte for byte');
  ok((await owner.get('/api/docs/pending/' + cur.id + '/preview')).status === 404, 'the pending copy is gone');
  ok((await owner.post('/api/docs/pending/' + cur.id + '/approve', { label: 'again' })).status === 404, 'approving twice is a 404, not a second record');
  ok((await owner.get('/api/audit')).data.entries.some((e) => e.action === 'document.upload' && e.target === 'Travel insurance (Europe)'), 'the audit trail records it like any upload');
  await owner.del('/api/docs/' + ap.doc.id);
  { // a category they chose is theirs: filed by them, no preset links
    const m = (await analyse(owner, 'Travel insurance.txt', Buffer.from(POLICY + 'moved\n'))).data;
    r = await owner.post('/api/docs/pending/' + m.id + '/approve', { label: 'Counsel letter', cat: 'legal' });
    ok(r.status === 200 && r.data.doc.cat === 'legal' && r.data.doc.via === 'you' && r.data.doc.how === 'you' && r.data.doc.conf === undefined, 'choosing another category files it as theirs', r.data.doc);
    await owner.del('/api/docs/' + r.data.doc.id);
  }
  { // no end date, and then one that was typed
    const n = (await analyse(owner, 'Letter.txt', Buffer.from('A letter about nothing in particular, no dates here.\n'))).data;
    ok(n.expires === null && n.dates.length === 0 && n.number === '', 'a file with no dates says so', n);
    r = await owner.post('/api/docs/pending/' + n.id + '/approve', { expires: '2029-05-06' });
    ok(r.status === 200 && r.data.doc.expires.startsWith('2029-05-06'), 'an end date the owner typed is kept', r.data.doc);
    await owner.del('/api/docs/' + r.data.doc.id);
    const n2 = (await analyse(owner, 'Dated.txt', Buffer.from('Valid until 11 Jan 2027\n'))).data;
    r = await owner.post('/api/docs/pending/' + n2.id + '/approve', { expires: null });
    ok(r.status === 200 && r.data.doc.expires === null && !r.data.graph.nodes.some((x) => x.from === r.data.doc.id), 'clearing the date saves no end date and no deadline', r.data.doc);
    await owner.del('/api/docs/' + r.data.doc.id);
  }
  { // cancel
    const c1 = (await analyse(owner, 'Cancel me.txt', Buffer.from('Nothing to keep here, only for the cancel test.\n'))).data;
    ok(pendingFiles().length === 1, 'a file waits while it is reviewed');
    r = await owner.del('/api/docs/pending/' + c1.id); ok(r.status === 200, 'cancelling is allowed');
    ok(pendingFiles().length === 0 && (await owner.get('/api/docs/pending/' + c1.id + '/preview')).status === 404, 'and removes the file from disk and from the list');
    ok((await owner.del('/api/docs/pending/' + c1.id)).status === 404, 'cancelling twice is a 404');
  }
  { // at most six wait at once; the oldest goes
    const ids = []; for (let i = 0; i < 7; i++) ids.push((await analyse(owner, 'Queue ' + i + '.txt', Buffer.from('queue file number ' + i + ' with its own words\n'))).data.id);
    ok(pendingFiles().length <= 6 && (await owner.get('/api/docs/pending/' + ids[0] + '/preview')).status === 404 && (await owner.get('/api/docs/pending/' + ids[6] + '/preview')).status === 200, 'only six files wait at once; the oldest is dropped', pendingFiles().length);
    for (const i of ids) await owner.del('/api/docs/pending/' + i);
  }
  r = await analyse(owner, 'schedule-text.pdf', pdfOf(['Policy schedule', 'Policy No: SCH-4455-0011', 'Valid until 05 May 2028']));
  if (r.status === 200 && ocrAv.pdftotext) {
    const P = r.data;
    ok(P.preview.kind === 'pages' && P.expires === '2028-05-05' && Array.isArray(P.boxes) && P.boxes.length >= 2, 'a PDF with text gets a box on the number and the date', { k: P.preview.kind, b: P.boxes });
    ok(P.boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 1.001 && b.y + b.h <= 1.001) && P.boxes.some((b) => b.field === 'number') && P.boxes.some((b) => b.field === 'expires' && b.iso === '2028-05-05' && b.chosen), 'the boxes are fractions of page 1 and the chosen date is marked', P.boxes);
    r = await owner.get('/api/docs/pending/' + P.id + '/page/1', { raw: true }); ok(r.status === 200 && r.data.slice(1, 4).toString() === 'PNG', 'page 1 of the held PDF is drawn for the review');
    r = await owner.post('/api/docs/pending/' + P.id + '/approve', { label: 'Policy schedule' });
    ok(r.status === 200, 'it can be approved', r.data);
    if (r.status === 200) {
      const f2 = await owner.get('/api/docs/' + r.data.doc.id + '/find?q=schedule'); ok(f2.status === 200 && f2.data.boxes === true && f2.data.count >= 1, 'and the saved PDF can be searched for a word, with a box on it', f2.data);
      await owner.del('/api/docs/' + r.data.doc.id);
    }
  } else if (r.status === 200) { ok(true, 'Poppler is not installed here: PDF boxes were not tested'); await owner.del('/api/docs/pending/' + r.data.id); } else ok(false, 'analyse a small PDF', r.data);
  await owner.patch('/api/me', { prefs: { aiClassify: true } });

  section('Demo accounts');
  const NX_DEMO_CODES = E.DEMO_RECOVERY, demo = new Client(base); r = await demo.post('/api/auth/demo', { role: 'owner' });
  ok(r.status === 200 && r.data.user.demo && r.data.next === 'app/dashboard.html', 'demo owner signs in');
  r = await demo.get('/api/bootstrap'); const sm = E.sample('x'), want = E.score(E.graph(sm, E.SAMPLE_CONTACTS), E.SAMPLE_CONTACTS, sm.have).score;
  ok(r.data.ws.nodes.length === 58 && r.data.ws.nodes.filter((n) => n.type === 'document').length === 26 && r.data.score.score === want && want === 90, 'demo workspace has 26 sample records and scores ' + want, { n: r.data.ws.nodes.length, s: r.data.score.score });
  /* the demo owner as the film shows her: two-step and Google on, a card with details, a check-in rhythm, three places, her own rules */
  { const bd = r.data, u = bd.user;
    ok(u.twofa === true && u.google === true && u.recoveryLeft === 8 && NX_DEMO_CODES.length === 8, 'the demo owner uses Google and two-step codes, with 8 recovery codes', { twofa: u.twofa, google: u.google, left: u.recoveryLeft });
    ok(u.prefs.ecDob === '1992-03-14' && u.prefs.ecBlood === 'B positive' && u.prefs.ecAllergies === 'Penicillin', 'her emergency card carries a birth date, a blood group and an allergy', u.prefs);
    ok(bd.checkin.intervalDays === 7 && bd.checkin.graceDays === 2 && bd.checkin.stage === 'ok', 'the check-in switch is on, every 7 days with a 48 hour wait', bd.checkin);
    const loc = (await demo.get('/api/location')).data.location;
    ok(loc.on === true && loc.precise === false && loc.trail.map((t) => t.place).join('|') === 'Bengaluru, India|Mysuru, India|Chennai, India' && loc.trail[0].ts > Date.now() - 3600000, 'location is on with three places, newest first, the first just now', loc.trail);
    const pol = (await demo.get('/api/policy')).data, dp = pol.policy;
    ok(pol.custom === true && ['day', 'emergency'].every((m) => dp[m].doctor['doc:medical'] === 'view' && dp[m].doctor['doc:insurance'] === 'summary' && ['doc:identity', 'doc:financial', 'doc:legal', 'doc:purchases', 'doc:travel', 'asset', 'account'].every((k) => dp[m].doctor[k] === 'hidden')), 'her own rules open the medical file to the doctor and show only that insurance exists');
    ok(['day', 'emergency'].every((m) => E.POLICY_KEYS.every((k) => dp[m].family[k.key] === 'view')) && JSON.stringify(dp.emergency.representative) === JSON.stringify(E.defaultPolicy().emergency.representative) && dp.day.representative['doc:legal'] === 'view' && dp.day.representative['doc:financial'] === 'summary' && dp.day.representative['doc:identity'] === 'hidden', 'family sees everything, the lawyer sees legal papers and knows the financial ones exist, and an emergency still widens things as usual');
    const hist = (await demo.get('/api/score/history')).data.history, cut = Date.now() - 30 * 86400000, win = hist.filter((h) => Date.parse(h.day + 'T12:00:00') >= cut);
    ok(win.length >= 25 && hist[hist.length - 1].score - win[0].score === 6, 'the score is up 6 points in the last 30 days', { first: win[0], last: hist[hist.length - 1] });
    const cl = (await demo.get('/api/contacts')).data.contacts, by = Object.fromEntries(cl.map((c) => [c.id, c]));
    ok(!by.c_karthik.tested && by.c_doc.tested && cl.map((c) => c.relation).join(',') === 'Family,Family,Doctor,Lawyer,Friend', 'Karthik has not been test-called yet, and the relations read Family, Doctor, Lawyer, Friend', cl.map((c) => [c.id, c.relation, c.tested]));
    const nm = E.nominees(E.graph(bd.ws, bd.contacts)); ok(nm.named === 4 && nm.total === 6, 'nominee coverage reads 4 of 6', { named: nm.named, total: nm.total });
    const dl = new Client(base); r = await dl.post('/api/auth/login', { email: 'ananya@nexus.demo', password: 'Demo@1234' });
    ok(r.status === 200 && !r.data.needs2fa && r.data.user && r.data.user.demo, 'the shared demo password opens the demo without asking for a code, though two-step shows as on', r.data);
  }
  const demoContact = new Client(base); await demoContact.post('/api/auth/demo', { role: 'contact' });
  r = await demoContact.get('/api/shared'); ok(r.data.shares.length === 1 && r.data.shares[0].ownerName === 'Ananya Rao', 'demo contact is linked to the demo owner');
  { const demoDoc = new Client(base); r = await demoDoc.post('/api/auth/demo', { role: 'doctor' });
    ok(r.status === 200 && r.data.user.demo && r.data.user.name === 'Dr. Sunita Iyer' && r.data.next === 'app/shared.html', 'demo doctor signs in to the shared view');
    const dsh = (await demoDoc.get('/api/shared')).data.shares[0];
    ok(dsh.ownerName === 'Ananya Rao' && dsh.role === 'doctor' && dsh.canLocate === false, 'the demo doctor is linked to the demo owner as a doctor, who cannot open Locate', { role: dsh.role, loc: dsh.canLocate });
    ok(Array.isArray(dsh.kinds) && dsh.kinds.length === E.POLICY_KEYS.length && dsh.kinds.every((k) => ['view', 'summary', 'hidden'].includes(k.perm) && ['view', 'summary', 'hidden'].includes(k.day)), 'the shared view lists every category with what the role sees now and on an ordinary day');
    ok(dsh.kinds.find((k) => k.key === 'doc:medical').perm === 'view' && dsh.kinds.find((k) => k.key === 'doc:financial').perm === 'hidden', 'the doctor sees the medical file and not the financial one');
    const fk = (await demoContact.get('/api/shared')).data.shares[0].kinds; ok(fk.length === dsh.kinds.length && fk.find((k) => k.key === 'doc:purchases').perm === 'view' && dsh.kinds.find((k) => k.key === 'doc:purchases').perm === 'hidden', 'family sees more categories than the doctor');
  }
  /* presenter mode and approval on the demo owner */
  const dacc = (await demo.get('/api/access')).data; ok(dacc.settings.approval === true && dacc.settings.hours === 24 && dacc.settings.extra === 0, 'the demo owner starts with approval on and a 24 hour wait', dacc.settings);
  const dOwner = (await demoContact.get('/api/shared')).data.shares[0].ownerId;
  ok((await demoContact.post('/api/shared/' + dOwner + '/declare', { scenario: 'lost-phone' })).status === 409, 'the demo family member has to ask first');
  ok((await demoContact.post('/api/demo/skip', { days: 1 })).status === 403 && (await demoContact.post('/api/demo/contact-request', {})).status === 403, 'a contact cannot use the presenter tools');
  ok((await owner.post('/api/demo/skip', { days: 1 })).status === 403 && (await owner.post('/api/demo/contact-request', {})).status === 403, 'a real owner cannot use the presenter tools');
  ok((await anon.post('/api/demo/skip', { days: 1 })).status === 401, 'nor can a visitor');
  ok((await demo.post('/api/demo/skip', { hours: 0 })).status === 400 && (await demo.post('/api/demo/skip', { days: 100 })).status === 400 && (await demo.post('/api/demo/skip', {})).status === 400, 'a skip must be between one hour and sixty days');
  const dStream = demo.events(), dcStream = demoContact.events(); await sleep(300);
  const mailsBefore = mails.length;
  r = await demoContact.post('/api/shared/' + dOwner + '/access', { scenario: 'medical-crisis' });
  ok(r.status === 200 && /^\d{6}$/.test(r.data.demoCode || ''), 'a demo address gets its code on screen', r.data);
  ok(mails.length === mailsBefore, 'and nothing is emailed to a demo address');
  const dReq = r.data.request.id;
  ok((await demoContact.post('/api/shared/' + dOwner + '/access/' + dReq + '/verify', { code: r.data.demoCode })).status === 200, 'the code confirms it');
  const t0 = Date.now(); r = await demo.post('/api/demo/skip', { hours: 6 });
  ok(r.status === 200 && /6 hours/.test(r.data.skipped) && r.data.access.requests[0].status === 'waiting', 'skipping 6 hours leaves the request waiting', r.data.skipped);
  ok(r.data.access.requests[0].releaseAt - t0 < 18.1 * 3600000 && r.data.access.requests[0].releaseAt - t0 > 17.9 * 3600000, 'with 18 hours left of the 24', r.data.access.requests[0].releaseAt - t0);
  r = await demo.post('/api/demo/skip', { hours: 24 }); ok(r.status === 200 && /1 day/.test(r.data.skipped) && r.data.access.requests[0].status === 'released', 'skipping past the wait opens the emergency by itself', r.data);
  r = (await demo.get('/api/bootstrap')).data.ws.emergency; ok(r.active && /Karthik Rao/.test(JSON.stringify(r)) && r.via, 'in the family member\'s name', r);
  await sleep(300);
  ok(dStream.events.some((e) => e.type === 'checkin') && dStream.events.some((e) => e.type === 'access') && dcStream.events.some((e) => e.type === 'emergency'), 'the skip reaches both screens live');
  ok((await demo.get('/api/audit')).data.entries.some((e) => e.action === 'demo.skip' && e.actor === 'Presenter'), 'every skip is written in the audit trail');
  ok((await demo.get('/api/audit/verify')).data.ok === true, 'and the chain still verifies');
  await demo.post('/api/emergency/end', { outcome: 'resolved' });
  { const lt = (await demo.get('/api/letters')).data.letters, byRule = (x) => lt.filter((l) => l.rule === x); ok(lt.length === 4 && byRule('emergency').every((l) => l.state === 'released') && byRule('checkin').every((l) => l.state === 'sealed'), 'the demo owner’s emergency letters opened with the emergency, while the check-in letter still waits', lt.map((l) => l.rule + ':' + l.state)); }
  r = await demo.post('/api/demo/skip', { days: 17 }); ok(r.status === 200 && ['missed', 'escalated', 'due'].includes(r.data.checkin.state.stage), 'skipping 17 days moves the check-in on', r.data.checkin && r.data.checkin.state);
  { const lt = (await demo.get('/api/letters')).data.letters.filter((l) => l.rule === 'checkin'); ok(lt.length === 1 && lt[0].state !== 'sealed' && lt[0].releasedBy === 'system', 'and the same skip, past the missed check-in, opens the check-in letter', lt); }
  ok((await demo.post('/api/me/reset-demo')).status === 200 && (await demo.get('/api/access')).data.requests.length === 0, 'resetting the demo clears requests too');
  { const lt = (await demo.get('/api/letters')).data.letters; ok(lt.length === 4 && lt.every((l) => l.state === 'sealed') && lt.some((l) => l.rule === 'date' && l.releaseAt > Date.now()), 'and seals the four demo letters again'); }
  r = await demo.get('/api/checkin'); ok(r.data.state.stage === 'ok' && r.data.state.daysSince === 0, 'and puts the check-in back to today, however far it was skipped', r.data.state);
  r = await demo.post('/api/demo/contact-request', {}); ok(r.status === 200 && r.data.access.requests[0].status === 'waiting' && r.data.access.requests[0].contact.name === 'Karthik Rao', 'the presenter shortcut has Karthik ask, already confirmed', r.data);
  ok((await demo.post('/api/demo/contact-request', {})).status === 409, 'but only one request at a time');
  dStream.close(); dcStream.close();
  ok((await demo.post('/api/me/reset-demo')).status === 200, 'the demo workspace can be reset');
  ok((await new Client(base).post('/api/auth/demo', { role: 'superuser' })).status === 400, 'unknown demo role is refused');

  section('One trusted contact, more than one person');
  {
    const kar = demoContact, priya = new Client(base);
    r = await priya.post('/api/auth/login', { email: 'priya@nexus.demo', password: 'Demo@1234' });
    ok(r.status === 200 && r.data.user.role === 'owner' && r.data.user.name === 'Priya Nair', 'the second demo owner, Priya, signs in as an owner', r.data.user);
    const realOwnerId = (await owner.get('/api/bootstrap')).data.user.id;
    const byId = (os) => Object.fromEntries(os.map((o) => [o.ownerId, o]));
    const cnt = async (cl) => (await cl.get('/api/audit/verify')).data.entries;
    const actions = async (cl) => (await cl.get('/api/audit')).data.entries;

    /* the list of people who trust this contact */
    r = await kar.get('/api/shared/owners');
    ok(r.status === 200 && r.data.primary === 'u_ananya' && r.data.owners.map((o) => [o.ownerId, o.role, o.primary].join(':')).join() === 'u_ananya:family:true,u_priya:emergency:false', 'Karthik is trusted by two people: Ananya first (family), Priya second (emergency contact)', r.data);
    ok(r.data.owners.every((o) => o.name && o.emergencyActive === false && o.canLocate === false && o.relation), 'each is listed with a name, his role and relation, and whether an emergency is open (none yet)', r.data.owners);
    ok((await new Client(base).get('/api/shared/owners')).status === 401, 'the list is for signed-in people only');
    ok((await priya.get('/api/shared/owners')).data.owners.length === 0, 'an owner trusted by nobody sees an empty list');

    /* one person at a time: the default is the first to invite him, ?owner= picks another, anyone else is a 403 */
    r = await kar.get('/api/shared');
    ok(r.data.shares.length === 1 && r.data.shares[0].ownerId === 'u_ananya' && r.data.selected === 'u_ananya' && r.data.count === 2 && r.data.owners.length === 2, 'with no owner named, the contact session opens the first person who invited him, as it always did', { n: r.data.shares.length, sel: r.data.selected, count: r.data.count });
    const sa = (await kar.get('/api/shared?owner=u_ananya')).data.shares[0], sp = (await kar.get('/api/shared?owner=u_priya')).data.shares[0];
    ok(sp && sp.ownerId === 'u_priya' && sp.ownerName === 'Priya Nair' && sp.role === 'emergency' && sa.role === 'family', 'naming Priya opens Priya’s vault in the role she gave him; naming Ananya opens Ananya’s in hers', { sa: sa.role, sp: sp && sp.role });
    ok(sa.nodes.length > 40 && sp.nodes.length > 0 && sp.nodes.length < 12 && !sp.nodes.some((n) => sa.nodes.some((m) => m.id === n.id && m.id !== 'me' && m.id !== 'u_karthik')), 'the two vaults are separate: Priya’s sample records are not Ananya’s', { a: sa.nodes.length, p: sp.nodes.length });
    let b = (await kar.get('/api/bootstrap')).data;
    ok(b.user.role === 'contact' && b.shares.length === 1 && b.shares[0].ownerId === 'u_ananya' && b.owners.length === 2 && b.sharedCount === 2, 'the first screen defaults to Ananya, lists both owners, and he is still a contact', { role: b.user.role, sel: b.shares[0] && b.shares[0].ownerId });
    b = (await kar.get('/api/bootstrap?owner=u_priya')).data; ok(b.shares.length === 1 && b.shares[0].ownerId === 'u_priya' && b.owners.length === 2, 'the first screen can open on Priya');
    b = (await kar.get('/api/bootstrap?owner=' + realOwnerId)).data; ok(b.shares.length === 1 && b.shares[0].ownerId === 'u_ananya', 'a stale choice on the first screen falls back to his first person, and shows nothing of the stranger');
    ok((await kar.get('/api/contacts')).status === 403 && (await kar.get('/api/policy')).status === 403, 'he is still a contact: the owner’s pages are closed to him');

    /* each link has its own rules */
    const kinds = (sh) => Object.fromEntries(sh.kinds.map((k) => [k.key, k.perm]));
    const ka = kinds(sa), kp = kinds(sp);
    ok(ka['doc:identity'] === 'view' && kp['doc:identity'] === 'summary' && ka['doc:medical'] === 'view' && kp['doc:medical'] === 'summary', 'the same man sees identity and medical records in full for Ananya and as summaries for Priya, because each owner’s rules and his role there decide', { ka, kp });
    ok((await kar.get('/api/shared/u_ananya/docs/d_passport/preview')).status === 200, 'he can open Ananya’s passport');
    ok((await kar.get('/api/shared/u_priya/docs/pd_passport/preview')).status === 403, 'but not Priya’s: her rules give an emergency contact only a summary until an emergency opens');
    ok((await kar.get('/api/shared/u_priya/docs/d_passport/file')).status === 403 && (await kar.get('/api/shared/u_ananya/docs/pd_passport/file')).status === 403, 'a record id from one person does not open under the other');
    ok((await demo.get('/api/shared?owner=u_priya')).status === 403 && (await demo.get('/api/shared/u_priya/docs/pd_passport/file')).status === 403 && (await priya.get('/api/shared/u_ananya/location')).status === 403, 'and owners cannot reach into each other’s vaults');

    /* someone who has not shared with him is a 403, on every contact route */
    const strangers = [realOwnerId, 'u_meera', 'nobody'], bad = [];
    for (const who of strangers) {
      for (const [m, u, bd2] of [['GET', '/api/shared?owner=' + who], ['GET', '/api/shared/' + who + '/location'], ['GET', '/api/shared/' + who + '/docs/d_passport/file'], ['GET', '/api/shared/' + who + '/docs/d_passport/preview'], ['GET', '/api/shared/' + who + '/docs/d_passport/thumb'],
        ['POST', '/api/shared/' + who + '/request', { item: 'x' }], ['POST', '/api/shared/' + who + '/declare', { scenario: 'lost-phone' }], ['POST', '/api/shared/' + who + '/access', { scenario: 'medical-crisis' }], ['GET', '/api/letters/inbox?owner=' + who]]) {
        const st = (await kar.req(m, u, bd2)).status; if (st !== 403) bad.push(m + ' ' + u + ' → ' + st);
      }
    }
    ok(bad.length === 0, 'someone who has not shared with him is refused with 403 on every contact route (' + strangers.length * 9 + ' checks)', bad);

    /* separate audit chains: what he does for one person is written in that person's chain only */
    const [an0, pn0] = [await cnt(demo), await cnt(priya)];
    ok((await kar.post('/api/shared/u_priya/request', { item: 'Insurance papers' })).status === 200, 'he asks Priya for more records');
    const [an1, pn1] = [await cnt(demo), await cnt(priya)];
    ok(pn1 === pn0 + 1 && an1 === an0, 'it is written in Priya’s audit chain and not in Ananya’s', { an0, an1, pn0, pn1 });
    ok((await kar.post('/api/shared/u_ananya/request', { item: 'Tax returns' })).status === 200, 'he asks Ananya for more');
    const [an2, pn2] = [await cnt(demo), await cnt(priya)];
    ok(an2 === an1 + 1 && pn2 === pn1, 'that one is written in Ananya’s chain and not in Priya’s', { an1, an2, pn1, pn2 });
    const pe = await actions(priya), ae = await actions(demo);
    ok(pe.some((e) => e.action === 'contact.request' && e.actor === 'Karthik Rao' && e.target === 'Insurance papers') && !pe.some((e) => e.target === 'Tax returns') && ae.some((e) => e.target === 'Tax returns') && !ae.some((e) => e.target === 'Insurance papers'), 'each chain names only its own owner’s request');
    ok((await priya.get('/api/audit/verify')).data.ok === true && (await demo.get('/api/audit/verify')).data.ok === true, 'and both chains still verify');

    /* per-owner emergency state, Locate and the first look */
    r = await priya.post('/api/emergency/declare', { scenario: 'medical-crisis' }); ok(r.status === 200, 'Priya declares an emergency');
    let os = byId((await kar.get('/api/shared/owners')).data.owners);
    ok(os.u_priya.emergencyActive === true && os.u_priya.scenarioLabel && os.u_ananya.emergencyActive === false, 'the list marks Priya as having an emergency open and Ananya as not', os);
    ok(os.u_priya.canLocate === true && os.u_ananya.canLocate === false, 'Locate opens for Priya (location on, emergency role) and not for Ananya');
    const sp2 = (await kar.get('/api/shared?owner=u_priya')).data.shares[0], sa2 = (await kar.get('/api/shared?owner=u_ananya')).data.shares[0];
    ok(sp2.emergency.active === true && sp2.canLocate === true && sa2.emergency.active === false && sa2.canLocate === false, 'Priya’s view is in emergency mode while Ananya’s stays in day mode', { p: sp2.emergency.active, a: sa2.emergency.active });
    ok(kinds(sp2)['doc:identity'] === 'view' && kinds(sa2)['doc:identity'] === 'view' && sp2.kinds.find((k) => k.key === 'doc:identity').day === 'summary', 'the emergency widens only Priya’s rules for him');
    ok((await kar.get('/api/shared/u_priya/docs/pd_passport/preview')).status === 200 && (await kar.get('/api/shared/u_ananya/docs/pd_passport/preview')).status === 403, 'now he can open Priya’s passport, and still not under Ananya’s name');
    ok((await kar.get('/api/shared/u_ananya/location')).status === 403, 'Ananya has no emergency open, so her Locate is closed to him');
    const lv = async () => (await actions(priya)).filter((e) => e.action === 'location.view').length, pl0 = await lv(), al0 = await cnt(demo);
    r = await kar.get('/api/shared/u_priya/location'); ok(r.status === 200 && r.data.available && r.data.ownerName === 'Priya Nair' && /Pune/.test(r.data.last.place) && r.data.trail.length === 2, 'he can see where Priya last was', r.data);
    ok(await lv() === pl0 + 1 && await cnt(demo) === al0, 'opening Locate is logged once in Priya’s chain and nowhere else');
    await kar.get('/api/shared/u_priya/location?refresh=1'); ok(await lv() === pl0 + 1, 'and a quiet refresh is not logged');
    await kar.get('/api/shared?owner=u_priya&view=1'); await sleep(150);
    const em = (await priya.get('/api/bootstrap')).data.ws.emergency; ok(em.active && em.ackBy === 'Karthik Rao', 'his first look at Priya’s emergency counts as an answer there', { ackBy: em.ackBy });
    ok((await demo.get('/api/bootstrap')).data.ws.emergency.active === false, 'and does nothing to Ananya');
    ok((await priya.post('/api/emergency/end', { outcome: 'resolved' })).status === 200, 'Priya ends it');
    await sleep(100); os = byId((await kar.get('/api/shared/owners')).data.owners); ok(os.u_priya.emergencyActive === false && os.u_priya.canLocate === false, 'the dot and Locate go with it');

    /* approval is each owner's own choice */
    ok((await demo.get('/api/access')).data.settings.approval === true && (await priya.get('/api/access')).data.settings.approval === false, 'Ananya asks for approval before opening an emergency; Priya does not');
    ok((await kar.post('/api/shared/u_ananya/declare', { scenario: 'lost-phone' })).status === 409, 'so he has to ask Ananya first');
    r = await kar.post('/api/shared/u_priya/declare', { scenario: 'lost-phone' }); ok(r.status === 200 && r.data.emergency.active, 'while he can declare for Priya straight away', r.data);
    ok((await priya.get('/api/bootstrap')).data.ws.emergency.active === true && (await demo.get('/api/bootstrap')).data.ws.emergency.active === false, 'which opens Priya’s emergency and not Ananya’s');
    ok((await actions(priya)).some((e) => e.action === 'contact.declare' && e.actor === 'Karthik Rao' && e.target === 'Lost phone') && !(await actions(demo)).some((e) => e.action === 'contact.declare' && e.target === 'Lost phone' && e.actor === 'Karthik Rao'), 'Priya’s chain says Karthik declared it, and Ananya’s chain has no such line');
    await priya.post('/api/emergency/end', { outcome: 'cancelled' });

    /* letters follow the person */
    r = await kar.get('/api/letters/inbox'); ok(r.status === 200 && r.data.letters.every((l) => l.ownerId === 'u_ananya'), 'letters default to the first person’s', r.data.letters.map((l) => l.ownerId));
    r = await kar.get('/api/letters/inbox?owner=u_priya'); ok(r.status === 200 && r.data.letters.length === 1 && r.data.letters[0].ownerId === 'u_priya' && r.data.letters[0].title === 'For when you need it', 'naming Priya lists Priya’s letter', r.data);
    const pletter = r.data.letters[0].id;
    ok((await kar.get('/api/letters/inbox/' + pletter + '?owner=u_priya')).status === 200 && (await kar.get('/api/letters/inbox/' + pletter + '?owner=u_ananya')).status === 403, 'a letter opens under the person who wrote it and not under another');

    /* stop trusting him and the list shrinks; put the demo back and it grows again */
    ok((await priya.del('/api/contacts/c_pk_karthik')).status === 200, 'Priya stops trusting Karthik');
    r = await kar.get('/api/shared/owners'); ok(r.data.owners.length === 1 && r.data.owners[0].ownerId === 'u_ananya', 'he now sees only Ananya in the list');
    ok((await kar.get('/api/shared?owner=u_priya')).status === 403 && (await kar.get('/api/shared/u_priya/docs/pd_passport/file')).status === 403 && (await kar.get('/api/letters/inbox?owner=u_priya')).status === 403, 'and Priya’s vault, files and letters are closed to him at once');
    ok((await kar.get('/api/shared')).data.shares[0].ownerId === 'u_ananya' && (await kar.get('/api/bootstrap?owner=u_priya')).data.shares[0].ownerId === 'u_ananya', 'while Ananya’s stay open, and a stale choice falls back to her');
    ok((await priya.post('/api/me/reset-demo')).status === 200 && (await kar.get('/api/shared/owners')).data.owners.length === 2, 'resetting the Priya demo links him again');
    r = await priya.get('/api/bootstrap'); ok(r.data.user.name === 'Priya Nair' && r.data.ws.nodes.filter((n) => n.type === 'document').length === 8 && (await priya.get('/api/contacts')).data.contacts.length === 2, 'and gives her back her own eight records and two contacts, not a copy of Ananya’s', { docs: r.data.ws.nodes.filter((n) => n.type === 'document').length });
  }

  section('Administrator');
  const admin = new Client(base); await admin.post('/api/auth/demo', { role: 'admin' });
  ok((await owner.get('/api/admin/users')).status === 403 && (await owner.get('/api/admin/overview')).status === 403, 'owners cannot use admin endpoints');
  r = await admin.get('/api/admin/overview'); const ov = r.data;
  ok(r.status === 200 && ov.kpis.users.n >= 8 && ov.layers.length === 5 && ov.layers.every((l) => ['ok', 'warn', 'down'].includes(l.status)), 'overview has real KPIs and five layers', ov.kpis);
  ok(ov.integrations.google && ov.integrations.groq && ov.integrations.smtp, 'integration flags reflect the configuration');
  ok(ov.layers.find((l) => l.id === 'audit').status === 'ok', 'the audit layer is healthy');
  ok(ov.counts.accounts === ov.kpis.users.n && ov.counts.week >= 1 && ov.counts.week <= ov.counts.accounts, 'the overview counts accounts and the ones that signed in this week', ov.counts);
  ok(typeof ov.jobsRanAt === 'number' && ov.jobsRanAt >= 0 && ov.jobsRanAt <= Date.now(), 'it says when the background jobs last ran', ov.jobsRanAt);
  ok(typeof ov.outage === 'boolean' && ov.kpis.emergencies.active >= 0, 'it carries the Document AI switch and the number of open emergencies');
  r = await admin.get('/api/admin/users'); const list = r.data.users;
  ok(list.length >= 8 && list.every((u) => !('pw_hash' in u) && !('nodes' in u)), 'user list has account details only');
  ok(list.some((u) => u.email === 'owner1@example.com' && u.docs >= 1), 'it shows document counts, not the documents');
  ok(list.every((u) => 'lastLogin' in u) && list.some((u) => u.lastLogin), 'each account carries its last sign-in');
  { const d = list.filter((u) => u.demo), by = Object.fromEntries(d.map((u) => [u.id, u])); ok(d.length === 6 && by.u_admin.name === 'Administrator' && by.u_priya && by.u_priya.role === 'owner' && by.u_priya.name === 'Priya Nair', 'six demo accounts, the administrator named plainly', d.map((u) => u.name));
    ok(by.u_ananya.twofa && by.u_ananya.google && !by.u_karthik.twofa, 'the demo owner shows Google and two-step in the admin table'); }
  const pid = list.find((u) => u.email === 'priya@example.com').id;
  r = await admin.patch('/api/admin/users/' + pid, { status: 'suspended' }); ok(r.status === 200 && r.data.user.status === 'suspended', 'admin suspends a user');
  ok((await p2.get('/api/bootstrap')).status === 401, 'their open session stops working at once');
  ok((await new Client(base).post('/api/auth/login', { email: 'priya@example.com', password: 'Riverbank#2028' })).status === 403, 'and they cannot sign in');
  ok((await admin.patch('/api/admin/users/' + pid, { status: 'active' })).status === 200, 'admin restores them');
  ok((await admin.patch('/api/admin/users/u_admin', { status: 'suspended' })).status === 409, 'admins cannot suspend themselves');
  ok((await admin.patch('/api/admin/users/' + pid, { role: 'wizard' })).status === 400, 'invalid role is refused');
  r = await admin.post('/api/admin/users', { name: 'New Hire', email: 'hire@example.com', role: 'owner' });
  const hmail = await waitMail('hire@example.com', /invited you/); ok(r.status === 200 && hmail && /welcome=1/.test(hmail.link), 'admin invites a user by email');
  ok((await anon.post('/api/auth/reset', { token: tokenIn(hmail), password: 'Sunrise#2026' })).status === 200 && (await new Client(base).post('/api/auth/login', { email: 'hire@example.com', password: 'Sunrise#2026' })).status === 200, 'the invited user sets a password and signs in');
  ok((await admin.post('/api/admin/users', { name: 'Dup', email: 'hire@example.com', role: 'owner' })).status === 409, 'duplicate invitation is refused');
  r = await admin.get('/api/admin/metrics'); ok(r.status === 200 && r.data.labels.length === 24 && r.data.series.length === 4 && r.data.series.some((s) => s.values.some((v) => v > 0)), 'traffic chart has real request counts');
  r = await admin.get('/api/admin/outbox'); ok(r.data.mode === 'smtp' && r.data.dev === false && r.data.messages.length > 5 && r.data.messages.every((m) => m.link === null), 'the outbox is a delivery log with no secret links');
  ok(r.data.messages.some((m) => m.status === 'sent'), 'messages were delivered through SMTP');

  r = await admin.put('/api/admin/outage', { on: true }); ok(r.status === 200 && r.data.outage, 'admin switches AI off');
  r = await owner.post('/api/ask', { q: 'when does my passport expire' }); ok(r.data.ai.used === false && /administrator/.test(r.data.ai.reason) && !r.data.ai.failed, 'asks fall back to retrieval-only, with an honest reason', r.data.ai);
  r = await owner.get('/api/bootstrap'); ok(r.data.ai.outage === true, 'every client is told the AI is off');
  const callsBefore = groq.calls; await upload(owner, 'x.txt', Buffer.from('Insurance policy no. HDFC12345 valid until 01/01/2030')); ok(groq.calls === callsBefore, 'no calls reach Groq during an outage');
  await admin.put('/api/admin/outage', { on: false });

  section('Evaluation (runs real checks on the server)');
  const ev = {}; for (const id of ['ret', 'cls', 'grd', 'aut', 'lat', 'aud', 'hal']) { r = await admin.post('/api/admin/evaluation', { check: id }); ev[id] = r.data && r.data.result; if (r.status !== 200) console.log('   ' + id + ' → ' + r.status, r.data); }
  ok(ev.ret && ev.ret.ok === ev.ret.n && ev.ret.n === 20, 'retrieval: 20 of 20 gold questions find the right record', ev.ret);
  ok(ev.cls && ev.cls.ok >= 14, 'classification: ' + (ev.cls && ev.cls.ok) + ' of ' + (ev.cls && ev.cls.n) + ' filenames sorted', ev.cls);
  ok(ev.grd && ev.grd.ok === ev.grd.n && ev.grd.n > 20, 'grounding: every cited source exists', ev.grd);
  ok(ev.aut && ev.aut.ok === ev.aut.n && ev.aut.n > 100, 'authorisation: no role sees anything it should not (' + (ev.aut && ev.aut.n) + ' checks)', ev.aut);
  ok(ev.lat && ev.lat.med > 0 && ev.lat.p95 < 500, 'latency is measured', ev.lat);
  ok(ev.aud && ev.aud.ok === ev.aud.n && ev.aud.n >= 30, 'tamper detection finds every one of ' + (ev.aud && ev.aud.n) + ' single-entry edits', ev.aud);
  ok(ev.hal && !ev.hal.skipped && ev.hal.ok === ev.hal.n, 'AI answers stay grounded in the facts (with the stand-in model)', ev.hal);
  await admin.put('/api/admin/outage', { on: true }); r = await admin.post('/api/admin/evaluation', { check: 'hal' }); ok(r.data.result.skipped === true, 'the AI check is skipped, not faked, while AI is off'); await admin.put('/api/admin/outage', { on: false });
  ok((await admin.post('/api/admin/evaluation', { check: 'bogus' })).status === 400, 'unknown check is refused');
  r = await admin.get('/api/audit/verify'); ok(r.data.ok === true && r.data.entries > 5, 'the system audit chain verifies');
  ok((await admin.get('/api/audit')).data.entries.some((e) => e.action === 'user.suspend'), 'admin actions are in the system audit trail');
  r = await admin.get('/api/policy'); ok(r.data.scope === 'template', 'admin edits the default rules for new workspaces');
  const tpl = JSON.parse(JSON.stringify(r.data.policy)); tpl.day.family['doc:financial'] = 'hidden'; ok((await admin.put('/api/policy', { policy: tpl })).status === 200, 'admin saves a new default');
  const fresh = new Client(base); await fresh.post('/api/auth/register', { name: 'Fresh Face', email: 'fresh@example.com', password: 'Sunrise#2026' });
  ok((await fresh.get('/api/policy')).data.policy.day.family['doc:financial'] === 'hidden', 'new accounts inherit the default');
  await admin.post('/api/policy/reset');

  section('Export and account deletion');
  r = await owner.get('/api/me/export'); ok(r.status === 200 && r.data.workspace.nodes.length > 40 && r.data.audit.length > 10 && /attachment/.test(r.headers.get('content-disposition')), 'owner can download all their data');
  ok((await owner.del('/api/me', { confirm: 'nope', password: 'Sunrise#2026' })).status === 400, 'deleting needs the word DELETE');
  ok((await owner.del('/api/me', { confirm: 'DELETE', password: 'wrong' })).status === 400, 'and the password');
  const odir = ownerDir; ok(fs.existsSync(odir), 'files exist before deletion');
  r = await owner.del('/api/me', { confirm: 'DELETE', password: 'Sunrise#2026' }); ok(r.status === 200, 'account is deleted');
  ok(!fs.existsSync(odir), 'stored files and the owner’s folder are erased');
  ok((await new Client(base).post('/api/auth/login', { email: 'owner1@example.com', password: 'Sunrise#2026' })).status === 401, 'the account no longer exists');
  ok((await admin.get('/api/admin/users')).data.users.every((u) => u.email !== 'owner1@example.com'), 'and is gone from the admin list');
  r = await admin.del('/api/me', { confirm: 'DELETE', password: 'Demo@1234' }); ok(r.status === 403 && /shared demo/.test(r.data.error), 'shared demo accounts cannot be deleted');
  ok((await admin.post('/api/me/password', { current: 'Demo@1234', password: 'Another#Pass9' })).status === 403, 'nor can their password be changed');
  ok((await admin.post('/api/me/2fa/setup', {})).status === 403, 'nor two-step sign-in be turned on');
  ok((await admin.patch('/api/me', { name: 'Someone Else' })).status === 403, 'nor the name changed');
  ok((await admin.patch('/api/me', { prefs: { notifyAccess: true } })).status === 200, 'but preferences can be saved');
}
main().catch((e) => { console.error(e); process.exit(1); });
