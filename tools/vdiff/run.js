/* Keyframe diff harness, step 1 and 2.
   Pulls the video frame for every keyframe (ffmpeg) and captures the real app in the same state (Playwright on a throwaway data
   folder, never data/nexus.db), at 1440x900, dark theme, device scale 1 — the size the video was rendered at.
   Usage:  node tools/vdiff/run.js [id ...]        then   python3 tools/vdiff/diff.py
   Env:    VIDEO (default /home/claude/nexus-prototype-v3/reference.mp4)   OUT (default tools/vdiff/out)   THEME (dark|light) */
const { spawn, spawnSync } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', '..'), OUT = process.env.OUT || path.join(__dirname, 'out'), VIDEO = process.env.VIDEO || '/home/claude/nexus-prototype-v3/reference.mp4';
const KF = JSON.parse(fs.readFileSync(path.join(__dirname, 'keyframes.json'), 'utf8')), want = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function start() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-vdiff-')), port = 4900 + Math.floor(Math.random() * 500), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1' });
  delete env.SMTP_HOST; delete env.GROQ_API_KEY;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT }); let log = '';
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) throw new Error('server did not start: ' + log);
  return { base, stop: async () => { srv.kill('SIGINT'); await sleep(300); try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* temp */ } } };
}
/* states that are not a page's settled frame: the app is driven there the way a person would */
const ACTS = {
  'vault-list': async (p) => { await p.click('#v-list'); await p.mouse.move(1430, 890); await p.waitForTimeout(2200); await p.evaluate(() => localStorage.removeItem('nx.vaultView')); }, /* the view is remembered: put it back for the next frame */
  'vault-drawer': async (p) => {
    await p.evaluate(() => { const c = Array.prototype.find.call(document.querySelectorAll('.doc-card'), (e) => /Passport/.test(e.textContent)); c.querySelector('.dc-main').click(); });
    await p.waitForSelector('dialog.vw[open] .vw-sheet img', { timeout: 8000 }); await p.waitForTimeout(900); await p.fill('.vd-find input', 'expiry'); await p.mouse.move(100, 880); await p.waitForTimeout(2200);
  },
  'vault-scan': async (p) => { await p.click('#browse-btn'); await p.waitForSelector('dialog.up .up-drop'); await p.setInputFiles('dialog.up input[type=file]', path.join(__dirname, 'fixtures', 'Travel insurance.png')); await p.waitForSelector('.up-scan'); await p.mouse.move(100, 880); await p.waitForTimeout(450); },
  'emergency-active': async (p) => { /* declare a medical crisis the way a person would, then tick the first four steps */
    await p.click('.eh-sc[data-k="medical-crisis"]'); await p.click('#declare'); await p.waitForSelector('dialog[open] .btn.signal'); await p.click('dialog[open] .btn.signal'); await p.waitForSelector('.eh-banner');
    await p.waitForTimeout(1500); for (let i = 0; i < 4; i++) { await p.locator('.eh-ck').nth(i).click(); await p.waitForTimeout(260); } await p.mouse.move(1430, 890); await p.waitForTimeout(1600);
  },
  'emergency-resolved': async (p) => { /* the emergency from before is still open: tick the rest and resolve it */
    await p.waitForSelector('.eh-banner'); const n = await p.locator('.eh-ck input:not(:checked)').count(); for (let i = 0; i < n; i++) { await p.locator('.eh-ck input:not(:checked)').first().locator('..').click(); await p.waitForTimeout(260); }
    await p.waitForSelector('#resolve.show', { timeout: 6000 }); await p.click('#resolve'); await p.waitForSelector('dialog[open] [data-act="1"]'); await p.click('dialog[open] [data-act="1"]'); await p.waitForSelector('.eh-banner.is-closed'); await p.mouse.move(1430, 890); await p.waitForTimeout(1800);
  },
  'drills-off': async (p) => { await p.click('label[for="sd-t-lock"]'); await p.mouse.move(1430, 890); await p.waitForTimeout(1800); },
  'card-linked': async (p) => { await p.evaluate(() => NX.crisis.create({ hours: 24, opens: 2 })); await p.reload(); await p.waitForSelector('body.shell-ready'); await p.waitForSelector('.cd-qr svg'); await p.mouse.move(1430, 890); await p.waitForTimeout(1600); },
  'atlas-zoom': async (p) => { await p.evaluate(() => { const g = document.getElementById('gcanvas').__graph, me = g.nodes.filter((n) => n.type === 'person')[0]; g.flyTo({ k: g.k0 * 1.9, wx: me.x, wy: me.y, sx: g.w * 0.4, sy: g.h * 0.53 }, 100); }); await p.mouse.move(670, 478); await p.waitForTimeout(900); },
  'atlas-health': async (p) => { await p.evaluate(() => document.getElementById('gcanvas').__graph.select('d_health')); await p.mouse.move(700, 640); await p.waitForTimeout(2300); },
  'atlas-phone': async (p) => { await p.evaluate(() => document.getElementById('gcanvas').__graph.select('a_phone')); await p.mouse.move(705, 665); await p.waitForTimeout(2300); },
  'atlas-type': async (p) => { await p.keyboard.press('Control+k'); await p.waitForSelector('dialog.ask[open] #ask-in'); await p.waitForTimeout(700); await p.keyboard.type('When does my health insurance renew, and ', { delay: 4 }); await p.mouse.move(1000, 430); await p.waitForTimeout(700); },
  'atlas-ask': async (p) => { await p.keyboard.press('Control+k'); await p.waitForSelector('dialog.ask[open] #ask-in'); await p.waitForTimeout(500); await p.keyboard.type('When does my health insurance renew, and who is the nominee?', { delay: 2 }); await p.keyboard.press('Enter'); await p.waitForSelector('.asst-msg.bot .asst-text', { timeout: 10000 }); await p.mouse.move(495, 358); await p.waitForTimeout(1700); },
  'links-created': async (p) => { await p.locator('#lk-pc').check({ force: true }); await p.click('#lk-go'); await p.waitForSelector('.lk-res'); await p.waitForTimeout(1900); await p.mouse.move(945, 600); await p.waitForTimeout(600); },
  'contacts-reached': async (p) => { await p.click('.ct-row.on [data-act="test"]'); await p.waitForSelector('.ct-row.on .st.w:has-text("Reached")', { timeout: 8000 }); await p.mouse.move(1228, 262); await p.waitForTimeout(900); },
  'letters-preview': async (p) => { await p.locator('.lt-item', { hasText: 'My wishes about treatment' }).click(); await p.click('[data-lt="preview"]'); await p.waitForSelector('#lt-ev.go'); await p.mouse.move(900, 640); await p.waitForTimeout(3600); },
  'doc-emergency': async (p, x) => { /* Ananya declares a medical crisis (her own page), then the doctor's page is opened again: the banner, the sealed letter */
    const o = await x.sess('owner'); await o.goto(x.base + '/app/emergency.html'); await o.waitForSelector('body.shell-ready'); await o.waitForSelector('.eh-sc[data-k="medical-crisis"], .eh-banner', { timeout: 10000 });
    if (!(await o.locator('.eh-banner:not(.is-closed)').count())) { await o.click('.eh-sc[data-k="medical-crisis"]'); await o.click('#declare'); await o.waitForSelector('dialog[open] .btn.signal'); await o.click('dialog[open] .btn.signal'); await o.waitForSelector('.eh-banner:not(.is-closed)'); }
    await p.goto(x.base + '/app/shared.html'); await p.waitForSelector('body.shell-ready'); await p.waitForSelector('.sx-bn'); await p.mouse.move(1430, 890); await p.waitForTimeout(2600);
  },
  'doc-open': async (p) => { await p.waitForSelector('.ev-btn'); await p.locator('.ev-btn').click(); await p.mouse.move(1430, 890); await p.waitForTimeout(4600); },
  'admin-off': async (p) => { await p.click('label[for="outage"]'); await p.mouse.move(1130, 640); await p.waitForTimeout(1600); },
  /* the landing, drawn with its own clock held at the film's second and scrolled to where the film was (keyframes.json carries both) */
  'landing': async (p, x) => {
    await p.evaluate(([T, y]) => { window.__freeze(T * 1000); window.scrollTo(0, y); window.dispatchEvent(new Event('scroll')); }, [x.f.t, x.f.y]);
    await p.waitForTimeout(260); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  },
  /* the sign-in the way the film shows it: the demo account's email and a password typed in, Google switched on, the pointer over the first person */
  'login-film': async (p) => {
    await p.waitForSelector('#demo-grid .demo-btn'); await p.fill('#email', 'ananya@nexus.demo'); await p.fill('#pw', 'Nexus-demo-1');
    await p.addStyleTag({ content: '.g-slot .fine{display:none!important}.g-slot .btn[disabled]{opacity:1!important}' }); /* the film has Google connected; this server has no Google client id */
    await p.locator('#email').blur(); await p.locator('#pw').blur(); await p.mouse.move(724, 560); await p.waitForTimeout(500);
  },
  'vault-review': async (p) => { await p.click('#browse-btn'); await p.waitForSelector('dialog.up .up-drop'); await p.setInputFiles('dialog.up input[type=file]', path.join(__dirname, 'fixtures', 'Travel insurance.png')); await p.waitForSelector('.up-s2:not([hidden]) .up-r', { timeout: 20000 }); await p.mouse.move(100, 880); await p.waitForTimeout(2600); }
};
(async () => {
  fs.mkdirSync(path.join(OUT, 'ref'), { recursive: true }); fs.mkdirSync(path.join(OUT, 'cur'), { recursive: true });
  const frames = KF.frames.filter((f) => !want.length || want.includes(f.id));
  for (const f of frames) { /* input seeking: accurate to the frame when ffmpeg decodes (it does, for a single still), and fast */
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(f.t), '-i', VIDEO, '-frames:v', '1', path.join(OUT, 'ref', f.id + '.png')]);
    if (r.status) throw new Error('ffmpeg failed for ' + f.id + ': ' + r.stderr);
  }
  const srv = await start(), br = await chromium.launch(), theme = process.env.THEME || 'dark';
  try {
    const sessions = {}, ipOf = { owner: 1, contact: 2, doctor: 3, admin: 4 };
    const sess = async (role) => { /* one signed-in page per role, made when first needed (an act may need another role's page, the way a second person would act) */
      if (!sessions[role]) {
        const c = await br.newContext({ viewport: { width: KF.viewport[0], height: KF.viewport[1] }, deviceScaleFactor: 1, extraHTTPHeaders: { 'X-Forwarded-For': '10.7.' + (ipOf[role] || role.length) + '.1' } });
        await c.addInitScript((t) => { try { if (!localStorage.getItem('nx.theme')) localStorage.setItem('nx.theme', t); } catch (e) { /* none */ } }, theme);
        const p = await c.newPage(); await p.goto(srv.base + '/login.html?demo=' + role); await p.waitForURL(/\/app\//, { timeout: 15000 }); sessions[role] = p;
      }
      return sessions[role];
    };
    for (const f of frames) {
      if (f.public) { /* nobody signed in; a fresh browser for every frame so the landing's clock starts at zero */
        const c = await br.newContext({ viewport: { width: KF.viewport[0], height: KF.viewport[1] }, deviceScaleFactor: 1, extraHTTPHeaders: { 'X-Forwarded-For': '10.7.9.' + (1 + frames.indexOf(f)) } });
        await c.addInitScript((t) => { try { if (!localStorage.getItem('nx.theme')) localStorage.setItem('nx.theme', t); } catch (e) { /* none */ } }, theme);
        await c.addInitScript(() => { const real = performance.now.bind(performance); let base = null, fix = null; performance.now = () => { if (fix !== null) return fix; if (base === null) base = real(); return real() - base; }; window.__freeze = (v) => { fix = v; }; });
        const p = await c.newPage(); await p.goto(srv.base + '/' + f.page); await p.waitForLoadState('load'); await p.waitForTimeout(700);
        if (f.act) await ACTS[f.act](p, { base: srv.base, sess, f });
        await p.screenshot({ path: path.join(OUT, 'cur', f.id + '.png') }); console.log('captured', f.id); await c.close(); continue;
      }
      await sess(f.role);
      const p = sessions[f.role]; await p.goto(srv.base + '/app/' + f.page); await p.waitForSelector('body.shell-ready', { timeout: 15000 });
      await p.waitForFunction(() => document.body.classList.contains('pg-ready') || !document.querySelector('.skel'), null, { timeout: 8000 }).catch(() => {});
      await p.mouse.move(1430, 890); await p.waitForTimeout(2600);
      if (f.act) await ACTS[f.act](p, { base: srv.base, sess }); /* past the entrance and the count-ups, like the video's third second */
      await p.addStyleTag({ content: '#toasts{display:none!important}' }); /* live reminder toasts are a real feature, but the video has none */
      await p.screenshot({ path: path.join(OUT, 'cur', f.id + '.png') }); console.log('captured', f.id);
    }
  } finally { await br.close(); await srv.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
