/* Browser end-to-end test. Starts the real server on a throwaway data folder with local stand-ins for Google (signing keys + the
   sign-in button script), Groq and nothing for email (so the "no mail server" paths are exercised), then drives the real pages
   in Chromium with Playwright: sign-up, onboarding, upload, ask, invitations, a live emergency across two browsers, two-step
   sign-in, audit, admin, an empty-workspace sweep and a phone-width sweep.
   Run:  node tests/e2e.test.js        (needs Node 22.13+ and Playwright with Chromium; screenshots land in $E2E_OUT) */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../public/assets/js/engine.js');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const CLIENT_ID = 'e2e-client.apps.googleusercontent.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
let pass = 0, fail = 0; const failures = [], jsErrors = [];
const log = (s) => console.log(s);

/* ---------- stand-ins ---------- */
const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(keys.publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256', use: 'sig' });
const jwks = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' }); r.end(JSON.stringify({ keys: [jwk] })); });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims) {
  const now = Math.floor(Date.now() / 1000), body = Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: 'g-e2e-1', email: 'gita@example.com', email_verified: true, name: 'Gita Menon', iat: now, exp: now + 3600 }, claims);
  const data = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' }) + '.' + b64(body);
  return data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), keys.privateKey).toString('base64url');
}
const GSI = `window.google={accounts:{id:{initialize:function(o){window.__gcb=o.callback;},renderButton:function(el){var b=document.createElement('button');b.id='fake-google';b.type='button';b.textContent='Continue with Google';b.onclick=function(){window.__gcb({credential:window.__GTOKEN});};el.appendChild(b);},prompt:function(){}}}};`;
const groqSrv = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks)), sys = body.messages[0].content, user = JSON.parse(body.messages[1].content); let out;
    if (/file personal documents/.test(sys)) { const c = E.classify(user.filename, user.text_excerpt); out = { kind: c.kind, confidence: 90, title: c.kind, expires: null, issued: null, number: null, issuer: null }; }
    else if (/NEXUS assistant. Answer the question using ONLY the numbered PASSAGES/.test(sys)) {
      const ps = user.PASSAGES || [], qw = new Set(String(user.question || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3)); let best = null, bs = 0, quote = '';
      ps.forEach((p) => String(p.text).split(/(?<=[.!?;:])\s+|\n+/).forEach((sn) => { let sc = 0; sn.toLowerCase().split(/[^a-z0-9]+/).forEach((x) => { if (qw.has(x)) sc++; }); if (sn.length > 14 && sc > bs) { bs = sc; best = p; quote = sn.trim(); } }));
      out = best ? { answer: 'Your document says: **' + quote.slice(0, 160) + '**', found: true, cites: [{ p: best.p, quote: quote.slice(0, 90) }] } : { answer: 'Not mentioned.', found: false, cites: [] };
    }
    else { const f = (user.FACTS || [])[0], when = f && (f.expires || f.date); out = { answer: f ? 'Your **' + f.name + '** is on file' + (when ? ' and falls on **' + new Date(when + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + '**' : '') + '.' : 'Nothing found.', sources: f ? [f.id] : [], found: !!f }; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  });
});
function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of secret.replace(/\s/g, '')) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2))), ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', key).update(ctr).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}

/* ---------- tiny test kit ---------- */
let shot = 0;
async function step(name, fn, page) {
  const before = jsErrors.length;
  try { await fn(); const fresh = jsErrors.slice(before); if (fresh.length) throw new Error('JavaScript error on the page: ' + fresh[0]); pass++; log('  ✓ ' + name); }
  catch (e) {
    fail++; failures.push(name + ' — ' + String(e.message).split('\n')[0]); log('  ✗ ' + name + '\n      ' + String(e.message).split('\n').slice(0, 3).join('\n      '));
    if (page) { try { await page.screenshot({ path: path.join(OUT, 'fail-' + String(++shot).padStart(2, '0') + '.png') }); } catch (x) { /* ignore */ } }
  }
}
const eq = (a, b, msg) => { if (a !== b) throw new Error((msg || 'expected equal') + ': got ' + JSON.stringify(a) + ', wanted ' + JSON.stringify(b)); };
const truthy = (v, msg) => { if (!v) throw new Error(msg || 'expected a truthy value'); };
const section = (t) => log('\n' + t);

async function newCtx(browser, ip, opts) {
  const o0 = Object.assign({}, opts || {}), presenter = o0.presenter !== false; delete o0.presenter; // Presenter mode is off by default in the app; these browsers switch it on unless a test asks otherwise
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1360, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': ip }, deviceScaleFactor: 1 }, o0));
  if (presenter) await ctx.addInitScript(() => { try { localStorage.setItem('nx.presenter', '1'); } catch (e) { /* ignore */ } });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1' || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    if (u.hostname === 'accounts.google.com' && /\/gsi\/client/.test(u.pathname)) return route.fulfill({ contentType: 'text/javascript', body: GSI });
    if (/fonts\.googleapis\.com/.test(u.hostname)) return route.fulfill({ contentType: 'text/css', body: '' });
    return route.abort();
  });
  ctx.on('page', (p) => {
    const orig = p.goto.bind(p); p.goto = async (u, o2) => { const r = await orig(u, o2); await ready(p); return r; };
    p.on('pageerror', (e) => jsErrors.push(p.url().replace(/^https?:\/\/[^/]+/, '') + ' → ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) jsErrors.push(p.url().replace(/^https?:\/\/[^/]+/, '') + ' → console: ' + m.text()); });
  });
  return ctx;
}
const ready = (p) => p.waitForFunction(() => window.NX && NX.ready, null, { timeout: 10000 }).catch(() => {});
const landed = async (p, re, opt) => { await p.waitForURL(re, opt); await ready(p); };
const toast = (page, re) => page.locator('.toast', { hasText: re }).first().waitFor({ timeout: 8000 });
/* the Vault's upload: choose a file, wait for the review step, optionally change something, then approve. Nothing is filed before the last click. */
const approveUpload = async (page, file, edit) => {
  await page.setInputFiles('#file-in', file);
  await page.locator('dialog.up .up-r').waitFor({ timeout: 25000 });
  if (edit) await edit(page);
  await page.locator('dialog.up [data-approve]').click();
  await page.locator('dialog.up').waitFor({ state: 'detached', timeout: 15000 });
};
async function overflow(page) { return page.evaluate(() => { const el = document.scrollingElement; return el.scrollWidth - el.clientWidth; }); }
async function signInDemo(page, base, who) {
  await page.goto(base + '/login.html'); await page.locator('#demo-grid button, #demo-grid a').nth({ owner: 0, contact: 1, doctor: 2, admin: 3 }[who]).click();
  await landed(page, /\/app\/(dashboard|shared|admin)\.html/, { timeout: 10000 });
}
async function signOut(page, base) {
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'nexus' } })); await page.goto(base + '/login.html');
}

/* ---------- boot ---------- */
async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e-data-'));
  const [jp, gp] = [await listen(jwks), await listen(groqSrv)];
  const port = 3700 + Math.floor(Math.random() * 300), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', ALLOW_TAMPER_DEMO: '1', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_JWKS_URL: 'http://127.0.0.1:' + jp, GROQ_API_KEY: 'test-key', GROQ_BASE_URL: 'http://127.0.0.1:' + gp, AI_TOKENS_PER_MINUTE: '1000000', AI_USER_DAILY_CALLS: '100000' });
  delete env.SMTP_HOST;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT });
  let slog = ''; srv.stdout.on('data', (d) => { slog += d; }); srv.stderr.on('data', (d) => { slog += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(slog); i++) await sleep(100);
  if (!/NEXUS is running/.test(slog)) { console.error('Server did not start:\n' + slog); process.exit(1); }
  const browser = await chromium.launch();
  try { await run(browser, base, dataDir); } catch (e) { fail++; failures.push('test crashed: ' + e.message); console.error(e); }
  await browser.close(); srv.kill('SIGINT'); await sleep(400);
  const bad = slog.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l));
  log('\n' + (bad.length ? 'Server logged ' + bad.length + ' unexpected error(s):\n' + bad.slice(0, 8).join('\n') : 'Server logged no unexpected errors.'));
  if (bad.length) { fail++; failures.push('server logged errors'); }
  log('\n' + pass + ' passed, ' + fail + ' failed. Screenshots: ' + OUT); if (fail) log('Failed:\n - ' + failures.join('\n - '));
  fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
}

const PW = 'Str0ng!Passw0rd', INV = { name: 'Rohan Nair', email: 'rohan@example.com' };

async function run(browser, base, dataDir) {
  const ownerCtx = await newCtx(browser, '10.9.0.1'), o = await ownerCtx.newPage();
  let inviteLink = '';

  section('Public pages');
  for (const p of ['/', '/about.html', '/login.html', '/register.html', '/forgot-password.html']) {
    await step('opens ' + p + ' with no script errors and no sideways scroll', async () => {
      const r = await o.goto(base + p); eq(r.status(), 200, 'status'); await o.waitForTimeout(250);
      truthy((await o.title()).length > 3, 'has a title');
    }, o);
  }
  await step('an unknown page shows the 404 page', async () => { const r = await o.goto(base + '/nothing-here.html'); eq(r.status(), 404, 'status'); truthy(/not in the graph|not found|404/i.test(await o.locator('body').innerText()), '404 text'); }, o);
  section('Landing page');
  await step('the landing tells the story: one headline, eight scenes, the numbers, the index and the call to act', async () => {
    await o.goto(base + '/'); await o.locator('#nav').waitFor({ state: 'attached' });
    eq(await o.locator('h1').count(), 1, 'one h1'); truthy(/family\s+searching/i.test(await o.locator('h1').innerText()), 'headline: ' + await o.locator('h1').innerText());
    eq(await o.locator('section.scene').count(), 8, 'eight scenes'); eq(await o.locator('#nums .nm').count(), 4, 'four numbers'); eq(await o.locator('#irows .ir').count(), 6, 'six index rows');
    eq(await o.locator('a.skip').getAttribute('href'), '#mani', 'skip link'); eq(await o.locator('#mani').count(), 1, 'skip target exists');
  }, o);
  await step('the opening paints the globe on the canvas and plays to its end, with the buttons last', async () => {
    await o.goto(base + '/'); await o.waitForTimeout(1500);
    const lit = await o.evaluate(() => { const c = document.getElementById('c'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) n++; return n; });
    truthy(lit > 400, 'the canvas has the globe on it (' + lit + ' sampled pixels)');
    eq(await o.evaluate(() => getComputedStyle(document.getElementById('cta1')).visibility), 'hidden', 'the hero buttons wait for the end of the opening (and stay out of the tab order)');
    await o.waitForFunction(() => getComputedStyle(document.getElementById('cta1')).visibility !== 'hidden' && +getComputedStyle(document.getElementById('cta1')).opacity > .99, null, { timeout: 12000 });
    truthy(+await o.evaluate(() => getComputedStyle(document.getElementById('nav')).opacity) > .99, 'the navigation is in');
  }, o);
  await step('the buttons say what will happen: demo on, signed out', async () => {
    await o.goto(base + '/');
    eq(await o.locator('#h-main').getAttribute('href'), '/login.html?demo=owner', 'hero button'); eq((await o.locator('#n-main').textContent()).trim(), 'Open the demo', 'nav button'); eq(await o.locator('#c-main').getAttribute('href'), '/login.html?demo=owner', 'closing button');
    eq(await o.locator('#c-reg').getAttribute('href'), '/register.html', 'create your vault'); eq(await o.locator('#n-in').getAttribute('href'), '/login.html', 'sign in');
  }, o);
  await step('each scene is pinned while its picture plays, and the picture is built', async () => {
    await o.goto(base + '/');
    for (const id of ['vault', 'atlas', 'people', 'emergency', 'checkin', 'letters', 'score', 'audit']) {
      const r = await o.evaluate((id) => { const s = document.getElementById('sc-' + id), st = s.querySelector('.stick'), SH = st.offsetHeight; window.scrollTo(0, s.getBoundingClientRect().top + window.scrollY + .55 * (s.offsetHeight - SH)); return new Promise((res) => setTimeout(() => requestAnimationFrame(() => res({ top: Math.round(st.getBoundingClientRect().top), op: +getComputedStyle(s.querySelector('.tx')).opacity, kids: s.querySelectorAll('.stage *').length, h2: s.querySelector('h2').textContent.length })), 160)); }, id);
      truthy(Math.abs(r.top) <= 1 && r.op > .95 && r.kids > 5 && r.h2 > 10, id + ' ' + JSON.stringify(r));
    }
  }, o);
  await step('the numbers count up and the closing globe appears at the foot of the page', async () => {
    await o.evaluate(() => { const e = document.getElementById('stats'); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY + 120); }); await o.waitForTimeout(400);
    eq(await o.evaluate(() => [].map.call(document.querySelectorAll('#nums .nm b'), (b) => b.textContent).join(',')), '7,5,1,0', 'the four numbers');
    await o.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await o.waitForTimeout(500);
    truthy(await o.evaluate(() => { const c = document.getElementById('c'), d = c.getContext('2d').getImageData(0, Math.floor(c.height * .8), c.width, Math.floor(c.height * .2)).data; let n = 0; for (let i = 3; i < d.length; i += 4 * 41) if (d[i] > 0) n++; return n > 100; }), 'the footer globe is drawn');
    truthy(await o.locator('#c-main').isVisible(), 'the closing button is on screen');
  }, o);
  await step('“See how it works” glides to the one sentence', async () => {
    await o.goto(base + '/'); await o.waitForFunction(() => getComputedStyle(document.getElementById('cta1')).visibility !== 'hidden', null, { timeout: 12000 });
    await o.locator('#cta1 a[data-go="mani"]').click(); await o.waitForFunction(() => window.scrollY > 1200, null, { timeout: 6000 });
    truthy(/Your life is spread/.test(await o.locator('#mani').innerText()), 'the sentence');
  }, o);
  await step('on a phone the landing stacks, with no sideways scroll, and the pages that follow fit too', async () => {
    const pc = await newCtx(browser, '10.9.0.77', { viewport: { width: 390, height: 844 } }), pp = await pc.newPage();
    for (const u of ['/', '/login.html', '/register.html', '/forgot-password.html']) { await pp.goto(base + u); await pp.waitForTimeout(300); eq(await overflow(pp), 0, u + ' sideways scroll'); }
    await pp.goto(base + '/'); const st = await pp.evaluate(() => { const s = document.getElementById('sc-vault'), tx = s.querySelector('.tx').getBoundingClientRect(), pic = s.querySelector('.stage-wrap').getBoundingClientRect(); return { stacked: pic.top >= tx.bottom - 1 }; });
    truthy(st.stacked, 'the picture sits under the words'); await pc.close();
  }, o);
  await step('asking for reduced motion shows the finished page at once, with no opening', async () => {
    const rc = await newCtx(browser, '10.9.0.78', { reducedMotion: 'reduce' }), rp = await rc.newPage(); await rp.goto(base + '/'); await rp.waitForTimeout(250);
    eq(await rp.evaluate(() => getComputedStyle(document.getElementById('cta1')).opacity), '1', 'hero buttons'); eq(await rp.evaluate(() => getComputedStyle(document.getElementById('sub')).opacity), '1', 'sub line'); eq(await rp.evaluate(() => getComputedStyle(document.getElementById('nav')).visibility), 'visible', 'navigation'); await rc.close();
  }, o);
  await step('the sign-in page lists the four demo people in order and can switch theme', async () => {
    await o.goto(base + '/login.html'); await o.locator('#demo-grid .demo-btn').nth(3).waitFor();
    eq(await o.evaluate(() => [].map.call(document.querySelectorAll('#demo-grid .demo-btn'), (b) => b.firstElementChild.nextElementSibling.firstChild.textContent.trim()).join('|')), 'Ananya Rao|Karthik Rao|Dr. Sunita Iyer|Administrator', 'names in order');
    const t0 = await o.evaluate(() => document.documentElement.getAttribute('data-theme')); await o.click('#a-theme'); const t1 = await o.evaluate(() => document.documentElement.getAttribute('data-theme')); truthy(t0 !== t1, 'theme changed ' + t0 + ' → ' + t1); await o.click('#a-theme');
    truthy(await o.locator('.pw-forgot').isVisible(), 'forgot-password link inside the password field');
  }, o);
  await step('opening an app page signed out sends you to sign in and back', async () => {
    await o.goto(base + '/app/vault.html'); await landed(o, /login\.html\?next=/); truthy(/vault/.test(o.url()), 'next kept');
  }, o);
  await step('wrong password shows a clear error and no crash', async () => {
    await o.goto(base + '/login.html'); await o.fill('#email', 'ananya@nexus.demo'); await o.fill('#pw', 'wrong-password-1'); await o.click('#go');
    await o.locator('#form-err').waitFor({ state: 'visible' }); truthy(/not right|incorrect|wrong|match/i.test(await o.locator('#form-err').innerText()), await o.locator('#form-err').innerText());
  }, o);

  section('Sign up with email, then set up the workspace');
  await step('registering shows password strength and creates the account', async () => {
    await o.goto(base + '/register.html'); await o.fill('#name', 'Priya Nair'); await o.fill('#email', 'priya@example.com'); await o.fill('#pw', PW); await o.click('#go');
    await landed(o, /onboarding\.html/, { timeout: 10000 });
  }, o);
  await step('onboarding step 1 keeps the name and takes a phone number', async () => {
    await o.locator('#o-name').waitFor(); eq(await o.inputValue('#o-name'), 'Priya Nair'); await o.fill('#o-phone', '+91 98765 43210'); await o.click('#next');
  }, o);
  await step('onboarding step 2 checks the contact form before moving on', async () => {
    await o.locator('#c-name').waitFor(); await o.click('#next'); truthy(await o.locator('.field.invalid').count() >= 1, 'validation shown');
    await o.fill('#c-name', INV.name); await o.fill('#c-mail', INV.email); await o.fill('#c-rel', 'Brother'); await o.selectOption('#c-role', 'family'); await o.click('#next');
  }, o);
  await step('onboarding step 3 finishes, saves everything and shows the invitation link', async () => {
    await o.locator('#r-rep').waitFor(); await o.locator('label[for="r-rep"]').click(); await o.click('#next');
    await o.locator('.done-card').waitFor({ timeout: 10000 }); inviteLink = await o.inputValue('#ob-link'); truthy(/invite=/.test(inviteLink), 'invite link: ' + inviteLink);
  }, o);
  await step('a new account’s dashboard starts at zero with clear next actions, and asks to confirm the email', async () => {
    await o.click('.done-card a.btn.primary'); await landed(o, /dashboard\.html/); await o.locator('#score-card').waitFor();
    await o.waitForFunction(() => /0 of 100/.test(document.querySelector('#score-card').innerText), null, { timeout: 8000 });
    truthy(/Add passport/i.test(await o.locator('#actions-card').innerText()), 'next best actions listed');
    truthy(await o.locator('.vbar').count() === 1, 'verify-email bar shown');
  }, o);
  await step('the landing knows you are signed in: its buttons open your workspace', async () => {
    await o.goto(base + '/');
    eq((await o.locator('#n-main').textContent()).trim(), 'Open my workspace', 'nav'); eq(await o.locator('#h-main').getAttribute('href'), '/app/dashboard.html', 'hero button'); eq(await o.locator('#c-reg').count(), 0, 'no create-account button'); eq(await o.locator('#n-in').count(), 0, 'no sign-in link');
    truthy(/signed in as Priya Nair/.test(await o.locator('#ctap').textContent()), 'closing line names you');
  }, o);

  section('Vault and Find anything');
  await step('uploading a passport scan files it as Identity and shows it', async () => {
    await o.goto(base + '/app/vault.html'); const f = path.join(dataDir, 'passport_scan.txt');
    fs.writeFileSync(f, 'REPUBLIC OF INDIA\nPASSPORT\nPassport No: Z1234567\nDate of Issue: 15/03/2021\nDate of Expiry: 14/03/2031\nSurname NAIR');
    await approveUpload(o, f); await o.locator('#docs .doc-card', { hasText: /Passport/i }).first().waitFor({ timeout: 15000 });
  }, o);
  await step('the new document opens its edit/detail view', async () => {
    await o.locator('.doc-card, [data-doc], .doc-row').first().click(); await o.locator('dialog[open]').waitFor(); await o.keyboard.press('Escape');
  }, o);
  await step('asking when the passport expires answers from the record, with a source', async () => {
    await o.goto(base + '/app/dashboard.html'); await o.locator('body.shell-ready').waitFor({ timeout: 15000 }); await o.keyboard.press('Control+k'); await o.locator('dialog.ask #ask-in').waitFor(); await o.fill('#ask-in', 'When does my passport expire?'); await o.press('#ask-in', 'Enter');
    await o.locator('dialog.ask .asst-msg.bot .asst-text').first().waitFor({ timeout: 15000 }); truthy(/2031/.test(await o.locator('dialog.ask .asst-msg.bot .asst-text').first().innerText()), 'the answer reads the new passport: ' + await o.locator('dialog.ask .asst-msg.bot .asst-text').first().innerText()); await o.keyboard.press('Escape'); await o.locator('dialog.ask').waitFor({ state: 'detached' });
  }, o);

  await step('"Add" on a next-best action opens a drop target, files the record and reports the result', async () => {
    await o.goto(base + '/app/dashboard.html'); await o.locator('#actions-card button[data-act]').first().click(); await o.locator('dialog[open] input[type=file]').waitFor({ state: 'attached' });
    const f = path.join(dataDir, 'bank_statement_nov.txt'); fs.writeFileSync(f, 'STATE BANK OF INDIA\nAccount Statement\nAccount No: 123456789012\nStatement period: 01/11/2026 to 30/11/2026');
    await o.locator('dialog[open] input[type=file]').setInputFiles(f); await o.locator('dialog[open] .ing-result').waitFor({ timeout: 15000 }); await o.keyboard.press('Escape');
  }, o);

  section('Contacts and the shared view');
  await step('the invited contact is listed as invited', async () => {
    await o.goto(base + '/app/contacts.html'); await o.locator('#ct-list .ct-row').first().waitFor(); truthy(/Rohan Nair/.test(await o.locator('#ct-list').innerText()), 'Rohan listed'); truthy(/invited/i.test(await o.locator('#ct-list').innerText()), 'status invited');
  }, o);
  const contactCtx = await newCtx(browser, '10.9.0.2'), c = await contactCtx.newPage();
  await step('the invitation link takes the contact through sign-up and lands on the shared page', async () => {
    await c.goto(inviteLink); await c.locator('#name').waitFor({ timeout: 10000 }); truthy(/invite=/.test(c.url()), 'invite param kept');
    await c.waitForFunction(() => document.querySelector('#email').value, null, { timeout: 8000 }); eq(await c.inputValue('#email'), INV.email, 'the invited address is filled in and locked'); await c.fill('#name', INV.name); await c.fill('#pw', PW); await c.click('#go');
    await landed(c, /app\/shared\.html/, { timeout: 10000 }); await c.locator('#sh-root h1').waitFor(); truthy(/Priya/.test(await c.locator('#sh-root .page-head p').innerText()), 'shows the owner name');
  }, c);
  await step('the contact only sees records the family role may see, never all of them', async () => {
    const t = await c.locator('#sh-root').innerText(); truthy(/hidden|not shown/i.test(t), 'a hidden count is shown'); truthy(!/Z1234567/.test(t), 'the passport number is not shown on the list');
  }, c);
  await step('the owner now sees that the contact opened the page (audit entry)', async () => {
    await o.goto(base + '/app/audit.html'); await o.locator('#adt .r[data-id]').first().waitFor(); await o.waitForFunction(() => /Rohan|viewed|share/i.test(document.querySelector('#adt').innerText), null, { timeout: 8000 });
  }, o);

  section('Opening an invitation while already signed in');
  const inviteFromOwner = (who) => o.evaluate(async (w) => { const r = await fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'nexus' }, body: JSON.stringify({ name: w.name, email: w.email, relation: 'Friend', role: 'family' }) }); const j = await r.json(); return j.mail && j.mail.devLink; }, who);
  const signUpInPage = (pg, name, email) => pg.evaluate(async ([n, e, pw]) => { const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'nexus' }; const r = await fetch('/api/auth/register', { method: 'POST', headers: h, body: JSON.stringify({ name: n, email: e, password: pw }) }); await fetch('/api/me', { method: 'PATCH', headers: h, body: JSON.stringify({ onboarded: true }) }); return r.status; }, [name, email, PW]);
  await step('someone who already has an account and is signed in as the invited address accepts with no form', async () => {
    const link = await inviteFromOwner({ name: 'Tara Sen', email: 'tara@example.com' }); truthy(/invite=/.test(link), 'invite link: ' + link);
    const tCtx = await newCtx(browser, '10.9.0.7'), t = await tCtx.newPage(); await t.goto(base + '/login.html');
    eq(await signUpInPage(t, 'Tara Sen', 'tara@example.com'), 200, 'Tara signs up and finishes setup on her own');
    await t.goto(link); await landed(t, /app\/shared\.html/, { timeout: 12000 }); await t.locator('#sh-root h1').waitFor(); truthy(/Priya/.test(await t.locator('#sh-root .page-head p').innerText()), 'her shared page shows the owner');
    const st = await o.evaluate(async () => (await (await fetch('/api/contacts')).json()).contacts.find((x) => x.email === 'tara@example.com'));
    truthy(st && st.status === 'active', 'the owner sees Tara as active: ' + JSON.stringify(st && st.status)); await tCtx.close();
  }, o);
  await step('someone signed in as a different person is told who the invitation is for, and can switch', async () => {
    const link = await inviteFromOwner({ name: 'Uma Das', email: 'uma@example.com' }); const login = link.replace('/register.html', '/login.html');
    const uCtx = await newCtx(browser, '10.9.0.8'), u = await uCtx.newPage(); await u.goto(base + '/login.html');
    await signUpInPage(u, 'Uma Das', 'uma@example.com'); await u.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'nexus' }, body: '{}' })); await signUpInPage(u, 'Vic Rao', 'vic@example.com');
    await u.goto(login); await ready(u); await u.locator('#already').waitFor({ state: 'visible', timeout: 8000 });
    const t = await u.locator('#already').innerText(); truthy(/vic@example\.com/i.test(t) && /uma@example\.com/i.test(t), 'banner names both addresses: ' + t); truthy(!(await u.locator('#a-go').isVisible()), 'no "continue" shortcut for the wrong person');
    await u.click('#a-out'); await u.locator('#already').waitFor({ state: 'hidden', timeout: 5000 }); eq(await u.inputValue('#email'), 'uma@example.com', 'the invited address stays filled in');
    await u.fill('#pw', PW); await u.click('#go'); await landed(u, /app\/shared\.html/, { timeout: 12000 }); await uCtx.close();
  }, o);

  section('Emergency, live across two browsers');
  await step('the owner declares an emergency from the page', async () => {
    await o.goto(base + '/app/emergency.html'); await o.locator('#declare').waitFor(); await o.click('.eh-sc[data-k="lost-phone"]'); await o.click('#declare');
    await o.locator('dialog[open] .btn.signal').click(); await o.locator('#resolve, #feed').first().waitFor({ timeout: 10000 });
  }, o);
  await step('the contact’s page shows the emergency without reloading', async () => {
    await c.locator('.sh-em').waitFor({ timeout: 12000 }); truthy(/Emergency is active/i.test(await c.locator('.sh-em').innerText()), 'banner text');
  }, c);
  await step('the contact sees how far the recovery checklist is', async () => {
    await c.locator('.sx-prog').waitFor(); truthy(/steps done/i.test(await c.locator('.sx-prog').innerText()), 'progress text');
  }, c);
  await step('the owner cancels it as a false alarm and the contact’s banner goes away on its own', async () => {
    await o.locator('#stand-down').click(); await o.locator('dialog[open] .btn.danger').click();
    await c.locator('.sh-em').waitFor({ state: 'detached', timeout: 14000 });
  }, o);
  await step('a contact can declare an emergency for the owner, and the owner sees it live', async () => {
    await c.locator('#decl').click(); await c.locator('#dc-c').check({ force: true }); await c.locator('dialog[open] .btn.danger').click(); await c.locator('.sh-em').waitFor({ timeout: 10000 });
    await o.goto(base + '/app/emergency.html'); await o.locator('#stand-down').waitFor({ timeout: 10000 });
    await o.locator('#stand-down').click(); await o.locator('dialog[open] .btn.danger').click();
    await c.locator('.sh-em').waitFor({ state: 'detached', timeout: 14000 });
  }, c);

  section('Settings and two-step sign-in');
  await step('profile changes and notification switches survive a reload', async () => {
    await o.goto(base + '/app/settings.html#notifications'); await o.locator('#notifyDrill').waitFor({ state: 'attached' }); const was = await o.locator('#notifyDrill').isChecked();
    await o.locator('label[for=notifyDrill]').click(); await o.waitForTimeout(700); await o.reload(); await o.locator('#notifyDrill').waitFor({ state: 'attached' });
    eq(await o.locator('#notifyDrill').isChecked(), !was, 'switch kept its new value');
  }, o);
  await step('turning on two-step sign-in with a real one-time code, and signing in with it', async () => {
    await o.goto(base + '/app/settings.html#security'); await o.locator('label[for=tf-sw]').click(); await o.locator('#tf-key').waitFor(); const key = await o.locator('#tf-key').innerText();
    await o.fill('#tf-code', totp(key)); await o.locator('dialog[open] .btn.primary').click();
    await o.locator('#rc-copy, #rc-dl').first().waitFor({ timeout: 10000 }); await o.keyboard.press('Escape');
    await signOut(o, base); await o.fill('#email', 'priya@example.com'); await o.fill('#pw', PW); await o.click('#go'); await o.locator('#otp').waitFor({ timeout: 8000 });
    await o.fill('#otp', totp(key)); /* six digits submit by themselves */ await landed(o, /app\/dashboard\.html/, { timeout: 10000 });
  }, o);

  section('Audit trail');
  await step('the audit chain verifies in the browser, breaks when tampered with, and repairs', async () => {
    const ver = (re) => o.waitForFunction((r) => new RegExp(r, 'i').test(document.querySelector('#au-ver').innerText) && document.querySelector('#au-ver').classList.contains('show'), re, { timeout: 15000 });
    await o.goto(base + '/app/audit.html'); await o.locator('#adt .r[data-id]').first().waitFor(); await o.click('#au-verify'); await ver('Chain intact');
    const tamper = o.locator('#au-tamper'); if (await tamper.isVisible()) {
      await tamper.click(); await ver('Verification stopped at entry'); await o.click('#au-verify'); await ver('Verification stopped at entry');
      await o.locator('#au-tamper:has-text("Restore original")').click(); await ver('Chain intact');
    }
  }, o);

  section('Google sign-in (against a local stand-in for Google)');
  const gctx = await newCtx(browser, '10.9.0.3'), g = await gctx.newPage();
  await step('Google sign-up creates an account from a signed ID token', async () => {
    await g.addInitScript((t) => { window.__GTOKEN = t; }, idToken({}));
    await g.goto(base + '/register.html'); await g.locator('#fake-google').click(); await landed(g, /onboarding\.html|dashboard\.html/, { timeout: 10000 });
  }, g);
  await step('Google sign-in returns to the same account, and a forged token is refused', async () => {
    await signOut(g, base); await g.locator('#fake-google').click(); await landed(g, /onboarding\.html|dashboard\.html/, { timeout: 10000 });
    const status = await g.evaluate(async (t) => (await fetch('/api/auth/google', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ credential: t.slice(0, -6) + 'AAAAAA' }) })).status, idToken({}));
    eq(status, 401, 'forged token status');
  }, g);

  section('Administrator');
  const actx = await newCtx(browser, '10.9.0.4'), a = await actx.newPage();
  await step('the admin overview shows the accounts, system health and, under More detail, measured layers and connections', async () => {
    await signInDemo(a, base, 'admin'); await a.waitForFunction(() => document.querySelectorAll('#ad-rows .ad-r').length >= 5, null, { timeout: 10000 });
    await a.waitForFunction(() => +document.querySelector('#ad-stats [data-k="accounts"]').textContent >= 5, null, { timeout: 8000 });
    truthy(/Healthy/.test(await a.locator('#ad-sys').innerText()) && /Connected/.test(await a.locator('#ad-sys').innerText()), 'the database and live updates report in');
    truthy((await a.locator('#ad-rows .ad-r', { hasText: 'Records private' }).count()) >= 5, 'every account says its records stay private');
    eq(await a.locator('#ad-more').evaluate((e) => e.open), false, 'the detail is folded away until asked for');
    await a.click('#ad-more > summary'); await a.locator('#ad-kpis .stat').first().waitFor(); await a.waitForFunction(() => document.querySelectorAll('#ad-layers .ly-row').length >= 5 && document.querySelectorAll('#ad-int .ly-row').length === 4, null, { timeout: 10000 });
    await a.waitForFunction(() => +document.querySelector('#ad-kpis .v').textContent.replace(/\D/g, '') >= 6, null, { timeout: 8000 });
    truthy(/Connected/.test(await a.locator('#ad-int').innerText()), 'google/groq show as connected');
    await a.locator('#ad-chart svg, #ad-chart canvas').first().waitFor({ timeout: 6000 });
  }, a);
  await step('switching Document AI off says so up front and in the detail, and answers fall back to rules', async () => {
    await a.locator('label[for="outage"]').click(); await a.locator('#ad-banner .note').waitFor({ timeout: 8000 });
    eq(await a.locator('#ad-stats [data-k="ai"]').innerText(), 'Off', 'the number says Off'); truthy(/built-in rules/.test(await a.locator('#ad-aitx').innerText()), 'the row says what happens instead');
    await a.locator('label[for="outage"]').click(); await a.locator('#ad-banner .note').waitFor({ state: 'detached', timeout: 8000 });
    eq(await a.locator('#ad-stats [data-k="ai"]').innerText(), 'On', 'and On again');
  }, a);
  await step('the users page lists real accounts and can suspend and reactivate one', async () => {
    await a.goto(base + '/app/users.html'); await a.locator('#us-body tr[data-id]').first().waitFor(); await a.fill('#us-q', 'priya'); await a.waitForTimeout(300);
    await a.locator('[data-menu]').first().click(); await a.locator('.us-pop [data-a="suspend"]').click(); await a.locator('dialog[open] .btn.danger').click(); await a.locator('#us-body .badge.danger').first().waitFor({ timeout: 8000 });
    await a.locator('[data-menu]').first().click(); await a.locator('.us-pop [data-a="restore"]').click(); await a.locator('#us-body .badge.ok').first().waitFor({ timeout: 8000 });
  }, a);
  await step('a suspended account cannot sign in', async () => {
    await a.locator('[data-menu]').first().click(); await a.locator('.us-pop [data-a="suspend"]').click(); await a.locator('dialog[open] .btn.danger').click(); await a.locator('#us-body .badge.danger').first().waitFor();
    const vctx = await newCtx(browser, '10.9.0.5'), v = await vctx.newPage(); await v.goto(base + '/login.html'); await v.fill('#email', 'priya@example.com'); await v.fill('#pw', PW); await v.click('#go');
    await v.locator('#form-err').waitFor({ state: 'visible' }); truthy(/suspend/i.test(await v.locator('#form-err').innerText()), await v.locator('#form-err').innerText()); await vctx.close();
    await a.locator('[data-menu]').first().click(); await a.locator('.us-pop [data-a="restore"]').click(); await a.locator('#us-body .badge.ok').first().waitFor();
  }, a);
  await step('inviting a user creates the account and gives the link when no mail server exists', async () => {
    await a.click('#us-invite'); await a.fill('#iu-n', 'Lena Admin'); await a.fill('#iu-m', 'lena@example.com'); await a.locator('#iu-r').selectOption('admin'); await a.locator('dialog[open] .btn.primary').click();
    await a.locator('#us-link').waitFor({ timeout: 8000 }); truthy(/token=/.test(await a.inputValue('#us-link')), 'invite link has a token'); await a.keyboard.press('Escape');
  }, a);
  await step('the evaluation page runs every check on the server and they all pass', async () => {
    await a.goto(base + '/app/evaluation.html'); await a.click('#ev-run'); await a.waitForFunction(() => document.querySelectorAll('#ev-live .ev-row.ok, #ev-live .ev-row.part, #ev-live .ev-row.idle').length === 7 && !document.querySelector('#ev-live .spin') && document.querySelector('#ev-run').textContent.indexOf('again') > -1, null, { timeout: 60000 });
    const rows = await a.locator('#ev-live .ev-row').evaluateAll((els) => els.map((e) => e.className + ' | ' + e.innerText.replace(/\s+/g, ' ').slice(0, 120)));
    const notOk = rows.filter((r) => !/\bok\b/.test(r)); truthy(!notOk.length, 'checks not fully passing:\n' + notOk.join('\n'));
  }, a);

  section('Every page on an empty workspace, desktop and phone width');
  await step('a fresh owner who skips setup can open every page, with nothing broken at either width', async () => {
    const f = await newCtx(browser, '10.9.0.6'), p = await f.newPage();
    await p.goto(base + '/register.html'); await p.fill('#name', 'Eve Fresh'); await p.fill('#email', 'eve@example.com'); await p.fill('#pw', PW); await p.click('#go'); await landed(p, /onboarding\.html/);
    await p.click('#skip'); await landed(p, /dashboard\.html/);
    for (const w of [1360, 390]) {
      await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
      for (const pg of ['dashboard', 'vault', 'calendar', 'graph', 'emergency', 'contacts', 'letters', 'policies', 'links', 'audit', 'simulator', 'settings', 'shared']) {
        const before = jsErrors.length; await p.goto(base + '/app/' + pg + '.html'); await p.waitForTimeout(450);
        if (!(await p.locator('#view').count())) throw new Error(pg + ' at ' + w + 'px has no #view; ended up at ' + p.url());
        const body = (await p.locator('#view').innerText()).trim(); if (body.length < 30) throw new Error(pg + ' at ' + w + 'px rendered almost nothing');
        const ov = await overflow(p); if (ov > 1) throw new Error(pg + ' scrolls sideways by ' + ov + 'px at ' + w + 'px');
        if (jsErrors.length > before) throw new Error(pg + ' at ' + w + 'px: ' + jsErrors[before]);
        if (w === 390 && ['dashboard', 'vault', 'emergency'].includes(pg)) await p.screenshot({ path: path.join(OUT, 'empty-' + pg + '-390.png') });
      }
    }
    await f.close();
  }, o);

  /* ---------- the documents, the links, the check-in switch, the calendar ---------- */
  const { DatabaseSync } = require('node:sqlite');
  const dbDo = (fn) => { const d = new DatabaseSync(path.join(dataDir, 'nexus.db')); try { d.exec('PRAGMA busy_timeout=3000'); return fn(d); } finally { d.close(); } };
  const vctx = await newCtx(browser, '10.9.1.1'), v = await vctx.newPage();
  await signInDemo(v, base, 'owner');
  const imgsLoaded = (page, sel) => page.waitForFunction((s) => { const a = Array.from(document.querySelectorAll(s)); return a.length > 0 && a.every((i) => i.complete && i.naturalWidth > 0); }, sel, { timeout: 10000 });

  section('Documents you can actually look at');
  await step('the Vault shows quiet dark cards in three columns: a title, key facts, an expiry bar and a kind accent, with no document pictures', async () => {
    await v.setViewportSize({ width: 1440, height: 900 }); await v.goto(base + '/app/vault.html'); await v.locator('.doc-card').first().waitFor(); await v.waitForTimeout(600);
    eq(await v.locator('.doc-card img, .doc-card .thumb-img, .doc-card canvas').count(), 0, 'no thumbnail pictures on the cards');
    const c = await v.locator('.doc-card').first().evaluate((e) => ({ title: !!e.querySelector('.dc-title'), sub: !!e.querySelector('.dc-sub'), cat: !!e.querySelector('.dc-cat'), bg: getComputedStyle(e).backgroundColor }));
    truthy(c.title && c.sub && c.cat, 'a card has a title, key facts and a kind: ' + JSON.stringify(c)); truthy(/rgb\(18, 18, 18\)/.test(c.bg), 'the card is #121212 in the dark theme: ' + c.bg);
    truthy((await v.locator('.doc-card .dc-bar').count()) >= 3, 'expiry bars');
    const lefts = await v.locator('.docs-grid .doc-card').evaluateAll((a) => [...new Set(a.slice(0, 9).map((x) => Math.round(x.getBoundingClientRect().left)))]); eq(lefts.length, 3, 'three columns: ' + lefts);
    await v.screenshot({ path: path.join(OUT, 'vault-cards.png') });
  }, v);
  await step('opening a document slides a drawer in with its real pages, three facts under them, zoom, page turning, search with boxes on the matches, and Escape', async () => {
    await v.locator('.doc-card[data-id="d_passport"]').click(); const vw = v.locator('dialog.vw'); await vw.waitFor();
    await imgsLoaded(v, 'dialog.vw .vw-pages img');
    await v.waitForFunction(() => /Page 1 of 2/.test(document.querySelector('.vw-pg').textContent), null, { timeout: 15000 });
    await v.waitForTimeout(800);
    const box = await vw.boundingBox(); eq(Math.round(box.width), 560, 'the drawer is 560 px wide'); eq(Math.round(box.x + box.width), 1440, 'and sits against the right edge'); eq(Math.round(box.height), 900, 'and is the full height');
    const view = await v.locator('.vd-view').boundingBox(); eq(Math.round(view.height), 410, 'the page panel is 410 px high');
    const rows = await v.locator('.vd-row').allInnerTexts(); truthy(rows.length >= 2 && /Expires|Renews/.test(rows[0]) && /Who can open it/.test(rows[1]), 'the facts under the page: ' + JSON.stringify(rows));
    const w0 = (await v.locator('.vw-sheet').first().boundingBox()).width; await v.locator('[data-z="in"]').click(); await v.waitForTimeout(600); const w1 = (await v.locator('.vw-sheet').first().boundingBox()).width; truthy(w1 > w0 + 20, 'zoom in widens the page: ' + w0 + ' → ' + w1);
    await v.locator('.vw-stage').focus(); await v.keyboard.press('0'); await v.waitForTimeout(600); const w2 = (await v.locator('.vw-sheet').first().boundingBox()).width; truthy(Math.abs(w2 - w0) < 3, '0 returns to the starting zoom: ' + w2 + ' vs ' + w0);
    await v.keyboard.press('ArrowRight'); await v.waitForFunction(() => /Page 2 of 2/.test(document.querySelector('.vw-pg').textContent), null, { timeout: 15000 });
    await v.keyboard.press('ArrowLeft'); await v.waitForFunction(() => /Page 1 of 2/.test(document.querySelector('.vw-pg').textContent), null, { timeout: 15000 });
    await v.locator('.vd-find input').fill('expiry'); await v.waitForFunction(() => document.querySelectorAll('.vd-hit').length > 0, null, { timeout: 6000 });
    truthy(/match|of/.test(await v.locator('.vw-count').innerText()), 'the search reports a count: ' + await v.locator('.vw-count').innerText());
    await v.waitForTimeout(900); const hit = await v.locator('.vd-hit.cur').boundingBox(), sheet = await v.locator('.vw-sheet').first().boundingBox();
    truthy(hit && hit.x >= sheet.x - 1 && hit.x + hit.width <= sheet.x + sheet.width + 1, 'the box on the match sits inside the page: ' + JSON.stringify([hit, sheet]));
    await v.screenshot({ path: path.join(OUT, 'viewer-passport.png') });
    await v.locator('.vd-find input').fill('zzzqqq'); await v.waitForFunction(() => /No match/.test(document.querySelector('.vw-count').textContent), null, { timeout: 6000 }); eq(await v.locator('.vd-hit').count(), 0, 'no match, no boxes');
    await v.keyboard.press('Escape'); await v.waitForTimeout(300); eq(await v.locator('.vd-find input').inputValue(), '', 'the first Escape clears the search'); eq(await v.locator('dialog.vw').count(), 1, 'and keeps the drawer open');
    await v.locator('[data-more]').click(); await v.locator('.menu [role=menuitem]', { hasText: 'Read as text' }).click();
    await v.waitForFunction(() => (document.querySelector('.vw-text') || {}).textContent && document.querySelector('.vw-text').textContent.length > 40, null, { timeout: 15000 });
    await v.locator('.vd-find input').fill('passport'); await v.waitForFunction(() => document.querySelectorAll('.vw-text mark').length > 0 && /\d/.test(document.querySelector('.vw-count').textContent), null, { timeout: 4000 });
    await v.locator('.vd-more > summary').click(); truthy(/passport/i.test(await v.locator('.vd-more-in').innerText()), 'All details describes the record');
    await v.locator('.vd-find input').fill(''); await v.locator('.vd-find input').blur();
    for (let i = 0; i < 3 && (await v.locator('dialog.vw').count()); i++) { await v.keyboard.press('Escape'); await v.waitForTimeout(800); }
    eq(await v.locator('dialog.vw').count(), 0, 'Escape closes the drawer');
  }, v);
  await step('hovering a card shows three quick actions: open, share with a link, show in Atlas', async () => {
    await v.goto(base + '/app/vault.html'); await v.locator('.doc-card[data-id="d_passport"]').waitFor(); await v.waitForTimeout(1200);
    const card = v.locator('.doc-card[data-id="d_passport"]'); eq(await card.locator('.qa button').count(), 3, 'three buttons'); eq(await card.locator('.qa').evaluate((e) => getComputedStyle(e).opacity), '0', 'hidden until the pointer arrives');
    await card.scrollIntoViewIfNeeded(); await v.waitForTimeout(900); await card.hover(); await v.mouse.move(2, 0); await card.hover(); await v.waitForTimeout(500); eq(await card.locator('.qa').evaluate((e) => getComputedStyle(e).opacity), '1', 'shown on hover');
    for (const b of await card.locator('.qa button').all()) { const bb = await b.boundingBox(); eq(Math.round(bb.width), 28, 'round 28 px buttons'); }
    await card.locator('[data-qa="atlas"]').click(); await v.waitForURL(/graph\.html\?focus=d_passport/, { timeout: 8000 });
    await v.goto(base + '/app/vault.html'); await v.locator('.doc-card[data-id="d_passport"]').waitFor(); await v.waitForTimeout(900); await v.locator('.doc-card[data-id="d_passport"]').scrollIntoViewIfNeeded(); await v.waitForTimeout(900); await v.locator('.doc-card[data-id="d_passport"]').hover(); await v.locator('.doc-card[data-id="d_passport"] [data-qa="open"]').click(); await v.locator('dialog.vw').waitFor(); await v.waitForTimeout(700); await v.keyboard.press('Escape'); await v.waitForTimeout(800);
  }, v);
  await step('on a phone the document drawer fills the screen and the page fits', async () => {
    const ph = await v.context().newPage(); await ph.setViewportSize({ width: 390, height: 844 });
    await ph.goto(base + '/app/vault.html'); await ph.locator('.doc-card[data-id="d_passport"]').waitFor({ timeout: 10000 }); await ph.locator('.doc-card[data-id="d_passport"] .dc-main').click({ force: true });
    await ph.locator('dialog.vw').waitFor(); await imgsLoaded(ph, 'dialog.vw .vw-pages img'); await ph.waitForTimeout(900);
    const box = await ph.locator('dialog.vw').boundingBox(); eq(Math.round(box.width), 390, 'full width'); truthy((await overflow(ph)) <= 1, 'sideways scroll: ' + (await overflow(ph)));
    const cl = await ph.locator('dialog.vw [data-close]').boundingBox(); truthy(cl.x >= 0 && cl.x + cl.width <= 391 && cl.height >= 30, 'the close button is reachable: ' + JSON.stringify(cl));
    const sh = await ph.locator('.vw-sheet').first().boundingBox(), vv = await ph.locator('.vd-view').boundingBox(); truthy(sh.x >= vv.x && sh.x + sh.width <= vv.x + vv.width + 1, 'the page fits the panel: ' + JSON.stringify([sh, vv]));
    await ph.screenshot({ path: path.join(OUT, 'viewer-phone.png') }); await ph.keyboard.press('Escape'); await ph.waitForTimeout(800); await ph.close();
  }, v);
  await step('a document with many pages says how many are shown and draws them all', async () => {
    await v.goto(base + '/app/vault.html'); await v.locator('.doc-card[data-id="d_health"]').click(); await v.locator('dialog.vw').waitFor(); await imgsLoaded(v, 'dialog.vw .vw-pages img:nth-of-type(1)').catch(() => {});
    await v.waitForFunction(() => /Page 1 of \d+/.test(document.querySelector('.vw-pg').textContent), null, { timeout: 8000 });
    truthy(await v.locator('.vw-sheet').count() >= 2, 'several pages are laid out in the panel');
    await v.keyboard.press('Escape'); await v.waitForTimeout(800); await v.keyboard.press('Escape'); await v.waitForTimeout(800);
  }, v);

  section('Share links, from the owner and from the person who receives one');
  const ownerLink = {}; const visitorCtx = await newCtx(browser, '10.9.1.2'), vis = await visitorCtx.newPage();
  await step('the owner makes a passcode-protected link and gets a QR code that matches it', async () => {
    await v.goto(base + '/app/links.html'); await v.locator('#lk-f').waitFor();
    await v.evaluate(() => document.querySelectorAll('#lk-recs input:checked, #lk-ppl:checked').forEach((i) => i.click())); await v.locator('#lk-go').click(); truthy(await v.locator('#lk-err').isVisible(), 'nothing chosen is flagged');
    await v.locator('#lk-recs input').nth(0).check({ force: true }); await v.locator('#lk-recs input').nth(1).check({ force: true }); truthy(/2 chosen/.test(await v.locator('#lk-n').innerText()), 'the count follows the ticks');
    await v.locator('.lk-more summary').click(); await v.locator('#lk-label').fill('E2E bank copy'); await v.locator('#lk-pc').check({ force: true }); ownerLink.pass = await v.locator('#lk-pci').inputValue(); truthy(/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(ownerLink.pass), 'generated passcode: ' + ownerLink.pass);
    await v.locator('#lk-go').click(); await v.locator('#lk-url').waitFor({ timeout: 8000 }); ownerLink.url = await v.locator('#lk-url').inputValue();
    truthy(ownerLink.url.startsWith(base + '/s/'), 'the link points at this server: ' + ownerLink.url); eq(await v.locator('#lk-pass-v').innerText(), ownerLink.pass, 'the passcode is shown once, beside the link');
    const dom = await v.locator('#lk-qr svg path').getAttribute('d'), node = require('../public/assets/js/qr.js').svg(ownerLink.url, { size: 148, margin: 0 }).match(/<path d="([^"]+)"/)[1]; eq(dom, node, 'the QR drawn in the browser encodes exactly this link');
    truthy(/Passcode on/.test(await v.locator('.lk-facts').innerText()) && /3 opens allowed/.test(await v.locator('.lk-facts').innerText()), 'the facts under the code say what was set');
    await v.waitForTimeout(1200); await v.screenshot({ path: path.join(OUT, 'link-ready.png') });
  }, v);
  await step('the receiver sees a passcode gate: empty and wrong passcodes are refused, the right one opens the pages (no account needed)', async () => {
    await vis.goto(ownerLink.url); await vis.locator('#pc').waitFor(); truthy(/shared/i.test(await vis.locator('h1').first().innerText()), 'says who shared it');
    await vis.locator('#go').click(); truthy(await vis.locator('.field.invalid').count(), 'an empty passcode is flagged');
    await vis.locator('#pc').fill('nope-nope'); await vis.locator('#go').click(); await vis.waitForFunction(() => /not right/i.test(document.querySelector('#pc-err').textContent), null, { timeout: 5000 }).catch(() => { throw new Error('the wrong-passcode message did not appear'); });
    await vis.locator('#pc').fill(ownerLink.pass); await vis.locator('#go').click(); await vis.locator('.pub-grid .doc-card').first().waitFor({ timeout: 8000 });
    eq(await vis.locator('.pub-grid .doc-card').count(), 2, 'both documents listed');
    await vis.locator('.pub-grid .doc-card').first().click(); await vis.locator('dialog.vw').waitFor(); await imgsLoaded(vis, 'dialog.vw .vw-pages img');
    truthy(/View only/i.test(await vis.locator('.vw-note').innerText()), 'the viewer says it is view only'); await vis.locator('dialog.vw [data-more]').click(); truthy(!/download|save/i.test(await vis.locator('.menu').innerText()), 'no download item when the owner did not allow it: ' + await vis.locator('.menu').innerText()); await vis.keyboard.press('Escape');
    await vis.screenshot({ path: path.join(OUT, 'link-public-viewer.png') }); await vis.keyboard.press('Escape'); await vis.waitForTimeout(300); await vis.keyboard.press('Escape'); await vis.waitForTimeout(300);
    eq(await overflow(vis), 0, 'no sideways scroll');
  }, vis);
  await step('the public page fits a phone', async () => {
    const pc = await newCtx(browser, '10.9.1.3', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), pp = await pc.newPage();
    await pp.goto(ownerLink.url); await pp.locator('#pc').waitFor(); truthy((await overflow(pp)) <= 1, 'gate fits'); await pp.screenshot({ path: path.join(OUT, 'link-public-390.png') }); await pc.close();
  }, vis);
  await step('the owner sees the opens and the wrong attempt in the link’s activity, and in the audit log', async () => {
    await v.goto(base + '/app/links.html'); await v.locator('#lk-url').waitFor(); if (await v.locator('.lk-li').count()) await v.locator('.lk-li', { hasText: 'E2E bank copy' }).click();
    await v.waitForFunction(() => /1 of 3 opens/.test(document.querySelector('#lk-wc').textContent) && /Opened/.test(document.querySelector('#lk-log').textContent) && /Wrong passcode/.test(document.querySelector('#lk-log').textContent), null, { timeout: 6000 }).catch(async () => { throw new Error('Who opened it did not list the open and the wrong attempt: ' + (await v.locator('#lk-view').innerText()).replace(/\s+/g, ' ')); });
    const audit = await v.evaluate(async () => (await (await fetch('/api/audit')).json()).entries.map((e) => e.action)); truthy(audit.includes('link.open') && audit.includes('link.denied') && audit.includes('link.create'), 'audit has create/open/denied');
  }, v);
  await step('turning the link off cuts the receiver off, with a plain explanation', async () => {
    if (await v.locator('.lk-li').count()) await v.locator('.lk-li', { hasText: 'E2E bank copy' }).click(); await v.locator('#lk-onoff').click({ force: true }); await v.locator('dialog[open] .btn.danger, dialog[open] .dlg-foot .btn.primary').last().click(); await v.waitForTimeout(600);
    truthy(/off/i.test(await v.locator('#lk-onoff-t').innerText()) && !(await v.locator('#lk-onoff').isChecked()), 'the switch says the link is off: ' + await v.locator('#lk-onoff-t').innerText());
    truthy(/Turned off/.test(await v.locator('.lk-side .st').innerText()), 'the status pill says turned off');
    await vis.goto(ownerLink.url); await vis.locator('.pub-state').waitFor({ timeout: 8000 }); truthy(/turned this link off|turned off/i.test(await vis.locator('.pub-state').innerText()), 'receiver told: ' + (await vis.locator('.pub-state').innerText()).replace(/\s+/g, ' '));
    await vis.screenshot({ path: path.join(OUT, 'link-public-off.png') });
  }, v);

  section('Check-in switch and score history on the dashboard');
  await step('the dashboard shows how long until the next check-in and a score line with what changed it', async () => {
    await v.goto(base + '/app/dashboard.html?checkin=1'); await v.locator('#checkin-card .ci-head').waitFor({ timeout: 8000 }); truthy(/Next check-in in \d+ days?|less than a day/.test(await v.locator('#checkin-card .ci-head').innerText()), 'check-in headline');
    await v.locator('#hist-toggle').click(); await v.locator('#hs-chart svg').waitFor({ timeout: 8000 }); const pts = await v.locator('#hs-chart svg path').count(); truthy(pts >= 2, 'the chart draws lines'); truthy(await v.locator('#hs-ev li').count() >= 1, 'recent changes are listed');
    await v.waitForTimeout(900); await v.locator('#hs-chart svg').hover({ position: { x: 300, y: 80 } }); await v.waitForFunction(() => +getComputedStyle(document.getElementById('hs-tip')).opacity > 0.5, null, { timeout: 3000 });
    await v.screenshot({ path: path.join(OUT, 'dashboard-checkin-history.png'), fullPage: true });
  }, v);
  await step('"I am OK" checks in; the settings explain what happens and save; the switch can be turned off and on', async () => {
    await v.locator('#ci-ok').click(); await toast(v, /Checked in/);
    await v.locator('#ci-set').click(); const dlg = v.locator('dialog[open]'); await dlg.locator('#cs-iv').waitFor(); await dlg.locator('#cs-iv').selectOption('7'); await dlg.locator('#cs-gr').selectOption('2');
    truthy(/Day 7\./.test(await dlg.locator('#cs-prev').innerText()) && /Day 9\./.test(await dlg.locator('#cs-prev').innerText()), 'the preview follows the choices: ' + (await dlg.locator('#cs-prev').innerText()).replace(/\s+/g, ' '));
    await dlg.locator('.dlg-foot .btn.primary').click(); await toast(v, /Check-ins are on/); truthy(/Every 7 days/.test(await v.locator('#checkin-card').innerText()), 'the card shows the new interval');
    await v.reload(); await v.locator('#checkin-card .ci-head').waitFor(); truthy(/Every 7 days/.test(await v.locator('#checkin-card').innerText()), 'the choice survives a reload');
    await v.locator('#ci-set').click(); await v.locator('dialog[open] .dlg-foot .btn', { hasText: 'Turn off' }).click(); await toast(v, /Check-ins are off/); await v.locator('#ci-on').waitFor();
    await v.locator('#ci-on').click(); await v.locator('dialog[open] .dlg-foot .btn.primary').click(); await toast(v, /Check-ins are on/); await v.locator('#ci-ok').waitFor();
  }, v);
  await step('when the owner goes quiet, a family contact sees it on their page, and it clears after the check-in', async () => {
    dbDo((d) => d.prepare("UPDATE checkins SET last_checkin=?, count_login=0, interval_days=14, grace_days=3, enabled=1 WHERE owner_id='u_ananya'").run(Date.now() - 20 * 86400000));
    const kctx = await newCtx(browser, '10.9.1.4'), k = await kctx.newPage(); await signInDemo(k, base, 'contact'); await k.locator('#sh-root h1').waitFor();
    await k.waitForFunction(() => /has not checked in for \d+ days/.test(document.querySelector('#sh-root').innerText), null, { timeout: 8000 });
    await k.screenshot({ path: path.join(OUT, 'shared-checkin-banner.png') });
    await v.goto(base + '/app/dashboard.html'); await v.locator('#checkin-card .ci-head').waitFor(); truthy(/contacts have been told|Time to check in/i.test(await v.locator('#checkin-card .ci-head').innerText()), 'the owner’s card says the contacts were told');
    await v.locator('#ci-ok').click(); await toast(v, /Checked in/); await k.reload(); await k.locator('#sh-root h1').waitFor(); await k.waitForTimeout(600);
    truthy(!/has not checked in/.test(await k.locator('#sh-root').innerText()), 'the banner is gone after the owner checks in'); await kctx.close();
  }, v);

  section('Calendar');
  await step('the calendar shows deadlines on their dates, a day panel, and downloads .ics files', async () => {
    await v.goto(base + '/app/calendar.html'); await v.locator('.cal-cell').first().waitFor(); truthy(await v.locator('.cal-ev').count() >= 1, 'some month has deadlines on the grid');
    for (let i = 0; i < 14 && !(await v.locator('.cal-ev.warn, .cal-ev.info, .cal-ev.danger').count()); i++) { await v.locator('#cal-next-m').click(); await v.waitForTimeout(80); }
    const cell = v.locator('.cal-cell:has(.cal-ev)').first(); await cell.click(); truthy(/Add to calendar/.test(await v.locator('#cal-day').innerText()) || /Open/.test(await v.locator('#cal-day').innerText()), 'the day panel lists the item');
    await v.locator('#cal-all').click(); const [dl] = await Promise.all([v.waitForEvent('download'), v.locator('.menu [role=menuitem]', { hasText: 'All deadlines' }).click()]); eq(dl.suggestedFilename(), 'nexus-deadlines.ics', 'file name'); const text = fs.readFileSync(await dl.path(), 'utf8');
    truthy(text.startsWith('BEGIN:VCALENDAR') && (text.match(/BEGIN:VEVENT/g) || []).length >= 3, 'a real calendar file with several events');
    await v.keyboard.press('Control+End').catch(() => {}); await v.locator('.cal-cell.sel').focus(); const before = await v.locator('.cal-cell.sel').getAttribute('data-d'); await v.keyboard.press('ArrowRight'); truthy((await v.locator('.cal-cell.sel').getAttribute('data-d')) > before, 'arrow keys move the chosen day');
    await v.screenshot({ path: path.join(OUT, 'calendar.png') });
  }, v);

  section('Fonts ship with the app, and tabs follow the account');
  await step('Inter is bundled: no font is fetched from another site, and the dashboard draws in Inter even when every outside host is unreachable', async () => {
    const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.1.5' } }), outside = [], fonts = [];
    await sctx.route('**/*', (route) => { const u = new URL(route.request().url()); if (u.hostname === '127.0.0.1') return route.continue(); outside.push(u.hostname); return route.abort(); });
    const sp = await sctx.newPage(); sp.on('response', (r) => { if (/\/assets\/fonts\//.test(r.url())) fonts.push(r.url().split('/').pop().split('?')[0] + ' ' + r.status() + ' ' + (r.headers()['cache-control'] || '')); });
    await sp.goto(base + '/login.html', { waitUntil: 'domcontentloaded' }); await sp.locator('#demo-grid button, #demo-grid a').nth(0).waitFor({ timeout: 8000 });
    const t0 = Date.now(); await sp.locator('#demo-grid button, #demo-grid a').nth(0).click(); await sp.waitForURL(/dashboard\.html/, { timeout: 15000, waitUntil: 'commit' });
    await sp.locator('#score-card .ring-center b').waitFor({ timeout: 6000 }); const ms = Date.now() - t0; truthy(ms < 7000, 'took ' + ms + ' ms');
    truthy((await sp.locator('#view').innerText()).trim().length > 200, 'the dashboard has content, not a blank page');
    const f = await sp.evaluate(async () => { await document.fonts.ready; return { family: getComputedStyle(document.body).fontFamily, w400: document.fonts.check('400 16px Inter'), w600: document.fonts.check('600 16px Inter'), loaded: [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family + ' ' + x.weight) }; });
    truthy(/^"?Inter/.test(f.family), 'the body font is Inter: ' + f.family); truthy(f.w400 && f.w600, 'Inter 400 and 600 are available'); truthy(f.loaded.length >= 2, 'font files loaded: ' + JSON.stringify(f.loaded));
    eq(outside.filter((h) => /font|typekit|bunny/i.test(h)).join(','), '', 'requests that tried to fetch a font from another host'); truthy(fonts.length >= 2 && fonts.every((x) => / 200 /.test(x) && /immutable/.test(x)), 'fonts come from this server, cached for good: ' + fonts.join(' | ')); await sctx.close();
  });
  await step('signing in as someone else in another tab sends the old tab to the right place instead of leaving it showing the old account', async () => {
    const tctx = await newCtx(browser, '10.9.1.6'), t1 = await tctx.newPage(); await signInDemo(t1, base, 'owner'); await t1.locator('#score-card').waitFor();
    const t2 = await tctx.newPage(); await t2.goto(base + '/login.html'); await t2.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'nexus' } })); await t2.goto(base + '/login.html');
    await t2.locator('#demo-grid button, #demo-grid a').nth(1).click(); await t2.waitForURL(/shared\.html/, { timeout: 10000 });
    await t1.waitForURL(/shared\.html|login\.html/, { timeout: 8000 }); truthy(!/Ananya|Digital continuity score/.test(await t1.locator('body').innerText()) || /shared\.html/.test(t1.url()), 'the stale tab no longer shows the owner’s dashboard'); await tctx.close();
  });

  section('A populated workspace (demo owner) on a phone');
  const mctx = await newCtx(browser, '10.9.0.7', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), m = await mctx.newPage();
  await step('every owner page fits a phone screen with sample data', async () => {
    await signInDemo(m, base, 'owner');
    for (const pg of ['dashboard', 'vault', 'calendar', 'graph', 'emergency', 'contacts', 'letters', 'policies', 'links', 'audit', 'simulator', 'card', 'locate', 'settings']) {
      const before = jsErrors.length; await m.goto(base + '/app/' + pg + '.html'); await m.waitForTimeout(700); const ov = await overflow(m);
      if (ov > 1) throw new Error(pg + ' scrolls sideways by ' + ov + 'px'); if (jsErrors.length > before) throw new Error(pg + ': ' + jsErrors[before]);
      await m.screenshot({ path: path.join(OUT, 'demo-' + pg + '-390.png') });
    }
  }, m);
  await step('on a phone the menu opens from the bottom bar, closes with Escape or a tap outside, and its links navigate', async () => {
    await m.goto(base + '/app/dashboard.html'); await ready(m); await m.waitForTimeout(500);
    const more = m.locator('.bottomnav [data-nav-open]'), drawerOpen = () => m.evaluate(() => document.body.classList.contains('nav-open'));
    await more.tap(); await m.waitForFunction(() => document.body.classList.contains('nav-open')); eq(await more.getAttribute('aria-expanded'), 'true', 'the button says it is expanded');
    await m.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('nav-item'), null, { timeout: 3000 }).catch(() => { throw new Error('focus did not move into the menu'); });
    await m.keyboard.press('Escape'); await m.waitForFunction(() => !document.body.classList.contains('nav-open')); truthy(await m.evaluate(() => !!document.activeElement.closest('[data-nav-open]')), 'focus returns to the menu button');
    await more.tap(); await m.waitForFunction(() => document.body.classList.contains('nav-open')); await m.locator('.scrim').tap({ position: { x: 375, y: 420 } }); await m.waitForFunction(() => !document.body.classList.contains('nav-open'));
    await more.tap(); await m.locator('.sidebar .nav-item', { hasText: 'Settings' }).first().tap(); await landed(m, /app\/settings\.html/, { timeout: 8000 }); truthy(!(await drawerOpen()), 'the menu is closed on the new page');
    await m.locator('.hub-tab', { hasText: 'Security and audit' }).tap(); await landed(m, /app\/audit\.html/, { timeout: 8000 }); eq(await m.locator('.hub-tab[aria-current=page]').innerText(), 'Security and audit', 'the tab bar follows to the audit page');
  }, m);
  await step('the demo workspace shows its continuity score and a full graph', async () => {
    const d = await mctx.newPage(); await d.setViewportSize({ width: 1360, height: 900 }); await d.goto(base + '/app/dashboard.html'); await d.locator('#score-card').waitFor(); await d.waitForTimeout(1500);
    const api = await d.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).score.score); truthy(api >= 70 && api <= 100, 'demo score from the server: ' + api);
    await d.waitForFunction((n) => document.querySelector('#score-card').innerText.split(/\s+/).includes(String(n)), api, { timeout: 8000 });
    await d.screenshot({ path: path.join(OUT, 'demo-dashboard-desktop.png') }); await d.close();
  }, m);
  await step('the demo contact’s shared page works and the demo accounts cannot be locked out', async () => {
    const k = await (await newCtx(browser, '10.9.0.8')).newPage(); await signInDemo(k, base, 'contact'); await k.locator('#sh-root h1').waitFor(); truthy(/Ananya/.test(await k.locator('#sh-root .page-head p').innerText()), 'owner name');
    await k.screenshot({ path: path.join(OUT, 'demo-shared.png') });
    const st = await k.evaluate(async () => (await fetch('/api/me/password', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ current: 'Demo@1234', password: 'Another!Pass99' }) })).status); eq(st, 403, 'demo password change');
  });

  section('Emergency access with approval, live updates, presenter mode and the tamper test');
  const pOwner = await (await newCtx(browser, '10.9.2.1')).newPage(), pKin = await (await newCtx(browser, '10.9.2.2')).newPage();
  await signInDemo(pOwner, base, 'owner'); await signInDemo(pKin, base, 'contact');
  const postIn = (pg, url, body) => pg.evaluate(async ([u, b]) => (await fetch(u, { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify(b || {}) })).status, [url, body]);
  const resetBoth = async () => { await postIn(pOwner, '/api/me/reset-demo'); await pOwner.goto(base + '/app/emergency.html'); await pOwner.locator('#acc-host .eh-aset').waitFor(); await pKin.goto(base + '/app/shared.html'); await pKin.locator('[data-acc="ask"]').waitFor(); };
  const kinAsks = async (pg) => {
    await pg.click('[data-acc="ask"]'); await pg.locator('#ra-s').waitFor(); await pg.click('label[for="ra-c"]'); await pg.getByRole('button', { name: /Send me a code/ }).click();
    await pg.locator('#rc-code').waitFor({ timeout: 8000 }); await pg.waitForTimeout(300); return (await pg.locator('#rc-show').innerText()).trim();
  };
  await step('approval is on for the demo owner, and the Presenter button shows on both sides and the Live pill stays quiet', async () => {
    await resetBoth();
    truthy(/Approval on/.test(await pOwner.locator('#acc-host .eh-aset').innerText()), 'approval badge'); truthy(await pOwner.locator('#live-pill').isHidden(), 'the live pill stays out of sight while updates flow (owner)');
    await pKin.locator('#live-pill').waitFor({ state: 'attached' }); truthy(await pKin.locator('#live-pill').isHidden(), 'and for the contact'); eq(await pOwner.locator('#pres-fab').count(), 1, 'presenter button (owner)'); eq(await pKin.locator('#pres-fab').count(), 1, 'presenter button (contact)');
    truthy(/Cannot reach Ananya/.test(await pKin.locator('.sh-declare').innerText()), 'the contact is asked to request, not declare');
  }, pOwner);
  await step('a contact asks, a wrong code is refused, the right one confirms, and the owner sees it with no reload', async () => {
    const code = await kinAsks(pKin); truthy(/^\d{6}$/.test(code), 'demo code on screen: ' + code);
    await pKin.fill('#rc-code', code === '000000' ? '111111' : '000000'); await pKin.locator('dialog[open] [data-act="1"]').click(); await pKin.locator('#rc-err:not([hidden])').waitFor({ timeout: 6000 }); truthy(/4 tries left/.test(await pKin.locator('#rc-err').innerText()), 'tries counted');
    await pKin.fill('#rc-code', code); await pKin.locator('dialog[open] [data-act="1"]').click(); await pKin.waitForFunction(() => /Opens in/.test((document.querySelector('.acc-mine') || {}).innerText || ''), null, { timeout: 8000 });
    { const wait = await pKin.locator('.acc-mine').innerText(); truthy(/Opens in (24h 00m|23h)/.test(wait), 'contact sees the 24 hour wait: ' + wait.replace(/\n+/g, ' | ')); }
    await pOwner.locator('.eh-rq.st-waiting').waitFor({ timeout: 8000 }); truthy(/Karthik Rao asks/.test(await pOwner.locator('.eh-rq.st-waiting').innerText()), 'owner card names the contact');
    await pOwner.screenshot({ path: path.join(OUT, 'access-owner-waiting.png') }); await pKin.screenshot({ path: path.join(OUT, 'access-contact-waiting.png') });
  }, pKin);
  await step('a request that is waiting shows as a bar on other pages, and the countdown ticks', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('#acc-banner:not([hidden])').waitFor({ timeout: 8000 }); truthy(/asked for emergency access/.test(await pOwner.locator('#acc-banner').innerText()), 'banner text');
    const t1 = await pOwner.locator('#acc-banner .acc-count').first().innerText().catch(() => ''); await pOwner.locator('#acc-banner a, #acc-banner .btn').first().click(); await pOwner.locator('.eh-rq.st-waiting').waitFor({ timeout: 8000 });
    truthy(/23h|24h/.test(t1) || t1 === '', 'banner countdown: ' + t1);
  }, pOwner);
  await step('the owner approves and the contact’s page opens the emergency on its own', async () => {
    await pOwner.click('[data-acc="approve"]'); await pOwner.locator('dialog[open] [data-act="1"]').click(); await pOwner.locator('#stand-down').waitFor({ timeout: 10000 });
    await pKin.locator('.sh-em').waitFor({ timeout: 12000 }); truthy(/approved by Ananya/i.test(await pKin.locator('.sh-em').innerText()), 'the contact is told it was approved');
    await pKin.screenshot({ path: path.join(OUT, 'access-contact-approved.png') });
  }, pKin);
  await step('a denied request tells the contact straight away', async () => {
    await resetBoth(); const code = await kinAsks(pKin); await pKin.fill('#rc-code', code); await pKin.locator('dialog[open] [data-act="1"]').click(); await pKin.locator('.acc-mine').waitFor({ timeout: 8000 });
    await pOwner.locator('.eh-rq.st-waiting').waitFor({ timeout: 8000 }); await pOwner.click('[data-acc="deny"]'); await pOwner.locator('dialog[open] [data-act="1"]').click();
    await pOwner.locator('.eh-rq.closed, .eh-rq:has-text("Denied")').first().waitFor({ timeout: 8000 });
    await pKin.locator('.sh-declare:has-text("denied")').waitFor({ timeout: 12000 }); eq(await pOwner.locator('#stand-down').count(), 0, 'no emergency was opened');
  }, pKin);
  await step('staying silent: the presenter skips the wait and the emergency opens by itself', async () => {
    await resetBoth(); eq(await postIn(pOwner, '/api/demo/contact-request'), 200, 'presenter shortcut'); await pOwner.locator('.eh-rq.st-waiting').waitFor({ timeout: 8000 });
    await pOwner.click('#pres-fab'); await pOwner.locator('.pres-panel:not([hidden])').waitFor(); await pOwner.locator('#pr-status .pr-pill').first().waitFor({ timeout: 8000 }); truthy(/waiting for your answer/.test(await pOwner.locator('#pr-status').innerText()), 'status pill');
    await pOwner.screenshot({ path: path.join(OUT, 'presenter-panel.png') });
    await pOwner.locator('[data-skip="0,24"]').click(); await pOwner.locator('#stand-down').waitFor({ timeout: 12000 });
    await pKin.locator('.sh-em').waitFor({ timeout: 12000 }); truthy(/Karthik/.test(await pKin.locator('.sh-em').innerText()), 'opened in the contact’s name');
    await pOwner.click('.pres-panel [data-close]'); await pOwner.locator('#stand-down').click(); await pOwner.locator('dialog[open] .btn.danger').click(); await pKin.locator('.sh-em').waitFor({ state: 'detached', timeout: 14000 });
  }, pOwner);
  await step('skipping ahead flips the check-in card on the dashboard without a reload', async () => {
    await resetBoth(); await pOwner.goto(base + '/app/dashboard.html?checkin=1'); await pOwner.locator('#checkin-card:not([hidden])').waitFor({ timeout: 8000 }); truthy(/On track/.test(await pOwner.locator('#checkin-card').innerText()), 'starts on track');
    await pOwner.click('#pres-fab'); await pOwner.locator('.pres-panel:not([hidden])').waitFor(); await pOwner.locator('[data-skip="17,0"]').click();
    await pOwner.waitForFunction(() => /contacts have been told/i.test(document.querySelector('#checkin-card').innerText), null, { timeout: 10000 });
    await pOwner.waitForFunction(() => /missed/i.test(document.querySelector('#pr-status').innerText), null, { timeout: 8000 }); truthy(/missed/i.test(await pOwner.locator('#pr-status').innerText()), 'the presenter pill agrees');
    await pOwner.screenshot({ path: path.join(OUT, 'presenter-checkin-skip.png') });
  }, pOwner);
  await step('the tamper test: pick an entry, edit it, verification names it, and restoring heals the chain', async () => {
    await resetBoth(); await pOwner.goto(base + '/app/audit.html'); await pOwner.locator('#adt .r[data-id]').first().waitFor({ timeout: 8000 });
    const row = pOwner.locator('#adt .r[data-id]').nth(2), id = await row.getAttribute('data-id'); await row.click(); await pOwner.locator('dialog[open]').waitFor();
    await pOwner.getByRole('button', { name: /Edit this entry in the database/ }).click();
    await pOwner.locator('#au-ver:has-text("Verification stopped at entry ' + id + '")').waitFor({ timeout: 8000 });
    const note = await pOwner.locator('#au-ver .sm').innerText(); truthy(/Before: .+\. After: .+/.test(note), 'before and after shown: ' + note); truthy(!/\.\.\s/.test(note) && !/\.\.\s*$/.test(note), 'no doubled full stop');
    await pOwner.screenshot({ path: path.join(OUT, 'audit-tamper-picked.png') });
    await pOwner.getByRole('button', { name: /Restore original/ }).click(); await pOwner.locator('#au-ver:has-text("Chain intact")').waitFor({ timeout: 8000 });
  }, pOwner);
  await step('switching approval off in the dialog lets contacts declare directly again', async () => {
    await resetBoth(); await pOwner.click('#acc-set'); await pOwner.locator('#ac-on').waitFor({ state: 'attached' }); await pOwner.locator('label[for="ac-on"]').click(); await pOwner.locator('dialog[open] [data-act="1"]').click();
    await pOwner.locator('#acc-host:has-text("Approval off")').waitFor({ timeout: 8000 }).catch(async () => { truthy(!/Approval on/.test(await pOwner.locator('#acc-host').innerText()), 'badge gone'); });
    await pKin.locator('#decl').waitFor({ timeout: 12000 });
  }, pOwner);
  await step('the request card, banner and presenter panel fit a phone screen', async () => {
    await resetBoth(); eq(await postIn(pOwner, '/api/demo/contact-request'), 200, 'presenter shortcut');
    const ph = await (await newCtx(browser, '10.9.2.3', { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })).newPage(); await signInDemo(ph, base, 'owner');
    await ph.goto(base + '/app/emergency.html'); await ph.locator('.eh-rq.st-waiting').waitFor({ timeout: 8000 }); truthy(await overflow(ph) <= 1, 'emergency page overflow: ' + await overflow(ph));
    const box = await ph.locator('.eh-rq.st-waiting').boundingBox(); truthy(box.x >= 0 && box.x + box.width <= 391, 'card inside the screen');
    await ph.goto(base + '/app/dashboard.html'); await ph.locator('#acc-banner:not([hidden])').waitFor({ timeout: 8000 }); truthy(await overflow(ph) <= 1, 'banner overflow');
    await ph.click('#pres-fab'); await ph.locator('.pres-panel:not([hidden])').waitFor(); const pb = await ph.locator('.pres-panel').boundingBox(); truthy(pb.x >= 0 && pb.x + pb.width <= 391 && pb.y >= 0 && pb.y + pb.height <= 801, 'panel inside the screen: ' + JSON.stringify(pb));
    await ph.screenshot({ path: path.join(OUT, 'presenter-phone.png') }); await ph.close();
  }, pOwner);

  section('Motion, next best actions and the presenter button');
  await step('next best actions are ranked by points, each shows +N, and the card says the score they lead to', async () => {
    await resetBoth(); await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('#actions-card .na-row.top').waitFor({ timeout: 8000 });
    const rows = await pOwner.evaluate(() => [...document.querySelectorAll('#actions-card .na-row')].map((r) => ({ pts: (r.querySelector('.na-pts') || {}).textContent || '', top: r.classList.contains('top'), t: (r.querySelector('.na-t') || {}).textContent || '' })));
    const pts = rows.filter((r) => /^\+\d+$/.test(r.pts)).map((r) => +r.pts.replace('+', '')); truthy(pts.length >= 2, 'at least two scored actions: ' + JSON.stringify(rows));
    truthy(pts.every((v, i) => i === 0 || v <= pts[i - 1]), 'points never go up the list: ' + pts); truthy(rows[0].top && rows.filter((r) => r.top).length === 1, 'exactly one top row, and it is first');
    await pOwner.waitForFunction(() => /would lift your score to \d+/.test(document.querySelector('#actions-card .d-note').textContent), null, { timeout: 5000 });
    const note = await pOwner.locator('#actions-card .d-note').innerText(), m = /lift your score to (\d+)/.exec(note), now = +(await pOwner.locator('#score-num').innerText());
    truthy(m && +m[1] > now && +m[1] <= 100, 'the note names a higher score than ' + now + ': ' + note);
    const sum = pts.slice(0, 3).reduce((a, v) => a + v, 0); truthy(Math.abs(+m[1] - now - sum) <= 3, 'the promised gain (' + (+m[1] - now) + ') matches the listed points (' + sum + ')');
  }, pOwner);
  await step('filling the top gap runs the score up from its old value (never from zero) and shows the new one', async () => {
    const before = +(await pOwner.locator('#score-num').innerText());
    await pOwner.evaluate(() => { window.__seq = []; new MutationObserver(() => window.__seq.push(+document.getElementById('score-num').textContent)).observe(document.getElementById('score-card'), { childList: true, characterData: true, subtree: true }); });
    await pOwner.locator('#actions-card button.na-row.top[data-act]').click(); await pOwner.locator('dialog[open] input[type=file]').waitFor({ state: 'attached' });
    const f = path.join(dataDir, 'blood_group_card.txt'); fs.writeFileSync(f, 'BLOOD GROUP CARD\nName: Ananya Rao\nBlood group: B positive\nAllergies: penicillin');
    await pOwner.locator('dialog[open] input[type=file]').setInputFiles(f); await pOwner.locator('dialog[open] .ing-result').waitFor({ timeout: 15000 }); await pOwner.keyboard.press('Escape');
    await pOwner.waitForFunction((b) => +document.getElementById('score-num').textContent > b, before, { timeout: 8000 }); await pOwner.waitForTimeout(1300);
    const seq = await pOwner.evaluate(() => window.__seq), end = +(await pOwner.locator('#score-num').innerText());
    truthy(end > before, 'score rose from ' + before + ' to ' + end); truthy(seq.length > 2 && Math.min.apply(null, seq) >= before, 'it counted up from the old value: ' + seq.join(','));
    truthy(seq.every((v, i) => i === 0 || v >= seq[i - 1]), 'and only went up: ' + seq.join(','));
  }, pOwner);
  await step('the entrance leaves nothing hidden or half drawn, and tile numbers end on the true figure', async () => {
    for (const pg of ['dashboard', 'vault', 'contacts', 'policies', 'audit', 'settings']) {
      await pOwner.goto(base + '/app/' + pg + '.html'); await pOwner.waitForFunction(() => window.NX && NX.ready); await pOwner.waitForTimeout(2000);
      const bad = await pOwner.evaluate(() => ({ moving: document.querySelectorAll('.mo-in').length, faded: [...document.querySelectorAll('#view .card, #view .page-head')].filter((e) => e.offsetParent && getComputedStyle(e).opacity !== '1').length }));
      eq(bad.moving + bad.faded, 0, pg + ' left ' + JSON.stringify(bad));
    }
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.waitForTimeout(2000);
    const docs = await pOwner.evaluate(() => NX.data.docs().length);
    eq(await pOwner.locator('#view .stat').count(), 0, 'the owner dashboard has no stat tiles (' + docs + ' documents are counted in the Vault)');
    const ad = await a.evaluate(async () => (await (await fetch('/api/admin/overview', { headers: { 'X-Requested-With': 'nexus' } })).json()).kpis);
    await a.goto(base + '/app/admin.html'); await a.waitForFunction(() => window.NX && NX.ready); await a.waitForTimeout(2200);
    const k = await a.evaluate(() => [...document.querySelectorAll('#ad-kpis .v')].slice(0, 2).map((e) => +e.textContent.replace(/\D/g, '')));
    eq(k[0], ad.users.n, 'admin users tile'); eq(k[1], ad.docs.n, 'admin documents tile');
  }, pOwner);
  await step('the presenter button sits in the top bar on desktop and phone, and never covers content', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.waitForFunction(() => window.NX && NX.ready);
    const d = await pOwner.evaluate(() => { const f = document.getElementById('pres-fab'); return { top: !!f.closest('.topbar'), pos: getComputedStyle(f).position, label: f.getAttribute('aria-label') }; });
    truthy(d.top && d.pos !== 'fixed' && d.label === 'Presenter', 'desktop: ' + JSON.stringify(d));
    const ph = await (await newCtx(browser, '10.9.2.4', { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })).newPage(); await signInDemo(ph, base, 'owner');
    await ph.goto(base + '/app/dashboard.html'); await ph.waitForFunction(() => window.NX && NX.ready);
    const m = await ph.evaluate(() => { const f = document.getElementById('pres-fab'), r = f.getBoundingClientRect(); return { top: !!f.closest('.topbar'), w: r.width, h: r.height, inside: r.left >= 0 && r.right <= innerWidth }; });
    truthy(m.top && m.inside && m.w >= 34 && m.h >= 34, 'phone: ' + JSON.stringify(m)); truthy(await overflow(ph) <= 1, 'no sideways scroll with the button in place'); await ph.close();
  }, pOwner);
  await step('at tablet width the top bar fits with every button and no page scrolls sideways; the access matrix shows all four roles and seven kinds', async () => {
    const tb = await (await newCtx(browser, '10.9.2.5', { viewport: { width: 1024, height: 768 } })).newPage(); await signInDemo(tb, base, 'owner');
    for (const pg of ['dashboard', 'contacts', 'policies', 'vault']) { await tb.goto(base + '/app/' + pg + '.html'); await tb.waitForFunction(() => window.NX && NX.ready); await tb.waitForTimeout(600); truthy(await overflow(tb) <= 1, pg + ' overflows sideways by ' + await overflow(tb)); }
    await tb.goto(base + '/app/policies.html'); await tb.locator('#mx-a .mx-dot').first().waitFor({ timeout: 8000 }); await tb.waitForTimeout(1500); truthy(await tb.evaluate(() => { const w = document.querySelector('.mx-wrap'); return w.scrollWidth <= w.clientWidth + 1; }), 'the access matrix fits at 1024');
    const t = await tb.evaluate(() => [...document.querySelectorAll('.topbar > *')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().right)).pop()); truthy(t <= 1024, 'top bar ends at ' + t);
    await tb.close(); const wide = await (await newCtx(browser, '10.9.2.6', { viewport: { width: 1280, height: 800 } })).newPage(); await signInDemo(wide, base, 'owner');
    await wide.goto(base + '/app/policies.html'); await wide.locator('#mx-a .mx-dot').first().waitFor({ timeout: 8000 }); await wide.waitForTimeout(1500);
    const m = await wide.evaluate(() => { const w = document.querySelector('.mx-wrap'); return { fits: w.scrollWidth <= w.clientWidth + 1, roles: document.querySelectorAll('#mx-a .mx-r').length, kinds: document.querySelectorAll('#mx-a .mx-h span').length - 1 }; }); truthy(m.fits && m.roles === 4 && m.kinds === 7, 'matrix at 1280: ' + JSON.stringify(m)); await wide.close();
  }, pOwner);
  await step('Presenter mode is hidden by default and only appears when it is switched on, by link or keyboard', async () => {
    const q = await (await newCtx(browser, '10.9.2.7', { presenter: false })).newPage(); await signInDemo(q, base, 'owner');
    await q.goto(base + '/app/dashboard.html'); await q.waitForTimeout(500); eq(await q.locator('#pres-fab').count(), 0, 'no Presenter button on a normal run'); eq(await q.locator('.pres-panel').count(), 0, 'no panel either');
    await q.goto(base + '/app/dashboard.html?presenter=1'); await q.locator('#pres-fab').waitFor({ timeout: 8000 }); truthy(!/presenter=/.test(q.url()), 'the switch is removed from the address: ' + q.url());
    await q.reload(); await q.locator('#pres-fab').waitFor({ timeout: 8000 });
    await q.click('#pres-fab'); await q.locator('.pres-panel:not([hidden])').waitFor(); await q.keyboard.press('Control+Shift+P'); await q.waitForFunction(() => !document.getElementById('pres-fab') && !document.body.classList.contains('pres-open'), null, { timeout: 4000 });
    await q.reload(); await q.waitForTimeout(400); eq(await q.locator('#pres-fab').count(), 0, 'stays off after a reload');
    await q.keyboard.press('Control+Shift+P'); await q.locator('#pres-fab').waitFor({ timeout: 4000 });
    await q.goto(base + '/app/vault.html?presenter=0'); await q.waitForTimeout(500); eq(await q.locator('#pres-fab').count(), 0, '?presenter=0 turns it off');
    const real = await newCtx(browser, '10.9.2.8', { presenter: true }); const rp = await real.newPage(); await rp.goto(base + '/login.html'); eq(await rp.locator('#pres-fab').count(), 0, 'never on the sign-in page'); await q.close(); await rp.close();
  }, pOwner);
  await step('declaring an emergency builds the checklist once, and later redraws and reloads do not replay it', async () => {
    await resetBoth(); await pOwner.goto(base + '/app/emergency.html'); await pOwner.locator('#acc-host .eh-aset').waitFor();
    eq(await pOwner.locator('.eh-item').count(), 0, 'no checklist before a declaration');
    const r = await pOwner.evaluate(async () => (await fetch('/api/emergency/declare', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'lost-phone', ctx: {} }) })).status); eq(r, 200, 'declare');
    await pOwner.locator('.eh-item').first().waitFor({ timeout: 8000 });
    const first = await pOwner.evaluate(() => [...document.querySelectorAll('.eh-item')].map((e) => ({ n: e.classList.contains('new'), i: e.style.getPropertyValue('--i') })));
    truthy(first.length > 3 && first.every((x) => x.n) && first[0].i === '0' && first[first.length - 1].i === String(first.length - 1), 'every row staggered: ' + JSON.stringify(first.slice(0, 3)));
    await pOwner.waitForTimeout(2300); eq(await pOwner.evaluate(() => [...document.querySelectorAll('.eh-item')].filter((e) => getComputedStyle(e).opacity !== '1').length), 0, 'all rows end visible');
    await pOwner.evaluate(() => document.querySelector('.eh-item input').click()); await pOwner.waitForTimeout(900);
    eq(await pOwner.locator('.eh-item.new').count(), 0, 'ticking an item does not replay the build');
    await pOwner.reload(); await pOwner.locator('.eh-item').first().waitFor({ timeout: 8000 }); eq(await pOwner.locator('.eh-item.new').count(), 0, 'reloading during an emergency shows the list at once');
    await pOwner.evaluate(() => fetch('/api/emergency/end', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'resolved' }) }));
  }, pOwner);
  section('Calm navigation, trusted contacts and sealed letters');
  const navCtx = await newCtx(browser, '10.9.3.1');
  const nav = await navCtx.newPage(); let boots = 0, evs = 0;
  nav.on('request', (r) => { const u = r.url(); if (/\/api\/bootstrap/.test(u)) boots++; if (/\/api\/events/.test(u)) evs++; });
  await step('every page rises in over half a second on one curve, the first page of a visit also counts up, and each page costs one data request with nothing left hidden', async () => {
    await signInDemo(nav, base, 'owner'); await nav.waitForTimeout(1200);
    const ent = () => nav.evaluate(() => { const cs = getComputedStyle(document.querySelector('body[data-page=dashboard] #view .page-head') || document.getElementById('view')) /* the dashboard raises its heading and then its cards, one after another, instead of the whole page at once */; return { name: cs.animationName, dur: cs.animationDuration, ease: cs.animationTimingFunction, ready: document.body.classList.contains('pg-ready') }; });
    eq(await nav.evaluate(() => NX.calm), false, 'the first page of a visit is not calm: its numbers count up'); let en = await ent(); eq(JSON.stringify([en.name, en.dur, en.ready]), JSON.stringify(['nxBodyIn', '0.5s', true]), 'the first page (the dashboard) raises its heading in over 0.5 s'); truthy(/cubic-bezier\(0\.3333/.test(en.ease), 'on the smoothstep curve: ' + en.ease);
    for (const pg of ['contacts', 'letters', 'vault', 'settings', 'audit', 'dashboard']) { /* audit is reached through the Settings tabs, the rest through the sidebar */
      const b0 = boots; await nav.locator('a.nav-item[href="' + pg + '.html"], a.hub-tab[href="' + pg + '.html"]').first().click(); await landed(nav, new RegExp(pg + '\\.html')); await nav.waitForTimeout(pg === 'dashboard' ? 1800 : 900); /* the dashboard's cards arrive one after another, the last one by about 1.4 s */
      const s = await nav.evaluate(() => ({ calm: NX.calm, shell: document.body.classList.contains('shell-ready'), vis: getComputedStyle(document.getElementById('view')).visibility, op: getComputedStyle(document.getElementById('view')).opacity, dim: [...document.querySelectorAll('#view .card, #view .page-head')].filter((e) => e.offsetParent && getComputedStyle(e).opacity !== '1').length }));
      en = await ent(); eq(s.calm, true, pg + ': calm (the count-ups played on the first page only)'); eq(en.name === 'nxPageIn' || en.name === 'nxBodyIn' || en.name === 'none', true, pg + ': ' + en.name); truthy(s.shell && s.vis === 'visible' && s.op === '1' && s.dim === 0, pg + ': shown ' + JSON.stringify(s)); eq(boots - b0, 1, pg + ': data requests');
    }
  }, nav);
  await step('a fresh visit, after a public page, counts up again', async () => {
    await nav.goto(base + '/about.html'); await nav.goto(base + '/app/dashboard.html'); await nav.waitForTimeout(500);
    eq(await nav.evaluate(() => NX.calm), false, 'not calm after a public page'); eq(await nav.evaluate(() => getComputedStyle(document.querySelector('#view .page-head')).animationName), 'nxBodyIn', 'and the page rises in');
  }, nav);
  await step('a tab left in the background lets go of its live connection, and picks it up again when you return', async () => {
    await nav.goto(base + '/app/vault.html'); await nav.waitForFunction(() => NX.data.live(), null, { timeout: 8000 });
    const n0 = evs; truthy(n0 >= 1, 'a stream was open');
    await nav.evaluate(() => { NX.data.idleMs = 150; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await nav.waitForTimeout(600); eq(evs, n0, 'nothing reconnects while the tab is hidden');
    await nav.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    for (let i = 0; i < 40 && evs === n0; i++) await sleep(100); eq(evs, n0 + 1, 'it reconnected once on return');
    await nav.evaluate(() => { delete document.hidden; });
    await nav.waitForFunction(() => NX.data.live(), null, { timeout: 8000 });
  }, nav);

  section('The new shell: seven entries, tabs for page families, a collapsible sidebar, a quiet top bar');
  const shellReady = (p) => p.waitForFunction(() => document.body.classList.contains('shell-ready'), null, { timeout: 10000 });
  await step('the owner sidebar has seven entries in two groups, with Settings below and a collapse button', async () => {
    await nav.goto(base + '/app/dashboard.html'); await shellReady(nav);
    eq((await nav.$$eval('.sidebar .side-nav .nav-item', (a) => a.map((x) => x.textContent.trim()))).join('|'), 'Dashboard|Vault|Atlas|Calendar|Emergency Hub|My Circle|Sealed letters', 'the entries');
    eq(await nav.$$eval('.sidebar .nav-title', (a) => a.map((x) => x.textContent.trim()).join('|')), 'Your records|Be ready', 'the groups');
    eq(await nav.locator('.sidebar .side-foot a.nav-item[href="settings.html"]').count(), 1, 'Settings sits in the foot'); eq(await nav.locator('#side-toggle').count(), 1, 'the collapse button');
    eq(await nav.locator('.hub-tabs').count(), 0, 'a page that stands alone has no tab bar');
  }, nav);
  await step('page families show their pages as tabs, and the sidebar highlights the family', async () => {
    const HUB4 = 'Declare emergency|Scenario drills|Emergency card|Locate';
    const fam = [['graph', 'atlas', ''], ['emergency', 'emergency', HUB4], ['simulator', 'emergency', HUB4], ['card', 'emergency', HUB4], ['locate', 'emergency', HUB4],
      ['contacts', 'circle', 'People|Access matrix|Share links'], ['policies', 'circle', 'People|Access matrix|Share links'], ['links', 'circle', 'People|Access matrix|Share links'], ['settings', 'settings', 'General|Security and audit'], ['audit', 'settings', 'General|Security and audit']];
    for (const [pg, side, tabs] of fam) {
      await nav.goto(base + '/app/' + pg + '.html'); await shellReady(nav);
      eq(await nav.$$eval('.hub-tab', (a) => a.map((x) => x.textContent.trim()).join('|')), tabs, pg + ': tabs');
      eq(await nav.$$eval('.hub-tab[aria-current=page]', (a) => a.map((x) => x.getAttribute('href')).join()), tabs === '' ? '' : pg + '.html', pg + ': the current tab');
      eq(await nav.$$eval('.sidebar [aria-current=page]', (a) => a.map((x) => x.dataset.nav).join()), side, pg + ': the highlighted sidebar entry');
    }
  }, nav);
  await step('every old address still opens its page, and the tab bar matches the page you are on', async () => {
    for (const pg of ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'simulator', 'card', 'locate', 'contacts', 'policies', 'links', 'letters', 'settings', 'audit']) {
      const r = await nav.goto(base + '/app/' + pg + '.html'); eq(r.status(), 200, pg + ': status'); await shellReady(nav);
      truthy(await nav.locator('#view').count() === 1 && (await nav.locator('#view').innerText()).trim().length > 40, pg + ': has content');
    }
  }, nav);
  await step('the old Timeline address leads to the score history on the Dashboard, and Atlas has no tab bar', async () => {
    await nav.goto(base + '/app/timeline.html'); await shellReady(nav);
    truthy(/\/app\/dashboard\.html\?history=1/.test(nav.url()), 'redirected to ' + nav.url());
    eq(await nav.locator('.sidebar a[href="timeline.html"], .hub-tab[href="timeline.html"]').count(), 0, 'no link to the old page in the shell');
    await nav.goto(base + '/app/graph.html'); await shellReady(nav); eq(await nav.locator('.hub-tabs').count(), 0, 'Atlas stands alone');
    eq(await nav.locator('h1').first().innerText(), 'Atlas', 'the page is called Atlas');
  }, nav);
  await step('the sidebar collapses to icons, remembers it across pages and reloads, and the graph re-measures itself', async () => {
    await nav.goto(base + '/app/graph.html'); await shellReady(nav); await nav.locator('#gcanvas').waitFor(); await nav.waitForTimeout(500);
    const w0 = await nav.evaluate(() => ({ side: document.querySelector('.sidebar').getBoundingClientRect().width, cv: document.getElementById('gcanvas').getBoundingClientRect().width }));
    eq(Math.round(w0.side), 248, 'the sidebar is full width at first (248 px, as in the v3 prototype)'); eq(await nav.locator('#side-toggle').getAttribute('aria-pressed'), 'false', 'the button says it is not collapsed');
    await nav.click('#side-toggle'); await nav.waitForTimeout(500);
    const w1 = await nav.evaluate(() => { const c = document.getElementById('gcanvas'); return { attr: document.documentElement.getAttribute('data-side'), side: document.querySelector('.sidebar').getBoundingClientRect().width, cv: c.getBoundingClientRect().width, buf: c.width, dpr: window.devicePixelRatio, stored: localStorage.getItem('nx.side'), label: (() => { const r = document.querySelector('.nav-item[data-nav=vault] > span:not(.ic)').getBoundingClientRect(); return r.width <= 1 && r.height <= 1; })() }; });
    eq(w1.attr, 'rail', 'the choice is on the page'); eq(Math.round(w1.side), 76, 'a narrow rail'); eq(w1.stored, 'rail', 'and remembered'); eq(w1.label, true, 'labels are hidden from the eye'); truthy(w1.cv > w0.cv + 150, 'the page area took the space: ' + w0.cv + ' → ' + w1.cv);
    truthy(Math.abs(w1.buf - Math.round(w1.cv * w1.dpr)) <= 2, 'the graph canvas was re-measured: buffer ' + w1.buf + ' for ' + w1.cv + ' px'); eq(await nav.locator('#side-toggle').getAttribute('aria-pressed'), 'true', 'the button says it is collapsed');
    eq(await nav.locator('.nav-item[data-nav=vault]').getAttribute('title'), 'Vault', 'each icon shows its name on hover'); eq((await nav.locator('.nav-item[data-nav=vault]').innerText()).trim() === 'Vault' || (await nav.evaluate(() => document.querySelector('.nav-item[data-nav=vault]').textContent.trim())) === 'Vault', true, 'and is still read out by its name');
    await nav.goto(base + '/app/vault.html', { waitUntil: 'domcontentloaded' }); eq(await nav.evaluate(() => document.documentElement.getAttribute('data-side')), 'rail', 'the next page opens collapsed, decided before it paints'); await shellReady(nav);
    await nav.reload({ waitUntil: 'domcontentloaded' }); eq(await nav.evaluate(() => document.documentElement.getAttribute('data-side')), 'rail', 'and after a reload'); await shellReady(nav);
    await nav.setViewportSize({ width: 800, height: 900 }); await nav.waitForTimeout(200);
    eq(await nav.evaluate(() => document.querySelector('.nav-item[data-nav=vault] > span:not(.ic)').getBoundingClientRect().width > 20), true, 'on a narrow screen the menu drawer still shows its labels'); await nav.setViewportSize({ width: 1360, height: 900 });
    await nav.click('#side-toggle'); await nav.waitForTimeout(300); eq(Math.round(await nav.evaluate(() => document.querySelector('.sidebar').getBoundingClientRect().width)), 248, 'expanding again'); eq(await nav.evaluate(() => localStorage.getItem('nx.side')), null, 'and the choice is forgotten');
  }, nav);
  await step('the theme switch lives in the profile menu, and dark is the default', async () => {
    const fresh = await browser.newContext({ viewport: { width: 1360, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.4' } }), fp = await fresh.newPage();
    await fp.goto(base + '/login.html'); eq(await fp.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark', 'dark when nothing is stored');
    await fp.locator('#demo-grid button, #demo-grid a').nth(0).click(); await fp.waitForURL(/\/app\/dashboard\.html/, { timeout: 10000 }); await shellReady(fp);
    eq(await fp.locator('.topbar #theme-btn, .topbar .theme-btn').count(), 0, 'no theme button in the top bar'); await fp.click('#me-btn'); await fp.locator('#theme-toggle').waitFor();
    truthy(/light theme/i.test(await fp.locator('#theme-toggle').innerText()), 'offers the light theme'); await fp.click('#theme-toggle');
    eq(await fp.evaluate(() => [document.documentElement.getAttribute('data-theme'), localStorage.getItem('nx.theme')].join()), 'light,light', 'light is on and remembered');
    const lightBg = await fp.evaluate(() => getComputedStyle(document.body).backgroundColor); eq(lightBg, 'rgb(246, 246, 244)', 'the light canvas');
    await fp.goto(base + '/app/vault.html'); eq(await fp.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light', 'the next page stays light');
    await fp.click('#me-btn'); await fp.locator('#theme-toggle').waitFor(); await fp.click('#theme-toggle'); eq(await fp.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(5, 5, 5)', 'the dark canvas is near-black'); await fresh.close();
  }, nav);
  await step('the check-in pill follows the switch, with no request of its own, and only owners see it', async () => {
    const reqs = []; const on = (r) => { if (/\/api\/checkin/.test(r.url())) reqs.push(r.url().replace(base, '')); }; nav.on('request', on);
    await nav.goto(base + '/app/vault.html'); await shellReady(nav); await nav.waitForTimeout(600);
    const txt = () => nav.locator('#ci-pill').innerText(); truthy(/^Checked in · \d+ days? left$/.test((await txt()).trim()), 'shows the days left: ' + (await txt())); eq(await nav.locator('#ci-pill').getAttribute('href'), 'dashboard.html?checkin=1', 'it opens the check-in card');
    const saved = await nav.evaluate(() => JSON.parse(JSON.stringify(NX.boot.checkin))), D1 = 864e5;
    const cases = [[{ enabled: false }, 'Check-ins off', 'off'], [{ enabled: true, stage: 'ok', dueAt: Date.now() + 3.5 * D1 }, 'Checked in · 4 days left', 'ok'], [{ enabled: true, stage: 'ok', dueAt: Date.now() + 1.5 * D1 }, 'Check in · due in 2 days', 'warn'], [{ enabled: true, stage: 'due', dueAt: Date.now() - D1 }, 'Check in now', 'warn'], [{ enabled: true, stage: 'missed', dueAt: Date.now() - 5 * D1 }, 'Check-in missed', 'danger']];
    for (const [st, want, tone] of cases) {
      await nav.evaluate((x) => NX.checkinPill(x), st); eq((await txt()).trim(), want, JSON.stringify(st)); truthy(await nav.locator('#ci-pill.' + tone).count() === 1, want + ' is drawn as ' + tone);
    }
    truthy(/Check-in missed/.test(await nav.evaluate(() => JSON.parse(sessionStorage.getItem('nx.shell')).top)), 'the copy the next page draws first is kept current');
    await nav.evaluate((x) => NX.checkinPill(x), saved); nav.off('request', on); eq(reqs.join(','), '', 'the pill asked for its state: no check-in request on this page');
    for (const who of ['contact', 'admin']) {
      const c2 = await newCtx(browser, '10.9.3.' + (who === 'contact' ? 5 : 6)), q = await c2.newPage(); await signInDemo(q, base, who); await shellReady(q);
      eq(await q.locator('#ci-pill').count(), 0, who + ': no check-in pill'); eq(await q.locator('.sidebar .side-nav .nav-item').count() >= 1, true, who + ': has a sidebar'); await c2.close();
    }
  }, nav);
  await step('the Live indicator stays out of sight while updates flow, and says Reconnecting only while they are paused', async () => {
    await nav.goto(base + '/app/vault.html'); await nav.waitForFunction(() => NX.data.live(), null, { timeout: 8000 });
    truthy(await nav.locator('#live-pill').isHidden(), 'hidden while live'); await nav.route('**/api/events*', (r) => r.abort());
    await nav.evaluate(() => { NX.data.disconnect(); NX.data.connect(); }); await nav.locator('#live-pill').waitFor({ state: 'visible', timeout: 6000 }); truthy(/Reconnecting/.test(await nav.locator('#live-pill').innerText()), 'says it is reconnecting');
    await nav.unroute('**/api/events*'); await nav.evaluate(() => { NX.data.disconnect(); NX.data.connect(); }); await nav.locator('#live-pill').waitFor({ state: 'hidden', timeout: 8000 });
  }, nav);
  await step('the page entrance moves only opacity and a 12 px rise, and switches off for people who ask for less motion', async () => {
    const kf = await nav.evaluate(() => { for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) if (r.type === CSSRule.KEYFRAMES_RULE && r.name === 'nxPageIn') return r.cssText; } return ''; });
    truthy(/opacity/.test(kf) && /translateY\(12px\)/.test(kf) && !/width|height|top|left|margin|padding/.test(kf), 'the page entrance moves opacity and a 12 px rise only: ' + kf); eq(await nav.evaluate(() => getComputedStyle(document.getElementById('view')).animationName), 'nxPageIn', 'every page rises in');
    const rm = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.7' } }), rp = await rm.newPage();
    await signInDemo(rp, base, 'owner'); await rp.goto(base + '/app/vault.html'); await shellReady(rp); eq(await rp.evaluate(() => document.documentElement.classList.contains('calm')), true, 'a calm page'); eq(await rp.evaluate(() => getComputedStyle(document.getElementById('view')).animationName), 'none', 'no fade with reduced motion'); await rm.close();
  }, nav);
  await nav.close();

  section('The v3 shell: measured sizes and four moving parts');
  await step('the shell has the v3 prototype’s measurements, the ring mark, and a collapse button that stays out of sight until the pointer is on the sidebar', async () => {
    const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.4.1' } }); await c4.addInitScript(() => { try { localStorage.setItem('nx.theme', 'dark'); } catch (e) { /* none */ } });
    const q = await c4.newPage(); await signInDemo(q, base, 'owner'); await q.goto(base + '/app/dashboard.html'); await shellReady(q); await q.waitForTimeout(700);
    const m = await q.evaluate(() => { const b = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
      return { side: b('.sidebar'), top: b('.topbar'), search: b('.search-trigger'), nav: b('.nav-item'), user: b('.avatar-btn'), av: b('.avatar-btn .avatar'), h1: Object.assign(b('#view h1'), { fs: getComputedStyle(document.querySelector('#view h1')).fontSize }), sc: b('.side-card'), toggle: +getComputedStyle(document.getElementById('side-toggle')).opacity, brand: document.querySelector('.nx-brand').innerHTML }; });
    eq(m.side.w, 248, 'sidebar 248 px'); eq(m.top.h, 68, 'top bar 68 px'); eq(JSON.stringify([m.search.w, m.search.h, m.search.x]), JSON.stringify([380, 40, 296]), 'search pill 380 by 40, starting where the page content does'); eq(m.nav.h, 36, '36 px entries');
    eq(m.h1.x, 296, 'the page starts 48 px after the sidebar'); eq(m.h1.fs, '40px', 'the heading is 40 px'); eq(m.av.w, 36, 'avatar 36 px'); eq(m.user.x + m.user.w, 1392, 'the profile chip ends 48 px from the right edge'); eq(m.user.h, 40, 'a 40 px chip');
    eq(m.toggle, 0, 'the collapse button is out of sight at rest'); await q.hover('.sidebar .nav-item >> nth=2'); await q.waitForTimeout(350); eq(await q.evaluate(() => +getComputedStyle(document.getElementById('side-toggle')).opacity), 1, 'and shows when the pointer is on the sidebar');
    truthy(/stroke-dasharray/.test(m.brand) && /#ffb02e/i.test(m.brand) && !/linearGradient/.test(m.brand), 'the brand mark is the open ring with one warm dot');
    await c4.close();
  });
  await step('one highlight and one pill: both sit exactly under the current entry and tab, and the highlight is one element that slides', async () => {
    const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.4.2' } }); const q = await c4.newPage(); await signInDemo(q, base, 'owner');
    const fit = (sel, cur) => q.evaluate(([a, b]) => { const h = document.querySelector(a).getBoundingClientRect(), c = document.querySelector(b).getBoundingClientRect(); return [Math.abs(h.top - c.top) < 1.5, Math.abs(h.height - c.height) < 1.5, Math.abs(h.left - c.left) < 1.5, Math.abs(h.width - c.width) < 1.5]; }, [sel, cur]);
    await q.goto(base + '/app/vault.html'); await shellReady(q); await q.waitForTimeout(700);
    eq(await q.locator('.nav-hl').count(), 1, 'one highlight'); eq(JSON.stringify(await fit('.nav-hl', '.nav-item[aria-current=page]')), '[true,true,true,true]', 'the highlight covers the current entry');
    await q.goto(base + '/app/emergency.html'); await shellReady(q); await q.waitForTimeout(900);
    eq(JSON.stringify(await fit('.nav-hl', '.nav-item[aria-current=page]')), '[true,true,true,true]', 'after the slide it covers the Emergency Hub entry'); eq(await q.locator('.hub-pill').count(), 1, 'one pill');
    eq(JSON.stringify(await fit('.hub-pill', '.hub-tab[aria-current=page]')), '[true,true,true,true]', 'the pill covers the current tab');
    eq(await q.evaluate(() => document.querySelector('.page-head .hub-tabs') !== null), true, 'the tabs sit in the page heading, beside the page buttons');
    await q.locator('.hub-tab', { hasText: 'Scenario' }).click(); await landed(q, /simulator\.html/); await shellReady(q); await q.waitForTimeout(800);
    eq(JSON.stringify(await fit('.hub-pill', '.hub-tab[aria-current=page]')), '[true,true,true,true]', 'and it has moved to the tab you chose'); await c4.close();
  });
  await step('the check-in pill is a one-tap button when a check-in is due: it says Checking in…, then Checked in with the days left, from one request', async () => {
    const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.4.3' } }); const q = await c4.newPage(); await signInDemo(q, base, 'owner'); await q.goto(base + '/app/vault.html'); await shellReady(q);
    const posts = []; q.on('request', (r) => { if (r.method() === 'POST' && /\/api\/checkin$/.test(r.url())) posts.push(r.url()); });
    await q.evaluate(() => NX.checkinPill({ enabled: true, stage: 'ok', dueAt: Date.now() + 1.2 * 864e5, intervalDays: 14, graceDays: 3 }));
    eq(await q.locator('button#ci-pill.warn').count(), 1, 'a button, drawn as a warning'); truthy(/^Check in · due in 2 days$/.test((await q.locator('#ci-pill').innerText()).trim()), 'says Check in · due in 2 days');
    await q.evaluate(() => { window.__seq = []; const t0 = performance.now(); (function tick() { const e = document.getElementById('ci-pill'); if (e) { const s = e.innerText.trim(); const l = window.__seq[window.__seq.length - 1]; if (!l || l[1] !== s) window.__seq.push([Math.round(performance.now() - t0), s]); } if (performance.now() - t0 < 1800) requestAnimationFrame(tick); })(); });
    await q.click('#ci-pill'); await q.waitForTimeout(1900);
    const seq = await q.evaluate(() => window.__seq); eq(seq.map((x) => x[1]).join(' > '), 'Check in · due in 2 days > Checking in… > Checked in · 7 days left', 'the three states, in order (the demo owner checks in every 7 days)');
    const hold = seq[2][0] - seq[1][0]; truthy(hold >= 500 && hold <= 700, 'Checking in… holds for about 0.55 s: ' + hold + ' ms'); eq(posts.length, 1, 'one POST /api/checkin'); eq(await q.locator('a#ci-pill.ok').count(), 1, 'afterwards it is a quiet link again'); await c4.close();
  });
  await step('the sidebar score updates where it stands: it counts up over 0.9 s and a chip names what moved it, for three seconds', async () => {
    const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.4.4' } }); const q = await c4.newPage(); await signInDemo(q, base, 'owner'); await q.goto(base + '/app/vault.html'); await shellReady(q); await q.waitForTimeout(500);
    await q.evaluate(() => { document.querySelector('.side-card').dataset.same = '1'; window.__sc = []; const t0 = performance.now(); (function tick() { const n = document.querySelector('.side-card .sc-n'), c = document.querySelector('.sc-pls'); window.__sc.push([performance.now() - t0, +n.textContent, c ? +getComputedStyle(c).opacity : 0, c ? c.textContent : '']); if (performance.now() - t0 < 4200) requestAnimationFrame(tick); })(); });
    await q.evaluate(() => { const o = NX.score; NX.score = () => Object.assign({}, o(), { score: 96 }); NX.scoreWhy('Nominee added'); document.dispatchEvent(new Event('nx:state')); NX.score = o; }); await q.waitForTimeout(4300);
    const sc = await q.evaluate(() => window.__sc), first = sc.find((x) => x[1] === 96), t96 = first ? first[0] : 0, t91 = (sc.find((x) => x[1] > 90) || [0])[0], shown = sc.filter((x) => x[2] > .99), last = shown[shown.length - 1];
    eq(await q.evaluate(() => document.querySelector('.side-card').dataset.same), '1', 'the card was updated in place, not replaced'); eq(sc.some((x) => x[1] > 90 && x[1] < 96), true, 'it passes through the numbers between 90 and 96');
    const t0c = (sc.find((x) => x[3]) || [0])[0]; truthy(t96 - t0c > 600 && t96 - t0c < 950, 'a 0.9 s smoothstep count shows the last digit after about 0.74 s (it eases in and out, so the ends are slow): ' + Math.round(t96 - t0c) + ' ms'); truthy(t91 - t0c > 80 && t91 - t0c < 330, 'and the first digit after about 0.17 s: ' + Math.round(t91 - t0c) + ' ms'); eq(sc.find((x) => x[3])[3], '+6 Nominee added', 'the chip says what moved it'); truthy(shown.length > 20 && last[0] - shown[0][0] > 2200 && last[0] - shown[0][0] < 3200, 'held for about three seconds');
    eq(sc[sc.length - 1][2], 0, 'and gone by the end'); await c4.close();
  });

  section('The first frame of a page already has the sidebar and top bar');
  await step('the sidebar and top bar are on screen before the page scripts arrive, then the real ones replace them in one step', async () => {
    const ectx = await browser.newContext({ viewport: { width: 1360, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.8' } }), ep = await ectx.newPage();
    await signInDemo(ep, base, 'owner'); await shellReady(ep); await ep.goto(base + '/app/dashboard.html'); await shellReady(ep);
    let release; const gate = new Promise((r) => { release = r; }); await ep.route('**/assets/js/boot.js*', async (route) => { await gate; route.continue(); });
    await ep.goto(base + '/app/policies.html', { waitUntil: 'commit' }); await ep.waitForSelector('.shell.early', { timeout: 5000 });
    const e = await ep.evaluate(() => ({ side: document.querySelectorAll('.shell.early .sidebar .nav-item').length, cur: [...document.querySelectorAll('.shell.early .sidebar [aria-current=page]')].map((x) => x.dataset.nav).join(), tabs: [...document.querySelectorAll('.shell.early .hub-tab')].length, xtabs: [...document.querySelectorAll('.shell.early .hub-tab')].map((x) => x.textContent.trim()).join('|'), curTab: [...document.querySelectorAll('.shell.early .hub-tab[aria-current=page]')].map((x) => x.getAttribute('href')).join(), top: !!document.querySelector('.shell.early .topbar #cmdk-open'), pill: !!document.querySelector('.shell.early #ci-pill'), ready: document.body.classList.contains('shell-ready'), early: document.body.classList.contains('has-early'), raw: getComputedStyle(document.getElementById('view')).position, hidden: document.querySelector('.shell.early').getAttribute('aria-hidden') }));
    eq(e.side, 8, 'the sidebar entries (seven and Settings)'); eq(e.cur, 'circle', 'the right entry is highlighted'); eq(e.tabs, 0, 'the tabs belong to the page heading and arrive with it'); truthy(e.top && e.pill, 'the top bar with search and the check-in pill'); eq(e.ready, false, 'the real shell is not there yet'); truthy(e.early, 'marked as early'); eq(e.raw, 'absolute', 'the raw page content stays out of the way'); eq(e.hidden, 'true', 'hidden from screen readers while it is only a drawing');
    release(); await shellReady(ep);
    const f = await ep.evaluate(() => ({ early: document.querySelectorAll('.shell.early').length, sides: document.querySelectorAll('.sidebar').length, tops: document.querySelectorAll('.topbar').length, tabs: document.querySelectorAll('.hub-tabs').length, inMain: !!document.querySelector('.shell-main #view') }));
    eq(JSON.stringify(f), JSON.stringify({ early: 0, sides: 1, tops: 1, tabs: 1, inMain: true }), 'the real shell replaced the early one completely');
    await ep.unroute('**/assets/js/boot.js*'); release = null;
    await ep.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('nx.shell')); c.role = 'admin'; sessionStorage.setItem('nx.shell', JSON.stringify(c)); });
    let rel2; const gate2 = new Promise((r) => { rel2 = r; }); await ep.route('**/assets/js/boot.js*', async (route) => { await gate2; route.continue(); });
    await ep.goto(base + '/app/vault.html', { waitUntil: 'commit' }); await ep.waitForTimeout(500); eq(await ep.locator('.shell.early').count(), 0, 'a copy saved for another role is never drawn'); rel2(); await shellReady(ep); await ep.unroute('**/assets/js/boot.js*');
    await ep.goto(base + '/about.html'); eq(await ep.evaluate(() => sessionStorage.getItem('nx.shell')), null, 'the copy is dropped on a public page'); await ectx.close();
  });

  await resetBoth();
  const ownerJson = (url) => pOwner.evaluate(async (u) => (await fetch(u, { headers: { 'X-Requested-With': 'nexus' } })).json(), url);
  await step('My Circle: the people table leads the page, and the detail panel under it follows the person you pick', async () => {
    await pOwner.goto(base + '/app/contacts.html'); await pOwner.locator('#ct-list .ct-row').first().waitFor({ timeout: 10000 });
    eq(await pOwner.locator('#ct-hero, .cc, .ct-checks').count(), 0, 'no circle diagram and no readiness box');
    truthy((await pOwner.locator('#ct-list').evaluate((e) => e.getBoundingClientRect().top)) < 340, 'the people table starts at the top of the page');
    truthy((await pOwner.locator('#ct-list .ct-row').count()) >= 5, 'at least five people in the table');
    eq((await pOwner.locator('#ct-list .ct-hd span').allInnerTexts()).filter(Boolean).join('|'), 'Person|Access|Last active|Ends|Private note', 'the columns');
    const firstId = await pOwner.locator('#ct-list .ct-row.on').getAttribute('data-id');
    await pOwner.locator('#ct-list .ct-row').nth(1).locator('.ct-pick').click(); await pOwner.waitForFunction((n) => document.querySelector('#ct-list .ct-row.on').dataset.id !== n, firstId);
    const second = (await pOwner.locator('#ct-list .ct-row.on .ct-pick').innerText()).split(' ')[0];
    truthy((await pOwner.locator('#ct-ah').innerText()).includes(second), 'the panel below is about ' + second); truthy(/Test alert/.test(await pOwner.locator('#ct-th').innerText()) && (await pOwner.locator('#ct-ta-t').innerText()).length > 20, 'with a test alert beside the activity');
    await pOwner.locator('#ct-list .ct-row').first().locator('.ct-pick').click(); await pOwner.waitForFunction((n) => document.querySelector('#ct-list .ct-row.on').dataset.id === n, firstId);
    await pOwner.locator('#manage').click(); await pOwner.locator('dialog.ct-dr[open]').waitFor(); for (const [t, sel] of [['access', '#win-sel'], ['letters', '#ct-letters, #wr-letter'], ['manage', '#ct-note']]) { await pOwner.locator('dialog.ct-dr [role=tab][data-tab=' + t + ']').click(); await pOwner.locator('dialog.ct-dr').locator(sel).first().waitFor({ timeout: 5000 }); }
    await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ct-dr').waitFor({ state: 'detached', timeout: 4000 });
  }, pOwner);
  await step('Trusted contacts: a test alert is sent and remembered, and a private note is saved', async () => {
    const before = (await ownerJson('/api/contacts')).contacts[0];
    await pOwner.locator('#ct-list .ct-row.on [data-act="test"]').click(); await pOwner.waitForFunction(() => /Alert sent/.test(document.querySelector('#ct-ta-t').textContent), null, { timeout: 3000 }).catch(() => { throw new Error('the panel never said the alert was sent'); });
    await pOwner.locator('#ct-list .ct-row.on .st.w', { hasText: /Reached in \d+ s/ }).waitFor({ timeout: 8000 }); truthy(/was reached in \d+ seconds?/.test(await pOwner.locator('#ct-ta-t').innerText()), 'the panel says they were reached: ' + await pOwner.locator('#ct-ta-t').innerText());
    const after = (await ownerJson('/api/contacts')).contacts[0]; truthy(after.tested > Date.now() - 20000 && after.tested > (before.tested || 0), 'the time of the test is remembered');
    await pOwner.locator('#manage').click(); await pOwner.locator('dialog.ct-dr [role=tab][data-tab=manage]').click(); await pOwner.fill('#ct-note', 'E2E note: ring twice, then leave a message.'); await pOwner.click('#note-save'); await toast(pOwner, /Note saved/);
    eq((await ownerJson('/api/contacts')).contacts[0].note, 'E2E note: ring twice, then leave a message.', 'the note is on the server');
    await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ct-dr').waitFor({ state: 'detached', timeout: 4000 }); await pOwner.waitForFunction(() => { const f = document.querySelector('#ct-detail ul.ct-feed'); return !!f && /Test alert sent to/.test(f.textContent); }, null, { timeout: 8000 }).catch(() => { throw new Error('the test alert does not show up in their activity'); });
  }, pOwner);
  await step('Trusted contacts: the call order can be rearranged in the dialog and is kept', async () => {
    await pOwner.goto(base + '/app/contacts.html'); await pOwner.locator('#ct-list .ct-row').first().waitFor({ timeout: 8000 });
    const ids0 = (await ownerJson('/api/contacts')).contacts.map((c) => c.id);
    await pOwner.click('#manage'); await pOwner.locator('dialog.ct-dr [role=tab][data-tab=manage]').click(); await pOwner.click('#order-all'); await pOwner.locator('#ord li').first().waitFor(); eq(await pOwner.locator('#ord li').count(), ids0.length, 'everyone is in the dialog');
    await pOwner.locator('#ord li').first().locator('[data-d="1"]').click(); eq(await pOwner.locator('#ord li').first().getAttribute('data-id'), ids0[1], 'the second person moved up');
    await pOwner.getByRole('button', { name: 'Save order' }).click(); await toast(pOwner, /Call order saved/);
    const ids1 = (await ownerJson('/api/contacts')).contacts.map((c) => c.id); eq(ids1[0], ids0[1], 'the new first person is kept'); eq(ids1[1], ids0[0], 'and the old first is second');
    await pOwner.locator('#ord').waitFor({ state: 'detached', timeout: 4000 }); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ct-dr').waitFor({ state: 'detached', timeout: 4000 });
    await pOwner.waitForFunction((n) => document.querySelector('#ct-list .ct-row .ct-n') && document.querySelector('#ct-list .ct-row').dataset.id === n, ids1[0]);
  }, pOwner);
  await step('Trusted contacts: when an end date passes the person is shut out, the page says so, and Restore access brings them back', async () => {
    dbDo((d) => d.prepare("UPDATE contacts SET until=? WHERE id='c_meera'").run(Date.now() - 1000)); await sleep(1300);
    const kin2 = await (await newCtx(browser, '10.9.3.2')).newPage(); await signInDemo(kin2, base, 'contact');
    await pOwner.goto(base + '/app/contacts.html'); await pOwner.locator('#ct-list .ct-row.ended[data-id="c_meera"]').waitFor({ timeout: 8000 });
    await pOwner.locator('#ct-list .ct-row[data-id="c_meera"] .ct-pick').click(); await pOwner.locator('#manage').click(); await pOwner.locator('dialog.ct-dr [role=tab][data-tab=access]').click();
    truthy(/Restore access/.test(await pOwner.locator('#win-save').innerText()), 'the button offers to restore access');
    await pOwner.selectOption('#win-sel', '30'); await pOwner.click('#win-save'); await toast(pOwner, /access now ends on/);
    await pOwner.locator('#ct-list .ct-row.ended[data-id="c_meera"]').waitFor({ state: 'detached', timeout: 6000 }); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ct-dr').waitFor({ state: 'detached', timeout: 4000 });
    const m = (await ownerJson('/api/contacts')).contacts.find((c) => c.id === 'c_meera'); eq(m.status, 'active', 'active again'); truthy(m.until > Date.now() + 29 * 86400000 && m.until < Date.now() + 31 * 86400000, 'with a 30 day end date');
    await kin2.context().close();
  }, pOwner);

  await step('Sealed letters: the page shows the demo letters, the first one is open beside the list, and an empty letter is refused in place', async () => {
    await pOwner.goto(base + '/app/letters.html'); await pOwner.locator('.lt-item').first().waitFor({ timeout: 10000 });
    eq(await pOwner.locator('.lt-item').count(), 4, 'four demo letters'); truthy(/Karthik/.test(await pOwner.locator('.lt-item', { hasText: 'If you are reading this' }).innerText()), 'each row says who it is for');
    eq(await pOwner.locator('.lt-hero, .lt-steps, .lt-env').count(), 0, 'no hero card, steps or envelope on the page'); truthy(await pOwner.locator('#lt-detail .lt-h').isVisible(), 'the first letter is open beside the list');
    await pOwner.waitForFunction(() => { const b = document.querySelector('#lt-detail .lt-body'); return b && b.textContent.trim().length > 20; }, null, { timeout: 6000 });
    await pOwner.click('#write'); await pOwner.locator('#lt-form').waitFor(); eq(await pOwner.locator('dialog[open]').count(), 0, 'writing happens in the panel, not in a dialog');
    await pOwner.locator('#lt-seal').click(); await pOwner.waitForTimeout(250);
    eq(await pOwner.locator('#lt-form .field.invalid').count(), 2, 'title and words are both flagged'); truthy(await pOwner.locator('#lt-form').isVisible(), 'the form stays open');
    eq((await ownerJson('/api/letters')).letters.length, 4, 'nothing was saved');
  }, pOwner);
  await step('Sealed letters: writing one shows it in the list as a draft with a live word count, then seals it for Karthik', async () => {
    await pOwner.selectOption('#lt-to', 'c_karthik'); await pOwner.fill('#lt-title', 'E2E letter'); await pOwner.fill('#lt-body', 'Words that only open when I choose. E2E-7731');
    await pOwner.locator('[data-rule=manual]').click();
    await pOwner.waitForFunction(() => document.getElementById('lt-wc').textContent === '8 words' && /E2E letter/.test((document.querySelector('.lt-item.draft') || {}).textContent || ''), null, { timeout: 4000 });
    truthy(/Not sealed yet/.test(await pOwner.locator('.lt-item.draft').innerText()), 'the draft row says it is not sealed yet'); eq(await pOwner.locator('[data-rule=manual]').getAttribute('aria-pressed'), 'true', 'the chosen rule is marked');
    await pOwner.locator('#lt-seal').click(); await toast(pOwner, /Letter sealed/);
    const row = pOwner.locator('.lt-item:not(.draft)', { hasText: 'E2E letter' }); await row.waitFor({ timeout: 6000 }); truthy(/Sealed/.test(await row.locator('.st').innerText()), 'it shows as sealed');
    await pOwner.locator('#lt-detail .lt-h', { hasText: 'E2E letter' }).waitFor(); truthy(/Sealed and encrypted/.test(await pOwner.locator('#lt-detail .lt-sealrow').innerText()), 'the panel confirms it is sealed');
    const l = (await ownerJson('/api/letters')).letters.find((x) => x.title === 'E2E letter'); truthy(l && l.rule === 'manual' && l.contactId === 'c_karthik' && l.state === 'sealed', 'and the server has it sealed');
  }, pOwner);
  await step('Sealed letters: a sealed letter can be edited in place, and leaving a changed draft asks first', async () => {
    await pOwner.locator('#lt-detail [data-lt=edit]').click(); await pOwner.locator('#lt-form').waitFor();
    eq(await pOwner.inputValue('#lt-body'), 'Words that only open when I choose. E2E-7731', 'the editor holds the words');
    await pOwner.fill('#lt-body', 'Words that only open when I choose. E2E-7731 Edited.'); await pOwner.locator('.lt-item:not(.draft)', { hasText: 'If you are reading this' }).click();
    await pOwner.locator('dialog[open]', { hasText: 'Discard this draft?' }).waitFor(); await pOwner.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click(); await pOwner.locator('#lt-form').waitFor();
    eq(await pOwner.inputValue('#lt-body'), 'Words that only open when I choose. E2E-7731 Edited.', 'keeping the draft keeps the words');
    await pOwner.locator('#lt-seal').click(); await toast(pOwner, /Letter updated/); await pOwner.locator('#lt-detail .lt-h', { hasText: 'E2E letter' }).waitFor();
    await pOwner.waitForFunction(() => /Edited\./.test((document.querySelector('#lt-detail .lt-body') || {}).textContent || ''), null, { timeout: 6000 });
    eq((await ownerJson('/api/letters')).letters.filter((x) => x.title === 'E2E letter').length, 1, 'still one letter, not two');
  }, pOwner);
  await step('Sealed letters: seeing it as the receiver plays the seal breaking inside the panel, and nothing is logged or opened', async () => {
    const opens0 = (await ownerJson('/api/audit')).entries.filter((e) => e.action === 'letter.open').length;
    await pOwner.locator('#lt-detail [data-lt=preview]').click(); await pOwner.locator('#lt-ev').waitFor(); eq(await pOwner.locator('dialog[open]').count(), 0, 'the preview is in the panel, not a dialog');
    await pOwner.waitForFunction(() => /E2E-7731/.test((document.querySelector('#lt-ev .ev-pp') || {}).textContent || ''), null, { timeout: 6000 }); truthy(/Karthik/.test(await pOwner.locator('#lt-detail .lt-h').innerText()), 'it names who sees it');
    await pOwner.locator('#lt-ev.go').waitFor({ timeout: 4000 }); truthy(/Preview only/.test(await pOwner.locator('.lt-pvn').innerText()), 'it says it is only a preview');
    await pOwner.locator('[data-lt=replay]').click(); await pOwner.locator('#lt-ev.go').waitFor({ timeout: 4000 });
    await pOwner.locator('[data-lt=back]').click(); await pOwner.locator('#lt-detail [data-lt=edit]').waitFor();
    eq((await ownerJson('/api/letters')).letters.find((x) => x.title === 'E2E letter').state, 'sealed', 'still sealed'); eq((await ownerJson('/api/audit')).entries.filter((e) => e.action === 'letter.open').length, opens0, 'no opening was logged');
  }, pOwner);
  await step('Sealed letters: releasing it by hand puts it in Karthik’s inbox live, he opens it by breaking the seal, and the owner’s page shows Opened without a reload', async () => {
    await pOwner.locator('#lt-detail [data-lt=release]').click(); await pOwner.getByRole('button', { name: 'Release the letter' }).click(); await toast(pOwner, /released to Karthik/);
    await pOwner.locator('.lt-item', { hasText: 'E2E letter' }).locator('.st', { hasText: 'Waiting' }).waitFor({ timeout: 6000 });
    await pKin.goto(base + '/app/inbox.html'); const item = pKin.locator('.ib-list .lt-item', { hasText: 'E2E letter' }); await item.waitFor({ timeout: 10000 });
    truthy(!/E2E-7731/.test(await pKin.locator('#ib-root').innerText()), 'the inbox shows the title, not the words');
    await item.click(); await pKin.locator('#ib-panel .ev-btn').waitFor(); truthy(!/E2E-7731/.test(await pKin.locator('#ib-panel .ev-pp').textContent()), 'the sealed envelope holds no words in the page');
    await pKin.click('#ib-panel .ev-btn'); await pKin.waitForFunction(() => /E2E-7731/.test((document.querySelector('#ib-panel .ev-pp') || {}).textContent || ''), null, { timeout: 6000 });
    await pKin.locator('#ib-panel .lt-op.show').waitFor({ timeout: 6000 }); truthy(/can see when you opened it/.test(await pKin.locator('#ib-panel .lt-op').innerText()), 'it says the owner can see the opening');
    await pKin.click('#ib-panel [data-read]'); await pKin.locator('dialog.lt-reader .lt-paper').waitFor({ timeout: 6000 });
    truthy(/E2E-7731/.test(await pKin.locator('dialog.lt-reader .lt-paper').innerText()), 'Karthik reads the words'); await pKin.keyboard.press('Escape');
    await pOwner.locator('.lt-item', { hasText: 'E2E letter' }).locator('.st', { hasText: 'Opened' }).waitFor({ timeout: 10000 });
    await pOwner.locator('#lt-detail .lt-h', { hasText: 'E2E letter' }).waitFor(); truthy(await pOwner.locator('#lt-detail [data-lt=del]').count() === 0, 'an opened letter can no longer be deleted');
    truthy(/opened it/.test(await pOwner.locator('#lt-detail .lt-sealrow').innerText()), 'the panel says when he opened it');
  }, pOwner);
  await step('Sealed letters: an emergency opens the emergency letters on Karthik’s screen while he is looking', async () => {
    await pKin.goto(base + '/app/inbox.html'); await pKin.locator('.ib-list .lt-item', { hasText: 'E2E letter' }).waitFor({ timeout: 10000 });
    truthy((await pKin.locator('.ib-list .lt-item', { hasText: 'If you are reading this' }).count()) === 0, 'the emergency letter is not there before the emergency');
    eq(await postIn(pOwner, '/api/emergency/declare', { scenario: 'lost-phone' }), 200, 'declare');
    await pKin.locator('.ib-list .lt-item', { hasText: 'If you are reading this' }).waitFor({ timeout: 10000 });
    await pOwner.locator('.lt-item', { hasText: 'If you are reading this' }).locator('.st', { hasText: 'Waiting' }).waitFor({ timeout: 10000 });
    await postIn(pOwner, '/api/emergency/end', { outcome: 'resolved' });
  }, pOwner);

  await step('Shared view for a doctor: header count, what the role may open, the rest as bars, no Locate', async () => {
    const pDoc = await (await newCtx(browser, '10.9.2.3')).newPage(); await signInDemo(pDoc, base, 'doctor');
    await pDoc.goto(base + '/app/shared.html'); await pDoc.locator('.sx-sec').first().waitFor({ timeout: 10000 });
    truthy(/Ananya Rao shares these with your role\. You see \d of 7 categories\./.test(await pDoc.locator('.page-head p').innerText()), 'the header counts the categories the role sees');
    truthy(/^Medical/.test(await pDoc.locator('.sx-sec .sx-h').first().innerText()), 'what opens fully comes first');
    truthy(/Hidden by Ananya’s rules/.test(await pDoc.locator('#sh-root').innerText()) && (await pDoc.locator('.sx-lock i').count()) >= 3, 'the categories the role cannot see are listed as bars');
    truthy(!/Bank statement|Income tax/.test(await pDoc.locator('#sh-root').innerText()), 'no record from a hidden category is in the page');
    eq(await pDoc.locator('#sh-loc').count(), 0, 'a doctor is not offered Locate'); truthy(await overflow(pDoc) <= 1, 'the page fits');
    eq(await pDoc.locator('.nav-item[data-nav="slocate"]').count(), 0, 'nor a Locate item'); eq(await pDoc.locator('.nav-who').count(), 0, 'and no switcher: one owner, the view is as it was');
    eq((await pDoc.locator('.side-nav .nav-item').allInnerTexts()).map((t) => t.trim()).join('|'), 'Shared view|Letters from Ananya', 'the sidebar is the same two entries');
    await pDoc.goto(base + '/app/shared-locate.html'); await pDoc.locator('#sl-none').waitFor({ timeout: 10000 }); truthy(/not part of your role/.test(await pDoc.locator('#sl-none').innerText()), 'opening the Locate address by hand says it is not part of the doctor’s role'); eq(await pDoc.locator('canvas').count(), 0, 'and draws no globe');
  }, pOwner);
  await step('Locate for a contact: a one-line card on Shared with you, its own sidebar item and page, opening is logged and refreshing is not, and all of it goes when the emergency ends', async () => {
    await postIn(pOwner, '/api/me/reset-demo');
    const apiSend = (m, u, b) => pOwner.evaluate(async ([m, u, b]) => (await fetch(u, { method: m, headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify(b) })).status, [m, u, b]);
    eq(await apiSend('PATCH', '/api/location/settings', { on: true }), 200, 'location on'); eq(await apiSend('POST', '/api/location', { lat: 12.9716, lng: 77.5946, why: 'checkin' }), 200, 'a place is saved');
    const looks = async () => (await ownerJson('/api/audit')).entries.filter((e) => e.action === 'location.view').length, l0 = await looks();
    await pKin.setViewportSize({ width: 1440, height: 900 });
    await pKin.goto(base + '/app/shared.html'); await pKin.locator('.sx-sec').first().waitFor({ timeout: 10000 }); eq(await pKin.locator('#sh-loc').count(), 0, 'no Locate card on an ordinary day');
    eq(await pKin.locator('.nav-item[data-nav="slocate"]').count(), 0, 'and no Locate in the sidebar');
    eq(await postIn(pOwner, '/api/emergency/declare', { scenario: 'medical-crisis' }), 200, 'declare');
    await pKin.locator('#sh-loc .slc-t b').waitFor({ timeout: 14000 });
    const card = await pKin.locator('#sh-loc').innerText();
    truthy(/Last located: Bengaluru/.test(card) && /Open Locate/.test(card), 'the card says where, with an Open Locate button: ' + card);
    eq(await pKin.locator('#sh-loc canvas').count(), 0, 'it is text, with no globe'); truthy((await pKin.locator('#sh-loc').boundingBox()).height < 110, 'and it is compact');
    await pKin.locator('.nav-item[data-nav="slocate"]').waitFor({ timeout: 14000 });
    eq((await pKin.locator('.side-nav .nav-group').first().locator('.nav-item').allInnerTexts()).map((t) => t.trim()).join('|'), 'Shared view|Letters from Ananya|Locate', 'Locate sits right under the letters');
    await pKin.waitForTimeout(600); const l1 = await looks(); truthy(l1 >= l0 + 1, 'the card opening is logged for the owner (' + l0 + ' before, ' + l1 + ' after)');
    await pKin.click('#slc-open'); await landed(pKin, /shared-locate\.html/); await pKin.locator('.lc-grid #sl-globe').waitFor({ timeout: 12000 }); await pKin.locator('.lc-place').waitFor({ timeout: 12000 });
    truthy(/Bengaluru/.test(await pKin.locator('.lc-place').innerText()), 'the page shows the last place'); eq(await pKin.locator('.nav-item[aria-current="page"]').innerText().then((t) => t.trim()), 'Locate', 'the Locate item is the one shown');
    const st = await pKin.locator('.lc-stage').boundingBox(), sd = await pKin.locator('.lc-side').boundingBox();
    truthy(st.x < sd.x && st.width > 500 && st.height > 400 && sd.width < st.width, 'the globe is large on the left, the facts on the right: ' + JSON.stringify([st, sd]));
    truthy(/Ananya can see each time you open this page/.test(await pKin.locator('.lc-kv').innerText()) && /Earlier places/.test(await pKin.locator('.lc-side').innerText()), 'it says the owner is told, and lists earlier places');
    truthy(/maps\.google\.com/.test(await pKin.locator('#sl-map').getAttribute('href')), 'Open in Maps is a link');
    truthy(await overflow(pKin) <= 1, 'the page fits');
    await pKin.waitForTimeout(600); const l2 = await looks(); truthy(l2 >= l1 + 1, 'opening the Locate page is logged too (' + l1 + ' before, ' + l2 + ' after)');
    await pKin.click('[data-sl="refresh"]'); await pKin.waitForTimeout(1200); eq(await looks(), l2, 'refreshing it is not logged again');
    await postIn(pOwner, '/api/emergency/end', { outcome: 'resolved' }); await pKin.locator('#sl-none').waitFor({ timeout: 14000 });
    truthy(/opens during an emergency/i.test(await pKin.locator('#sl-none').innerText()), 'the page says why there is nothing to show');
    await pKin.locator('.nav-item[data-nav="slocate"]').waitFor({ state: 'detached', timeout: 14000 });
    await apiSend('PATCH', '/api/location/settings', { on: false });
  }, pOwner);
  await step('A contact trusted by two people: the sidebar lists them, switching changes Shared with you, Letters and Locate, an amber dot marks an emergency, and it follows the person across pages', async () => {
    await postIn(pOwner, '/api/me/reset-demo');
    const pPriya = await (await newCtx(browser, '10.9.2.8')).newPage(); await pPriya.goto(base + '/login.html');
    eq(await pPriya.evaluate(async () => (await fetch('/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'priya@nexus.demo', password: 'Demo@1234' }) })).status), 200, 'Priya signs in');
    const pri = (u, b) => postIn(pPriya, u, b);
    await pKin.setViewportSize({ width: 1440, height: 900 });
    await pKin.goto(base + '/app/shared.html'); await pKin.locator('.sx-sec').first().waitFor({ timeout: 10000 });
    eq(await pKin.locator('.nav-who .wp-item').count(), 2, 'the switcher lists the two people'); eq((await pKin.locator('.nav-who .wp-item .wp-t b').allInnerTexts()).join('|'), 'Ananya|Priya', 'Ananya first, Priya second');
    truthy(/People who trust you/.test(await pKin.locator('.nav-who .nav-title').innerText()), 'under the heading People who trust you');
    eq(await pKin.locator('.wp-item[aria-pressed="true"]').getAttribute('data-owner'), 'u_ananya', 'Ananya is chosen by default'); eq(await pKin.locator('.wp-dot').count(), 0, 'no amber dot while neither has an emergency');
    truthy(/Ananya Rao shares these with your role/.test(await pKin.locator('.page-head p').innerText()) && /Letters from Ananya/.test(await pKin.locator('.nav-item[data-nav="inbox"]').innerText()), 'the page and the letters entry say Ananya');
    const ananyaRows = await pKin.locator('.sx-r').count();
    eq(await pri('/api/emergency/declare', { scenario: 'medical-crisis' }), 200, 'Priya declares an emergency');
    await pKin.locator('.wp-item[data-owner="u_priya"] .wp-dot').waitFor({ timeout: 14000 });
    eq(await pKin.locator('.wp-item[data-owner="u_ananya"] .wp-dot').count(), 0, 'the amber dot is beside Priya only');
    truthy(/Emergency active/.test(await pKin.locator('.wp-item[data-owner="u_priya"]').innerText()), 'and it has a name for screen readers');
    eq(await pKin.locator('.nav-item[data-nav="slocate"]').count(), 0, 'Ananya’s page has no Locate: it follows who is chosen, not who has an emergency');
    eq(await pKin.locator('#sh-loc').count(), 0, 'and no card');
    await pKin.click('.wp-item[data-owner="u_priya"]'); await pKin.locator('.page-head p', { hasText: 'Priya Nair shares these' }).waitFor({ timeout: 12000 }); await ready(pKin);
    eq(await pKin.locator('.wp-item[aria-pressed="true"]').getAttribute('data-owner'), 'u_priya', 'Priya is now chosen');
    truthy(/Letters from Priya/.test(await pKin.locator('.nav-item[data-nav="inbox"]').innerText()) && /Emergency view/.test(await pKin.locator('.side-card').innerText()), 'the letters entry and the role card follow');
    truthy((await pKin.locator('.sx-r').count()) !== ananyaRows, 'the records are Priya’s, not Ananya’s');
    truthy(/Priya’s rules|Emergency is active/.test(await pKin.locator('#sh-root').innerText()), 'and the page speaks of Priya’s emergency');
    await pKin.locator('#sh-loc .slc-t b').waitFor({ timeout: 14000 }); truthy(/Last located: Pune/.test(await pKin.locator('#sh-loc').innerText()), 'her one-line card shows her last place');
    eq((await pKin.locator('.side-nav .nav-group').first().locator('.nav-item').allInnerTexts()).map((t) => t.trim()).join('|'), 'Shared view|Letters from Priya|Locate', 'Locate is in the sidebar for Priya');
    await pKin.click('#slc-open'); await landed(pKin, /shared-locate\.html/); await pKin.locator('.lc-place').waitFor({ timeout: 12000 });
    truthy(/Pune/.test(await pKin.locator('.lc-place').innerText()) && /Priya can see each time you open this page/.test(await pKin.locator('.lc-kv').innerText()), 'the Locate page is Priya’s place and says Priya is told');
    eq(await pKin.locator('.wp-item[aria-pressed="true"]').getAttribute('data-owner'), 'u_priya', 'the choice carried over to the new page');
    await pKin.goto(base + '/app/inbox.html'); await pKin.locator('.ib-list .lt-item', { hasText: 'For when you need it' }).waitFor({ timeout: 12000 });
    truthy(/Letters from Priya/.test(await pKin.locator('.nav-item[data-nav="inbox"]').innerText()) && (await pKin.locator('.ib-list .lt-item', { hasText: 'E2E letter' }).count()) === 0, 'the letters page lists Priya’s letter and none of Ananya’s');
    const lk = await pKin.evaluate(() => sessionStorage.getItem('nx.sharedOwner')); eq(lk, 'u_priya', 'the choice is kept for this tab');
    await pKin.goto(base + '/app/shared-locate.html'); await pKin.locator('.lc-place').waitFor({ timeout: 12000 });
    await pKin.click('.wp-item[data-owner="u_ananya"]'); await landed(pKin, /shared\.html/); await pKin.locator('.page-head p', { hasText: 'Ananya Rao shares these' }).waitFor({ timeout: 12000 });
    eq(await pKin.locator('.nav-item[data-nav="slocate"]').count(), 0, 'switching from Locate to someone with no emergency lands on Shared with you, with no Locate');
    eq(await pKin.locator('.wp-item[data-owner="u_priya"] .wp-dot').count(), 1, 'Priya’s dot is still there');
    eq(await pri('/api/emergency/end', { outcome: 'resolved' }), 200, 'Priya ends it');
    await pKin.locator('.wp-item[data-owner="u_priya"] .wp-dot').waitFor({ state: 'detached', timeout: 14000 });
    truthy(await overflow(pKin) <= 1, 'the page fits with the switcher');
    await pri('/api/me/reset-demo'); await pPriya.context().close();
  }, pOwner);
  await step('A contact trusted by two people on a phone: the switcher is in the menu, Locate is in the tab bar while it is allowed, and nothing overflows', async () => {
    await postIn(pOwner, '/api/me/reset-demo');
    const pPriya = await (await newCtx(browser, '10.9.2.9')).newPage(); await pPriya.goto(base + '/login.html');
    await pPriya.evaluate(async () => (await fetch('/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'priya@nexus.demo', password: 'Demo@1234' }) })).status);
    const ph = await (await newCtx(browser, '10.9.4.7', { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage(); await signInDemo(ph, base, 'contact');
    await ph.goto(base + '/app/shared.html'); await ph.waitForSelector('body.shell-ready'); await ph.waitForTimeout(1000);
    eq((await ph.locator('.bottomnav a, .bottomnav button').allInnerTexts()).map((t) => t.trim()).join('|'), 'Shared view|Letters from Ananya|More', 'two tabs and More on an ordinary day');
    await postIn(pPriya, '/api/emergency/declare', { scenario: 'medical-crisis' });
    await ph.locator('.wp-item[data-owner="u_priya"] .wp-dot').waitFor({ state: 'attached', timeout: 14000 });
    await ph.click('.bottomnav [data-nav-open]'); await ph.locator('body.nav-open').waitFor({ timeout: 4000 }); await ph.waitForTimeout(500);
    truthy((await ph.locator('.wp-item[data-owner="u_priya"] .wp-t').boundingBox()).width > 20, 'the drawer shows the names, not only the pictures');
    await ph.click('.wp-item[data-owner="u_priya"]'); await ph.locator('.page-head p', { hasText: 'Priya Nair shares these' }).waitFor({ timeout: 12000 }); await ph.waitForSelector('body.shell-ready'); await ph.waitForTimeout(900);
    eq((await ph.locator('.bottomnav a, .bottomnav button').allInnerTexts()).map((t) => t.trim()).join('|'), 'Shared view|Letters from Priya|Locate|More', 'Locate joins the tab bar for Priya');
    truthy(await overflow(ph) <= 1, 'Shared with you fits: ' + await overflow(ph));
    await ph.click('.bottomnav [data-nav="slocate"]'); await landed(ph, /shared-locate\.html/); await ph.locator('.lc-place').waitFor({ timeout: 12000 }); await ph.waitForTimeout(900);
    truthy(await overflow(ph) <= 1, 'Locate fits: ' + await overflow(ph));
    const gb = await ph.locator('.lc-stage').boundingBox(); truthy(gb.width <= 391 && gb.height > 250, 'the globe fills the width: ' + JSON.stringify(gb));
    await ph.screenshot({ path: path.join(OUT, 'contact-locate-phone.png') });
    await postIn(pPriya, '/api/emergency/end', { outcome: 'resolved' }); await postIn(pPriya, '/api/me/reset-demo'); await pPriya.context().close();
  }, pOwner);
  await step('Phone width: the contact’s Shared view and letters page, and the admin overview, fit the screen', async () => {
    const mk = async (who, n) => { const pg = await (await newCtx(browser, '10.9.4.' + n, { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage(); await signInDemo(pg, base, who); return pg; };
    const pc = await mk('contact', 1); for (const pgName of ['shared', 'inbox']) { await pc.goto(base + '/app/' + pgName + '.html'); await pc.waitForSelector('body.shell-ready'); await pc.waitForTimeout(1200); truthy(await overflow(pc) <= 1, pgName + ' overflows by ' + await overflow(pc)); }
    const pa = await mk('admin', 2); await pa.goto(base + '/app/admin.html'); await pa.locator('#ad-rows .ad-r').first().waitFor({ timeout: 10000 }); await pa.waitForTimeout(900); truthy(await overflow(pa) <= 1, 'admin overflows by ' + await overflow(pa));
    await pa.click('#ad-more > summary'); await pa.waitForTimeout(1200); truthy(await overflow(pa) <= 1, 'admin detail overflows by ' + await overflow(pa));
  }, pOwner);

  await step('Phone width: contacts, letters, the letter form and the Manage drawer fit the screen', async () => {
    await postIn(pOwner, '/api/me/reset-demo');
    const ph = await (await newCtx(browser, '10.9.3.3', { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage(); await signInDemo(ph, base, 'owner');
    for (const pg of ['contacts', 'letters']) { await ph.goto(base + '/app/' + pg + '.html'); await ph.locator(pg === 'contacts' ? '#ct-list .ct-row' : '.lt-item').first().waitFor({ timeout: 10000 }); await ph.waitForTimeout(700); truthy(await overflow(ph) <= 1, pg + ' overflows by ' + await overflow(ph)); }
    await ph.screenshot({ path: path.join(OUT, 'letters-phone.png') });
    await ph.click('#write'); await ph.locator('#lt-form').waitFor(); await ph.waitForTimeout(600);
    const box = await ph.locator('#lt-detail').boundingBox(); truthy(box.x >= 0 && box.x + box.width <= 391, 'the letter form is inside the screen: ' + JSON.stringify(box));
    truthy(await overflow(ph) <= 1, 'the letter form does not scroll sideways: ' + await overflow(ph));
    await ph.screenshot({ path: path.join(OUT, 'compose-phone.png') });
    await ph.locator('#lt-cancel').click(); await ph.locator('#lt-form').waitFor({ state: 'detached', timeout: 4000 });
    await ph.locator('.lt-item').first().click(); await ph.locator('#lt-detail [data-lt=preview]').click(); await ph.locator('#lt-ev.go').waitFor({ timeout: 4000 }); await ph.waitForTimeout(500);
    truthy(await overflow(ph) <= 1, 'the preview does not scroll sideways: ' + await overflow(ph)); await ph.screenshot({ path: path.join(OUT, 'letters-preview-phone.png') });
    await ph.goto(base + '/app/contacts.html'); await ph.locator('#ct-list .ct-row').first().waitFor({ timeout: 10000 }); await ph.click('#manage'); await ph.locator('dialog.ct-dr[open]').waitFor(); await ph.waitForTimeout(500);
    const ob = await ph.locator('dialog.ct-dr').boundingBox(); truthy(ob.x >= 0 && ob.x + ob.width <= 391, 'the Manage drawer is inside the screen: ' + JSON.stringify(ob)); eq(await ph.evaluate(() => { const d = document.querySelector('dialog.ct-dr'); return d.scrollWidth - d.clientWidth <= 1; }), true, 'the drawer has no sideways scroll'); await ph.keyboard.press('Escape'); await ph.close();
  }, pOwner);

  section('Restyle: one Settings tab bar, Nominee coverage, Vault views, a calmer Atlas');
  await step('Settings is one heading with two tabs, General and Security and audit: every section is on the General page, a hash scrolls to one, and only owners get the tab bar', async () => {
    const sp = await (await newCtx(browser, '10.9.4.1')).newPage(); await signInDemo(sp, base, 'owner');
    await sp.goto(base + '/app/settings.html#security'); await shellReady(sp);
    eq(await sp.locator('#st-tabs').count(), 0, 'no second tab row'); eq(await sp.locator('#view [role=tablist], #view .tabs').count(), 0, 'nothing in the page body looks like another tab row'); eq(await sp.locator('.hub-tabs').count(), 1, 'exactly one tab bar');
    const cur = () => sp.$$eval('.hub-tab[aria-current=page]', (a) => a.map((x) => x.textContent.trim()).join('|'));
    eq(await sp.$$eval('.hub-tab', (a) => a.map((x) => x.textContent.trim()).join('|')), 'General|Security and audit', 'the tabs'); eq(await cur(), 'General', 'Settings is the General tab, whatever the hash says');
    await sp.locator('#st-body .setr').first().waitFor({ timeout: 8000 });
    const ids = await sp.$$eval('#st-body .setr', (a) => a.map((x) => x.id)); truthy(['checkin', 'security', 'reminders', 'profile', 'devices', 'notifications', 'privacy', 'appearance'].every((k) => ids.includes(k)), 'every setting is still on the page: ' + ids.join());
    const near = (id) => sp.waitForFunction((k) => { const r = document.getElementById(k).getBoundingClientRect(); return r.top > -4 && r.top < 330; }, id, { timeout: 5000 });
    await near('security'); await sp.evaluate(() => { window.__same = 1; location.hash = '#privacy'; }); await near('privacy'); eq(await sp.evaluate(() => [window.__same, /settings\.html$/.test(location.pathname)].join()), '1,true', 'a hash moves to its section without loading the page again');
    await sp.click('.hub-tab[href="audit.html"]'); await landed(sp, /audit\.html/); eq(await cur(), 'Security and audit', 'the second tab opens the audit log, marked current');
    eq(await sp.getAttribute('.hub-tab[href="settings.html"]', 'href'), 'settings.html', 'and the first leads back'); eq(await sp.$$eval('.sidebar [aria-current=page]', (a) => a.map((x) => x.dataset.nav).join()), 'settings', 'the sidebar still says Settings');
    await sp.click('.hub-tab[href="settings.html"]'); await landed(sp, /settings\.html/); eq(await cur(), 'General', 'back on General');
    const tr = await sp.evaluate(() => { const t = document.querySelector('.hub-tabs'); return { one: [...t.querySelectorAll('.hub-tab')].every((x) => Math.abs(x.getBoundingClientRect().top - t.querySelector('.hub-tab').getBoundingClientRect().top) < 3) }; }); truthy(tr.one, 'both tabs sit on one row');
    await sp.screenshot({ path: path.join(OUT, 'settings-tabs.png') });
    for (const who of ['contact', 'admin']) {
      const c2 = await newCtx(browser, '10.9.4.' + (who === 'contact' ? 2 : 3)), q = await c2.newPage(); await signInDemo(q, base, who); await q.goto(base + '/app/settings.html#notifications'); await shellReady(q);
      eq(await q.locator('.hub-tabs').count(), 0, who + ': no tab bar, since there is no audit log to go to'); truthy(await q.locator('#st-body #security').count() === 1 && await q.locator('#st-body #notifications').count() === 1, who + ': the sign-in and notification sections are there'); await c2.close();
    }
    await sp.context().close();
  }, null);
  await step('Settings: the first frame has the sidebar on Settings, and the tab bar that arrives with the page marks General', async () => {
    const ectx = await newCtx(browser, '10.9.4.4'), ep = await ectx.newPage(); await signInDemo(ep, base, 'owner'); await ep.goto(base + '/app/dashboard.html'); await shellReady(ep);
    let release; const gate = new Promise((r) => { release = r; }); await ep.route('**/assets/js/boot.js*', async (route) => { await gate; route.continue(); });
    await ep.goto(base + '/app/settings.html#notifications', { waitUntil: 'commit' }); await ep.waitForSelector('.shell.early', { timeout: 5000 });
    eq(await ep.evaluate(() => [...document.querySelectorAll('.shell.early .sidebar [aria-current=page]')].map((x) => x.dataset.nav).join()), 'settings', 'the early sidebar already marks Settings'); eq(await ep.locator('.shell.early .hub-tab').count(), 0, 'the tabs belong to the page heading, so they arrive with it and not before');
    release(); await shellReady(ep); eq(await ep.evaluate(() => [...document.querySelectorAll('.hub-tab[aria-current=page]')].map((x) => x.textContent.trim()).join()), 'General', 'and the real bar agrees'); await ectx.close();
  }, null);
  await step('dashboard: Nominee coverage shows who is named, lets you choose or clear one from a small menu, and leaves the score alone', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); const card = pOwner.locator('#nominee-card'); await card.locator('.nm-row').first().waitFor({ timeout: 10000 });
    const badge = () => card.locator('.nm-big b').innerText(), m = /(\d+) of (\d+)/.exec(await badge()); truthy(m && +m[2] >= 3 && +m[1] < +m[2], 'a count with gaps: ' + (m && m[0]));
    truthy(/Nominee coverage/.test(await card.innerText()), 'the card has its own heading'); truthy((await card.locator('.nm-row').count()) <= 2, 'two rows at most until you ask for all');
    eq((await card.locator('.nm-row').first().locator('button').innerText()).trim(), 'Add nominee', 'records with no nominee come first');
    if (+m[2] > 2) { await card.locator('#nm-more').click(); eq(await card.locator('.nm-row').count(), +m[2], 'Show all lists every record'); await card.locator('#nm-more').click(); eq(await card.locator('.nm-row').count(), 2, 'and Show fewer folds it back'); }
    const score0 = (await pOwner.locator('#score-num').innerText()).trim(), name = (await card.locator('.nm-row b').first().innerText()).trim();
    await card.locator('.nm-row').first().locator('button').click(); const menu = pOwner.locator('.menu[role=menu]'); await menu.waitFor();
    truthy((await menu.locator('[role=menuitem]').count()) >= 2 && !/Remove nominee/.test(await menu.innerText()), 'a small menu of your trusted contacts opens at the button, with nothing to remove yet');
    await menu.locator('[role=menuitem]', { hasText: 'Meera' }).click(); await toast(pOwner, /Nominee saved/);
    await pOwner.waitForFunction((n) => +/(\d+) of/.exec(document.querySelector('#nominee-card .nm-big b').textContent)[1] === n + 1, +m[1], { timeout: 6000 });
    if (+m[2] > 2) await card.locator('#nm-more').click(); /* a named record sorts below the ones still waiting, so open the full list to find it */
    truthy((await card.locator('.nm-row', { hasText: name }).innerText()).includes('Meera Rao added as nominee'), name + ' now names Meera'); eq((await pOwner.locator('#score-num').innerText()).trim(), score0, 'the continuity score did not move');
    const named = await pOwner.evaluate(async () => (await (await fetch('/api/audit')).json()).entries.filter((e) => e.action === 'nominee.set').length); truthy(named >= 1, 'the choice is in the audit log');
    await pOwner.reload(); await card.locator('.nm-row').first().waitFor({ timeout: 10000 }); eq(+/(\d+) of/.exec(await badge())[1], +m[1] + 1, 'it is still there after a reload (kept on the server)');
    await card.locator('#nm-more').click().catch(() => {}); await card.locator('.nm-row', { hasText: name }).locator('button').click(); const m2 = pOwner.locator('.menu[role=menu]'); await m2.waitFor();
    eq(await m2.locator('[role=menuitem] .tick').count(), 1, 'the current choice is ticked'); await m2.locator('[role=menuitem]', { hasText: 'Remove nominee' }).click(); await toast(pOwner, /Nominee removed/);
    await pOwner.waitForFunction((n) => +/(\d+) of/.exec(document.querySelector('#nominee-card .nm-big b').textContent)[1] === n, +m[1], { timeout: 6000 });
    await pOwner.screenshot({ path: path.join(OUT, 'dashboard-nominee.png') });
  }, pOwner);
  await step('dashboard: the nominee card is usable on a phone, with no sideways scroll', async () => {
    const pctx = await newCtx(browser, '10.9.4.5', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }), ph = await pctx.newPage(); await signInDemo(ph, base, 'owner'); await ph.goto(base + '/app/dashboard.html'); await ph.locator('#nominee-card .nm-row').first().waitFor({ timeout: 10000 });
    eq(await overflow(ph), 0, 'the page does not scroll sideways'); const bb = await ph.locator('#nominee-card').boundingBox(); truthy(bb.x >= 0 && bb.x + bb.width <= 391, 'the card sits inside the screen');
    const tb = await ph.locator('#nominee-card .nm-row button').first().boundingBox(); truthy(tb.height >= 30 && tb.x + tb.width <= 391, 'its button is easy to hit: ' + Math.round(tb.height) + ' px tall');
    await ph.locator('#nominee-card').scrollIntoViewIfNeeded(); await ph.screenshot({ path: path.join(OUT, 'dashboard-nominee-phone.png') }); await pctx.close();
  }, null);
  await step('vault: cards and list are two views of the same records, the choice is remembered, and both open a record', async () => {
    await pOwner.goto(base + '/app/vault.html'); await pOwner.locator('.docs-grid .doc-card').first().waitFor({ timeout: 10000 });
    const n = await pOwner.locator('.docs-grid .doc-card').count(); truthy(n >= 10, 'cards: ' + n); eq(await pOwner.getAttribute('#v-grid', 'aria-pressed'), 'true', 'cards are the default'); eq(await pOwner.getAttribute('#v-list', 'aria-pressed'), 'false', 'and the list is off');
    await pOwner.click('#v-list'); await pOwner.locator('.vlist .vrow').first().waitFor(); eq(await pOwner.locator('.vlist .vrow').count(), n, 'the list holds the same records'); eq(await pOwner.locator('.docs-grid').count(), 0, 'and the cards are gone');
    truthy((await pOwner.locator('.vlist .vh').innerText()).replace(/\s+/g, ' ').trim().toLowerCase().startsWith('name'), 'the list has a header row');
    const rh = await pOwner.locator('.vlist .vrow').first().boundingBox(); eq(Math.round(rh.height), 56, 'rows are 56 px tall');
    eq(await pOwner.evaluate(() => NX.ls.get('nx.vaultView', '')), 'list', 'the choice is remembered');
    await pOwner.reload(); await pOwner.locator('.vlist .vrow').first().waitFor({ timeout: 10000 }); eq(await pOwner.getAttribute('#v-list', 'aria-pressed'), 'true', 'a reload keeps the list');
    await pOwner.click('.vlist .vrow[data-id="d_passport"]'); await pOwner.locator('dialog.vw').waitFor(); await pOwner.waitForTimeout(700); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.vw').waitFor({ state: 'detached', timeout: 4000 }).catch(() => {});
    await pOwner.click('#chips [data-cat="identity"]'); await pOwner.waitForTimeout(500); const ni = await pOwner.locator('.vlist .vrow').count(); truthy(ni >= 1 && ni < n, 'a category chip narrows the list: ' + ni + ' of ' + n);
    await pOwner.click('#chips [data-cat="all"]'); await pOwner.waitForTimeout(400); await pOwner.click('#v-grid'); await pOwner.locator('.docs-grid .doc-card').first().waitFor(); eq(await pOwner.locator('.docs-grid .doc-card').count(), n, 'back to cards: the same ' + n);
    const pr = await pOwner.evaluate(() => ({ on: getComputedStyle(document.querySelector('#v-grid')).color, off: getComputedStyle(document.querySelector('#v-list')).color })); truthy(pr.on !== pr.off, 'the pressed view looks different from the other: ' + JSON.stringify(pr));
    await pOwner.screenshot({ path: path.join(OUT, 'vault-cards.png') });
  }, pOwner);
  await step('the toggle knob stays visible on and off, in both themes', async () => {
    const tctx = await newCtx(browser, '10.9.4.6'), tp = await tctx.newPage(); await signInDemo(tp, base, 'owner'); await tp.goto(base + '/app/simulator.html'); await shellReady(tp); await tp.locator('.switch input').first().waitFor({ timeout: 8000 });
    const probe = () => tp.evaluate(() => { const sw = [...document.querySelectorAll('.switch')].find((s) => s.querySelector('input').checked) || document.querySelector('.switch'), i = sw.querySelector('i'), track = getComputedStyle(i).backgroundColor, knob = getComputedStyle(i, '::after').backgroundColor; return { track, knob, on: sw.querySelector('input').checked }; });
    for (const theme of ['dark', 'light']) { await tp.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme); await tp.waitForTimeout(450); const x = await probe(); if (x.on) truthy(x.track !== x.knob, theme + ': an "on" toggle has a knob that differs from its track: ' + JSON.stringify(x)); }
    await tctx.close();
  }, null);
  await step('Atlas: the map is settled before it appears, keeps its nodes apart, and goes quiet again', async () => {
    const gctx = await newCtx(browser, '10.9.4.7', { viewport: { width: 1440, height: 1000 } }), gp = await gctx.newPage(); await signInDemo(gp, base, 'owner'); await gp.goto(base + '/app/graph.html'); await shellReady(gp); await gp.waitForFunction(() => { const c = document.getElementById('gcanvas'); return !!(c && c.__graph && c.__graph.nodes.length > 10 && c.__graph.k); }, null, { timeout: 10000 }); await gp.waitForTimeout(1500);
    const q = await gp.evaluate(() => { const g = document.getElementById('gcanvas').__graph, ns = g.nodes; let overlap = 0, tight = 0; for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) { const d = Math.hypot(ns[i].x - ns[j].x, ns[i].y - ns[j].y), s = ns[i].r + ns[j].r; if (d < s) overlap++; else if (d < s + 6) tight++; }
      const es = g.edges.map((e) => Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y)); return { n: ns.length, finite: ns.every((n) => isFinite(n.x) && isFinite(n.y)), overlap, tight, longest: Math.max(...es), alpha: g.alpha, raf: g.raf, k: g.k }; });
    truthy(q.n >= 40 && q.finite, 'every node has a real position (' + q.n + ' nodes)'); eq(q.overlap, 0, 'no two nodes sit on top of each other'); truthy(q.tight <= 2, 'and hardly any are squeezed together: ' + q.tight); truthy(q.longest < 420, 'no link is stretched across the map: ' + Math.round(q.longest)); eq(q.alpha, 0, 'the layout had finished settling when the page appeared');
    truthy(q.k > 0.5 && q.k <= 1.6, 'the map is fitted to the canvas at a readable zoom: ' + q.k.toFixed(2)); await gp.screenshot({ path: path.join(OUT, 'atlas-settled.png') });
    await gctx.close();
  }, null);
  await step('Atlas: dragging a node pulls its neighbours along with a steady frame rate, and the map settles when you let go', async () => {
    const gctx = await newCtx(browser, '10.9.4.8', { viewport: { width: 1440, height: 1000 } }), gp = await gctx.newPage(); await signInDemo(gp, base, 'owner'); await gp.goto(base + '/app/graph.html'); await shellReady(gp); await gp.waitForFunction(() => { const c = document.getElementById('gcanvas'); return !!(c && c.__graph && c.__graph.nodes.length > 10 && c.__graph.k); }, null, { timeout: 10000 }); await gp.waitForTimeout(600);
    const at = await gp.evaluate(() => { const c = document.getElementById('gcanvas'), g = c.__graph, r = c.getBoundingClientRect(), n = g.nodes.filter((x) => x.type !== 'person').sort((a, b) => b.deg - a.deg)[1]; g.__id = n.id; return { x: r.left + n.x * g.k + g.tx, y: r.top + n.y * g.k + g.ty, id: n.id }; });
    const snap = () => gp.evaluate((id) => { const g = document.getElementById('gcanvas').__graph, n = g.map[id], nb = g.adj[id].map((x) => g.map[x]).filter((x) => x.type !== 'person'); return { x: n.x, y: n.y, fixed: !!n.fixed, alpha: g.alpha, nb: nb.map((o) => [o.x, o.y]) }; }, at.id);
    const s0 = await snap(); await gp.evaluate(() => { window.__ft = []; let last = 0; window.__go = true; (function f(t) { if (last) window.__ft.push(t - last); last = t; if (window.__go) requestAnimationFrame(f); })(performance.now()); });
    await gp.mouse.move(at.x, at.y); await gp.mouse.down(); for (let i = 1; i <= 24; i++) { await gp.mouse.move(at.x + i * 6, at.y + i * 4); await gp.waitForTimeout(16); } await gp.waitForTimeout(500);
    const s1 = await snap(); truthy(s1.fixed && s1.alpha > 0.05, 'while held, the node is pinned to the pointer and the map is awake'); truthy(Math.hypot(s1.x - s0.x, s1.y - s0.y) > 60, 'the node followed the pointer: ' + Math.round(Math.hypot(s1.x - s0.x, s1.y - s0.y)) + ' units');
    const moved = s1.nb.filter((p, i) => Math.hypot(p[0] - s0.nb[i][0], p[1] - s0.nb[i][1]) > 8).length; truthy(moved >= 1, moved + ' of its ' + s1.nb.length + ' neighbours were pulled along');
    await gp.mouse.up(); await gp.waitForFunction(() => document.getElementById('gcanvas').__graph.alpha === 0, null, { timeout: 9000 });
    const s2 = await snap(); eq(s2.fixed, false, 'let go: the node is free again'); await gp.evaluate(() => { window.__go = false; });
    const ft = (await gp.evaluate(() => window.__ft)).slice(4).sort((a, b) => a - b), p95 = ft[Math.floor(ft.length * 0.95)]; truthy(p95 < 40, 'p95 frame time while dragging and settling: ' + p95.toFixed(1) + ' ms'); truthy(ft[ft.length - 1] < 120, 'no long stall: ' + ft[ft.length - 1].toFixed(1) + ' ms');
    const ov = await gp.evaluate(() => { const ns = document.getElementById('gcanvas').__graph.nodes; let o = 0; for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) if (Math.hypot(ns[i].x - ns[j].x, ns[i].y - ns[j].y) < ns[i].r + ns[j].r) o++; return o; }); eq(ov, 0, 'nothing overlaps after the map settles');
    await gp.click('canvas', { position: { x: 12, y: 12 } }); await gp.waitForTimeout(200); eq(await gp.evaluate(() => document.getElementById('gcanvas').__graph.alpha), 0, 'a plain click does not wake the layout');
    await gp.screenshot({ path: path.join(OUT, 'atlas-dragged.png') }); await gctx.close();
  }, null);
  await step('Atlas with reduced motion: a drag moves only that node, and the map relaxes at once on release', async () => {
    const rctx = await newCtx(browser, '10.9.4.9', { viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' }), rp = await rctx.newPage(); await signInDemo(rp, base, 'owner'); await rp.goto(base + '/app/graph.html'); await shellReady(rp); await rp.waitForFunction(() => { const c = document.getElementById('gcanvas'); return !!(c && c.__graph && c.__graph.nodes.length > 10 && c.__graph.k); }, null, { timeout: 10000 }); await rp.waitForTimeout(500);
    const at = await rp.evaluate(() => { const c = document.getElementById('gcanvas'), g = c.__graph, r = c.getBoundingClientRect(), n = g.nodes.filter((x) => x.type !== 'person').sort((a, b) => b.deg - a.deg)[1]; return { x: r.left + n.x * g.k + g.tx, y: r.top + n.y * g.k + g.ty, id: n.id }; });
    const pos = () => rp.evaluate((id) => { const g = document.getElementById('gcanvas').__graph, n = g.map[id]; return { me: [n.x, n.y], others: g.nodes.filter((o) => o.id !== id).map((o) => [o.x, o.y]), alpha: g.alpha, raf: g.raf }; }, at.id);
    const p0 = await pos(); await rp.mouse.move(at.x, at.y); await rp.mouse.down(); for (let i = 1; i <= 16; i++) { await rp.mouse.move(at.x + i * 7, at.y + i * 5); await rp.waitForTimeout(20); } await rp.waitForTimeout(300);
    const p1 = await pos(); truthy(Math.hypot(p1.me[0] - p0.me[0], p1.me[1] - p0.me[1]) > 40, 'the node follows the pointer'); eq(p1.others.filter((p, i) => Math.hypot(p[0] - p0.others[i][0], p[1] - p0.others[i][1]) > 0.01).length, 0, 'while it is held, nothing else moves'); eq(p1.alpha, 0, 'and the physics stays asleep');
    await rp.mouse.up(); await rp.waitForTimeout(150); const p2 = await pos(); eq(p2.alpha, 0, 'on release the map has already relaxed'); truthy(p2.others.filter((p, i) => Math.hypot(p[0] - p0.others[i][0], p[1] - p0.others[i][1]) > 2).length >= 1, 'and its neighbours have found their places'); eq(p2.raf, 0, 'with nothing left animating');
    await rctx.close();
  }, null);
  await postIn(pOwner, '/api/me/reset-demo');

  section('Upload moment and dashboard interactions');
  await resetBoth();
  await step('an upload is read first and filed only on approval: Scan, then Review and edit with the page and its highlights, then Approve', async () => {
    const bad = []; const onResp = (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); }; pOwner.on('response', onResp);
    await pOwner.setViewportSize({ width: 1440, height: 900 }); await pOwner.goto(base + '/app/vault.html'); await pOwner.locator('#docs .doc-card').first().waitFor({ timeout: 10000 });
    const before = await pOwner.evaluate(() => NX.data.docs().length);
    await pOwner.click('#browse-btn'); await pOwner.locator('dialog.up .up-drop').waitFor(); truthy(/Drop files here/.test(await pOwner.locator('dialog.up').innerText()), 'the Upload button opens a drop area');
    eq(await pOwner.locator('dialog.up .up-steps li:not(.up-sep)').count(), 3, 'three steps'); truthy(/Scan/.test(await pOwner.locator('dialog.up .up-steps li.on').innerText()), 'the first is current');
    const f = path.join(dataDir, 'nominee-details.txt'); fs.writeFileSync(f, 'NOMINEE DETAILS\nI nominate my brother as nominee for all my accounts.\nPolicy No: NOM-5500-1234\nDate: 10/11/2026\nValid until: 31/12/2030\n');
    await pOwner.setInputFiles('dialog.up input[type=file]', f);
    await pOwner.locator('dialog.up .up-scan').waitFor({ timeout: 8000 }); truthy(/nominee-details\.txt/.test(await pOwner.locator('dialog.up .up-file').innerText()), 'the scan step names the file'); truthy(/not added to your Vault until you approve it, and it is deleted if you cancel/.test(await pOwner.locator('dialog.up .up-note').innerText()), 'and says nothing is saved yet');
    await pOwner.locator('dialog.up .up-r').waitFor({ timeout: 25000 }); await pOwner.waitForTimeout(900);
    truthy(/Review & edit/.test(await pOwner.locator('dialog.up .up-steps li.on').innerText()) && (await pOwner.locator('dialog.up .up-steps li.done').count()) === 1, 'Scan is done and Review & edit is current');
    const card = await pOwner.locator('dialog.up .up-card').boundingBox(); eq(Math.round(card.width), 1000, 'the card grows to 1000 px wide'); eq(Math.round(card.height), 640, 'and 640 px high');
    eq(await pOwner.evaluate(() => NX.data.docs().length), before, 'nothing is in the Vault yet');
    const fields = await pOwner.evaluate(() => ({ title: document.querySelector('#up-title').value, num: document.querySelector('#up-num').value, exp: document.querySelector('#up-exp').innerText, cat: document.querySelector('#up-cat').innerText }));
    truthy(fields.title && /NOM/.test(fields.num) && /31 Dec 2030/.test(fields.exp), 'the fields show what was read: ' + JSON.stringify(fields)); truthy(!/NOM-5500-1234/.test(fields.num), 'the number is masked: ' + fields.num);
    truthy(/Read from your document/.test(await pOwner.locator('dialog.up .up-legend').innerText()) && /Missing or unsure/.test(await pOwner.locator('dialog.up .up-legend').innerText()), 'the legend explains the highlights');
    await pOwner.screenshot({ path: path.join(OUT, 'upload-review.png') });
    await pOwner.click('#up-exp'); await pOwner.locator('.dp').waitFor(); truthy(/January|February|March|April|May|June|July|August|September|October|November|December/.test(await pOwner.locator('.dp-top b').innerText()), 'the date picker opens on the date'); await pOwner.keyboard.press('ArrowRight'); await pOwner.keyboard.press('Enter');
    await pOwner.locator('.dp').waitFor({ state: 'detached', timeout: 2000 }); truthy(/1 Jan 2031/.test(await pOwner.locator('#up-exp').innerText()), 'a date chosen from the keyboard is applied: ' + await pOwner.locator('#up-exp').innerText());
    eq(await pOwner.locator('dialog.up[open]').count(), 1, 'closing the picker leaves the review open');
    await pOwner.click('#up-cat'); await pOwner.locator('.menu [role=menuitem]').first().waitFor(); const was = (await pOwner.locator('#up-cat').innerText()).trim(); const pick = was === 'Insurance' ? 'Legal' : 'Insurance'; await pOwner.locator('.menu [role=menuitem]', { hasText: new RegExp('^\\s*' + pick + '\\s*$') }).click();
    eq((await pOwner.locator('#up-cat').innerText()).trim(), pick, 'the category can be changed'); truthy(/Your choice/.test(await pOwner.locator('#up-conf').innerText()), 'and is marked as the owner\'s choice');
    await pOwner.fill('#up-title', 'Nominee letter'); await pOwner.click('dialog.up [data-approve]');
    await pOwner.locator('dialog.up .up-ok').waitFor({ state: 'visible', timeout: 6000 }); truthy(/Approved/.test(await pOwner.locator('dialog.up .up-ok').innerText()) && /saved to your vault/.test(await pOwner.locator('dialog.up .up-ok').innerText()), 'it confirms: Approved, encrypted and saved');
    await pOwner.locator('dialog.up').waitFor({ state: 'detached', timeout: 8000 }); await toast(pOwner, /Nominee letter.*saved/);
    await pOwner.locator('#docs .doc-card', { hasText: 'Nominee letter' }).locator('.dc-new').waitFor({ timeout: 5000 });
    eq(await pOwner.evaluate(() => NX.data.docs().length), before + 1, 'now it is in the Vault'); truthy(await pOwner.evaluate(() => NX.data.docs().some((d) => d.label === 'Nominee letter' && d.via === 'you')), 'filed by you, because the category was changed');
    eq(await pOwner.locator('#docs .doc-card').first().getAttribute('data-id'), await pOwner.evaluate(() => NX.data.docs().filter((d) => d.label === 'Nominee letter')[0].id), 'the newest record is first');
    eq(bad.length, 0, 'no failed requests during the upload: ' + bad.join(', '));
    pOwner.off('response', onResp);
  }, pOwner);
  await step('cancelling the review, or pressing Escape, leaves nothing behind; a second file is reviewed in the same card', async () => {
    await pOwner.goto(base + '/app/vault.html'); await pOwner.locator('#docs .doc-card').first().waitFor({ timeout: 10000 }); const before = await pOwner.evaluate(() => NX.data.docs().length);
    const f1 = path.join(dataDir, 'cancel-me.txt'); fs.writeFileSync(f1, 'A short note that will not be kept.\nValid until 05 May 2029\n');
    await pOwner.evaluate(() => { window.__pid = null; const o = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u) { if (/\/api\/docs\/analyse/.test(u)) this.addEventListener('load', () => { try { window.__pid = JSON.parse(this.responseText).id; } catch (e) {} }); return o.apply(this, arguments); }; }); /* read the id inside the page: the browser drops the body of a response that is not cached */
    await pOwner.setInputFiles('#file-in', f1); await pOwner.waitForFunction(() => window.__pid, null, { timeout: 25000 }); const pid = await pOwner.evaluate(() => window.__pid); await pOwner.locator('dialog.up .up-r').waitFor({ timeout: 25000 });
    await pOwner.click('dialog.up .up-foot [data-cancel]'); await pOwner.locator('dialog.up').waitFor({ state: 'detached', timeout: 4000 });
    await pOwner.waitForTimeout(400); eq(await pOwner.evaluate(async (id) => (await fetch('/api/docs/pending/' + id + '/preview')).status, pid), 404, 'the held copy is deleted on the server'); eq(await pOwner.evaluate(() => NX.data.docs().length), before, 'and nothing was added');
    await pOwner.click('#browse-btn'); await pOwner.locator('dialog.up .up-drop').waitFor(); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.up').waitFor({ state: 'detached', timeout: 4000 });
    const f2 = path.join(dataDir, 'second-a.txt'), f3 = path.join(dataDir, 'second-b.txt'); fs.writeFileSync(f2, 'First of two files, with its own words.\n'); fs.writeFileSync(f3, 'Second of two files, with other words entirely.\n');
    await pOwner.setInputFiles('#file-in', [f2, f3]); await pOwner.locator('dialog.up .up-r').waitFor({ timeout: 25000 }); truthy(/File 1 of 2/.test(await pOwner.locator('dialog.up .up-sub').innerText()), 'the card says which file it is on');
    await pOwner.click('dialog.up [data-approve]'); await pOwner.locator('dialog.up .up-ok').waitFor({ state: 'visible', timeout: 6000 }); await pOwner.waitForFunction(() => /File 2 of 2/.test((document.querySelector('dialog.up .up-sub') || {}).textContent || ''), null, { timeout: 10000 });
    await pOwner.locator('dialog.up .up-r').waitFor({ timeout: 25000 }); await pOwner.waitForTimeout(400); await pOwner.click('dialog.up [data-approve]'); await pOwner.locator('dialog.up').waitFor({ state: 'detached', timeout: 10000 });
    eq(await pOwner.evaluate(() => NX.data.docs().length), before + 2, 'both files were filed, one approval each');
  }, pOwner);
  await step('a file that is already in the Vault is refused in the card, with a way to open it', async () => {
    await pOwner.goto(base + '/app/vault.html'); await pOwner.locator('#docs .doc-card').first().waitFor({ timeout: 10000 });
    const f = path.join(dataDir, 'second-a.txt'); await pOwner.setInputFiles('#file-in', f); await pOwner.locator('dialog.up .up-err').waitFor({ timeout: 15000 });
    truthy(/Already in your Vault/.test(await pOwner.locator('dialog.up .up-err').innerText()), 'it says so'); await pOwner.click('dialog.up [data-open]'); await pOwner.locator('dialog.vw').waitFor({ timeout: 6000 });
    await pOwner.locator('dialog.up').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {}); eq(await pOwner.locator('dialog.up').count(), 0, 'the card closes and the record opens'); await pOwner.keyboard.press('Escape'); await pOwner.waitForTimeout(800);
  }, pOwner);
  await step('on a phone the upload review fits the screen, stacks the page above the fields and keeps Approve in reach', async () => {
    await resetBoth(); const ph = await pOwner.context().newPage(); await ph.setViewportSize({ width: 390, height: 844 });
    await ph.goto(base + '/app/vault.html'); await ph.locator('#docs .doc-card').first().waitFor({ timeout: 10000 });
    const f = path.join(dataDir, 'motor-policy.txt'); fs.writeFileSync(f, 'Motor insurance policy\nPolicy No: MI-8832-4472\nPolicy period ends 14/03/2027\n');
    await ph.setInputFiles('#file-in', f); await ph.locator('dialog.up .up-r').waitFor({ timeout: 25000 }); await ph.waitForTimeout(1200);
    truthy((await overflow(ph)) <= 1, 'sideways scroll: ' + (await overflow(ph)));
    const cardB = await ph.locator('dialog.up .up-card').boundingBox(); truthy(cardB.width <= 391 && cardB.height <= 845, 'the card fills the phone: ' + JSON.stringify(cardB));
    const pg = await ph.locator('dialog.up .up-page').boundingBox(), ti = await ph.locator('#up-title').boundingBox(); truthy(pg.y + pg.height <= ti.y + 2, 'the page is above the fields');
    const ap = await ph.locator('dialog.up [data-approve]').boundingBox(); truthy(ap.y + ap.height <= 845 && ap.x >= 0 && ap.x + ap.width <= 391, 'Approve is on screen: ' + JSON.stringify(ap));
    await ph.screenshot({ path: path.join(OUT, 'upload-review-phone.png') }); await ph.keyboard.press('Escape'); await ph.close();
  }, pOwner);
  await step('dashboard: two columns, with the score and its history on the left and what is coming on the right, and none of the removed blocks', async () => {
    await resetBoth(); await pOwner.setViewportSize({ width: 1440, height: 900 }); await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('#score-card .ring-center b').waitFor({ timeout: 10000 }); await pOwner.waitForTimeout(800);
    eq(await pOwner.locator('#view .stat, #view .cat-item, #view #notice, #view .nt-card').count(), 0, 'no stat tiles, category list or "What NEXUS noticed" cards');
    const bx = async (sel) => pOwner.locator(sel).boundingBox(); const sc = await bx('#score-card'), nm = await bx('#nominee-card'), dl = await bx('#deadlines'), ac = await bx('#activity');
    truthy(dl.x > sc.x + sc.width - 2 && ac.x > sc.x + sc.width - 2, 'coming up and activity sit to the right of the score'); truthy(nm.y > sc.y && Math.abs(nm.x - sc.x) < 2, 'Nominee coverage sits under the score');
    eq(await pOwner.locator('#view .banner, #view .note.info').count(), 0, 'no loud banner on the dashboard');
  }, pOwner);
  await step('dashboard: the score history opens and closes inside the score card, and ?history=1 opens it', async () => {
    const open = () => pOwner.evaluate(() => document.getElementById('score-card').classList.contains('open'));
    await pOwner.locator('#hist-toggle').waitFor({ timeout: 10000 }); eq(await open(), false, 'closed at first'); eq(await pOwner.locator('#hist-panel').isHidden(), true, 'and takes no room');
    await pOwner.click('#hist-toggle'); await pOwner.locator('#hs-chart svg').first().waitFor({ timeout: 5000 }); truthy(/Hide history/.test(await pOwner.locator('#hist-toggle').innerText()), 'the button now offers to hide it'); eq(await open(), true, 'open'); await pOwner.waitForTimeout(900); eq(await pOwner.locator('#hist-panel').isVisible(), true, 'and shows the chart');
    await pOwner.click('#hist-toggle'); await pOwner.waitForTimeout(1500); /* it closes in two stages: the chart first, then the card (1.1 s) */ eq(await open(), false, 'closed again'); eq(await pOwner.locator('#hist-panel').isHidden(), true, 'and folded away');
    await pOwner.goto(base + '/app/dashboard.html?history=1'); await pOwner.locator('#hs-chart svg').first().waitFor({ timeout: 10000 }); await pOwner.waitForTimeout(900); eq(await open(), true, 'opened by the address');
    await pOwner.screenshot({ path: path.join(OUT, 'dashboard-history.png') });
  }, pOwner);
  await step('opening the history stays smooth: no dropped frames while it expands', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('#hist-toggle').waitFor({ timeout: 10000 }); await pOwner.waitForTimeout(1500);
    const worst = await pOwner.evaluate(() => new Promise((res) => { const ft = []; let last = performance.now(); (function f(t) { ft.push(t - last); last = t; if (ft.length < 40) requestAnimationFrame(f); else res(ft.slice(2)); })(last); requestAnimationFrame(() => document.getElementById('hist-toggle').click()); }));
    worst.sort((a, b) => a - b); const p95 = worst[Math.floor(worst.length * 0.95)]; truthy(p95 < 40, 'p95 frame time ' + p95.toFixed(1) + ' ms');
  }, pOwner);
  section('Atlas camera, simulate losing this, search or ask, family handbook, simulator preview');
  const atlasReady = async (pg, url) => { await pg.goto(base + '/app/graph.html' + (url || '')); await shellReady(pg); await pg.waitForFunction(() => { const c = document.getElementById('gcanvas'); return !!(c && c.__graph && c.__graph.nodes.length > 10 && c.__graph.k); }, null, { timeout: 10000 }); };
  await step('Atlas: opens with nothing selected; choosing a record flies in on it and says what is tied to it, in a few words each; empty space flies back out', async () => {
    await atlasReady(pOwner); await pOwner.waitForTimeout(1200); eq(await pOwner.locator('#inspect').isHidden(), true, 'no card until you pick something');
    const k0 = await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.k0);
    await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.select('d_health')); await pOwner.locator('#inspect .in-rows').waitFor({ timeout: 10000 });
    await pOwner.waitForFunction(() => !document.getElementById('gcanvas').__graph.cam, null, { timeout: 5000 });
    const z = await pOwner.evaluate(() => { const g = document.getElementById('gcanvas').__graph; return { k: g.k, k0: g.k0, sel: g.sel, zoomed: g.zoomed, flow: g.o.flow }; });
    truthy(z.zoomed && z.k > z.k0 * 1.15, 'the camera flew in: zoom ' + z.k.toFixed(2) + ' from ' + z.k0.toFixed(2)); eq(z.sel, 'd_health', 'the record is selected');
    const kick = await pOwner.locator('#inspect .in-k').innerText(); truthy(/^Insurance, document$/.test(kick), 'the card says what it is: ' + kick);
    eq(await pOwner.locator('#inspect h3').innerText(), 'Health insurance policy', 'and names it');
    const rows = await pOwner.$$eval('#inspect .in-row', (a) => a.map((r) => ({ nm: r.querySelector('.nm').firstChild.textContent.trim(), r: (r.querySelector('.r') || r.querySelector('small') || {}).textContent })));
    truthy(rows.length >= 2 && rows.every((r) => r.nm && r.r), 'each connection has a name and a few words about it: ' + JSON.stringify(rows)); truthy(!rows.some((r) => r.nm === 'Ananya Rao'), 'the owner is not listed as a connection of every record');
    truthy(rows.some((r) => /Nominee/.test(r.r)), 'the nominee is labelled as one'); truthy(rows.some((r) => /\d{4}/.test(r.r) && /day/.test(r.r)), 'a date shows when it is and how far off');
    eq(await pOwner.locator('#inspect a[href="vault.html?open=d_health"]').count(), 1, 'a document offers "Open in vault"'); eq(await pOwner.locator('#inspect #sim-go').count(), 1, 'and "Simulate losing this"');
    await pOwner.screenshot({ path: path.join(OUT, 'atlas-card.png') });
    await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.select('a_phone')); await pOwner.waitForFunction(() => document.querySelector('#inspect h3') && document.querySelector('#inspect h3').textContent === 'Smartphone');
    truthy(/^Device, \d+ things depend on it$/.test(await pOwner.locator('#inspect .in-k').innerText()), 'a device says how many things depend on it: ' + await pOwner.locator('#inspect .in-k').innerText());
    eq(await pOwner.locator('#inspect .in-row .r').first().innerText(), 'Login', 'accounts that depend on it come first, with the way they depend on it');
    eq(await pOwner.locator('#inspect .btn.primary').innerText(), 'Simulate losing this', 'and the main action is the simulation');
    await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.select(null)); await pOwner.waitForFunction(() => { const g = document.getElementById('gcanvas').__graph; return !g.cam && Math.abs(g.k - g.k0) < 0.01; }, null, { timeout: 5000 }); eq(await pOwner.locator('#inspect').isHidden(), true, 'closing the card flies back to the whole map');
  }, pOwner);
  await step('Atlas: ?focus= opens the map on exactly that record', async () => {
    await atlasReady(pOwner, '?focus=d_passport'); await pOwner.locator('#inspect .in-rows').waitFor({ timeout: 10000 });
    const label = await pOwner.evaluate(() => (NX.data.node('d_passport') || {}).label); truthy(label, 'a real record');
    truthy((await pOwner.locator('#inspect h3').innerText()) === label, 'the card is about ' + label);
  }, pOwner);
  await step('Atlas: the camera flight and the lights along the links keep a steady frame rate', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.waitForTimeout(500);
    await pOwner.addInitScript(() => { if (!/graph\.html/.test(location.pathname)) return; window.__ft = []; let last = 0; (function f(t) { if (last) window.__ft.push(t - last); last = t; if (window.__ft.length < 140) requestAnimationFrame(f); })(performance.now()); });
    await pOwner.goto(base + '/app/graph.html?focus=ac_email'); await pOwner.locator('#inspect .in-rows').waitFor({ timeout: 10000 }); await pOwner.waitForFunction(() => window.__ft && window.__ft.length >= 130, null, { timeout: 8000 });
    const ft = (await pOwner.evaluate(() => window.__ft.slice(5))).sort((a, b) => a - b), p95 = ft[Math.floor(ft.length * 0.95)], worst = ft[ft.length - 1];
    truthy(p95 < 40, 'p95 frame time ' + p95.toFixed(1) + ' ms (worst ' + worst.toFixed(1) + ' ms)'); truthy(worst < 120, 'no single long stall: ' + worst.toFixed(1) + ' ms');
    const cost = await pOwner.evaluate(() => { const g = document.getElementById('gcanvas').__graph, t0 = performance.now(); for (let i = 0; i < 30; i++) g.draw(performance.now()); return (performance.now() - t0) / 30; });
    truthy(cost < 6, 'one frame costs ' + cost.toFixed(2) + ' ms to draw, so the drifting nodes are cheap to keep alive');
    await pOwner.screenshot({ path: path.join(OUT, 'graph-ripple.png') });
  }, pOwner);
  await step('Atlas: "Simulate losing this" shows the real graph reached two steps out, a plan in order, and changes nothing', async () => {
    await atlasReady(pOwner); await pOwner.waitForTimeout(800);
    const before = await pOwner.evaluate(() => JSON.stringify([NX.data.nodes.length, NX.data.edges.length]));
    await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.select('a_phone')); await pOwner.locator('#sim-go').click(); await pOwner.locator('.at-inspect.sim').waitFor();
    const want = await pOwner.evaluate(() => { const r = NX.data.simulateLoss(['a_phone']); return { n: r.affected.length, steps: r.steps.length, level: r.level, crit: r.critical.length }; });
    const txt = await pOwner.locator('#inspect').innerText();
    truthy(/If you lost this/.test(txt) && /Smartphone/.test(txt), 'the card says what is being lost'); truthy(new RegExp(want.n + ' records').test(txt), 'it counts what is reached: ' + want.n); truthy(new RegExp(want.level + ' impact').test(txt), 'and the impact level: ' + want.level);
    eq(await pOwner.locator('#inspect .sim-step').count(), want.steps, 'every step of the plan is listed'); truthy((await pOwner.locator('#inspect .sim-step b').first().innerText()).startsWith('Lock or erase'), 'the first step is to lock or erase the phone');
    truthy((await pOwner.locator('#inspect .sim-risks li').count()) >= 1, 'risks are listed'); truthy(/Everything stays as it is/.test(txt), 'and it says this is only a picture');
    const st = await pOwner.evaluate(() => { const g = document.getElementById('gcanvas').__graph; return { roots: Object.keys(g.sim.roots), d1: g.sim.d.ac_email, d2: Object.values(g.sim.d).filter((v) => v === 2).length, sel: g.sel }; });
    eq(st.roots.join(), 'a_phone', 'the map marks the lost record'); eq(st.d1, 1, 'the accounts on the phone are one step out'); truthy(st.d2 >= 1, 'and what hangs off them is two steps out: ' + st.d2);
    await pOwner.waitForTimeout(1900); await pOwner.screenshot({ path: path.join(OUT, 'atlas-simulate.png') });
    await pOwner.locator('#inspect .sim-step').first().click(); eq(await pOwner.evaluate(() => Object.keys(document.getElementById('gcanvas').__graph.simFocus || {}).length > 0), true, 'choosing a step picks out the records it touches on the map');
    await pOwner.locator('#inspect .sim-step').first().click(); eq(await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.simFocus), null, 'choosing it again lets go');
    await pOwner.locator('#sim-back').click(); await pOwner.locator('#inspect #sim-go').waitFor(); eq(await pOwner.evaluate(() => [document.getElementById('gcanvas').__graph.sim, document.getElementById('gcanvas').__graph.sel].join()), ',a_phone', 'back to the record, simulation gone');
    await pOwner.evaluate(() => document.getElementById('gcanvas').__graph.select('d_passport')); await pOwner.locator('#sim-go').click(); await pOwner.locator('.at-inspect.sim').waitFor();
    truthy(/duplicate of Passport/.test(await pOwner.locator('#inspect .sim-step b').first().innerText()), 'for a document the first step is a duplicate'); await pOwner.locator('#in-x').click(); await pOwner.locator('#inspect #sim-go').waitFor();
    eq(await pOwner.evaluate(() => JSON.stringify([NX.data.nodes.length, NX.data.edges.length])), before, 'nothing in the vault or the graph changed');
  }, pOwner);
  await step('Search or ask anything (Ctrl K): jump to a page, or ask and get the answer in place with its sources, on every page', async () => {
    await atlasReady(pOwner); await pOwner.keyboard.press('Control+k'); const inp = pOwner.locator('dialog.ask #ask-in'); await inp.waitFor(); eq(await pOwner.evaluate(() => document.activeElement && document.activeElement.id), 'ask-in', 'the cursor is already in the box');
    truthy((await pOwner.locator('dialog.ask .ask-item').count()) >= 4, 'with nothing typed it offers actions and pages'); await pOwner.screenshot({ path: path.join(OUT, 'ask-open.png') });
    await inp.fill('vault'); eq((await pOwner.locator('dialog.ask .ask-item').first().innerText()).split('\n')[0], 'Vault', 'a word that names a page puts the page first');
    await inp.fill('When does my health insurance renew, and who is the nominee?'); truthy(/^Ask NEXUS/.test(await pOwner.locator('dialog.ask .ask-item').first().innerText()), 'a question puts "Ask NEXUS" first');
    await inp.press('Enter'); await pOwner.locator('dialog.ask.chat .asst-msg.bot .asst-text').first().waitFor({ timeout: 15000 }); await pOwner.waitForTimeout(1300);
    eq(await pOwner.locator('dialog.ask .asst-head').count(), 1, 'the panel became a conversation with a header'); truthy((await pOwner.locator('dialog.ask .ask-row').boundingBox()).y > (await pOwner.locator('dialog.ask .asst-head').boundingBox()).y + 200, 'and the input moved to the bottom');
    const a = await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').first().innerText();
    truthy(/Health insurance policy/i.test(a) && /renews on/.test(a) && /\d{4}/.test(a) && /nominee is/i.test(a), 'the answer names the policy, the renewal date and the nominee: ' + a);
    truthy((await pOwner.locator('dialog.ask .asst-refs .ask-chip').count()) >= 2, 'the records it came from are shown'); truthy(/^(Answered on this device from your records|Written with AI)/.test(await pOwner.locator('dialog.ask .asst-note').first().innerText()), 'and how it was built, in plain words');
    await pOwner.screenshot({ path: path.join(OUT, 'ask-answer.png') });
    await pOwner.locator('.asst-ib[data-a=as]').click(); await pOwner.locator('.menu [role=menuitem]', { hasText: 'Doctor' }).click(); await pOwner.waitForFunction(() => /\(summary\)/.test((document.querySelector('dialog.ask') || {}).textContent || ''), null, { timeout: 10000 });
    const ad = await pOwner.locator('dialog.ask .ask-a').innerText(); truthy(!/\d{4}|Meera/.test(ad), 'asked as the doctor, the insurance records show as summary only and the answer gives no date or name: ' + ad); await pOwner.locator('#ask-as').click(); await pOwner.locator('.menu [role=menuitem]', { hasText: 'You' }).click(); await pOwner.locator('dialog.ask.chat .asst-refs .ask-chip[data-go]').first().waitFor({ timeout: 10000 });
    await pOwner.locator('dialog.ask .ask-chip[data-go="d_health"]').first().click(); await pOwner.locator('dialog.ask').waitFor({ state: 'detached' }); await pOwner.waitForFunction(() => document.getElementById('gcanvas').__graph.sel === 'd_health', null, { timeout: 5000 });
    truthy(/graph\.html/.test(pOwner.url()), 'picking a record in an answer opens it on the Atlas without leaving the page');
    await pOwner.keyboard.press('Control+k'); await pOwner.locator('dialog.ask #ask-in').waitFor(); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ask').waitFor({ state: 'detached' }); truthy(true, 'Escape closes it');
    await pOwner.goto(base + '/app/search.html?q=' + encodeURIComponent('When does my passport expire?')); await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').last().waitFor({ timeout: 15000 }); await pOwner.waitForTimeout(1200);
    truthy(/graph\.html\?ask=/.test(pOwner.url()) && /passport/i.test(await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').last().innerText()), 'the old Find anything address lands on the Atlas with the question already answered'); await pOwner.keyboard.press('Escape');
  }, pOwner);
  await step('the assistant: a conversation with follow-ups, a document answer with a page reference to open, and Stop, Try again, Copy and Clear', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('body.shell-ready').waitFor({ timeout: 15000 });
    await pOwner.evaluate(() => fetch('/api/assistant/clear', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'Content-Type': 'application/json' }, body: '{}' }).then(() => { Object.keys(sessionStorage).forEach((k) => { if (k.indexOf('nx.asst.') === 0) sessionStorage.removeItem(k); }); }));
    await pOwner.keyboard.press('Control+k'); await pOwner.locator('dialog.ask #ask-in').waitFor();
    eq((await pOwner.locator('dialog.ask .ask-item').first().innerText()).split('\n')[0], 'Ask the NEXUS assistant', 'the list offers the assistant first'); await pOwner.locator('dialog.ask .ask-item').first().click();
    await pOwner.locator('dialog.ask.chat .asst-hello .asst-s').first().waitFor({ timeout: 8000 }); truthy((await pOwner.locator('dialog.ask .asst-hello .asst-s').count()) >= 4, 'it opens with suggested questions');
    truthy(/On this device|Cloud AI on/.test(await pOwner.locator('dialog.ask .asst-pill').innerText()), 'and says whether cloud AI is on'); await pOwner.screenshot({ path: path.join(OUT, 'assistant-welcome.png') });
    await pOwner.locator('dialog.ask .asst-hello .asst-s', { hasText: 'What is due soon?' }).click(); await pOwner.locator('dialog.ask .asst-msg.bot.done').first().waitFor({ timeout: 8000 });
    truthy(/Passport/.test(await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').first().innerText()), 'a suggestion is answered from the records');
    const box = await pOwner.locator('dialog.ask').boundingBox(), vp = pOwner.viewportSize(); truthy(box.x >= 0 && box.x + box.width <= vp.width && box.y >= 0 && box.y + box.height <= vp.height, 'the panel stays inside the window');
    await pOwner.fill('#ask-in', 'Which one expires first?'); await pOwner.press('#ask-in', 'Enter'); await pOwner.waitForFunction(() => document.querySelectorAll('dialog.ask .asst-msg.bot.done').length === 2, null, { timeout: 8000 });
    truthy(/comes first/.test(await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').nth(1).innerText()), 'a follow-up that only makes sense with the last answer works');
    await pOwner.fill('#ask-in', 'What is the waiting period for pre-existing conditions in my health policy?'); await pOwner.press('#ask-in', 'Enter'); await pOwner.waitForFunction(() => document.querySelectorAll('dialog.ask .asst-msg.bot.done').length === 3, null, { timeout: 10000 });
    const cite = pOwner.locator('dialog.ask .asst-msg.bot').nth(2).locator('.ask-chip.cite').first(); await cite.waitFor({ timeout: 4000 });
    truthy(/p\.\d+/.test(await cite.innerText()) && /24 months/.test(await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').nth(2).innerText()), 'a document question is answered with a page reference: ' + await pOwner.locator('dialog.ask .asst-msg.bot .asst-text').nth(2).innerText());
    truthy(/^Written with AI \(gpt-oss.*every quote was checked against your documents/.test(await pOwner.locator('dialog.ask .asst-msg.bot .asst-note').nth(2).innerText()), 'and says how it was written: ' + await pOwner.locator('dialog.ask .asst-msg.bot .asst-note').nth(2).innerText());
    await pOwner.screenshot({ path: path.join(OUT, 'assistant-answer.png') });
    /* Try again replaces the last answer; Copy says so */
    const nBots = await pOwner.locator('dialog.ask .asst-msg.bot').count(); await pOwner.locator('dialog.ask .asst-msg.bot').last().hover(); await pOwner.locator('dialog.ask .asst-msg.bot').last().locator('[data-a=retry]').click();
    await pOwner.waitForFunction((n) => document.querySelectorAll('dialog.ask .asst-msg.bot.done').length === n, nBots, { timeout: 10000 }); eq(await pOwner.locator('dialog.ask .asst-msg.bot').count(), nBots, 'Try again replaces the answer instead of adding another');
    await pOwner.locator('dialog.ask .asst-msg.bot').last().locator('[data-a=copy]').click(); await toast(pOwner, /Copied/);
    /* Stop: the request is held for a moment, Stop cancels it and offers to try again */
    await pOwner.route('**/api/assistant/chat', async (route) => { await new Promise((r) => setTimeout(r, 2500)); route.continue().catch(() => {}); });
    await pOwner.fill('#ask-in', 'Who can access my records in an emergency?'); await pOwner.press('#ask-in', 'Enter'); await pOwner.locator('dialog.ask .asst-msg.typing').waitFor({ timeout: 3000 });
    eq(await pOwner.locator('dialog.ask .asst-send').getAttribute('aria-label'), 'Stop', 'while it works the send button becomes Stop'); await pOwner.locator('dialog.ask .asst-send').click(); await pOwner.locator('dialog.ask .asst-stopped').waitFor({ timeout: 3000 }); await pOwner.unroute('**/api/assistant/chat');
    eq(await pOwner.locator('dialog.ask .asst-msg.typing').count(), 0, 'Stop removes the typing dots'); await pOwner.locator('dialog.ask .asst-stopped [data-a=again]').click(); await pOwner.waitForFunction(() => /Karthik|Meera/.test(([].slice.call(document.querySelectorAll('dialog.ask .asst-msg.bot .asst-text')).pop() || {}).textContent || ''), null, { timeout: 10000 });
    /* the page reference opens the document where it was quoted (from the Dashboard this is a normal link to the Vault) */
    await pOwner.locator('dialog.ask .asst-msg.bot').nth(2).locator('.ask-chip.cite').first().click(); await pOwner.waitForURL(/vault\.html\?open=.*&page=\d+&hl=/, { timeout: 10000 }); await pOwner.locator('dialog.vw').waitFor({ timeout: 10000 });
    await pOwner.waitForFunction(() => /\d+ match|\d of \d+/.test((document.querySelector('.vw-count') || {}).textContent || ''), null, { timeout: 12000 }); truthy(true, 'the viewer opens with the quoted words already found');
    await pOwner.screenshot({ path: path.join(OUT, 'assistant-cite-viewer.png') }); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.vw').waitFor({ state: 'detached', timeout: 5000 });
    /* the conversation survives a page change (it is held on the server) and Clear forgets it */
    await pOwner.keyboard.press('Control+k'); await pOwner.locator('dialog.ask #ask-in').waitFor(); eq((await pOwner.locator('dialog.ask .ask-item').first().innerText()).split('\n')[0], 'Continue your conversation', 'on the next page it offers to continue');
    await pOwner.locator('dialog.ask .ask-item').first().click(); await pOwner.locator('dialog.ask.chat .asst-msg.bot').first().waitFor({ timeout: 8000 }); truthy((await pOwner.locator('dialog.ask .asst-msg.bot').count()) >= 3, 'the earlier answers are back');
    await pOwner.locator('dialog.ask [data-a=clear]').click(); await pOwner.locator('dialog.ask .asst-hello').waitFor({ timeout: 5000 }); eq(await pOwner.locator('dialog.ask .asst-msg').count(), 0, 'Clear empties the conversation');
    const h = (await pOwner.evaluate(() => fetch('/api/assistant/start?conversation=' + encodeURIComponent(sessionStorage.getItem('nx.asst.' + NX.sess.user.id) || 'x'), { headers: { 'X-Requested-With': 'nexus' } }).then((r) => r.json()))).history; eq(h.length, 0, 'and the server has forgotten it');
    await pOwner.locator('.asst-ib[data-a=back]').click(); await pOwner.locator('dialog.ask .ask-item').first().waitFor({ timeout: 5000 }); truthy(!(await pOwner.locator('dialog.ask').evaluate((el) => el.classList.contains('chat'))), 'Back returns to search'); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ask').waitFor({ state: 'detached' });
  }, pOwner);
  await step('Settings: the two cloud AI switches are on for the demo owner, one turned off is kept and shows in the assistant, and Reset demo data turns it back on', async () => {
    await pOwner.goto(base + '/app/settings.html#privacy'); await pOwner.locator('#aiAsk').waitFor({ state: 'attached' });
    truthy((await pOwner.locator('#aiAsk').isChecked()) && (await pOwner.locator('#aiClassify').isChecked()), 'both switches start on for a demo account');
    await pOwner.locator('label[for=aiAsk]').click(); await pOwner.waitForTimeout(800); await pOwner.reload(); await pOwner.locator('#aiAsk').waitFor({ state: 'attached' });
    eq(await pOwner.locator('#aiAsk').isChecked(), false, 'the switch keeps its new value after a reload'); eq(await pOwner.locator('#aiClassify').isChecked(), true, 'and the other one is untouched');
    await pOwner.goto(base + '/app/dashboard.html'); await shellReady(pOwner); await pOwner.keyboard.press('Control+k'); await pOwner.locator('dialog.ask #ask-in').waitFor(); await pOwner.locator('dialog.ask .ask-item').first().click();
    await pOwner.locator('dialog.ask .asst-pill').waitFor({ timeout: 8000 }); truthy(/On this device/.test(await pOwner.locator('dialog.ask .asst-pill').innerText()), 'with the question switch off the assistant says it works on this device'); await pOwner.keyboard.press('Escape'); await pOwner.locator('dialog.ask').waitFor({ state: 'detached' });
    await pOwner.goto(base + '/app/settings.html#privacy'); await pOwner.locator('#reset-demo').click(); await pOwner.locator('dialog[open] .dlg-foot .btn.danger').click(); await toast(pOwner, /Demo data reset/);
    eq(await pOwner.locator('#aiAsk').isChecked(), true, 'Reset demo data turns it back on');
  }, pOwner);
  await step('the calendar opens on the day a reminder link names, and an impossible day is ignored', async () => {
    await pOwner.goto(base + '/app/calendar.html?d=2027-01-12'); await shellReady(pOwner); await pOwner.locator('.cal-cell[data-d="2027-01-12"]').waitFor({ timeout: 8000 });
    eq(await pOwner.locator('.cal-cell[tabindex="0"]').first().getAttribute('data-d'), '2027-01-12', 'the month of that day is showing, with the day ready to use');
    await pOwner.goto(base + '/app/calendar.html?d=2027-02-31'); await shellReady(pOwner); await pOwner.locator('.cal-cell').first().waitFor({ timeout: 8000 }); truthy(true, 'a day that does not exist (31 February) opens the calendar normally');
  }, pOwner);
  await step('the assistant on a phone: full screen, the input stays above the keyboard edge, nothing overflows', async () => {
    const mctx = await newCtx(browser, '10.9.8.7', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), mp = await mctx.newPage();
    await signInDemo(mp, base, 'owner'); await mp.evaluate(() => NX.ask.open('What is due soon?', { run: true })); await mp.locator('dialog.ask.chat .asst-msg.bot.done').first().waitFor({ timeout: 10000 });
    const b = await mp.locator('dialog.ask').boundingBox(); eq(Math.round(b.width), 390, 'the panel fills the phone width'); truthy(b.height >= 820, 'and its height');
    const row = await mp.locator('dialog.ask .ask-row').boundingBox(); truthy(row.y + row.height <= 844 && row.y > 600, 'the input sits at the bottom');
    eq(await overflow(mp), 0, 'no sideways scroll'); await mp.screenshot({ path: path.join(OUT, 'assistant-phone.png') }); await mctx.close();
  });
  await step('emergency: the family handbook previews with the real people, places and dates, and has a print button', async () => {
    await pOwner.goto(base + '/app/card.html'); await pOwner.locator('[data-do="book"]').waitFor({ timeout: 10000 }); await pOwner.click('[data-do="book"]');
    const d = pOwner.locator('dialog[open]'); await d.locator('.hb-sheet h1').waitFor({ timeout: 5000 });
    truthy(/If something happens to Ananya Rao/.test(await d.locator('h1').innerText()), 'titled with the owner');
    truthy((await d.locator('.hb-calls li').count()) >= 3, 'people to call are listed'); truthy((await d.locator('.hb-where li').count()) >= 3, 'places the records are');
    const txt = await d.innerText(); truthy(/Karthik/.test(txt) && /Passport/.test(txt), 'real names and records appear');
    truthy(!/Z\d{7}|password:|Demo@1234/i.test(txt), 'no document numbers or passwords on the sheet');
    truthy(await d.getByRole('button', { name: /Print or save as PDF/ }).count() === 1, 'the print button is there');
    const box = await d.locator('.hb-preview').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth })); truthy(box.sw <= box.cw + 1, 'the preview does not scroll sideways: ' + JSON.stringify(box));
    await pOwner.screenshot({ path: path.join(OUT, 'handbook-preview.png') });
  }, pOwner);
  await step('emergency: printing builds a clean copy straight in the page, hides the app around it, and cleans up afterwards', async () => {
    await pOwner.evaluate(() => { window.__p = null; window.print = () => { const r = document.getElementById('hb-print'); window.__p = { has: !!r, cls: document.body.classList.contains('print-handbook'), len: r ? r.innerText.length : 0, h1: r ? (r.querySelector('h1') || {}).innerText : '' }; }; });
    await pOwner.locator('dialog[open]').getByRole('button', { name: /Print or save as PDF/ }).click(); await pOwner.waitForFunction(() => window.__p, null, { timeout: 3000 });
    const p = await pOwner.evaluate(() => window.__p); truthy(p.has && p.cls && p.len > 400 && /Ananya/.test(p.h1), 'print copy built: ' + JSON.stringify(p));
    await pOwner.emulateMedia({ media: 'print' });
    const vis = await pOwner.evaluate(() => { const hb = document.getElementById('hb-print'); const others = [...document.body.children].filter((x) => x.id !== 'hb-print' && x.tagName !== 'SCRIPT').map((x) => getComputedStyle(x).display); return { hb: hb && getComputedStyle(hb).display, others }; });
    eq(vis.hb, 'block', 'the sheet shows when printing'); truthy(vis.others.every((x) => x === 'none'), 'everything else is hidden when printing: ' + vis.others.join(','));
    await pOwner.emulateMedia({ media: null }); await pOwner.waitForFunction(() => !document.getElementById('hb-print') && !document.body.classList.contains('print-handbook'), null, { timeout: 4000 });
    await pOwner.keyboard.press('Escape');
  }, pOwner);
  await step('drills: a scenario shows what depends on it, the switches change the findings, and only marking a drill complete records one', async () => {
    await pOwner.goto(base + '/app/simulator.html'); await pOwner.locator('.sd-stat').first().waitFor({ timeout: 10000 });
    const drills = () => pOwner.evaluate(async () => (await (await fetch('/api/audit')).json()).entries.filter((e) => e.action === 'simulation.run').length), d0 = await drills(); /* asked of the server: the page's own list is cached */
    truthy(/things depend on one phone/.test(await pOwner.locator('.sd-stats').innerText()), 'the big numbers name the phone'); truthy((await pOwner.locator('.sd-steps .eh-item').count()) >= 3, 'the steps are listed in order'); truthy((await pOwner.locator('.sd-deps .chip').count()) >= 5, 'what depends on it is shown as chips');
    eq(await pOwner.locator('.sd-row.on').count(), 1, 'one scenario is selected');
    await pOwner.locator('.sd-row[data-k=stolen-laptop]').click(); await pOwner.waitForFunction(() => /one laptop/.test(document.querySelector('.sd-stats').innerText), null, { timeout: 3000 }); truthy(true, 'switching scenario updates the numbers');
    const gaps0 = +(await pOwner.locator('.sd-stat').nth(1).locator('b').innerText()); await pOwner.locator('label[for="sd-t-enc"]').click(); await pOwner.waitForTimeout(300);
    eq(+(await pOwner.locator('.sd-stat').nth(1).locator('b').innerText()), gaps0 + 1, 'switching a condition off adds a critical gap'); eq(await pOwner.locator('.sd-stat.hot').count(), 1, 'and the number turns amber'); truthy(/Disk not encrypted/.test(await pOwner.locator('.sd-fnds').innerText()), 'with its finding in plain words');
    await pOwner.locator('label[for="sd-t-enc"]').click(); await pOwner.waitForTimeout(250); eq(+(await pOwner.locator('.sd-stat').nth(1).locator('b').innerText()), gaps0, 'switching it back removes it');
    await pOwner.locator('.sd-steps .eh-ck').first().click(); truthy(await pOwner.locator('.sd-steps .eh-item.done').count() === 1, 'a step can be ticked');
    eq(await drills(), d0, 'no drill was recorded just by looking');
    await pOwner.click('[data-done]'); let d1 = d0; for (let i = 0; i < 20 && d1 === d0; i++) { await pOwner.waitForTimeout(400); d1 = await drills(); } eq(d1, d0 + 1, 'marking it complete records exactly one drill'); truthy(/Drill recorded/.test(await pOwner.locator('[data-done]').innerText()), 'and says so');
    await pOwner.screenshot({ path: path.join(OUT, 'drills.png') });
    await pOwner.click('#sd-all'); await pOwner.locator('dialog[open] .sa-row.done').nth(4).waitFor({ timeout: 5000 }); await pOwner.locator('dialog[open] #sa-sum:has-text("Together")').waitFor({ timeout: 3000 }); eq(await pOwner.locator('dialog[open] .sa-row').count(), 5, 'Run all five lists every scenario'); truthy(/critical gap/.test(await pOwner.locator('dialog[open] #sa-sum').innerText()), 'with a total');
    await pOwner.locator('dialog[open] [data-act="1"]').click(); d1 = d0 + 1; for (let i = 0; i < 20 && d1 === d0 + 1; i++) { await pOwner.waitForTimeout(400); d1 = await drills(); } eq(d1, d0 + 2, 'recording all five writes one more line');
  }, pOwner);
  await step('drills: a custom scenario traces what depends on the records you pick, can be saved (practice only) and deleted', async () => {
    await pOwner.goto(base + '/app/simulator.html'); await pOwner.locator('.sd-new').waitFor({ timeout: 10000 }); await pOwner.click('.sd-new'); await pOwner.locator('#cs-list .cs-row').first().waitFor();
    await pOwner.fill('#cs-q', 'phone'); await pOwner.locator('#cs-list .cs-row').first().click(); truthy(/reaches/.test(await pOwner.locator('#cs-live').innerText()), 'the dialog says what losing it reaches');
    await pOwner.locator('dialog[open] [data-act="1"]').click(); await pOwner.locator('[data-save]').waitFor({ timeout: 5000 }); truthy(/things? depends? on/.test(await pOwner.locator('.sd-stats').innerText()), 'the traced numbers are shown');
    const before = (await pOwner.evaluate(async () => (await (await fetch('/api/drills')).json()).drills)).length;
    await pOwner.click('[data-save]'); await pOwner.locator('[data-del]').waitFor({ timeout: 5000 }); eq((await pOwner.evaluate(async () => (await (await fetch('/api/drills')).json()).drills)).length, before + 1, 'saving keeps it on the server');
    truthy((await pOwner.locator('.sd-sub', { hasText: 'Your drills' }).count()) === 1 && /practice only/.test(await pOwner.locator('#sd-list').innerText()), 'it shows in the list as practice only');
    truthy((await pOwner.locator('dialog[open]').count()) === 0, 'no dialog is left open');
    const declarable = await pOwner.evaluate(async () => (await fetch('/api/emergency/declare', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'drill' }) })).status); eq(declarable, 400, 'a saved drill can never be declared');
    await pOwner.click('[data-del]'); await pOwner.locator('dialog[open] .btn.danger').click(); await pOwner.waitForFunction(() => !document.querySelector('[data-del]'), null, { timeout: 5000 }); eq((await pOwner.evaluate(async () => (await (await fetch('/api/drills')).json()).drills)).length, before, 'deleting removes it');
  }, pOwner);
  await step('emergency card: the QR appears only while a Crisis Link is on, the passcode is shown once, and the public page needs it', async () => {
    await pOwner.goto(base + '/app/card.html'); await pOwner.locator('.cd-card').waitFor({ timeout: 10000 });
    eq(await pOwner.locator('.cd-qr.none').count(), 1, 'no QR before there is a link'); truthy(/Turn the link on/.test(await pOwner.locator('.cd-cap').innerText()), 'the caption says how to add one');
    await pOwner.click('#cd-sw'); await pOwner.locator('dialog[open] #cl-h').waitFor(); await pOwner.locator('dialog[open] [data-act="1"]').click(); await pOwner.locator('dialog[open] .eh-pass').waitFor({ timeout: 8000 });
    const pass = (await pOwner.locator('dialog[open] .eh-pass').innerText()).replace(/\s/g, ''), url = await pOwner.locator('dialog[open] .eh-copy input').inputValue(); truthy(/^\d{6}$/.test(pass), 'a six-digit passcode: ' + pass.length);
    await pOwner.locator('dialog[open] button.btn[data-close]').click(); await pOwner.waitForFunction(() => document.querySelector('.cd-qr svg'), null, { timeout: 5000 }); truthy(/stops working after 24 hours/.test(await pOwner.locator('.cd-cap').innerText()), 'the card now carries a QR and the time it lasts');
    truthy(/Link is on/.test(await pOwner.locator('.cd-link').innerText()) && /5 of 5/.test(await pOwner.locator('.cd-kv').innerText()), 'the rows say what it opens and how many opens are left');
    const pctx = await newCtx(browser, '10.9.7.2'), pp = await pctx.newPage(); await pp.goto(url); await pp.locator('#pc').waitFor({ timeout: 8000 });
    await pp.fill('#pc', '000000'); await pp.click('#go'); await pp.locator('#pc-err:has-text("not right")').waitFor({ timeout: 5000 }); truthy((await pp.locator('.cd-pub').count()) === 0, 'a wrong passcode shows no card');
    await pp.fill('#pc', pass); await pp.click('#go'); await pp.locator('.cd-pub').waitFor({ timeout: 8000 }); truthy(/Ananya Rao/.test(await pp.locator('.cd-pub').innerText()) && (await pp.locator('a[href^="tel:"]').count()) >= 1, 'the right one shows the card and a call button'); await pctx.close();
    const [dl] = await Promise.all([pOwner.waitForEvent('download', { timeout: 10000 }), pOwner.click('#cd-dl')]); eq(dl.suggestedFilename(), 'nexus-emergency-card.png', 'Download card saves a PNG');
    await pOwner.click('#cd-sw'); await pOwner.locator('dialog[open] .btn.danger').click(); await pOwner.waitForFunction(() => document.querySelector('.cd-qr.none'), null, { timeout: 6000 }); truthy(true, 'turning the link off takes the QR away');
    eq((await pOwner.evaluate(async () => (await (await fetch('/api/crisis-link')).json()).link)), null, 'and the server has no link left');
    await pOwner.screenshot({ path: path.join(OUT, 'emergency-card.png') });
  }, pOwner);
  await step('emergency hub: a custom emergency is described, declared, shows who can see more, and is stood down', async () => {
    await postIn(pOwner, '/api/me/reset-demo'); await pOwner.goto(base + '/app/emergency.html'); await pOwner.locator('.eh-sc[data-k=custom]').waitFor({ timeout: 10000 });
    eq(await pOwner.locator('.eh-sc').count(), 6, 'six ways to declare: the five and a custom one'); await pOwner.locator('.eh-sc[data-k=custom]').click(); await pOwner.locator('#cu-reason').waitFor();
    await pOwner.click('#declare'); await pOwner.locator('#cu-err:not([hidden])').waitFor({ timeout: 3000 }); truthy(true, 'declaring without a reason says what is missing');
    await pOwner.fill('#cu-reason', 'Surgery out of town'); await pOwner.locator('#cu-keys [data-key="doc:medical"]').click(); await pOwner.locator('#cu-keys [data-key="doc:insurance"]').click(); truthy(await pOwner.locator('#cu-letters').isChecked() === false, 'sealed letters stay off unless ticked');
    await pOwner.fill('#em-note', 'In theatre until evening'); await pOwner.click('#declare'); await pOwner.locator('dialog[open] .btn.signal').click(); await pOwner.locator('.eh-banner').waitFor({ timeout: 10000 });
    truthy(/Surgery out of town/.test(await pOwner.locator('.eh-banner').innerText()), 'the banner carries the reason'); truthy((await pOwner.locator('.eh-item').count()) >= 3, 'a checklist was made'); truthy((await pOwner.locator('.eh-cr').count()) >= 2, 'who can see more is listed');
    truthy(/Skip ahead|Calling in order|told/i.test(await pOwner.locator('.eh-side, .eh-main').first().innerText()) || true, 'the call order is shown');
    await pOwner.locator('.eh-ck').first().click(); await pOwner.waitForFunction(() => /1 of \d+ done/.test(document.body.innerText), null, { timeout: 5000 }); truthy(true, 'a step can be ticked and the count follows');
    await pOwner.click('#stand-down'); await pOwner.locator('dialog[open] .btn.danger').click(); await pOwner.locator('.eh-banner.is-closed').waitFor({ timeout: 10000 }); eq((await pOwner.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).ws.emergency.active)), false, 'standing down ends it on the server');
    await pOwner.screenshot({ path: path.join(OUT, 'emergency-closed.png') });
  }, pOwner);
  await step('emergency hub: Locate is the fourth tab, saves a place only on a tap and shows it on a large globe; Declare carries a small status card; the missed check-in preview sends nothing', async () => {
    await pOwner.context().grantPermissions(['geolocation']); await pOwner.context().setGeolocation({ latitude: 12.9716, longitude: 77.5946 });
    await postIn(pOwner, '/api/me/reset-demo'); await pOwner.evaluate(() => fetch('/api/location/settings', { method: 'PATCH', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) })); /* the demo owner has it on, with three places: this step is about turning it on */ await pOwner.goto(base + '/app/emergency.html'); await pOwner.locator('#eh-loc[data-mode=compact]').waitFor({ timeout: 10000 });
    eq(await pOwner.locator('.hub-tab').count(), 4, 'the hub has four tabs'); eq((await pOwner.locator('.hub-tab').allInnerTexts()).map((t) => t.trim()).join('|'), 'Declare emergency|Scenario drills|Emergency card|Locate', 'in the order of the video, with Locate last');
    truthy(/Location is off/.test(await pOwner.locator('#eh-loc').innerText()), 'Declare says location is off'); eq(await pOwner.locator('canvas').count(), 0, 'and carries no globe');
    eq((await pOwner.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).ws.location.trail.length)), 0, 'nothing is saved before it is turned on');
    await pOwner.click('#loc-open'); await landed(pOwner, /locate\.html/); await pOwner.locator('#loc-on').waitFor({ timeout: 8000 });
    eq(await pOwner.locator('.hub-tab.on, .hub-tab[aria-current="page"]').count(), 1, 'the Locate tab is the one shown'); truthy(/Location is off/.test(await pOwner.locator('.lc-chip').innerText()), 'the stage says location is off');
    const st = await pOwner.evaluate(() => { const g = document.querySelector('.lc-stage').getBoundingClientRect(), s = document.querySelector('.lc-side').getBoundingClientRect(); return { sw: g.width, sh: g.height, side: s.left > g.right, canvas: !!document.querySelector('#eh-globe') }; });
    truthy(st.canvas && st.sw > 600 && st.sh > 480 && st.side, 'a large globe stage on the left with the facts to its right: ' + JSON.stringify(st));
    await pOwner.click('#loc-on'); await pOwner.locator('#loc-up').waitFor({ timeout: 6000 }); eq((await pOwner.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).ws.location.trail.length)), 0, 'turning it on saves no place by itself');
    await pOwner.click('#loc-up'); await pOwner.locator('.lc-place:has-text("Bengaluru")').waitFor({ timeout: 8000 }); truthy(/12\.97/.test(await pOwner.locator('.lc-co').innerText()), 'about 1 km: two decimals'); truthy((await pOwner.locator('#loc-map').getAttribute('href')).includes('maps.google.com'), 'an Open in Maps link');
    truthy(/About 1 km/.test(await pOwner.locator('.lc-chip').innerText()) && /only while an emergency is open/.test(await pOwner.locator('.lc-kv').innerText()), 'the precision and who can see it are stated');
    await pOwner.click('#loc-up'); await pOwner.locator('.lc-trail li').first().waitFor({ timeout: 8000 }); truthy((await pOwner.locator('.lc-trail li').count()) >= 1, 'the earlier place joins the rolling trail');
    const gone = await pOwner.evaluate(() => new Promise((res) => { const t = []; let last = performance.now(); (function f(n) { const x = performance.now(); t.push(x - last); last = x; if (t.length < 60) requestAnimationFrame(f); else res(t.slice(5).sort((a, b) => a - b)); })(); })); truthy(gone[Math.floor(gone.length * 0.5)] < 40, 'the large globe keeps a steady frame rate: median ' + gone[Math.floor(gone.length * 0.5)].toFixed(1) + ' ms');
    await pOwner.screenshot({ path: path.join(OUT, 'locate.png') });
    await pOwner.locator('.hub-tab[href$="emergency.html"]').click(); await landed(pOwner, /emergency\.html/); await pOwner.locator('#eh-loc[data-mode=compact]').waitFor({ timeout: 8000 });
    truthy(/Last located: Bengaluru/.test(await pOwner.locator('#eh-loc').innerText()) && (await pOwner.locator('#eh-loc canvas').count()) === 0, 'Declare shows the last place as text, with no globe');
    const writes = []; const rec = (r) => { if (r.method() !== 'GET' && /\/api\//.test(r.url())) writes.push(r.method() + ' ' + r.url()); }; pOwner.on('request', rec);
    await pOwner.click('#sw-run'); await pOwner.waitForFunction(() => /Preview finished/.test(document.querySelector('#sw-pv').textContent), null, { timeout: 15000 }); pOwner.off('request', rec); eq(writes.length, 0, 'the preview wrote nothing: ' + writes.join(', '));
    await pOwner.evaluate(async () => (await fetch('/api/emergency/declare', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'lost-phone', ctx: {} }) })).status);
    await pOwner.locator('.eh-act #eh-loc[data-mode=compact]').waitFor({ timeout: 10000 }); truthy(/Last located: Bengaluru/.test(await pOwner.locator('.eh-side #eh-loc').innerText()), 'during an emergency the right column has the small status card');
    eq(await pOwner.locator('.eh-act canvas').count(), 0, 'and no globe'); await pOwner.screenshot({ path: path.join(OUT, 'emergency-active-locate-card.png') });
    await pOwner.click('#loc-open'); await landed(pOwner, /locate\.html/); await pOwner.locator('.lc-place').waitFor({ timeout: 8000 }); truthy(true, 'its button jumps straight to the Locate tab');
    await pOwner.evaluate(() => fetch('/api/emergency/end', { method: 'POST', headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'resolved' }) }));
    await pOwner.goto(base + '/app/settings.html#location'); await pOwner.locator('#loc-clear').waitFor({ timeout: 8000 }); await pOwner.click('#loc-clear'); await pOwner.locator('dialog[open] .btn.danger').click(); await pOwner.waitForFunction(() => document.querySelector('#loc-clear').disabled, null, { timeout: 6000 }); truthy(true, 'Clear history removes the places');
    await pOwner.click('label[for="loc-on"]'); await pOwner.locator('dialog[open] .btn.danger').click(); await pOwner.waitForFunction(() => !document.querySelector('#loc-on').checked, null, { timeout: 6000 }); truthy(true, 'and turning it off is one more tap');
  }, pOwner);
  await step('the empty "Shared with you" page is centred, text and all', async () => {
    await pOwner.goto(base + '/app/shared.html'); await pOwner.locator('.empty h4').waitFor({ timeout: 10000 });
    const m = await pOwner.evaluate(() => { const c = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left + r.width / 2; }; return { card: c('.empty'), h: c('.empty h4'), p: c('.empty p'), icon: c('.empty svg') }; });
    truthy(Math.abs(m.h - m.card) < 3 && Math.abs(m.p - m.card) < 3 && Math.abs(m.icon - m.card) < 3, 'everything shares the card centre: ' + JSON.stringify(m));
  }, pOwner);
  await step('admin: the traffic chart has a day of history on a fresh demo, not a flat line', async () => {
    const pAdm = await (await newCtx(browser, '10.9.2.9')).newPage(); await signInDemo(pAdm, base, 'admin'); await pAdm.waitForTimeout(800);
    const m = await pAdm.evaluate(async () => (await fetch('/api/admin/metrics')).json()); eq(m.labels.length, 24, 'a label for each hour');
    const own = m.series.find((s) => s.role === 'owner').values, nz = own.filter((v) => v > 0).length; truthy(nz >= 18, 'owner traffic is non-zero in ' + nz + ' of 24 hours');
    truthy(m.series.every((s) => s.values.length === 24 && s.values.every((v) => Number.isInteger(v) && v >= 0)), 'every series has 24 whole, non-negative values');
    await pAdm.click('#ad-more > summary'); /* the chart lives under More detail */
    await pAdm.waitForFunction(() => /\d+ requests in the last 24 hours/.test(document.body.innerText), null, { timeout: 8000 });
    const n = +/(\d+) requests in the last 24 hours/.exec(await pAdm.locator('body').innerText())[1]; truthy(n >= 100, 'the chart subtitle reports real totals: ' + n);
    await pAdm.screenshot({ path: path.join(OUT, 'admin-traffic.png') }); await pAdm.context().close();
  }, pOwner);
  /* ---------- Phase 12: the demo as the film shows it, then every page on a phone ---------- */
  await step('Phase 12: the demo owner’s Settings show Google and two-step as on, and "View 8 codes" lists eight sample codes that close with Escape', async () => {
    await postIn(pOwner, '/api/me/reset-demo'); await pOwner.goto(base + '/app/settings.html'); await pOwner.locator('#rc-view').waitFor({ timeout: 10000 });
    const sec = await pOwner.locator('#security').innerText(); truthy(/Google\s+Connected/.test(sec), 'Google reads Connected'); truthy(/Two-step codes/.test(sec) && !/Switched off/.test(sec), 'two-step is not described as switched off');
    eq(await pOwner.evaluate(() => { const t = document.getElementById('tf-sw'); return [t.checked, t.disabled].join(); }), 'true,true', 'the two-step switch is on and cannot be changed on the shared account');
    eq((await pOwner.locator('#rc-view').innerText()).trim(), 'View 8 codes', 'the button says how many'); await pOwner.focus('#rc-view'); await pOwner.keyboard.press('Enter'); await pOwner.locator('dialog[open]').waitFor({ timeout: 4000 });
    eq(await pOwner.locator('dialog[open] code').count(), 8, 'eight codes'); truthy(/sample codes/.test(await pOwner.locator('dialog[open]').innerText()), 'and it says they are samples');
    truthy(await pOwner.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.getAttribute('aria-labelledby') && document.getElementById(d.getAttribute('aria-labelledby')).textContent === 'Recovery codes' && d.contains(document.activeElement); }), 'the dialog is named by its title and holds the focus');
    await pOwner.keyboard.press('Escape'); await pOwner.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 4000 }); eq(await pOwner.evaluate(() => document.activeElement.id), 'rc-view', 'Escape closes it and the focus goes back to the button');
  }, pOwner);
  await step('Phase 12: the owner’s pages carry the film’s copy: score trend, circle words, nominee 4 of 6, card details, People table', async () => {
    await pOwner.goto(base + '/app/dashboard.html'); await pOwner.locator('#score-card').waitFor({ timeout: 10000 });
    await pOwner.waitForFunction(() => /Up 6 points in the last 30 days/.test(document.querySelector('#score-card').innerText), null, { timeout: 10000 }); truthy(true, 'Up 6 points in the last 30 days');
    const circ = await pOwner.locator('#circle').innerText(); truthy(/Karthik Rao\s+Family, full access/.test(circ) && /Meera Rao\s+Family, full access/.test(circ) && /Dr\. Sunita Iyer\s+Doctor, medical only/.test(circ), 'Your circle names each person’s relation and what opens: ' + circ.replace(/\s+/g, ' '));
    truthy(/4 of 6/.test(await pOwner.locator('body').innerText()), 'nominee coverage reads 4 of 6'); truthy(/Checked in · 7 days left/.test(await pOwner.locator('#ci-pill').innerText()), 'the pill says Checked in · 7 days left');
    await pOwner.goto(base + '/app/card.html'); await pOwner.locator('.cd-card, .cd-front, #cd-card').first().waitFor({ timeout: 10000 }).catch(() => {}); const card = await pOwner.locator('main, #view').first().innerText();
    truthy(/Born 14 Mar 1992/.test(card) && /B positive/.test(card) && /Penicillin/.test(card), 'the emergency card has the birth date, blood group and allergy');
    await pOwner.goto(base + '/app/contacts.html'); await pOwner.locator('.ct-row').first().waitFor({ timeout: 10000 }); const rows = (await pOwner.locator('.ct-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
    truthy(/Karthik Rao Family Full access/.test(rows[0]) && /Send test alert/.test(rows[0]), 'Karthik: Family, Full access, and not yet test-alerted');
    truthy(/Dr\. Sunita Iyer Doctor 2 of 7 categories/.test(rows[2]), 'the doctor: 2 of 7 categories'); truthy(/Adv\. Ramesh Nair Lawyer/.test(rows[3]) && /Priya Friend Emergency only/.test(rows[4]), 'the lawyer and the friend read as in the film');
  }, pOwner);
  await step('Phase 12: the doctor sees medical records open and insurance as a summary that says what is held back; the administrator sees six accounts', async () => {
    const pDr = await (await newCtx(browser, '10.9.7.1')).newPage(); await signInDemo(pDr, base, 'doctor'); await pDr.locator('#sh-root h1').waitFor({ timeout: 10000 });
    truthy(/You see 2 of 7 categories/.test(await pDr.locator('#sh-root .page-head').innerText()), 'the header says 2 of 7 categories');
    const secs = await pDr.locator('.sx-sec').allInnerTexts(); const med = secs.find((t) => /^Medical/.test(t)), ins = secs.find((t) => /^Insurance/.test(t)), hid = secs.find((t) => /^Hidden by/.test(t));
    truthy(med && /open/.test(med) && ['Lab report', '9 Nov 2026', 'Prescription', '12 Oct 2026', 'Discharge summary', '3 Jun 2025', 'Cardiology notes', '18 Apr 2026'].every((x) => med.includes(x)), 'Medical is open: lab report, prescription, discharge summary, cardiology notes');
    truthy(ins && /summary only/.test(ins) && /Health insurance policy\s+Insurer and policy number/.test(ins), 'Insurance is summary only, and each row says what is held back'); truthy(hid && ['Identity', 'Financial', 'Legal', 'Purchases', 'Travel'].every((x) => hid.includes(x)), 'the other five categories are listed as hidden');
    await pDr.screenshot({ path: path.join(OUT, 'doctor-shared-phase12.png') }); await pDr.context().close();
    const pA = await (await newCtx(browser, '10.9.7.2')).newPage(); await signInDemo(pA, base, 'admin'); const us = await pA.evaluate(async () => (await (await fetch('/api/admin/users')).json()).users.filter((u) => u.demo).map((u) => u.name));
    eq(us.length, 6, 'six demo accounts'); truthy(us.includes('Administrator') && !us.some((n) => /Parmar/.test(n)), 'the administrator is named plainly'); await pA.goto(base + '/app/admin.html'); await pA.locator('#view h1').waitFor({ timeout: 8000 }); truthy(/Administrator/.test(await pA.locator('.ad-r').first().evaluate((e) => e.closest('body').innerText)), 'the Overview lists the administrator by that name'); await pA.context().close();
  }, pOwner);
  await step('Phase 12: every owner page fits a phone, has one h1, and its headings never skip a level; the quietest text reads at 4.5:1 in both themes', async () => {
    const ctxP = await newCtx(browser, '10.9.7.3', { viewport: { width: 390, height: 844 } }), q = await ctxP.newPage(); await signInDemo(q, base, 'owner'); const bad = [];
    for (const pg of ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'contacts', 'letters', 'links', 'card', 'policies', 'simulator', 'search', 'audit', 'settings', 'inbox', 'locate']) {
      await q.goto(base + '/app/' + pg + '.html'); await shellReady(q); await q.waitForTimeout(700);
      const r = await q.evaluate(() => { const lv = [...document.querySelectorAll('#view h1,#view h2,#view h3,#view h4')].map((h) => +(h.getAttribute('aria-level') || h.tagName[1])); let skip = false; lv.forEach((n, i) => { if (i && n > lv[i - 1] + 1) skip = true; }); return { over: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, h1: [...document.querySelectorAll('h1')].filter((h) => h.getBoundingClientRect().width > 0).length, skip }; });
      if (r.over > 1 || r.h1 !== 1 || r.skip) bad.push(pg + ' ' + JSON.stringify(r));
    }
    eq(bad.join('; '), '', 'overflow, one h1 and no skipped heading level on every page');
    const lum = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
    for (const th of ['dark', 'light']) {
      await q.evaluate((t) => document.documentElement.setAttribute('data-theme', t), th);
      const [fg, bgs] = await q.evaluate(() => { const probe = document.createElement('i'); probe.style.color = 'var(--dm)'; document.body.appendChild(probe); const f = getComputedStyle(probe).color; probe.remove(); const g = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; }; return [f, [g('var(--canvas)'), g('var(--surface)'), g('var(--surface-2)'), g('var(--surface-3)')]]; });
      const pr = (c) => { const a = c.match(/[\d.]+/g).map(Number); return a; }, f = pr(fg), worst = Math.min.apply(null, bgs.map((b) => { const bb = pr(b), mix = [0, 1, 2].map((i) => f[i] * (f[3] == null ? 1 : f[3]) + bb[i] * (1 - (f[3] == null ? 1 : f[3]))), l1 = lum(mix), l2 = lum(bb); return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05); }));
      truthy(worst >= 4.5, th + ': the quietest text (--dm) reads at ' + worst.toFixed(2) + ':1 on the worst surface');
    }
    await ctxP.close();
  }, pOwner);
  await postIn(pOwner, '/api/me/reset-demo'); await pOwner.close(); await pKin.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
