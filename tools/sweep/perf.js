/* Frame times on the busiest pages: idle, scrolling and (Atlas) dragging. Usage: node tools/sweep/perf.js [page,page]. Headless Chromium draws in software, so these numbers are pessimistic. */
const H = require('./harness.js');
const sampler = (ms) => new Promise((res) => { const t = []; let last = performance.now(), end = last + ms; let lt = 0; try { new PerformanceObserver((l) => { lt += l.getEntries().filter((e) => e.duration > 50).length; }).observe({ entryTypes: ['longtask'] }); } catch (e) {} const f = (ts) => { t.push(ts - last); last = ts; if (ts < end) requestAnimationFrame(f); else { t.shift(); t.sort((a, b) => a - b); res({ n: t.length, p50: +t[Math.floor(t.length / 2)].toFixed(1), p95: +t[Math.floor(t.length * .95)].toFixed(1), max: +t[t.length - 1].toFixed(1), over33: t.filter((x) => x > 33.4).length, long: lt }); } }; requestAnimationFrame(f); });
(async () => {
  const srv = await H.start(), br = await H.chromium.launch();
  try {
    for (const th of ['dark', 'light']) {
      const c = await H.ctx(br, { ip: '10.12.4.' + (th === 'dark' ? 1 : 2), theme: th }), p = await c.newPage(); await H.login(p, srv.base, 'owner');
      for (const pg of (process.argv[2] ? process.argv[2].split(',') : ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'contacts', 'policies', 'audit', 'settings', 'locate'])) {
        await p.goto(srv.base + '/app/' + pg + '.html'); await p.waitForSelector('body.shell-ready'); await p.waitForTimeout(2800);
        const idle = await p.evaluate(sampler, 1500);
        await p.mouse.move(700, 500);
        const sc = p.evaluate(sampler, 1800); for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 260 * (i < 6 ? 1 : -1)); await p.waitForTimeout(110); } const scr = await sc;
        let drag = null;
        if (pg === 'graph') { const d = p.evaluate(sampler, 2200); await p.mouse.move(760, 560); await p.mouse.down(); for (let i = 0; i < 40; i++) { await p.mouse.move(760 + Math.sin(i / 4) * 160, 560 + Math.cos(i / 4) * 120); await p.waitForTimeout(40); } await p.mouse.up(); drag = await d; }
        console.log(th.padEnd(5), pg.padEnd(10), 'idle', JSON.stringify(idle), 'scroll', JSON.stringify(scr), drag ? 'drag ' + JSON.stringify(drag) : '');
      }
      await c.close();
    }
  } finally { await br.close(); await srv.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
