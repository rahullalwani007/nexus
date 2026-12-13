/* Frame times with the CPU slowed 4x (about a college PC): the landing page, the Atlas, the assistant opening and typing, and the Emergency page.
   node tools/sweep/slowframes.js [slowdown=4]. Headless Chromium draws in software, so the numbers are pessimistic. */
const H = require('./harness.js');
const SLOW = Number(process.argv[2] || 4);
const sample = (ms) => new Promise((res) => { const t = []; let last = performance.now(); const end = last + ms; const f = (ts) => { t.push(ts - last); last = ts; if (ts < end) requestAnimationFrame(f); else { t.shift(); t.sort((a, b) => a - b); const q = (x) => +t[Math.min(t.length - 1, Math.floor(t.length * x))].toFixed(1); res({ n: t.length, p50: q(0.5), p95: q(0.95), max: +t[t.length - 1].toFixed(1), over50: t.filter((x) => x > 50).length }); } }; requestAnimationFrame(f); });
(async () => {
  const srv = await H.start(), br = await H.chromium.launch(), out = [];
  try {
    const c = await H.ctx(br, { ip: '10.14.0.1', theme: 'dark', viewport: { width: 1366, height: 768 } }), p = await c.newPage(), cdp = await c.newCDPSession(p);
    const run = async (name, setup, act, ms) => { await setup(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW }); const sp = p.evaluate(sample, ms || 2500); if (act) await act(); out.push(Object.assign({ scene: name }, await sp)); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); };
    await run('landing, top (globe running)', () => p.goto(srv.base + '/').then(() => p.waitForTimeout(1500)), null, 2500);
    await run('landing, scrolling to the end', () => p.goto(srv.base + '/').then(() => p.waitForTimeout(1500)), async () => { for (let i = 0; i < 14; i++) { await p.mouse.wheel(0, 600); await p.waitForTimeout(160); } }, 3200);
    await H.login(p, srv.base, 'owner');
    await run('dashboard, idle', () => p.goto(srv.base + '/app/dashboard.html').then(() => p.waitForSelector('body.shell-ready')).then(() => p.waitForTimeout(2500)), null, 2000);
    await run('Atlas, idle', () => p.goto(srv.base + '/app/graph.html').then(() => p.waitForSelector('body.shell-ready')).then(() => p.waitForTimeout(2500)), null, 2000);
    await run('Atlas, dragging', async () => { await p.mouse.move(700, 450); }, async () => { await p.mouse.down(); for (let i = 0; i < 40; i++) { await p.mouse.move(700 + i * 4, 450 + i * 2); await p.waitForTimeout(30); } await p.mouse.up(); }, 1800);
    await run('emergency, idle', () => p.goto(srv.base + '/app/emergency.html').then(() => p.waitForSelector('body.shell-ready')).then(() => p.waitForTimeout(2500)), null, 2000);
    await run('assistant opening', () => p.goto(srv.base + '/app/dashboard.html').then(() => p.waitForSelector('body.shell-ready')).then(() => p.waitForTimeout(2500)), async () => { await p.keyboard.press('Control+k'); await p.locator('dialog.ask .ask-item').first().click(); await p.waitForTimeout(900); }, 1500);
    await run('assistant answering (typing + reveal)', async () => { }, async () => { await p.fill('#ask-in', 'What is due soon?'); await p.keyboard.press('Enter'); await p.waitForTimeout(2800); }, 3000);
    console.log('CPU slowed ' + SLOW + 'x, 1366x768, dark'); console.table(out);
  } finally { await br.close(); await srv.stop(); }
})();
