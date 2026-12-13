/* Looks for things that look broken at the edges, on every page, at several window sizes: a page that scrolls sideways, a box that scrolls sideways inside
   itself (often caused by a hidden tooltip wider than its box), text cut off at the left or right of the box it sits in, and tooltips that would run off the
   screen or be cut by their container. A real NEXUS server on a throwaway data folder and Chromium; the demo owner, contact and admin each visit their pages.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/overflow-scan.js [--quick]   (--quick: two window sizes) */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ovf-')); process.env.DATA_DIR = scratch; process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const H = require('./harness');
const quick = process.argv.includes('--quick');
/* the window sizes the pages are checked at. 1093x614 and 911x512 are what 1513x702 and 1366x768 become at browser zoom 125% and 150%; 1280x600 and 1913x1100 stand in for short and large screens. */
const SIZES = quick ? [[1513, 702], [390, 844]] : [[1513, 702], [1366, 768], [1536, 864], [1920, 1080], [1280, 600], [1024, 768], [1024, 700], [768, 900], [390, 844], [360, 800], [1093, 614], [911, 512]];
const OWNER = ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'contacts', 'letters', 'policies', 'settings', 'inbox', 'links', 'search', 'simulator', 'audit', 'locate', 'card'];
const CONTACT = ['shared', 'shared-locate', 'settings'], ADMIN = ['admin', 'users', 'evaluation', 'settings'];
const PUBLIC = ['index', 'about', 'login', 'register', 'forgot-password', '404'];

/* runs inside the page */
function inspect() {
  const out = [], vw = innerWidth, de = document.documentElement;
  const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden]') && cs.opacity !== '0'; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  if (de.scrollWidth > vw + 1) out.push('page scrolls sideways: ' + de.scrollWidth + ' > ' + vw);
  document.querySelectorAll('body *').forEach((e) => {
    const cs = getComputedStyle(e);
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && vis(e) && !e.matches('.scroll-x, .tbl-wrap, .hub-in, .adt, table, pre, code, .chips, [data-scroll-x]')) out.push('box scrolls sideways: ' + name(e) + ' ' + e.scrollWidth + ' > ' + e.clientWidth);
  });
  /* text cut at the edge of the box it is in */
  const clipOf = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const c = getComputedStyle(p); if (c.overflowX !== 'visible' && c.overflowX !== 'clip' || c.overflowX === 'clip') return p; } return null; };
  const seen = new Set();
  document.querySelectorAll('label, h1, h2, h3, h4, p, span, b, a, button, li, td, th, dt, dd, small').forEach((e) => {
    if (!vis(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)) return;
    if (getComputedStyle(e).textOverflow === 'ellipsis') return;
    const c = clipOf(e); if (!c || !vis(c) || c.matches('.tbl-wrap, .hub-in, .hero-in')) return; /* tab strips, wide tables and the landing picture are made to scroll or crop */
    const r = e.getBoundingClientRect(), cr = c.getBoundingClientRect(); if (cr.width < 40) return;
    if (r.left < cr.left - 2 || r.right > cr.right + 2) { const k = name(c) + '|' + name(e); if (!seen.has(k)) { seen.add(k); out.push('text cut at the edge: ' + name(e) + ' "' + e.textContent.trim().slice(0, 30) + '" in ' + name(c) + ' (' + Math.round(r.left - cr.left) + ', ' + Math.round(r.right - cr.right) + ')'); } }
  });
  return out;
}
/* tooltips: hover each one, read the box the browser would draw, check it stays on the screen and inside its scrolling container */
async function tips(page) {
  const out = [], n = await page.evaluate(() => document.querySelectorAll('[data-tip]').length);
  for (let i = 0; i < Math.min(n, 60); i++) {
    const ok = await page.evaluate((i) => { const e = document.querySelectorAll('[data-tip]')[i]; if (!e) return false; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); if (r.width <= 0 || r.height <= 0 || e.closest('[hidden]') || cs.visibility === 'hidden') return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return true; }, i);
    if (!ok) continue;
    const box = await page.locator('[data-tip]').nth(i).boundingBox().catch(() => null); if (!box) continue;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(220);
    const r = await page.evaluate((i) => {
      const e = document.querySelectorAll('[data-tip]')[i]; if (!e) return null; const p = getComputedStyle(e, '::after'), er = e.getBoundingClientRect();
      if (!p || p.content === 'none' || p.display === 'none') return null;
      const m = new DOMMatrix(p.transform === 'none' ? undefined : p.transform), w = parseFloat(p.width) + (p.boxSizing === 'border-box' ? 0 : parseFloat(p.paddingLeft) + parseFloat(p.paddingRight)), l = er.left + (parseFloat(p.left) || 0) + m.m41, rr = l + w;
      let clip = null; for (let q = e.parentElement; q && q !== document.body; q = q.parentElement) { const c = getComputedStyle(q); if (c.overflowX !== 'visible') { clip = q.getBoundingClientRect(); break; } }
      const lim = clip ? [Math.max(0, clip.left), Math.min(innerWidth, clip.right)] : [0, innerWidth];
      return { tip: e.getAttribute('data-tip').slice(0, 40), l: Math.round(l), r: Math.round(rr), lim: lim.map(Math.round), bad: l < lim[0] - 1 || rr > lim[1] + 1, name: e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).trim().split(/\s+/)[0] : '') };
    }, i);
    if (r && r.bad) out.push('tooltip runs outside: ' + r.name + ' "' + r.tip + '" ' + r.l + '–' + r.r + ' not inside ' + r.lim.join('–'));
  }
  return out;
}

(async () => {
  const S = await H.start({}), b = await H.chromium.launch(); let pages = 0; const found = {}; let ipn = 1;
  const add = (key, list) => { list.forEach((m) => { (found[m] = found[m] || new Set()).add(key); }); };
  async function visit(role, list, w, h, theme) {
    const c = await H.ctx(b, { ip: '10.40.' + (ipn++ % 250) + '.1', viewport: { width: w, height: h }, theme }), p = await c.newPage(), errs = []; p.on('pageerror', (e) => errs.push(String(e.message || e)));
    try {
      if (role === 'public') await p.goto(S.base + '/index.html'); else await H.login(p, S.base, role);
      for (const pg of list) {
        const url = S.base + (role === 'public' ? '/' + pg + '.html' : '/app/' + pg + '.html');
        await p.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {}); await p.waitForTimeout(role === 'public' ? 900 : 1700);
        if (!/\/app\/|\.html/.test(p.url())) continue;
        pages++; const key = role + ' ' + pg + ' ' + w + 'x' + h + ' ' + theme;
        add(key, await p.evaluate(inspect)); add(key, await tips(p));
      }
      add(role + ' ' + w + 'x' + h + ' ' + theme, errs.map((e) => 'script error: ' + e.slice(0, 120)));
    } catch (e) { add(role + ' ' + w + 'x' + h, ['could not scan: ' + String(e.message).slice(0, 120)]); }
    await c.close();
  }
  for (const [w, h] of SIZES) {
    for (const theme of (w === SIZES[0][0] ? ['dark', 'light'] : ['dark'])) {
      await visit('owner', OWNER, w, h, theme); await visit('contact', CONTACT, w, h, theme); await visit('admin', ADMIN, w, h, theme); await visit('public', PUBLIC, w, h, theme);
    }
    console.log('  done ' + w + '×' + h + ' (' + pages + ' pages so far)');
  }
  const msgs = Object.keys(found).sort();
  console.log('\n' + pages + ' pages looked at; ' + msgs.length + ' kinds of problem found');
  msgs.forEach((m) => console.log('  ✗ ' + m + '\n      on ' + [...found[m]].slice(0, 4).join(' | ') + (found[m].size > 4 ? ' … (+' + (found[m].size - 4) + ')' : '')));
  await b.close(); await S.stop(); process.exit(msgs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
