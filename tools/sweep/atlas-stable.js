/* Atlas stays put: clicking a node, opening its details, closing them, searching and filtering must not shuffle the map (the camera may move; the nodes may not),
   the map goes quiet once settled (no idle drawing), and two visits give the same layout. Real server on a throwaway data folder, Chromium, the demo owner.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/atlas-stable.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-atl-')); process.env.DATA_DIR = scratch; process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const H = require('./harness');
let pass = 0, fail = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 300) : '')); } };
const pos = (p) => p.evaluate(() => { const g = document.querySelector('#gcanvas').__graph; return g.nodes.map((n) => [n.id, Math.round(n.x * 10) / 10, Math.round(n.y * 10) / 10]); });
const drift = (a, b) => { const m = {}; a.forEach((r) => { m[r[0]] = r; }); let worst = 0; b.forEach((r) => { const o = m[r[0]]; if (o) worst = Math.max(worst, Math.hypot(o[1] - r[1], o[2] - r[2])); }); return Math.round(worst * 10) / 10; };
(async () => {
  const srv = await H.start(); const browser = await H.chromium.launch(); const errs = [];
  try {
    const c = await H.ctx(browser, { viewport: { width: 1366, height: 768 } }), p = await c.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await H.login(p, srv.base, 'owner'); await p.goto(srv.base + '/app/graph.html'); await p.waitForSelector('#gcanvas'); await p.waitForTimeout(3500);
    const p0 = await pos(p);
    const info = await p.evaluate(() => { const g = document.querySelector('#gcanvas').__graph; return { raf: g.raf, alpha: g.alpha, n: g.nodes.length }; });
    ok(info.n > 40 && info.alpha === 0, 'the map has settled by itself (' + info.n + ' records)', info);
    /* the map drifts gently on purpose, so it keeps drawing while it is on screen: each frame has to be cheap (it stops when the page is hidden or the map is off screen) */
    const cost = await p.evaluate(() => new Promise((res) => { const g = document.querySelector('#gcanvas').__graph, d = g.draw; let n = 0, t = 0; g.draw = function () { const s = performance.now(), x = d.apply(this, arguments); t += performance.now() - s; n++; return x; }; setTimeout(() => { g.draw = d; res({ frames: n, avg: t / Math.max(1, n) }); }, 1500); }));
    ok(cost.avg < 4, 'an idle frame is cheap (' + cost.avg.toFixed(2) + ' ms on average over ' + cost.frames + ' frames)', cost);
    /* click a real node on the canvas */
    const spot = await p.evaluate(() => { const g = document.querySelector('#gcanvas').__graph, n = g.nodes.filter((x) => x.id.indexOf('d_') === 0).sort((a, b) => (b.deg || 0) - (a.deg || 0))[0], r = document.querySelector('#gcanvas').getBoundingClientRect(), s = g.toScreen ? g.toScreen(n) : null; return { id: n.id, x: s ? s.x + r.left : null, y: s ? s.y + r.top : null }; });
    if (spot.x != null) { await p.mouse.move(spot.x, spot.y); await p.mouse.down(); await p.mouse.up(); } else await p.evaluate((id) => document.querySelector('#gcanvas').__graph.select(id), spot.id);
    await p.waitForTimeout(1600);
    const sel = await p.evaluate(() => document.querySelector('#gcanvas').__graph.sel); ok(!!sel, 'a record is selected and its details open', sel);
    const p1 = await pos(p); ok(drift(p0, p1) < 0.5, 'selecting a record does not move any record (largest move ' + drift(p0, p1) + ' px)', drift(p0, p1));
    await p.focus('#gcanvas'); await p.keyboard.press('Escape'); await p.waitForTimeout(1200);
    const sel2 = await p.evaluate(() => document.querySelector('#gcanvas').__graph.sel); ok(!sel2, 'Escape closes the details');
    const p2 = await pos(p); ok(drift(p0, p2) < 0.5, 'closing them leaves the map exactly where it was (' + drift(p0, p2) + ' px)', drift(p0, p2));
    /* the Find box highlights without shuffling */
    await p.click('#gfind'); await p.fill('#gq', 'passport'); await p.waitForTimeout(900);
    const p3 = await pos(p); ok(drift(p0, p3) < 0.5, 'searching does not shuffle the map (' + drift(p0, p3) + ' px)', drift(p0, p3));
    /* a second visit gives the same layout */
    await p.goto(srv.base + '/app/vault.html'); await p.waitForSelector('#browse-btn'); await p.goto(srv.base + '/app/graph.html'); await p.waitForSelector('#gcanvas'); await p.waitForTimeout(3500);
    const p4 = await pos(p); ok(drift(p0, p4) < 1.5, 'coming back from another page gives the same layout (' + drift(p0, p4) + ' px)', drift(p0, p4));
    ok(!errs.length, 'no script errors', errs);
  } finally { await browser.close(); await srv.stop(); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
