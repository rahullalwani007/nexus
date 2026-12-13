/* Every app page with its own data requests failing (HTTP 500), then hanging, then hanging: does the page end up showing something the person can act on,
   or is it left on a grey skeleton / empty box with no way out?
   Only the sign-in check and the first bootstrap are let through, so the shell loads and each page's OWN requests are the ones that fail.
   A page passes when, after the wait, it has no skeleton left on screen (or it shows an error or a Try again button next to it) and threw no JavaScript error.
   Real server, throwaway data folder, Chromium.  The "offline" mode (opt-in, --mode=offline) reloads a page with the network off; NEXUS has no service worker, so the browser shows its own "no internet" page there, which is not something the app can change.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/api-fail.js [--quick] [--mode=fail,hang] [--pages=a,b] */
'use strict';
const H = require('./harness');
const arg = (k) => ((process.argv.find((a) => a.startsWith('--' + k + '=')) || '').split('=')[1] || '');
const quick = process.argv.includes('--quick'), modes = (arg('mode') || (quick ? 'fail' : 'fail,hang')).split(','), only = arg('pages').split(',').filter(Boolean);
const ROLES = {
  owner: ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'simulator', 'contacts', 'settings', 'audit', 'links', 'letters', 'policies', 'card', 'evaluation', 'locate'],
  admin: ['admin', 'users'],
  contact: ['shared', 'inbox', 'shared-locate']
};
let pass = 0, fail = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 300) : '')); } };
(async () => {
  const srv = await H.start({ AI_TOKENS_PER_MINUTE: '900000' }); const browser = await H.chromium.launch(); let n = 0;
  const asRole = { owner: 'owner', admin: 'admin', contact: 'contact' };
  for (const mode of modes) {
    console.log('\n== ' + mode.toUpperCase() + ' ==');
    for (const role of Object.keys(ROLES)) {
      for (const pg of ROLES[role]) {
        if (only.length && !only.includes(pg)) continue;
        const c = await H.ctx(browser, { ip: '10.12.' + (++n % 250) + '.' + (1 + (n >> 8)), viewport: { width: 1366, height: 768 } }); const p = await c.newPage(); const errs = [];
        p.on('pageerror', (e) => errs.push(e.message));
        try {
          await H.login(p, srv.base, asRole[role]);
          let healed = false;
          await p.route('**/api/**', (route) => {
            const u = new URL(route.request().url()).pathname;
            if (healed || /^\/api\/(bootstrap|auth\/|events|me$|config)/.test(u)) return route.continue();
            if (mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"simulated failure"}' });
            if (mode === 'hang') return; /* never answered */
            return route.continue();
          });
          const url = srv.base + '/app/' + pg + '.html';
          if (mode === 'offline') { await p.goto(url, { waitUntil: 'commit' }).catch(() => {}); await p.waitForSelector('body.shell-ready', { timeout: 15000 }).catch(() => {}); await c.setOffline(true); await p.reload({ waitUntil: 'commit' }).catch(() => {}); await p.waitForTimeout(6000); await c.setOffline(false); }
          else { await p.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {}); await p.waitForTimeout(mode === 'hang' ? 24000 : 4000); }
          const st = await p.evaluate(() => {
            const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05 && !el.closest('[hidden]'); };
            const skel = Array.from(document.querySelectorAll('.skel, .loading, [aria-busy=true]')).filter(vis).length;
            const txt = (document.body.innerText || '').toLowerCase();
            const retry = Array.from(document.querySelectorAll('button, a')).some((b) => /try again|retry|reload|refresh/i.test(b.textContent || '') && vis(b));
            const said = /couldn.t|could not|didn.t|not (load|reach)|something went wrong|try again|offline|no connection|taking longer/.test(txt);
            const busyBtn = Array.from(document.querySelectorAll('button[disabled], button[aria-busy=true]')).filter(vis).length;
            const alert = !!document.querySelector('[role=alert], #nx-watch'); const mainEl = document.getElementById('view') || document.querySelector('main') || document.body, mainLen = (mainEl.innerText || '').replace(/\s+/g, ' ').trim().length, heads = mainEl.querySelectorAll('h1, h2, h3').length;
            return { skel, retry, said, busyBtn, alert, mainLen, heads, shell: document.body.classList.contains('shell-ready'), len: txt.length, url: location.pathname };
          });
          const empty = st.mainLen < 80 && !st.heads; /* a page with a title or some text is not blank; a blank box with nothing to act on is stuck */
          const stuck = (st.skel > 0 || empty) && !st.retry && !st.said && !st.alert;
          ok(!stuck && !errs.length, role + '/' + pg + ' (' + mode + '): ' + ((st.skel || empty) ? (empty ? 'BLANK, ' : '') + st.skel + ' skeleton(s), ' + (st.retry ? 'has Try again' : st.said ? 'says what happened' : st.alert ? 'panel' : 'NOTHING TO ACT ON') : 'content shown (' + st.mainLen + ' chars)') + (errs.length ? '; JS errors: ' + errs.join(' | ').slice(0, 120) : ''), Object.assign({}, st, { errs }));
          /* the way out works: once the server answers again, "Try again" fills the page in without a reload */
          if (mode === 'fail' && await p.locator('[data-retry]:visible').count()) {
            healed = true; const before = await p.locator('[data-retry]:visible').count(); await p.locator('[data-retry]:visible').first().click(); await p.waitForTimeout(3500);
            const left = await p.locator('[data-retry]:visible').count();
            ok(left < before, role + '/' + pg + ' (fail): "Try again" worked once the server answered, with no reload', { before, left });
          }
          if (process.argv.includes('--shots')) await p.screenshot({ path: '/tmp/apifail-' + mode + '-' + pg + '.png' });
        } catch (e) { ok(false, role + '/' + pg + ' (' + mode + '): crashed', String(e.message).slice(0, 200)); }
        await c.close();
      }
    }
  }
  await browser.close(); await srv.stop();
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + bad.join('\n - '));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
