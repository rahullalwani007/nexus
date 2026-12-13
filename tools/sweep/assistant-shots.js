/* Screenshots and timings of the assistant window: node tools/sweep/assistant-shots.js [outdir]
   Starts the real server on a throwaway folder with a local Groq stand-in, signs in as the demo owner and walks one conversation at three screen sizes, in dark and light. */
'use strict';
const { spawn } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..', '..'), OUT = process.argv[2] || '/tmp/shots';
const { chromium } = require('playwright'); const standin = require(ROOT + '/tests/groq-standin.js'); const E = require(ROOT + '/public/assets/js/engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const g = await standin.start(E), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-shots-')), port = 3600 + Math.floor(Math.random() * 90), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', ALLOW_DEMO: '1', GROQ_API_KEY: 'test-key', GROQ_BASE_URL: g.url, AI_TOKENS_PER_MINUTE: '1000000', AI_USER_DAILY_CALLS: '100000' });
  const srv = spawn(process.execPath, [ROOT + '/server/index.js'], { env, cwd: ROOT }); let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  const browser = await chromium.launch(); const errors = [];
  for (const [name, vp, theme] of [['1366-dark', { width: 1366, height: 768 }, 'dark'], ['1366-light', { width: 1366, height: 768 }, 'light'], ['1920-dark', { width: 1920, height: 1080 }, 'dark'], ['390-dark', { width: 390, height: 844 }, 'dark'], ['390-light', { width: 390, height: 844 }, 'light']]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, extraHTTPHeaders: { 'X-Forwarded-For': '10.7.0.' + Math.floor(Math.random() * 200) }, hasTouch: vp.width < 500 });
    await ctx.addInitScript((t) => { try { localStorage.setItem('nx.theme', t); localStorage.setItem('nx.presenter', '1'); } catch (e) {} }, theme);
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); return u.hostname === '127.0.0.1' ? r.continue() : /fonts/.test(u.hostname) ? r.fulfill({ contentType: 'text/css', body: '' }) : r.abort(); });
    const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(name + ' ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(name + ' console: ' + m.text()); });
    await p.goto(base + '/login.html'); await p.locator('#demo-grid button, #demo-grid a').nth(0).click(); await p.waitForURL(/\/app\/dashboard\.html/); await p.waitForFunction(() => window.NX && NX.ready); await p.waitForTimeout(1200);
    await p.keyboard.press('Control+k'); await p.locator('dialog.ask #ask-in').waitFor(); await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/${name}-1-open.png` });
    await p.fill('#ask-in', 'What is due soon?'); await p.keyboard.press('Enter');
    await p.locator('.asst-msg.bot .asst-text').first().waitFor({ timeout: 10000 }); await p.waitForTimeout(1400); await p.screenshot({ path: `${OUT}/${name}-2-answer.png` });
    await p.fill('#ask-in', 'Which one expires first?'); await p.keyboard.press('Enter'); await p.waitForTimeout(1600);
    await p.fill('#ask-in', 'What is the waiting period for pre-existing conditions in my health policy?'); await p.keyboard.press('Enter'); await p.waitForTimeout(1800); await p.screenshot({ path: `${OUT}/${name}-3-doc.png` });
    if (vp.width > 600) { await p.locator('.asst-ib[data-a=wide]').click(); await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}-4-wide.png` }); }
    await ctx.close();
  }
  await browser.close(); srv.kill('SIGINT'); await g.close();
  console.log('errors:', errors.length ? errors.join('\n') : 'none'); console.log('server errors:', log.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)).join('\n') || 'none'); process.exit(0);
})();
