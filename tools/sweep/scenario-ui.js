/* Browser check for "Describe what happened" (Emergency Hub → Custom, Scenario Drills → Custom).
   Real server on a throwaway data folder, a local stand-in for Groq (NOT a model), Chromium at three sizes, light and dark.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/scenario-ui.js [--quick] */
'use strict';
const path = require('path');
const H = require('./harness'); const E = require('../../public/assets/js/engine.js'); const standin = require('../../tests/groq-standin');
const quick = process.argv.includes('--quick');
let pass = 0, fail = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 240) : '')); } };
const sec = (t) => console.log('\n' + t);
(async () => {
  const groq = await standin.start(E);
  const srv = await H.start({ GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url, AI_HELP_PER_MINUTE: '200', AI_TOKENS_PER_MINUTE: '900000', AI_USER_DAILY_CALLS: '500' });
  const browser = await H.chromium.launch(); let n = 0;
  const open = async (o) => { const c = await H.ctx(browser, Object.assign({ ip: '10.9.' + (++n) + '.1' }, o)); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/403|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); }); await H.login(p, srv.base, 'owner'); return { c, p, errs }; };
  const setCloud = (p, on) => p.evaluate((v) => NX.api.patch('/api/me', { prefs: { aiAsk: v, aiClassify: v } }), on);
  const emergencyState = (p) => p.evaluate(() => NX.api.get('/api/bootstrap').then((b) => ({ active: !!(b.ws.emergency && b.ws.emergency.active), audit: null })));
  const ids = async (p) => p.evaluate(() => { const g = NX.data.graphData().nodes; const by = (re) => g.find((x) => re.test(x.label)); return { phone: by(/smartphone/i).id, email: by(/email/i).id, passport: by(/^passport$/i).id }; });
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  const sizes = quick ? [{ w: 1366, h: 768 }] : [{ w: 1366, h: 768 }, { w: 1920, h: 1080 }, { w: 390, h: 844 }];
  for (const sz of sizes) for (const theme of (quick ? ['light'] : ['light', 'dark'])) {
    sec('Emergency Hub, ' + sz.w + 'x' + sz.h + ', ' + theme);
    const { c, p, errs } = await open({ viewport: { width: sz.w, height: sz.h }, theme });
    const id = await ids(p);
    /* ---- Cloud AI on ---- */
    await setCloud(p, true); groq.mode = 'ok'; groq.requests.length = 0;
    groq.script.push({ content: JSON.stringify({ title: 'Phone stolen', direct: [{ id: id.phone, why: 'The phone that was taken' }, { id: id.email, why: 'Signed in on it' }, { id: 'x_invented', why: 'Not real' }], maybe: [{ id: id.passport, why: 'Maybe in the bag' }] }) });
    await p.goto(srv.base + '/app/emergency.html?s=custom'); await p.waitForSelector('#eh-ai .ds-text', { timeout: 15000 });
    ok(await p.locator('#eh-ai .ds-l').innerText() === 'Describe what happened', 'the "Describe what happened" label is on the Custom emergency');
    ok(/Analyse with AI/.test(await p.locator('#eh-ai .ds-go').innerText()), 'the "Analyse with AI" button is there');
    ok(/Cloud AI is on/.test(await p.locator('#eh-ai .ds-hint').innerText()), 'the hint says Cloud AI is on and names are hidden');
    ok(await p.locator('#eh-ai .ds-go').isDisabled(), 'the button waits for some text');
    await p.fill('#eh-ai .ds-text', 'My phone was stolen on the train and I am still signed in to my email');
    await p.click('#eh-ai .ds-go'); await p.waitForSelector('#eh-ai .ds-badge', { timeout: 15000 });
    ok(/Matched with AI/.test(await p.locator('#eh-ai .ds-badge').innerText()), 'it says the match was done with AI');
    const direct = await p.locator('#eh-ai [data-g=direct] input:checked').count(), maybeOn = await p.locator('#eh-ai [data-g=maybe] input:checked').count();
    ok(direct === 2 && maybeOn === 0, 'the directly affected records are ticked and the maybes are not', { direct, maybeOn });
    ok(!/invented/i.test(await p.locator('#eh-ai').innerText()), 'an invented record never reaches the page');
    ok(await overflow(p) <= 1, 'no sideways scroll', await overflow(p));
    ok(/reaches/.test(await p.locator('#eh-ai .ds-live').innerText()), 'a live line says what the chosen records reach');
    await p.locator('#eh-ai [data-g=maybe] .cs-row').first().click(); /* add the passport */
    ok(await p.locator('#eh-ai [data-g=maybe] input:checked').count() === 1, 'a "may also apply" record can be ticked');
    await p.locator('#eh-ai [data-g=direct] .cs-row').nth(1).click(); /* untick the email */
    ok(await p.locator('#eh-ai [data-g=direct] input:checked').count() === 1, 'a suggested record can be unticked');
    await p.selectOption('#eh-ai .ds-add select', { index: 1 });
    ok(await p.locator('#eh-ai [data-g=extra] input:checked').count() === 1, 'another record can be added by hand');
    await p.click('#eh-ai .ds-trace-go'); await p.waitForSelector('#eh-ai .ds-trace:not([hidden]) .ds-step', { timeout: 8000 });
    const tr = await p.locator('#eh-ai .ds-trace').innerText();
    ok(/Directly missing/.test(tr) && /Depends on what was lost/.test(tr) && /Indirectly dependent/.test(tr), 'the trace separates what is directly missing, what depends on it and what is indirectly dependent');
    ok(/Recovery checklist/.test(tr) && (await p.locator('#eh-ai .ds-step').count()) >= 3, 'a recovery checklist follows, in order');
    ok(/advice only\. Nothing has been declared and nobody has been told/i.test(tr), 'it says nothing is declared and nobody is told');
    ok(await overflow(p) <= 1, 'no sideways scroll after the trace', await overflow(p));
    await p.click('#eh-ai .ds-use');
    ok((await p.inputValue('#cu-reason')) === 'Phone stolen', 'the title goes into "What is happening?" and nothing else');
    ok(await p.locator('#cu-keys .chip[aria-pressed=true]').count() === 0 && await p.locator('#cu-letters:checked').count() === 0, 'no access keys are chosen and no sealed letters are opened for the person');
    const told = await p.locator('#cu-told input:checked').count(), toldDefault = await p.evaluate(() => NX.data.callOrder().filter((x) => x.role === 'family' || x.role === 'emergency').length);
    ok(told === toldDefault, 'who is told is the usual default, untouched by the AI', { told, toldDefault });
    ok(!(await emergencyState(p)).active, 'no emergency was declared');
    ok(groq.requests.length === 1, 'one request went to Groq', groq.requests.length);
    /* clicking the Custom card again redraws the panel: the answer is kept */
    await p.click('.eh-sc[data-k=custom]'); await p.waitForSelector('#eh-ai .ds-badge', { timeout: 5000 });
    ok(await p.locator('#eh-ai [data-g=direct] input:checked').count() === 1 && (await p.inputValue('#eh-ai .ds-text')).includes('phone'), 'the text and the choices survive the panel being redrawn');
    /* the real declaration still needs its own confirmation */
    await p.click('#declare'); await p.waitForSelector('#cu-err:not([hidden])', { timeout: 5000 });
    ok(/Choose at least one/.test(await p.locator('#cu-err').innerText()), 'declaring still needs the person to choose what opens: the AI did not choose for them');
    ok(!(await emergencyState(p)).active, 'still nothing declared after pressing Declare once');
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  sec('Emergency Hub: Cloud AI off, an AI failure, a slow reply and Cancel');
  {
    const { c, p, errs } = await open({ viewport: { width: 1366, height: 768 } });
    await setCloud(p, false); groq.requests.length = 0;
    await p.goto(srv.base + '/app/emergency.html?s=custom'); await p.waitForSelector('#eh-ai .ds-text');
    ok(/Cloud AI is off/.test(await p.locator('#eh-ai .ds-hint').innerText()), 'the hint says Cloud AI is off');
    await p.fill('#eh-ai .ds-text', 'my laptop was stolen from the car'); await p.click('#eh-ai .ds-go'); await p.waitForSelector('#eh-ai .ds-badge');
    ok(/Matched without AI/.test(await p.locator('#eh-ai .ds-badge').innerText()) && groq.requests.length === 0, 'off: matched without AI and nothing is sent to Groq', groq.requests.length);
    ok(await p.locator('#eh-ai [data-g=direct] input:checked').count() >= 1, 'off: the local matcher still ticks the laptop');
    ok(/Cloud AI is off/.test(await p.locator('#eh-ai .ds-note').first().innerText()), 'off: it says why and where to turn it on');
    await setCloud(p, true); await p.reload(); await p.waitForSelector('#eh-ai .ds-text');
    groq.mode = 'fail'; await p.fill('#eh-ai .ds-text', 'my phone was stolen'); await p.click('#eh-ai .ds-go'); await p.waitForSelector('#eh-ai .ds-badge', { timeout: 30000 });
    ok(/Matched without AI/.test(await p.locator('#eh-ai .ds-badge').innerText()) && await p.locator('#eh-ai [data-g=direct] input:checked').count() >= 1, 'Groq failing: it falls back to the local match and still suggests records');
    groq.mode = 'ok'; groq.delay = 6000; groq.requests.length = 0;
    await p.fill('#eh-ai .ds-text', 'my phone was stolen again'); await p.click('#eh-ai .ds-go');
    await p.waitForSelector('#eh-ai .ds-stop:not([hidden])', { timeout: 3000 });
    ok(await p.locator('#eh-ai .ds-go').isDisabled(), 'while it works the button is disabled (no double requests)');
    await p.click('#eh-ai .ds-go', { force: true, timeout: 500 }).catch(() => {}); await p.waitForTimeout(150);
    ok(await p.locator('#eh-ai .ds-wait').count() === 1, 'the page stays responsive and shows one "working" line');
    await p.click('#eh-ai .ds-stop'); await p.waitForTimeout(300);
    ok(/Cancelled/.test(await p.locator('#eh-ai .ds-out').innerText()) && !(await p.locator('#eh-ai .ds-go').isDisabled()), 'Cancel stops it, says nothing changed, and the button comes back');
    ok(await p.locator('#eh-ai .ds-text').isEnabled(), 'the text box stays usable during and after');
    groq.delay = 0;
    await p.route('**/api/scenario/analyse', (r) => r.abort('connectionfailed')); await p.fill('#eh-ai .ds-text', 'my car was in a crash'); await p.click('#eh-ai .ds-go'); await p.waitForSelector('#eh-ai .ds-err', { timeout: 20000 });
    ok(await p.locator('#eh-ai .ds-retry').count() === 1, 'no internet: an error with "Try again" is shown');
    await p.unroute('**/api/scenario/analyse'); await p.click('#eh-ai .ds-retry'); await p.waitForSelector('#eh-ai .ds-badge', { timeout: 20000 });
    ok(await p.locator('#eh-ai [data-g=direct] input:checked').count() >= 1, 'after "Try again" the answer arrives');
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  for (const sz of sizes) {
    sec('Scenario Drills, ' + sz.w + 'x' + sz.h);
    const { c, p, errs } = await open({ viewport: { width: sz.w, height: sz.h }, theme: sz.w === 390 ? 'dark' : 'light' });
    const id = await ids(p); await setCloud(p, true); groq.mode = 'ok'; groq.delay = 0;
    groq.script.push({ content: JSON.stringify({ title: 'Losing my phone and email', direct: [{ id: id.phone, why: 'The phone' }, { id: id.email, why: 'Signed in on it' }] }) });
    await p.goto(srv.base + '/app/simulator.html'); await p.waitForSelector('[data-new]'); await p.click('[data-new]'); await p.waitForSelector('#cs-ai .ds-text');
    ok(await p.locator('#cs-ai .ds-l').innerText() === 'Describe what happened', 'the "Describe what happened" box is at the top of the Custom drill');
    ok(await p.locator('#cs-q').count() === 1 && await p.locator('#cs-list .cs-row').count() > 5, 'the manual list and search are still there as the alternative');
    await p.fill('#cs-ai .ds-text', 'I lost my phone and I am logged in to my email'); await p.click('#cs-ai .ds-go'); await p.waitForSelector('#cs-ai .ds-badge', { timeout: 15000 });
    ok(await p.locator('#cs-picked .chip').count() === 2, 'the suggested records are picked in the dialog', await p.locator('#cs-picked .chip').count());
    ok(/reaches/.test(await p.locator('#cs-live').innerText()), 'the dialog shows what they reach');
    ok((await p.inputValue('#cs-name')) === 'Losing my phone and email', 'the name is filled in, and can be changed');
    await p.locator('#cs-list .cs-row', { hasText: 'Passport' }).first().click();
    ok(await p.locator('#cs-picked .chip').count() === 3, 'a record can be added from the manual list');
    ok(await p.locator('#cs-ai [data-g=maybe]').count() === 0 && await p.locator('#cs-ai input:checked').count() === 2, 'the AI card follows the dialog (the manual pick is not in its list)', await p.locator('#cs-ai input:checked').count());
    await p.locator('#cs-ai [data-g=direct] .cs-row').first().click();
    ok(await p.locator('#cs-picked .chip').count() === 2, 'unticking a suggestion removes it from the picked records');
    ok(await overflow(p) <= 1, 'no sideways scroll', await overflow(p));
    await p.click('dialog[open] [data-act="1"], .dlg [data-act="1"]'); await p.waitForSelector('.sd-main', { timeout: 8000 });
    await p.waitForTimeout(400);
    const main = await p.locator('.sd-main').innerText(); if (process.env.DBG) console.log(main.slice(0, 600));
    ok(/If you lost these/.test(main) && /Email account/.test(main) && /Passport/.test(main) && /depend on these 2 records/.test(main), 'Trace impact opens the drill for exactly the chosen records', main.slice(0, 200));
    ok(!(await emergencyState(p)).active, 'a drill never declares an emergency');
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  sec('Two tabs and repeated clicks');
  {
    const { c, p, errs } = await open({ viewport: { width: 1366, height: 768 } }); await setCloud(p, false); groq.requests.length = 0;
    await p.goto(srv.base + '/app/emergency.html?s=custom'); await p.waitForSelector('#eh-ai .ds-text');
    const p2 = await c.newPage(); await p2.goto(srv.base + '/app/simulator.html'); await p2.waitForSelector('[data-new]');
    await p.fill('#eh-ai .ds-text', 'phone stolen'); for (let i = 0; i < 6; i++) await p.click('#eh-ai .ds-go', { force: true, timeout: 400 }).catch(() => {});
    await p.waitForSelector('#eh-ai .ds-badge');
    const calls = await p.evaluate(() => performance.getEntriesByType('resource').filter((e) => /scenario\/analyse/.test(e.name)).length);
    ok(calls === 1, 'six rapid clicks send one request', calls);
    await p2.click('[data-new]'); await p2.waitForSelector('#cs-ai .ds-text'); ok(true, 'the second tab opens its own Custom drill at the same time');
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  await browser.close(); await groq.close(); const log = srv.log(); await srv.stop();
  const errLines = log.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)); ok(errLines.length === 0, 'the server logged no errors', errLines.slice(0, 3));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + bad.join('\n - ')); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
