/* The demo accounts: a reset puts the whole starting state back, and every demo feature works with Groq and the internet unavailable.
   Real server on a throwaway data folder. Groq is pointed at a port where nothing is listening, which is what "no internet" looks like to the server.
   Run:  node tests/demo.test.js   (Node 22.13+; no packages) */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 600) : '')); } };
const section = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ipN = 20;
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.2.0.' + ipN++; }
  async req(method, p, body, o) {
    o = o || {}; const headers = Object.assign({ 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }, o.headers || {});
    if (Object.keys(this.jar).length) headers.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    let payload = body; if (body !== undefined && !Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(this.base + p, { method, headers, body: payload });
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; const data = ct.includes('json') ? await r.json().catch(() => null) : await r.text();
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b === undefined ? {} : b); } patch(p, b) { return this.req('PATCH', p, b); } put(p, b) { return this.req('PUT', p, b); } del(p, b) { return this.req('DELETE', p, b === undefined ? {} : b); }
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-demo-')), port = 4000 + Math.floor(Math.random() * 90), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', GROQ_API_KEY: 'test-key', GROQ_BASE_URL: 'http://127.0.0.1:9', ASSISTANT_PER_MINUTE: '200' });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT }); let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) { console.error('Server did not start:\n' + log); process.exit(1); }
  try { await run(base); } catch (e) { fail++; failures.push('test crashed: ' + e.message); console.error(e); }
  srv.kill('SIGINT'); await sleep(400);
  const bad = log.split('\n').filter((l) => /\[unhandled\]/.test(l)); if (bad.length) { fail++; failures.push('server logged unhandled errors'); console.log(bad.slice(0, 6).join('\n')); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + failures.join('\n - '));
  fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
}

/* everything an audience can see about the starting state, in one comparable value */
async function snapshot(c) {
  const b = (await c.get('/api/bootstrap')).data, ws = b.ws || {};
  const pick = async (p) => { const r = await c.get(p); return r.status === 200 ? r.data : { status: r.status }; };
  const letters = (await pick('/api/letters')).letters || [], links = (await pick('/api/links')).links || [], docs = (await pick('/api/docs')).docs || [], cal = await pick('/api/calendar');
  return {
    score: b.score && b.score.total, nodes: (ws.nodes || []).map((n) => n.id).sort(), edges: (ws.edges || []).length, contacts: (b.contacts || []).map((x) => x.id + ':' + x.role).sort(),
    emergency: !!(ws.emergency && ws.emergency.active), prefs: JSON.stringify(Object.keys((b.user && b.user.prefs) || {}).sort().map((k) => [k, b.user.prefs[k]]).filter(([k]) => !/^tz|^theme|^seen/.test(k))),
    letters: letters.map((l) => l.id + ':' + l.state).sort(), links: links.filter((l) => l.status !== 'revoked').length, docs: docs.map((d) => d.id).sort(),
    checkin: (await pick('/api/checkin')).state && (await pick('/api/checkin')).state.stage, access: ((await pick('/api/access')).requests || []).length,
    policy: JSON.stringify((await pick('/api/policy')).policy), drills: ((await pick('/api/drills')).drills || []).length, calendar: JSON.stringify((cal.items || cal.events || []).map((x) => x.id || x.title).sort())
  };
}

async function run(base) {
  const demo = new Client(base); let r;
  section('The demo owner and the internet being away');
  r = await demo.post('/api/auth/demo', { role: 'owner' }); ok(r.status === 200, 'the demo owner signs in');
  const cfg = (await demo.get('/api/bootstrap')).data; ok(cfg.user.demo === true, 'it is a demo account');
  const start = await snapshot(demo); ok(start.nodes.length > 30 && start.contacts.length === 5 && start.letters.length === 4, 'the starting state has the sample records, five trusted people and four sealed letters', { n: start.nodes.length, c: start.contacts, l: start.letters });

  section('Every demo feature that could call Groq still answers with Groq unreachable');
  r = await demo.post('/api/assistant/chat', { message: 'What is due soon?' }); ok(r.status === 200 && /Passport/.test(r.data.text) && r.data.ai.used === false, 'the assistant answers on this device', r.data);
  r = await demo.post('/api/assistant/chat', { message: 'What is the waiting period for pre-existing conditions in my health policy?', conversation: r.data.conversation }); ok(r.status === 200 && r.data.found && /24 months/.test(r.data.text) && r.data.citations.length >= 1 && r.data.ai.used === false, 'a document question is answered from the document, with its page', r.data);
  r = await demo.post('/api/ask', { q: 'When does my passport expire?' }); ok(r.status === 200 && /2027|Jan/.test(JSON.stringify(r.data)), 'Ask works', r.data);
  r = await demo.post('/api/docs/analyse', undefined); ok(r.status === 400 || r.status === 200 || r.status === 404 || r.status === 415, 'the analyse route does not crash without a file', r.status);
  const up = await demo.req('POST', '/api/docs', Buffer.from('MEDICAL REPORT\nBlood group: O positive\nAllergies: penicillin\nDate: 05/11/2026\n'), { headers: { 'X-Filename': 'lab-offline.txt', 'Content-Type': 'application/octet-stream' } });
  ok(up.status === 200 || up.status === 201, 'an upload is read with Groq away', up.data);
  const pend = up.data && (up.data.pending || up.data);
  ok(pend && (pend.how || (pend.suggest && pend.suggest.how) || JSON.stringify(pend).length > 20) && !/"conf"/.test(JSON.stringify(up.data)), 'and gets a suggestion by the built-in rules, with no percentage', Object.keys(up.data || {}));
  const pid = (pend && (pend.id || pend.pendingId)) || (up.data && up.data.id);
  if (pid) { r = await demo.del('/api/docs/pending/' + pid); ok(r.status === 200, 'cancel the pending upload'); }

  section('A reset puts everything back');
  r = await demo.post('/api/assistant/chat', { message: 'Who can access my records in an emergency?' });
  await demo.patch('/api/me', { prefs: { aiAsk: false, aiClassify: false } });
  r = await demo.post('/api/contacts', { name: 'Reset Tester', email: 'reset-tester@example.com', role: 'family', relation: 'Cousin' }); ok(r.status === 200 || r.status === 201, 'add a contact', r.data);
  r = await demo.post('/api/nodes', { type: 'account', label: 'Reset test account', cat: 'financial' }); const addedNode = r.data && (r.data.node && r.data.node.id || r.data.id);
  r = await demo.post('/api/links', { label: 'Reset test link', docIds: ['d_passport'], expiresIn: '7d', maxViews: 2, passcode: 'blue-1234' }); ok(r.status === 200 || r.status === 201, 'create a share link', r.data);
  r = await demo.post('/api/drills', { label: 'Reset drill', ids: ['a_phone', 'ac_email'] });
  r = await demo.put('/api/policy', { policy: (await demo.get('/api/policy')).data.policy }); 
  r = await demo.post('/api/emergency/declare', { scenario: 'medical-crisis', ctx: { note: 'Rehearsal' } }); ok(r.status === 200, 'declare an emergency', r.data);
  r = await demo.post('/api/demo/skip', { days: 17 });
  r = await demo.post('/api/notifications/read', {});
  const mid = await snapshot(demo); ok(JSON.stringify(mid) !== JSON.stringify(start), 'the workspace has really changed (contact, link, drill, emergency, check-in)');
  r = await demo.post('/api/me/reset-demo'); ok(r.status === 200, 'reset the demo');
  const after = await snapshot(demo);
  for (const k of Object.keys(start)) ok(JSON.stringify(start[k]) === JSON.stringify(after[k]), 'after the reset, ' + k + ' is as it was at the start', { was: start[k], now: after[k] });
  const prefs = (await demo.get('/api/bootstrap')).data.user.prefs || {};
  ok(prefs.aiAsk !== false && prefs.aiClassify !== false, 'the demo account’s Cloud AI switches are on again after a reset (demo accounts have them on)', prefs);
  r = await demo.post('/api/assistant/chat', { message: 'What is due soon?' }); ok(r.status === 200 && /Health insurance/.test(r.data.text), 'the assistant answers from the restored records');
  r = await demo.get('/api/audit/verify'); ok(r.data && r.data.ok === true, 'the audit chain still verifies after all of it');
  await demo.post('/api/me/reset-demo');
  const again = await snapshot(demo); ok(JSON.stringify(again) === JSON.stringify(start), 'a second reset gives the same state again');

  section('The other demo accounts');
  for (const role of ['contact', 'doctor', 'admin']) { const c = new Client(base); r = await c.post('/api/auth/demo', { role }); ok(r.status === 200, role + ' demo signs in'); r = await c.get('/api/bootstrap'); ok(r.status === 200 && r.data.user && r.data.user.demo === true, role + ' demo loads its workspace with Groq away'); }
  const kar = new Client(base); await kar.post('/api/auth/demo', { role: 'contact' }); r = await kar.get('/api/shared/owners'); ok(r.status === 200 && r.data.owners.length >= 1, 'the family contact sees the owner who trusts them');
}

main().catch((e) => { console.error(e); process.exit(1); });
