/* "next week", "next month", "in January", "in March 2027", "this quarter": which days the assistant looks at when a question names a period of time.
   Part 1 works on the date parser itself with fixed "today" dates, including the awkward ones (a Sunday, the last day of a month, the last week of a year, a leap year).
   Part 2 asks the real assistant over HTTP and checks the answer against the demo account's own records, with the window worked out here separately.
   Cloud AI is off (no key): this is the on-device path.
   Run:  node tests/calendar-period.test.js   (Node 22.13+; no packages) */
'use strict';
const { spawn } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
/* loading the server's modules opens its data folder, so point that at a throwaway one, never the project's own */
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-req-')); process.env.DATA_DIR = scratch; process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* gone */ } });
const A = require('../server/assistant'); const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0; const failures = [];
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; failures.push(n); console.log('  ✗ ' + n + (x !== undefined ? '\n      got: ' + JSON.stringify(x).slice(0, 300) : '')); } };
const section = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000, dn = (d) => Date.parse(d + 'T00:00:00Z'), diff = (d, t) => Math.round((dn(d) - dn(t)) / DAY);

/* ---- Part 1: the parser, with fixed dates. Every expected day below is written out by hand from a calendar. ---- */
function part1() {
  const P = (q, today, labels) => A.parseRange(q, today, labels || '');
  const span = (r, today) => ({ from: r.lo, to: r.hi, end: r.endDay, d1: today });
  section('Part 1 · next, this and last: whole calendar periods');
  let r = P('what expires next week', '2026-12-13'); /* Sunday 13 Dec 2026: next week is Mon 14 to Sun 20 */
  ok(r.lo === 1 && r.hi === 7 && r.endDay === '2026-12-20' && r.explicit && r.label === 'next week', 'on a Sunday, "next week" is Monday 14 to Sunday 20 December', r);
  r = P('what expires this week', '2026-12-13'); ok(r.lo === 0 && r.hi === 0 && r.endDay === '2026-12-13', 'on that Sunday, "this week" is just today', r);
  r = P('what expires next week', '2026-12-29'); /* Tuesday: this week is Mon 28 Dec to Sun 3 Jan */
  ok(r.endDay === '2027-01-10' && r.lo === 6 && r.hi === 12, 'across New Year: from Tuesday 29 Dec, "next week" is 4 to 10 January', r);
  r = P('what expires next month', '2026-12-13'); ok(r.lo === 19 && r.hi === 49 && r.endDay === '2027-01-31' && /\(1 Jan 2027 to 31 Jan 2027\)/.test(r.note), '"next month" from 13 Dec is all of January 2027, not 30 rolling days', r);
  r = P('what expires next month', '2027-01-31'); ok(r.lo === 1 && r.endDay === '2027-02-28', 'from 31 January, "next month" is 1 to 28 February (no overflow into March)', r);
  r = P('what expires next month', '2028-01-31'); ok(r.endDay === '2028-02-29', '… and 29 February in a leap year', r);
  r = P('what expires next month', '2026-12-31'); ok(r.lo === 1 && r.endDay === '2027-01-31', 'on the last day of the year, "next month" starts tomorrow', r);
  r = P('what expires next year', '2026-12-13'); ok(r.lo === 19 && r.endDay === '2027-12-31' && r.hi === 383, '"next year" is 1 January to 31 December 2027', r);
  r = P('what expires this month', '2026-12-13'); ok(r.lo === 0 && r.hi === 18 && r.endDay === '2026-12-31' && /^ \(to 31 Dec 2026\)$/.test(r.note), '"this month" is today to the end of December (unchanged)', r);
  r = P('what expires this year', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2026-12-31', '"this year" is today to 31 December (unchanged)', r);
  r = P('what expires next quarter', '2026-12-13'); ok(r.lo === 19 && r.endDay === '2027-03-31', '"next quarter" from December is January to March', r);
  r = P('what expires this quarter', '2026-11-20'); ok(r.lo === 0 && r.endDay === '2026-12-31', '"this quarter" in November runs to 31 December', r);
  r = P('what expired last month', '2026-12-13'); ok(r.hi === -13 && r.lo === -42 && r.endDay === '2026-11-30' && /already over/.test(r.note), '"last month" is November, and it says the period is over', r);
  r = P('what expired last week', '2026-12-13'); ok(r.endDay === '2026-12-06' && r.lo === -13, '"last week" is Monday 30 Nov to Sunday 6 Dec', r);
  r = P('what expired last year', '2026-12-13'); ok(r.endDay === '2025-12-31' && r.hi < 0, '"last year" is 2025', r);
  r = P('what expires by the end of the month', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2026-12-31' && /by the end of the month/.test(r.label), '"by the end of the month" runs from today', r);

  section('Part 1 · a named month or year');
  r = P('what expires in january', '2026-12-13'); ok(r.endDay === '2027-01-31' && r.lo === 19 && /January 2027/.test(r.label), '"in January", asked in December, means next January, and says which year', r);
  r = P('what expires in december', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2026-12-31' && /December 2026/.test(r.label), '"in December", asked in December, is this December from today on', r);
  r = P('what expires in june', '2026-12-13'); ok(r.endDay === '2027-06-30' && r.lo === 170, '"in June" is June 2027', r);
  r = P('what expires in march 2027', '2026-12-13'); ok(r.endDay === '2027-03-31' && r.lo === 78 && r.hi === 108 && /\(1 Mar 2027 to 31 Mar 2027\)/.test(r.note), '"in March 2027" is exactly that month', r);
  r = P('what expires in feb 2028', '2026-12-13'); ok(r.endDay === '2028-02-29', 'an abbreviation and a leap year: "in Feb 2028" ends on the 29th', r);
  r = P('what expires march 2027', '2026-12-13'); ok(r.endDay === '2027-03-31', 'the preposition is optional when a year follows', r);
  r = P('what expires in 2027', '2026-12-13'); ok(r.lo === 19 && r.endDay === '2027-12-31', '"in 2027" is the whole of 2027', r);
  r = P('what expires in 2026', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2026-12-31', '"in 2026", asked in December 2026, is what is left of 2026', r);
  r = P('what expires in 2025', '2026-12-13'); ok(r.hi < 0 && r.lo < 0 && r.endDay === '2025-12-31' && /already over/.test(r.note), '"in 2025" is already over, and says so', r);
  r = P('what expires by march 2027', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2027-03-31' && /by the end of March 2027/.test(r.label), '"by March 2027" is everything from today to the end of March', r);
  r = P('what expires by 2027', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2027-12-31', '"by 2027" is everything from today to the end of 2027', r);
  r = P('what expires in q1', '2026-12-13'); ok(r.endDay === '2027-03-31' && /Q1 2027/.test(r.label), '"in Q1", asked in December, is Q1 of next year', r);
  r = P('what expires in q4', '2026-12-13'); ok(r.lo === 0 && r.endDay === '2026-12-31' && /Q4 2026/.test(r.label), '"in Q4" is this quarter, from today', r);
  r = P('what expires in q2 2028', '2026-12-13'); ok(r.endDay === '2028-06-30', '"in Q2 2028" ends 30 June 2028', r);

  section('Part 1 · words that look like dates but are not');
  r = P('what may expire soon', '2026-12-13'); ok(!r.explicit && r.hi === 90, '"may" as a verb is not the month', r);
  r = P('what expires in may', '2026-12-13'); ok(r.explicit && r.endDay === '2027-05-31', '"in may" is the month', r);
  r = P('when does bank statement oct expire', '2026-12-13', 'bank statement (oct) salary slip'); ok(!r.explicit, 'a month that is part of a record name ("Bank statement (Oct)") is not read as a period', r);
  r = P('what expires in oct', '2026-12-13', 'bank statement (oct)'); ok(r.explicit && r.endDay === '2027-10-31', '… but "in Oct" is still a period', r);
  r = P("when does june's policy expire", '2026-12-13'); ok(!r.explicit, 'a name with an apostrophe-s ("June\'s") is not a month', r);
  r = P('when does policy 2026 expire', '2026-12-13', 'policy 2026'); ok(!r.explicit, 'a year that is part of a record name is not read as a period', r);
  r = P('what expires in the next 30 days', '2026-12-13'); ok(r.explicit && r.lo === 0 && r.hi === 30 && r.label === 'in the next 30 days', 'rolling "next 30 days" is unchanged', r);
  r = P('what expires in the next 2 weeks', '2026-12-13'); ok(r.hi === 14, '… and "next 2 weeks" is 14 days', r);
  r = P('what expires tomorrow', '2026-12-13'); ok(r.lo === 1 && r.hi === 1, '"tomorrow" is unchanged', r);
  r = P('what is expiring', '2026-12-13'); ok(!r.explicit && r.hi === 90 && !r.unparsed && r.label === 'in the next 90 days', 'no period at all: the next 90 days, labelled as such, with no apology', r);

  section('Part 1 · a period the assistant cannot read is said out loud');
  r = P('what expires before my trip', '2026-12-13'); ok(!r.explicit && r.hi === 90 && r.unparsed === 'before my trip', '"before my trip" is flagged, not silently turned into 90 days', r);
  r = P('what is due over the weekend', '2026-12-13'); ok(r.unparsed === 'weekend', '"the weekend" is flagged', r);
  r = P('what expires around diwali', '2026-12-13'); ok(r.unparsed === 'diwali', 'a festival is flagged', r);
  r = P('what expires between march and june', '2026-12-13'); ok(!r.explicit && r.hi === 90 && r.unparsed === 'between march and june', 'a span of two months is flagged, not cut down to the first month', r);
  r = P('what expires from march to june 2027?', '2026-12-13'); ok(!r.explicit && r.unparsed === 'from march to june 2027', '"from March to June 2027" is flagged too', r);
  r = P('what expires between 2027 and 2028', '2026-12-13'); ok(!r.explicit && r.unparsed === 'between 2027 and 2028', 'and so is a span of two years', r);
  r = P('what may expire in march', '2026-12-13'); ok(r.explicit && r.endDay === '2027-03-31', 'the verb "may" next to one month does not count as a second month', r);
}

/* ---- Part 2: the assistant over HTTP, against the demo records ---- */
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.6.0.' + (40 + Math.floor(Math.random() * 100)); }
  async req(method, p, body) {
    const h = { 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }; if (Object.keys(this.jar).length) h.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ');
    if (body !== undefined) h['Content-Type'] = 'application/json'; const r = await fetch(this.base + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; return { status: r.status, data: ct.includes('json') ? await r.json().catch(() => null) : await r.text() };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b === undefined ? {} : b); }
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (d) => { const x = new Date(dn(d)); return x.getUTCDate() + ' ' + MON[x.getUTCMonth()] + ' ' + x.getUTCFullYear(); };
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10); /* month 0-based, may overflow */
const bolds = (t) => String(t).split('\n\n**')[0].split('\n').filter((l) => /^- \*\*/.test(l)).map((l) => l.match(/^- \*\*(.+?)\*\*/)[1]);

async function part2() {
  section('Part 2 · the assistant, asked about periods, against the demo records');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-cal-')), port = 4100 + Math.floor(Math.random() * 90), base = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1', GROQ_API_KEY: '', ASSISTANT_PER_MINUTE: '600' });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT }); let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/NEXUS is running/.test(log); i++) await sleep(100);
  if (!/NEXUS is running/.test(log)) { fail++; failures.push('server did not start'); console.log(log); return; }
  try {
    const c = new Client(base); await c.post('/api/auth/demo', { role: 'owner' });
    const boot = (await c.get('/api/bootstrap')).data, nodes = boot.ws.nodes; const t = new Date(); const today = t.toISOString().slice(0, 10);
    const ask = async (q) => (await c.post('/api/assistant/chat', { message: q })).data;
    /* expiry days of documents, written out here from the records (the assistant also lists renewals, so the questions below say "expire") */
    const exp = nodes.filter((n) => n.type === 'document' && n.expires).map((n) => ({ label: n.label, day: String(n.expires).slice(0, 10) }));
    const within = (a, b) => exp.filter((x) => diff(x.day, today) >= Math.max(0, diff(a, today)) && x.day <= b && x.day >= a).map((x) => x.label).sort();
    const y = t.getUTCFullYear(), m = t.getUTCMonth();

    for (const [q, a, b, label] of [
      ['Which documents expire next month?', iso(y, m + 1, 1), iso(y, m + 2, 0), 'next month'],
      ['Which documents expire next year?', (y + 1) + '-01-01', (y + 1) + '-12-31', 'next year'],
      ['Which documents expire in ' + (y + 1) + '?', (y + 1) + '-01-01', (y + 1) + '-12-31', 'in ' + (y + 1)],
      ['Which documents expire this year?', today, y + '-12-31', 'this year'],
    ]) {
      const r = await ask(q), want = within(a, b), got = bolds(r.text).sort();
      ok(r.intent === 'expiring' && r.text.includes(label), 'asked "' + q + '": answered as an expiry question about "' + label + '"', r.text.slice(0, 160));
      ok(r.text.includes(fmt(b)), '… and the answer states where the period ends (' + fmt(b) + ')', r.text.slice(0, 200));
      if (want.length <= 8) ok(JSON.stringify(got.filter((x) => want.includes(x))) === JSON.stringify(want) && got.length === want.length, '… and lists exactly the ' + want.length + ' document(s) expiring in it', { want, got });
      else ok(got.length === 8 && got.every((g) => want.includes(g)) && new RegExp('- and ' + (want.length - 8) + ' more').test(r.text), '… and lists 8 of the ' + want.length + ' with "and ' + (want.length - 8) + ' more"', { got, text: r.text.slice(0, 400) });
    }
    /* the case the change is for: a document that falls after the first 30 days but inside next month is no longer missed */
    const nm = { a: iso(y, m + 1, 1), b: iso(y, m + 2, 0) }, rolling = iso(y, m, t.getUTCDate() + 30);
    const only = exp.filter((x) => x.day >= nm.a && x.day <= nm.b && x.day > rolling).map((x) => x.label);
    if (only.length) { const r = await ask('Which documents expire next month?'); ok(only.every((l) => r.text.includes(l)), 'a document dated late in next month, beyond a rolling 30 days, is included: ' + only.join(', '), r.text.slice(0, 200)); }
    else console.log('  - (no demo document falls late in next month on this date; covered by Part 1)');
    let r = await ask('What expires in March 2027?');
    ok(/March 2027/.test(r.text) && r.intent === 'expiring', '"in March 2027" is answered as March 2027', r.text.slice(0, 160));
    r = await ask('What expires in March 2020?'); ok(/March 2020/.test(r.text) && (/already over/.test(r.text) || /Nothing/.test(r.text)), 'a month already over is answered as such, not as a future window', r.text.slice(0, 220));
    r = await ask('What expires before my trip?'); ok(/I could not tell which period “before my trip” means, so I looked at the next 90 days/.test(r.text), 'an unreadable period is named in the answer, with what was used instead', r.text.slice(0, 220));
    ok(/in the next 90 days/.test(r.text), '… and the window used is stated', r.text.slice(0, 220));
    r = await ask('What expires soon?'); ok(!/I could not tell which period/.test(r.text), 'with no period at all, nothing is said about one', r.text.slice(0, 160));
    r = await ask('When does my passport expire?'); ok(r.intent === 'expiry' && /Passport/i.test(r.text), 'a question about one record is not turned into a period question', r.intent);
    ok(!log.split('\n').some((l) => /\[error\]|\[unhandled\]/.test(l)), 'the server logged no errors');
  } finally { srv.kill('SIGINT'); await sleep(400); fs.rmSync(dataDir, { recursive: true, force: true }); }
}

(async () => { part1(); await part2(); console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(fail ? 1 : 0); })().catch((e) => { console.error(e); process.exit(1); });
