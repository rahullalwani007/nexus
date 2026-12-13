/* Authentication: scrypt passwords, JWT cookie sessions, Google ID-token verification, TOTP two-factor. */
'use strict';
const crypto = require('crypto');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');

/* ---------- passwords ---------- */
const scrypt = (pw, salt, n) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: n, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16), N = 16384;
  return 'scrypt$' + N + '$' + salt.toString('base64') + '$' + (await scrypt(pw, salt, N)).toString('base64');
}
async function verifyPassword(pw, stored) {
  if (!stored) { await scrypt(pw, Buffer.alloc(16), 16384); return false; } // same cost whether or not the account exists
  const [kind, n, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt') return false;
  const k = await scrypt(pw, Buffer.from(salt, 'base64'), +n), want = Buffer.from(hash, 'base64');
  return k.length === want.length && crypto.timingSafeEqual(k, want);
}
function passwordProblem(pw, email, name) {
  pw = String(pw || '');
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (pw.length > 200) return 'That password is too long.';
  if (/^(password|12345678|qwertyui|11111111|abcdefgh)/i.test(pw)) return 'That password is too easy to guess.';
  const e = String(email || '').split('@')[0].toLowerCase();
  if (e.length > 3 && pw.toLowerCase().includes(e)) return 'Do not use your email name in your password.';
  return null;
}

/* ---------- JWT (HS256) ---------- */
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function signJwt(payload, ttlSec) {
  const body = Object.assign({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSec }, payload);
  const data = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(body);
  return data + '.' + crypto.createHmac('sha256', cfg.SECRET).update(data).digest('base64url');
}
function verifyJwt(tok) {
  const p = String(tok || '').split('.');
  if (p.length !== 3) return null;
  const want = crypto.createHmac('sha256', cfg.SECRET).update(p[0] + '.' + p[1]).digest('base64url');
  if (!U.safeEq(want, p[2])) return null;
  try {
    const h = JSON.parse(Buffer.from(p[0], 'base64url').toString());
    if (h.alg !== 'HS256') return null;
    const body = JSON.parse(Buffer.from(p[1], 'base64url').toString());
    return body.exp && body.exp > Date.now() / 1000 ? body : null;
  } catch (e) { return null; }
}

/* ---------- sessions ---------- */
const COOKIE = 'nx_session';
function createSession(res, userId, req, method) {
  const jti = U.token(16), exp = Date.now() + cfg.SESSION_DAYS * 86400000;
  db.run('INSERT INTO sessions(id,user_id,created,expires,ip,ua,last_seen,method) VALUES(?,?,?,?,?,?,?,?)', jti, userId, Date.now(), exp, req.ip, String(req.headers['user-agent'] || '').slice(0, 200), Date.now(), method || 'password');
  db.run('UPDATE users SET last_login=?, last_active=?, failed=0, locked_until=0 WHERE id=?', Date.now(), Date.now(), userId);
  const jwt = signJwt({ sub: userId, sid: jti }, cfg.SESSION_DAYS * 86400);
  res.setCookie(U.cookie(COOKIE, jwt, { maxAge: cfg.SESSION_DAYS * 86400 }));
  return jti;
}
function clearSession(res) { res.setCookie(U.cookie(COOKIE, '', { maxAge: 0 })); }
function authenticate(req) {
  const c = U.parseCookies(req.headers.cookie)[COOKIE];
  const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
  const body = verifyJwt(c || (bearer && bearer[1]));
  if (!body || !body.sid) return null;
  const s = db.get('SELECT * FROM sessions WHERE id=? AND user_id=?', body.sid, body.sub);
  if (!s || s.revoked || s.expires < Date.now()) return null;
  const user = db.get('SELECT * FROM users WHERE id=?', body.sub);
  if (!user || user.status !== 'active') return null;
  if (Date.now() - (s.last_seen || 0) > 60000) { db.run('UPDATE sessions SET last_seen=? WHERE id=?', Date.now(), s.id); db.run('UPDATE users SET last_active=? WHERE id=?', Date.now(), user.id); }
  return { user, session: s };
}
const revokeAll = (userId, exceptId) => db.run('UPDATE sessions SET revoked=1 WHERE user_id=? AND id<>?', userId, exceptId || '');

/* ---------- one-time tokens (email verification, password reset, invites) ---------- */
function issueToken(kind, userId, payload, ttlMs) {
  const raw = U.token(32);
  db.run('INSERT INTO tokens(hash,user_id,kind,payload,expires) VALUES(?,?,?,?,?)', U.sha256(raw), userId || null, kind, payload ? JSON.stringify(payload) : null, Date.now() + ttlMs);
  return raw;
}
function consumeToken(kind, raw) {
  const t = db.get('SELECT * FROM tokens WHERE hash=? AND kind=?', U.sha256(String(raw || '')), kind);
  if (!t || t.used || t.expires < Date.now()) return null;
  db.run('UPDATE tokens SET used=1 WHERE hash=?', t.hash);
  return { userId: t.user_id, payload: t.payload ? JSON.parse(t.payload) : null };
}

/* ---------- Google sign-in: verify the ID token the browser received from Google Identity Services ---------- */
let jwks = { keys: [], at: 0, ttl: 0 };
async function googleKeys(force) {
  if (!force && jwks.keys.length && Date.now() - jwks.at < jwks.ttl) return jwks.keys;
  const r = await fetch(cfg.GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Could not load Google signing keys (HTTP ' + r.status + ')');
  const m = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  jwks = { keys: (await r.json()).keys || [], at: Date.now(), ttl: (m ? +m[1] : 3600) * 1000 };
  return jwks.keys;
}
async function verifyGoogleToken(idToken) {
  if (!cfg.GOOGLE_CLIENT_ID) throw new U.HttpError(501, 'Google sign-in is not configured on this server.');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new U.HttpError(401, 'That Google sign-in could not be verified.');
  let header, claims;
  try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch (e) { throw new U.HttpError(401, 'That Google sign-in could not be verified.'); }
  if (header.alg !== 'RS256') throw new U.HttpError(401, 'That Google sign-in could not be verified.');
  let keys = await googleKeys(false), jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await googleKeys(true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new U.HttpError(401, 'That Google sign-in could not be verified.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!ok || !aud.includes(cfg.GOOGLE_CLIENT_ID) || !/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss) || !(claims.exp > Date.now() / 1000 - 30) || !claims.sub || !claims.email)
    throw new U.HttpError(401, 'That Google sign-in could not be verified.');
  if (claims.email_verified === false || claims.email_verified === 'false') throw new U.HttpError(401, 'Your Google email address is not verified.');
  return { sub: String(claims.sub), email: U.normEmail(claims.email), name: U.clean(claims.name || claims.email.split('@')[0], 80), picture: claims.picture || null };
}

/* ---------- TOTP (RFC 6238, SHA-1, 6 digits, 30 s) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; }
function b32dec(s) { let bits = ''; for (const c of String(s).replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v >= 0) bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
const newTotpSecret = () => b32enc(crypto.randomBytes(20));
function totpAt(secret, t) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(ctr).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
function verifyTotp(secret, code) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const t = Date.now();
  return [-1, 0, 1].some((d) => U.safeEq(totpAt(secret, t + d * 30000), code));
}
const otpauth = (secret, email) => 'otpauth://totp/NEXUS:' + encodeURIComponent(email) + '?secret=' + secret + '&issuer=NEXUS&digits=6&period=30';
function newRecoveryCodes() { const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').replace(/^(.{5})(.{5})$/, '$1-$2')); return { codes, hashes: codes.map((c) => U.sha256(c)) }; }

function peekToken(kind, raw) {
  const t = db.get('SELECT * FROM tokens WHERE hash=? AND kind=?', U.sha256(String(raw || '')), kind);
  if (!t || t.used || t.expires < Date.now()) return null;
  return { userId: t.user_id, payload: t.payload ? JSON.parse(t.payload) : null };
}

module.exports = { peekToken, hashPassword, verifyPassword, passwordProblem, signJwt, verifyJwt, createSession, clearSession, authenticate, revokeAll, issueToken, consumeToken, verifyGoogleToken, totpAt, verifyTotp, newTotpSecret, otpauth, newRecoveryCodes, COOKIE };
