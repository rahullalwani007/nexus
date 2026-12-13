/* NEXUS server entry point: static files, JSON API, security headers, live events. No dependencies. */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const auth = require('./auth');
const audit = require('./audit');
const stats = require('./stats');
const seed = require('./seed');
const jobs = require('./jobs');
const D = require('./domain');
const ai = require('./ai');
const ocr = require('./ocr');
const { match } = require('./router');

require('./api_auth')();
require('./api_app')();
require('./assistant')();
require('./api_admin')();
require('./api_links')();
require('./checkin')();
require('./api_calendar')();
require('./api_ai')();
require('./access')();
require('./letters')();
require('./demo')();

const TRUST_PROXY = /^(1|true|yes|on)$/i.test(process.env.TRUST_PROXY || '');
const ORIGIN = new URL(cfg.APP_URL).origin;

/* ---------- headers ---------- */
const CSP = [
  "default-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client", "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "font-src 'self' data:", "img-src 'self' data: blob: https:", "connect-src 'self' https://accounts.google.com/gsi/", "frame-src 'self' https://accounts.google.com/gsi/ blob:",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"
].join('; ');
function baseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (cfg.COOKIE_SECURE) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
}

/* ---------- JSON helpers ---------- */
function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body === undefined ? {} : body));
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
  res.end(data);
}

/* ---------- API ---------- */
function clientIp(req) {
  if (TRUST_PROXY) { const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (f) return f; }
  return req.socket.remoteAddress || '0.0.0.0';
}
function csrfOk(req) {
  if (req.headers['x-requested-with'] !== 'nexus') return false;
  const o = req.headers.origin;
  if (o && o !== ORIGIN && o !== 'http://' + req.headers.host && o !== 'https://' + req.headers.host) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return true;
}
async function api(req, res, url) {
  const t0 = Date.now(); let status = 200, role = 'anon';
  try {
    const m = match(req.method, url.pathname);
    if (!m.route) throw new U.HttpError(m.pathMatched ? 405 : 404, m.pathMatched ? 'That method is not allowed here.' : 'There is nothing at that address.');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !csrfOk(req)) throw new U.HttpError(403, 'This request was blocked for your safety. Reload the page and try again.');
    const a = auth.authenticate(req), roles = m.route.roles;
    if (a) role = a.user.role;
    if (a && role === 'owner') { const tzh = parseInt(req.headers['x-tz-offset'], 10); if (Number.isFinite(tzh) && tzh >= -840 && tzh <= 840) D.rememberTz(a.user, tzh); }
    if (roles !== 'public') {
      if (!a) throw new U.HttpError(401, 'Sign in to continue.');
      if (Array.isArray(roles) && !roles.includes(a.user.role)) throw new U.HttpError(403, 'Your account does not have access to this.');
    }
    if (!U.allow('api:' + req.ip, 900, 60000)) throw new U.HttpError(429, 'Too many requests. Wait a moment and try again.');
    const c = {
      req, res, url, q: Object.fromEntries(url.searchParams), params: m.params, user: a && a.user, session: a && a.session, ip: req.ip, handled: false,
      json: () => U.readJson(req)
    };
    const out = await m.route.handler(c);
    if (!c.handled) sendJson(res, 200, out);
    else status = res.statusCode;
  } catch (e) {
    if (e instanceof U.HttpError) { status = e.status; sendJson(res, e.status, Object.assign({ error: e.message }, e.extra || {})); }
    else { status = 500; console.error('[error] ' + req.method + ' ' + url.pathname + '\n' + (e && e.stack || e)); sendJson(res, 500, { error: 'Something went wrong on our side. Try again in a moment.' }); }
  }
  const ms = Date.now() - t0;
  if (url.pathname !== '/api/events') { U.record(ms, status >= 500); stats.hit(role); }
  if (status >= 400 && status !== 401 && status !== 404 && !cfg.PROD) console.log('[api] ' + status + ' ' + req.method + ' ' + url.pathname + ' (' + ms + ' ms)');
}

/* ---------- static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.map': 'application/json'
};
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg)/;
const gz = new Map();
function resolveStatic(pathname) {
  let p; try { p = decodeURIComponent(pathname); } catch (e) { return null; }
  if (p.includes('\0') || /(^|\/)\.\.?(\/|$)/.test(p) || /\/\.[^/]/.test(p)) return null;
  if (p.endsWith('/')) p += 'index.html';
  const tryFiles = [p, p + '.html'];
  for (const t of tryFiles) {
    const f = path.join(cfg.PUBLIC, t);
    if (path.relative(cfg.PUBLIC, f).startsWith('..')) return null;
    try { const st = fs.statSync(f); if (st.isFile()) return { file: f, st, rel: t }; } catch (e) { /* next */ }
  }
  return null;
}
/* A short fingerprint of everything under assets/. Pages link to /assets/x.js?v=<fingerprint>, so the browser can keep each file for a year
   and still pick up a change straight away, and moving between pages needs no requests for scripts or styles at all. */
let ver = { at: 0, v: '0' };
function assetVersion() {
  const now = Date.now(); if (now - ver.at < (cfg.PROD ? 60000 : 1000)) return ver.v;
  const h = crypto.createHash('sha1');
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const s2 = fs.statSync(f); h.update(e.name + s2.size + ':' + Math.floor(s2.mtimeMs)); } } })(path.join(cfg.PUBLIC, 'assets'));
  ver = { at: now, v: h.digest('hex').slice(0, 10) }; return ver.v;
}
function serveFile(req, res, file, st, status) {
  const ext = path.extname(file).toLowerCase(), type = MIME[ext] || 'application/octet-stream', isHtml = ext === '.html';
  let body; try { body = fs.readFileSync(file); } catch (e) { res.writeHead(404); return res.end(); }
  let etag;
  if (isHtml) {
    const v = assetVersion(); let html = body.toString('utf8');
    /* signed-in pages load their scripts after boot.js starts. Naming them in the head lets the browser fetch them while the page is still parsing. */
    const m = /data-boot="app"\s+data-load="([\w,/-]+)"/.exec(html);
    if (m) {
      const names = m[1].split(',').filter(Boolean); if (names.indexOf('motion') < 0) names.push('motion');
      html = html.replace('</head>', names.map((n) => '<link rel="preload" as="script" href="/assets/js/' + n + '.js?v=' + v + '">').join('') + '</head>');
    }
    body = Buffer.from(html.replace(/((?:href|src)=")(\/assets\/[^"?]+)(")/g, '$1$2?v=' + v + '$3')); etag = '"' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 16) + '"'; }
  else etag = '"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
  /* the font files never change under the same name, so they are kept for a year without a version tag */
  const versioned = !isHtml && (/(^|&)v=/.test(req.query || '') || /[\\/]assets[\\/]fonts[\\/]/.test(file));
  const h = { 'Content-Type': type, ETag: etag, 'Cache-Control': isHtml ? 'no-cache' : versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' };
  if (isHtml) { h['Content-Security-Policy'] = CSP; }
  if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304, h); return res.end(); }
  const wantGz = COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && body.length > 600;
  if (req.method === 'HEAD') { res.writeHead(status, h); return res.end(); }
  if (wantGz) {
    let z = gz.get(file); if (!z || z.etag !== etag) { z = { etag, buf: zlib.gzipSync(body, { level: 6 }) }; gz.set(file, z); }
    h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; h['Content-Length'] = z.buf.length; res.writeHead(status, h); return res.end(z.buf);
  }
  h['Content-Length'] = body.length; res.writeHead(status, h); res.end(body);
}
function staticFile(req, res, url) {
  /* a share link (/s/<token>) is one page; the token stays out of Referer headers and out of search engines */
  if (/^\/s\/[A-Za-z0-9_-]{20,64}\/?$/.test(url.pathname)) {
    const f = path.join(cfg.PUBLIC, 's.html'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    req.query = ''; return serveFile(req, res, f, fs.statSync(f), 200);
  }
  /* the Timeline page is gone: its score history now lives on the Dashboard */
  if (url.pathname === '/app/timeline.html') { res.writeHead(302, { Location: '/app/dashboard.html?history=1', 'Cache-Control': 'no-store' }); return res.end(); }
  const hit = resolveStatic(url.pathname);
  if (hit) {
    /* the signed-in app needs a session; the browser-side guard also checks the role */
    if (/^app\//.test(hit.rel.replace(/^\//, '')) && /\.html$/.test(hit.file)) {
      const a = auth.authenticate(req);
      if (!a) { res.writeHead(302, { Location: '/login.html?next=' + encodeURIComponent(url.pathname + url.search), 'Cache-Control': 'no-store' }); return res.end(); }
    }
    req.query = url.search.slice(1); return serveFile(req, res, hit.file, hit.st, 200);
  }
  const nf = path.join(cfg.PUBLIC, '404.html');
  if (/\.(js|css|png|jpg|svg|ico|woff2?|map|json)$/i.test(url.pathname) || !fs.existsSync(nf)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
  req.query = ''; serveFile(req, res, nf, fs.statSync(nf), 404);
}

/* ---------- server ---------- */
const server = http.createServer((req, res) => {
  req.ip = clientIp(req);
  baseHeaders(res);
  const cookies = []; res.setCookie = (v) => { cookies.push(v); res.setHeader('Set-Cookie', cookies); };
  let url; try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }
  if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true, uptime: Math.round((Date.now() - U.metrics.startedAt) / 1000) });
  if (url.pathname.startsWith('/api/')) {
    if (req.method === 'OPTIONS') { res.writeHead(204, { Allow: 'GET, POST, PUT, PATCH, DELETE' }); return res.end(); }
    return api(req, res, url);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  staticFile(req, res, url);
});
server.requestTimeout = 120000; server.headersTimeout = 20000; server.keepAliveTimeout = 15000;
server.on('clientError', (err, sock) => { try { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (e) { /* ignore */ } });
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('\nPort ' + cfg.PORT + ' is already in use. Stop the other program, or start NEXUS on another port:\n  PORT=3100 npm start\n');
  else console.error(e);
  process.exit(1);
});

async function main() {
  if (cfg.ALLOW_DEMO) await seed.seedDemo();
  if (!audit.count('system')) audit.append('system', 'system', 'system.start', 'NEXUS started');
  if (cfg.BOOTSTRAP_ADMIN_EMAIL) {
    const u = db.get('SELECT id, role FROM users WHERE email=?', cfg.BOOTSTRAP_ADMIN_EMAIL);
    if (u && u.role !== 'admin') { db.run("UPDATE users SET role='admin' WHERE id=?", u.id); audit.append('system', 'system', 'user.role', cfg.BOOTSTRAP_ADMIN_EMAIL + ' → admin (BOOTSTRAP_ADMIN_EMAIL)'); }
  }
  server.listen(cfg.PORT, cfg.HOST, async () => {
    const t = await ocr.available(), on = (b) => (b ? 'on ' : 'off');
    const ocrOn = t.tesseract && (t.pdftotext || t.pdftoppm);
    console.log('\n  NEXUS is running at ' + cfg.APP_URL + '  (' + (cfg.PROD ? 'production' : 'development') + ')\n');
    console.log('  Google sign-in   ' + (cfg.GOOGLE_CLIENT_ID ? 'on' : 'off   set GOOGLE_CLIENT_ID to turn it on'));
    console.log('  Groq AI          ' + (cfg.GROQ_API_KEY ? 'on   ' + cfg.GROQ_MODELS[0] : 'off   set GROQ_API_KEY (built-in rules are used meanwhile)'));
    console.log('  Email delivery   ' + (cfg.SMTP ? 'on   ' + cfg.SMTP.host : 'off   messages are kept in the outbox' + (cfg.PROD ? '' : ' and printed here')));
    const lack = [t.tesseract ? '' : 'Tesseract', t.pdftotext && t.pdftoppm ? '' : 'Poppler'].filter(Boolean);
    console.log('  Scan reading     ' + (ocrOn && !lack.length ? 'on   Tesseract and Poppler found (everything is read on this computer)' : ocrOn ? 'partly   missing ' + lack.join(' and ') + ' (see the README)' : 'off   missing ' + lack.join(' and ') + ': text files and text PDFs still work, scans are filled in by hand (see the README)'));
    console.log('  Demo accounts    ' + on(cfg.ALLOW_DEMO) + (cfg.ALLOW_DEMO ? '  password Demo@1234' : ''));
    console.log('');
    if (ai.configured()) { /* touch nothing: the first real request tells us whether the key works */ }
    jobs.start();
  });
}
function shutdown() {
  console.log('\nShutting down…');
  stats.flush(); server.close(); setTimeout(() => { try { db.raw.close(); } catch (e) { /* ignore */ } process.exit(0); }, 300).unref();
  server.closeAllConnections && server.closeAllConnections();
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) => console.error('[unhandled] ' + (e && e.stack || e)));
main().catch((e) => { console.error(e); process.exit(1); });
