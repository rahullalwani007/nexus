/* Browser check for the upload review: who a document belongs to, the "already in your Vault" choice, the "Will link to" line, and what ends up in Atlas.
   A real NEXUS server on a throwaway data folder (with the Groq stand-in, so the AI badge shows) and Chromium. The cards are synthetic pictures made for this check.
   Walks the demo owner through: filling the sample PAN, a second PAN with different bytes (Replace existing), a different PAN (Keep both), a relative's PAN
   (a trusted contact), a stranger's PAN (Someone else), and changing the owner during the review; then checks the readiness score and Atlas links after each step.
   Run:  NODE_PATH=/opt/npm-tools/node_modules node tools/sweep/ownership-ui.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-own-')); process.env.DATA_DIR = scratch; process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const H = require('./harness'), E = require('../../public/assets/js/engine.js'), std = require('../../tests/groq-standin');
const FIX = path.join(__dirname, '..', '..', 'tests', 'fixtures'), SHOTS = '/tmp/own-shots'; fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const bad = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (x !== undefined ? '   → ' + JSON.stringify(x).slice(0, 300) : '')); } };
const sec = (t) => console.log('\n' + t);
const SIZES = process.argv.includes('--quick') ? [[1513, 702]] : [[1513, 702], [1366, 768], [390, 844]];

/* upload a picture, wait for the review, return a little page-side toolbox */
async function review(p, file) {
  await p.goto(p.url().replace(/\/app\/.*/, '/app/vault.html')); await p.waitForSelector('#browse-btn'); await p.click('#browse-btn'); await p.waitForSelector('dialog .up-drop');
  await p.setInputFiles('dialog input[type=file]', typeof file === 'string' ? path.join(FIX, file) : file);
  await p.waitForSelector('dialog .up-how', { timeout: 45000 }); await p.waitForSelector('#up-own', { timeout: 5000 }); await p.waitForTimeout(400);
}
const state = (p) => p.evaluate(() => {
  const t = (s) => { const e = document.querySelector(s); return e && !e.closest('[hidden]') ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, r = document.querySelector('dialog .up-r');
  return { own: t('#up-own .up-who'), hint: t('#up-own-h'), ownName: (document.querySelector('#up-own-name') || {}).hidden === false ? document.querySelector('#up-own-name').value : null,
    dupT: t('#up-dup-t'), dupS: t('.up-dup-s'), dupX: t('#up-dup-x'), modes: [...document.querySelectorAll('#up-dup [data-mode]')].map((b) => b.dataset.mode + (b.getAttribute('aria-checked') === 'true' ? '*' : '')),
    link: t('#up-link'), title: document.querySelector('#up-title').value, num: document.querySelector('#up-num').value, btn: t('[data-approve]'), sw: r.scrollWidth, cw: r.clientWidth };
});
const pick = async (p, label) => { await p.click('#up-own'); await p.waitForSelector('[role=menuitem], .menu button, .nx-menu button', { timeout: 3000 }).catch(() => {}); await p.getByRole('menuitem', { name: label }).first().click().catch(async () => { await p.locator('text=' + label).last().click(); }); await p.waitForTimeout(250); };
const approve = async (p) => { await p.click('[data-approve]'); await p.waitForTimeout(2600); };
const data = (p) => p.evaluate(async () => { const r = await fetch('/api/bootstrap', { headers: { 'X-Requested-With': 'nexus' } }).then((x) => x.json()); const g = r.ws || {}; return { nodes: g.nodes || [], edges: g.edges || [], score: (r.score || {}).score }; });
const edgesOf = (d, id) => d.edges.filter((e) => e.a === id || e.b === id).map((e) => e.a + ' -' + e.rel + '-> ' + e.b);
const pans = (d) => d.nodes.filter((n) => n.type === 'document' && E.slotOf(n) === 'd_pan');

(async () => {
  const groq = await std.start(E), S = await H.start({ GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url }), b = await H.chromium.launch();
  const c = await H.ctx(b, { ip: '10.30.1.1', viewport: { width: SIZES[0][0], height: SIZES[0][1] }, theme: 'dark' }), p = await c.newPage(); await H.login(p, S.base, 'owner');
  const errs = []; p.on('pageerror', (e) => errs.push(String(e.message || e)));
  let d = await data(p), score0 = d.score, s;

  sec('1 · Sample PAN: the uploaded card fills it and keeps its Atlas links');
  const sample = pans(d)[0]; ok(sample && sample.id === 'd_pan' && sample.sample, 'the demo vault starts with a sample PAN card', sample && sample.id);
  const before = edgesOf(d, 'd_pan').sort();
  await review(p, 'pan-ananya.png'); s = await state(p);
  ok(/Me/.test(s.own) && /Name on the document: ANANYA RAO/.test(s.hint || '') && !/Not you/.test(s.hint || ''), 'the name on the card matches you, so it is suggested as yours', s);
  ok(/sample PAN card is in your Vault/i.test(s.dupT || '') && s.modes.join() === 'fill*,keep', 'it says a sample PAN is there and offers to fill it (chosen), or keep both', s);
  ok(/fills the sample record/i.test(s.dupX || '') && /Sample tag goes away/.test(s.dupX || ''), 'it explains what filling does');
  ok(/^Will link to: You, /.test(s.link || '') && /Savings account/.test(s.link) && /Income tax return/.test(s.link), 'the preview names what it will link to: you, the bank account, the tax return', s.link);
  ok(s.sw <= s.cw, 'no sideways scroll in the form panel', [s.sw, s.cw]);
  await p.waitForTimeout(1800); await p.screenshot({ path: SHOTS + '/1-sample.png' });
  await approve(p); d = await data(p); const filled = d.nodes.find((n) => n.id === 'd_pan');
  ok(filled && !filled.sample && filled.hasFile && filled.uploaded, 'the sample record is now a real document with a file', filled);
  ok(pans(d).length === 1, 'there is still exactly one PAN record');
  ok(before.every((e) => edgesOf(d, 'd_pan').includes(e)) && edgesOf(d, 'd_pan').length === before.length, 'its Atlas links are the same as before (you, tax return, bank KYC, affidavit)', edgesOf(d, 'd_pan'));
  ok(d.score === score0, 'the readiness score did not change (a PAN was already counted)', [score0, d.score]);

  sec('2 · The same PAN again, as a different picture: ask, never replace by itself');
  await review(p, 'pan-ananya-2.png'); s = await state(p);
  ok(/looks like the PAN card already in your Vault/.test(s.dupT || '') && /number matches/i.test(s.dupS || ''), 'it spots the duplicate by its number even though the picture is different', s);
  ok(s.modes.join() === 'replace,keep', 'Replace existing and Keep both are offered and neither is chosen', s.modes);
  ok(/Choose one to continue/.test(s.dupX || ''), 'it asks for a choice');
  await p.click('[data-approve]'); await p.waitForTimeout(500);
  ok(await p.locator('#up-dup.invalid').count() === 1 && await p.locator('dialog .up-ok:not([hidden])').count() === 0, 'Approve does nothing until a choice is made, and the notice is marked');
  await p.click('#up-dup [data-mode=replace]'); s = await state(p);
  ok(/keeps the existing record where it is in Atlas/.test(s.dupX || '') && /old file is deleted only after this one is saved/.test(s.dupX || ''), 'Replace is explained before it is confirmed', s.dupX);
  ok(/Replace and Save to Vault/.test(s.btn || ''), 'the button says what it will do', s.btn);
  await p.waitForTimeout(1800); await p.screenshot({ path: SHOTS + '/2-duplicate.png' });
  const oldBytes = await p.evaluate(async () => (await fetch('/api/docs/d_pan/file')).arrayBuffer().then((x) => x.byteLength));
  await approve(p); d = await data(p);
  const newBytes = await p.evaluate(async () => (await fetch('/api/docs/d_pan/file')).arrayBuffer().then((x) => x.byteLength));
  ok(pans(d).length === 1 && pans(d)[0].id === 'd_pan', 'replaced: still one PAN record with the same id', pans(d).map((n) => n.id));
  ok(newBytes === fs.statSync(path.join(FIX, 'pan-ananya-2.png')).size && newBytes !== oldBytes, 'the file served is the new picture', [oldBytes, newBytes]);
  ok(before.every((e) => edgesOf(d, 'd_pan').includes(e)), 'its Atlas links survived the replacement');

  sec('3 · A different PAN number for you: Keep both');
  await review(p, 'pan-ananya-newnum.png'); s = await state(p);
  ok(/You already have a PAN card in your Vault/.test(s.dupT || '') && /number is different/i.test(s.dupS || ''), 'a different number is still asked about, and says it is different', s);
  await p.click('#up-dup [data-mode=keep]'); s = await state(p);
  ok(/Both stay in your Vault/.test(s.dupX || '') && /Approve & Save/.test(s.btn || ''), 'Keep both is explained');
  await approve(p); d = await data(p);
  ok(pans(d).length === 2 && pans(d).some((n) => n.id === 'd_pan_2'), 'both are kept: d_pan and d_pan_2', pans(d).map((n) => n.id));
  ok(edgesOf(d, 'd_pan_2').some((e) => /KYC for-> ac_bank/.test(e)) && edgesOf(d, 'd_pan_2').some((e) => /me -holds-> d_pan_2/.test(e)), 'the second one is linked too: you and the bank, not a loose dot', edgesOf(d, 'd_pan_2'));

  sec('4 · A relative’s PAN: suggested as theirs, kept apart from your records');
  const scoreBefore = d.score;
  await review(p, 'pan-meera.png'); s = await state(p);
  ok(/Meera Rao/.test(s.own || '') && /Name on the document: MEERA RAO/.test(s.hint || ''), 'the name matches your trusted contact Meera Rao, so she is suggested', s);
  ok(s.dupT === null, 'no duplicate notice: she has no PAN here yet', s.dupT);
  ok(/^Will link to: You \(keeper\), Meera Rao/.test(s.link || '') && !/Savings account|Income tax/.test(s.link) && /Kept apart from your own/.test(s.link), 'it links to you as the keeper and to her only, never your bank or tax return', s.link);
  ok(/Meera/.test(s.title), 'the title carries her name so Atlas shows whose it is', s.title);
  await p.waitForTimeout(1800); await p.screenshot({ path: SHOTS + '/4-relative.png' });
  await approve(p); d = await data(p); const mp = d.nodes.find((n) => n.holder === 'c_meera');
  ok(mp && mp.id !== 'd_pan' && !/^d_pan/.test(mp.id), 'hers is its own record, not on your PAN id', mp && mp.id);
  ok(edgesOf(d, mp.id).length === 2 && edgesOf(d, mp.id).some((e) => e.includes('belongs to-> c_meera')) && !edgesOf(d, mp.id).some((e) => /ac_bank|d_itr|d_deed/.test(e)), 'in Atlas: keeper link and belongs-to Meera; nothing to your bank, tax return or affidavit', edgesOf(d, mp.id));
  ok(d.score === scoreBefore, 'the readiness score did not move', [scoreBefore, d.score]);

  sec('5 · A stranger’s PAN, then changing the owner during the review');
  await review(p, 'pan-arun.png'); s = await state(p);
  ok(/Someone else/.test(s.own || '') && s.ownName === 'Arun Bargesh' && /Name on the document: ARUN BARGESH/.test(s.hint || ''), 'a name that matches nobody is suggested as Someone else, with the name filled in', s);
  ok(s.dupT === null && /^Will link to: You \(keeper\)\s*Kept apart/.test((s.link || '').replace(/\s+/g, ' ')) || /^Will link to: You \(keeper\)/.test(s.link || ''), 'preview: only you as the keeper', s.link);
  await pick(p, 'Me'); s = await state(p);
  ok(/Me/.test(s.own || '') && /Not you\?/.test(s.hint || ''), 'switching to Me still shows that the name on the card is not yours', s);
  ok(s.dupT !== null && s.modes.length === 2, 'the duplicate notice appears at once (you already have a PAN)', s.dupT);
  ok(/Income tax return/.test(s.link || '') && /Savings account/.test(s.link || ''), 'and the preview now lists your bank and tax return', s.link);
  ok(!/Arun/.test(s.title) && /PAN card/.test(s.title), 'the title drops his name again', s.title);
  await pick(p, 'Meera Rao'); s = await state(p);
  ok(/Meera Rao/.test(s.own || '') && s.dupT !== null && /Meera Rao/.test(s.link || '') && /Meera/.test(s.title), 'choosing Meera shows hers: she already has a PAN, so it asks again', s);
  await pick(p, 'Someone else'); await p.fill('#up-own-name', 'Arun Bargesh'); await p.waitForTimeout(250); s = await state(p);
  ok(s.dupT === null && /You \(keeper\)/.test(s.link || '') && !/Income tax/.test(s.link || ''), 'back to Someone else: the notice goes and the preview is just the keeper link', s);
  await p.fill('#up-own-name', ''); await p.click('[data-approve]'); await p.waitForTimeout(400);
  ok(await p.locator('#up-own-name').evaluate((e) => e === document.activeElement) && await p.locator('dialog .up-ok:not([hidden])').count() === 0, 'an empty name is not accepted');
  await p.fill('#up-own-name', 'Arun Bargesh'); await approve(p); d = await data(p);
  const ap = d.nodes.find((n) => n.holder && /^x:/.test(n.holder));
  ok(ap && ap.holderName === 'Arun Bargesh' && edgesOf(d, ap.id).length === 1 && edgesOf(d, ap.id)[0].includes('keeps'), 'saved as his, linked only to you as the keeper', ap && edgesOf(d, ap.id));
  ok(d.score === scoreBefore, 'the readiness score still did not move', [scoreBefore, d.score]);

  sec('6 · A wrong or messy name is only a suggestion');
  await review(p, { name: 'pan-misread.txt', mimeType: 'text/plain', buffer: Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\nQRSTU3141V\nName\nANANYA RAQ\nDate of Birth\n14/06/1999\n') }); s = await state(p);
  ok(/Someone else/.test(s.own || '') && s.ownName === 'Ananya Raq', 'a one-letter misread of your name looks like someone else', s);
  await pick(p, 'Me'); s = await state(p);
  ok(/Me/.test(s.own || '') && s.dupT !== null, 'you can correct it to Me, and your existing PAN is then flagged', s);
  await p.click('.up-foot [data-cancel]'); await p.waitForTimeout(300);
  await review(p, { name: 'pan-garbled.txt', mimeType: 'text/plain', buffer: Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\nQRSTU3141V\nName\nAN4NYA R@O\nDate of Birth\n14/06/1999\n') }); s = await state(p);
  ok(/Choose who this belongs to/.test(s.own || '') && /No name could be read/.test(s.hint || '') && /choose who this belongs to first/.test(s.link || '') && s.dupT === null, 'a name too garbled to read is never assumed to be yours: the person is asked to choose, and the link line says so', s);
  await p.click('[data-approve]'); await p.waitForTimeout(600);
  ok(await p.locator('#up-own-f.invalid').count() === 1 && await p.locator('dialog .up-ok:not([hidden])').count() === 0, 'Approve is refused until an owner is chosen, and the field is marked');
  await pick(p, 'Me'); s = await state(p);
  ok(/Me/.test(s.own || '') && /^Will link to: You/.test(s.link || ''), 'after choosing Me the link line comes back', s);
  await p.click('.up-foot [data-cancel]'); await p.waitForTimeout(300);

  sec('6b · Typing a name that is already yours: offered, never applied by itself');
  await review(p, { name: 'pan-arun2.txt', mimeType: 'text/plain', buffer: Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\nZZXXC7788K\nName\nARUN BARGESH\nDate of Birth\n01/01/1970\n') });
  await pick(p, 'Someone else'); await p.fill('#up-own-name', 'Ananya Rao'); await p.waitForTimeout(500);
  const sp = await p.evaluate(() => { const e = document.querySelector('#up-own-sp'); return { shown: !!e && !e.hidden, text: e ? e.textContent : '', who: document.querySelector('#up-own .up-who').textContent }; });
  ok(sp.shown && /That looks like/.test(sp.text) && /Someone else/.test(sp.who), 'the offer appears and the owner is still "Someone else"', sp);
  await p.click('#up-own-sp [data-sp]'); await p.waitForTimeout(400); s = await state(p);
  ok(/Me/.test(s.own || ''), 'using the offer makes it Me', s.own);
  await p.click('.up-foot [data-cancel]'); await p.waitForTimeout(300);

  sec('7 · Statements and invoices can repeat');
  const stmt = (n) => ({ name: 'bank-statement-' + n + '.txt', mimeType: 'text/plain', buffer: Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nStatement ' + n) });
  for (const n of [1, 2]) { await review(p, stmt(n)); s = await state(p); ok(s.dupT === null, 'bank statement ' + n + ': no duplicate notice', s.dupT); if (n === 1) ok(/Savings account/.test(s.link || ''), 'it links to your savings account', s.link); await approve(p); }
  d = await data(p); const st = d.nodes.filter((n) => n.type === 'document' && E.slotOf(n) === 'd_bank_stmt');
  ok(st.length >= 3, 'several statements live side by side', st.map((n) => n.id));
  ok(st.filter((n) => n.uploaded).every((n) => edgesOf(d, n.id).some((e) => /statement of-> ac_bank/.test(e))), 'each one is linked to the savings account', st.filter((n) => n.uploaded).map((n) => edgesOf(d, n.id)));

  sec('7b · Replacing a shared document warns before it is confirmed');
  await p.evaluate(async () => { await fetch('/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'nexus' }, body: JSON.stringify({ label: 'Sweep link', docIds: ['d_pan'], expiresIn: '7d', maxViews: 2, passcode: 'blue-1234' }) }); });
  await review(p, { name: 'pan-again.png', mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync(path.join(FIX, 'pan-ananya-2.png')), Buffer.from('#share')]) }); s = await state(p);
  await p.click('#up-dup [data-mode=replace]'); await p.waitForSelector('#up-dup-w:not([hidden])', { timeout: 8000 }).catch(() => {});
  const wn = await p.locator('#up-dup-w').innerText().catch(() => '');
  ok(/shared on a link/.test(wn) && /Sweep link/.test(wn) && /takes it off that link/.test(wn), 'the review names the link that will stop showing it, before anything is confirmed', wn);
  await p.click('.up-foot [data-cancel]'); await p.waitForTimeout(400);
  const lk = await p.evaluate(async () => (await fetch('/api/links', { headers: { 'X-Requested-With': 'nexus' } }).then((x) => x.json())).links.find((l) => l.label === 'Sweep link'));
  ok(lk && lk.status !== 'revoked' && lk.docIds.includes('d_pan'), 'cancelling changes nothing: the link still shows the document', lk && [lk.status, lk.docIds]);

  sec('8 · Layout');
  for (const [w, h] of SIZES.slice(1)) {
    const c2 = await H.ctx(b, { ip: '10.30.' + w % 250 + '.2', viewport: { width: w, height: h }, theme: 'dark' }), q = await c2.newPage(); await H.login(q, S.base, 'owner');
    await review(q, { name: 'pan-' + w + '.png', mimeType: 'image/png', buffer: Buffer.concat([fs.readFileSync(path.join(FIX, 'pan-arun.png')), Buffer.from('#' + w)]) }); await q.waitForTimeout(1500); s = await state(q);
    ok(s.sw <= s.cw, 'no sideways scroll at ' + w + ' px wide', [s.sw, s.cw]); await q.screenshot({ path: SHOTS + '/5-' + w + '.png' }); await c2.close();
  }
  ok(!errs.length, 'no script errors', errs.slice(0, 3));
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (fail ? '\n  ' + bad.join('\n  ') : '')); console.log('screenshots in ' + SHOTS);
  await b.close(); await S.stop(); groq.srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
