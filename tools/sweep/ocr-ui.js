/* Browser check for reading uploaded files on this computer: the status steps on the upload screen (Extracting PDF text, Scanning document, Analysing document,
   Ready for review, Manual review required), the message when Tesseract or Poppler is missing, filling in by hand, Cancel, rapid choices, two tabs, no internet and
   "Try again"; and that Settings has no Google OCR switch. Real NEXUS servers on throwaway data folders and Chromium at three sizes. A stand-in "slow Tesseract"
   script makes the in-between steps long enough to see (Linux/macOS only). Nothing here contacts any outside service.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/ocr-ui.js [--quick] */
'use strict';
const H = require('./harness'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { execFileSync } = require('child_process');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-req-')); process.env.DATA_DIR = scratch; process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } }); /* loading the server modules makes a data folder: keep it out of the project */
const quick = process.argv.includes('--quick'), FIX = path.join(__dirname, '..', '..', 'tests', 'fixtures'), SHOTS = '/tmp/ocr-shots';
fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0, skipN = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 260) : '')); } };
const sec = (t) => console.log('\n' + t);
let uniq = 0; const copyOf = (name) => { const b = fs.readFileSync(path.join(FIX, name)), ext = path.extname(name), p = path.join(os.tmpdir(), 'ocrui-' + process.pid + '-' + (++uniq) + ext); fs.writeFileSync(p, Buffer.concat([b, ext === '.pdf' ? Buffer.from('\n%' + uniq) : Buffer.from('#' + uniq)])); return p; };
const which = (n) => { try { return execFileSync('sh', ['-c', 'command -v ' + n], { encoding: 'utf8' }).trim() || null; } catch (e) { return null; } };

(async () => {
  const have = await require('../../server/ocr').available(), local = have.tesseract && have.pdftoppm && have.pdftotext;
  if (!local) { console.log('Skipped: Tesseract / Poppler are not installed here, so the reading screens cannot be checked.'); process.exit(0); }
  const sleepBin = ['/bin/sleep', '/usr/bin/sleep'].find((p) => fs.existsSync(p)), canFake = process.platform !== 'win32' && !!sleepBin && fs.existsSync('/bin/sh');
  const bins = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-fakebin-')), calls = path.join(bins, 'calls.log'), empty = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-nopath-'));
  process.on('exit', () => { try { fs.rmSync(bins, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true }); } catch (e) { /* gone */ } });
  if (canFake) {
    ['pdftotext', 'pdftoppm', 'pdfinfo'].forEach((n) => { const p = which(n); if (p) fs.symlinkSync(p, path.join(bins, n)); });
    fs.writeFileSync(path.join(bins, 'tesseract'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "tesseract 5.fake"; exit 0; fi\necho start >> "' + calls + '"\n' + sleepBin + ' ${FAKE_SLEEP:-0}\necho end >> "' + calls + '"\n' +
      'echo "STAND IN READER SAYS THIS LINE HAS ENOUGH LETTERS TO COUNT AS A READING"\n', { mode: 0o755 });
  }
  const count = (w) => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l === w).length : 0);
  const S = await H.start({});                                         /* the real programs */
  const SL = canFake ? await H.start({ PATH: bins, FAKE_SLEEP: '2' }) : null;   /* a slow Tesseract, so the steps can be seen */
  const SN = await H.start({ PATH: empty });                           /* Tesseract and Poppler missing */
  const browser = await H.chromium.launch(); let n = 0;
  const open = async (srv, o) => { const c = await H.ctx(browser, Object.assign({ ip: '10.9.' + (++n) + '.1' }, o)); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); }); await H.login(p, srv.base, 'owner'); return { c, p, errs }; };
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const openUpload = async (p, srv) => { await p.goto(srv.base + '/app/vault.html'); await p.waitForSelector('#browse-btn'); await p.click('#browse-btn'); await p.waitForSelector('dialog .up-drop'); };
  /* every message the upload screen shows is recorded, with the style it had, so a step that is on screen for a moment is still seen */
  const watch = (p) => p.evaluate(() => { window.__m = []; window.__f = []; const add = () => { const fm = document.querySelector('dialog .up-fmeta'); if (fm && fm.textContent && window.__f[window.__f.length - 1] !== fm.textContent) window.__f.push(fm.textContent); const m = document.querySelector('dialog .up-msg'); if (m) { const t = m.textContent + (m.classList.contains('warn') ? ' [warn]' : m.classList.contains('ok') ? ' [ok]' : ''); if (window.__m[window.__m.length - 1] !== t) window.__m.push(t); } }; window.__mo && window.__mo.disconnect(); window.__mo = new MutationObserver(add); window.__mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] }); });
  const msgs = (p) => p.evaluate(() => window.__m.slice()), metas = (p) => p.evaluate(() => window.__f.slice());
  const give = async (p, file) => { await watch(p); await p.setInputFiles('dialog input[type=file]', file); await p.waitForSelector('dialog .up-fmeta, dialog .up-err', { timeout: 10000 }); };
  const review = async (p) => { await p.waitForSelector('dialog .up-how, dialog .up-err', { timeout: 40000 }); };
  const how = async (p) => (await p.locator('dialog .up-how').count()) ? (await p.locator('dialog .up-how').innerText()).replace(/\s+/g, ' ') : '';
  const close = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); };
  const inOrder = (got, want) => { let i = 0; got.forEach((g) => { if (i < want.length && g.indexOf(want[i]) === 0) i++; }); return i === want.length; };
  const sizes = quick ? [{ w: 1366, h: 768 }] : [{ w: 1366, h: 768 }, { w: 1920, h: 1080 }, { w: 390, h: 844 }];

  for (const sz of sizes) {
    const theme = sz.w === 390 ? 'dark' : 'light', tag = sz.w + 'x' + sz.h;
    sec('Settings, ' + tag + ' (' + theme + ')');
    {
      const { p, errs, c } = await open(S, { viewport: { width: sz.w, height: sz.h }, theme });
      await p.goto(S.base + '/app/settings.html#privacy'); await p.waitForSelector('.srow'); await p.waitForTimeout(900);
      const text = await p.evaluate(() => document.body.innerText);
      const gone = new RegExp(['Cloud ' + 'Vis' + 'ion', 'Use Google', 'Google OCR'].join('|'), 'i');
      ok(await p.locator('#ocr' + 'Google').count() === 0 && !gone.test(text), 'Settings has no Google OCR switch and no mention of it');
      ok(await p.locator('.srow').count() >= 6, 'the other settings are all still there', await p.locator('.srow').count());
      ok(await overflow(p) <= 1, 'no sideways scroll', await overflow(p));
      await p.screenshot({ path: SHOTS + '/settings-' + tag + '.png' }); ok(!errs.length, 'no page errors', errs); c.close();
    }

    sec('Upload screen, ' + tag + ': real programs');
    const A = await open(S, { viewport: { width: sz.w, height: sz.h }, theme }); let p = A.p;
    await openUpload(p, S); await give(p, copyOf('scan.png'));
    ok(/Read on this server/.test(await p.locator('dialog .up-fmeta').innerText()), 'before reading it says "Read on this server"', await p.locator('dialog .up-fmeta').innerText());
    await review(p); let m = await msgs(p), t = await how(p);
    ok(inOrder(m, ['Scanning document', 'Analysing document', 'Ready for review']), 'a picture shows: Scanning document → Analysing document → Ready for review', m);
    ok(m[m.length - 1] === 'Ready for review [ok]', 'and ends on "Ready for review" in the success style', m);
    ok(/Local OCR – Tesseract/.test(t), 'the review says "Local OCR – Tesseract"', t); await p.waitForTimeout(1300); await p.screenshot({ path: SHOTS + '/upload-local-' + tag + '.png' });
    ok(await overflow(p) <= 1, 'no sideways scroll in the review', await overflow(p)); await close(p);
    await openUpload(p, S); await give(p, copyOf('text.pdf')); await review(p); m = await msgs(p);
    ok(inOrder(m, ['Extracting PDF text', 'Analysing document', 'Ready for review']), 'a text PDF shows: Extracting PDF text → Analysing document → Ready for review', m);
    ok(/Native PDF text extraction/.test(await how(p)), 'and says "Native PDF text extraction"', await how(p)); await close(p);
    await openUpload(p, S); await give(p, copyOf('blank.png')); await review(p); m = await msgs(p); const tb = await how(p);
    ok(m[m.length - 1] === 'Manual review required [warn]', 'a page with no text ends on "Manual review required" in a warning style', m);
    ok(/Manual review required/.test(tb) && /check every field/.test(tb) && await p.locator('dialog .up-how.warn').count() === 1, 'and the review tells the person to check each field', tb); await p.waitForTimeout(1300); await p.screenshot({ path: SHOTS + '/upload-manual-' + tag + '.png' });
    await p.fill('#up-title', 'Hand typed card'); await p.click('[data-approve]'); await p.waitForTimeout(2500);
    ok(await p.locator('dialog[open]').count() === 0 && await p.evaluate(() => fetch('/api/bootstrap', { headers: { 'X-Requested-With': 'nexus' } }).then((r) => r.json()).then((b) => b.ws.nodes.some((x) => x.label === 'Hand typed card'))), 'it can be filled in by hand and saved', await p.locator('dialog[open]').count());
    ok(!A.errs.length, 'no page errors', A.errs); await A.c.close();

    if (SL) {
      sec('The steps of a slow reading, ' + tag);
      const B = await open(SL, { viewport: { width: sz.w, height: sz.h }, theme }); p = B.p;
      await openUpload(p, SL); await give(p, copyOf('scan3.pdf')); await review(p); m = await msgs(p);
      ok(inOrder(m, ['Extracting PDF text', 'Scanning document', 'Analysing document', 'Ready for review']), 'a scanned PDF shows Extracting PDF text → Scanning document → Analysing document → Ready for review', m);
      ok(m.every((x) => x.trim()) && m.indexOf('Scanning document…') < m.indexOf('Analysing document…'), 'the steps never go backwards and none is empty', m);
      ok(/3 pages/.test(await p.locator('dialog .up-fmeta, dialog .up-how').allInnerTexts().then((a) => a.join(' '))) || /Local OCR/.test(await how(p)), 'the review shows the scan was read', await how(p)); await close(p);
      sec('Cancel, repeated clicks and two tabs, ' + tag);
      fs.writeFileSync(calls, ''); await openUpload(p, SL); await watch(p); await p.setInputFiles('dialog input[type=file]', copyOf('scan.png')); await p.waitForSelector('dialog [data-stop-scan]'); await p.waitForTimeout(900);
      await p.click('dialog [data-stop-scan]'); await p.waitForSelector('dialog .up-drop', { timeout: 5000 }); await p.waitForTimeout(2800);
      ok(count('start') >= 1 && count('end') === 0, '"Cancel this file" stops the Tesseract that was running (it never finishes)', { starts: count('start'), ends: count('end') });
      await give(p, copyOf('scan.png')); await review(p); ok(/Local OCR/.test(await how(p)), 'the next file reads normally straight after a cancel', await how(p)); await close(p);
      fs.writeFileSync(calls, ''); const same = copyOf('scan.png');
      await openUpload(p, SL); await p.setInputFiles('dialog input[type=file]', same); await p.waitForTimeout(150); await p.setInputFiles('dialog input[type=file]', same).catch(() => {}); await p.waitForTimeout(150); await p.setInputFiles('dialog input[type=file]', same).catch(() => {});
      await review(p); ok(/Local OCR/.test(await how(p)), 'choosing the same file three times quickly still ends in one normal review', await how(p)); await p.waitForTimeout(2300);
      ok(count('end') >= 1 && count('end') <= count('start'), 'and no reading is left running behind it', { starts: count('start'), ends: count('end') }); await close(p);
      fs.writeFileSync(calls, ''); const two = copyOf('scan.png'); const C = await open(SL, { viewport: { width: sz.w, height: sz.h }, theme, ip: '10.9.201.1' });
      await openUpload(p, SL); await openUpload(C.p, SL); await Promise.all([p.setInputFiles('dialog input[type=file]', two), C.p.setInputFiles('dialog input[type=file]', two)]);
      await Promise.all([review(p), review(C.p)]); ok(count('start') === 1, 'the same file opened in two tabs at once is read once', { starts: count('start') });
      ok(/Local OCR/.test(await how(p)) && /Local OCR/.test(await how(C.p)), 'both tabs show the result'); await close(p); await C.c.close();
      ok(!B.errs.length, 'no page errors', B.errs); await B.c.close();
    } else { skipN++; console.log('\nSkipped: the slow-reading steps need Linux or macOS.'); }

    sec('Tesseract and Poppler missing, ' + tag);
    const D = await open(SN, { viewport: { width: sz.w, height: sz.h }, theme }); p = D.p;
    await openUpload(p, SN); await give(p, copyOf('scan.png')); await review(p); m = await msgs(p); t = await p.locator('dialog .up-how').innerText();
    ok(m[m.length - 1] === 'Manual review required [warn]', 'a picture that cannot be read ends on "Manual review required"', m);
    ok(/Tesseract is not installed/.test(t) && /README/.test(t), 'the review says Tesseract is not installed and where to look', t); await p.waitForTimeout(1300); await p.screenshot({ path: SHOTS + '/upload-missing-' + tag + '.png' });
    await p.fill('#up-title', 'Typed by hand'); await p.click('[data-approve]'); await p.waitForTimeout(2300);
    ok(await p.locator('dialog[open]').count() === 0 && await p.evaluate(() => fetch('/api/bootstrap', { headers: { 'X-Requested-With': 'nexus' } }).then((r) => r.json()).then((b) => b.ws.nodes.some((x) => x.label === 'Typed by hand'))), 'the details can be typed in and saved');
    await openUpload(p, SN); await watch(p); await p.setInputFiles('dialog input[type=file]', copyOf('scan.png')); await p.waitForSelector('dialog .up-fmeta'); await review(p); const fm = await metas(p);
    ok(/Tesseract is not installed, so you will fill in the details by hand/.test(fm[0] || ''), 'once it is known, the screen says so before reading', fm); await close(p);
    await openUpload(p, SN); await give(p, copyOf('text.pdf')); await review(p); t = await p.locator('dialog .up-how').innerText(); ok(/Poppler is not installed/.test(t), 'a PDF says Poppler is not installed', t); await close(p);
    ok(!D.errs.length, 'no page errors', D.errs); await D.c.close();

    sec('No internet, ' + tag);
    const E = await open(S, { viewport: { width: sz.w, height: sz.h }, theme }); p = E.p;
    await openUpload(p, S); await p.context().setOffline(true); await p.setInputFiles('dialog input[type=file]', copyOf('scan.png'));
    await p.waitForSelector('dialog .up-err', { timeout: 30000 }); ok(await p.locator('dialog [data-again]').count() === 1, 'with no internet the upload stops with "Try again", not a spinner', await p.locator('dialog .up-err').innerText());
    await p.context().setOffline(false); await p.click('dialog [data-again]'); await review(p); ok(/Local OCR/.test(await how(p)), 'back online, "Try again" works', await how(p)); await close(p);
    ok(!E.errs.length, 'no page errors', E.errs); await E.c.close();
  }
  const logs = [S, SL, SN].filter(Boolean), bad2 = logs.flatMap((s) => s.log().split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)));
  ok(!bad2.length, 'the servers logged no errors', bad2.slice(0, 4));
  await browser.close(); for (const s of logs) await s.stop();
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (skipN ? ', ' + skipN + ' skipped' : '')); if (fail) console.log('Failed:\n - ' + bad.join('\n - '));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
