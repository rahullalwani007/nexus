/* Stress test for the "stuck loading until I refresh" problem.
   Starts the real server on a throwaway data folder, signs in as the demo owner and abuses the app the way a hurried person (or a bad network) would:
   rapid navigation, hung and failing requests, many tabs, back/forward, throttled network and CPU, rapid open/close of dialogs.
   A scenario passes only when the page ends up usable WITHOUT a manual reload. Run:  node tools/sweep/stress.js  [--only=name,name] [--quick]
   Needs Playwright (NODE_PATH=/opt/npm-tools/node_modules here). */
const H = require('./harness.js');
const sleep = H.sleep;
const ONLY = (process.argv.find((a) => /^--only=/.test(a)) || '').replace('--only=', '').split(',').filter(Boolean);
const QUICK = process.argv.includes('--quick');
const results = []; const notes = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: detail || '' }); console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? '  — ' + detail : '')); }
function note(s) { notes.push(s); console.log('  note ' + s); }

const PAGES = ['dashboard.html', 'vault.html', 'graph.html', 'calendar.html', 'emergency.html', 'simulator.html', 'contacts.html', 'settings.html'];

/* watch one page: JS errors, CSP refusals, failed requests */
function watch(page, tag) {
  const w = { errors: [], csp: [], failed: [], bootstraps: 0 };
  page.on('pageerror', (e) => w.errors.push(String(e.message).slice(0, 160)));
  page.on('console', (m) => { const t = m.text(); if (/Content Security Policy|Refused to execute inline/i.test(t)) w.csp.push(t.slice(0, 140)); else if (m.type() === 'error' && !/ERR_ABORTED|net::ERR_FAILED|Failed to load resource/i.test(t)) w.errors.push('console: ' + t.slice(0, 160)); });
  page.on('request', (r) => { if (/\/api\/bootstrap/.test(r.url())) w.bootstraps++; });
  return w;
}
/* the page is usable: shell drawn, no error panel, no overlay left behind */
async function usable(page, ms) {
  try { await page.waitForSelector('body.shell-ready', { timeout: ms || 15000 }); } catch (e) { return { ok: false, why: 'shell never became ready' + ((await alertText(page)) ? ' (panel: ' + (await alertText(page)) + ')' : '') }; }
  const s = await page.evaluate(() => ({
    alert: !!document.querySelector('body > [role=alert]'), watch: !!document.getElementById('nx-watch'),
    modal: !!document.querySelector('dialog[open]'), vw: document.body.classList.contains('vw-open'), view: (document.getElementById('view') || {}).style && document.getElementById('view').style.display
  }));
  if (s.alert || s.watch) return { ok: false, why: 'error panel on screen: ' + (await alertText(page)) };
  if (s.view === 'none') return { ok: false, why: '#view is hidden' };
  return { ok: true, s };
}
async function alertText(page) { try { return await page.evaluate(() => { const a = document.querySelector('body > [role=alert]'); return a ? a.textContent.replace(/\s+/g, ' ').trim().slice(0, 90) : ''; }); } catch (e) { return ''; } }
const jit = (n) => Math.floor(Math.random() * n);
async function clickNav(page, href) { try { await page.evaluate((h) => { const a = document.querySelector('.sidebar a[href="' + h + '"], .hub-tab[href="' + h + '"], a.nav-item[href="' + h + '"]'); if (a) a.click(); }, href); } catch (e) { /* the page was replaced mid-click: expected while hammering */ } }

async function scenario(name, fn) {
  if (ONLY.length && ONLY.indexOf(name) < 0) return;
  console.log('\n# ' + name); const t0 = Date.now();
  try { await fn(); } catch (e) { check(name + ': scenario ran', false, String(e && e.message || e).slice(0, 200)); }
  console.log('  (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
}

(async () => {
  const srv = await H.start();
  const browser = await H.chromium.launch();
  const open = async (o) => { const c = await H.ctx(browser, o); const p = await c.newPage(); return { c, p, w: watch(p) }; };
  const baseApp = (f) => srv.base + '/app/' + f;

  /* 1 — hammer the sidebar: 40 clicks, 0-90 ms apart, then the page we stop on must finish loading by itself */
  await scenario('rapid-nav', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.1' }); await H.login(p, srv.base, 'owner');
    for (let i = 0; i < (QUICK ? 20 : 45); i++) { await clickNav(p, PAGES[(i * 3 + 1) % PAGES.length]); await sleep(jit(90)); }
    const u = await usable(p, 20000); check('rapid-nav: ends on a usable page', u.ok, u.why);
    check('rapid-nav: no script errors', w.errors.length === 0, w.errors.slice(0, 2).join(' | '));
    await c.close();
  });

  /* 1b — address-bar style: 35 page loads started back to back without waiting for any of them, then reloads spammed, then a double-click on a link */
  await scenario('rapid-goto', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.14' }); await H.login(p, srv.base, 'owner');
    for (let i = 0; i < (QUICK ? 15 : 35); i++) { p.goto(baseApp(PAGES[(i * 7 + 3) % PAGES.length]), { waitUntil: 'commit' }).catch(() => {}); await sleep(jit(120)); }
    for (let i = 0; i < 6; i++) { p.reload({ waitUntil: 'commit' }).catch(() => {}); await sleep(jit(80)); }
    await sleep(800); await p.evaluate(() => { const a = document.querySelector('.sidebar a[href="calendar.html"]'); if (a) { a.click(); a.click(); } }).catch(() => {});
    const u = await usable(p, 20000); check('rapid-goto: ends on a usable page', u.ok, u.why);
    check('rapid-goto: no script errors', w.errors.length === 0, w.errors.slice(0, 2).join(' | '));
    await c.close();
  });

  /* 2 — the same, with zero gap between clicks and with the network and CPU slowed down */
  await scenario('rapid-nav-throttled', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.2' }); await H.login(p, srv.base, 'owner');
    const cdp = await c.newCDPSession(p);
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 250, downloadThroughput: 150 * 1024, uploadThroughput: 75 * 1024 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    for (let i = 0; i < (QUICK ? 15 : 32); i++) { await clickNav(p, PAGES[(i * 5 + 2) % PAGES.length]); await sleep(jit(40)); }
    const u = await usable(p, 45000); check('rapid-nav-throttled: ends on a usable page (slow 3G-ish, CPU x4)', u.ok, u.why);
    check('rapid-nav-throttled: no script errors', w.errors.length === 0, w.errors.slice(0, 2).join(' | '));
    await c.close();
  });

  /* 3 — the server is slow to answer the workspace request: the slow-load panel appears; its buttons must work. First "Keep waiting", then "Try again" once the server answers. */
  await scenario('slow-bootstrap-watchdog', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.3' }); await H.login(p, srv.base, 'owner');
    let hold = true; await p.route('**/api/bootstrap**', async (route) => { if (hold) return; /* never answered */ await route.continue(); });
    await p.goto(baseApp('vault.html'), { waitUntil: 'commit' });
    await sleep(13500);
    const t = await alertText(p); check('slow load: a panel appears when loading takes long', /taking longer/i.test(t), t);
    const names = await p.$$eval('body > [role=alert] button', (bs) => bs.map((b) => b.textContent)); check('slow load: the panel offers Try again and Keep waiting', names.indexOf('Try again') > -1 && names.indexOf('Keep waiting') > -1, names.join(', '));
    await p.click('body > [role=alert] button:has-text("Keep waiting")'); await sleep(300);
    check('slow load: "Keep waiting" dismisses the panel', (await alertText(p)) === '', await alertText(p));
    await sleep(21000); /* the 20 s limit on the workspace request passes */
    const t2 = await alertText(p); check('slow load: after the time limit the page says the server is not answering', /not answering|taking longer/i.test(t2), t2);
    hold = false;
    await p.click('body > [role=alert] button:has-text("Try again")'); const u = await usable(p, 15000);
    check('slow load: "Try again" recovers the page without reloading it by hand', u.ok, (u.why || '') + (w.csp.length ? ' | CSP refused: ' + w.csp[0] : ''));
    check('slow load: no inline-handler CSP refusals', w.csp.length === 0, w.csp[0] || '');
    await c.close();
  });

  /* 4 — the server cannot be reached while the page opens, then comes back */
  await scenario('bootstrap-unreachable-retry', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.4' }); await H.login(p, srv.base, 'owner');
    await p.route('**/api/bootstrap**', (r) => r.abort('connectionrefused'));
    await p.goto(baseApp('calendar.html'), { waitUntil: 'domcontentloaded' }); await sleep(1500);
    const t = await alertText(p); check('unreachable: shows the "cannot reach the server" panel', /cannot reach/i.test(t), t);
    await p.unroute('**/api/bootstrap**');
    const btn = await p.$('body > [role=alert] button, body > [role=alert] a');
    if (btn) { await btn.click().catch(() => {}); await sleep(2500); const u = await usable(p, 12000); check('unreachable: "Try again" works once the server is back', u.ok, (u.why || '') + (w.csp.length ? ' | CSP refused: ' + w.csp[0] : '')); }
    else check('unreachable: panel has a Try again control', false);
    await c.close();
  });

  /* 5 — a request that never gets an answer: does anything wait for ever, and does a button stay disabled? */
  await scenario('hung-requests', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.5' }); await H.login(p, srv.base, 'owner');
    await p.goto(baseApp('settings.html')); await p.waitForSelector('body.shell-ready');
    await p.route('**/api/audit/event', () => { /* never answered */ });
    await p.route('**/api/ping-hang', () => { /* never answered */ });
    const r = await p.evaluate(async () => {
      const b = document.createElement('button'); b.textContent = 'Save'; document.body.appendChild(b);
      const t0 = Date.now(); let settled = 'pending'; NX.busy(b, 'Saving…', () => NX.api.post('/api/audit/event', { action: 'simulation.run', target: 'x' })).then(() => { settled = 'resolved'; }, (e) => { settled = 'rejected: ' + e.message; });
      await new Promise((ok) => setTimeout(ok, 33000));
      return { settled, disabled: b.disabled, waited: Date.now() - t0 };
    });
    check('hung write: the button is released and the person told (within 33 s)', r.settled !== 'pending' && !r.disabled, 'state after 33 s: ' + r.settled + ', disabled=' + r.disabled);
    const g = await p.evaluate(async () => { let settled = 'pending'; NX.api.get('/api/ping-hang').then(() => { settled = 'resolved'; }, (e) => { settled = 'rejected: ' + e.message; }); await new Promise((ok) => setTimeout(ok, 33000)); return settled; });
    check('hung read: the request gives up with an error (within 33 s)', g !== 'pending', 'state after 33 s: ' + g);
    await c.close();
  });

  /* 6 — many tabs on one browser. Each page used to keep a live-updates stream open, and a browser allows about six connections per site, so a few tabs left
         the next one waiting for ever. Headless Chromium never hides a tab, so a background tab is emulated: document.hidden follows window.__bg, which this test flips. */
  await scenario('many-tabs', async () => {
    const { c, p } = await open({ ip: '10.2.0.6' }); await H.login(p, srv.base, 'owner');
    await c.addInitScript(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__bg === true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__bg === true ? 'hidden' : 'visible') }); });
    const fg = (q, on) => q.evaluate((v) => { window.__bg = !v; document.dispatchEvent(new Event('visibilitychange')); }, on).catch(() => {});
    let streams = 0, ended = 0;
    c.on('request', (r) => { if (/\/api\/events/.test(r.url())) streams++; });
    c.on('requestfinished', (r) => { if (/\/api\/events/.test(r.url())) ended++; }); c.on('requestfailed', (r) => { if (/\/api\/events/.test(r.url())) ended++; });
    await p.goto(baseApp('dashboard.html')); await p.waitForSelector('body.shell-ready'); await fg(p, false);
    const tabs = [p]; const seen = [];
    /* a tab opened in the background (middle-click, "open all", restoring a session) must load and must not hold a stream */
    for (let i = 0; i < 9; i++) {
      await fg(tabs[tabs.length - 1], false); await tabs[tabs.length - 1].evaluate(() => { window.__bg = true; document.dispatchEvent(new Event('visibilitychange')); }).catch(() => {});
      const q = await c.newPage(); tabs.push(q); await q.addInitScript(() => { window.__bg = true; }); const t0 = Date.now();
      q.goto(baseApp(PAGES[i % PAGES.length]), { waitUntil: 'commit' }).catch(() => {});
      const ok = await q.waitForSelector('body.shell-ready', { timeout: 12000 }).then(() => true, () => false);
      seen.push({ i, ok, ms: Date.now() - t0 });
    }
    const stuck = seen.filter((r) => !r.ok);
    check('many-tabs: 9 tabs opened in the background all finish loading', stuck.length === 0, stuck.length ? stuck.length + ' stuck: tab ' + stuck.map((x) => x.i).join(',') + ' (streams opened ' + streams + ', ended ' + ended + ')' : 'slowest ' + Math.max.apply(null, seen.map((r) => r.ms)) + ' ms');
    /* bring them to the front one after another, quickly, twice round */
    for (let round = 0; round < 2; round++) for (const q of tabs) { await fg(q, true); await sleep(250); await fg(q, false); }
    const last = await c.newPage(); const t1 = Date.now(); await last.addInitScript(() => { window.__bg = false; });
    last.goto(baseApp('calendar.html'), { waitUntil: 'commit' }).catch(() => {});
    const okLast = await last.waitForSelector('body.shell-ready', { timeout: 12000 }).then(() => true, () => false);
    check('many-tabs: after cycling through every tab, a new foreground tab still loads', okLast, okLast ? (Date.now() - t1) + ' ms' : 'stuck');
    await sleep(1200); const live = await last.evaluate(() => NX.state.live).catch(() => null); check('many-tabs: the foreground tab has its live stream', live === true, 'live=' + live);
    /* every tab goes to the background: after the idle time, all streams are closed */
    await fg(last, false); await sleep(11000);
    const open2 = await Promise.all(tabs.concat([last]).map((q) => q.evaluate(() => !!(window.NX && NX.state && NX.state._es)).catch(() => false)));
    check('many-tabs: background tabs hold no live stream', open2.filter(Boolean).length === 0, open2.filter(Boolean).length + ' still open');
    await Promise.all(tabs.concat([last]).map((q) => q.close().catch(() => {}))); await c.close();
  });

  /* 6b — four tabs on screen at once (four windows): the browser holds ONE live stream, every tab still hears every event, and when the holder goes the next tab takes over */
  await scenario('live-fanout', async () => {
    const { c, p } = await open({ ip: '10.2.0.13' }); await H.login(p, srv.base, 'owner');
    let streams = 0, ended = 0; c.on('request', (r) => { if (/\/api\/events/.test(r.url())) streams++; }); c.on('requestfinished', (r) => { if (/\/api\/events/.test(r.url())) ended++; }); c.on('requestfailed', (r) => { if (/\/api\/events/.test(r.url())) ended++; });
    const tabs = [p]; for (let i = 0; i < 3; i++) { const q = await c.newPage(); await q.goto(baseApp(PAGES[i + 1])); await q.waitForSelector('body.shell-ready'); tabs.push(q); }
    await sleep(1500);
    const holders = (await Promise.all(tabs.map((q) => q.evaluate(() => !!NX.state._es)))).filter(Boolean).length;
    check('live-fanout: one live stream is open for four tabs on screen', holders === 1, holders + ' tabs hold a stream');
    const lives = await Promise.all(tabs.map((q) => q.evaluate(() => NX.state.live))); check('live-fanout: every tab shows Live', lives.every((x) => x === true), JSON.stringify(lives));
    await Promise.all(tabs.map((q) => q.evaluate(() => { window.__got = 0; document.addEventListener('nx:checkin', () => { window.__got++; }); })));
    await tabs[3].evaluate(() => NX.api.post('/api/demo/skip', { hours: 1 }).catch((e) => e.message)); await sleep(1200);
    const got = await Promise.all(tabs.map((q) => q.evaluate(() => window.__got))); check('live-fanout: an event reaches every tab', got.every((n) => n >= 1), JSON.stringify(got));
    /* close whichever tab holds the stream */
    const who = (await Promise.all(tabs.map((q) => q.evaluate(() => !!NX.state._es)))).findIndex(Boolean);
    await tabs[who].close(); const rest = tabs.filter((_, i) => i !== who); await sleep(2000);
    const holders2 = (await Promise.all(rest.map((q) => q.evaluate(() => !!NX.state._es)))).filter(Boolean).length; check('live-fanout: when the holder closes, another tab takes the stream over', holders2 === 1, holders2 + ' tabs hold a stream');
    await rest[0].evaluate(() => { window.__got = 0; }); await rest[1].evaluate(() => { window.__got = 0; });
    await rest[2].evaluate(() => NX.api.post('/api/demo/skip', { hours: 1 }).catch((e) => e.message)); await sleep(1200);
    const got2 = await Promise.all(rest.map((q) => q.evaluate(() => window.__got))); check('live-fanout: events still reach every remaining tab', got2.every((n) => n >= 1), JSON.stringify(got2));
    await Promise.all(rest.map((q) => q.close().catch(() => {}))); await c.close();
  });

  /* 7 — back / forward, with and without the browser's back-forward cache */
  for (const bf of [false, true]) {
    await scenario('back-forward' + (bf ? '-bfcache' : ''), async () => {
      const b2 = bf ? await H.chromium.launch({ ignoreDefaultArgs: ['--disable-back-forward-cache'], args: ['--enable-features=BackForwardCache'] }) : browser;
      const c = await H.ctx(b2, { ip: '10.2.0.' + (bf ? 8 : 7) }); const p = await c.newPage(); const w = watch(p);
      await H.login(p, srv.base, 'owner');
      for (const f of ['vault.html', 'graph.html', 'calendar.html', 'emergency.html', 'contacts.html']) { await clickNav(p, f); await p.waitForSelector('body.shell-ready', { timeout: 12000 }); await p.waitForURL(new RegExp(f.replace('.', '\\.')), { timeout: 8000 }); }
      for (let i = 0; i < 5; i++) { await p.goBack({ waitUntil: 'commit', timeout: 8000 }).catch(() => {}); await sleep(jit(120)); }
      for (let i = 0; i < 5; i++) { await p.goForward({ waitUntil: 'commit', timeout: 8000 }).catch(() => {}); await sleep(jit(120)); }
      await p.goBack({ waitUntil: 'commit' }).catch(() => {}); await sleep(1500);
      const u = await usable(p, 15000); check('back-forward' + (bf ? ' (bfcache on)' : '') + ': ends on a usable page', u.ok, u.why);
      /* the "Live" indicator and the stream must agree after returning to a page */
      /* one plain step back, with a marker on the page we leave, to see whether the browser really restored it from its back/forward cache */
      await clickNav(p, 'settings.html'); await p.waitForSelector('body.shell-ready'); await p.evaluate(() => { window.__marker = 'left'; });
      await clickNav(p, 'vault.html'); await p.waitForURL(/vault/, { timeout: 8000 }); await p.waitForSelector('body.shell-ready'); await sleep(500);
      await p.goBack({ waitUntil: 'load' }).catch(() => {}); await sleep(2500);
      const st = await p.evaluate(() => ({ restored: window.__marker === 'left', es: !!NX.state._es, live: NX.state.live })).catch(() => null);
      if (st) { note('back-forward' + (bf ? ' (bfcache on)' : '') + ': page restored from cache = ' + st.restored); check('back-forward' + (bf ? ' (bfcache on)' : '') + ': live stream is open and shown as Live after coming back', st.es && st.live === true, JSON.stringify(st)); }
      /* the browser's cache never engaged here, so the handler is exercised directly: the stream is closed (as the browser does when it stores a page) and a persisted pageshow arrives */
      const ps = await p.evaluate(async () => { NX.data.disconnect(); const had = !!NX.state._es; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); await new Promise((r) => setTimeout(r, 1500)); return { closed: !had, es: !!NX.state._es, live: NX.state.live }; }).catch(() => null);
      check('back-forward' + (bf ? ' (bfcache on)' : '') + ': a page restored from the cache re-opens its live stream', ps && ps.closed && ps.es && ps.live === true, JSON.stringify(ps));
      check('back-forward' + (bf ? ' (bfcache on)' : '') + ': no script errors', w.errors.length === 0, w.errors.slice(0, 2).join(' | '));
      await c.close(); if (bf) await b2.close();
    });
  }

  /* 8 — open and close dialogs, the document viewer, the command palette and pop-overs very fast */
  await scenario('rapid-dialogs', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.9' }); await H.login(p, srv.base, 'owner');
    await p.goto(baseApp('vault.html')); await p.waitForSelector('body.shell-ready');
    for (let i = 0; i < 30; i++) {
      await p.evaluate((n) => { const cards = document.querySelectorAll('#view .dc-main'); if (cards.length) cards[n % cards.length].click(); }, i).catch(() => {});
      await sleep(jit(70)); await p.keyboard.press('Escape'); await sleep(jit(50));
    }
    await sleep(900);
    let s = await p.evaluate(() => ({ dialogs: document.querySelectorAll('dialog').length, open: document.querySelectorAll('dialog[open]').length, vw: document.body.classList.contains('vw-open'), overflow: getComputedStyle(document.body).overflow }));
    check('dialogs: viewer opened/closed 30x leaves nothing behind', s.dialogs === 0 && !s.vw, JSON.stringify(s));
    for (let i = 0; i < 30; i++) { await p.keyboard.press('Control+k'); await sleep(jit(60)); await p.keyboard.press('Escape'); await sleep(jit(40)); }
    for (let i = 0; i < 20; i++) { await p.evaluate(() => { const b = document.querySelector('.bell, #bell, [aria-label^="Notifications"]'); if (b) b.click(); }); await sleep(jit(40)); await p.keyboard.press('Escape'); }
    await sleep(600);
    s = await p.evaluate(() => ({ dialogs: document.querySelectorAll('dialog[open]').length, vw: document.body.classList.contains('vw-open') }));
    check('dialogs: palette and pop-overs 30x leave nothing open', s.dialogs === 0 && !s.vw, JSON.stringify(s));
    await clickNav(p, 'calendar.html'); const u = await usable(p, 12000); check('dialogs: the page is still interactive afterwards (navigation works)', u.ok && /calendar/.test(p.url()), u.why || p.url());
    check('dialogs: no script errors', w.errors.length === 0, w.errors.slice(0, 2).join(' | '));
    await c.close();
  });

  /* 9 — how many times is the workspace fetched, per page view? */
  await scenario('bootstrap-count', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.10' }); await H.login(p, srv.base, 'owner');
    w.bootstraps = 0; await p.goto(baseApp('vault.html')); await p.waitForSelector('body.shell-ready'); await sleep(1500);
    check('bootstrap: one workspace request per page view', w.bootstraps === 1, 'saw ' + w.bootstraps);
    w.bootstraps = 0;
    for (let i = 0; i < 6; i++) { await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(30); }
    await sleep(900);
    check('bootstrap: six quick tab-focus events cause at most one refresh', w.bootstraps <= 1, 'saw ' + w.bootstraps);
    await c.close();
  });

  /* 10 — the network drops while the page is open, then returns */
  await scenario('offline-recovery', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.11' }); await H.login(p, srv.base, 'owner');
    await p.goto(baseApp('vault.html')); await p.waitForSelector('body.shell-ready'); await sleep(800);
    await c.setOffline(true); await sleep(800);
    const r1 = await p.evaluate(() => NX.api.get('/api/notifications').then(() => 'ok', (e) => e.status + ':' + e.message.slice(0, 40)));
    check('offline: a call fails with a readable error', /^0:/.test(r1), r1);
    await c.setOffline(false); await sleep(6500);
    const r2 = await p.evaluate(() => NX.api.get('/api/notifications').then(() => 'ok', (e) => e.message));
    check('offline: the next call works once the network is back', r2 === 'ok', r2);
    const live = await p.evaluate(() => NX.state.live); check('offline: the live stream reconnects by itself', live === true, 'live=' + live);
    await c.close();
  });

  /* 11 — a monkey on every page: 160 quick random clicks on buttons, chips, tabs and summaries (nothing destructive), with Escape now and then */
  await scenario('monkey', async () => {
    const { c, p, w } = await open({ ip: '10.2.0.12' }); await H.login(p, srv.base, 'owner');
    const SKIP = /delete|remove|revoke|sign ?out|log ?out|declare|end (the )?emergency|stop|reset|erase|wipe|tamper|repair|release|send|invite|approve|deny|download|print|export|browse|upload|seal|unseal|close account|deactivate/i;
    const tour = PAGES.concat(['letters.html', 'policies.html', 'links.html', 'audit.html']);
    for (const f of tour) {
      await p.goto(baseApp(f)).catch(() => {}); const u0 = await usable(p, 15000); if (!u0.ok) { check('monkey ' + f + ': opens', false, u0.why); continue; }
      w.errors.length = 0;
      await p.evaluate(() => { window.__fails = []; window.addEventListener('unhandledrejection', (e) => window.__fails.push('rejection: ' + String(e.reason && e.reason.message || e.reason).slice(0, 120))); });
      let seed = 1234 + f.length * 77; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
      for (let i = 0; i < (QUICK ? 60 : 160); i++) {
        const r = rnd(), esc = rnd() < 0.12;
        await p.evaluate(({ r, skip }) => {
          const re = new RegExp(skip, 'i');
          const els = Array.prototype.filter.call(document.querySelectorAll('button, [role=tab], .chip, summary, input[type=checkbox], [data-act], .hub-tab, .seg button'), (e) => {
            if (e.disabled || e.closest('[hidden]') || e.closest('[inert]')) return false; const b = e.getBoundingClientRect(); if (b.width < 4 || b.height < 4) return false;
            if (e.tagName === 'A' && e.getAttribute('href') && !/^#/.test(e.getAttribute('href'))) return false;
            if (e.closest('[data-role]')) return false; /* the demo's account switcher: it would swap the account mid-test */
            const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); /* a real finger can only press what is on top */
            if (!top || !(top === e || e.contains(top) || top.contains(e))) return false;
            return !re.test((e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.id || '') + ' ' + (e.className || ''));
          });
          if (els.length) els[Math.floor(r * els.length)].click();
        }, { r, skip: SKIP.source }).catch(() => {});
        if (esc) await p.keyboard.press('Escape'); await sleep(jit(35));
        if (!/\/app\//.test(p.url())) break;
      }
      for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await sleep(80); }
      await sleep(1800);
      const st = await p.evaluate(() => ({ busy: document.querySelectorAll('[aria-busy="true"]').length, dlg: document.querySelectorAll('dialog[open]').length, fails: window.__fails || [], vw: document.body.classList.contains('vw-open') })).catch(() => ({ busy: 0, dlg: 0, fails: ['page replaced'], vw: false }));
      const where = p.url().replace(srv.base, '');
      check('monkey ' + f + ': no script errors or rejections', w.errors.length === 0 && st.fails.length === 0, (w.errors.concat(st.fails)).slice(0, 2).join(' | '));
      check('monkey ' + f + ': nothing left busy or open', st.busy === 0 && st.dlg === 0 && !st.vw, JSON.stringify(st) + ' at ' + where);
    }
    await c.close();
  });

  await browser.close(); await srv.stop();
  const bad = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' checks passed');
  if (bad.length) { console.log('FAILED:'); bad.forEach((b) => console.log(' - ' + b.name + (b.detail ? ' — ' + b.detail : ''))); }
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
