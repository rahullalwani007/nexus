/* Motion trace: does the sliding highlight and tab pill follow the prototype's curve, frame by frame?
   Signs in, then clicks through the real pages and records, on every animation frame of the new page, where the sidebar highlight and the
   tab pill are. Compares each sample with smoothstep(0, 0.4 s) for the highlight and smoothstep(0, 0.45 s) for the pill, and counts
   frame gaps (a 33 ms gap is one missed 60 Hz frame on the main thread; over 60 ms fails). Prints a table and exits 1 if a curve is off by more than 3 px or a frame is dropped.
   Usage: node tools/vdiff/motion.js */
const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', '..'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ss = (a, b, t) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-motion-')), port = 5400 + Math.floor(Math.random() * 400), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1' }); delete env.SMTP_HOST; delete env.GROQ_API_KEY;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT }); let log = ''; srv.stdout.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  const br = await chromium.launch(); let bad = 0;
  try {
    const c = await br.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': '10.9.9.9' } });
    await c.addInitScript(() => { try { localStorage.setItem('nx.theme', 'dark'); } catch (e) {}
      const rec = []; const t0 = performance.now(); let last = t0;
      (function tick(now) { const hl = document.querySelector('.nav-hl'), pl = document.querySelector('.hub-pill'); const m = (e) => e ? new DOMMatrix(getComputedStyle(e).transform).m42 : null, mx = (e) => e ? new DOMMatrix(getComputedStyle(e).transform).m41 : null;
        rec.push([now - t0, hl ? m(hl) : null, pl ? mx(pl) : null, pl ? pl.getBoundingClientRect().width : null, now - last]); last = now; if (now - t0 < 1400) requestAnimationFrame(tick); else { try { sessionStorage.setItem('nx.rec', JSON.stringify(rec)); } catch (e) {} } })(t0); });
    const p = await c.newPage(); await p.goto(base + '/login.html?demo=owner'); await p.waitForURL(/\/app\//); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(1500);
    async function hop(label, sel, expect) {
      const before = await p.evaluate(() => { const h = document.querySelector('.nav-hl'), pl = document.querySelector('.hub-pill'); const g = (e, k) => e ? new DOMMatrix(getComputedStyle(e).transform)[k] : null; return { hy: g(h, 'm42'), px: g(pl, 'm41'), pw: pl ? pl.getBoundingClientRect().width : null }; });
      await p.evaluate(() => sessionStorage.removeItem('nx.rec')); await Promise.all([p.waitForNavigation(), p.click(sel)]); await p.waitForSelector('body.shell-ready'); await p.waitForFunction(() => sessionStorage.getItem('nx.rec'), null, { timeout: 5000 }).catch(() => {});
      const rec = JSON.parse(await p.evaluate(() => sessionStorage.getItem('nx.rec')) || '[]'); const after = await p.evaluate(() => { const h = document.querySelector('.nav-hl'), pl = document.querySelector('.hub-pill'); const g = (e, k) => e ? new DOMMatrix(getComputedStyle(e).transform)[k] : null; return { hy: g(h, 'm42'), px: g(pl, 'm41') }; });
      const out = { label, hl: null, pill: null, frames: rec.length, worstGap: 0 };
      /* fit a series to smoothstep: the slide's start lies between the last sample at the old place and the first that moved, so try each millisecond of that gap */
      const fit = (idx, y0, y1, dur) => { const hs = rec.filter((r) => r[idx] != null), k = hs.findIndex((r) => Math.abs(r[idx] - y0) > 0.5); let best = 1e9; if (k > 0) for (let t0 = hs[k - 1][0] - 17; t0 <= hs[k][0]; t0 += 1) { let w = 0; hs.forEach((r) => { const t = (r[0] - t0) / 1000; if (t >= 0 && t <= dur + .05) w = Math.max(w, Math.abs(r[idx] - (y0 + (y1 - y0) * ss(0, dur, t)))); }); best = Math.min(best, w); } return { from: Math.round(y0), to: Math.round(y1), worstPx: +best.toFixed(1), moved: k > 0 }; };
      if (expect.hl) out.hl = fit(1, before.hy, after.hy, .4); if (expect.pill) out.pill = fit(2, before.px, after.px, .45);
      out.hitches = rec.filter((r, i) => i > 1 && r[4] > 20).map((r) => Math.round(r[0]) + 'ms:' + Math.round(r[4])); const gaps = rec.slice(2, Math.floor(rec.length * .6)).map((r) => r[4]); out.worstGap = Math.round(Math.max(0, ...gaps)); if (out.worstGap > 60 || [out.hl, out.pill].some((x) => x && (!x.moved || x.worstPx > 3))) bad++; return out; }
    const rows = [];
    rows.push(await hop('Dashboard → Vault (sidebar highlight)', '.nav-item[href$="vault.html"]', { hl: true }));
    rows.push(await hop('Vault → Atlas (sidebar highlight)', '.nav-item[href$="graph.html"]', { hl: true }));
    rows.push(await hop('Atlas → Emergency Hub (sidebar highlight)', '.nav-item[href$="emergency.html"]', { hl: true }));
    rows.push(await hop('Emergency tab → Scenario drills (tab pill)', '.hub-tab[href$="simulator.html"]', { pill: true }));
    for (const r of rows) console.log(JSON.stringify(r));
    console.log(bad ? 'MOTION: ' + bad + ' trace(s) off' : 'MOTION: all traces on the curve, no dropped frames'); process.exitCode = bad ? 1 : 0;
  } finally { await br.close(); srv.kill('SIGINT'); await sleep(300); try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) {} }
})().catch((e) => { console.error(e); process.exit(1); });
