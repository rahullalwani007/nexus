/* The final pass: what leaves the server for a cloud AI (names a document shows, a file name), share links when a document is replaced, who a document belongs to
   when the scan cannot say, and the Atlas links after the records change. Runs the real server on a throwaway data folder with the Groq stand-in. Synthetic cards only.
   Run:  node tests/finalpass.test.js   (Node 22.13+; no packages) */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-final-')); process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const PORT = 5000 + Math.floor(Math.random() * 800), BASE = 'http://127.0.0.1:' + PORT;
Object.assign(process.env, { DATA_DIR: scratch, PORT: String(PORT), HOST: '127.0.0.1', APP_URL: BASE, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1' }); /* before any server module is loaded */
['GROQ_API_KEY', 'GROQ_BASE_URL', 'SMTP_HOST', 'TESSERACT_PATH', 'POPPLER_PATH'].forEach((k) => delete process.env[k]);
const standin = require('./groq-standin');
const ROOT = path.resolve(__dirname, '..'), FIX = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n)), E = require('../public/assets/js/engine.js');
let pass = 0, fail = 0, skip = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 400) : '')); } };
const section = (t) => console.log('\n' + t), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 40;
class Client {
  constructor() { this.jar = {}; this.ip = '10.9.0.' + ipN++; }
  headers(extra) { const h = Object.assign({ 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }, extra || {}); if (Object.keys(this.jar).length) h.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; '); return h; }
  async fin(r) {
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; return { status: r.status, data: ct.includes('json') ? await r.json().catch(() => null) : Buffer.from(await r.arrayBuffer()) };
  }
  async req(method, p, body) { const h = this.headers(body !== undefined ? { 'Content-Type': 'application/json' } : {}); return this.fin(await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined })); }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b === undefined ? {} : b); } del(p) { return this.req('DELETE', p); }
  async raw(p, name, buf, extra) { return this.fin(await fetch(BASE + p, { method: 'POST', headers: this.headers(Object.assign({ 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, extra || {})), body: buf })); }
  analyse(name, buf) { return this.raw('/api/docs/analyse', name, buf); }   /* the review flow */
  quick(name, buf) { return this.raw('/api/docs', name, buf); }              /* quick add: no review screen */
  approve(id, body) { return this.post('/api/docs/pending/' + id + '/approve', body); }
  async graph() { const r = await this.get('/api/bootstrap'); return { nodes: r.data.ws.nodes, edges: r.data.ws.edges, score: r.data.score.score, policy: JSON.stringify([r.data.ws.policy, r.data.ws.customPolicy, r.data.contacts.map((c) => [c.id, c.role, c.status])]), contacts: r.data.contacts }; }
}
const edgesOf = (g, id) => g.edges.filter((e) => e.a === id || e.b === id).map((e) => e.a + ' -' + e.rel + '-> ' + e.b);
const docs = (g, slot) => g.nodes.filter((n) => n.type === 'document' && E.slotOf(n) === slot);
const copy = (buf, tag) => Buffer.concat([buf, Buffer.from('#' + tag)]);   /* the same picture as a different file */
const panText = (name, num, extra) => Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\n' + num + '\nName\n' + name + '\n' + (extra || '') + 'Date of Birth\n02/04/1995\n');

async function main() {
  const gq = await standin.start(E); process.env.GROQ_API_KEY = 'test-key'; process.env.GROQ_BASE_URL = gq.url; process.env.AI_TOKENS_PER_MINUTE = '900000';
  require('../server/index.js');
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + '/login.html')).status === 200) break; } catch (e) { /* not up yet */ } await sleep(100); }
  const ocr = require('../server/ocr'), have = await ocr.available(), canRead = have.tesseract; const D = require('../server/domain'), db = require('../server/db');
  const pic = (n, name, num, extra) => (canRead ? FIX(n) : panText(name, num, extra));
  const nm = (n) => (canRead ? n : n.replace('.png', '.txt'));
  const Dm = new Client(); await Dm.post('/api/auth/demo', { role: 'owner' });   /* the demo owner has the cloud AI switched on */

  section('Privacy: a name NEXUS has never been told is hidden before anything goes to the AI');
  gq.requests.length = 0;
  let r = await Dm.analyse(nm('pan-arun.png'), pic('pan-arun.png', 'ARUN BARGESH', 'BQRSP5732T', "Father's Name\nRAMESH BARGESH\n"));
  ok(r.status === 200, 'the card is read', r.status);
  const sent = gq.requests.map((q) => q.raw).join('\n');
  ok(gq.requests.length >= 1, 'the AI was asked to sort the document (the privacy path is really exercised)', gq.requests.length);
  ok(!/ARUN|BARGESH|RAMESH/i.test(sent), 'the holder’s name and the father’s name are not in what was sent', sent.match(/.{0,30}(ARUN|BARGESH|RAMESH).{0,30}/i));
  ok(!/BQRSP5732T/.test(sent), 'the card number is not in it either');
  ok(r.data && r.data.holder && r.data.holder.type === 'other' && /Arun Bargesh/i.test(r.data.holder.name || ''), 'the original name is kept locally and still suggested as the owner', r.data && r.data.holder);
  gq.requests.length = 0;
  await Dm.analyse('arun_bargesh_pan.txt', Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\nBQRSP5732T\nName\nARUN BARGESH\nFather\'s Name\nRAMESH BARGESH\n'));
  ok(gq.requests.length >= 1 && !/arun|bargesh|ramesh/i.test(gq.requests.map((q) => q.raw).join('\n')), 'a file name made of the person’s name is hidden too', gq.requests.length);
  const P = require('../server/privacy');
  const show = (t, n) => P.redact(t, { names: n || [] }).text;
  ok(!/Sunita|Rakesh|Vikram/.test(show("Name: Sunita Verma\nFather's Name: Rakesh Verma\nHusband's Name: Vikram Verma")), 'holder, father and husband are hidden', show("Name: Sunita Verma\nFather's Name: Rakesh Verma\nHusband's Name: Vikram Verma"));
  ok(!/IYER|MEERA|KRISHNA|SAVITHRI/.test(show('Surname\nIYER\nGiven Name(s)\nMEERA LAKSHMI\nName of Father/Legal Guardian\nKRISHNA IYER\nName of Mother\nSAVITHRI IYER')), 'a passport page: surname, given names, father and mother are hidden');
  ok(!/Kavita|Bargesh/.test(show('Dear Mr. Arun Bargesh,\nNominee: Smt. Kavita Bargesh')), 'a salutation and a nominee are hidden');
  ok(/HDFC Bank/.test(show('Bank Name: HDFC Bank\nPlace of issue: Pune')) && /Gold Plus/.test(show('The plan is Gold Plus')), 'ordinary words are left alone');
  ok(P.redact('Name: Sunita Verma', { names: [], people: false }).text.includes('Sunita'), 'the automatic name reading can be switched off for a caller that must keep text whole');
  const back = P.redact("Name\nSunita Verma\n", {}); ok(Object.values(back.map).includes('Sunita Verma'), 'the real name is kept in the local placeholder map, so the reply shown to the owner can use it');

  section('Privacy: a document question, the same on every page of the document');
  const ai = require('../server/ai'), did = (await Dm.get('/api/auth/me')).data.user.id;
  const passage = [{ doc: 'd1', title: 'PAN card', page: 3, text: 'On page three the holder’s father, RAMESH BARGESH, is listed again with no label next to it.' }];
  gq.requests.length = 0; await ai.docAnswer('who is listed', passage, { names: [], userId: did });
  ok(/RAMESH/.test(gq.requests.map((q) => q.raw).join('')), 'without the document’s own names, a name on a later page with no label would go out (this is why the whole document is read first)');
  gq.requests.length = 0; await ai.docAnswer('who is listed', passage, { names: [], docNames: { d1: ['RAMESH BARGESH'] }, userId: did });
  ok(gq.requests.length === 1 && !/RAMESH|BARGESH/.test(gq.requests.map((q) => q.raw).join('')), 'with the names read from the whole document, that passage is hidden too');
  D.aiNames({ id: did, name: 'Ananya Rao' }); ok(D.aiNames({ id: did, name: 'Ananya Rao' }).some((n) => /Ananya/.test(n)), 'the owner’s own name is always hidden');
  const A0 = new Client(); await A0.post('/api/auth/register', { name: 'Test Owner', email: 'names.own@example.com', password: 'Sunrise#2026' });
  const a0id = (await A0.get('/api/auth/me')).data.user.id;
  const ws0 = D.getWs(a0id); ws0.nodes.push({ id: 'd_u1', type: 'document', cat: 'identity', label: 'PAN card (Arun)', holder: 'x:arun-bargesh', holderName: 'Arun Bargesh' }); D.saveWs(a0id, ws0);
  ok(D.aiNames({ id: a0id, name: 'Test Owner' }).includes('Arun Bargesh'), 'people a document was filed for are hidden as well, even when they are not trusted contacts');

  /* ---------- share links when a document is replaced ---------- */
  const makeOwner = async (name, mail) => { const c = new Client(); const r = await c.post('/api/auth/register', { name, email: mail, password: 'Sunrise#2026' }); if (r.status !== 200) throw new Error('register failed ' + JSON.stringify(r.data)); return c; };
  const ownerId = async (c) => (await c.get('/api/auth/me')).data.user.id;
  const edgesOf = (g, id) => g.edges.filter((e) => e.a === id || e.b === id).map((e) => e.a + ' -' + e.rel + '-> ' + e.b);
  const copy2 = (buf, tag) => Buffer.concat([buf, Buffer.from('#' + tag)]);
  const filesOf = (id) => { try { return fs.readdirSync(path.join(scratch, 'files', id)).filter((f) => f.endsWith('.bin') && !/^p_/.test(f)); } catch (e) { return []; } };
  const save = async (c, name, buf, body) => { const a = await c.analyse(name, buf); if (a.status !== 200) return a; return c.approve(a.data.id, Object.assign({ label: a.data.label || 'Document', cat: a.data.cat, expires: null, number: a.data.number || '', holder: { type: 'me' } }, body || {})); };
  section('Share links: a replacement is never shown through an old link');
  const S = await makeOwner('Sonal Mehta', 'sonal.share@example.com'), sid = await ownerId(S);
  const panA = pic('pan-ananya.png', 'SONAL MEHTA', 'ABCDE1234F'), panB = copy2(pic('pan-ananya-2.png', 'SONAL MEHTA', 'ABCDE1234F'), 'b');
  let a = await save(S, nm('pan-ananya.png'), panA, { holder: { type: 'me' } });
  const stmt = await save(S, 'statement-oct.txt', Buffer.from('Savings account statement October\nOpening balance 1,000\n'), { holder: { type: 'me' } });
  ok(a.status === 200 && stmt.status === 200, 'a PAN card and a bank statement are saved', [a.status, a.data && a.data.error, stmt.status, stmt.data && stmt.data.error]);
  const panId = a.data.doc.id, stmtId = stmt.data.doc.id;
  const mk = async (ids, label) => (await S.post('/api/links', { docIds: ids, expiresIn: '24h', label })).data.link;
  const shared = await mk([panId, stmtId], 'Landlord'), solo = await mk([panId], 'Bank counter');
  const tokOf = (l) => l.url.split('/s/')[1];
  const V = new Client(), V2 = new Client();
  r = await V.post('/api/public/links/' + tokOf(shared) + '/open', {}); const docsSeen = (r.data.docs || []).map((d) => d.id);
  ok(r.status === 200 && docsSeen.includes(panId) && docsSeen.includes(stmtId), 'a visitor opens the two-document link and sees both documents', r.data);
  await V2.post('/api/public/links/' + tokOf(solo) + '/open', {});
  r = await V.get('/api/public/links/' + tokOf(shared) + '/docs/' + panId + '/preview'); ok(r.status === 200, 'before the replacement the visitor can read the PAN card', r.status);
  r = await S.get('/api/docs/' + panId + '/shares'); ok(r.status === 200 && r.data.links.length === 2 && r.data.links.some((l) => l.label === 'Landlord' && l.others === 1), 'before replacing, the review can list the links that show the card', r.data);
  r = await S.get('/api/docs/' + stmtId + '/shares'); ok(r.data.links.length === 1, 'and a document on one link lists only that link', r.data);

  /* a replacement that fails changes nothing */
  const before = filesOf(sid).length, beforeLink = JSON.stringify((await S.get('/api/links')).data.links.map((l) => [l.id, l.status, l.docIds]));
  const an = await S.analyse(nm('pan-ananya-2.png'), panB);
  const realTx = db.tx; db.tx = () => { throw new Error('simulated disk failure'); };
  r = await S.approve(an.data.id, { label: 'PAN card', cat: 'identity', expires: null, number: '', holder: { type: 'me' }, mode: 'replace' });
  db.tx = realTx;
  ok(r.status >= 400, 'a replacement that fails is reported', r.status);
  ok(JSON.stringify((await S.get('/api/links')).data.links.map((l) => [l.id, l.status, l.docIds])) === beforeLink, 'a failed replacement leaves every share link exactly as it was');
  ok(filesOf(sid).length === before, 'and the original file is still there');
  r = await V.get('/api/public/links/' + tokOf(shared) + '/docs/' + panId + '/preview'); ok(r.status === 200, 'so the visitor still reads the original card', r.status);

  /* the real replacement, with the explicit choice */
  r = await S.approve(an.data.id, { label: 'PAN card', cat: 'identity', expires: null, number: '', holder: { type: 'me' } }); ok(r.status === 409 && r.data.code === 'choose', 'a replacement still needs the explicit choice', r.status);
  r = await S.approve(an.data.id, { label: 'PAN card', cat: 'identity', expires: null, number: '', holder: { type: 'me' }, mode: 'replace' });
  ok(r.status === 200 && r.data.unshared && r.data.unshared.length === 2, 'the reply says which links the card was taken off', r.data && r.data.unshared);
  let L = (await S.get('/api/links')).data.links; const lm = L.find((l) => l.id === shared.id), ls = L.find((l) => l.id === solo.id);
  ok(lm.status === 'active' && lm.docIds.join() === [stmtId].join(), 'the two-document link stays on, with only the statement', lm);
  ok(ls.status === 'revoked' && ls.docIds.length === 0, 'the one-document link is turned off: nothing left to show', ls);
  r = await V.get('/api/public/links/' + tokOf(shared) + '/docs/' + panId + '/preview'); ok(r.status === 404, 'the visitor who already had the link open can no longer read the card', r.status);
  r = await V.get('/api/public/links/' + tokOf(shared) + '/docs/' + panId + '/file'); ok(r.status === 404, 'nor download it', r.status);
  r = await V.get('/api/public/links/' + tokOf(shared) + '/docs/' + stmtId + '/preview'); ok(r.status === 200, 'the statement on the same link still opens', r.status);
  r = await V2.get('/api/public/links/' + tokOf(solo) + '/docs/' + panId + '/preview'); ok(r.status >= 400, 'the turned-off link opens nothing', r.status);
  r = await V.post('/api/public/links/' + tokOf(shared) + '/open', {}); ok(r.status === 200 && r.data.docs.map((d) => d.id).join() === stmtId, 'opening the shared link again lists only the statement', r.data.docs && r.data.docs.map((d) => d.id));
  ok(/link\.docs\.removed/.test(JSON.stringify((await S.get('/api/audit')).data)), 'the audit trail records that the card was taken off the links');

  /* keeping both adds a new card and does not touch the links */
  const sharedAgain = await mk([panId], 'Passport office'); const beforeK = JSON.stringify((await S.get('/api/links')).data.links.map((l) => [l.id, l.status, l.docIds]));
  const an3 = await S.analyse(nm('pan-ananya-newnum.png'), copy2(pic('pan-ananya-newnum.png', 'SONAL MEHTA', 'ZXCVB9876K'), 'c'));
  r = await S.approve(an3.data.id, { label: 'Second PAN', cat: 'identity', expires: null, number: '', holder: { type: 'me' }, mode: 'keep' });
  ok(r.status === 200 && (!r.data.unshared || r.data.unshared.length === 0), 'keeping both removes nothing from any link');
  ok(JSON.stringify((await S.get('/api/links')).data.links.map((l) => [l.id, l.status, l.docIds])) === beforeK, 'every link is as it was');

  /* deleting a card also takes it off links: the next card of that kind reuses its id */
  r = await S.del('/api/docs/' + panId); ok(r.status === 200, 'the card is deleted');
  L = (await S.get('/api/links')).data.links; ok(L.find((l) => l.id === sharedAgain.id).status === 'revoked', 'a link that only showed it is turned off');
  const again = await save(S, nm('pan-ananya.png'), copy2(panA, 'again'), { holder: { type: 'me' }, mode: 'keep' });
  ok(again.status === 200 && !(await S.get('/api/links')).data.links.some((l) => l.docIds.includes(again.data.doc.id) && l.status === 'active'), 'a new card does not appear on an old link, even if it takes the same id', [again.status, again.data && again.data.error, again.data && again.data.doc && again.data.doc.id]);
  ok(again.status === 200 && again.data.doc.id === panId, 'the new card really did take the same id (so this check is meaningful)', again.data && again.data.doc && again.data.doc.id);
  const other = new Client(); const O = await makeOwner('Other Person', 'other.share@example.com');
  ok((await O.get('/api/docs/' + panId + '/shares')).data.links.length === 0, 'one account cannot see another account’s links through this check');

  /* ---------- whose document, when the scan cannot say ---------- */
  section('Whose document: not assumed when the scan cannot say');
  const W = await makeOwner('Ananya Rao', 'ananya.who@example.com');
  const noName = (num) => Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\n' + num + '\nDate of Birth\n02/04/1995\n');
  r = await W.analyse('card-a.txt', noName('QWERT1234Y'));
  ok(r.status === 200 && r.data.holder.type === 'unknown', 'an identity card with no readable name is "unknown", not "you"', r.data.holder);
  r = await W.analyse('card-b.txt', Buffer.from('INCOME TAX DEPARTMENT\nPermanent Account Number\nQWERT1234Y\nName\nANANYA\nDate of Birth\n02/04/1995\n'));
  ok(r.data.holder.type === 'me' && r.data.holder.sure === false, 'a first name alone is only a match to check, not a sure one', r.data.holder);
  r = await W.analyse('card-c.txt', panText('ANANYA RAO', 'QWERT1234Y')); ok(r.data.holder.type === 'me' && r.data.holder.sure === true, 'the full name is a sure match', r.data.holder);
  const mC = (await W.post('/api/contacts', { name: 'Meera Rao', email: 'meera.who@example.com', role: 'family', relation: 'Mother' })).data;
  r = await W.analyse('card-d.txt', panText('MEERA RAJ', 'MNBVC1234Z')); ok(r.data.holder.type === 'other', 'a different surname is another person, not "Meera Rao"', r.data.holder);
  r = await W.analyse('card-e.txt', panText('MEERA RAO', 'MNBVC5678Z')); ok(r.data.holder.type === 'contact' && r.data.holder.sure === true, 'the contact’s exact name is matched to her', r.data.holder);
  r = await W.analyse('statement-m.txt', Buffer.from('Savings account statement\nAccount Holder: Meera Rao\nOpening balance 1,000\n')); ok(r.data.holder.type === 'contact', 'a statement that names a trusted contact as the holder suggests her', r.data.holder);
  r = await W.analyse('statement-z.txt', Buffer.from('Savings account statement\nAccount Holder: Zed Person\nOpening balance 2,000\n')); ok(r.data.holder.type === 'me' && r.data.holder.assumed === true, 'a statement naming nobody NEXUS knows is not turned into a new person; it is flagged as an unconfirmed default', r.data.holder);
  /* quick add: no review screen, so the first card is filed under the owner and says so; a second is refused */
  r = await W.quick('card-a2.txt', noName('QWERT1234Y')); ok(r.status === 200 && r.data.ownerAssumed === true, 'quick add of a nameless card files it under the owner and says it did', [r.status, r.data && r.data.error]);
  r = await W.quick('card-a3.txt', noName('PLMKO9876N')); ok(r.status === 409 && r.data.code === 'duplicate', 'a second nameless card is not silently added or replaced', [r.status, r.data && r.data.code]);
  section('Atlas: other people never become extra person nodes');
  const persons0 = (await W.graph()).nodes.filter((n) => n.type === 'person').length;
  for (let i = 0; i < 3; i++) { const kind = ['PAN', 'Driving licence', 'Passport'][i], txt = [panText('ARUN BARGESH', 'BQRSP573' + i + 'T'), Buffer.from('DRIVING LICENCE\nName: Arun Bargesh\nDL No: MH0120200012345\nValid till 2031-01-01'), Buffer.from('PASSPORT\nSurname\nBARGESH\nGiven Name(s)\nARUN\nPassport No: K1234567')][i];
    const an = await W.analyse('arun-' + kind + '.txt', txt); const rr = await W.approve(an.data.id, { label: kind, cat: an.data.cat, expires: null, number: '', holder: { type: 'other', name: 'Arun Bargesh' } }); if (rr.status !== 200) console.log('   ', kind, rr.status, rr.data && rr.data.error); }
  const gA = await W.graph(); const arun = gA.nodes.filter((n) => n.holder && /^x:/.test(n.holder));
  ok(arun.length === 3 && new Set(arun.map((n) => n.holder)).size === 1, 'three documents for one stranger share one holder key', arun.map((n) => n.holder));
  ok(gA.nodes.filter((n) => n.type === 'person').length === persons0, 'and add no person node to Atlas');
  const sameDocs = new Set(arun.map((n) => n.id)); ok(!gA.edges.some((e) => (sameDocs.has(e.a) || sameDocs.has(e.b)) && !(sameDocs.has(e.a) && sameDocs.has(e.b)) && e.a !== 'me' && e.b !== 'me'), 'their links go only to each other (and the keeper)', arun.map((n) => edgesOf(gA, n.id)));

  /* ---------- Atlas keeps up when the records change ---------- */
  section('Atlas: records added in any order, replaced, deleted');
  const T = await makeOwner('Tara Nair', 'tara.atlas@example.com');
  const nodeById = (g, id) => g.nodes.find((n) => n.id === id);
  const neighbours = (g, id) => g.edges.filter((e) => e.a === id || e.b === id).map((e) => (e.a === id ? e.b : e.a)).map((x) => nodeById(g, x)).filter(Boolean);
  /* what the review promises ("Will link to") and what is really made, compared for each upload */
  const promised = async (spec, name, txt, body) => {
    const g0 = await T.graph(), plan = E.planLinks(g0.nodes, spec, '_new'), an = await T.analyse(name, txt);
    const rr = await T.approve(an.data.id, Object.assign({ label: an.data.label, cat: an.data.cat, expires: null, number: '', holder: { type: 'me' } }, body || {}));
    if (rr.status !== 200) return { err: rr.data };
    const g1 = await T.graph(), mine = neighbours(g1, rr.data.doc.id).filter((n) => n.type !== 'deadline').map((n) => n.label).sort(), said = plan.targets.map((t) => t.label).sort();
    return { said, made: mine, same: JSON.stringify(said) === JSON.stringify(mine), id: rr.data.doc.id };
  };
  let pr = await promised({ slot: 'd_bank_stmt', cat: 'financial', holder: null }, 'statement-1.txt', Buffer.from('Savings account statement October\nOpening balance 5,000\n'));
  ok(pr.same && pr.made.length >= 2, 'a first bank statement: the review’s "Will link to" is exactly what is made', pr);
  let gT = await T.graph(); const bankNode = gT.nodes.find((n) => n.type === 'account');
  ok(bankNode && bankNode.derived === true, 'the savings account it implies is marked as inferred, not as something the person added', bankNode);
  const nBefore = gT.nodes.length;
  r = await T.post('/api/nodes', { type: 'account', label: 'HDFC Savings', sub: 'Salary account' });
  gT = await T.graph();
  ok(r.status === 200 && r.data.adopted === true && gT.nodes.length === nBefore && gT.nodes.filter((n) => n.type === 'account').length === 1, 'adding the real account afterwards takes over the inferred one instead of making a second', gT.nodes.filter((n) => n.type === 'account').map((n) => n.label));
  const acc = gT.nodes.find((n) => n.type === 'account'); ok(acc.label === 'HDFC Savings' && !acc.derived && acc.manual === true, 'it carries the person’s own name and is now theirs', acc);
  ok(neighbours(gT, acc.id).some((n) => n.type === 'document' && /statement/i.test(n.label)), 'the statement stays linked to it');
  r = await T.post('/api/nodes', { type: 'account', label: 'Credit card', sub: '' }); gT = await T.graph();
  ok(r.status === 200 && !r.data.adopted && gT.nodes.filter((n) => n.type === 'account').length === 2, 'an account nothing implied is simply added');
  /* a second statement and the tax return find the same account */
  pr = await promised({ slot: 'd_bank_stmt', cat: 'financial', holder: null }, 'statement-2.txt', Buffer.from('Savings account statement November\nOpening balance 7,000\n'));
  ok(pr.same && pr.made.some((l) => l === 'HDFC Savings'), 'a second statement links to the same account and promises exactly that', pr);
  ok((await T.graph()).nodes.filter((n) => n.type === 'account' && /saving/i.test(n.label)).length === 1, 'and no extra account appears');
  pr = await promised({ slot: 'd_itr', cat: 'financial', holder: null }, 'itr-fy26.txt', Buffer.from('Income Tax Return Acknowledgement\nAssessment Year 2026-27\nITR-1\n'));
  ok(pr.same && pr.made.includes('HDFC Savings'), 'a tax return filed after the account exists is linked to it, and the review said so', pr);
  /* a relative’s statement is not tied to the owner’s account */
  const mT = (await T.post('/api/contacts', { name: 'Gita Nair', email: 'gita.atlas@example.com', role: 'family', relation: 'Mother' })).data;
  pr = await promised({ slot: 'd_bank_stmt', cat: 'financial', holder: { type: 'contact', id: 'c_gita', name: 'Gita Nair' } }, 'gita-statement.txt', Buffer.from('Savings account statement\nAccount Holder: Gita Nair\n'), { holder: { type: 'contact', id: (await T.get('/api/bootstrap')).data.contacts.find((c) => c.name === 'Gita Nair').node_id || 'c_gita', name: 'Gita Nair' } });
  gT = await T.graph(); const gita = gT.nodes.find((n) => n.holderName === 'Gita Nair');
  ok(gita && !neighbours(gT, gita.id).some((n) => n.id === acc.id || n.id === 'd_itr'), 'her statement is not linked to your account or tax return', gita && neighbours(gT, gita.id).map((n) => n.label));
  /* deleting */
  const stmtDocs = gT.nodes.filter((n) => n.type === 'document' && /statement/i.test(n.label) && !n.holder);
  for (const d of stmtDocs) await T.del('/api/docs/' + d.id);
  gT = await T.graph(); ok(gT.nodes.some((n) => n.id === acc.id), 'deleting the statements keeps an account the person added themselves');
  const U2 = await makeOwner('Uma Pillai', 'uma.atlas@example.com');
  const an2 = await U2.analyse('stmt.txt', Buffer.from('Savings account statement\nOpening balance 1\n')); const ap2 = await U2.approve(an2.data.id, { label: 'Statement', cat: an2.data.cat, expires: null, number: '', holder: { type: 'me' } });
  ok((await U2.graph()).nodes.some((n) => n.derived), 'an inferred account exists after the first statement');
  await U2.del('/api/docs/' + ap2.data.doc.id); const gU = await U2.graph();
  ok(!gU.nodes.some((n) => n.derived) && gU.edges.every((e) => gU.nodes.some((n) => n.id === e.a) && gU.nodes.some((n) => n.id === e.b)), 'deleting the only document that implied it removes the inferred account and every link to it', gU.nodes.map((n) => n.id));
  ok(gU.nodes.length === 1 && gU.nodes[0].id === 'me', 'an empty account is back to just the owner');
  /* no duplicate edges, no stray links, anywhere */
  const dupe = (g) => { const k = g.edges.map((e) => e.a + '|' + e.b + '|' + e.rel); return k.length - new Set(k).size; };
  ok(dupe(await T.graph()) === 0 && dupe(await U2.graph()) === 0, 'no edge is ever listed twice');

  /* ---------- scenarios: what is certain, what is a guess, and nothing is declared ---------- */
  section('Scenarios: directly, possibly and indirectly affected');
  const Fm = new Client(); await Fm.post('/api/auth/demo', { role: 'contact' }); const mailBefore = db.get('SELECT COUNT(*) AS n FROM outbox WHERE kind LIKE ?', '%emergency%').n;
  const modeOf = async () => ((await Fm.get('/api/shared')).data.shares[0] || {}).mode;
  ok((await modeOf()) === 'day', 'before anything, the contact sees the day-to-day view');
  r = await Dm.post('/api/scenario/analyse', { text: 'I lost my phone and wallet while travelling. My Aadhaar, debit card and SIM card were inside.' });
  const dIds = (r.data.direct || []).map((x) => x.id), mIds = (r.data.maybe || []).map((x) => x.id);
  ok(r.status === 200 && dIds.includes('d_aadhaar') && dIds.includes('a_phone'), 'what the person named is directly affected: the ID, the phone', dIds);
  ok(!dIds.includes('d_pan') && !dIds.includes('d_dl'), 'the PAN card and driving licence are not treated as lost just because wallets usually hold them', dIds);
  ok(mIds.includes('d_pan') && mIds.includes('d_dl'), 'they are offered as possibly affected, for the person to tick', mIds);
  ok(!dIds.includes('ac_card') && !dIds.includes('ac_upi'), 'a debit card does not drag in the credit card or UPI as certain losses', dIds);
  r = await Dm.post('/api/scenario/analyse', { text: 'My wallet was stolen' }); ok((r.data.direct || []).length === 0 && (r.data.maybe || []).length >= 3, 'a lost wallet alone names nothing for certain and suggests what it may have held', [r.data.direct, (r.data.maybe || []).length]);
  r = await Dm.post('/api/scenario/analyse', { text: 'My laptop was stolen from the car' }); ok((r.data.direct || []).some((x) => x.id === 'a_laptop') && !(r.data.direct || []).some((x) => x.id === 'a_car'), 'a car named only as the place is not treated as stolen', (r.data.direct || []).map((x) => x.id));
  r = await Dm.post('/api/scenario/analyse', { text: 'My car was stolen' }); ok((r.data.direct || []).some((x) => x.id === 'a_car'), 'a car that was itself stolen is', (r.data.direct || []).map((x) => x.id));
  const bs = (await Dm.get('/api/bootstrap')).data;
  ok(!bs.ws.emergency.active && (await modeOf()) === 'day', 'analysing scenarios declares nothing and changes nobody’s access');
  ok(db.get('SELECT COUNT(*) AS n FROM outbox WHERE kind LIKE ?', '%emergency%').n === mailBefore, 'and no emergency message is sent to anyone');
  r = await Dm.post('/api/emergency/declare', { scenario: 'lost-phone', ctx: { note: 'finalpass' } }); ok(r.status === 200 && (await modeOf()) === 'emergency', 'declaring is a separate, explicit call: only then does the contact’s view open up', r.status);
  r = await Dm.post('/api/emergency/end', { outcome: 'resolved' }); ok(r.status === 200 && (await modeOf()) === 'day', 'ending it puts the contact back on the day-to-day view straight away');
  ok(!(await Dm.get('/api/bootstrap')).data.ws.emergency.active, 'and the owner’s own dashboard data says no emergency is active');

  /* ---------- the assistant, with documents that belong to different people ---------- */
  section('Assistant: whose documents, without guessing relationships');
  const Q = await makeOwner('Ananya Rao', 'ananya.chat@example.com');
  const qsave = (name, txt, body) => save(Q, name, Buffer.from(txt), body);
  await Q.post('/api/contacts', { name: 'Suresh Rao', email: 'dad.chat@example.com', role: 'family', relation: 'Father' });
  await Q.post('/api/contacts', { name: 'Meera Rao', email: 'mum.chat@example.com', role: 'family' });
  const bootQ = (await Q.get('/api/bootstrap')).data, dadId = bootQ.contacts.find((c) => c.name === 'Suresh Rao').node_id, momId = bootQ.contacts.find((c) => c.name === 'Meera Rao').node_id;
  const pn = (nme, num) => 'INCOME TAX DEPARTMENT\nPermanent Account Number\n' + num + '\nName\n' + nme + '\nDate of Birth\n01/01/1980\n';
  await qsave('pan-own.txt', pn('ANANYA RAO', 'ABCDE1234F'), { label: 'PAN card', holder: { type: 'me' } });
  await qsave('passport.txt', 'PASSPORT\nSurname\nRAO\nGiven Name(s)\nANANYA\nPassport No K1234567\n', { label: 'Passport', holder: { type: 'me' } });
  await qsave('health.txt', 'Health insurance policy\nValid till 2027-01-15\nInsured: Ananya Rao\n', { label: 'Health insurance', expires: '2027-01-15', holder: { type: 'me' } });
  await qsave('pan-dad.txt', pn('SURESH RAO', 'SURPS5555R'), { label: 'PAN card (Suresh)', holder: { type: 'contact', id: dadId, name: 'Suresh Rao' } });
  await qsave('pan-mom.txt', pn('MEERA RAO', 'MEERP4444R'), { label: 'PAN card (Meera)', holder: { type: 'contact', id: momId, name: 'Meera Rao' } });
  await qsave('pan-arun.txt', pn('ARUN BARGESH', 'BQRSP5732T'), { label: 'PAN card (Arun)', holder: { type: 'other', name: 'Arun Bargesh' } });
  let conv = null;
  const ask = async (m) => { const x = await Q.post('/api/assistant/chat', { message: m, conversation: conv }); conv = (x.data && x.data.conversation) || conv; return x.data || {}; };
  const plain = (t) => String(t || '').replace(/\*\*/g, '');
  let a2 = await ask('What documents do I have?'); ok(/6 documents/.test(plain(a2.text)) && /3 documents are yours/.test(plain(a2.text)) && /Suresh Rao/.test(a2.text) && /Arun Bargesh/.test(a2.text), 'the inventory says how many are yours and how many are kept for others, and for whom', a2.text);
  a2 = await ask('Which documents belong to me?'); ok(/3 documents/.test(plain(a2.text)) && !/Suresh|Arun/.test(a2.text) && a2.refs.length === 3, 'my documents are only mine, with clickable references', a2);
  a2 = await ask('Which documents belong to my family members?'); ok(/Suresh Rao/.test(a2.text) && /Meera Rao/.test(a2.text) && !/Arun/.test(a2.text) && /your father/.test(a2.text) && !/your mother/.test(a2.text), 'family documents list the two contacts; a relation is said only where it was stored', a2.text);
  a2 = await ask('Show my father\'s documents.'); ok(/Suresh Rao/.test(a2.text) && /your father/.test(a2.text) && a2.refs.length === 1 && a2.refs[0].id !== 'd_pan', 'my father’s documents are his, found through the stored relation', a2);
  a2 = await ask('Show my mother\'s documents.'); ok(/None of your trusted contacts is listed as your mother/.test(a2.text) && !/documents? filed for/.test(a2.text), 'no relationship is assumed: nobody is stored as my mother', a2.text);
  a2 = await ask('Show Arun\'s documents'); ok(/Arun Bargesh/.test(a2.text) && /not a trusted contact/.test(a2.text) && a2.refs.length === 1, 'a person who is not a contact is found by name', a2.text);
  a2 = await ask('Who can access my PAN card?'); ok(a2.refs.length >= 1 && a2.refs[0].id === 'd_pan', 'my PAN card is mine, not my father’s', a2.refs);
  a2 = await ask('Which records depend on my phone?'); ok(/do not see a .*phone/.test(a2.text) && !/Suresh/.test(a2.text), 'a phone that is not recorded is said not to be recorded, not guessed', a2.text);
  a2 = await ask('What happens if I lose my wallet?'); ok(/Possibly affected/.test(a2.text) && !/Directly affected/.test(a2.text) && /cannot tell/.test(a2.text), 'a lost wallet is a list of possibilities, not of certainties', a2.text);
  ok(!/Suresh|Meera|Arun/.test(a2.text), 'and other people’s documents are never part of my wallet', a2.text);
  a2 = await ask('How many documents do I have?'); ok(/yours/.test(a2.text) && /kept for other people/.test(a2.text), 'a count says how many are mine and how many are kept for others', a2.text);
  conv = null; a2 = await ask('Show me the health insurance'); a2 = await ask('What about the other one?'); ok(/no other/.test(a2.text) && /Health insurance/.test(a2.text), '"the other one" with nothing else of that kind says so instead of guessing', a2.text);
  conv = null; a2 = await ask('What about the other one?'); ok(/Which one do you mean/.test(a2.text), 'and with no earlier document it asks which one', a2.text);
  a2 = await ask('Show me the PAN card'); a2 = await ask('What about the other one?'); ok(a2.refs && a2.refs.length >= 1 && /kept for|yours/.test(a2.text), 'for a document that exists for several people, "the other one" names whose it is', a2.text);
  ok(a2.ai && a2.ai.used === false, 'with the cloud AI off, the answer says it was made on this device', a2.ai);

  /* ---------- a brand-new account against the demo account ---------- */
  section('A brand-new account: empty, honest, and nothing borrowed from the demo');
  const N0 = await makeOwner('Ravi Kumar', 'ravi.new@example.com'), nb = (await N0.get('/api/bootstrap')).data;
  ok(nb.ws.nodes.length === 1 && nb.ws.nodes[0].id === 'me' && nb.ws.nodes[0].label === 'Ravi Kumar' && nb.ws.edges.length === 0, 'the Atlas holds only you', nb.ws.nodes.map((n) => n.id));
  ok(nb.contacts.length === 0 && nb.score.score === 0, 'no contacts, and a readiness score of zero', { contacts: nb.contacts.length, score: nb.score && nb.score.score });
  ok(!/Ananya|Karthik|Priya|Iyer|Ramesh Nair|TechMart|SecureLife/.test(JSON.stringify(nb)), 'nothing from the demo is in what the page is given (no sample person, record or company)');
  const firstList = (d) => { const k = Object.keys(d || {}).find((x) => Array.isArray(d[x])); return k ? d[k] : null; };
  for (const pth of ['/api/letters', '/api/links', '/api/drills']) { const x = await N0.get(pth), l = firstList(x.data); ok(x.status === 200 && l && l.length === 0, pth + ' starts empty', [x.status, l && l.length]); }
  ok(nb.ws.emergency && nb.ws.emergency.active === false, 'no emergency is active');
  conv = null;
  const askN = async (m) => { const x = await N0.post('/api/assistant/chat', { message: m, conversation: conv }); conv = (x.data && x.data.conversation) || conv; return x.data || {}; };
  for (const [q, re, what] of [['What documents do I have?', /vault is empty|no documents/i, 'says the Vault is empty, and how to start'], ['Which documents expire in the next 30 days?', /nothing|no document|none/i, 'finds nothing expiring and invents nothing'],
    ['How can I improve my readiness score?', /add|upload|contact/i, 'points at a first step, with no invented number'], ['What if I lose my wallet?', /no |not |nothing|cannot|could not/i, 'has no records to name'], ['Who can access my PAN card?', /no |not |could not/i, 'says no PAN card is on file']]) {
    const x = await askN(q); ok(x.text && re.test(x.text) && !/Ananya|Karthik|Meera|Priya|Singapore|Health insurance policy/.test(x.text), 'assistant: ' + q + ' ' + what, x.text);
  }
  r = await N0.post('/api/scenario/analyse', { text: 'I lost my wallet and phone' }); ok(r.status === 200 && (r.data.direct || []).length === 0 && (r.data.maybe || []).length === 0, 'a drill on an empty account names nothing', [r.data.direct, r.data.maybe]);
  const up1 = await save(N0, 'pan-ravi.txt', Buffer.from(pn('RAVI KUMAR', 'RAVIK1234Q')), { label: 'PAN card', holder: { type: 'me' } });
  ok(up1.status === 200, 'the first upload works', up1.data && up1.data.error);
  r = await N0.post('/api/contacts', { name: 'Anita Kumar', email: 'anita.new@example.com', role: 'family', relation: 'Sister' }); ok(r.status === 200 || r.status === 201, 'the first contact works', r.data);
  const nb2 = (await N0.get('/api/bootstrap')).data, deg = {}; nb2.ws.edges.forEach((e) => { deg[e.a] = 1; deg[e.b] = 1; });
  ok(nb2.ws.nodes.some((n) => n.label === 'Anita Kumar') && nb2.ws.nodes.some((n) => n.type === 'document') && nb2.ws.nodes.every((n) => deg[n.id]) && nb2.ws.nodes.length <= 4, 'the small Atlas is me, my PAN card and my contact, all connected and nothing else', nb2.ws.nodes.map((n) => n.label));
  ok(nb2.score.score > 0 && !/Ananya/.test(JSON.stringify(nb2)), 'the score has moved because of real records only');

  section('The demo reset after a real replacement');
  const demoId = await ownerId(Dm), snapIds = async () => { const b = (await Dm.get('/api/bootstrap')).data; return { ids: b.ws.nodes.map((n) => n.id).sort().join(), pass: b.ws.nodes.find((n) => n.id === 'd_passport'), score: b.score.score, n: (await Dm.get('/api/notifications')).data }; };
  await Dm.post('/api/me/reset-demo'); /* the earlier sections used this account, so start from its true starting state */
  const s0 = await snapIds(), f0 = filesOf(demoId).length;
  const rp = await save(Dm, 'passport-new.txt', Buffer.from('PASSPORT\nSurname\nRAO\nGiven Name(s)\nANANYA\nPassport No Z7654321\nDate of expiry 2035-05-05\n'), { label: 'Passport', holder: { type: 'me' }, mode: 'replace' });
  ok(rp.status === 200 && filesOf(demoId).length === f0 + 1, 'a new passport replaced the sample one in the demo owner’s Vault', [rp.status, rp.data && rp.data.error, filesOf(demoId).length, f0]);
  const oldConv = ((await Dm.post('/api/assistant/chat', { message: 'Show me the passport' })).data || {}).conversation;
  r = await Dm.post('/api/me/reset-demo'); ok(r.status === 200, 'reset the demo');
  const s1 = await snapIds();
  ok(filesOf(demoId).length === f0, 'the replacement file is gone after the reset', [filesOf(demoId).length, f0]);
  ok(s1.ids === s0.ids && s1.score === s0.score && s1.pass.number === s0.pass.number && s1.pass.sample === true, 'the records, the score and the passport are as they were at the start', { was: [s0.score, s0.pass.number], now: [s1.score, s1.pass.number] });
  ok(JSON.stringify(s1.n.notifications.map((x) => [x.kind, x.title, x.read])) === JSON.stringify(s0.n.notifications.map((x) => [x.kind, x.title, x.read])), 'and so are the notifications', { was: s0.n.notifications.map((x) => x.title + '|' + x.read), now: s1.n.notifications.map((x) => x.title + '|' + x.read) });
  const x3 = await Dm.post('/api/assistant/chat', { message: 'What about the other one?', conversation: oldConv }); ok(/Which one do you mean/.test(x3.data.text || ''), 'the assistant has forgotten the chat from before the reset', x3.data && x3.data.text);

  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (skip ? ', ' + skip + ' skipped' : '')); if (fail) console.log('Failed:\n  ' + failures.join('\n  '));
  await gq.close(); process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
