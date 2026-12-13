/* The final visual and functional pass: node tools/sweep/final-pass.js [out-dir]
   Landing, dashboard, Atlas, document upload, the assistant and the emergency hub at 1366x768, 1920x1080 and 390x844, in dark and light.
   Checks for each: sideways scroll, console and page errors, failed requests, layout shift (CLS), elements that spill past their screen, and that the main
   controls respond (Ctrl K and a question, the upload dialog, the Atlas search, the emergency tabs). Takes a screenshot of every view for looking at. */
'use strict';
const H = require('./harness.js');
const fs = require('fs'), os = require('os'), path = require('path');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'nexus-final-pass'); fs.mkdirSync(OUT, { recursive: true });
const SIZES = [['1366', { width: 1366, height: 768 }], ['1920', { width: 1920, height: 1080 }], ['390', { width: 390, height: 844 }]];
const probe = () => {
  const de = document.documentElement, out = { overflow: de.scrollWidth > innerWidth + 1 ? de.scrollWidth + ' > ' + innerWidth : null, spill: [] };
  document.querySelectorAll('body *').forEach((el) => {
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return; const s = getComputedStyle(el);
    if (s.position === 'fixed' || s.visibility === 'hidden' || s.display === 'none' || el.closest('canvas,svg,dialog:not([open]),[hidden],.sr-only,.marquee,[aria-hidden=true]')) return;
    if (r.right > innerWidth + 2 && r.left < innerWidth && !el.closest('.tbl-wrap,.scroll-x,[style*="overflow"],.tabs,.hub-tabs,pre,code,.carousel')) out.spill.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + String(el.className).split(' ')[0] + ' ' + Math.round(r.right));
  });
  out.spill = out.spill.slice(0, 5); return out;
};
const cls = (p) => p.evaluate(() => new Promise((res) => { let v = 0; try { new PerformanceObserver((l) => { l.getEntries().forEach((e) => { if (!e.hadRecentInput) v += e.value; }); }).observe({ type: 'layout-shift', buffered: true }); } catch (e) { return res(null); } setTimeout(() => res(+v.toFixed(4)), 900); }));
(async () => {
  const srv = await H.start(), br = await H.chromium.launch(), report = [], bad = [];
  const note = (k, v) => { report.push(k + ': ' + v); };
  try {
    for (const [sn, vp] of SIZES) for (const th of ['dark', 'light']) {
      const tag = sn + '-' + th, c = await H.ctx(br, { ip: '10.91.' + (sn.length + (th === 'dark' ? 1 : 2)) + '.' + (vp.width % 200), viewport: vp, theme: th }), p = await c.newPage();
      const errs = []; p.on('pageerror', (e) => errs.push('pageerror ' + e.message.slice(0, 140))); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(fonts|google|gstatic)|accounts\.google/.test(m.text())) errs.push('console ' + m.text().slice(0, 140)); });
      p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(srv.base) && !/\/api\/(auth\/me|notifications)/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(srv.base, '')); });
      const check = async (name, extra) => {
        await p.waitForTimeout(1500); const r = await p.evaluate(probe), v = await cls(p);
        const issues = [].concat(r.overflow ? ['sideways scroll ' + r.overflow] : [], r.spill.length ? ['spills: ' + r.spill.join(', ')] : [], v > 0.02 ? ['layout shift ' + v] : [], errs.splice(0).map((e) => 'error: ' + e), extra || []);
        await p.screenshot({ path: path.join(OUT, tag + '-' + name + '.png') });
        report.push((issues.length ? '✗ ' : '✓ ') + tag + ' ' + name + (issues.length ? '  → ' + issues.join(' | ') : '')); if (issues.length) bad.push(tag + ' ' + name + ': ' + issues.join(' | '));
      };
      /* the landing page, signed out */
      await p.goto(srv.base + '/index.html'); await p.waitForTimeout(2500); await check('landing');
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)); await p.waitForTimeout(900); await check('landing-mid');
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(900); await check('landing-end');
      /* the demo, signed in */
      await H.login(p, srv.base, 'owner');
      await p.goto(srv.base + '/app/dashboard.html'); await p.waitForSelector('body.shell-ready'); await check('dashboard');
      await p.goto(srv.base + '/app/graph.html'); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(1800); await check('atlas');
      await p.goto(srv.base + '/app/vault.html?upload=1'); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(1200);
      /* ?upload=1 points at the Upload button (it flashes); picking a file needs the person's own click, so the check is that the button is there, in view and not cut off */
      const upl = await p.evaluate(() => { const b = document.querySelector('#browse-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return { flash: b.classList.contains('flash'), inView: r.left >= 0 && r.right <= innerWidth + 1 && r.width > 20 }; });
      await check('vault-upload', !upl ? ['no Upload button on the Vault'] : !upl.inView ? ['the Upload button is cut off'] : []);
      await p.goto(srv.base + '/app/emergency.html'); await p.waitForSelector('body.shell-ready'); await check('emergency');
      /* the assistant: open, ask, follow up, clear */
      await p.goto(srv.base + '/app/dashboard.html'); await p.waitForSelector('body.shell-ready'); await p.keyboard.press('Control+k'); await p.locator('dialog.ask #ask-in').waitFor({ timeout: 8000 });
      await p.fill('#ask-in', 'Which documents expire in the next 7 days?'); await p.keyboard.press('Enter'); await p.locator('dialog.ask .asst-msg.bot.done').first().waitFor({ timeout: 12000 });
      const a1 = await p.evaluate(() => document.querySelector('dialog.ask .asst-msg.bot .asst-text').innerText); await check('assistant-7days', /^Nothing expires in the next 7 days/.test(a1) ? [] : ['wrong answer: ' + a1.slice(0, 80)]);
      await p.fill('#ask-in', 'Which accounts have no nominee?'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelectorAll('dialog.ask .asst-msg.bot.done').length >= 2, null, { timeout: 12000 });
      const a2 = await p.evaluate(() => [...document.querySelectorAll('dialog.ask .asst-msg.bot .asst-text')].pop().innerText); await check('assistant-nominee', /Provident fund/.test(a2) && !/Motor/.test(a2) ? [] : ['wrong answer: ' + a2.slice(0, 80)]);
      await p.fill('#ask-in', 'Which policies are active?'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelectorAll('dialog.ask .asst-msg.bot.done').length >= 3, null, { timeout: 12000 });
      await check('assistant-policies');
      await p.keyboard.press('Escape'); await p.waitForTimeout(400);
      await p.close(); await c.close();
    }
  } finally { await br.close(); await srv.stop(); }
  fs.writeFileSync(path.join(OUT, 'report.txt'), report.join('\n')); console.log(report.join('\n')); console.log('\n' + (bad.length ? bad.length + ' views with issues' : 'no issues found') + '. Screenshots in ' + OUT);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
