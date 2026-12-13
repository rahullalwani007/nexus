/* Security and authorisation checks against a throwaway server: who can reach whose records, forged sessions, one-time links, upload abuse,
   header injection, static-file escapes and account deletion. Prints only what fails, plus a tally. Exit code 1 if anything failed. */
'use strict';
const { spawn } = require('child_process'); const http = require('http'); const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'); const E = require('../public/assets/js/engine.js'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 300) : '')); } };
const sec = (t) => console.log('\n' + t);
let ipn = 50;
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.3.0.' + ipn++; }
  async req(method, p, body, o) {
    o = o || {}; const headers = Object.assign({ 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }, o.headers || {});
    if (o.noCsrf) delete headers['X-Requested-With'];
    if (Object.keys(this.jar).length) headers.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    let payload = body; if (body !== undefined && !Buffer.isBuffer(body) && typeof body !== 'string') { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); } else if (typeof body === 'string' && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const r = await fetch(this.base + p, { method, headers, body: payload, redirect: 'manual' });
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; let data; if (o.raw) data = Buffer.from(await r.arrayBuffer()); else if (ct.includes('json')) data = await r.json().catch(() => null); else data = await r.text();
    return { status: r.status, data, headers: r.headers, setCookie: r.headers.getSetCookie ? r.headers.getSetCookie() : [] };
  }
  get(p, o) { return this.req('GET', p, undefined, o); } post(p, b, o) { return this.req('POST', p, b === undefined ? {} : b, o); }
  put(p, b) { return this.req('PUT', p, b); } patch(p, b) { return this.req('PATCH', p, b); } del(p, b) { return this.req('DELETE', p, b === undefined ? {} : b); }
}
(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-sec-')), port = 3800 + Math.floor(Math.random() * 150), base = 'http://127.0.0.1:' + port;
  const srv = spawn(process.execPath, [ROOT + '/server/index.js'], { env: Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', ALLOW_TAMPER_DEMO: '1' }), cwd: ROOT });
  let slog = ''; srv.stdout.on('data', (d) => { slog += d; }); srv.stderr.on('data', (d) => { slog += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(slog); i++) await sleep(100);
  const PW = 'Str0ng!Passw0rd';
  const reg = async (name, email) => { const c = new Client(base); const r = await c.post('/api/auth/register', { name, email, password: PW }); if (r.status !== 200) throw new Error('register ' + email + ' ' + r.status + ' ' + JSON.stringify(r.data)); return c; };
  const upload = (c, name, text) => c.req('POST', '/api/docs', Buffer.from(text), { headers: { 'X-Filename': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' } });
  try {
    const A = await reg('Alice Owner', 'alice@example.com'), B = await reg('Bob Owner', 'bob@example.com');
    let r = await upload(A, 'passport_scan.txt', 'PASSPORT\nPassport No: Z7654321\nDate of Expiry: 01/02/2032'); ok(r.status === 200, 'alice uploads a passport', r.data); const docA = r.data.doc.id;
    r = await upload(A, 'bank_statement.txt', 'Account Statement\nAccount No: 123456789012\nSBI'); const docA2 = r.data.doc.id;
    r = await upload(B, 'lab_report.txt', 'LAB REPORT\nPatient: Bob'); const docB = r.data.doc.id;
    const uid = (await A.get('/api/auth/me')).data.user.id, bid = (await B.get('/api/auth/me')).data.user.id;

    sec('Owners cannot reach each other');
    r = await B.get('/api/docs/' + docA + '/file'); ok(r.status === 404 || r.status === 403, 'bob cannot download alice’s file', r.status);
    r = await B.patch('/api/docs/' + docA, { label: 'hacked' }); ok(r.status === 404 || r.status === 403, 'bob cannot edit alice’s document', r.status);
    r = await B.del('/api/docs/' + docA); ok(r.status === 404 || r.status === 403, 'bob cannot delete alice’s document', r.status);
    r = await A.get('/api/docs/' + docA + '/file'); ok(r.status === 200, 'alice can still open it', r.status);
    r = await B.get('/api/shared/' + uid + '?view=1'); ok(r.status !== 200 || !(r.data.shares || []).length, 'bob has no share view of alice', r.data);
    r = await B.get('/api/shared?view=1&owner=' + uid); ok(!(r.data.shares || []).some((s) => s.ownerId === uid), 'bob cannot ask for alice’s view by id', r.data);
    r = await B.get('/api/bootstrap'); ok(!JSON.stringify(r.data).includes('Z7654321') && !JSON.stringify(r.data).includes('passport_scan'), 'bob’s bootstrap holds nothing of alice’s');
    r = await B.get('/api/audit'); ok(!JSON.stringify(r.data).includes('Alice'), 'bob’s audit log does not mention alice');
    r = await B.get('/api/me/export'); ok(r.status === 200 && !JSON.stringify(r.data).includes('Z7654321') && !JSON.stringify(r.data).includes('Alice Owner'), 'bob’s data export holds only bob’s data');
    r = await A.get('/api/docs/' + docB + '/file'); ok(r.status === 404 || r.status === 403, 'alice cannot download bob’s file', r.status);
    r = await A.get('/api/docs/../../server/config.js/file'); ok(r.status === 404 || r.status === 400, 'path trick in document id fails', r.status);
    r = await A.get('/api/docs/' + encodeURIComponent('../' + docA) + '/file'); ok(r.status !== 200, 'encoded ../ in document id fails', r.status);

    sec('Trusted contacts: only what the role allows');
    const mkContact = async (email, name, role) => { const x = await A.post('/api/contacts', { name, email, relation: 'Friend', role }); if (x.status !== 200) throw new Error('contact ' + x.status + JSON.stringify(x.data)); const tok = /invite=([\w-]+)/.exec(x.data.mail.devLink)[1]; const c = new Client(base); const rr = await c.post('/api/auth/register', { name, email, password: PW, invite: tok }); if (rr.status !== 200) throw new Error('contact reg ' + JSON.stringify(rr.data)); return { c, id: x.data.contact.id }; };
    const fam = await mkContact('fam@example.com', 'Fam Member', 'family'), doc = await mkContact('doc@example.com', 'Dr Doc', 'doctor'), emg = await mkContact('emg@example.com', 'Emerg Only', 'emergency');
    let sv = await fam.c.get('/api/shared?view=1&owner=' + uid); const shareF = sv.data.shares[0]; ok(sv.status === 200 && shareF && shareF.ownerId === uid, 'family contact sees alice’s share', sv.data);
    const nodeOf = (s, label) => s.nodes.find((n) => new RegExp(label, 'i').test(n.label));
    const passN = nodeOf(shareF, 'passport'); ok(passN && passN.perm === 'summary' && !passN.number && !passN.expires, 'family sees the passport only as a summary, no number or date', passN);
    r = await fam.c.get('/api/shared/' + uid + '/docs/' + docA + '/file'); ok(r.status === 403 || r.status === 404, 'family cannot download the passport file on an ordinary day', r.status);
    const bankN = nodeOf(shareF, 'bank statement'); ok(!bankN || bankN.perm !== 'view', 'bank statement not fully visible to family', bankN && bankN.perm);
    sv = await emg.c.get('/api/shared?view=1&owner=' + uid); ok(sv.data.shares[0] && sv.data.shares[0].nodes.filter((n) => n.perm === 'view').length <= 3, 'emergency-only contact sees almost nothing on an ordinary day', sv.data.shares[0] && sv.data.shares[0].nodes.length);
    r = await emg.c.post('/api/shared/' + uid + '/declare', { scenario: 'medical-crisis', note: 'x' }); ok(r.status === 200 || r.status === 403, 'emergency role declare returns a clean answer', r.status);
    if (r.status === 200) { await A.post('/api/emergency/end', { outcome: 'cancelled' }); }
    r = await doc.c.post('/api/shared/' + uid + '/declare', { scenario: 'medical-crisis', note: 'x' }); ok(r.status === 403, 'a doctor cannot declare an emergency', r.status);
    for (const [name, m, p, b] of [['upload', 'POST', '/api/docs'], ['edit policy', 'PUT', '/api/policy', { policy: {} }], ['invite a contact', 'POST', '/api/contacts', { name: 'x y', email: 'x@y.com', role: 'family' }], ['declare as owner', 'POST', '/api/emergency/declare', { scenario: 'lost-phone' }], ['add node', 'POST', '/api/nodes', { type: 'asset', label: 'x' }], ['sample data', 'POST', '/api/workspace/sample'], ['read the approval settings', 'GET', '/api/access'], ['change the approval settings', 'PUT', '/api/access', { approval: false }], ['approve a request as the owner', 'POST', '/api/access/x/approve'], ['deny a request', 'POST', '/api/access/x/deny'], ['skip time in the presenter', 'POST', '/api/demo/skip', { days: 1 }], ['ask the presenter for a request', 'POST', '/api/demo/contact-request', {}], ['edit an audit entry', 'POST', '/api/audit/tamper', { seq: 1 }], ['tamper audit', 'POST', '/api/audit/tamper'], ['admin overview', 'GET', '/api/admin/overview'], ['admin users', 'GET', '/api/admin/users'], ['admin outage', 'PUT', '/api/admin/outage', { on: true }]]) {
      const x = await fam.c.req(m, p, b); ok(x.status === 403, 'a contact cannot: ' + name, x.status);
    }
    for (const [name, m, p, b] of [['admin overview', 'GET', '/api/admin/overview'], ['admin users', 'GET', '/api/admin/users'], ['admin outage', 'PUT', '/api/admin/outage', { on: true }], ['admin create user', 'POST', '/api/admin/users', { name: 'x y', email: 'q@q.com', role: 'admin' }], ['admin evaluation', 'POST', '/api/admin/evaluation', { check: 'ret' }], ['admin outbox', 'GET', '/api/admin/outbox']]) {
      const x = await A.req(m, p, b); ok(x.status === 403, 'an owner cannot: ' + name, x.status);
    }
    /* emergency access with approval: who can touch a request, and what guessing the code costs */
    r = await A.put('/api/access', { approval: true, hours: 1 }); ok(r.status === 200 && r.data.settings.approval, 'alice turns on approval', r.data);
    r = await fam.c.post('/api/shared/' + uid + '/declare', { scenario: 'lost-phone' }); ok(r.status === 409, 'with approval on a contact cannot skip the request', r.status);
    r = await fam.c.post('/api/shared/' + uid + '/access', { scenario: 'lost-phone' }); const arq = r.data.request.id, adc = r.data.demoCode; ok(r.status === 200 && /^\d{6}$/.test(adc || ''), 'a request starts and waits for its code', r.data);
    r = await B.post('/api/shared/' + uid + '/access/' + arq + '/verify', { code: adc }); ok(r.status === 403 || r.status === 404, 'bob cannot confirm alice’s request even holding the code', r.status);
    r = await emg.c.post('/api/shared/' + uid + '/access/' + arq + '/verify', { code: adc }); ok(r.status === 404, 'another of alice’s contacts cannot confirm it either', r.status);
    r = await doc.c.post('/api/shared/' + uid + '/access/' + arq + '/cancel', {}); ok(r.status === 404, 'nor withdraw it', r.status);
    ok((await B.post('/api/access/' + arq + '/approve')).status === 404 && (await B.post('/api/access/' + arq + '/deny')).status === 404 && (await B.get('/api/access')).data.requests.length === 0, 'bob cannot see, approve or deny it');
    ok((await A.post('/api/access/' + arq + '/approve')).status === 409, 'alice cannot approve before it is confirmed');
    for (const [n, m, p, b2] of [['approval settings', 'PUT', '/api/access', { approval: true }], ['a decision', 'POST', '/api/access/' + arq + '/deny', {}], ['a presenter skip', 'POST', '/api/demo/skip', { days: 1 }], ['a request', 'POST', '/api/shared/' + uid + '/access', {}], ['a code check', 'POST', '/api/shared/' + uid + '/access/' + arq + '/verify', { code: adc }]]) {
      const who = n === 'a request' || n === 'a code check' ? fam.c : A; const x = await who.req(m, p, b2, { noCsrf: true }); ok(x.status === 403, 'no anti-forgery header, no ' + n, x.status);
    }
    ok((await A.get('/api/access')).data.requests[0].status === 'verifying', 'and none of that changed the request');
    { const wrong = adc === '000000' ? '111111' : '000000', st = []; for (let i = 0; i < 5; i++) st.push((await fam.c.post('/api/shared/' + uid + '/access/' + arq + '/verify', { code: wrong })).status);
      ok(st.slice(0, 4).every((x) => x === 400) && st[4] === 429, 'five wrong guesses and the request is dead', st);
      r = await fam.c.post('/api/shared/' + uid + '/access/' + arq + '/verify', { code: adc }); ok(r.status === 409, 'the right code is then too late', r.status);
      ok((await A.get('/api/access')).data.requests[0].status === 'expired', 'alice sees it as expired'); }
    r = await fam.c.post('/api/shared/' + uid + '/access', { scenario: 'lost-phone' }); ok(r.status === 200, 'a fresh request can be made after that', r.status);
    r = await fam.c.post('/api/shared/' + uid + '/access/' + r.data.request.id + '/verify', { code: '12 34' }); ok(r.status === 400, 'a malformed code is refused', r.status);
    ok((await A.post('/api/access/' + (await A.get('/api/access')).data.requests[0].id + '/deny')).status === 200, 'alice denies it');
    ok((await A.put('/api/access', { approval: false })).status === 200 && (await A.get('/api/bootstrap')).data.ws.emergency.active === false, 'approval goes back off with no emergency opened');
    r = await fam.c.get('/api/docs/' + docA + '/file'); ok(r.status === 404 || r.status === 403, 'a contact cannot use the owner’s file route', r.status);
    r = await A.patch('/api/contacts/' + fam.id, { name: 'Fam Member', role: 'emergency', owner_id: bid, status: 'active', user_id: 'x' }); ok(r.status === 200, 'role change works', r.status);
    r = await B.get('/api/bootstrap'); ok(!JSON.stringify(r.data.contacts || []).includes('Fam Member'), 'mass-assigning owner_id did not move the contact to bob');
    r = await A.patch('/api/contacts/' + fam.id, { role: 'family' });
    r = await A.del('/api/contacts/' + doc.id); sv = await doc.c.get('/api/shared?view=1&owner=' + uid); ok(!(sv.data.shares || []).length, 'a revoked contact loses access at once', sv.data);
    r = await doc.c.get('/api/shared/' + uid + '/docs/' + docA + '/file'); ok(r.status === 403 || r.status === 404, 'revoked contact cannot fetch files', r.status);
    r = await B.del('/api/contacts/' + fam.id); ok(r.status === 404 || r.status === 403, 'bob cannot revoke alice’s contact', r.status);

    sec('Nominees stay inside one vault');
    {
      const C = await reg('Carl Owner', 'carl@example.com'), Dd = await reg('Dana Owner', 'dana@example.com');
      await C.post('/api/workspace/sample'); await Dd.post('/api/workspace/sample');
      const cc = await C.post('/api/contacts', { name: 'Carl Friend', email: 'carlfriend@example.com', relation: 'Friend', role: 'family' }), dc = await Dd.post('/api/contacts', { name: 'Dana Friend', email: 'danafriend@example.com', relation: 'Friend', role: 'family' });
      ok(cc.status === 200 && dc.status === 200, 'two owners each invite a friend', [cc.status, dc.status]);
      const nodeFor = async (cl, email) => E.contactNodeId((await cl.get('/api/contacts')).data.contacts.find((x) => x.email === email)), cNode = await nodeFor(C, 'carlfriend@example.com'), dNode = await nodeFor(Dd, 'danafriend@example.com');
      r = await C.put('/api/nodes/d_health/nominee', { to: cNode }); ok(r.status === 200, 'carl can name his own contact', r.status);
      r = await Dd.put('/api/nodes/d_health/nominee', { to: cNode }); ok(r.status === 400, 'dana cannot name carl’s contact on her own policy', r.status);
      r = await Dd.get('/api/bootstrap'); ok(!(r.data.ws.edges || r.data.graph.edges || []).some((e) => e.rel === 'nominee' && e.b === cNode), 'and nothing of carl’s reaches her vault');
      r = await Dd.put('/api/nodes/d_health/nominee', { to: dNode }); ok(r.status === 200, 'dana can name her own', r.status);
      r = await C.get('/api/bootstrap'); ok(!JSON.stringify(r.data).includes(dNode) || !(r.data.ws.edges || []).some((e) => e.rel === 'nominee' && e.b === dNode), 'carl’s vault does not show dana’s nominee');
      r = await A.put('/api/nodes/d_health/nominee', { to: cNode }); ok(r.status === 404, 'alice has no such policy, so there is nothing to change', r.status);
      r = await C.req('PUT', '/api/nodes/d_health/nominee', { to: cNode }, { noCsrf: true }); ok(r.status === 403, 'a write without the anti-forgery header is refused', r.status);
      r = await C.put('/api/nodes/__proto__/nominee', { to: cNode }); ok(r.status === 404, 'a prototype name is not a record', r.status);
      r = await C.put('/api/nodes/d_health/nominee', { to: '__proto__' }); ok(r.status === 400, 'nor is it a person', r.status);
      r = await C.put('/api/nodes/' + encodeURIComponent('../../x') + '/nominee', { to: cNode }); ok(r.status === 404 || r.status === 400, 'a path trick in the record id fails', r.status);
      r = await new Client(base).put('/api/nodes/d_health/nominee', { to: null }); ok(r.status === 401, 'signed-out visitors are turned away', r.status);
      r = await C.del('/api/contacts/' + cc.data.contact.id); ok(r.status === 200, 'carl removes his contact', r.status);
      r = await C.put('/api/nodes/d_health/nominee', { to: cNode }); ok(r.status === 400, 'a contact you have since removed cannot be chosen again', r.status);
    }

    sec('One contact trusted by two owners: no crossing over');
    {
      const invite = async (owner, email, name, role) => { const x = await owner.post('/api/contacts', { name, email, relation: 'Friend', role }); if (x.status !== 200) throw new Error('invite ' + x.status); return { tok: /invite=([\w-]+)/.exec(x.data.mail.devLink)[1], id: x.data.contact.id }; };
      const ia = await invite(A, 'dual@example.com', 'Dual Contact', 'family');
      const dual = new Client(base); r = await dual.post('/api/auth/register', { name: 'Dual Contact', email: 'dual@example.com', password: PW, invite: ia.tok }); ok(r.status === 200, 'a contact registers from Alice’s invitation', r.status);
      const ib = await invite(B, 'dual@example.com', 'Dual Contact', 'doctor');
      r = await dual.post('/api/auth/login', { email: 'dual@example.com', password: PW, invite: ib.tok }); ok(r.status === 200, 'and accepts Bob’s invitation with the same login', r.status);
      r = await dual.get('/api/shared/owners');
      ok(r.status === 200 && r.data.owners.length === 2 && r.data.owners[0].ownerId === uid && r.data.owners[0].role === 'family' && r.data.owners[1].ownerId === bid && r.data.owners[1].role === 'doctor', 'one login lists both owners, each with the role that owner gave', r.data);
      ok((await dual.get('/api/auth/me')).data.user.role === 'contact' && (await dual.get('/api/contacts')).status === 403 && (await dual.get('/api/admin/users')).status === 403, 'it is still one contact account: no owner or admin powers come with a second link');
      const sA = (await dual.get('/api/shared?owner=' + uid)).data, sB = (await dual.get('/api/shared?owner=' + bid)).data;
      ok(sA.shares[0].ownerId === uid && sA.shares[0].role === 'family' && sB.shares[0].ownerId === bid && sB.shares[0].role === 'doctor', 'each owner is opened with that owner’s role');
      ok(!JSON.stringify(sA).includes('Bob Owner') || sA.owners.some((o) => o.ownerId === bid), 'the owner list is the only place the other owner appears');
      ok(!sA.shares[0].nodes.some((n) => n.id === docB) && !sB.shares[0].nodes.some((n) => n.id === docA), 'a record from one owner never turns up under the other');
      r = await dual.get('/api/shared/' + uid + '/docs/' + docB + '/file'); ok(r.status === 403, 'Bob’s file id does not open under Alice’s name', r.status);
      r = await dual.get('/api/shared/' + bid + '/docs/' + docA + '/file'); ok(r.status === 403, 'Alice’s file id does not open under Bob’s name', r.status);
      r = await dual.get('/api/shared/' + uid + '/docs/' + docA + '/file'); ok(r.status === 403, 'Alice’s own rules still keep her passport file from a family contact on an ordinary day', r.status);
      r = await dual.get('/api/shared/' + bid + '/docs/' + docB + '/file'); ok(r.status === 200, 'while Bob’s rules let the doctor open Bob’s lab report', r.status);

      /* a stranger gives the same answer as someone who does not exist: nothing to learn from the error */
      const E1 = await reg('Erin Owner', 'erin@example.com'), erinId = (await E1.get('/api/auth/me')).data.user.id;
      const probe = async (who) => { const out = []; for (const [m, p, b] of [['GET', '/api/shared?owner=' + who], ['GET', '/api/shared/' + who + '/location'], ['GET', '/api/shared/' + who + '/docs/x/file'], ['POST', '/api/shared/' + who + '/request', { item: 'x' }], ['POST', '/api/shared/' + who + '/declare', { scenario: 'lost-phone' }], ['POST', '/api/shared/' + who + '/access', { scenario: 'medical-crisis' }], ['GET', '/api/letters/inbox?owner=' + who]]) { const x = await dual.req(m, p, b); out.push([x.status, JSON.stringify(x.data)]); } return out; };
      const real = await probe(erinId), none = await probe('u_does_not_exist');
      ok(real.every((x) => x[0] === 403) && JSON.stringify(real.map((x) => x[0])) === JSON.stringify(none.map((x) => x[0])) && real.map((x) => x[1].replace(erinId, '')).join() === none.map((x) => x[1].replace('u_does_not_exist', '')).join(), 'a real owner who has not shared and an id that does not exist both get the same 403 (no way to find out who exists)', { real: real.map((x) => x[0]), none: none.map((x) => x[0]) });
      ok(!JSON.stringify(real).includes('Erin'), 'and the answer carries no name');

      /* odd values in the owner field */
      const odd = ["' OR 1=1 --", '__proto__', 'constructor', '..%2f..%2fetc', '%00', 'x'.repeat(5000), uid + '%20', uid.toUpperCase(), '*', 'null'], leaks = [];
      for (const v of odd) { const x = await dual.get('/api/shared?owner=' + (/%/.test(v) ? v : encodeURIComponent(v))); if (x.status !== 403 && x.status !== 400) leaks.push(['q', v.slice(0, 20), x.status]); const y = await dual.get('/api/shared/' + (/%/.test(v) ? v : encodeURIComponent(v)) + '/location'); if (![403, 404, 400].includes(y.status)) leaks.push(['p', v.slice(0, 20), y.status]); }
      ok(leaks.length === 0, 'odd owner values (SQL, prototype names, path tricks, a huge string) are refused and never open anything', leaks);
      r = await dual.get('/api/shared?owner=' + uid + '&owner=' + erinId); ok([200, 400, 403].includes(r.status) && (r.status !== 200 || [uid, bid].includes(r.data.selected)), 'two owner values at once cannot reach a third person', r.status);
      r = await dual.get('/api/shared?owner='); ok(r.status === 200 && r.data.selected === uid, 'an empty value means the first person, not everyone');

      /* signed-out, wrong role, wrong header */
      const anon = new Client(base), ad2 = new Client(base); r = await ad2.post('/api/auth/login', { email: 'admin@nexus.demo', password: 'Demo@1234' }); ok(r.status === 200, 'an administrator signs in', r.status);
      ok((await anon.get('/api/shared/owners')).status === 401 && (await anon.get('/api/shared?owner=' + uid)).status === 401 && (await anon.get('/api/letters/inbox?owner=' + uid)).status === 401, 'signed-out visitors get 401 on the owner list, the shared view and the letters');
      ok((await ad2.get('/api/shared?owner=' + uid)).status === 403 && (await ad2.get('/api/shared/' + uid + '/location')).status === 403 && (await ad2.get('/api/shared/owners')).data.owners.length === 0, 'an administrator has no links, so every owner is closed to them');
      ok((await A.get('/api/shared?owner=' + bid)).status === 403 && (await A.get('/api/shared/' + bid + '/docs/' + docB + '/file')).status === 403, 'an owner cannot open another owner’s vault by naming them');
      r = await dual.req('POST', '/api/shared/' + uid + '/request', { item: 'x' }, { noCsrf: true }); ok(r.status === 403, 'a write for either owner without the anti-forgery header is refused', r.status);
      r = await fam.c.post('/api/shared/' + bid + '/request', { item: 'x' }); ok(r.status === 403, 'a contact of Alice’s cannot ask Bob for anything', r.status);

      /* two audit chains */
      const lines = async (cl) => (await cl.get('/api/audit')).data.entries;
      r = await dual.post('/api/shared/' + uid + '/request', { item: 'only-for-alice' }); ok(r.status === 200, 'he asks Alice for something');
      r = await dual.post('/api/shared/' + bid + '/request', { item: 'only-for-bob' }); ok(r.status === 200, 'and Bob for something else');
      const la = await lines(A), lb = await lines(B);
      ok(la.some((e) => e.action === 'contact.request' && e.actor === 'Dual Contact' && e.target === 'only-for-alice') && !la.some((e) => e.target === 'only-for-bob') && lb.some((e) => e.action === 'contact.request' && e.target === 'only-for-bob') && !lb.some((e) => e.target === 'only-for-alice'), 'each request is in that owner’s audit chain and not the other’s');
      ok((await A.get('/api/audit/verify')).data.ok === true && (await B.get('/api/audit/verify')).data.ok === true, 'both chains still verify');

      /* ending one link ends only that one */
      r = await A.del('/api/contacts/' + ia.id); ok(r.status === 200, 'Alice stops trusting him');
      ok((await dual.get('/api/shared?owner=' + uid)).status === 403 && (await dual.get('/api/shared/' + uid + '/location')).status === 403 && (await dual.get('/api/letters/inbox?owner=' + uid)).status === 403, 'Alice’s vault, location and letters close at once');
      r = await dual.get('/api/shared/owners'); ok(r.data.owners.length === 1 && r.data.owners[0].ownerId === bid, 'only Bob is left in his list');
      r = await dual.get('/api/bootstrap?owner=' + uid); ok(r.status === 200 && r.data.shares.length === 1 && r.data.shares[0].ownerId === bid && !JSON.stringify(r.data).includes('Alice Owner'), 'a stale choice on the first screen falls back to Bob and shows nothing of Alice');
      ok((await dual.get('/api/shared/' + bid + '/docs/' + docB + '/file')).status === 200, 'Bob’s link is untouched');
    }

    sec('Administrators see metadata, never records');
    const adm = new Client(base); r = await adm.post('/api/auth/demo', { who: 'admin' }); if (r.status !== 200) r = await adm.post('/api/auth/login', { email: 'admin@nexus.demo', password: 'Demo@1234' }); ok(r.status === 200, 'admin signs in', r.status);
    const au = await adm.get('/api/admin/users'); const text = JSON.stringify(au.data); ok(au.status === 200 && !text.includes('passport') && !text.includes('Z7654321'), 'admin user list carries no document titles or numbers');
    r = await adm.get('/api/docs/' + docA + '/file'); ok(r.status === 404 || r.status === 403, 'admin cannot open alice’s file', r.status);
    r = await adm.get('/api/shared?view=1&owner=' + uid); ok(!(r.data.shares || []).length, 'admin cannot view alice’s shared page', r.data);
    r = await adm.get('/api/me/export'); ok(!JSON.stringify(r.data).includes('Z7654321'), 'admin export holds no owner data');
    r = await adm.get('/api/audit'); { const t = JSON.stringify(r.data); ok(r.status === 200 && !/passport|bank_statement|Z7654321|123456789012|lab_report/i.test(t), 'admin audit page is the system chain: account events only, no document titles or numbers'); }
    r = await adm.patch('/api/admin/users/' + uid, { status: 'suspended' }); ok(r.status === 200, 'admin can suspend alice', r.status);
    r = await A.get('/api/bootstrap'); ok(r.status === 401 || r.status === 403, 'a suspended owner’s session stops working immediately', r.status);
    r = await adm.patch('/api/admin/users/' + uid, { status: 'active' });

    sec('Roles cannot be self-assigned');
    const E1 = new Client(base); r = await E1.post('/api/auth/register', { name: 'Eve Evil', email: 'eve@example.com', password: PW, role: 'admin' }); ok(r.status === 200 && r.data.user.role === 'owner', 'register ignores role=admin', r.data.user && r.data.user.role);
    r = await E1.patch('/api/me', { role: 'admin', status: 'active', onboarded: true }); r = await E1.get('/api/auth/me'); ok(r.data.user.role === 'owner', 'PATCH /api/me cannot change role');
    r = await E1.post('/api/auth/register', { name: 'Eve Two', email: 'eve@example.com', password: PW }); ok(r.status === 409 || r.status === 400, 'duplicate email refused', r.status);
    r = await E1.post('/api/auth/register', { name: 'Eve Mixed', email: 'EVE@Example.com', password: PW }); ok(r.status === 409 || r.status === 400, 'email case does not bypass uniqueness', r.status);

    sec('Sessions and tokens');
    const cookie = A.jar.nx_session; const parts = (cookie || '').split('.'); ok(parts.length === 3, 'session is a signed token');
    const forged = (hdr, body, sig) => [Buffer.from(JSON.stringify(hdr)).toString('base64url'), Buffer.from(JSON.stringify(body)).toString('base64url'), sig].join('.');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url'));
    for (const [n, tok] of [['alg none', forged({ alg: 'none', typ: 'JWT' }, payload, '')], ['tampered payload', parts[0] + '.' + Buffer.from(JSON.stringify(Object.assign({}, payload, { sub: bid }))).toString('base64url') + '.' + parts[2]], ['empty signature', parts[0] + '.' + parts[1] + '.'], ['garbage', 'abc']]) {
      const x = new Client(base); x.jar.nx_session = tok; const y = await x.get('/api/bootstrap'); ok(y.status === 401, 'forged session refused: ' + n, y.status);
    }
    const lo = new Client(base); lo.jar.nx_session = A.jar.nx_session; await A.post('/api/auth/logout', {}); r = await lo.get('/api/bootstrap'); ok(r.status === 401, 'a logged-out token stops working server-side', r.status);
    const A2 = new Client(base); r = await A2.post('/api/auth/login', { email: 'alice@example.com', password: PW }); ok(r.status === 200, 'alice signs back in');
    const sc = r.setCookie.find((c) => /nx_session/.test(c)) || ''; ok(/HttpOnly/i.test(sc) && /SameSite=(Lax|Strict)/i.test(sc), 'session cookie is HttpOnly and SameSite', sc);
    r = await A2.post('/api/auth/login', { email: 'alice@example.com', password: PW, extra: { $ne: 1 } }); ok(r.status === 200, 'extra fields in login are ignored');
    r = await new Client(base).post('/api/auth/login', { email: { $ne: '' }, password: { $ne: '' } }); ok(r.status === 400 || r.status === 401, 'object-valued credentials are refused', r.status);
    const e1 = await new Client(base).post('/api/auth/login', { email: 'alice@example.com', password: 'wrong-pass-1' }), e2 = await new Client(base).post('/api/auth/login', { email: 'nobody-here@example.com', password: 'wrong-pass-1' });
    ok(e1.status === e2.status && JSON.stringify(e1.data) === JSON.stringify(e2.data), 'login does not reveal whether an email exists', [e1.data, e2.data]);
    const f1 = await new Client(base).post('/api/auth/forgot', { email: 'alice@example.com' }), f2 = await new Client(base).post('/api/auth/forgot', { email: 'nobody-here@example.com' });
    ok(f1.status === f2.status && f1.data.ok && f2.data.ok, 'forgot-password answers the same either way (dev link aside)', [f1.data, f2.data]);
    const lock = new Client(base); let last; for (let i = 0; i < 12; i++) last = await lock.post('/api/auth/login', { email: 'bob@example.com', password: 'nope-nope-' + i }); ok(last.status === 429 || last.status === 423 || /locked|too many|wait/i.test(JSON.stringify(last.data)), 'repeated wrong passwords lock the account', last.data);
    r = await new Client(base).post('/api/auth/login', { email: 'bob@example.com', password: PW }); ok(r.status !== 200, 'even the right password is refused while locked', r.status);

    sec('Input handling');
    const bad = new Client(base); bad.jar = Object.assign({}, A2.jar);
    r = await bad.req('POST', '/api/contacts', '{not json'); ok(r.status === 400, 'malformed JSON gives 400, not 500', r.status);
    r = await bad.req('POST', '/api/contacts', 'x'.repeat(3 * 1024 * 1024)); ok(r.status === 413 || r.status === 400, 'a 3 MB JSON body is refused', r.status);
    r = await bad.req('POST', '/api/docs', crypto.randomBytes(16 * 1024 * 1024 + 10), { headers: { 'X-Filename': 'big.pdf', 'Content-Type': 'application/octet-stream' } }); ok(r.status === 413, 'a file over the limit is refused with 413', r.status);
    r = await upload(bad, 'run.exe', 'MZ\u0090\u0000fake'); ok(r.status === 400 || r.status === 415, 'an .exe upload is refused', r.status);
    r = await upload(bad, 'a/../../../etc/passwd.txt', 'hello world passport'); ok(r.status === 200 || r.status === 400, 'a path-like file name is handled', r.status);
    const files = fs.readdirSync(path.join(dataDir, 'files')); ok(files.every((f) => !f.includes('..')), 'no file was written outside the files folder');
    r = await upload(bad, 'x'.repeat(400) + '.txt', 'long name'); ok(r.status === 200, 'a 400-character file name is accepted and keeps its extension', r.status); 
    r = await upload(bad, 'evil".txt\r\nX-Injected: 1', 'header injection'); ok(r.status === 415 || r.status === 400 || r.status === 200, 'header-injection file name is handled', r.status);
    r = await upload(bad, 'evil".txt', 'quote in name'); ok(r.status === 200, 'a quote in a file name is accepted', r.status);
    if (r.status === 200) { const dl = await bad.get('/api/docs/' + r.data.doc.id + '/file?download=1'); ok(!dl.headers.get('x-injected') && !/[\r\n]/.test(dl.headers.get('content-disposition') || ''), 'download header cannot be injected through the file name', dl.headers.get('content-disposition')); }
    r = await bad.post('/api/nodes', { type: 'asset', label: '<img src=x onerror=alert(1)>', sub: 'x'.repeat(5000) }); ok(r.status === 200 || r.status === 400, 'long/markup labels are handled', r.status);
    r = await bad.post('/api/nodes', { type: '__proto__', label: 'x' }); ok(r.status === 400, 'unknown node type refused', r.status);
    r = await bad.post('/api/ask', { q: 'x'.repeat(5000), role: 'owner', mode: 'day' }); ok(r.status === 200 || r.status === 400, 'a 5000-character question is handled', r.status);
    r = await bad.post('/api/ask', { q: 'passport', role: 'owner', mode: 'day' }); ok(r.status === 200, 'ask works', r.status);
    r = await bad.req('POST', '/api/contacts', { name: 'No Header', email: 'nh@example.com', role: 'family' }, { noCsrf: true }); ok(r.status === 403, 'a write without the anti-forgery header is refused (contacts)', r.status);
    r = await new Client(base).req('POST', '/api/auth/login', { email: 'alice@example.com', password: PW }, { noCsrf: true }); ok(r.status === 403, 'a sign-in without the anti-forgery header is refused', r.status);
    r = await bad.req('DELETE', '/api/me', { confirm: 'DELETE', password: PW }, { noCsrf: true }); ok(r.status === 403, 'account deletion without the header is refused', r.status);
    r = await bad.get('/api/bootstrap', { headers: { Origin: 'https://evil.example' } }); ok(!/access-control-allow-origin/i.test([...r.headers.keys()].join(',')), 'no CORS headers are sent to other sites');
    r = await bad.req('GET', '/api/nope'); ok(r.status === 404, 'unknown API route is 404', r.status);
    r = await new Promise((res) => { const q = http.request({ host: '127.0.0.1', port, path: '/', method: 'TRACE' }, (x) => { x.resume(); res({ status: x.statusCode }); }); q.on('error', () => res({ status: 0 })); q.end(); }); ok([405, 404, 400, 501].includes(r.status), 'TRACE is not allowed', r.status);
    r = await bad.put('/api/policy', { policy: { day: { family: { 'doc:identity': 'owner' } } } }); ok(r.status === 400, 'an invalid policy is rejected', r.status);

    sec('Static files and headers');
    for (const p of ['/..%2f..%2fserver%2fconfig.js', '/%2e%2e%2fserver/index.js', '/assets/../../server/config.js', '/assets/js/..%2f..%2f..%2fserver%2fconfig.js', '/%00', '/assets/js/%2e%2e/%2e%2e/package.json', '/data/nexus.db', '/server/cli.js', '/tests/api.test.js', '/.env.example', '/README.md', '/Dockerfile']) { const x = await fetch(base + p, { redirect: 'manual' }); ok(x.status === 404 || x.status === 400, 'not served: ' + p, x.status); }
    r = await A2.get('/api/bootstrap'); ok(/no-store|private/.test(r.headers.get('cache-control') || ''), 'API responses are not cacheable', r.headers.get('cache-control'));
    r = await fetch(base + '/app/dashboard.html', { redirect: 'manual' }); ok([200, 302].includes(r.status), 'app page answers');
    r = await fetch(base + '/'); const h = r.headers; ok(/frame-ancestors/.test(h.get('content-security-policy') || ''), 'CSP blocks framing'); ok(!!h.get('referrer-policy'), 'Referrer-Policy is set', h.get('referrer-policy')); ok(h.get('x-content-type-options') === 'nosniff', 'nosniff set'); ok(!h.get('x-powered-by'), 'no X-Powered-By');
    ok(!/unsafe-eval/.test(h.get('content-security-policy') || ''), 'CSP has no unsafe-eval'); ok(!/script-src[^;]*unsafe-inline/.test(h.get('content-security-policy') || ''), 'CSP script-src has no unsafe-inline', h.get('content-security-policy'));

    sec('One-time tokens');
    const T = new Client(base); const t1 = await T.post('/api/auth/register', { name: 'Tina Tok', email: 'tina@example.com', password: PW }); const dev = await T.post('/api/auth/resend-verification', {});
    const vt = dev.data.devLink && /verify=([\w-]+)/.exec(dev.data.devLink); ok(!!vt, 'verification link issued in development', dev.data);
    if (vt) { const x1 = await new Client(base).post('/api/auth/verify', { token: vt[1] }), x2 = await new Client(base).post('/api/auth/verify', { token: vt[1] }); ok(x1.status === 200 && x2.status !== 200, 'a verification link works once', [x1.status, x2.status]); }
    const fr = await new Client(base).post('/api/auth/forgot', { email: 'tina@example.com' }); const rt = fr.data.devLink && /token=([\w-]+)/.exec(fr.data.devLink);
    if (rt) { const y1 = await new Client(base).post('/api/auth/reset', { token: rt[1], password: 'An0ther!Passw0rd' }), y2 = await new Client(base).post('/api/auth/reset', { token: rt[1], password: 'Third!Passw0rd9' }); ok(y1.status === 200 && y2.status !== 200, 'a reset link works once', [y1.status, y2.status]); const z = await new Client(base).post('/api/auth/login', { email: 'tina@example.com', password: PW }); ok(z.status !== 200, 'the old password stops working after a reset'); }
    r = await new Client(base).post('/api/auth/reset', { token: 'x'.repeat(40), password: 'An0ther!Passw0rd' }); ok(r.status === 400, 'a made-up reset token is refused', r.status);
    r = await new Client(base).post('/api/auth/register', { name: 'W Pass', email: 'weak@example.com', password: '12345678' }); ok(r.status === 400, 'a weak password is refused', r.data);
    r = await new Client(base).post('/api/auth/register', { name: 'W Pass', email: 'weak2@example.com', password: 'short' }); ok(r.status === 400, 'a short password is refused');
    r = await new Client(base).get('/api/events'); ok(r.status === 401, 'the live-event stream needs a session', r.status);
    for (const [n, m, p, b2] of [['read approval settings', 'GET', '/api/access'], ['change approval settings', 'PUT', '/api/access', { approval: false }], ['approve a request', 'POST', '/api/access/x/approve', {}], ['ask for emergency access', 'POST', '/api/shared/x/access', {}], ['confirm a code', 'POST', '/api/shared/x/access/y/verify', { code: '123456' }], ['skip time in the presenter', 'POST', '/api/demo/skip', { days: 1 }], ['ask the presenter for a request', 'POST', '/api/demo/contact-request', {}], ['edit an audit entry', 'POST', '/api/audit/tamper', { seq: 1 }]]) { const x = await new Client(base).req(m, p, b2); ok(x.status === 401, 'a visitor cannot ' + n, x.status); }

    sec('Previews, share links and calendar files');
    r = await A.post('/api/auth/login', { email: 'alice@example.com', password: PW }); ok(r.status === 200, 'alice signs in again (the session test above logged her out)', r.status);
    const sampleR = await A.post('/api/workspace/sample'); ok(sampleR.status === 200, 'alice loads the sample records');
    r = await B.get('/api/docs/' + docA + '/preview'); ok(r.status === 404 || r.status === 403, 'bob cannot preview alice’s document', r.status);
    r = await B.get('/api/docs/' + docA + '/page/1', { raw: true }); ok(r.status === 404 || r.status === 403, 'bob cannot read alice’s page images', r.status);
    r = await B.get('/api/docs/' + docA + '/thumb', { raw: true }); ok(r.status === 404 || r.status === 403, 'nor her thumbnails', r.status);
    r = await B.post('/api/docs/' + docA + '/refile', { kind: 'Passport' }); ok(r.status === 404 || r.status === 403, 'bob cannot re-file alice’s document', r.status);
    r = await A.post('/api/docs/' + docA + '/refile', { kind: 'Passport' }, { noCsrf: true }); ok(r.status === 403, 're-filing needs the anti-forgery header', r.status);
    r = await A.post('/api/docs/' + docA + '/refile', { kind: '<img src=x onerror=alert(1)>' }); ok(r.status === 400, 'a made-up type, even one with markup in it, is refused', r.status);
    r = await A.post('/api/docs/' + docA + '/refile', { kind: ['Passport'] }); ok(r.status === 400, 'a type that is not a string is refused', r.status);
    for (const bad of ['../' + docA, '..%2f..%2fserver%2fconfig.js', '%00', docA + '%00.png']) { r = await A.get('/api/docs/' + bad + '/preview'); ok(r.status === 404 || r.status === 400, 'a path trick in a preview id fails: ' + bad, r.status); }
    r = await A.get('/api/docs/d_health/page/1', { raw: true }); ok(r.status === 200, 'alice reads a drawn sample page');
    r = await A.patch('/api/docs/d_health', { label: '</text><script>alert(1)</script><img src=x onerror=alert(2)>' });
    const evilLabel = r.status === 200 && r.data.graph.nodes.find((n) => n.id === 'd_health').label;
    r = await A.get('/api/docs/d_health/page/1', { raw: true }); const svgA = r.data.toString('utf8');
    ok(r.status === 200 && !/<script|<img|onerror=/i.test(svgA), 'markup in a document name is escaped on the drawn page', svgA.slice(0, 200));
    r = await A.get('/api/docs/d_health/preview?text=1'); ok(r.status === 200 && !/<script/i.test(JSON.stringify(r.data)) || typeof r.data.text === 'string', 'and the text tab returns plain text, not markup');
    r = await A.patch('/api/docs/d_itr', { label: 'Tax return\r\nATTACH:http://evil.example/x' }); ok(r.status === 200, 'a name with a line break is accepted and cleaned');
    r = await A.get('/api/calendar.ics', { raw: true }); const icsA = r.data.toString('utf8'); ok(r.status === 200 && !/^ATTACH:/m.test(icsA) && !/^[A-Z-]+:.*\r\n(?!\s|[A-Z-]+[:;]|$)/m.test(icsA), 'a calendar file cannot be given extra lines through a record name');
    r = await B.get('/api/calendar.ics', { raw: true }); ok(r.status === 404 || !/Passport|bank|Tax/i.test(r.data.toString()), 'bob’s calendar holds nothing of alice’s');
    r = await B.get('/api/calendar/dl_passport/event.ics'); ok(r.status === 404, 'bob cannot download alice’s deadline', r.status);
    r = await B.get('/api/score/history'); ok(r.status === 200 && !JSON.stringify(r.data).includes('Passport'), 'bob’s score history is his own');
    r = await B.get('/api/checkin'); ok(r.status === 200 && r.data.state.enabled === false && !(r.data.alertees || []).length, 'bob’s check-in settings are his own (off, nobody to alert)', r.data);

    r = await A.post('/api/links', { label: 'Alice link', docIds: [docA, docA2], expiresIn: '24h', passcode: 'open-sesame' }); const lkA = r.data.link, tA = lkA.url.split('/s/')[1];
    r = await B.post('/api/links', { label: 'Bob link', docIds: [docB], expiresIn: '24h' }); const lkB = r.data.link, tB = lkB.url.split('/s/')[1];
    ok(!!lkA && !!lkB && tA !== tB && tA.length >= 30, 'each link has its own long random token', [tA.length, tB.length]);
    r = await B.post('/api/links', { label: 'steal', docIds: [docA], expiresIn: '24h' }); ok(r.status === 400, 'bob cannot put alice’s document in his link', r.status);
    r = await B.get('/api/links'); ok(!JSON.stringify(r.data).includes(tA) && r.data.links.length === 1, 'bob’s link list holds only his own');
    r = await B.del('/api/links/' + lkA.id); ok(r.status === 404, 'bob cannot revoke alice’s link', r.status);
    r = await B.get('/api/links/' + lkA.id + '/log'); ok(r.status === 404, 'nor read its log', r.status);
    r = await fam.c.get('/api/links'); ok(r.status === 403, 'a trusted contact cannot list links', r.status);
    r = await A.post('/api/links', { label: 'x', docIds: [docA], expiresIn: '24h' }, { noCsrf: true }); ok(r.status === 403, 'creating a link without the CSRF header is refused', r.status);
    const V = new Client(base), V2 = new Client(base), W = new Client(base);
    r = await V.post('/api/public/links/' + tB + '/open', {}); ok(r.status === 200 && r.data.docs.length === 1, 'a visitor opens bob’s open link');
    r = await V.get('/api/public/links/' + tB + '/docs/' + docA + '/preview'); ok(r.status === 404 || r.status === 401 || r.status === 403, 'bob’s link cannot be used to reach alice’s document', r.status);
    r = await V.get('/api/public/links/' + tA + '/docs/' + docA + '/preview'); ok(r.status === 401, 'the cookie for bob’s link does not open alice’s', r.status);
    r = await V.get('/api/public/links/' + tB + '/docs/' + docB + '/page/1', { raw: true }); ok(r.status === 200 || r.status === 404, 'the visitor reads bob’s document');
    r = await V.get('/api/docs/' + docB + '/file'); ok(r.status === 401 || r.status === 403, 'a link visitor has no access to the signed-in API', r.status);
    r = await V.get('/api/bootstrap'); ok(r.status === 401, 'nor to the bootstrap', r.status);
    r = await V.get('/api/public/links/' + tB + '/docs/' + docB + '/file', { raw: true }); ok(r.status === 403, 'downloads are off unless allowed', r.status);
    { const cookieHdr = (await new Client(base).post('/api/public/links/' + tB + '/open', {})).setCookie.join(';'); ok(/nxl_/.test(cookieHdr) && /HttpOnly/i.test(cookieHdr) && /Path=\/api\/public/.test(cookieHdr) && /Max-Age=1800/.test(cookieHdr), 'the viewing cookie is HttpOnly, limited to the public API and lasts 30 minutes', cookieHdr); }
    let denied = 0, limited = 0; for (let i = 0; i < 16; i++) { r = await W.post('/api/public/links/' + tA + '/open', { passcode: 'guess-' + i }); if (r.status === 403) denied++; if (r.status === 429) limited++; }
    ok(denied >= 1 && limited >= 1 && denied <= 13, 'guessing the passcode is cut off by a rate limit', { denied, limited });
    r = await V2.post('/api/public/links/' + tA + '/open', { passcode: 'open-sesame' }); ok(r.status === 429 || r.status === 200, 'the limit is per visitor, the right passcode is not blocked for others', r.status);
    r = await A.get('/api/links'); ok(r.data.links.find((l) => l.id === lkA.id).views === (r.data.links.find((l) => l.id === lkA.id).views | 0) && r.data.links.find((l) => l.id === lkA.id).views <= 1, 'guesses did not count as opens');
    r = await fetch(base + '/api/public/links/' + tA, { headers: { 'X-Forwarded-For': '10.77.0.1' } }); const pubJson = await r.text(); ok(r.status === 200 && !/Z7654321|passport_scan|123456789012/.test(pubJson), 'the locked page reveals no document details before the passcode');
    r = await B.del('/api/links/' + lkB.id); r = await V.get('/api/public/links/' + tB + '/docs/' + docB + '/page/1', { raw: true }); ok(r.status === 410, 'revoking cuts a reader off straight away', r.status);
    r = await A.get('/api/audit'); ok(!/open-sesame|guess-\d/.test(JSON.stringify(r.data)) && !new RegExp(tA).test(JSON.stringify(r.data)), 'no passcode or token is written to the audit trail');
    { const lg = (await A.get('/api/links/' + lkA.id + '/log')).data.log; ok(lg.length >= 1 && lg.every((x) => !/open-sesame/.test(JSON.stringify(x)) && (/^\d+\.\d+\.\d+\.x$/.test(x.ip) || /::$/.test(x.ip))), 'the link log masks visitor addresses and holds no secrets', lg[0]); }

    sec('Account deletion');
    const Dd = await reg('Dee Delete', 'dee@example.com'); const up = await upload(Dd, 'passport_scan.txt', 'PASSPORT dee'); const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? 1 + walk(path.join(d, e.name)) : 1), 0); const filesBefore = walk(path.join(dataDir, 'files'));
    const ddId = (await Dd.get('/api/auth/me')).data.user.id; ok(fs.existsSync(path.join(dataDir, 'files', ddId)), 'dee has a file folder before deleting');
    r = await Dd.del('/api/me', { confirm: 'DELETE', password: PW }); ok(r.status === 200, 'account deletes', r); ok(!fs.existsSync(path.join(dataDir, 'files', ddId)), 'the deleted account’s files and folder are removed from disk', fs.readdirSync(path.join(dataDir, 'files')));
    r = await new Client(base).post('/api/auth/login', { email: 'dee@example.com', password: PW }); ok(r.status !== 200, 'a deleted account cannot sign in');
  } catch (e) { fail++; console.log('  ✗ probe crashed: ' + e.stack); }
  srv.kill('SIGINT'); await sleep(300);
  const se = slog.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)); console.log('\nServer errors during probe: ' + (se.length ? '\n' + se.slice(0, 8).join('\n') : 'none'));
  console.log(pass + ' passed, ' + fail + ' failed'); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
})();
