/* Tools for the sweep: start the real server on a throwaway data folder (never data/nexus.db) and drive it with Chromium. Needs Playwright installed. */
// Dev harness: starts the real NEXUS server on a throwaway data folder (never data/nexus.db) and drives it with Chromium.
const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function start(extra) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-dev-data-'));
  const port = 4100 + Math.floor(Math.random() * 800), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', ALLOW_TAMPER_DEMO: '1' }, extra || {});
  delete env.SMTP_HOST; if (!(extra && extra.GROQ_API_KEY)) delete env.GROQ_API_KEY;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) throw new Error('server did not start: ' + log);
  return { base, dataDir, log: () => log, stop: async () => { srv.kill('SIGINT'); await sleep(300); try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) {} } };
}
async function ctx(browser, o) {
  o = o || {};
  const c = await browser.newContext({ viewport: o.viewport || { width: 1440, height: 900 }, deviceScaleFactor: o.dpr || 1, extraHTTPHeaders: { 'X-Forwarded-For': o.ip || '10.1.1.1' }, reducedMotion: o.reducedMotion });
  await c.addInitScript((t) => { try { if (t && !localStorage.getItem('nx.theme')) localStorage.setItem('nx.theme', t); } catch (e) {} }, o.theme || null);
  return c;
}
async function login(page, base, role) {
  await page.goto(base + '/login.html?demo=' + (role || 'owner'));
  await page.waitForURL(/\/app\//, { timeout: 15000 });
  await page.waitForSelector('body.shell-ready', { timeout: 15000 });
}
module.exports = { start, ctx, login, chromium, sleep };
