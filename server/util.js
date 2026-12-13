/* Small helpers: ids, crypto, cookies, request/response, rate limiting, errors. */
'use strict';
const crypto = require('crypto');
const cfg = require('./config');

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);

const uid = (prefix, n) => (prefix || '') + crypto.randomBytes(n || 8).toString('base64url').replace(/[-_]/g, 'x').slice(0, n ? Math.ceil(n * 1.3) : 11);
const token = (n) => crypto.randomBytes(n || 32).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => Date.now();
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/* encryption at rest for uploaded files and extracted text (AES-256-GCM, key derived from the server secret) */
const DATA_KEY = crypto.createHash('sha256').update('nexus-data-key:' + cfg.SECRET).digest();
function encBuf(buf) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', DATA_KEY, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function decBuf(blob) {
  const d = crypto.createDecipheriv('aes-256-gcm', DATA_KEY, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
const encText = (s) => encBuf(Buffer.from(String(s), 'utf8')).toString('base64');
const decText = (s) => { try { return decBuf(Buffer.from(String(s), 'base64')).toString('utf8'); } catch (e) { return ''; } };

/* cookies */
function parseCookies(h) {
  const out = {};
  String(h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function cookie(name, value, o) {
  o = o || {};
  let s = name + '=' + encodeURIComponent(value) + '; Path=/; HttpOnly; SameSite=Lax';
  if (o.maxAge != null) s += '; Max-Age=' + Math.floor(o.maxAge);
  if (cfg.COOKIE_SECURE) s += '; Secure';
  return s;
}

/* request body */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const len = parseInt(req.headers['content-length'] || '0', 10);
    if (len > limit) { req.resume(); return reject(new HttpError(413, 'That file is too large. The limit is ' + Math.round(limit / 1048576) + ' MB.')); }
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { req.destroy(); reject(new HttpError(413, 'That request is too large.')); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, 256 * 1024);
  if (!buf.length) return {};
  try { const v = JSON.parse(buf.toString('utf8')); return v && typeof v === 'object' ? v : {}; } catch (e) { throw bad('The request body is not valid JSON.'); }
}

/* in-memory rate limiter: allow(key, max, windowMs) */
const hits = new Map();
function allow(key, max, windowMs) {
  const t = Date.now(), arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(t); hits.set(key, arr); return true;
}
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) { if (!v.length || t - v[v.length - 1] > 3600000) hits.delete(k); } }, 600000).unref();
/* clears the counters whose key starts with a prefix (tests and the presenter tools use it; nothing in a normal request does) */
function forget(prefix) { for (const k of Array.from(hits.keys())) if (k.startsWith(prefix)) hits.delete(k); }

const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;
const normEmail = (e) => String(e || '').trim().toLowerCase();
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 200);

/* ring buffers for the admin charts */
const metrics = { reqs: [], askMs: [], startedAt: Date.now(), counts: { requests: 0, errors: 0, uploads: 0 } };
function tick() {
  const m = Math.floor(Date.now() / 60000);
  const last = metrics.reqs[metrics.reqs.length - 1];
  if (last && last.m === m) return last;
  const e = { m, n: 0, err: 0, ms: 0 }; metrics.reqs.push(e); if (metrics.reqs.length > 120) metrics.reqs.shift(); return e;
}
function record(ms, isErr) { const b = tick(); b.n++; b.ms += ms; if (isErr) b.err++; metrics.counts.requests++; if (isErr) metrics.counts.errors++; }

/* one job at a time per key, in arrival order, so a read-then-write that waits on the network cannot overwrite a newer save */
const locks = new Map();
function lock(key, fn) {
  const run = (locks.get(key) || Promise.resolve()).then(fn), tail = run.catch(() => {});
  locks.set(key, tail); tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

/* "Passport expires in 41 days", "Health insurance renewal is due in 1 day", "Licence has expired": one sentence for a reminder, from a deadline's label */
function deadlinePhrase(label, days) {
  const m = /^(.*?)\s+(expires?|expiry)$/i.exec(String(label || '').trim()), when = days === 0 ? 'today' : 'in ' + days + (days === 1 ? ' day' : ' days');
  if (m) return days < 0 ? m[1] + ' has expired' : m[1] + ' expires ' + when;
  return days < 0 ? label + ' is overdue' : label + ' is due ' + when;
}

/* RFC 6266: a plain fallback for old clients plus the real UTF-8 name, so "résumé.pdf" downloads as itself */
function disposition(kind, name) {
  const n = String(name || 'file'), ascii = n.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%;]/g, '_');
  return kind + '; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(n).replace(/['()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

/* A calendar day written YYYY-MM-DD, checked for real. "2027-02-29" and "2027-13-01" are not days: they used to roll over into March or throw.
   Returns the same text for a real day (years 1900 to 2200) and null otherwise. */
function validDay(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v)); if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3]; if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return null;
  const t = new Date(Date.UTC(y, mo - 1, d, 12));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? m[0] : null;
}
/* the stored form of a day: noon UTC, so the same date shows in every time zone from UTC-12 to UTC+11 */
function dayToIso(v, what) {
  const k = validDay(v); if (!k) throw bad((what || 'That') + ' is not a real calendar date. Use YYYY-MM-DD, for example 2027-03-31.');
  return k + 'T12:00:00.000Z';
}

module.exports = { validDay, dayToIso, disposition, deadlinePhrase, lock, HttpError, bad, uid, token, sha256, now, safeEq, encBuf, decBuf, encText, decText, parseCookies, cookie, readBody, readJson, allow, forget, EMAIL_RE, normEmail, clean, metrics, record };
