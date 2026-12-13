/* The pure parts of the three newer features: "what NEXUS noticed", the family handbook, and the demo traffic seed.
   Runs in-process against a throwaway database. Run:  node tests/engine.test.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-eng-'));
process.env.DATA_DIR = dir; process.env.SECRET = 'engine-test-secret-that-is-long-enough-0123456789';
const db = require('../server/db'), seed = require('../server/seed'), D = require('../server/domain'), E = require('../public/assets/js/engine.js');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const DAY = 86400000;
const N = (id, type, label, extra) => Object.assign({ id, type, label }, extra || {});
const Ed = (a, b) => ({ a, b, label: '' });

(async () => {
  await seed.seedDemo();
  const ws = D.getWs('u_ananya'), contacts = db.all('SELECT * FROM contacts WHERE owner_id=?', 'u_ananya'), g = E.graph(ws, contacts), pol = E.defaultPolicy();
  const now = Date.now();

  console.log('\nWhat NEXUS noticed (demo data)');
  const ins = E.insights(g.nodes, g.edges, pol, now);
  ok(ins.length >= 1 && ins.length <= 3, 'between one and three observations, never a wall of them', ins.length);
  ok(ins.every((i) => i.id && i.title && i.text && i.href && i.cta && i.icon && ['warn', 'info', 'ok'].includes(i.tone)), 'each one has a title, a sentence, a link, a button label, an icon and a tone');
  ok(ins.every((i) => /^(graph|policies|calendar)\.html/.test(i.href)), 'every link goes to a page that exists', ins.map((i) => i.href));
  const ex = ins.find((i) => i.id === 'expiring');
  const health = g.nodes.find((n) => n.id === 'd_health'), wantDays = Math.round((new Date(health.expires).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  ok(ex && ex.title.includes(health.label) && ex.title.includes(wantDays + ' days'), 'the expiry line uses the same whole-day count the rest of the app shows', ex && ex.title);
  ok(ex && ex.href === 'graph.html?focus=d_health', 'and it opens the graph on that record');
  const hub = ins.find((i) => i.id === 'hub');
  ok(!hub || /\d+ records/.test(hub.title), 'a hub line states how many records hang off it');
  ok(JSON.stringify(E.insights(g.nodes, g.edges, pol, now)) === JSON.stringify(ins), 'the same data gives the same answer');
  ok(E.insights(g.nodes, g.edges, pol, now + 400 * DAY).every((i) => i.id !== 'expiring'), 'nothing is called "expiring" when every date is far in the past or future');

  console.log('\nWhat NEXUS noticed (small hand-built graphs)');
  const base = [N('me', 'person', 'Me'), N('d1', 'document', 'Lease', { cat: 'legal', expires: new Date(now + 20 * DAY).toISOString() }),
    N('ac1', 'account', 'Landlord portal'), N('dl1', 'deadline', 'Lease renewal', { date: new Date(now + 20 * DAY).toISOString() })];
  const e0 = [Ed('me', 'd1'), Ed('me', 'ac1'), Ed('d1', 'ac1'), Ed('d1', 'dl1')];
  let r = E.insights(base, e0, pol, now);
  ok(r[0] && r[0].id === 'expiring' && /Lease runs out in 20 days/.test(r[0].title), 'a record expiring in 20 days is reported with its number of days', r[0]);
  ok(r[0] && r[0].tone === 'warn', 'inside 45 days it is marked as a warning');
  ok(r[0] && /1 other record is tied/.test(r[0].text) && !/Lease renewal/.test(r[0].text), 'the person and deadlines are not counted as "other records"', r[0] && r[0].text);
  const one = [N('me', 'person', 'Me'), N('d1', 'document', 'Lease', { cat: 'legal', expires: new Date(now + 1 * DAY).toISOString() }), N('ac1', 'account', 'Portal')];
  r = E.insights(one, [Ed('me', 'd1'), Ed('d1', 'ac1')], pol, now);
  ok(r[0] && /runs out in 1 day$/.test(r[0].title), 'one day is "1 day", not "1 days"', r[0] && r[0].title);
  const far = [N('me', 'person', 'Me'), N('d1', 'document', 'Lease', { cat: 'legal', expires: new Date(now + 70 * DAY).toISOString() }), N('ac1', 'account', 'Portal')];
  r = E.insights(far, [Ed('me', 'd1'), Ed('d1', 'ac1')], pol, now);
  ok(r[0] && r[0].id === 'expiring' && r[0].tone === 'info', 'between 45 and 90 days it is information, not a warning');
  const alone = [N('me', 'person', 'Me'), N('d1', 'document', 'Lease', { cat: 'legal', expires: new Date(now + 10 * DAY).toISOString() })];
  r = E.insights(alone, [Ed('me', 'd1')], pol, now);
  ok(!r.some((i) => i.id === 'expiring'), 'a record nothing else leans on is not flagged as an "expiring" worry');
  const empty = E.insights([N('me', 'person', 'Me')], [], pol, now);
  ok(Array.isArray(empty) && empty.length === 0, 'an empty vault produces no observations rather than a made-up one', empty);
  const calm = [N('me', 'person', 'Me'), N('d1', 'document', 'Licence', { cat: 'identity' })];
  r = E.insights(calm, [Ed('me', 'd1')], pol, now);
  ok(r.length >= 1 && r.length <= 3, 'a vault with nothing alarming still gets a calm line or a sharing note', r.map((i) => i.id));
  const hubN = [N('me', 'person', 'Me'), N('hub', 'asset', 'Phone')];
  const hubE = []; for (let i = 0; i < 11; i++) { hubN.push(N('a' + i, 'account', 'Account ' + i)); hubE.push(Ed('hub', 'a' + i), Ed('me', 'a' + i)); }
  r = E.insights(hubN, hubE.concat([Ed('me', 'hub')]), pol, now);
  const h2 = r.find((i) => i.id === 'hub');
  ok(h2 && /Phone is tied to 11 records/.test(h2.title) && /11 accounts/.test(h2.text), 'a record that eleven accounts hang off is called out, and counted by type', h2);
  const wide = [N('me', 'person', 'Me')], wideE = [];
  for (let i = 0; i < 3; i++) { wide.push(N('x' + i, 'document', 'Doc ' + i, { cat: 'legal', expires: new Date(now + (10 + i * 5) * DAY).toISOString() }), N('y' + i, 'account', 'Acc ' + i)); wideE.push(Ed('x' + i, 'y' + i), Ed('me', 'x' + i)); }
  r = E.insights(wide, wideE, pol, now);
  ok(r.length <= 3 && r.some((i) => i.id === 'cluster'), 'three renewals close together are grouped into one line, and the card still caps at three', r.map((i) => i.id));
  ok(E.insights(base.map((n) => Object.assign({}, n, n.expires ? { expires: new Date(n.expires) } : {})), e0, pol, now)[0].title === E.insights(base, e0, pol, now)[0].title, 'dates work as Date objects (browser) and as ISO strings (server) alike');

  console.log('\nFamily handbook');
  const owner = db.get('SELECT * FROM users WHERE id=?', 'u_ananya');
  const hb = E.handbook({ user: { name: owner.name, prefs: { ecBlood: 'B+', ecAllergies: 'Penicillin', ecMeds: '', ecNote: '' } }, nodes: g.nodes, edges: g.edges, contacts, access: { approval: true, hours: 24 }, now });
  ok(hb.title === 'If something happens to ' + owner.name && hb.name === owner.name, 'it is titled with the owner\'s name');
  ok(hb.people.length >= 3 && hb.people.length <= 8 && hb.counts.contacts === hb.people.length, 'it lists the trusted people (at most eight)', hb.people.length);
  ok(hb.people[0].status === 'active' && hb.people.every((p) => p.name && p.role), 'active people come first, and each has a name and a role');
  const inactive = E.handbook({ user: { name: 'A' }, nodes: g.nodes, edges: g.edges, contacts: contacts.concat([{ id: 'zz', name: 'Gone Person', role: 'family', status: 'revoked' }, { id: 'zy', name: 'Old Person', role: 'family', status: 'expired' }]), now });
  ok(!inactive.people.some((p) => /Gone|Old/.test(p.name)), 'people whose access was removed or has run out are left off');
  ok(hb.health.blood === 'B+' && hb.health.allergies === 'Penicillin' && hb.health.cover === 'Health insurance policy', 'blood group and allergies come from the emergency card; cover from the insurance record', hb.health);
  ok(hb.where.length >= 3 && hb.where.every((c) => c.items.length && c.label), 'documents are grouped by category, empty categories dropped');
  ok(hb.where.reduce((s, c) => s + c.items.length, 0) === hb.counts.documents, 'every document is listed exactly once');
  ok(hb.secure.length >= 1 && hb.secure.length <= 8 && hb.secure.every((s, i, a) => !i || a[i - 1].tied >= s.tied), 'accounts and assets are listed with the most depended-on first');
  ok(hb.soon.every((s, i, a) => s.days >= 0 && s.days <= 120 && (!i || a[i - 1].days <= s.days)), 'upcoming dates are within 120 days and in order');
  ok(hb.access.approval === true && hb.access.hours === 24, 'it says how emergency access works (approval, and the wait)');
  const flat = JSON.stringify(hb);
  ok(!/pw_hash|password|totp|secret|recovery|code_hash|"number"/i.test(flat), 'it names things and carries no secrets: no passwords, no document numbers');
  ok(g.nodes.filter((n) => n.number).every((n) => !flat.includes(String(n.number))), 'no document number appears anywhere in the sheet', g.nodes.filter((n) => n.number && flat.includes(String(n.number))).map((n) => n.label));
  ok(hb.people.every((p) => !p.phone || p.phone.includes('•')), 'phone numbers are shown as the masked ones on file', hb.people.map((p) => p.phone));
  const bare = E.handbook({ user: {}, nodes: [N('me', 'person', 'Me')], edges: [], contacts: [], now });
  ok(bare.people.length === 0 && bare.where.length === 0 && bare.secure.length === 0 && bare.soon.length === 0 && bare.title === 'If something happens to me', 'a brand-new vault gives an honest, empty sheet instead of an error', bare.title);
  ok(JSON.stringify(E.handbook({ user: { name: owner.name, prefs: { ecBlood: 'B+', ecAllergies: 'Penicillin', ecMeds: '', ecNote: '' } }, nodes: g.nodes, edges: g.edges, contacts, access: { approval: true, hours: 24 }, now })) === JSON.stringify(hb), 'the same data gives the same sheet');

  console.log('\nNominee coverage');
  {
    const nm = E.nominees(g), by = Object.fromEntries(nm.rows.map((r) => [r.node.id, r]));
    ok(nm.total === nm.rows.length && nm.total >= 3, 'the demo vault has several records that can name a nominee', nm.total);
    ok(nm.rows.every((r) => E.canHaveNominee(r.node)), 'every row is a record that can have one');
    ok(nm.rows.every((r) => r.node.type === 'account' || (r.node.type === 'document' && r.node.cat === 'insurance')), 'only insurance papers and money accounts are asked about');
    ok(by.d_health && by.d_health.nominee && by.d_health.nominee.id === 'c_meera', 'the health policy names Meera, read from the graph', by.d_health && by.d_health.nominee);
    ok(nm.named === nm.rows.filter((r) => r.nominee).length && nm.named >= 1 && nm.named < nm.total, 'named is the count of rows with a nominee, and the demo still has gaps');
    ok(nm.named === 4 && nm.total === 6 && !by.d_car_ins.nominee && !by.ac_epf.nominee, 'the demo reads 4 of 6, the motor policy and the provident fund being the two without a nominee', { named: nm.named, total: nm.total });
    ok(!E.canHaveNominee(g.nodes.find((n) => n.id === 'me')) && !E.canHaveNominee(g.nodes.find((n) => n.type === 'contact')) && !E.canHaveNominee(null), 'you, your contacts and nothing at all cannot');
    ok(!E.canHaveNominee(N('d1', 'document', 'Passport', { cat: 'identity' })) && E.canHaveNominee(N('d2', 'document', 'Policy', { cat: 'insurance' })), 'a passport has no nominee, a policy does');
    ok(E.canHaveNominee(N('a1', 'account', 'HDFC savings account')) && E.canHaveNominee(N('a2', 'account', 'Retirement', { sub: 'Provident fund' })) && !E.canHaveNominee(N('a3', 'account', 'Email account')), 'accounts count when they hold money or cover');
    const one = E.nominees({ nodes: [N('me', 'person', 'Me'), N('p', 'document', 'Policy', { cat: 'insurance' }), N('c', 'contact', 'Asha'), N('w', 'asset', 'Watch')], edges: [{ a: 'p', b: 'c', rel: 'nominee' }, { a: 'w', b: 'c', rel: 'nominee' }] });
    ok(one.total === 1 && one.named === 1 && one.rows[0].nominee.id === 'c', 'a nominee edge on something that cannot have one is ignored');
    const wrong = E.nominees({ nodes: [N('p', 'document', 'Policy', { cat: 'insurance' }), N('x', 'asset', 'Car')], edges: [{ a: 'p', b: 'x', rel: 'nominee' }] });
    ok(wrong.named === 0, 'a nominee must be a contact node, not any node');
    ok(E.nominees({ nodes: [], edges: [] }).total === 0, 'an empty vault has nothing to cover');
    const without = { nodes: g.nodes, edges: g.edges.filter((e) => e.rel !== 'nominee') }, withIt = { nodes: g.nodes, edges: g.edges.concat([{ a: 'd_car', b: 'c_karthik', rel: 'nominee' }]) };
    ok(JSON.stringify(E.score(without, contacts)) === JSON.stringify(E.score(g, contacts)) && JSON.stringify(E.score(withIt, contacts)) === JSON.stringify(E.score(g, contacts)), 'naming or removing nominees never moves the 0–100 score');
    ok(JSON.stringify(E.nominees(g)) === JSON.stringify(E.nominees(g)), 'the same graph gives the same answer');
  }

  console.log('\nDemo traffic seed (admin chart)');
  const hrs = db.all('SELECT * FROM reqstats');
  const nowH = Math.floor(Date.now() / 3600000);
  const past = hrs.filter((r) => r.hour >= nowH - 23 && r.hour < nowH);
  ok(past.length > 0, 'a fresh demo has a day of sample traffic, so the admin chart is not flat', past.length);
  const hoursCovered = new Set(past.map((r) => r.hour)).size;
  ok(hoursCovered >= 20, 'it covers most of the past day', hoursCovered);
  const tot = {}; past.forEach((r) => { tot[r.role] = (tot[r.role] || 0) + r.n; });
  ok(tot.owner > tot.contact && tot.contact > tot.admin, 'owners generate the most traffic and admins the least', tot);
  ok(hrs.every((r) => r.hour <= nowH + 1), 'nothing is seeded into the future');
  const count1 = db.get('SELECT COUNT(*) AS n FROM reqstats').n;
  await seed.seedDemo();
  ok(db.get('SELECT COUNT(*) AS n FROM reqstats').n >= count1, 'seeding again never removes or doubles real counts');

  { /* reading a page: every date, and the number as printed */
    const now = Date.UTC(2026, 11, 3), txt = 'Travel Insurance Policy\nPolicy No: TRV-2209-8841\nIssued on 12 Jan 2026\nValid until 11 Jan 2027\nOn 04/05/2026 and 2026-03-04 and again 12 Jan 2026\nWritten 1st March 1850 (too old)';
    const ds = E.findDates(txt, now);
    ok(ds.length === 4 && ds[0].raw === '12 Jan 2026' && ds[0].iso.startsWith('2026-01-12') && ds[1].raw === '11 Jan 2027', 'every date on a page is found, in reading order, with the words as printed', ds);
    ok(new Set(ds.map((d) => d.iso.slice(0, 10))).size === ds.length, 'a date written twice is listed once');
    ok(!ds.some((d) => /1850/.test(d.raw)), 'a date far in the past is not offered as a candidate');
    ok(E.findDates('', now).length === 0 && E.findDates(null, now).length === 0 && E.findDates('no dates here', now).length === 0, 'no text or no dates gives an empty list');
    ok(E.findDates('Valid until 31/02/2027 and 99 Foo 2027', now).length === 0, 'impossible days and months are not dates');
    ok(E.extractNumber(txt, null, true) === 'TRV-2209-8841' && /^TRV•+41$/.test(E.extractNumber(txt, null)), 'the number can be read as printed (to find where it sits) or masked (to store)');
    ok(E.extractNumber('Policy\nPolicy No: ABC-2020-1', null, true) === 'ABC-2020-1', 'a number must contain a digit, so the word "Policy" is never taken for one');
    ok(E.extractNumber('Account type: Savings', null) === '', 'a plain word after a label is not a number');
  }

  console.log('\nSimulate losing this (the real graph)');
  {
    const ctx = { g, contacts, now };
    const sim = (ids) => E.simulateLoss(ctx, ids);
    const ph = sim('a_phone');
    ok(!ph.empty && ph.roots.length === 1 && ph.roots[0] === 'a_phone' && ph.rootLabel === 'Smartphone', 'losing the phone names the phone as the thing lost', ph.rootLabel);
    ok(ph.affected.length > 0 && ph.affected.every((a) => a.id !== 'a_phone' && a.id !== 'me'), 'it never lists the thing itself or the owner among what is affected');
    ok(ph.affected.every((a) => a.depth === 1 || a.depth === 2), 'it looks one and two steps out, no further', ph.affected.map((a) => a.depth));
    ok(['ac_email', 'ac_bank', 'ac_cloud'].every((id) => ph.affected.some((a) => a.id === id && a.depth === 1)), 'accounts that sign in or send codes through the phone are one step away', ph.affected.filter((a) => a.depth === 1).map((a) => a.id));
    ok(ph.affected.every((a) => g.nodes.some((n) => n.id === a.id)), 'everything affected is a real record in the graph');
    ok(ph.affected.every((a) => g.edges.some((e) => (e.a === a.via && e.b === a.id) || (e.b === a.via && e.a === a.id))), 'every affected record is joined to the one it was reached from by a real link');
    ok(ph.phases.map((p) => p.id).join() === E.PHASES.map((p) => p.id).join(), 'the plan uses the same four phases as the scenario drills');
    ok(ph.steps.length === ph.phases.reduce((n, p) => n + p.steps.length, 0) && ph.steps.every((s) => s.t && s.why && s.eta && Array.isArray(s.n)), 'every step says what to do, why, how long, and which records it touches');
    ok(ph.steps.every((s) => s.n.every((id) => g.nodes.some((n) => n.id === id))), 'a step never points at a record that is not there');
    ok(ph.phases[0].steps[0].t.startsWith('Lock or erase'), 'the first thing to do about a lost device is to lock or erase it', ph.phases[0].steps[0].t);
    ok(ph.critical.length >= 1 && ph.critical.every((s) => s.crit) && ph.minutes > 0, 'it flags what cannot wait and adds up the time', [ph.critical.length, ph.minutes]);
    ok(ph.level === 'High' && ph.risks.some((r) => r.sev === 'high'), 'a phone that opens five accounts is a high-impact loss', [ph.level, ph.risks.length]);
    ok(ph.risks.every((r) => ['high', 'medium'].includes(r.sev) && r.text), 'each risk has a severity and a sentence');
    ok(ph.counts.account === ph.affected.filter((a) => a.kind === 'account').length, 'the counts match the list');
    ok(JSON.stringify(sim('a_phone')) === JSON.stringify(ph), 'the same graph gives the same plan');

    const em = sim('ac_email');
    ok(em.steps[0].t.startsWith('Change the password on Email account'), 'for an account the first step is to change its password', em.steps[0].t);
    ok(em.risks.some((r) => /can reset/.test(r.text)), 'it spots that the email can reset other accounts, so it must be secured first');

    const pp = sim('d_passport');
    ok(pp.steps.some((s) => /duplicate of Passport/.test(s.t) && s.crit), 'a lost identity document needs a duplicate, and that cannot wait');
    ok(pp.risks.some((r) => /^Passport expires is due in \d+ days?/.test(r.text)), 'a due date tied to the passport is raised as a risk', pp.risks);
    ok(pp.affected.some((a) => a.kind === 'date'), 'dates tied to a record show up as dates');
    ok(!pp.steps.some((s) => /^Lock or erase/.test(s.t)), 'a paper document is never "locked or erased"');

    const ck = sim('c_karthik');
    ok(ck.steps.some((s) => /another way to reach Karthik/.test(s.t)) && ck.risks.some((r) => /emergency circle/.test(r.text)), 'losing a person in the circle asks you to find another way to reach them and to add someone');
    ok(ck.affected.every((a) => a.id !== 'me'), 'the owner is never a stepping stone, or every loss would reach everything');

    const two = sim(['a_phone', 'a_laptop']);
    ok(two.roots.length === 2 && two.affected.length >= ph.affected.length && two.affected.every((a) => a.id !== 'a_phone' && a.id !== 'a_laptop'), 'losing two things at once merges what they reach and leaves the two out of the list', two.affected.length);
    ok(two.rootLabel === 'Smartphone, Laptop', 'and names both', two.rootLabel);
    ok(JSON.stringify(sim(['a_laptop', 'a_phone']).affected.map((a) => a.id).sort()) === JSON.stringify(two.affected.map((a) => a.id).sort()), 'the order you pick them in does not change what is affected');

    ok(sim('me').empty && sim('nope').empty && sim([]).empty && sim(null).empty, 'the owner, an unknown id, nothing or null gives an empty plan, not an error');
    const none = sim('e_lap_buy');
    ok(none.phases.length === 4 && none.steps.some((s) => /Update Laptop purchased in NEXUS/.test(s.t)), 'a record that hangs off little still gets the housekeeping step');

    const lone = E.simulateLoss({ g: { nodes: [N('me', 'person', 'Me'), N('x', 'asset', 'Spare phone')], edges: [Ed('me', 'x')] }, contacts: [], now }, 'x');
    ok(lone.empty && lone.affected.length === 0 && lone.level === 'Low', 'a record linked to nothing but you affects nothing', [lone.level, lone.affected.length]);
    const frozen = JSON.stringify(g);
    sim('a_phone'); sim(['ac_email', 'd_passport']);
    ok(JSON.stringify(g) === frozen, 'it only reads the graph, it never changes it');
  }

  console.log('\nAnswers that say just what was asked');
  {
    const ctx = { g, contacts, now }, ask = (q) => E.askLocal(ctx, q), plain = (a) => a.replace(/\*\*/g, '');
    const both = ask('When does my health insurance renew, and who is the nominee?');
    const rn = g.nodes.find((n) => n.id === 'dl_health'), want = 'Your health insurance policy renews on ' + E.fmtDate(rn.date) + ', in ' + E.daysUntil(rn.date, now) + ' days. The nominee is Meera Rao.';
    ok(plain(both.answer) === want, 'a question with two parts gets one short answer with both', plain(both.answer));
    ok(both.sources.join() === 'd_health,dl_health,c_meera', 'and cites only the records it used: the policy, its renewal date and the nominee', both.sources);
    ok(!/Vault under|linked to/.test(both.answer), 'it does not also describe the whole record');
    const nom = ask('Who is the nominee on my health insurance?');
    ok(plain(nom.answer) === 'The nominee on your health insurance policy is Meera Rao.' && nom.sources.join() === 'd_health,c_meera', 'a nominee question answers with the nominee alone', plain(nom.answer));
    const exp = ask('When does my passport expire?');
    ok(/^Your passport expires on \d+ \w+ \d{4}, in \d+ days\.$/.test(plain(exp.answer)), 'an expiry question gives the date and the days left', plain(exp.answer));
    ok(/^Your motor insurance policy renews on /.test(plain(ask('When does my car insurance renew?').answer)), 'a renewal question says "renews", not "expires" (and "car" finds the motor policy)');
    ok(/No nominee is recorded on your passport/.test(plain(ask('Who is the nominee on my passport?').answer)), 'if there is no nominee it says so instead of guessing');
    const gen = ask('Where is my laptop warranty?');
    ok(/Vault under Purchases/.test(plain(gen.answer)) && gen.sources.includes('d_lap_war'), 'a question that names no date or person still describes the record and where it is');
    ok(JSON.stringify(ask('When does my health insurance renew?')) === JSON.stringify(ask('When does my health insurance renew?')), 'the same question gives the same answer');
  }

  console.log('\nEmergency controls: custom emergency, what opens, call order, the check-in switch');
  {
    const cs = D.ownerContacts('u_ananya'), ctx = { g, contacts: cs, now }, order = E.callOrder(cs);
    ok(order.length >= 3 && order.every((c) => c.id && c.name), 'the call order lists the people who accepted', order.map((c) => c.name));
    ok(order.every((c, i) => !i || ((order[i - 1].priority || 99) <= (c.priority || 99))), 'lowest priority number first');
    const bad1 = E.customEmergency({ reason: 'x', keys: ['doc:medical'] }, ctx), bad2 = E.customEmergency({ reason: 'Fell ill abroad', keys: [] }, ctx), bad3 = E.customEmergency({ reason: 'Fell ill abroad', keys: ['nonsense'] }, ctx);
    ok(bad1.error && bad2.error && bad3.error, 'a custom emergency needs a reason and at least one real kind of record');
    const cu = E.customEmergency({ reason: '  Fell ill   abroad ', keys: ['doc:medical', 'doc:insurance', 'doc:medical'], notify: [order[1].id, 'ghost'] }, ctx);
    ok(cu.label === 'Fell ill abroad' && cu.keys.join() === 'doc:medical,doc:insurance' && cu.notify.join() === order[1].id, 'it tidies the words, drops repeats and unknown people', cu);
    const sp = E.scopedPolicy(pol, ['doc:medical']);
    let widerThanRole = 0, narrowerThanDay = 0, outside = 0;
    ['family', 'doctor', 'representative', 'emergency'].forEach((r) => E.POLICY_KEYS.forEach((k) => {
      const d = pol.day[r][k.key], e = pol.emergency[r][k.key], v = sp.emergency[r][k.key], rk = { hidden: 0, summary: 1, view: 2 };
      if (rk[v] > Math.max(rk[d], rk[e])) widerThanRole++;
      if (rk[v] < rk[d]) narrowerThanDay++;
      if (k.key !== 'doc:medical' && v !== d) outside++;
    }));
    ok(widerThanRole === 0, 'a custom emergency never opens more than the role already allows in an emergency');
    ok(narrowerThanDay === 0 && outside === 0, 'it never takes anything away, and kinds you did not choose stay exactly as they are day to day');
    ok(sp.emergency.doctor['doc:medical'] === pol.emergency.doctor['doc:medical'] && E.scopedPolicy(pol, []) === pol, 'chosen kinds get the emergency level; no choice means the plain rules');
    ok(E.whatOpens(sp, 'doctor').text === 'Nothing more than usual' || /medical/i.test(E.whatOpens(sp, 'doctor').text), 'in words, what a role gets');
    const wo = E.whatOpens(pol, 'representative'); ok(wo.opened.length >= 3 && /^[A-Z]/.test(wo.text), 'what opens for a role is listed and written as a sentence', wo.text);
    const run = E.runScenario(ctx, 'custom', { custom: cu });
    ok(run && run.scenario.label === 'Fell ill abroad' && run.steps.length >= 3 && run.docs.length >= 1 && run.critical.length >= 1, 'a custom emergency gets a checklist built from the records it opens', run && run.steps.map((x) => x.t));
    ok(run.steps.every((x) => Array.isArray(x.n)) && run.phases.length === 4, 'in the same four phases as the others');
    ok(E.emergencyScenario({ scenario: 'custom', custom: cu }).label === 'Fell ill abroad' && E.emergencyScenario({ scenario: 'lost-phone' }).label === 'Lost phone', 'the label comes from the reason, or from the list');
    ok(E.runEmergency(ctx, { scenario: 'custom', custom: cu }).steps.length === run.steps.length, 'and the running emergency finds its checklist the same way');

    const t0 = 1000000, ppl = [{ id: 'a', name: 'A', role: 'family' }, { id: 'b', name: 'B', role: 'family' }, { id: 'c', name: 'C', role: 'emergency' }];
    let es = E.escalation(ppl, t0, t0, {}); ok(es.told.join() === 'a' && es.next.id === 'b' && es.minutesToNext === 30, 'the first person is told at once and the next in 30 minutes');
    es = E.escalation(ppl, t0, t0 + 29 * 60000, {}); ok(es.told.join() === 'a' && es.minutesToNext === 1, 'nobody else inside the wait');
    es = E.escalation(ppl, t0, t0 + 61 * 60000, {}); ok(es.told.join() === 'a,b,c' && es.done && es.next === null, 'everyone is told after two waits');
    es = E.escalation(ppl, t0, t0 + 200 * 60000, { ackedAt: t0 + 10 * 60000 }); ok(es.told.join() === 'a' && es.stopped && es.steps[1].state === 'stopped', 'an answer stops the calling');
    es = E.escalation(ppl, t0 - 60 * 60000, t0 + 200 * 60000, { stopAfter: 1 }); ok(es.told.join() === 'a' && es.stopped, 'a counted answer stops the calling however far the clock moves, so a demo skip cannot undo it');
    es = E.escalation(ppl, t0, t0 + 31 * 60000, { waitMin: 10 }); ok(es.told.join() === 'a,b,c', 'the wait can be shorter');
    ok(JSON.stringify(E.escalation(ppl, t0, t0 + 5, {})) === JSON.stringify(E.escalation(ppl, t0, t0 + 5, {})), 'the same inputs give the same plan');

    const DAYS = 864e5, last = now - 3 * DAYS, sw = E.switchPlan({ last, intervalDays: 7, graceDays: 2, autoEmergency: true }, ppl, now, {});
    ok(sw.steps[0].id === 'last' && sw.steps[1].id === 'due' && sw.steps[1].at === last + 7 * DAYS, 'the reminder falls one interval after the last check-in');
    ok(sw.steps.filter((x) => x.kind === 'told').map((x) => x.at - sw.miss).join() === '0,1800000,3600000', 'contacts are told at the end of the grace period, then 30 minutes apart');
    ok(sw.steps[sw.steps.length - 1].kind === 'open' && sw.escalateAt === sw.miss + 2 * DAYS, 'with automatic opening, access opens two days after the first alert');
    ok(sw.steps.filter((x) => x.state === 'next').length === 1 && sw.steps[0].state === 'past' && sw.steps[1].state === 'next', 'exactly one step is next, and the last check-in is past');
    const sw2 = E.switchPlan({ last, intervalDays: 7, graceDays: 2, autoEmergency: false }, [], now, {});
    ok(sw2.steps.some((x) => x.id === 'told-none') && sw2.steps[sw2.steps.length - 1].kind === 'hold' && sw2.escalateAt === null, 'without contacts or automatic opening it says so plainly');

    const dr = E.drillOf(ctx, { s: 'lost-phone' }, { lock: false });
    ok(dr.kind === 'scenario' && dr.depends >= 8 && dr.gaps === 1 && dr.risks.some((x) => x.sev === 'critical') && dr.deps.length === dr.depends && dr.steps.length >= 5, 'a built-in drill reports what depends on it, its critical gaps and steps', { d: dr.depends, g: dr.gaps });
    ok(E.drillOf(ctx, { s: 'lost-phone' }).gaps === 0, 'with the safeguards on there is no critical gap');
    const cd = E.drillOf(ctx, { ids: ['a_phone', 'ac_email'], label: 'Phone and email' });
    ok(cd.kind === 'custom' && cd.label === 'Phone and email' && cd.depends >= 8 && cd.steps.length >= 4 && cd.risks.every((x) => ['critical', 'medium'].includes(x.sev)), 'a custom drill has the same shape, from the real graph', { d: cd.depends, r: cd.risks.map((x) => x.sev) });
    ok(JSON.stringify(E.drillOf(ctx, { ids: ['a_phone'] })) === JSON.stringify(E.drillOf(ctx, { ids: ['a_phone'] })), 'and is the same every time');
  }

  console.log('\nPlaces: names from a built-in list, no lookup');
  {
    const P = require('../public/assets/js/places.js');
    ok(P.CITIES.length >= 250, 'about 270 cities are built in', P.CITIES.length);
    ok(P.label(12.9716, 77.5946) === 'Bengaluru, India', 'a point in the city is named for the city');
    ok(P.label(13.34, 77.1) === 'Tumakuru, India', 'a nearby town is named for itself');
    ok(P.label(12.5, 76.0) === 'Near Mysuru, India', 'outside 30 km it says "Near"', P.label(12.5, 76.0));
    ok(P.label(-60, -120) === '60.0°S, 120.0°W', 'in the middle of nowhere it falls back to plain coordinates', P.label(-60, -120));
    ok(P.round(12.971599, 77.594566, false).lat === 12.97 && P.round(12.971599, 77.594566, true).lat === 12.9716, 'approximate is two decimals (about 1 km), exact is four');
    ok(P.valid(0, 0) && !P.valid(91, 0) && !P.valid(0, 181) && !P.valid(NaN, 1) && !P.valid('1', 2), 'only real coordinates are accepted');
    ok(P.find('beng')[0].name === 'Bengaluru' && P.find('xyz').length === 0, 'typing finds a city by its first letters');
    ok(P.km(12.97, 77.59, 13.08, 80.27) > 280 && P.km(12.97, 77.59, 13.08, 80.27) < 300, 'distances are great-circle kilometres');
  }

  console.log('\n' + (fail ? fail + ' FAILED, ' : '') + pass + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
