/* Smoothness check for a slow computer: node tools/sweep/vitals.js [out-dir] [cpu-slowdown=4]
   For the landing page and every owner page it loads the page with the CPU slowed down (a college PC is roughly 4x slower than this machine) and reports
   layout shift (CLS), long tasks, time until the app shell is ready, and, between pages in dark mode, whether any frame on the way is white (a flash).
   Frames come from the browser's own screencast and are measured with Python's PIL. Headless Chromium draws in software, so the numbers are pessimistic. */
const H = require('./harness.js');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'nexus-vitals'), SLOW = Number(process.argv[3] || 4); fs.mkdirSync(OUT, { recursive: true });

const OBSERVE = () => {
  window.__v = { cls: 0, shifts: [], long: 0, longMs: 0, fcp: 0, lcp: 0 };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) { window.__v.cls += e.value; window.__v.shifts.push({ v: +e.value.toFixed(4), t: Math.round(e.startTime), n: (e.sources || []).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).filter(Boolean).slice(0, 2).join(',') }); } })).observe({ type: 'layout-shift', buffered: true }); } catch (e) { /* not supported */ }
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__v.long++; window.__v.longMs += e.duration; })).observe({ type: 'longtask', buffered: true }); } catch (e) { /* not supported */ }
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.name === 'first-contentful-paint') window.__v.fcp = Math.round(e.startTime); })).observe({ type: 'paint', buffered: true }); } catch (e) { /* not supported */ }
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__v.lcp = Math.round(e.startTime); })).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) { /* not supported */ }
};
const lum = (dir) => JSON.parse(execFileSync('python3', ['-I', '-W', 'ignore', '-c', `
import sys, json, glob
from PIL import Image
out = []
for f in sorted(glob.glob(sys.argv[1] + '/*.jpg')):
    im = Image.open(f).convert('L').resize((48, 27))
    px = list(im.getdata()); out.append(round(sum(px) / len(px), 1))
print(json.dumps(out))`, dir]).toString());

(async () => {
  const srv = await H.start(), br = await H.chromium.launch(), rows = [];
  try {
    const c = await H.ctx(br, { ip: '10.13.0.1', theme: 'dark', viewport: { width: 1366, height: 768 } }), p = await c.newPage(), cdp = await c.newCDPSession(p);
    await p.addInitScript(OBSERVE);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    /* the public landing page */
    for (const [name, url] of [['landing', '/'], ['login', '/login.html']]) {
      await p.goto(srv.base + url, { waitUntil: 'load' }); await p.waitForTimeout(2500);
      const v = await p.evaluate(() => window.__v); rows.push({ page: name, cls: +v.cls.toFixed(4), long: v.long, longMs: Math.round(v.longMs), fcp: v.fcp, lcp: v.lcp, shifts: v.shifts.slice(0, 3) });
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await H.login(p, srv.base, 'owner'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    const pages = ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'contacts', 'letters', 'links', 'card', 'policies', 'simulator', 'audit', 'settings', 'inbox', 'locate'];
    for (const pg of pages) {
      const t0 = Date.now(); await p.goto(srv.base + '/app/' + pg + '.html', { waitUntil: 'load' }); await p.waitForSelector('body.shell-ready', { timeout: 20000 }); const ready = Date.now() - t0; await p.waitForTimeout(2200);
      const v = await p.evaluate(() => window.__v); rows.push({ page: pg, cls: +v.cls.toFixed(4), long: v.long, longMs: Math.round(v.longMs), fcp: v.fcp, lcp: v.lcp, ready, shifts: v.shifts.slice(0, 3) });
    }
    /* white flashes: click through the sidebar in dark mode and look at every frame */
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 2 });
    const flashes = [];
    for (const [from, to] of [['dashboard', 'vault'], ['vault', 'graph'], ['graph', 'emergency'], ['emergency', 'dashboard'], ['dashboard', 'calendar']]) {
      await p.goto(srv.base + '/app/' + from + '.html'); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(900);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-frames-')); let n = 0;
      cdp.on('Page.screencastFrame', (f) => { fs.writeFileSync(path.join(dir, String(++n).padStart(4, '0') + '.jpg'), Buffer.from(f.data, 'base64')); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 40, everyNthFrame: 1 });
      await p.click('.sidebar [data-nav="' + to + '"], .sidebar a[href$="' + to + '.html"]').catch(() => p.goto(srv.base + '/app/' + to + '.html')); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(700);
      await cdp.send('Page.stopScreencast'); cdp.removeAllListeners('Page.screencastFrame');
      const L = n ? lum(dir) : []; flashes.push({ move: from + ' → ' + to, frames: L.length, brightest: L.length ? Math.max.apply(null, L) : null, white: L.filter((x) => x > 170).length }); fs.rmSync(dir, { recursive: true, force: true });
    }
    console.log('CPU slowed ' + SLOW + 'x, 1366x768, dark');
    console.table(rows.map((r) => ({ page: r.page, CLS: r.cls, longTasks: r.long, longMs: r.longMs, FCP: r.fcp, LCP: r.lcp, shellReady: r.ready || '' })));
    rows.filter((r) => r.cls > 0).forEach((r) => console.log('shifts on ' + r.page + ':', JSON.stringify(r.shifts)));
    console.log('Frames on the way between pages (brightest frame mean 0-255; "white" counts frames above 170):'); console.table(flashes);
    fs.writeFileSync(path.join(OUT, 'vitals.json'), JSON.stringify({ rows, flashes }, null, 1));
  } finally { await br.close(); await srv.stop(); }
})();
