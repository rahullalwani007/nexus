/* Browser check for the "Explain" buttons (Dashboard score, Atlas impact, Calendar, My Circle, Vault document) and for the links the assistant sends people through.
   Real server on a throwaway data folder, a local stand-in for Groq (NOT a model), Chromium at three sizes.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/explain-ui.js [--quick] */
'use strict';
const H = require('./harness'); const E = require('../../public/assets/js/engine.js'); const standin = require('../../tests/groq-standin');
const quick = process.argv.includes('--quick');
let pass = 0, fail = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 260) : '')); } };
const sec = (t) => console.log('\n' + t);
(async () => {
  const groq = await standin.start(E);
  const srv = await H.start({ GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url, AI_HELP_PER_MINUTE: '300', AI_TOKENS_PER_MINUTE: '900000', AI_USER_DAILY_CALLS: '500' });
  const browser = await H.chromium.launch(); let n = 0;
  const open = async (o) => { const c = await H.ctx(browser, Object.assign({ ip: '10.8.' + (++n) + '.1' }, o)); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/403|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); }); await H.login(p, srv.base, 'owner'); return { c, p, errs }; };
  const setCloud = (p, on) => p.evaluate((v) => NX.api.patch('/api/me', { prefs: { aiAsk: v, aiClassify: v } }), on);
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const script = (o) => groq.script.push({ content: JSON.stringify(o) });
  const sizes = quick ? [{ w: 1366, h: 768 }] : [{ w: 1366, h: 768 }, { w: 1920, h: 1080 }, { w: 390, h: 844 }];

  for (const sz of sizes) {
    sec('Explain buttons, ' + sz.w + 'x' + sz.h);
    const { c, p, errs } = await open({ viewport: { width: sz.w, height: sz.h }, theme: sz.w === 390 ? 'dark' : 'light' });
    const info = await p.evaluate(() => { const g = NX.data.graphData().nodes; const by = (re) => g.find((x) => re.test(x.label)); const miss = []; NX.score().cats.forEach((c) => c.items.forEach((i) => { if (!i.have) miss.push(i.id); })); return { phone: by(/smartphone/i).id, passport: by(/^passport$/i).id, miss: miss[0], score: NX.score().score, dl: g.filter((x) => x.type === 'deadline').map((x) => x.id) }; });

    /* ---- Dashboard: the score ---- */
    await setCloud(p, false); groq.requests.length = 0;
    await p.goto(srv.base + '/app/dashboard.html'); await p.waitForSelector('#explain'); await p.click('#explain'); await p.waitForSelector('#ax-score .ax-go');
    ok(/Explain my score$/.test((await p.locator('#ax-score .ax-go').innerText()).trim()), 'the score dialog has "Explain my score" (no "with AI" while Cloud AI is off)');
    await p.click('#ax-score .ax-go'); await p.waitForSelector('#ax-score .ax-badge');
    ok(/Plain explanation/.test(await p.locator('#ax-score .ax-badge').innerText()) && new RegExp('score is ' + info.score + ' out of 100').test(await p.locator('#ax-score .ax-sum').innerText()), 'off: a plain explanation with the real score', await p.locator('#ax-score .ax-sum').innerText());
    ok(await p.locator('#ax-score .ax-acts li').count() >= 1 && await p.locator('#ax-score .ax-gain').count() >= 1, 'off: it lists what would help most, with the points each adds');
    ok(groq.requests.length === 0, 'off: nothing was sent to Groq');
    ok(await overflow(p) <= 1, 'no sideways scroll', await overflow(p));
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await setCloud(p, true); await p.reload(); await p.waitForSelector('#explain');
    script({ summary: 'Your score is ' + info.score + ' out of 100. That is a solid base.', points: [], actions: [{ id: info.miss, why: 'It adds the most.' }] });
    await p.click('#explain'); await p.waitForSelector('#ax-score .ax-go');
    ok(/with AI/.test(await p.locator('#ax-score .ax-go').innerText()), 'on: the button says "with AI"');
    await p.click('#ax-score .ax-go'); await p.waitForSelector('#ax-score .ax-badge');
    ok(/Written with AI/.test(await p.locator('#ax-score .ax-badge').innerText()) && /solid base/.test(await p.locator('#ax-score .ax-sum').innerText()), 'on: the AI wording is shown and labelled', await p.locator('#ax-score').innerText());
    ok(groq.requests.length <= 1, 'on: at most one request (the same facts a second time come from the cache)', groq.requests.length); groq.script.length = 0;
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);

    /* ---- Atlas: explain impact ---- */
    await setCloud(p, false);
    await p.goto(srv.base + '/app/graph.html?focus=' + encodeURIComponent(info.phone)); await p.waitForSelector('#inspect .in-ai .ax-go', { timeout: 15000 });
    await p.click('#inspect .in-ai .ax-go'); await p.waitForSelector('#inspect .ax-badge');
    ok(/Smartphone/.test(await p.locator('#inspect .ax-sum').innerText()) && /affected directly/.test(await p.locator('#inspect .ax-sum').innerText()), 'Atlas: explains what losing the selected record reaches', await p.locator('#inspect .ax-sum').innerText());
    ok(await p.locator('#inspect .ax-acts li').count() >= 1, 'Atlas: shows the most urgent steps first');
    ok(await overflow(p) <= 1, 'Atlas: no sideways scroll', await overflow(p));
    await p.evaluate(() => document.querySelector('#in-x').click()); await p.waitForTimeout(200);
    ok(await p.locator('#inspect .ax').count() === 0, 'Atlas: closing the card removes the explanation');

    /* ---- Calendar ---- */
    await p.goto(srv.base + '/app/calendar.html'); await p.waitForSelector('#cal-ai .ax-go'); await p.click('#cal-ai .ax-go'); await p.waitForSelector('#cal-ai .ax-badge');
    ok(await p.locator('#cal-ai .ax-acts li').count() >= 1 && /(due|overdue)/.test(await p.locator('#cal-ai .ax-acts').innerText()), 'Calendar: lists the nearest deadlines with how far off each is', await p.locator('#cal-ai').innerText());
    await setCloud(p, true); await p.reload(); await p.waitForSelector('#cal-ai .ax-go');
    script({ summary: 'Renewals are close together.', points: ['Start with the earliest.'], order: info.dl.slice(0, 2).map((id) => ({ id, why: 'Soonest.' })) });
    await p.click('#cal-ai .ax-go'); await p.waitForSelector('#cal-ai .ax-badge');
    groq.script.length = 0;
    ok(/Written with AI/.test(await p.locator('#cal-ai .ax-badge').innerText()) && await p.locator('#cal-ai .ax-acts li').count() === 2, 'Calendar: AI ordering is used, only real deadlines', await p.locator('#cal-ai').innerText());
    ok(await overflow(p) <= 1, 'Calendar: no sideways scroll', await overflow(p));

    /* ---- My Circle ---- */
    await setCloud(p, false);
    await p.goto(srv.base + '/app/contacts.html'); await p.waitForSelector('#ct-ai:not([hidden]) .ax-go'); await p.click('#ct-ai .ax-go'); await p.waitForSelector('#ct-ai .ax-badge');
    ok(/Karthik/.test(await p.locator('#ct-ai').innerText()) && await p.locator('#ct-ai .ax-pts li').count() >= 3, 'My Circle: one plain sentence for each person', await p.locator('#ct-ai').innerText());
    ok(!/@|\+91/.test(await p.locator('#ct-ai').innerText()), 'My Circle: no email or phone in it');
    ok(await overflow(p) <= 1, 'My Circle: no sideways scroll', await overflow(p));

    /* ---- Vault ---- */
    await p.goto(srv.base + '/app/vault.html?open=' + encodeURIComponent(info.passport)); await p.waitForSelector('.vw .vd-ai .ax-go', { timeout: 15000 });
    await p.click('.vw .vd-ai .ax-go'); await p.waitForSelector('.vw .vd-ai .ax-badge');
    ok(/Passport/.test(await p.locator('.vw .vd-ai .ax-sum').innerText()) && await p.locator('.vw .vd-ai .ax-kv dt').count() >= 2, 'Vault: says what the document is, with its key fields', await p.locator('.vw .vd-ai').innerText());
    ok(await p.locator('.vw .vw-stage').isVisible(), 'Vault: the document itself is still on screen');
    ok(await overflow(p) <= 1, 'Vault: no sideways scroll', await overflow(p));
    if (sz.w === 390) await p.screenshot({ path: '/tmp/explain-m.png' });
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  sec('Slow, failing and cancelled');
  {
    const { c, p, errs } = await open({ viewport: { width: 1366, height: 768 } }); await setCloud(p, true); groq.script.length = 0;
    const lap = await p.evaluate(() => NX.data.graphData().nodes.find((x) => /^laptop$/i.test(x.label)).id);
    await p.goto(srv.base + '/app/graph.html?focus=' + encodeURIComponent(lap)); await p.waitForSelector('#inspect .in-ai .ax-go', { timeout: 15000 });
    groq.mode = 'ok'; groq.delay = 6000; await p.click('#inspect .in-ai .ax-go'); await p.waitForSelector('#inspect .in-ai .ax-stop:not([hidden])', { timeout: 3000 });
    ok(await p.locator('#inspect .in-ai .ax-go').isDisabled(), 'while it works the button is disabled');
    await p.click('#inspect .in-ai .ax-stop'); await p.waitForTimeout(300);
    ok(/Cancelled/.test(await p.locator('#inspect .in-ai .ax-out').innerText()) && !(await p.locator('#inspect .in-ai .ax-go').isDisabled()), 'Cancel stops it and the button comes back');
    groq.delay = 0; await p.route('**/api/ai/explain', (r) => r.abort('connectionfailed')); await p.click('#inspect .in-ai .ax-go'); await p.waitForSelector('#inspect .in-ai .ax-err', { timeout: 20000 });
    ok(await p.locator('#inspect .in-ai .ax-retry').count() === 1, 'no internet: an error with "Try again"');
    await p.unroute('**/api/ai/explain'); await p.click('#inspect .in-ai .ax-retry'); await p.waitForSelector('#inspect .in-ai .ax-badge', { timeout: 20000 }); ok(true, 'after "Try again" the answer arrives');
    groq.mode = 'fail'; await p.click('#inspect .in-ai .ax-go'); await p.waitForSelector('#inspect .in-ai .ax-badge', { timeout: 30000 });
    ok(/Plain explanation/.test(await p.locator('#inspect .in-ai .ax-badge').innerText()) && await p.locator('#inspect .in-ai .ax-acts li').count() >= 1, 'Groq failing: the plain explanation is shown instead');
    await p.click('#inspect .in-ai .ax-go').catch(() => {}); for (let i = 0; i < 5; i++) await p.click('#inspect .in-ai .ax-go', { force: true, timeout: 300 }).catch(() => {});
    await p.waitForTimeout(500);
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  sec('Links from the assistant');
  {
    const { c, p, errs } = await open({ viewport: { width: 1366, height: 768 } }); await setCloud(p, false);
    const text = 'My car was stolen last night';
    await p.goto(srv.base + '/app/simulator.html?custom=1&d=' + encodeURIComponent(text)); await p.waitForSelector('#cs-ai .ds-text', { timeout: 10000 });
    ok((await p.inputValue('#cs-ai .ds-text')) === text, 'Scenario Drills opens the Custom scenario with the words already in the box');
    ok(await p.locator('#cs-ai .ds-badge').count() === 0, 'and nothing is analysed until the person presses the button');
    await p.goto(srv.base + '/app/emergency.html?s=custom&d=' + encodeURIComponent(text)); await p.waitForSelector('#eh-ai .ds-text');
    ok((await p.inputValue('#eh-ai .ds-text')) === text && await p.locator('#eh-ai .ds-badge').count() === 0, 'the Emergency Hub does the same, and declares nothing');
    await p.goto(srv.base + '/app/simulator.html?custom=1&d=%E0%A4%A'); await p.waitForSelector('#cs-ai .ds-text', { timeout: 10000 }); ok(true, 'a broken link does not break the page');
    await p.click('dialog[open] [data-close], .dlg [data-close]').catch(() => {});
    await p.evaluate(() => NX.ask && NX.ask.open && NX.ask.open('My car was stolen last night outside my building')); await p.waitForTimeout(200);
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  await browser.close(); await groq.close(); const log = srv.log(); await srv.stop();
  const errLines = log.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)); ok(errLines.length === 0, 'the server logged no errors', errLines.slice(0, 3));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + bad.join('\n - ')); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
