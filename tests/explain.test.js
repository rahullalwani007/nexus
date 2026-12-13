/* Plain-language explanations (score, impact, deadlines, contacts, documents), tested over HTTP against the real server on a throwaway data folder, with a local stand-in for Groq.
   The stand-in is not a model: it proves how NEXUS builds the request, checks the reply and falls back, not how well Groq reads a description.
   Run:  node tests/explain.test.js   (Node 22.13+; no packages) */
'use strict';
const { spawn } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
const E = require('../public/assets/js/engine.js'); const standin = require('./groq-standin');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra).slice(0, 500) : '')); } };
const section = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 110;
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.4.0.' + ipN++; }
  async req(method, p, body) {
    const headers = { 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip };
    if (Object.keys(this.jar).length) headers.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    let payload; if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(this.base + p, { method, headers, body: payload });
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; return { status: r.status, data: ct.includes('json') ? await r.json().catch(() => null) : await r.text() };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b === undefined ? {} : b); } patch(p, b) { return this.req('PATCH', p, b); }
}
async function main() {
  const groq = await standin.start(E), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-exp-'));
  const port = 3990 + Math.floor(Math.random() * 90), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url, AI_HELP_PER_MINUTE: '60' });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) { console.error('Server did not start:\n' + log); process.exit(1); }
  try { await run(base, groq); } catch (e) { fail++; failures.push('test crashed: ' + e.message); console.error(e); }
  srv.kill('SIGINT'); await sleep(400); await groq.close();
  const bad = log.split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l));
  if (bad.length) { fail++; failures.push('server logged errors'); console.log('\nServer logged errors:\n' + bad.slice(0, 8).join('\n')); } else console.log('\n  ✓ the server logged no errors');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + failures.join('\n - '));
  fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(fail ? 1 : 0);
}

async function run(base, groq) {
  const owner = new Client(base); let r = await owner.post('/api/auth/demo', { role: 'owner' });
  ok(r.status === 200, 'open the demo owner');
  const boot = () => owner.get('/api/bootstrap').then((x) => x.data);
  const b0 = await boot(), g0 = { nodes: b0.ws.nodes, edges: b0.ws.edges };
  const explain = (kind, id) => owner.post('/api/ai/explain', id === undefined ? { kind } : { kind, id });
  const setCloud = (on) => owner.patch('/api/me', { prefs: { aiAsk: on, aiClassify: on } });
  const node = (re) => b0.ws.nodes.find((n) => re.test(n.label));
  const script = (o) => groq.script.push({ content: JSON.stringify(o) });
  const sc = E.score(g0, b0.contacts || [], b0.ws.have);

  section('Who may ask');
  const anon = new Client(base); r = await anon.post('/api/ai/explain', { kind: 'score' }); ok(r.status === 401, 'signed-out visitors are refused', r.status);
  const contact = new Client(base); await contact.post('/api/auth/demo', { role: 'contact' }); r = await contact.post('/api/ai/explain', { kind: 'score' }); ok(r.status === 403, 'a trusted contact cannot use it for the owner\'s records', r.status);
  r = await explain('nonsense'); ok(r.status === 400, 'an unknown kind is refused', r.status);
  r = await explain('impact', 'x_not_there'); ok(r.status === 404, 'impact of a record that does not exist is a 404', r.status);
  r = await explain('impact', 'me'); ok(r.status === 404, 'the person themself is not a record to lose', r.status);
  r = await explain('doc', node(/smartphone/i).id); ok(r.status === 404, 'doc needs a document', r.status);
  r = await explain('contacts', 'c_not_there'); ok(r.status === 404, 'a contact that does not exist is a 404', r.status);

  section('Without Cloud AI: the plain explanation, from the records');
  await setCloud(false); groq.requests.length = 0;
  r = await explain('score'); let a = r.data;
  ok(r.status === 200 && a.mode === 'local' && a.ai.used === false && /Cloud AI is off/.test(a.ai.reason), 'works with Cloud AI off and says why it is not AI', a.ai);
  ok(new RegExp('score is ' + sc.score + ' out of 100').test(a.summary), 'the score in the text is the engine\'s score (' + sc.score + ')', a.summary);
  const missing = sc.cats.reduce((n, c) => n + c.items.filter((i) => !i.have).length, 0);
  ok(a.actions.length === Math.min(4, missing) && a.actions.every((x) => x.label && x.gain), 'it lists the biggest missing items with the points each adds', a.actions);
  r = await explain('impact', node(/smartphone/i).id); a = r.data;
  ok(r.status === 200 && /Smartphone/.test(a.summary) && /affected directly/.test(a.summary) && a.points.length >= 1, 'impact: says what losing the phone reaches', a.summary);
  ok(a.actions.length >= 1 && a.actions.every((x) => x.label && x.why), 'impact: the first critical steps come from the checklist', a.actions);
  r = await explain('calendar'); a = r.data;
  ok(r.status === 200 && a.actions.length >= 1 && /overdue|falls|due|Nothing falls/i.test(a.summary + a.actions.map((x) => x.why).join(' ')), 'calendar: lists the nearest deadlines in order', a);
  const dueDays = a.actions.map((x) => { const m = /due in (\d+) day|due tomorrow|due today|overdue by (\d+)/.exec(x.why); return m ? (m[2] ? -m[2] : m[1] ? +m[1] : /tomorrow/.test(x.why) ? 1 : 0) : null; }).filter((x) => x != null);
  ok(dueDays.every((d, i) => i === 0 || d >= dueDays[i - 1]), 'calendar: nearest first', dueDays);
  r = await explain('contacts'); a = r.data;
  ok(r.status === 200 && a.points.length >= 3 && /Karthik/.test(a.points.join(' ')), 'contacts: one plain sentence for each person', a.points);
  ok(!/@|\+91|\d{4}/.test(JSON.stringify(a)), 'contacts: no email address or phone number in the explanation', a.points);
  const karthik = (b0.contacts || []).find((c) => /karthik/i.test(c.name)) || (await owner.get('/api/contacts')).data.contacts.find((c) => /karthik/i.test(c.name));
  r = await explain('contacts', karthik.id); a = r.data;
  ok(r.status === 200 && /Karthik/.test(a.summary) && !/Meera|Priya/.test(JSON.stringify(a)), 'contacts: one person only when one is asked for', a.summary);
  const pol0 = JSON.stringify((await owner.get('/api/policy')).data);
  const pass = node(/^Passport$/);
  r = await explain('doc', pass.id); a = r.data;
  ok(r.status === 200 && /Passport/.test(a.summary) && a.fields.some((f) => f.label === 'Type') && a.fields.some((f) => f.label === 'Expires'), 'doc: says what it is and when it expires', a);
  ok(groq.requests.length === 0, 'nothing at all went to Groq with Cloud AI off', groq.requests.length);

  section('With Cloud AI (a stand-in for Groq)');
  await setCloud(true); groq.requests.length = 0; groq.mode = 'ok';
  const miss = sc.cats.flatMap((c) => c.items.filter((i) => !i.have));
  script({ summary: 'Your score is ' + sc.score + ' out of 100, so you are in good shape. **Identity** is strong.', points: ['It is built from ' + sc.cats.length + ' parts.'], actions: [{ id: miss[0].id, why: 'It adds the most points.' }, { id: 'i_invented', why: 'Not a real item' }, { id: miss[0].id, why: 'Duplicate' }] });
  r = await explain('score'); a = r.data;
  ok(r.status === 200 && a.mode === 'ai' && a.ai.used && a.ai.meta && a.ai.meta.model, 'with Cloud AI on it uses it and says so', a.ai);
  ok(a.actions.length === 1 && a.actions[0].label === miss[0].label, 'only real items are kept: an invented id and a duplicate are dropped', a.actions);
  ok(!/[*<>]/.test(a.summary), 'markup is stripped from the reply', a.summary);
  ok(a.actions[0].gain && a.actions[0].href, 'the points and the link come from the engine, not the model', a.actions[0]);
  ok(groq.requests.length === 1, 'exactly one request went to Groq', groq.requests.length);
  const sent = JSON.stringify(groq.requests[0].body.messages);
  ok(!/Karthik|Meera|Sunita|Priya|@nexus\.demo|Madhapur|sealed|letter/i.test(sent), 'no contact names, emails, addresses or sealed letters went to Groq', sent.slice(0, 300));
  r = await explain('score'); a = r.data;
  ok(r.status === 200 && a.mode === 'ai' && a.ai.meta.cached && groq.requests.length === 1, 'the same facts a second time are answered from the cache: no second request', { n: groq.requests.length, meta: a.ai.meta });

  const lap = node(/laptop/i);
  script({ summary: 'Losing the laptop would affect about 4000 records.', points: ['x'] });
  r = await explain('impact', lap.id); a = r.data;
  ok(r.status === 200 && a.mode === 'local' && /could not be reached|did not match/.test(a.ai.reason), 'a reply with a number that is not in the facts is thrown away', a.ai);
  ok(/If you lost Laptop/.test(a.summary), 'and the plain explanation is shown instead', a.summary);

  const phone = node(/smartphone/i);
  script({ summary: 'Losing the phone would hit several things at once.', points: ['Your accounts that send codes to it are the urgent part.', 'Lock or erase it first.'] });
  r = await explain('impact', phone.id); a = r.data;
  ok(a.mode === 'ai' && a.points.length === 2 && a.actions.length >= 1, 'impact: the model\'s wording is used, the checklist steps stay the engine\'s', a);
  const sentI = JSON.stringify(groq.requests[groq.requests.length - 1].body.messages);
  ok(!/Karthik|Meera|Rao\b/.test(sentI), 'impact: names of people in the map are hidden before sending', sentI.slice(0, 300));

  script({ summary: 'Your renewals are close together.', points: ['Start with the earliest.'], order: [{ id: 'dl_not_real', why: 'invented' }] });
  r = await explain('calendar'); a = r.data;
  ok(a.mode === 'local', 'calendar: an order made only of invented ids is rejected', a.mode);

  const cs = (await owner.get('/api/contacts')).data.contacts.filter((c) => c.status !== 'revoked' && c.status !== 'expired');
  script({ summary: 'Each person sees only what their role allows.', people: cs.slice(0, 8).map((c, i) => ({ ref: 'P' + (i + 1), text: 'P' + (i + 1) + ' sees what the role allows day to day, and more in an emergency.' })) });
  r = await explain('contacts'); a = r.data;
  ok(a.mode === 'ai' && a.points.length === Math.min(8, cs.length) && !/\bP\d\b/.test(JSON.stringify(a)) && /Karthik/.test(a.points.join(' ')), 'contacts: the model writes about P1, P2 and the page shows the real first names', a.points);
  const sentC = JSON.stringify(groq.requests[groq.requests.length - 1].body.messages);
  ok(!/Karthik|Meera|Sunita|Priya|Ramesh|@|\+91/.test(sentC), 'contacts: only roles and kinds of record were sent, never a name, email or phone', sentC.slice(0, 300));
  script({ summary: 'Karthik sees little.', people: [{ ref: 'P1', text: 'P1 sees 12 things.' }] });
  r = await explain('contacts', karthik.id); ok(r.data.mode === 'local', 'contacts: a reply that uses a number is rejected', r.data.mode);
  script({ summary: 'Each person sees little.', people: [{ ref: 'P1', text: 'P1 sees little.' }] });
  r = await explain('contacts', (cs.find((c) => c.id !== karthik.id)).id); ok(r.data.mode === 'ai' && r.data.points.length === 1, 'contacts: a plain reply about the one person asked for is used', r.data);
  ok(JSON.stringify((await owner.get('/api/policy')).data) === pol0, 'explaining who can see what changed no rule');

  script({ summary: 'This is your passport, issued by the Republic, which has a validity of ten years.', fields: [{ label: 'Issuer', value: 'text that is not in the document' }] });
  r = await explain('doc', pass.id); a = r.data;
  ok(a.mode === 'ai' && !a.fields.some((f) => f.label === 'Issuer'), 'doc: a "field" that is not in the document text is dropped', a.fields);
  const sentD = JSON.stringify(groq.requests[groq.requests.length - 1].body.messages);
  ok(!/Z\d{7}|[A-Z]\d{7}\b/.test(sentD), 'doc: the passport number was hidden before the excerpt was sent', sentD.slice(0, 200));
  script({ summary: 'It was issued on 1 Jan 2041 and costs 777777.', fields: [] });
  r = await explain('doc', node(/health insurance/i).id); ok(r.data.mode === 'local', 'doc: a date or number that is not in the document is rejected', r.data.mode);

  section('When the AI cannot help');
  groq.script.length = 0; groq.mode = 'fail';
  r = await explain('impact', node(/laptop/i).id); a = r.data;
  ok(r.status === 200 && a.mode === 'local' && /Laptop/.test(a.summary), 'a provider outage still gives the plain explanation', a.ai);
  groq.mode = 'ok'; groq.script.push({ content: 'this is not json' });
  r = await explain('impact', node(/passport/i).id); ok(r.status === 200 && r.data.mode === 'local', 'an unusable reply gives the plain explanation');
  await setCloud(false); groq.requests.length = 0; r = await explain('score'); ok(r.data.mode === 'local' && groq.requests.length === 0, 'switching Cloud AI off stops all requests at once');

  section('It only explains');
  const after = await boot();
  ok(JSON.stringify(after.ws.policy) === JSON.stringify(b0.ws.policy), 'no policy changed');
  ok(!(after.ws.emergency && after.ws.emergency.active), 'no emergency was declared');
  const audit = (await owner.get('/api/audit')).data.entries.filter((e) => e.action === 'ai.explain');
  ok(audit.length >= 8 && audit.every((e) => /^(score|impact|calendar|contacts|doc) \((with|without) AI\)$/.test(e.target)), 'every explanation is in the audit log by kind only, never by its words', audit.slice(0, 3).map((e) => e.target));

  section('Rate limit');
  let last; for (let i = 0; i < 130; i++) last = await explain('score');
  ok(last.status === 429, 'too many in a minute are refused politely', last.status);
}
main();
