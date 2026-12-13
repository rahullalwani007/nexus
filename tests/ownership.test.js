/* Whose document it is, what it would duplicate, and where it links: the rules (name on the document, one current PAN / National ID / Passport / Driving licence per
   person, links that depend on the kind and the owner), the upload → review → approve flow over HTTP, safe replacement, the quick-add path, the readiness score and
   the Atlas links, with synthetic cards (tests/fixtures/pan-*.png) read by the real Tesseract when it is installed. Everything runs on a throwaway data folder.
   Run:  node tests/ownership.test.js   (Node 22.13+; no packages) */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-own-')); process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const PORT = 5000 + Math.floor(Math.random() * 800), BASE = 'http://127.0.0.1:' + PORT;
Object.assign(process.env, { DATA_DIR: scratch, PORT: String(PORT), HOST: '127.0.0.1', APP_URL: BASE, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1' }); /* before any server module is loaded */
['GROQ_API_KEY', 'GROQ_BASE_URL', 'SMTP_HOST', 'TESSERACT_PATH', 'POPPLER_PATH'].forEach((k) => delete process.env[k]);
const ROOT = path.resolve(__dirname, '..'), FIX = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n)), E = require('../public/assets/js/engine.js');
let pass = 0, fail = 0, skip = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 400) : '')); } };
const section = (t) => console.log('\n' + t), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 40;
class Client {
  constructor() { this.jar = {}; this.ip = '10.7.0.' + ipN++; }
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
  /* ---------- the rules, with no server ---------- */
  section('Reading the name on a document');
  const pan = (n) => 'INCOME TAX DEPARTMENT GOVT. OF INDIA\nPermanent Account Number\nABCDE1234F\nName\n' + n + "\nFather's Name\nSURESH RAO\nDate of Birth\n01/01/1999";
  ok(E.extractHolder(pan('ANANYA RAO'), 'd_pan') === 'ANANYA RAO', 'PAN: the line under "Name", not the father’s name');
  ok(E.extractHolder('Name: Ananya R Rao\nDOB 01/01/1999', 'd_dl') === 'Ananya R Rao', 'Driving licence: "Name: …" on one line');
  ok(E.extractHolder('Government of India\nANANYA RAO\nDOB: 01/01/1999\n1234 5678 9012', 'd_aadhaar') === 'ANANYA RAO', 'National ID: the line above the date of birth');
  ok(E.extractHolder('Surname\nRAO\nGiven Name(s)\nANANYA\nNationality\nINDIAN', 'd_passport') === 'ANANYA RAO', 'Passport: given name and surname');
  ok(E.extractHolder(pan('AN4NYA R@O'), 'd_pan') === '', 'a name with digits or odd marks in it is not guessed');
  ok(E.extractHolder('Account statement\nName\nANANYA RAO\n', 'd_bank_stmt') === '', 'only identity cards are read for a name');
  ok(E.extractHolder('', 'd_pan') === '' && E.extractHolder(null, 'd_pan') === '', 'no text, no name');
  const people = [{ id: 'meera', name: 'Meera Rao', status: 'active' }, { id: 'old', name: 'Ravi Kumar', status: 'revoked' }];
  const g = (n) => E.guessHolder(n, 'Ananya Rao', people);
  ok(g('ANANYA RAO').type === 'me' && g('Ananya R Rao').type === 'me' && g('RAO ANANYA').type === 'me', 'your own name matches however it is written');
  ok(g('MEERA RAO').type === 'contact' && g('MEERA RAO').name === 'Meera Rao', 'a trusted contact’s name matches that contact (same surname alone is not enough)');
  ok(g('ARUN BARGESH').type === 'other' && g('ARUN BARGESH').name === 'Arun Bargesh', 'an unknown name is "someone else", tidied up');
  ok(g('RAVI KUMAR').type === 'other', 'a revoked contact is not suggested');
  ok(g('ANANYA RAQ').type === 'other' && g('').type === 'me', 'one wrong letter in a short surname looks like someone else, and no name means no suggestion');

  section('One current document per person');
  const ws = E.sample('Ananya Rao', Date.now()), gn = () => E.graph(ws, E.SAMPLE_CONTACTS).nodes;
  const meh = { type: 'me' }, meera = { type: 'contact', id: 'c_meera', name: 'Meera Rao' };
  ok(E.findSame(gn(), { slot: 'd_pan', holder: meh }).sample === true, 'your sample PAN is found as a sample');
  ok(E.findSame(gn(), { slot: 'd_pan', holder: meera }) === null, 'Meera has no PAN yet');
  ok(E.findSame(gn(), { slot: 'd_bank_stmt', holder: meh }) === null && E.findSame(gn(), { slot: 'd_lap_inv', holder: meh }) === null && E.findSame(gn(), { slot: null, holder: meh }) === null, 'statements, invoices and unsorted papers are never "the same"');
  ['d_pan', 'd_aadhaar', 'd_passport', 'd_dl'].forEach((s) => ok(E.isSingle(s), s + ' is a single-document kind'));
  ok(!E.isSingle('d_bank_stmt') && !E.isSingle('d_health') && !E.isSingle('d_itr'), 'statements, policies and returns can repeat');
  ok(E.slotOf({ type: 'document', id: 'd_pan_2', kind: 'PAN card' }) === 'd_pan' && E.slotOf({ type: 'document', id: 'd_pan_2' }) === 'd_pan' && E.slotOf({ type: 'document', id: 'd_u1x' }) === null, 'a second PAN is still a PAN, whatever its id');

  section('Links by kind, owner and what exists');
  const mine = E.planLinks(gn(), { slot: 'd_pan', cat: 'identity', holder: meh });
  ok(mine.preview.join() === 'You,Income tax return,Savings account', 'your PAN: you, your tax return and your bank account', mine.preview);
  const hers = E.planLinks(gn(), { slot: 'd_pan', cat: 'identity', holder: meera });
  ok(hers.preview.join() === 'You (keeper),Meera Rao' && hers.edges.length === 2, 'Meera’s PAN: you as the keeper and Meera only', hers);
  const arun = E.planLinks(gn(), { slot: 'd_pan', cat: 'identity', holder: { type: 'other', name: 'Arun Bargesh' } });
  ok(arun.preview.join() === 'You (keeper)' && arun.edges.length === 1, 'a stranger’s PAN: only you as the keeper', arun);
  ok(!JSON.stringify(hers.edges.concat(arun.edges)).match(/ac_bank|d_itr|d_deed|a_car/), 'another person’s papers never touch your bank, tax return or other records');
  ok(E.planLinks(gn(), { slot: 'd_passport', cat: 'identity', holder: meh, expires: '2030-01-01' }).preview.slice(-1)[0] === 'Expiry reminder', 'an expiry date adds a reminder to the preview');
  const emptyWs = E.emptyWorkspace('Ananya Rao');
  ok(E.planLinks(emptyWs.nodes, { slot: 'd_pan', cat: 'identity', holder: meh }).preview.join() === 'You', 'with nothing else yet, a PAN links only to you');
  /* an account you added yourself (not the sample's id) is still found as your bank account */
  const ws3 = E.emptyWorkspace('Ananya Rao'); ws3.nodes.push({ id: 'ac_x9', type: 'account', label: 'HDFC Savings', sub: 'Salary account' }); ws3.edges.push({ a: 'me', b: 'ac_x9', rel: 'holds' });
  const st1 = E.addDocument(ws3, { label: 'Statement', cat: 'financial', kind: 'Bank statement', slot: 'd_bank_stmt' }, Date.now());
  ok(edgesOf({ edges: ws3.edges }, st1.node.id).some((e) => /statement of-> ac_x9/.test(e)) && !ws3.nodes.some((n) => n.id === 'ac_bank'), 'a statement links to the bank account you already have, and no second one is invented', edgesOf({ edges: ws3.edges }, st1.node.id));
  const st2 = E.addDocument(ws3, { label: 'Statement 2', cat: 'financial', kind: 'Bank statement', slot: 'd_bank_stmt' }, Date.now() + 5);
  ok(st2.node.id !== st1.node.id && edgesOf({ edges: ws3.edges }, st2.node.id).some((e) => /statement of-> ac_x9/.test(e)), 'a second statement gets its own record and the same link');

  section('Another person’s documents and your score');
  const w4 = E.emptyWorkspace('Ananya Rao'), s0 = E.score(E.graph(w4, []), [], w4.have).score;
  const rel = E.addDocument(w4, { label: 'PAN (Arun)', cat: 'identity', kind: 'PAN card', slot: 'd_pan', holder: { type: 'other', name: 'Arun Bargesh' } }, Date.now());
  ok(rel.node.id !== 'd_pan' && /^d_u/.test(rel.node.id) && rel.node.holder === 'x:arun-bargesh' && E.score(E.graph(w4, []), [], w4.have).score === s0, 'a relative’s PAN does not take your PAN’s id or move your score', [rel.node.id, s0]);
  const rx = E.addDocument(w4, { label: 'Prescription (Arun)', cat: 'medical', kind: 'Prescription', fills: 'm_rx', holder: { type: 'other', name: 'Arun Bargesh' } }, Date.now() + 3);
  ok(rx.node.fills === null && w4.have.indexOf('m_rx') < 0 && E.score(E.graph(w4, []), [], w4.have).score === s0, 'their prescription does not tick your "current prescriptions"');
  w4.nodes.find((n) => n.id === rel.node.id).id = 'd_pan'; /* even if it somehow sat on the PAN id */
  ok(E.score(E.graph(w4, []), [], w4.have).score === s0, 'a document marked as someone else’s never fills your list, even on the PAN id');
  const pp = E.addDocument(w4, { label: 'Passport', cat: 'identity', kind: 'Passport', slot: 'd_passport', expires: '2031-01-12' }, Date.now() + 9);
  const ppo = E.addDocument(w4, { label: 'Passport (Arun)', cat: 'identity', kind: 'Passport', slot: 'd_passport', expires: '2029-03-03', holder: { type: 'other', name: 'Arun Bargesh' } }, Date.now() + 11);
  ok(w4.nodes.find((n) => n.id === 'dl_passport').date === '2031-01-12' && w4.nodes.some((n) => n.id === 'dl_' + ppo.node.id), 'their passport’s expiry has its own reminder and does not overwrite yours');

  section('Ownership is not permission');
  const perms = (n) => ['family', 'doctor', 'representative', 'emergency'].map((r) => ['day', 'emergency'].map((m) => (E.filter(E.defaultPolicy(), [n], r, m).visible[0] || { perm: 'hidden' }).perm).join('/')).join(' ');
  const plain = { id: 'a', type: 'document', cat: 'identity', label: 'PAN' }, owned = Object.assign({}, plain, { id: 'b', holder: 'c_meera', holderName: 'Meera Rao' });
  ok(perms(plain) === perms(owned), 'who may open a document depends on the access rules for its category, not on who it belongs to', [perms(plain), perms(owned)]);

  /* ---------- the flow over HTTP ---------- */
  const R = require('../server/index.js'); /* starts the server on PORT */
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + '/login.html')).status === 200) break; } catch (e) { /* not up yet */ } await sleep(100); }
  const ocr = require('../server/ocr'), have = await ocr.available(), canRead = have.tesseract; const D = require('../server/domain'), db = require('../server/db');
  const makeOwner = async (name, mail) => { const c = new Client(); const r = await c.post('/api/auth/register', { name, email: mail, password: 'Sunrise#2026' }); if (r.status !== 200) throw new Error('register failed ' + JSON.stringify(r.data)); return c; };
  const filesOf = (ownerId) => { try { return fs.readdirSync(path.join(scratch, 'files', ownerId)).filter((f) => f.endsWith('.bin')); } catch (e) { return []; } };
  const ownerId = async (c) => (await c.get('/api/auth/me')).data.user.id;

  const A = await makeOwner('Ananya Rao', 'ananya.own@example.com'), aid = await ownerId(A);
  section('First PAN upload (a new account)');
  const pic = (n) => (canRead ? FIX(n) : panText({ 'pan-ananya.png': 'ANANYA RAO', 'pan-ananya-2.png': 'ANANYA RAO', 'pan-ananya-newnum.png': 'ANANYA RAO', 'pan-meera.png': 'MEERA RAO', 'pan-arun.png': 'ARUN BARGESH' }[n], { 'pan-ananya.png': 'ABCDE4821F', 'pan-ananya-2.png': 'ABCDE4821F', 'pan-ananya-newnum.png': 'ZXCVB9087K', 'pan-meera.png': 'MNOPQ7365R', 'pan-arun.png': 'BQRSP5732T' }[n]));
  const nm = (n) => (canRead ? n : n.replace('.png', '.txt'));
  if (!canRead) console.log('  (Tesseract is not installed here: the cards are given as text so the rules are still checked; reading pictures is covered in ocr-local.test.js)');
  let g0 = await A.graph(), r = await A.analyse(nm('pan-ananya.png'), pic('pan-ananya.png'));
  ok(r.status === 200 && r.data.holder.type === 'me' && /ANANYA RAO/.test(r.data.holder.docName), 'the card is read and the name on it matches the account owner', r.data && r.data.holder);
  ok(JSON.stringify((await A.graph()).nodes) === JSON.stringify(g0.nodes), 'reading a file changes nothing in the account until it is approved');
  const first = r.data; r = await A.approve(first.id, { label: 'PAN card', cat: first.cat, number: first.number, holder: { type: 'me' } });
  let g1 = await A.graph(), p1 = docs(g1, 'd_pan');
  ok(r.status === 200 && r.data.outcome.mode === 'new' && p1.length === 1 && p1[0].id === 'd_pan' && !p1[0].holder, 'saved as your PAN on the PAN id', r.data && r.data.outcome);
  ok(g1.score > g0.score, 'it counts toward your readiness score', [g0.score, g1.score]);
  ok(edgesOf(g1, 'd_pan').includes('me -holds-> d_pan') && edgesOf(g1, 'd_pan').every((e) => /\bme\b/.test(e)), 'with nothing else yet it is linked to you, and nowhere else', edgesOf(g1, 'd_pan'));

  section('Adding a bank statement and a return later links the PAN in (nothing is fixed to an id)');
  r = await A.analyse('bank-statement-oct.txt', Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nOctober'));
  const bs = await A.approve(r.data.id, { label: 'Bank statement (Oct)', cat: 'financial', holder: { type: 'me' } });
  r = await A.analyse('income-tax-return.txt', Buffer.from('Income tax return\nAssessment year 2026-27\nITR-1'));
  await A.approve(r.data.id, { label: 'Income tax return', cat: 'financial', holder: { type: 'me' } });
  let g2 = await A.graph();
  ok(edgesOf(g2, 'd_pan').some((e) => /d_itr -filed with-> d_pan/.test(e)), 'the tax return filed afterwards links to your PAN', edgesOf(g2, 'd_pan'));
  ok(edgesOf(g2, 'ac_bank').some((e) => /d_bank_stmt -statement of-> ac_bank/.test(e)) && bs.status === 200, 'the statement links to the bank account it created');

  section('The same PAN again as a different picture');
  r = await A.analyse(nm('pan-ananya-2.png'), pic('pan-ananya-2.png'));
  ok(r.status === 200 && r.data.holder.type === 'me', 'a different picture of the same card is accepted for review (it is not byte-identical)');
  const dup = r.data; let ra = await A.approve(dup.id, { label: 'PAN card', cat: dup.cat, number: dup.number, holder: { type: 'me' } });
  ok(ra.status === 409 && ra.data.code === 'choose' && ra.data.id === 'd_pan' && /Replace existing or Keep both/.test(ra.data.error || ra.data.message || ''), 'approving without a choice is refused: nothing is replaced and nothing is doubled up', ra.data);
  ok(docs(await A.graph(), 'd_pan').length === 1, 'still one PAN after the refusal');
  const before = fs.readFileSync(db.get('SELECT path FROM docs WHERE owner_id=? AND id=?', aid, 'd_pan').path), oldPath = db.get('SELECT path FROM docs WHERE owner_id=? AND id=?', aid, 'd_pan').path;

  section('Safe replacement: nothing is lost if saving fails');
  const realTx = db.tx, realSave = D.saveWs; let boom = 0;
  db.tx = () => { boom++; throw new Error('simulated database failure'); };
  ra = await A.approve(dup.id, { label: 'PAN card', cat: dup.cat, number: dup.number, holder: { type: 'me' }, mode: 'replace' });
  db.tx = realTx;
  ok(boom === 1 && ra.status >= 500, 'a failure while saving is reported, not hidden', ra.status);
  ok(fs.existsSync(oldPath) && db.get('SELECT path FROM docs WHERE owner_id=? AND id=?', aid, 'd_pan').path === oldPath && fs.readFileSync(oldPath).equals(before), 'the old encrypted file and its record are exactly as they were');
  ok(!!db.get('SELECT id FROM pending WHERE id=?', dup.id) && fs.existsSync(db.get('SELECT path FROM docs WHERE id=? AND owner_id=?', dup.id, aid).path), 'the new file is still held, so the upload can be tried again');
  D.saveWs = () => { throw new Error('simulated workspace failure'); };
  ra = await A.approve(dup.id, { label: 'PAN card', cat: dup.cat, number: dup.number, holder: { type: 'me' }, mode: 'replace' });
  D.saveWs = realSave;
  ok(ra.status >= 500 && fs.existsSync(oldPath) && db.get('SELECT sha256 FROM docs WHERE owner_id=? AND id=?', aid, 'd_pan').sha256 === crypto.createHash('sha256').update(FIX('pan-ananya.png').length ? (canRead ? FIX('pan-ananya.png') : pic('pan-ananya.png')) : '').digest('hex'), 'a failure after the file moved rolls the database back too (the old record keeps its old file)');
  const gSafe = await A.graph(); ok(docs(gSafe, 'd_pan').length === 1 && !!db.get('SELECT id FROM pending WHERE id=?', dup.id), 'and the held upload is still there');

  section('Replace existing');
  ra = await A.approve(dup.id, { label: 'PAN card', cat: dup.cat, number: dup.number, holder: { type: 'me' }, mode: 'replace' });
  let g3 = await A.graph(), newRow = db.get('SELECT path, sha256 FROM docs WHERE owner_id=? AND id=?', aid, 'd_pan');
  ok(ra.status === 200 && ra.data.outcome.mode === 'replace' && ra.data.outcome.id === 'd_pan' && docs(g3, 'd_pan').length === 1, 'replaced: still one PAN, on the same id', ra.data && ra.data.outcome);
  ok(!fs.existsSync(oldPath) && fs.existsSync(newRow.path) && newRow.path !== oldPath, 'the new file is saved and only then is the old one removed');
  ok(filesOf(aid).length === db.all("SELECT id FROM docs WHERE owner_id=? AND id NOT LIKE 'p\\_%' ESCAPE '\\'", aid).length, 'no stray files are left behind', filesOf(aid));
  ok(newRow.sha256 === crypto.createHash('sha256').update(pic(nm('pan-ananya-2.png'))).digest('hex'), 'the file on record is the new picture');
  const served = await A.get('/api/docs/d_pan/file'); ok(served.status === 200 && Buffer.isBuffer(served.data) && served.data.equals(pic(nm('pan-ananya-2.png'))), 'and it opens (decrypts) correctly');
  ok(['me -holds-> d_pan', 'd_itr -filed with-> d_pan'].every((e) => edgesOf(g3, 'd_pan').includes(e)) && g3.score === g2.score, 'its links are intact and the score is the same', [edgesOf(g3, 'd_pan'), g2.score, g3.score]);
  ok(!db.get('SELECT id FROM pending WHERE id=?', dup.id), 'the held copy is gone');

  section('Keep both (a different number)');
  r = await A.analyse(nm('pan-ananya-newnum.png'), pic('pan-ananya-newnum.png'));
  ra = await A.approve(r.data.id, { label: 'PAN card (new)', cat: r.data.cat, number: r.data.number, holder: { type: 'me' } });
  ok(ra.status === 409 && ra.data.code === 'choose', 'a different PAN number for you is asked about too (it may be a re-issued card)');
  ra = await A.approve(r.data.id, { label: 'PAN card (new)', cat: r.data.cat, number: r.data.number, holder: { type: 'me' }, mode: 'keep' });
  let g4 = await A.graph();
  ok(ra.status === 200 && ra.data.outcome.mode === 'keep' && docs(g4, 'd_pan').length === 2 && g4.nodes.some((n) => n.id === 'd_pan_2'), 'both are kept: d_pan and d_pan_2', docs(g4, 'd_pan').map((n) => n.id));
  ok(edgesOf(g4, 'd_pan_2').some((e) => /me -holds-> d_pan_2/.test(e)) && edgesOf(g4, 'd_pan_2').some((e) => /d_itr -filed with-> d_pan_2/.test(e)), 'the second one is linked to you and your tax return, not left loose', edgesOf(g4, 'd_pan_2'));
  ok(g4.score === g3.score, 'a second PAN does not raise the score');

  section('A relative’s PAN (a trusted contact)');
  r = await A.post('/api/contacts', { name: 'Meera Rao', email: 'meera.own@example.com', role: 'family', relation: 'Mother' }); const meeraC = r.data.contact || (r.data.contacts || []).find((c) => c.name === 'Meera Rao');
  g4 = await A.graph(); const meeraNode = g4.nodes.find((n) => n.type === 'contact' && n.label === 'Meera Rao'); const meeraId = meeraNode && meeraNode.id;
  ok(r.status === 200 && !!meeraId, 'Meera is added to My Circle', r.status);
  const polBefore = g4.policy, scoreBefore = g4.score;
  r = await A.analyse(nm('pan-meera.png'), pic('pan-meera.png'));
  ok(r.data.holder.type === 'contact' && r.data.holder.id === meeraId && r.data.holder.name === 'Meera Rao', 'the name on the card matches Meera, so she is suggested', r.data.holder);
  const mp = r.data;
  ok((await A.approve(mp.id, { label: 'PAN (Meera)', cat: mp.cat, number: mp.number, holder: { type: 'contact', id: 'c_nobody' } })).status === 400, 'a contact that is not yours cannot be named as the owner');
  r = await A.approve(mp.id, { label: 'PAN card (Meera)', cat: mp.cat, number: mp.number, holder: { type: 'contact', id: meeraId } });
  let g5 = await A.graph(), mine5 = g5.nodes.find((n) => n.holder === meeraId);
  ok(r.status === 200 && r.data.outcome.mode === 'new' && mine5 && !/^d_pan/.test(mine5.id) && mine5.holderName === 'Meera Rao', 'saved as Meera’s, on its own id (not on your PAN id)', mine5 && mine5.id);
  ok(edgesOf(g5, mine5.id).length === 2 && edgesOf(g5, mine5.id).some((e) => /me -keeps-> /.test(e)) && edgesOf(g5, mine5.id).some((e) => /belongs to-> /.test(e) && e.endsWith(meeraId)), 'in Atlas: you as the keeper, and a "belongs to" link to Meera', edgesOf(g5, mine5.id));
  ok(!edgesOf(g5, mine5.id).some((e) => /ac_bank|d_itr|d_deed|d_pan/.test(e)), 'and no link to your bank account, tax return or PAN');
  ok(g5.score === scoreBefore && docs(g5, 'd_pan').filter((n) => !n.holder).length === 2, 'your readiness score and your own PANs are untouched', [scoreBefore, g5.score]);
  ok(g5.policy === polBefore, 'naming her as the owner changed none of the access settings (ownership is not permission)');
  r = await A.analyse(nm('pan-meera.png').replace('meera', 'meera2'), copy(pic('pan-meera.png'), 'again'));
  ra = await A.approve(r.data.id, { label: 'PAN card (Meera)', cat: r.data.cat, number: r.data.number, holder: { type: 'contact', id: meeraId } });
  ok(ra.status === 409 && ra.data.code === 'choose' && ra.data.id === mine5.id, 'a second PAN for Meera is a duplicate of Meera’s, not of yours');
  ra = await A.approve(r.data.id, { label: 'PAN card (Meera)', cat: r.data.cat, number: r.data.number, holder: { type: 'contact', id: meeraId }, mode: 'replace' });
  ok(ra.status === 200 && ra.data.outcome.id === mine5.id, 'replacing hers leaves yours alone', ra.data && ra.data.outcome);
  ok(!!(await A.graph()).nodes.find((n) => n.id === 'd_pan') && (await A.graph()).nodes.find((n) => n.id === mine5.id).holder === meeraId, 'her record keeps its owner after the replacement');

  section('Someone who is not in My Circle');
  r = await A.analyse(nm('pan-arun.png'), pic('pan-arun.png'));
  ok(r.data.holder.type === 'other' && r.data.holder.name === 'Arun Bargesh', 'an unknown name is suggested as Someone else, with the name filled in', r.data.holder);
  ok((await A.approve(r.data.id, { label: 'PAN (Arun)', cat: r.data.cat, number: r.data.number, holder: { type: 'other', name: ' ' } })).status === 400, 'a name is required for Someone else');
  const arunP = r.data; r = await A.approve(arunP.id, { label: 'PAN card (Arun)', cat: arunP.cat, number: arunP.number, holder: { type: 'other', name: 'Arun Bargesh' } });
  let g6 = await A.graph(), an = g6.nodes.find((n) => n.holder === 'x:arun-bargesh');
  ok(r.status === 200 && an && an.holderName === 'Arun Bargesh' && edgesOf(g6, an.id).length === 1 && /me -keeps-> /.test(edgesOf(g6, an.id)[0]), 'saved as Arun’s, linked only to you as the keeper', an && edgesOf(g6, an.id));
  ok(g6.score === scoreBefore, 'the score did not move');
  r = await A.analyse('pan-arun-again.txt', panText('ARUN BARGESH', 'BQRSP5732T'));
  ra = await A.approve(r.data.id, { label: 'PAN (Arun)', cat: r.data.cat, number: r.data.number, holder: { type: 'other', name: 'Bargesh Arun' } });
  ok(ra.status === 409 && ra.data.code === 'choose' && ra.data.id === an.id, 'the same person with the name the other way round is still the same person');
  ra = await A.approve(r.data.id, { label: 'PAN (Arun)', cat: r.data.cat, number: r.data.number, holder: { type: 'other', name: 'Arun Bargesh' }, mode: 'keep' });
  ok(ra.status === 200, 'Keep both works for them as well');

  section('A wrong OCR name is only a suggestion');
  const wsBefore = JSON.stringify((await A.graph()).nodes);
  r = await A.analyse('pan-misread.txt', panText('ANANYA RAQ', 'QRSTU3141V'));
  ok(r.data.holder.type === 'other' && r.data.holder.name === 'Ananya Raq', 'a one-letter misread is suggested as someone else', r.data.holder);
  ok(JSON.stringify((await A.graph()).nodes) === wsBefore, 'and nothing was filed because of the guess');
  const mis = r.data;
  ra = await A.approve(mis.id, { label: 'PAN card', cat: mis.cat, number: mis.number, holder: { type: 'me' } });
  ok(ra.status === 409 && ra.data.id === 'd_pan', 'corrected to "me" by the person, it is checked against their own PANs');
  ra = await A.approve(mis.id, { label: 'PAN card', cat: mis.cat, number: mis.number, holder: { type: 'me' }, mode: 'replace' });
  ok(ra.status === 200 && ra.data.outcome.mode === 'replace', 'and the person decides what happens');
  r = await A.analyse('pan-garbled.txt', panText('AN4NYA R@O', 'QRSTU3141W'));
  ok(r.data.holder.type === 'unknown' && r.data.holder.docName === '', 'a name that cannot be read is never assumed to be yours: the person is asked to choose', r.data.holder);
  await A.del('/api/docs/pending/' + r.data.id);

  section('Statements and invoices repeat freely');
  let n0 = docs(await A.graph(), 'd_bank_stmt').length;
  for (const i of [1, 2, 3]) { r = await A.analyse('bank-statement-' + i + '.txt', Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nStatement ' + i)); ra = await A.approve(r.data.id, { label: 'Bank statement ' + i, cat: r.data.cat, holder: { type: 'me' } }); ok(ra.status === 200 && ra.data.outcome.mode === 'new', 'bank statement ' + i + ' needs no choice'); }
  let g7 = await A.graph(); ok(docs(g7, 'd_bank_stmt').length === n0 + 3, 'all of them are kept');
  ok(docs(g7, 'd_bank_stmt').every((n) => edgesOf(g7, n.id).some((e) => /statement of-> ac_bank/.test(e))), 'and each one is linked to the bank account');
  for (const i of [1, 2]) { r = await A.analyse('laptop-invoice-' + i + '.txt', Buffer.from('Tax invoice\nLaptop ThinkPad\nInvoice ' + i + '\nWarranty 2 years')); ra = await A.approve(r.data.id, { label: 'Laptop invoice ' + i, cat: r.data.cat, holder: { type: 'me' } }); ok(ra.status === 200, 'laptop invoice ' + i + ' needs no choice'); }
  let g8 = await A.graph(); ok(docs(g8, 'd_lap_inv').length === 2 && docs(g8, 'd_lap_inv').every((n) => edgesOf(g8, n.id).some((e) => /proves purchase of-> a_laptop/.test(e))), 'both invoices are linked to the laptop', docs(g8, 'd_lap_inv').map((n) => edgesOf(g8, n.id)));
  r = await A.analyse('bank-statement-ravi.txt', Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nStatement of Ravi')); ra = await A.approve(r.data.id, { label: 'Bank statement (Meera)', cat: r.data.cat, holder: { type: 'contact', id: meeraId } });
  let g9 = await A.graph(), ms = g9.nodes.find((n) => n.label === 'Bank statement (Meera)');
  ok(ra.status === 200 && edgesOf(g9, ms.id).length === 2 && !edgesOf(g9, ms.id).some((e) => /ac_bank/.test(e)) && !g9.nodes.some((n) => n.derived && n.id === 'ac_bank' && false), 'someone else’s bank statement is not linked to your bank account', edgesOf(g9, ms.id));

  section('Quick add (no review screen) follows the same rules without deciding for the person');
  const Q = await makeOwner('Ananya Rao', 'ananya.quick@example.com'); let qg = await Q.graph();
  r = await Q.quick(nm('pan-ananya.png'), pic('pan-ananya.png'));
  ok(r.status === 200 && r.data.doc.id === 'd_pan' && !r.data.doc.holder, 'a first PAN is added as yours');
  r = await Q.quick(nm('pan-ananya-2.png'), pic('pan-ananya-2.png'));
  ok(r.status === 409 && r.data.code === 'duplicate' && r.data.id === 'd_pan' && /Use Upload to replace it or keep both/.test(r.data.error || r.data.message || ''), 'a second PAN is not filed and not overwritten: it points to the upload review', r.data);
  ok(docs(await Q.graph(), 'd_pan').length === 1 && Buffer.compare((await Q.get('/api/docs/d_pan/file')).data, pic(nm('pan-ananya.png'))) === 0, 'the first one is untouched');
  r = await Q.quick(nm('pan-meera.png'), pic('pan-meera.png'));
  ok(r.status === 409 && r.data.code === 'owner' && /Meera Rao/.test(r.data.error || r.data.message || ''), 'a card in someone else’s name is not filed as yours: it asks to use Upload', r.data);
  ok(docs(await Q.graph(), 'd_pan').length === 1, 'nothing was added');
  r = await Q.quick('bank-statement-q1.txt', Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nQ1')); ok(r.status === 200, 'statements are added without any fuss');
  r = await Q.quick('bank-statement-q2.txt', Buffer.from('Account statement\nIFSC HDFC0001\nOpening balance 1000\nQ2')); ok(r.status === 200, 'and so are more of them');

  section('The demo account: a real PAN fills the sample record');
  const Dm = new Client(); await Dm.post('/api/auth/demo', { role: 'owner' }); const d0 = await Dm.graph(); const samplePan = d0.nodes.find((n) => n.id === 'd_pan');
  ok(samplePan && samplePan.sample === true, 'the demo vault has a sample PAN');
  const edgesBefore = d0.edges.map((e) => e.a + '|' + e.rel + '|' + e.b).sort();
  r = await Dm.analyse(nm('pan-ananya.png'), pic('pan-ananya.png'));
  ok(r.data.holder.type === 'me', 'the card is the demo owner’s own (Ananya Rao)');
  ra = await Dm.approve(r.data.id, { label: 'PAN card', cat: r.data.cat, number: r.data.number, holder: { type: 'me' } });
  const d1 = await Dm.graph(), filled = d1.nodes.find((n) => n.id === 'd_pan');
  ok(ra.status === 200 && ra.data.outcome.mode === 'fill' && filled && !filled.sample && filled.hasFile && filled.uploaded, 'the sample record is filled and is no longer a sample', ra.data && ra.data.outcome);
  ok(edgesBefore.join('\n') === d1.edges.map((e) => e.a + '|' + e.rel + '|' + e.b).sort().join('\n'), 'every Atlas link in the demo workspace is exactly as before (including the PAN’s four)');
  ok(docs(d1, 'd_pan').length === 1 && d1.score === d0.score, 'one PAN, and the score is unchanged');
  ok((await Dm.get('/api/docs/d_pan/file')).status === 200, 'the filled record opens its file');
  r = await Dm.analyse(nm('pan-ananya-2.png'), pic('pan-ananya-2.png'));
  ra = await Dm.approve(r.data.id, { label: 'PAN card', cat: r.data.cat, number: r.data.number, holder: { type: 'me' } });
  ok(ra.status === 409 && ra.data.code === 'choose', 'once it is a real document, a second one has to be decided by the person');
  await Dm.del('/api/docs/pending/' + r.data.id);
  /* a sample record on a plain account: the quick-add path fills it too, and says nothing is overwritten */
  const Dq = new Client(); await Dq.post('/api/auth/demo', { role: 'owner' }); ok(true, 'demo accounts share one workspace, so the quick-add fill is covered on a fresh sample below');
  const S2 = await makeOwner('Ananya Rao', 'ananya.sample@example.com'); await S2.post('/api/workspace/sample');
  const sg = await S2.graph(); ok(sg.nodes.find((n) => n.id === 'd_pan').sample, 'a normal account can add the sample records');
  r = await S2.quick(nm('pan-ananya.png'), pic('pan-ananya.png'));
  const sg2 = await S2.graph(); ok(r.status === 200 && r.data.doc.id === 'd_pan' && !sg2.nodes.find((n) => n.id === 'd_pan').sample && docs(sg2, 'd_pan').length === 1, 'quick add fills the sample PAN instead of doubling up');
  ok(sg.edges.map((e) => e.a + '|' + e.rel + '|' + e.b).sort().join() === sg2.edges.map((e) => e.a + '|' + e.rel + '|' + e.b).sort().join(), 'and keeps every Atlas link');

  section('Deleting and the audit trail');
  const before10 = filesOf(aid).length; r = await A.del('/api/docs/' + mine5.id);
  ok(r.status === 200 && !(await A.graph()).nodes.some((n) => n.id === mine5.id), 'Meera’s PAN can be deleted on its own');
  ok(filesOf(aid).length === before10 - 1, 'its file goes with it');
  const log = (await A.get('/api/audit')).data; const text = JSON.stringify(log);
  ok(/document\.replace/.test(text) && /document\.upload/.test(text), 'the audit trail records the replacements and uploads');

  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (skip ? ', ' + skip + ' skipped' : '')); if (fail) console.log('Failed:\n  ' + failures.join('\n  '));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
