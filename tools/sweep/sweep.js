/* The page sweep. Usage: node tools/sweep/sweep.js [out-dir] [roles,public]   (roles: owner,contact,contact2,doctor,admin; add "public" for the signed-out pages; contact2 is a contact trusted by two people with an emergency open for both)
   Phase 12 sweep: every page, as each role, desktop and phone, dark and light.
   Checks: overflow, console/page errors, failed requests, heading structure, accessible names, image alt, text contrast, tap targets, visible focus. */
const H = require('./harness.js');
const fs = require('fs'), os = require('os'), path = require('path'), OUT = process.argv[2] || path.join(os.tmpdir(), 'nexus-sweep'); fs.mkdirSync(OUT, { recursive: true });
const PAGES = {
  owner: ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'contacts', 'letters', 'links', 'card', 'policies', 'simulator', 'search', 'audit', 'settings', 'inbox', 'locate'],
  contact: ['shared', 'inbox', 'settings', 'shared-locate'],
  contact2: ['shared', 'shared-locate', 'inbox'], /* Karthik with two owners and an emergency open for both: the switcher with its amber dot, the Locate item, the one-line card and the Locate page */
  doctor: ['shared'],
  admin: ['admin', 'users', 'policies', 'audit', 'evaluation', 'settings']
};
const only = process.argv[3] ? process.argv[3].split(',') : null;
const PUBLIC = ['/index.html', '/login.html', '/register.html', '/forgot-password.html', '/about.html'];
const probe = () => {
  const out = { overflow: null, h1: 0, noName: [], noAlt: 0, contrast: [], small: [], title: document.title };
  const de = document.documentElement; out.overflow = de.scrollWidth > innerWidth + 1 ? de.scrollWidth + ' > ' + innerWidth : null;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none'; };
  out.h1 = [...document.querySelectorAll('h1')].filter(vis).length;
  const nm = (el) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') && [...el.getAttribute('aria-labelledby').split(/\s+/)].map((i) => (document.getElementById(i) || {}).textContent || '').join(' ') || el.getAttribute('title') || (el.labels && el.labels[0] && (el.labels[0].getAttribute('aria-label') || el.labels[0].textContent)) || el.textContent || (el.querySelector('img[alt]') || {}).alt || '').trim();
  const sel = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=switch],[role=tab],[role=menuitem]').forEach((el) => { if (!vis(el) && !(el.type === 'checkbox')) return; if (el.disabled && el.tagName !== 'INPUT') return; if (!nm(el) && el.getAttribute('aria-hidden') !== 'true') out.noName.push(sel(el)); });
  out.noAlt = [...document.querySelectorAll('img')].filter((i) => vis(i) && !i.hasAttribute('alt')).length;
  const mob = innerWidth < 700;
  if (mob) document.querySelectorAll('a[href],button,[role=button],[role=switch],input:not([type=hidden])').forEach((el) => { if (!vis(el)) return; if (el.closest('.switch') || el.type === 'checkbox' || el.type === 'radio' || el.classList.contains('ct-pick')) return; /* a People row's name button is stretched over its whole row */ const r = el.getBoundingClientRect(); if (r.width < 28 || r.height < 28) { if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') return; out.small.push(sel(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } });
  // contrast
  const P = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const a = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [a[0], a[1], a[2], a[3] == null ? 1 : a[3]]; };
  const over = (f, b) => { const a = f[3]; return [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1]; };
  const L = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const bg = (el) => { let stack = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none' && !/^linear-gradient\(.*rgba\(0, 0, 0, 0\)/.test(s.backgroundImage)) { stack.push('img'); break; } const c = P(s.backgroundColor); if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } } if (stack.includes('img')) return null; let base = [parseFloat(0), 0, 0, 1]; const bb = P(getComputedStyle(document.body).backgroundColor); base = bb && bb[3] > 0 ? bb : [255, 255, 255, 1]; for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base); return base; };
  const seen = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el || seen.has(el) || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue; seen.add(el);
    if (!vis(el)) continue; if (el.closest('[disabled],[aria-disabled=true],[aria-hidden=true],.sr-only,canvas,svg,.hub-tab,.mp')) continue; /* the open tab sits on a separate sliding pill, and the landing sentence is dim until you scroll it into light: neither can be judged at rest */
    const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.right < 0 || r.top > innerHeight * 6) continue;
    const s = getComputedStyle(el); let op = 1; for (let e = el; e; e = e.parentElement) op *= parseFloat(getComputedStyle(e).opacity); if (op < .1) continue;
    const b = bg(el); if (!b) continue; let f = P(s.color); if (!f) continue; f[3] *= op; const fc = over(f, b);
    const l1 = L(fc), l2 = L(b), cr = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05), fs = parseFloat(s.fontSize), big = fs >= 24 || (fs >= 18.66 && +s.fontWeight >= 700);
    if (cr < (big ? 3 : 4.5)) out.contrast.push(cr.toFixed(2) + ' ' + sel(el) + ' "' + n.nodeValue.trim().slice(0, 30) + '"');
  }
  return out;
};
/* two owners with an emergency open and location on, so a contact trusted by both has a switcher with a dot, a Locate item, a status card and a Locate page to look at */
async function twoOwners(base, br) {
  const H1 = { 'X-Requested-With': 'nexus', 'content-type': 'application/json' };
  const go = async (page, calls) => page.evaluate(async ([calls, h]) => { for (const [m, u, b] of calls) await fetch(u, { method: m, headers: h, body: JSON.stringify(b) }); }, [calls, H1]);
  const co = await H.ctx(br, { ip: '10.77.99.1' }), po = await co.newPage(); await H.login(po, base, 'owner');
  await go(po, [['PATCH', '/api/location/settings', { on: true }], ['POST', '/api/location', { lat: 12.9716, lng: 77.5946, why: 'checkin' }], ['POST', '/api/emergency/declare', { scenario: 'medical-crisis' }]]);
  const cp = await H.ctx(br, { ip: '10.77.99.2' }), pp = await cp.newPage(); await pp.goto(base + '/login.html');
  await go(pp, [['POST', '/api/auth/login', { email: 'priya@nexus.demo', password: 'Demo@1234' }], ['POST', '/api/emergency/declare', { scenario: 'medical-crisis' }]]);
  await co.close(); await cp.close();
}
const focusCheck = async (p) => {
  let bad = [], n = 0, seen = new Set();
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
  for (let i = 0; i < 24; i++) {
    await p.keyboard.press('Tab');
    const r = await p.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e), rc = e.getBoundingClientRect(); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none'); const par = e.closest('label,.switch,.srow,.ct-row'); const ps = par && getComputedStyle(par); const ring2 = ps && ((ps.outlineStyle !== 'none' && parseFloat(ps.outlineWidth) > 0) || ps.boxShadow !== 'none'); const sib = e.nextElementSibling && getComputedStyle(e.nextElementSibling).boxShadow !== 'none'; return { k: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/)[0] : ''), ring: !!(ring || ring2 || sib), vis: rc.width > 0 && rc.height > 0 && s.visibility !== 'hidden' }; });
    if (!r) continue; if (seen.has(r.k)) continue; seen.add(r.k); n++; if (!r.ring) bad.push(r.k); if (!r.vis) bad.push('hidden:' + r.k);
  }
  return { n, bad };
};
(async () => {
  const srv = await H.start(), br = await H.chromium.launch(), report = [];
  const variants = [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]], themes = ['dark', 'light'];
  try {
    if (only && only.includes('public')) {
      for (const [vn, vp] of variants) for (const th of themes) {
        const c = await H.ctx(br, { ip: '10.78.' + vn.length + '.' + (th === 'dark' ? 1 : 2), viewport: vp, theme: th }), p = await c.newPage();
        const errs = []; p.on('pageerror', (e) => errs.push('pageerror ' + e.message.slice(0, 120))); p.on('console', (m) => { if (m.type() === 'error') errs.push('console ' + m.text().slice(0, 140)); });
        for (const pg of PUBLIC) {
          errs.length = 0; await p.goto(srv.base + pg); await p.waitForTimeout(2600);
          const r = await p.evaluate(probe), f = vn === 'desktop' ? await focusCheck(p) : { n: 0, bad: [] };
          report.push({ role: 'public', vn, th, pg: pg.slice(1), errs: errs.slice(), r, f });
          await p.screenshot({ path: OUT + '/public-' + pg.slice(1, -5) + '-' + vn + '-' + th + '.png' });
        }
        await c.close();
      }
    }
    if (!only || only.includes('contact2')) await twoOwners(srv.base, br);
    for (const role of Object.keys(PAGES)) {
      if (only && !only.includes(role)) continue;
      for (const [vn, vp] of variants) for (const th of themes) {
        const c = await H.ctx(br, { ip: '10.77.' + (role.length * 7 + vn.length) + '.' + (th === 'dark' ? 1 : 2), viewport: vp, theme: th }), p = await c.newPage();
        const errs = []; p.on('pageerror', (e) => errs.push('pageerror ' + e.message.slice(0, 120))); p.on('console', (m) => { if (m.type() === 'error') errs.push('console ' + m.text().slice(0, 140)); });
        p.on('response', (r) => { if (r.status() >= 400 && !/\/api\/(auth\/me|notifications)/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(srv.base, '')); });
        await H.login(p, srv.base, role === 'contact2' ? 'contact' : role);
        for (const pg of PAGES[role]) {
          errs.length = 0;
          try { await p.goto(srv.base + '/app/' + pg + '.html'); await p.waitForSelector('body.shell-ready', { timeout: 12000 }); } catch (e) { report.push({ role, vn, th, pg, fail: 'load ' + e.message.slice(0, 80) }); continue; }
          await p.waitForTimeout(2400);
          const r = await p.evaluate(probe); const f = vn === 'desktop' ? await focusCheck(p) : { n: 0, bad: [] };
          const th2 = await p.evaluate(() => document.documentElement.getAttribute('data-theme') || ''); 
          report.push({ role, vn, th, pg, theme: th2, errs: errs.slice(), r, f });
          if (['dashboard', 'vault', 'graph', 'contacts', 'emergency', 'settings', 'shared', 'shared-locate', 'admin', 'users', 'card', 'letters'].includes(pg) && (th === 'light' || vn === 'phone')) await p.screenshot({ path: OUT + '/' + role + '-' + pg + '-' + vn + '-' + th + '.png' });
        }
        await c.close();
      }
    }
    fs.writeFileSync(OUT + '/report.json', JSON.stringify(report));
    // summary
    const bad = report.filter((x) => x.fail || x.errs && x.errs.length || x.r && (x.r.overflow || x.r.h1 !== 1 || x.r.noName.length || x.r.noAlt || x.r.contrast.length || x.r.small.length) || x.f && x.f.bad.length);
    console.log('pages checked', report.length, 'with findings', bad.length);
    bad.forEach((x) => { const a = [x.role, x.vn, x.th, x.pg].join('/'); if (x.fail) return console.log(a, 'FAIL', x.fail);
      const l = []; if (x.errs.length) l.push('errs ' + JSON.stringify(x.errs.slice(0, 3))); if (x.r.overflow) l.push('overflow ' + x.r.overflow); if (x.r.h1 !== 1) l.push('h1=' + x.r.h1);
      if (x.r.noName.length) l.push('noName ' + JSON.stringify(x.r.noName.slice(0, 4))); if (x.r.noAlt) l.push('noAlt ' + x.r.noAlt); if (x.r.contrast.length) l.push('contrast(' + x.r.contrast.length + ') ' + JSON.stringify(x.r.contrast.slice(0, 4)));
      if (x.r.small.length) l.push('small(' + x.r.small.length + ') ' + JSON.stringify(x.r.small.slice(0, 4))); if (x.f.bad.length) l.push('focus ' + JSON.stringify(x.f.bad.slice(0, 4))); console.log(a, '|', l.join(' | ')); });
  } finally { await br.close(); await srv.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
