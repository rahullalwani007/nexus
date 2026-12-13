/* The v5 walkthrough: drives the real app on a throwaway data folder and films each part as its own clip (tools/video/rec.js).
   Usage:  node tools/video/tour.js [clip ...]     clips: landing signin owner1 owner2 emergency drills circle share settings family admin light phone   (intro and outro are title cards: they run only with CAPTIONS=1)
   Output: OUT/clips/<clip>.mp4 (1440x900, 60 fps, no sound, no captions). Then:  node tools/video/join.js */
const fs = require('fs'); const path = require('path'); const os = require('os'); const { spawn } = require('child_process');
const { start, chromium } = require('../sweep/harness.js');
const { Rec, encode, OVERLAY_SRC, sleep: rawSleep, CAPTIONS, FPS, DISPLAY } = require('./rec.js');
const K = 0.78; const sleep = (ms) => rawSleep(ms >= 800 ? ms * K : ms); /* holds are trimmed a little; short waits that the page needs are not */
const OUT = process.env.OUT || '/home/claude/nexus-video', FIX = path.join(__dirname, '..', 'vdiff', 'fixtures', 'Travel insurance.png');
const want = process.argv.slice(2);
const BLR = { latitude: 12.9716, longitude: 77.5946 }, MAA = { latitude: 13.0827, longitude: 80.2707 }, HYD = { latitude: 17.385, longitude: 78.4867 };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* A filmed context is a real window (frameless, Chromium's app mode) on a virtual display that ffmpeg films; a setup context (o.setup) is an ordinary headless one that is never filmed. */
async function newCtx(br, o) {
  o = o || {};
  const opts = { permissions: o.geo ? ['geolocation'] : [], geolocation: o.geo || undefined, extraHTTPHeaders: { 'X-Forwarded-For': '10.8.' + (o.n || 1) + '.1' }, colorScheme: 'dark' };
  let c;
  if (o.setup) c = await br.newContext(Object.assign({ viewport: { width: 1440, height: 900 } }, opts));
  else {
    const W = o.mobile ? 390 : 1440, H = o.mobile ? 844 : 900, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nxv-'));
    c = await chromium.launchPersistentContext(dir, Object.assign({ headless: false, viewport: null, hasTouch: !!o.mobile, env: Object.assign({}, process.env, { DISPLAY: o.mobile ? PHONE_DISPLAY : DISPLAY }),
      args: ['--app=data:text/html,<title>NEXUS</title>', '--window-position=0,0', '--window-size=' + W + ',' + H, '--force-device-scale-factor=' + (o.mobile ? 2 : 1), '--hide-scrollbars', '--no-first-run', '--disable-infobars', '--noerrdialogs', '--disable-session-crashed-bubble'] }, opts));
    const page = c.pages()[0] || await c.newPage(); c.newPage = async () => page;
  }
  await c.addInitScript((t) => { try { if (!localStorage.getItem('nx.theme')) localStorage.setItem('nx.theme', t); } catch (e) { /* none */ } }, o.theme || 'dark');
  await c.addInitScript(OVERLAY_SRC); c.setDefaultTimeout(60000);
  await c.addInitScript(() => { const g = navigator.geolocation, f = g && g.getCurrentPosition.bind(g); if (f) g.getCurrentPosition = (s, e, o) => f(s, e, Object.assign({}, o, { maximumAge: 0 })); }); /* a tap asks the device again, so a moved device shows a new place */
  return c;
}
const PHONE_DISPLAY = ':98';
async function signIn(p, base, role) { await p.goto(base + '/login.html?demo=' + role); await p.waitForURL(/\/app\//, { timeout: 45000 }); await p.waitForSelector('body.shell-ready', { timeout: 45000 }); }
const api = (p, m, u, b) => p.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'X-Requested-With': 'nexus', 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.status; }, [m, u, b]);
async function soft(name, f) { try { await f(); } catch (e) { log('  ! step "' + name + '" failed: ' + String(e.message).split('\n')[0]); } }
async function ready(p) { await p.waitForSelector('body.shell-ready', { timeout: 45000 }); await p.waitForFunction(() => !document.querySelector('.skel'), null, { timeout: 24000 }).catch(() => {}); }
async function nav(r, sel) { await r.click(sel, { after: 200 }); await ready(r.page); await sleep(900); }
async function finish(r, name, o) { await r.stop(); const secs = encode(r.dir, path.join(OUT, 'clips', name + '.mp4'), o); log('clip', name, secs.toFixed(1) + ' s'); if (!process.env.KEEP) fs.rmSync(r.dir, { recursive: true, force: true }); }
async function fresh(adm) { await api(adm, 'DELETE', '/api/crisis-link'); await api(adm, 'POST', '/api/me/reset-demo'); }
const side = (h) => '#sidebar a[href$="' + h + '"]';

const CLIPS = {
  /* ---------------- title, then the landing page the way a visitor meets it ---------------- */
  async intro({ br, srv }) {
    const c = await newCtx(br, { n: 1 }), p = await c.newPage(); await p.goto(srv.base + '/'); await p.waitForLoadState('load');
    const r = new Rec(p, path.join(OUT, 'f', 'intro')); await r.start();
    const logo = '<svg viewBox="0 0 30 30" width="72" height="72" fill="none"><circle cx="15" cy="15" r="11.5" stroke="#fff" stroke-width="2" stroke-dasharray="58 14" stroke-linecap="round" transform="rotate(-70 15 15)"/><circle cx="15" cy="15" r="3.2" fill="#ffb02e"/></svg>';
    await p.evaluate((h) => { window.__card(h); }, logo + '<div style="font-size:64px;font-weight:700;letter-spacing:-.03em;margin-top:18px">NEXUS</div><div style="font-size:24px;color:rgba(255,255,255,.72);margin-top:10px">Walkthrough v4</div><div style="font-size:17px;color:rgba(255,255,255,.5);margin-top:26px;max-width:620px;line-height:1.5">Your documents, accounts and trusted people in one vault,<br>opened to the right person when you can’t.</div>');
    await sleep(3800); await finish(r, 'intro', { fade: 0.5 }); await c.close();
  },
  async landing({ br, srv }) {
    const c = await newCtx(br, { n: 2 }), p = await c.newPage(); await p.goto(srv.base + '/'); await p.waitForLoadState('load');
    const r = new Rec(p, path.join(OUT, 'f', 'landing')); await r.start();
    await rawSleep(8800);                                             /* the globe, then the headline */
    await r.glide(1100, 560, 900); await r.scroll(2140, 2800); await sleep(1800);
    await r.scroll(4635, 2200); await sleep(1500);
    for (let i = 1; i < 8; i++) { await r.scroll(4635 + 1845 * i, 1800); await sleep(1700); }
    await r.scroll(18650, 2000); await sleep(2400); await r.scroll(19438, 1500); await sleep(2200);
    const max = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight); await r.scroll(max, 2400); await sleep(1200);
    await r.cap('Open the demo', 'One click, sample data, no sign-up.'); await soft('sign in link', async () => { await r.click('#n-in', { ms: 1300, pause: 600, after: 200 }); }); await sleep(500);
    await finish(r, 'landing', { fade: 0.5 }); await c.close();
  },

  /* ---------------- the sign-in page: four demo people ---------------- */
  async signin({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 16, geo: BLR }), p = await c.newPage(); await p.goto(srv.base + '/login.html'); await p.waitForLoadState('load'); await p.waitForSelector('#demo-grid .demo-btn');
    const r = new Rec(p, path.join(OUT, 'f', 'signin')); await r.start(); await r.glide(900, 330, 300); await sleep(1800);
    for (const d of ['owner', 'contact', 'doctor', 'admin']) await soft('hover ' + d, async () => { await r.moveTo('.demo-btn[data-d="' + d + '"]', { ms: 560 }); await sleep(750); });
    await soft('sign in', async () => { await r.click('.demo-btn[data-d="owner"]', { after: 300 }); await p.waitForURL(/\/app\//, { timeout: 45000 }); await ready(p); await sleep(1600); });
    await finish(r, 'signin'); await c.close();
  },

  /* ---------------- the owner: dashboard, vault ---------------- */
  async owner1({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 3, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/dashboard.html');
    const r = new Rec(p, path.join(OUT, 'f', 'owner1')); await r.start(); await r.glide(900, 500, 300);
    await ready(p); await sleep(1800);
    await r.cap('Dashboard', 'One score for how ready your family is, and what to do next.'); await sleep(3200);
    await soft('history', async () => { await r.click('#hist-toggle'); await sleep(1200); await r.moveTo('#hs-chart', { fx: 0.2 }); await r.glide(r.mouse.x + 380, r.mouse.y, 1800); await sleep(900); await r.click('#hist-toggle', { after: 600 }); });
    await r.cap('Nominee coverage', 'Which bank, insurance and investment records still have no nominee.');
    await soft('nominee', async () => { await r.moveTo('.nm-row', { fx: 0.9 }); await sleep(1400); await r.click('#nm-more', { after: 1200 }); await r.click('.nm-row button', { after: 1400 }); await sleep(1500); await p.keyboard.press('Escape'); await sleep(500); });
    await r.cap('Your circle', 'Each person, and what opens for them.'); await soft('circle', async () => { await r.moveTo('.nm-row', { ms: 500 }); await r.scroll(500, 1600); await sleep(2800); await r.scroll(0, 1200); });
    await r.cap('Vault', '26 main records in seven kinds, sorted for you.');
    await nav(r, side('vault.html')); await sleep(1200);
    await soft('vault scroll', async () => { await r.glide(900, 480, 600); await r.scroll(520, 1800); await sleep(900); await r.scroll(0, 1400); });
    await soft('list view', async () => { await r.click('#v-list', { after: 1800 }); await r.click('#v-grid', { after: 1200 }); });
    await r.cap('Open a record', 'Search inside it. Dates and numbers are already pulled out.');
    await soft('drawer', async () => { await r.click('.doc-card:has-text("Passport") .dc-main', { after: 1200 }); await p.waitForSelector('dialog.vw[open] .vw-sheet img', { timeout: 24000 }); await sleep(900); await r.type('.vd-find input', 'expiry', 90); await sleep(2400); await r.click('dialog.vw[open] [data-close]', { after: 900 }); await p.waitForFunction(() => !document.querySelector('dialog.vw[open]'), null, { timeout: 4000 }); await sleep(500); });
    await r.cap('Upload', 'Scan, read, classify, extract. Nothing is filed until you approve.');
    await soft('upload', async () => {
      await r.click('#browse-btn', { after: 700 }); await p.waitForSelector('dialog.up .up-drop'); await sleep(900); await p.setInputFiles('dialog.up input[type=file]', FIX);
      await p.waitForSelector('.up-s2:not([hidden]) .up-r', { timeout: 20000 }); await sleep(3000);
      await r.click('dialog.up .up-foot .btn.primary', { after: 600 }); await p.waitForSelector('.up-ok:not([hidden])', { timeout: 45000 }); await sleep(2200); await p.keyboard.press('Escape'); await sleep(600);
    });
    await finish(r, 'owner1'); await c.close();
  },

  /* ---------------- atlas, calendar ---------------- */
  async owner2({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 4, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/graph.html');
    const r = new Rec(p, path.join(OUT, 'f', 'owner2')); await r.start(); await r.glide(1000, 500, 300); await ready(p); await sleep(2200);
    await r.cap('Atlas', 'Documents, accounts, devices and people in one graph. It settles on its own.'); await sleep(3200);
    await soft('zoom', async () => { await p.evaluate(() => { const g = document.getElementById('gcanvas').__graph, me = g.nodes.filter((n) => n.type === 'person')[0]; g.flyTo({ k: g.k0 * 1.7, wx: me.x, wy: me.y, sx: g.w * 0.4, sy: g.h * 0.53 }, 1400); }); await r.glide(700, 470, 900); await sleep(2200); });
    await r.cap('Lost phone', 'Pick the phone and see every login and backup that hangs on it.');
    await soft('phone', async () => { await p.evaluate(() => document.getElementById('gcanvas').__graph.select('a_phone')); await r.glide(760, 640, 800); await sleep(2600); await r.click('#sim-go', { after: 1000 }); await sleep(3800); });
    await soft('doc', async () => { await p.evaluate(() => document.getElementById('gcanvas').__graph.select('d_health')); await sleep(2600); });
    await r.cap('Ask anything', 'Answers come only from your own records, with the sources shown.');
    await soft('ask', async () => { await p.keyboard.press('Control+k'); await p.waitForSelector('dialog.ask[open] #ask-in'); await sleep(700); await p.keyboard.type('When does my health insurance renew, and who is the nominee?', { delay: 45 }); await sleep(500); await p.keyboard.press('Enter'); await p.waitForSelector('.asst-msg.bot .asst-text', { timeout: 10000 }); await sleep(4200); await p.keyboard.press('Escape'); await sleep(500); });
    await r.cap('Calendar', 'Every renewal and expiry in one month view.');
    await nav(r, side('calendar.html')); await sleep(1200);
    await soft('calendar', async () => { await r.click('.cal-up >> nth=1', { after: 1600 }); await sleep(2200); await r.click('.cal-up >> nth=0', { after: 1400 }); await sleep(1600); });
    await finish(r, 'owner2'); await c.close();
  },

  /* ---------------- emergency hub and Locate ---------------- */
  async emergency({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 5, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/emergency.html');
    const r = new Rec(p, path.join(OUT, 'f', 'emergency')); await r.start(); await r.glide(1000, 600, 300); await ready(p); await sleep(1600);
    await r.cap('Emergency Hub', 'Pick the bad day. NEXUS opens the right people and starts one live checklist.'); await sleep(2600);
    await r.click('.eh-sc[data-k="medical-crisis"]', { after: 1500 });
    await r.click('#declare', { after: 900 }); await p.waitForSelector('dialog[open] .btn.signal'); await sleep(1800);
    await r.click('dialog[open] .btn.signal', { after: 600 }); await p.waitForSelector('.eh-banner'); await sleep(1600);
    await r.cap('Emergency open', 'Trusted contacts are told. Everyone follows the same checklist.');
    for (let i = 0; i < 4; i++) await soft('tick ' + i, async () => { await r.click(p.locator('.eh-ck').nth(i), { ms: 520, pause: 120, after: 420 }); });
    await sleep(900);
    await r.cap('Locate', 'Your last known place. Saved only when you tap. Family sees it only during an emergency.');
    await soft('locate tab', async () => { await r.click('#loc-open', { after: 400 }); await p.waitForURL(/locate\.html/); await ready(p); await p.waitForSelector('.lc-place', { timeout: 24000 }); await sleep(3600); });
    await r.cap('Update your location', 'Each tap adds a place to a rolling trail. About 1 km precision.');
    await soft('update 1', async () => { await c.setGeolocation(MAA); await r.click('#loc-up', { after: 400 }); await p.waitForSelector('.lc-place:has-text("Chennai")', { timeout: 24000 }); await sleep(3600); });
    await soft('update 2', async () => { await c.setGeolocation(HYD); await r.click('#loc-up', { after: 400 }); await p.waitForSelector('.lc-place:has-text("Hyderabad")', { timeout: 24000 }); await sleep(3800); });
    await r.cap('Who can see it', 'Opening it is logged, and the owner is told.');
    await soft('hover trail', async () => { await r.moveTo('.lc-trail li >> nth=0', { ms: 800 }); await sleep(2000); });
    await soft('back to declare', async () => { await r.click('.hub-tab[href$="emergency.html"]', { after: 400 }); await ready(p); await p.waitForSelector('.eh-banner'); await sleep(2200); });
    await r.cap('Resolve', 'Close it out when everyone is safe. The summary goes to the audit log.');
    await soft('resolve', async () => {
      const n = await p.locator('.eh-ck input:not(:checked)').count(); for (let i = 0; i < n; i++) { await r.click(p.locator('.eh-ck input:not(:checked)').first().locator('..'), { ms: 420, pause: 100, after: 260 }); }
      await p.waitForSelector('#resolve.show', { timeout: 6000 }); await r.click('#resolve', { after: 800 }); await p.waitForSelector('dialog[open] [data-act="1"]'); await sleep(1200); await r.click('dialog[open] [data-act="1"]', { after: 500 }); await p.waitForSelector('.eh-banner.is-closed'); await sleep(2800);
    });
    await finish(r, 'emergency'); await c.close();
  },

  /* ---------------- scenario drills, emergency card ---------------- */
  async drills({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 6, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/simulator.html');
    const r = new Rec(p, path.join(OUT, 'f', 'drills')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1600);
    await r.cap('Scenario drills', 'Rehearse a lost phone or a stolen laptop. Nobody is notified.'); await sleep(2600);
    await soft('scenario', async () => { await r.click('.sd-list >> button >> nth=2', { after: 1600 }); await r.click('.sd-list >> button >> nth=1', { after: 1600 }); await r.click('.sd-list >> button >> nth=0', { after: 1600 }); });
    await soft('toggle', async () => { await r.click('label[for="sd-t-lock"]', { after: 1800 }); await r.click('label[for="sd-t-lock"]', { after: 900 }); });
    await soft('run all', async () => { await r.click('#sd-all', { after: 800 }); await sleep(3600); await p.keyboard.press('Escape'); await sleep(500); });
    await r.cap('Emergency card', 'A wallet card with a QR that opens a view-only page, behind a passcode, for 24 hours.');
    await soft('card tab', async () => { await r.click('.hub-tab[href$="card.html"]', { after: 400 }); await ready(p); await sleep(2600); });
    await soft('crisis link', async () => { await r.click('label:has(#cd-sw)', { after: 900 }); await p.waitForSelector('dialog[open]', { timeout: 5000 }); await sleep(2200); await r.click('dialog[open] .btn.primary, dialog[open] [data-act="1"]', { after: 900 }); await p.waitForSelector('.cd-qr svg', { timeout: 24000 }); await sleep(3200); });
    await finish(r, 'drills'); await c.close();
  },

  /* ---------------- my circle: people, access matrix ---------------- */
  async circle({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 7, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/contacts.html');
    const r = new Rec(p, path.join(OUT, 'f', 'circle')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1800);
    await r.cap('My Circle', 'Everyone you trust, in the order they are called, with what each can open.'); await sleep(3000);
    await soft('rows', async () => { await r.moveTo('.ct-row >> nth=2', { ms: 900 }); await sleep(1200); await r.moveTo('.ct-row >> nth=3', { ms: 700 }); await sleep(900); });
    await soft('test alert', async () => { await r.click('.ct-row.on [data-act="test"]', { after: 500 }); await p.waitForSelector('.ct-row.on .st.w:has-text("Reached")', { timeout: 24000 }); await sleep(2200); });
    await soft('manage', async () => { await r.click('#manage', { after: 1200 }); await sleep(3000); await p.keyboard.press('Escape'); await sleep(600); });
    await r.cap('Access matrix', 'Each role sees only what you decided. The doctor’s rules are custom.');
    await soft('matrix', async () => { await r.click('a[href$="policies.html"]', { after: 400 }); await p.waitForURL(/policies\.html/); await ready(p); await sleep(2600); });
    await soft('doctor row', async () => { await r.moveTo('.mx-who >> nth=2', { ms: 900 }); await sleep(1600); });
    await soft('toggle dot', async () => { const dot = p.locator('.mx-dot[data-r="doctor"]').nth(3), lvl = async () => ((await dot.getAttribute('class')) || '').replace(/\bchanged\b/, '').replace(/\s+/g, ' ').trim(), l0 = await lvl(); for (let i = 0; i < 3; i++) { await r.click(dot, { after: 1500 }); if ((await lvl()) === l0) break; } });
    await r.cap('Preview as the doctor', 'See exactly what that person will see before you share.');
    await soft('preview', async () => { await r.click('.mx-who[data-pv="doctor"]', { after: 400 }); await sleep(4200); });
    await soft('more tools', async () => { await r.click('#mx-more > summary', { after: 1400 }); await r.scroll(500, 1600); await sleep(2400); });
    await finish(r, 'circle'); await c.close();
  },

  /* ---------------- share links, sealed letters ---------------- */
  async share({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 8, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/links.html');
    const r = new Rec(p, path.join(OUT, 'f', 'share')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1800);
    await r.cap('Share links', 'A time-limited, view-only link for a bank or a hospital desk.'); await sleep(2400);
    await soft('create', async () => { await r.moveTo('#lk-pcb', { ms: 700 }); await p.locator('#lk-pc').check({ force: true }); await sleep(900); await r.click('#lk-go', { after: 500 }); await p.waitForSelector('.lk-res', { timeout: 24000 }); await sleep(3800); });
    await soft('log', async () => { await r.moveTo('#lk-log', { ms: 900 }); await sleep(1800); });
    await r.cap('Sealed letters', 'Written now, opened only when the rule you chose is met.');
    await nav(r, side('letters.html')); await sleep(1200);
    await soft('letter', async () => { await r.click('.lt-item:has-text("My wishes about treatment")', { after: 1400 }); await r.click('[data-lt="preview"]', { after: 600 }); await p.waitForSelector('#lt-ev.go', { timeout: 24000 }); await sleep(4200); });
    await finish(r, 'share'); await c.close();
  },

  /* ---------------- settings, audit ---------------- */
  async settings({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 9, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/settings.html');
    const r = new Rec(p, path.join(OUT, 'f', 'settings')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1600);
    await r.cap('Settings', 'Two tabs. Check-in clock, sign-in and security, location.'); await sleep(2400);
    await soft('scroll', async () => { await r.scroll(620, 2200); await sleep(1400); });
    await r.cap('Two-step sign-in and recovery codes', 'An authenticator app, Google sign-in, and eight one-time codes.');
    await soft('recovery', async () => { await r.click('#rc-view', { after: 600 }); await sleep(4200); await p.keyboard.press('Escape'); await sleep(700); });
    await soft('scroll2', async () => { await r.scroll(1500, 2200); await sleep(1800); });
    await r.cap('Location history', 'Clear it any time. Nothing is saved unless you turn it on and tap.');
    await soft('loc', async () => { await p.goto(srv.base + '/app/settings.html#location'); await ready(p); await sleep(2800); });
    await r.cap('Audit trail', 'Every action is chained to the one before it.');
    await soft('go audit', async () => { await p.goto(srv.base + '/app/audit.html'); await ready(p); await sleep(1800); });
    await soft('verify', async () => { await r.click('#au-verify', { after: 500 }); await sleep(5200); });
    await finish(r, 'settings'); await c.close();
  },

  /* ---------------- what family and the doctor see during an emergency; Karthik is trusted by two people ---------------- */
  async family({ br, srv, adm }) {
    await fresh(adm); await api(adm, 'PATCH', '/api/location/settings', { on: true }); await api(adm, 'POST', '/api/location', { lat: 17.385, lng: 78.4867, why: 'checkin' });
    log('  declaring an emergency for Ananya and for Priya'); await api(adm, 'POST', '/api/emergency/declare', { scenario: 'medical-crisis' });
    const pc = await newCtx(br, { n: 98, setup: true }), pp = await pc.newPage(); await pp.goto(srv.base + '/login.html');
    await api(pp, 'POST', '/api/auth/login', { email: 'priya@nexus.demo', password: 'Demo@1234' }); await api(pp, 'PATCH', '/api/location/settings', { on: true });
    await api(pp, 'POST', '/api/location', { lat: 19.076, lng: 72.8777, why: 'checkin' }); await api(pp, 'POST', '/api/emergency/declare', { scenario: 'medical-crisis' });
    const c = await newCtx(br, { n: 10 }), p = await c.newPage(); await signIn(p, srv.base, 'contact'); await p.goto(srv.base + '/app/shared.html');
    const r = new Rec(p, path.join(OUT, 'f', 'family')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1800);
    await r.cap('Family, during the emergency', 'Ananya opened an emergency. Karthik sees what she shared with family.'); await sleep(1400);
    await soft('switcher', async () => { await r.moveTo('.wp-item:has-text("Priya")', { ms: 900 }); await sleep(1700); await r.moveTo('.wp-item:has-text("Ananya")', { ms: 700 }); await sleep(900); });
    await soft('locate card', async () => { await p.waitForSelector('#sh-loc .slc-t b', { timeout: 14000 }); await r.moveTo('#sh-loc', { ms: 900 }); await sleep(1800); await r.click('#slc-open', { after: 600 }); await ready(p); await p.waitForSelector('.lc-place', { timeout: 36000 }); await sleep(2800); });
    await soft('trail', async () => { await r.moveTo('.lc-trail li >> nth=0', { ms: 800 }); await sleep(1500); });
    await soft('shared view', async () => { await r.click('#sidebar a[href$="shared.html"]', { after: 400 }); await ready(p); await sleep(1400); });
    await soft('to Priya', async () => { const nv = p.waitForNavigation({ waitUntil: 'load' }); await r.click('.wp-item:has-text("Priya")', { after: 100 }); await nv; await ready(p); await sleep(2800); await r.scroll(420, 1600); await sleep(1500); await r.scroll(0, 1000); });
    await soft('Priya locate tab', async () => { await r.click('#sidebar a[href$="shared-locate.html"]', { after: 400 }); await p.waitForURL(/shared-locate/); await ready(p); await p.waitForSelector('.lc-place', { timeout: 36000 }); await sleep(3400); });
    await soft('back to Ananya', async () => { const nv = p.waitForNavigation({ waitUntil: 'load' }); await r.click('.wp-item:has-text("Ananya")', { after: 100 }); await nv; await ready(p); await p.waitForSelector('.lc-place', { timeout: 36000 }); await sleep(2800); });
    await finish(r, 'family-a'); await c.close();
    const c2 = await newCtx(br, { n: 11 }), q = await c2.newPage(); await signIn(q, srv.base, 'doctor'); await q.goto(srv.base + '/app/shared.html');
    const r2 = new Rec(q, path.join(OUT, 'f', 'family2')); await r2.start(); await r2.glide(900, 520, 300); await ready(q); await sleep(1400);
    await r2.cap('The doctor, same emergency', 'Only what Ananya set for the doctor: medical records. No Locate, nothing extra.'); await sleep(3600);
    await soft('doc open', async () => { await r2.scroll(380, 1600); await sleep(1400); await r2.click('.ev-btn', { after: 500 }); await sleep(4600); });
    await finish(r2, 'family-b'); await c2.close();
    await api(adm, 'POST', '/api/emergency/end', { outcome: 'resolved' }); await api(pp, 'POST', '/api/emergency/end', { outcome: 'resolved' }); await pc.close();
  },

  /* ---------------- admin ---------------- */
  async admin({ br, srv }) {
    const c = await newCtx(br, { n: 12 }), p = await c.newPage(); await signIn(p, srv.base, 'admin'); await p.goto(srv.base + '/app/admin.html');
    const r = new Rec(p, path.join(OUT, 'f', 'admin')); await r.start(); await r.glide(900, 520, 300); await ready(p); await sleep(1800);
    await r.cap('Admin', 'Service health and accounts. Never anyone’s records.'); await sleep(3200);
    await soft('more', async () => { await r.click('#ad-more > summary', { after: 800 }); await r.scroll(500, 1600); await sleep(2000); await r.scroll(0, 1000); });
    await soft('outage', async () => { await r.click('label[for="outage"]', { after: 1800 }); await r.click('label[for="outage"]', { after: 1200 }); });
    await finish(r, 'admin'); await c.close();
  },

  /* ---------------- light theme ---------------- */
  async light({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 13, geo: BLR }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/dashboard.html');
    const r = new Rec(p, path.join(OUT, 'f', 'light')); await r.start(); await r.glide(1300, 40, 300); await ready(p); await sleep(1600);
    await r.cap('Light theme', 'From the profile menu. Remembered on every page.');
    await soft('menu', async () => { await r.click('#me-btn', { after: 800 }); await sleep(900); await r.click('#theme-toggle', { after: 1400 }); await p.keyboard.press('Escape'); await sleep(1400); });
    await soft('scroll', async () => { await r.glide(900, 500, 500); await r.scroll(400, 1600); await sleep(1200); await r.scroll(0, 1000); });
    await nav(r, side('vault.html')); await sleep(2000);
    await nav(r, side('graph.html')); await sleep(3200);
    await nav(r, side('emergency.html')); await soft('locate light', async () => { await r.click('.hub-tab[href$="locate.html"]', { after: 400 }); await ready(p); await sleep(3600); });
    await soft('back dark', async () => { await r.click('#me-btn', { after: 600 }); await r.click('#theme-toggle', { after: 1000 }); await p.keyboard.press('Escape'); await sleep(1600); });
    await finish(r, 'light'); await c.close();
  },

  /* ---------------- phone ---------------- */
  async phone({ br, srv, adm }) {
    await fresh(adm);
    const c = await newCtx(br, { n: 14, geo: BLR, mobile: true, dsf: 2, viewport: { width: 390, height: 844 } }), p = await c.newPage(); await signIn(p, srv.base, 'owner'); await p.goto(srv.base + '/app/dashboard.html');
    const r = new Rec(p, path.join(OUT, 'f', 'phone'), { w: 780, h: 1688, display: PHONE_DISPLAY }); await r.start(); await p.evaluate(() => { window.__vcap(14); window.__curOff(true); }); await ready(p); await sleep(1800);
    await r.cap('On a phone', 'The same app, laid out for one hand.'); await sleep(2400);
    await r.scroll(600, 2000); await sleep(1400); await r.scroll(0, 1200);
    await soft('vault', async () => { await r.tap('a[data-nav="vault"]:visible', { after: 400 }); await ready(p); await sleep(2200); await r.scroll(400, 1600); await sleep(900); });
    await soft('atlas', async () => { await r.tap('a[data-nav="atlas"]:visible', { after: 400 }); await ready(p); await sleep(2600); });
    await soft('sos', async () => { await r.tap('a.sos:visible', { after: 400 }); await ready(p); await sleep(2000); await r.tap('.hub-tab[href$="locate.html"]', { after: 400 }); await ready(p); await sleep(3400); await r.scroll(500, 1600); await sleep(1400); });
    await soft('dash', async () => { await r.tap('a[data-nav="dashboard"]:visible', { after: 400 }); await ready(p); await sleep(900); await r.scroll(420, 1400); await sleep(2200); });
    await finish(r, 'phone-raw', { w: 780, h: 1688, fade: 0.35 }); await c.close();
    const raw = path.join(OUT, 'clips', 'phone-raw.mp4'), outp = path.join(OUT, 'clips', 'phone.mp4'), tmp = path.join(OUT, 'clips', 'phone.tmp.mp4');
    const { spawnSync } = require('child_process');
    const rr = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-filter_complex', "color=c=0x050505:s=1440x900:r=" + FPS + "[bg];[0:v]scale=-2:840:flags=lanczos[ph];[bg][ph]overlay=(W-w)/2:30:shortest=1,format=yuv420p", '-r', String(FPS), '-c:v', 'libx264', '-crf', '19', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-an', tmp]);
    if (rr.status) throw new Error('phone composite: ' + rr.stderr); fs.renameSync(tmp, outp); fs.unlinkSync(raw);
  },

  /* ---------------- what is new ---------------- */
  async outro({ br, srv }) {
    const c = await newCtx(br, { n: 15 }), p = await c.newPage(); await p.goto(srv.base + '/login.html'); await p.waitForLoadState('load');
    const r = new Rec(p, path.join(OUT, 'f', 'outro')); await r.start();
    const row = (t, d) => '<div style="display:flex;gap:16px;align-items:baseline;text-align:left;padding:13px 0;border-top:1px solid rgba(255,255,255,.12)"><b style="font-size:22px;font-weight:600;min-width:300px">' + t + '</b><span style="font-size:18px;color:rgba(255,255,255,.66)">' + d + '</span></div>';
    await p.evaluate((h) => window.__card(h), '<div style="font-size:40px;font-weight:700;letter-spacing:-.02em;margin-bottom:26px">New in v5</div><div style="width:820px">' +
      row('Locate', 'A last known place, a rolling trail, shown to family only in an emergency') + row('Custom rules for the doctor', 'Each role sees what you decided, and you can preview it') + row('Nominee coverage', 'See which records have no nominee and add one in a click') +
      row('Two-step sign-in', 'Authenticator, Google, and eight recovery codes') + row('Light theme and phone layout', 'Every page, checked for contrast and tap size') + row('One contact, two owners', 'Karthik switches between Ananya and Priya; an amber dot marks an open emergency') + row('Locate in the sidebar', 'Its own page, only while an emergency is open') + '</div>');
    await sleep(8200); await finish(r, 'outro', { fade: 0.6 }); await c.close();
  }
};

(async () => {
  fs.mkdirSync(path.join(OUT, 'clips'), { recursive: true }); fs.mkdirSync(path.join(OUT, 'f'), { recursive: true });
  const xv = [[DISPLAY, '1500x1000x24'], [PHONE_DISPLAY, '800x1720x24']].map(([d, s]) => spawn('Xvfb', [d, '-screen', '0', s, '-nolisten', 'tcp'], { stdio: 'ignore' })); await rawSleep(1200); /* the two virtual screens that are filmed */
  const srv = await start(), br = await chromium.launch(); log('server', srv.base);
  const admC = await newCtx(br, { n: 99, setup: true }), adm = await admC.newPage(); await signIn(adm, srv.base, 'owner'); await api(adm, 'POST', '/api/me/reset-demo');
  try {
    for (const name of Object.keys(CLIPS)) {
      if (want.length && !want.includes(name)) continue;
      if (!CAPTIONS && (name === 'intro' || name === 'outro')) continue; /* title cards are text: the default film has none */
      log('>>', name); try { await CLIPS[name]({ br, srv, adm }); } catch (e) { console.error('CLIP FAILED', name, e); }
    }
  } finally { await br.close(); await srv.stop(); xv.forEach((x) => x.kill()); }
})().catch((e) => { console.error(e); process.exit(1); });
