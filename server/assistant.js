/* The NEXUS assistant: a conversation on top of Ask and Search.
   What it is allowed to do:
   - Look things up in the owner's own records and documents, and explain them. Dates, counts, scores and who-can-see-what come from the same engine
     the rest of the app uses (public/assets/js/engine.js), never from a language model.
   - Read what a document says (page-aware search over the owner's decrypted text, in memory only) and, when the person has turned cloud AI on, have Groq
     put the answer into words. The reply has to quote the passages it used; a reply whose quotes are not in the documents, or that carries a date or number
     the documents do not contain, is thrown away and the on-device answer is shown instead.
   What it can never do: change, delete, share or send anything, release a letter, declare an emergency, decide who has access, or show a password, code,
   key or sealed letter. Those are not tools here: the assistant has no code path to them. It answers such requests by pointing at the page where the person
   does it themselves.
   Memory: the conversation lives in server memory only, keyed by the sign-in session and a conversation id. It is dropped after 30 idle minutes, on sign-out,
   when the session is revoked or expires, when the account is deleted and when the demo is reset. Every turn re-reads the owner's workspace, so a permission or a
   record that changed a moment ago is never answered from an old copy. */
'use strict';
const db = require('./db');
const U = require('./util');
const D = require('./domain');
const ai = require('./ai');
const ics = require('./ics');
const access = require('./access');
const docindex = require('./docindex');
const privacy = require('./privacy');
const scenario = require('./scenario');
const E = require('../public/assets/js/engine.js');
const { route } = require('./router');

const DAY = 86400000, IDLE_MS = Number(process.env.ASSISTANT_IDLE_MS) || 30 * 60000, MAX_MSGS = 40, MAX_PER_SESSION = 3, MAX_TOTAL = 300;
const RATE = Number(process.env.ASSISTANT_PER_MINUTE) || 30; /* questions per minute per person */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------------------------------------------------------------- memory */
const convs = new Map(); // `${sid}|${id}` → { key, sid, uid, id, msgs: [{ role, text, resp? }], focus, touched, created }
const keyOf = (sid, id) => sid + '|' + id;
function touchConv(sid, uid, id, create) {
  const k = keyOf(sid, id); let c = convs.get(k);
  if (c && c.uid !== uid) { convs.delete(k); c = null; }
  if (c && Date.now() - c.touched > IDLE_MS) { convs.delete(k); c = null; }
  if (!c && create) {
    const mine = Array.from(convs.values()).filter((x) => x.sid === sid).sort((a, b) => a.touched - b.touched);
    while (mine.length >= MAX_PER_SESSION) convs.delete(mine.shift().key);
    while (convs.size >= MAX_TOTAL) { let old = null; convs.forEach((v) => { if (!old || v.touched < old.touched) old = v; }); convs.delete(old.key); }
    c = { key: k, sid, uid, id, msgs: [], focus: null, touched: Date.now(), created: Date.now() }; convs.set(k, c);
  }
  if (c) c.touched = Date.now();
  return c || null;
}
const forgetSession = (sid) => { convs.forEach((v, k) => { if (v.sid === sid) convs.delete(k); }); };
const forgetUser = (uid) => { convs.forEach((v, k) => { if (v.uid === uid) convs.delete(k); }); };
/* idle conversations go after 30 minutes; so does anything whose sign-in session is gone */
function sweep() {
  const now = Date.now(), checked = new Map();
  convs.forEach((v, k) => {
    if (now - v.touched > IDLE_MS) { convs.delete(k); return; }
    if (!checked.has(v.sid)) { const s = db.get('SELECT revoked, expires FROM sessions WHERE id=?', v.sid); checked.set(v.sid, !!s && !s.revoked && s.expires > now); }
    if (!checked.get(v.sid)) convs.delete(k);
  });
}
setInterval(sweep, 60000).unref();
const stats = () => ({ conversations: convs.size, sessions: new Set(Array.from(convs.values()).map((c) => c.sid)).size, idleMinutes: IDLE_MS / 60000 });

/* ---------------------------------------------------------------- small helpers */
const B = (x) => '**' + x + '**';
const tk = (s) => docindex.tokens(s);
const uniq = (a) => Array.from(new Set(a));
const tzOf = (user) => { const p = D.parse(db.get('SELECT prefs FROM users WHERE id=?', user.id).prefs, {}); return Number.isFinite(p.tzOffset) ? p.tzOffset : 0; };
const dayNum = (day) => Date.parse(day + 'T00:00:00Z');
const diffDays = (day, today) => Math.round((dayNum(day) - dayNum(today)) / DAY);
const fmtDay = (day) => { const d = new Date(dayNum(day)); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const whenText = (d) => d === 0 ? 'today' : d === 1 ? 'tomorrow' : d > 0 ? 'in ' + d + ' days' : d === -1 ? 'yesterday' : Math.abs(d) + ' days ago';
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const lower1 = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const first = (n) => String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.|Mrs\.)\s*/i, '').split(' ')[0];
const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

function refOf(n) {
  const doc = n.type === 'document';
  return { id: n.id, label: n.label, kind: doc ? E.catLabel(n.cat) : (E.TYPES[n.type] || {}).label || n.type, type: n.type, href: doc ? 'vault.html?open=' + encodeURIComponent(n.id) : 'graph.html?focus=' + encodeURIComponent(n.id) };
}
const citeHref = (id, page, hl) => 'vault.html?open=' + encodeURIComponent(id) + (page ? '&page=' + page : '') + (hl ? '&hl=' + encodeURIComponent(hl) : '');

/* ---------------------------------------------------------------- finding the record a question means */
const GENERIC = new Set(tk('document doc file record copy paper papers documents detail details card one thing info information policy policies insurance account accounts expire expires expiry expiring expired expiration renew renews renewal renewals due deadline deadlines valid end ends soon upcoming overdue lapse nominee nominees'));
function catHint(lq) {
  if (/\b(insur|polic|premium|mediclaim|sum insured)/.test(lq)) return 'insurance';
  if (/\b(prescription|vaccin|lab report|allerg|medical record|discharge)/.test(lq)) return 'medical';
  if (/\b(bank|statement|tax|itr|form 16|salary|loan|credit card)/.test(lq)) return 'financial';
  if (/\b(rent|lease|will|deed|agreement|attorney|affidavit)/.test(lq)) return 'legal';
  if (/\b(passport|aadhaar|aadhar|pan card|licen[cs]e|degree|voter|birth certificate)/.test(lq)) return 'identity';
  if (/\b(warrant|invoice|bill|receipt)/.test(lq)) return 'purchases';
  if (/\b(ticket|visa|flight|hotel|itinerary|boarding)/.test(lq)) return 'travel';
  return null;
}
/* every record whose name the question uses. The records with the most matching words win, so "my car insurance" finds the car policy and not every policy. */
const stripDurations = (lq) => lq.replace(/\b(\d{1,4}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|sixty|ninety)[\s-]*(day|week|month|year)s?\b/g, ' ').replace(/\baadhaa?r\b/g, 'national id');
function resolveNodes(ctx, lq0, types, opts) {
  const lq = stripDurations(lq0), qt = new Set(tk(lq)), out = [];
  ctx.g.nodes.forEach((n) => {
    if (n.id === 'me' || n.type === 'person' || (types && !types.includes(n.type))) return;
    const label = new Set(tk(n.label)); let lab = 0, gen = 0;
    label.forEach((t) => { if (qt.has(t)) { if (GENERIC.has(t)) gen++; else lab++; } });
    /* a name made only of a common word (the document called "Will") is found when the question says "my will" */
    if (!label.size && n.type === 'document' && new RegExp('\\b(my|the|our)\\s+' + String(n.label).toLowerCase().replace(/[^a-z0-9 ]/g, '') + '\\b').test(lq)) lab = 1;
    const extra = tk((n.sub || '') + ' ' + (n.kind || '')); let ex = 0; new Set(extra).forEach((t) => { if (qt.has(t) && !GENERIC.has(t) && !label.has(t)) ex++; });
    if (lab > 0 || (ex > 0 && n.type === 'document' && lab + ex >= 2)) out.push({ n, lab, gen, ex, ratio: lab / Math.max(1, label.size) });
  });
  if (!out.length) return [];
  /* among records that share the same distinctive words, the one that also shares the general words ("health insurance" over "policy schedule, health") comes first */
  out.sort((a, b) => b.lab - a.lab || b.gen - a.gen || b.ratio - a.ratio || b.ex - a.ex);
  const top = out[0];
  let hits = out.filter((x) => x.lab === top.lab && x.gen === top.gen).map((x) => x.n).slice(0, 5);
  /* whose document: "my PAN card" is the owner's own, never one kept for somebody else; a person named in the question picks theirs */
  if (!opts || !opts.all) {
    const named = namedPerson(ctx, lq);
    if (named) { const theirs = hits.filter((n) => n.type === 'document' && n.holder === named.key); if (theirs.length) hits = theirs; }
    else if (/\bmy\b/.test(lq) && !RELWORD.test(lq)) hits = hits.filter((n) => !(n.type === 'document' && n.holder));
  }
  return hits;
}
function docsByCat(ctx, cat) { return ctx.g.nodes.filter((n) => n.type === 'document' && n.cat === cat); }

/* ---------------------------------------------------------------- dated records (in the owner's own time zone) */
function datedItems(ctx, tz) {
  const ix = E.index(ctx.g), out = [], today = ics.dayOf(Date.now(), tz);
  ctx.g.nodes.forEach((n) => {
    if (n.type !== 'deadline' || !n.date) return;
    const day = ics.dayOf(n.date, tz); if (!day) return;
    const link = (ix.adj[n.id] || []).find((x) => ix.by[x.id] && ix.by[x.id].type === 'document'), doc = link && ix.by[link.id], rel = link ? String(link.rel) : '';
    const verb = /renew/i.test(rel) ? 'renews' : /ends/i.test(rel) ? 'ends' : /expire/i.test(rel) ? 'expires' : '';
    out.push({ id: n.id, docId: doc ? doc.id : null, node: doc || n, label: doc ? doc.label : n.label, verb, day, days: diffDays(day, today) });
  });
  /* a document's own expiry date is an expiry, even when a renewal date is also on file for it (they are separate facts, and may be different days) */
  ctx.g.nodes.forEach((n) => {
    if (n.type !== 'document' || !n.expires) return;
    const day = ics.dayOf(n.expires, tz); if (!day || out.some((i) => i.docId === n.id && (i.verb === 'expires' || i.verb === 'ends') && i.day === day)) return;
    out.push({ id: n.id, docId: n.id, node: n, label: n.label, verb: 'expires', day, days: diffDays(day, today) });
  });
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.verb === 'renews' ? 0 : 1) - (b.verb === 'renews' ? 0 : 1)));
}
/* the standing of a record, from the dates on file only: a missing date is never read as "active" */
function statusOf(items, id) {
  const mine = items.filter((i) => i.docId === id); if (!mine.length) return { status: 'unknown' };
  const ahead = mine.filter((i) => i.days >= 0); if (ahead.length) return { status: 'active', it: ahead[0] };
  const it = mine[mine.length - 1]; return { status: it.verb === 'renews' ? 'overdue' : 'expired', it };
}
/* the part of a question that names a stretch of time: "in the next 7 days", "within 2 weeks", "in three months", "this month", "tomorrow" */
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };
function addToDay(day, n, unit) {
  const d = new Date(dayNum(day));
  if (unit === 'month' || unit === 'year') { const dom = d.getUTCDate(), months = unit === 'year' ? n * 12 : n; d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months); d.setUTCDate(Math.min(dom, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); }
  else d.setUTCDate(d.getUTCDate() + n * (unit === 'week' ? 7 : 1));
  return d.toISOString().slice(0, 10);
}
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ymd = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10); /* month is 0-based and may run over: ymd(2026, 12, 1) is 2027-01-01 */
/* a whole calendar week (Monday to Sunday), month, quarter or year, counted from today: offset 0 is this one, 1 the next, -1 the last */
function calPeriod(unit, offset, today) {
  const t = new Date(dayNum(today)), y = t.getUTCFullYear(), m = t.getUTCMonth();
  if (unit === 'week') { const a = addToDay(today, offset * 7 - ((t.getUTCDay() + 6) % 7), 'day'); return { start: a, end: addToDay(a, 6, 'day') }; }
  if (unit === 'month') return { start: ymd(y, m + offset, 1), end: ymd(y, m + offset + 1, 0) };
  if (unit === 'quarter') { const q = Math.floor(m / 3) + offset; return { start: ymd(y, q * 3, 1), end: ymd(y, q * 3 + 3, 0) }; }
  return { start: (y + offset) + '-01-01', end: (y + offset) + '-12-31' };
}
/* labels: the lower-cased names of the person's records, so that "Bank statement (Oct)" is not mistaken for a request about October */
function parseRange(lq, today, labels) {
  const stretch = lq.match(/\b(\d{1,4}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|sixty|ninety)[\s-]*(day|week|month|year)s?\b/);
  const mk = (endDay, label, explicit) => ({ hi: diffDays(endDay, today), endDay, label, explicit });
  /* a stated calendar period: from its first to its last day. Only the part from today on is looked at, unless the whole period is already behind us. */
  const period = (a, label, through) => {
    const hi = diffDays(a.end, today); let lo = diffDays(a.start, today); const clipped = hi >= 0 && lo < 0; if (hi >= 0) lo = Math.max(0, lo); if (through && hi >= 0) lo = 0;
    const from = through || clipped || lo === 0 ? '' : fmtDay(a.start) + ' ';
    return { lo, hi, endDay: a.end, label, explicit: true, note: ' (' + (lo === hi ? 'on ' + fmtDay(a.end) : from + 'to ' + fmtDay(a.end)) + ')' + (hi < 0 ? ' This period is already over, so these dates are in the past.' : '') };
  };
  if (/\btoday\b/.test(lq) && !stretch) return Object.assign(mk(today, 'today', true), { lo: 0 });
  if (/\btomorrow\b/.test(lq) && !stretch) { const d = addToDay(today, 1, 'day'); return Object.assign(mk(d, 'tomorrow', true), { lo: 1 }); }
  if (stretch) { const n = Math.min(3650, /^\d/.test(stretch[1]) ? +stretch[1] : NUMW[stretch[1]]), unit = stretch[2]; return Object.assign(mk(addToDay(today, n, unit), 'in the next ' + (n === 1 ? unit : n + ' ' + unit + 's'), true), { lo: 0 }); }
  let m;
  if ((m = lq.match(/\b(this|next|last) (week|month|quarter|year)\b/))) { const off = m[1] === 'this' ? 0 : m[1] === 'next' ? 1 : -1; return period(calPeriod(m[2], off, today), m[1] === 'this' ? 'this ' + m[2] : m[1] + ' ' + m[2]); }
  if ((m = lq.match(/\bend of (?:the |this )?(week|month|year)\b/))) return period(calPeriod(m[1], 0, today), 'by the end of the ' + m[1], true);
  const inLabel = (w) => new RegExp('\\b' + w + '\\b').test(labels || '');
  if ((m = lq.match(/\bq([1-4])(?:\s+(?:of\s+)?(20\d\d))?\b/)) && !inLabel('q' + m[1])) {
    const q = +m[1] - 1, y = m[2] ? +m[2] : Math.floor(new Date(dayNum(today)).getUTCMonth() / 3) <= q ? +today.slice(0, 4) : +today.slice(0, 4) + 1;
    return period({ start: ymd(y, q * 3, 1), end: ymd(y, q * 3 + 3, 0) }, 'in Q' + (q + 1) + ' ' + y);
  }
  /* two months or two years in one question ("between March and June", "from May to July 2027") is a span this does not work out: it says so instead of using the first one */
  const mons = Array.from(lq.matchAll(new RegExp('\\b' + MON_RE + '\\b', 'g'))).filter((x) => x[1] !== 'may' && !inLabel(x[1])), yrs = lq.match(/\b20\d\d\b/g) || [];
  if (new Set(mons.map((x) => x[1].slice(0, 3))).size >= 2 || new Set(yrs).size >= 2) { const a = lq.search(/\b(between|from)\b/), last = mons[mons.length - 1]; return Object.assign(mk(addToDay(today, 90, 'day'), 'in the next 90 days', false), { lo: 0, unparsed: (a >= 0 ? lq.slice(a, a + 40) : mons.length > 1 ? lq.slice(mons[0].index, last.index + last[1].length) : lq.slice(lq.indexOf(yrs[0]), lq.lastIndexOf(yrs[1]) + 4)).replace(/[?.!,\s]+$/, '').trim() }); }
  const monRe = new RegExp('\\b(?:(in|during|by|for|of|till|until)\\s+)?' + MON_RE + '(?![’\']s)(?:\\s+(?:of\\s+)?(20\\d\\d))?\\b', 'g');
  for (const x of lq.matchAll(monRe)) {
    if (!(x[1] || x[3] || (MONTHS.includes(x[2]) && x[2] !== 'may' && !inLabel(x[2])))) continue; /* "may" as a verb, a month inside a record name, a bare abbreviation */
    const mi = MONTHS.findIndex((w) => w.slice(0, 3) === x[2].slice(0, 3)), cur = new Date(dayNum(today)), y = x[3] ? +x[3] : mi >= cur.getUTCMonth() ? cur.getUTCFullYear() : cur.getUTCFullYear() + 1, through = x[1] === 'by' || x[1] === 'till' || x[1] === 'until';
    return period({ start: ymd(y, mi, 1), end: ymd(y, mi + 1, 0) }, (through ? 'by the end of ' : 'in ') + MONTHS[mi][0].toUpperCase() + MONTHS[mi].slice(1) + ' ' + y, through);
  }
  if ((m = lq.match(/\b(?:(in|during|by|for|of|till|until)\s+)?(20\d\d)\b/)) && (m[1] || !inLabel(m[2]))) { const through = m[1] === 'by' || m[1] === 'till' || m[1] === 'until'; return period(calPeriod('year', +m[2] - +today.slice(0, 4), today), (through ? 'by the end of ' : 'in ') + m[2], through); }
  const odd = lq.match(/\b(fortnight|weekend|decade|semester|season|holidays?|vacation|diwali|christmas|easter|eid|holi|new year|summer|winter|monsoon|spring|autumn|trip|wedding|(?:before|after|between|until|till)\s+(?:my |the |our |a )?[a-z0-9-]+)\b/);
  return Object.assign(mk(addToDay(today, 90, 'day'), 'in the next 90 days', false), { lo: 0, unparsed: odd ? odd[0] : '' });
}
/* what was meant by "expire" or "renew": an expiry and a renewal are different dates and are never mixed up in one answer */
const isExpiry = (i) => i.verb === 'expires' || i.verb === 'ends';
function itemLine(i) {
  const v = i.days < 0 ? { renews: 'renewal was due', ends: 'ended', expires: 'expired' }[i.verb] || 'was due' : { renews: 'renews', ends: 'ends', expires: 'expires' }[i.verb] || 'is due';
  return '- ' + B(i.label) + ' ' + v + ' ' + fmtDay(i.day) + ' (' + whenText(i.days) + ')';
}

/* ---------------------------------------------------------------- results */
function res(text, o) {
  o = o || {};
  return { text, found: o.found !== false, intent: o.intent || 'answer', ids: uniq(o.ids || []).slice(0, 8), actions: (o.actions || []).slice(0, 3), suggestions: o.suggestions || [], cites: o.cites || [], ai: o.ai || { used: false }, focus: o.focus || null, local: true };
}
const NOT_FOUND = (note) => res('I could not find that in your records or documents' + (note ? '. ' + note : '.') + ' Try naming the document or the person, for example “laptop warranty” or “health policy exclusions”.', { found: false, intent: 'none', suggestions: ['What is due soon?', 'Which policies are active?', 'How can I improve my score?'] });

/* ---------------------------------------------------------------- the skills (all on-device and deterministic) */
const SK = {};

SK.capabilities = (S) => res(
  'I am the NEXUS assistant. I look things up in your records and read your documents, and explain what I find.\n\n' +
  '- ' + B('Dates') + ': what is due soon, when something renews or expires\n- ' + B('Coverage') + ': which policies are active, who is named as nominee, what a policy says\n' +
  '- ' + B('Access') + ': who can see what, and what changes in an emergency\n- ' + B('Readiness') + ': what to add to raise your score, what depends on what\n\n' +
  'I never change, share, delete or send anything, and I never show passwords, codes or letters. ' + S.aiLine,
  { intent: 'capabilities', suggestions: S.startSuggestions.slice(0, 3) });

/* "describe what happened": the assistant does not act on it. It shows which of the records the words point to (the local matcher, no AI) and sends the person to the
   scenario tool, where they review the records, trace what depends on them and read the recovery steps. Nothing is declared and nobody is told from here. */
const DESCRIBE = /\b(describe|explain|tell you|report) (what|the|a|my) (happened|situation|incident|emergency|problem)\b|\b(custom|my own) (scenario|emergency|drill)s?\b|\banaly[sz]e (a |my |the |this )?(scenario|situation|incident)\b|\bsomething (bad |terrible |serious |awful )?(has )?happened\b/;
const INCIDENT = /\b(my|i|we)\b.*\b(was|were|got|been|has been|have been|is)\b.*\b(stolen|hacked|robbed|burgled|damaged|destroyed|compromised|locked out|broken into|on fire|flooded)\b|\b(i|we)\b.*\b(lost|crashed|had an accident|got hacked|was robbed|were robbed|was in an accident)\b/;
const QWORD = /^(is|are|was|were|does|do|did|can|could|will|would|what|which|when|who|why|how|should)\b/;
SK.describe = (S) => {
  const text = String(S.q || '').replace(/\s+/g, ' ').trim().slice(0, 300), enc = encodeURIComponent(text), sug = S.startSuggestions.slice(0, 3);
  const r = scenario.local(S.ctx, text), direct = Array.from(r.picked.values()).filter((v) => v.tier === 'direct').map((v) => v.n);
  const line = direct.length ? 'From what you wrote, these of your records look directly affected: ' + list(direct.slice(0, 5).map((n) => B(n.label))) + (direct.length > 5 ? ' and ' + (direct.length - 5) + ' more' : '') + '.' : 'I could not point to a particular record from that.';
  return res('I can work out what that touches. ' + line + '\n\nOpen it in a tool where you check the records, trace what depends on them and see the recovery steps in order. Nothing is declared and nobody is told from here.',
    { intent: 'describe', ids: direct.map((n) => n.id), actions: [{ label: 'Review in Scenario Drills', href: 'simulator.html?custom=1&d=' + enc }, { label: 'Use in the Emergency Hub', href: 'emergency.html?s=custom&d=' + enc }], suggestions: sug });
};

/* "take me to the calendar": a link to a page NEXUS already has */
const PAGES = [[/^(the )?(dashboard|home|overview|score)$/, 'Dashboard', 'dashboard.html'], [/^(the |my )?(vault|documents|files)$/, 'Vault', 'vault.html'], [/^(the |my )?(atlas|graph|map|dependency map)$/, 'Atlas', 'graph.html'],
  [/^(the |my )?(calendar|deadlines|renewals)$/, 'Calendar', 'calendar.html'], [/^(the |my )?(contacts|circle|my circle|trusted contacts|trusted people)$/, 'My Circle', 'contacts.html'], [/^(the )?(emergency hub|emergency|sos|declare emergency)$/, 'Emergency Hub', 'emergency.html'],
  [/^(the )?(scenario drills?|drills?|simulator|simulations?)$/, 'Scenario Drills', 'simulator.html'], [/^(the |my )?(settings|preferences|privacy settings)$/, 'Settings', 'settings.html'], [/^(the |my )?(audit log|audit|activity log|history)$/, 'Audit log', 'audit.html'],
  [/^(the |my )?(policies|sharing rules|access rules|permissions)$/, 'Sharing rules', 'policies.html'], [/^(the |my )?(letters|sealed letters)$/, 'Sealed letters', 'letters.html'], [/^(the |my )?(emergency card|card)$/, 'Emergency card', 'card.html']];
SK.go = (S) => {
  const m = S.lq.match(/^(?:please )?(?:open|go to|take me to|show me|navigate to|bring up|jump to|switch to)(?: me)? (.{3,40}?)(?: page| tab| screen| section)?[?.!]*$/); if (!m) return null;
  const t = m[1].trim(), hit = PAGES.find((p) => p[0].test(t)); if (!hit) return null;
  return res('Here is the ' + B(hit[1]) + '.', { intent: 'go', actions: [{ label: 'Open ' + hit[1], href: hit[2] }], suggestions: S.startSuggestions.slice(0, 3) });
};

SK.refuse = (S, why) => {
  const lq = S.lq;
  const map = [[/upload|add (a )?document|scan/, 'Upload from the Vault', 'vault.html?upload=1'], [/nominee/, 'Open the nominee card', 'dashboard.html#nominee-card'], [/contact|invite|access|share|grant|revoke/, 'Manage contacts and access', 'contacts.html'],
    [/letter|release|unlock/, 'Open Letters', 'letters.html'], [/emergency|declare|activate|trigger/, 'Open Emergency mode', 'emergency.html'], [/password|email|rule|policy|turn (on|off)|enable|disable|settings/, 'Open Settings', 'settings.html'],
    [/delete|remove|erase|rename|edit|update/, 'Open the Vault', 'vault.html']];
  const hit = map.find((m) => m[0].test(lq));
  return res(why === 'secret'
    ? 'I never show passwords, recovery codes, keys or sealed letters, and they are never sent to me. You can manage them yourself in Settings and Letters.'
    : 'I can look things up and explain them, but I cannot change, share, send or delete anything for you. That always stays with you, so nothing happens by accident.' + (hit ? ' You can do it yourself here.' : ''),
  { intent: 'refused', actions: hit ? [{ label: hit[1], href: hit[2] }] : [{ label: 'Open Settings', href: 'settings.html' }], suggestions: S.startSuggestions.slice(0, 3) });
};

SK.versions = () => res('NEXUS keeps one copy of each document and no version history, so I cannot compare an old policy with a renewed one. If you upload both as separate documents, I can answer questions about each of them, but I will not guess at the differences.', { intent: 'versions', suggestions: ['What is the waiting period in my health insurance?', 'Which policies are active?'] });

SK.expiring = (S) => {
  const { lq, ctx, tz } = S, items = datedItems(ctx, tz), today = ics.dayOf(Date.now(), tz), rng = parseRange(lq, today, items.map((i) => i.label).join(' ').toLowerCase()), docs = resolveNodes(ctx, lq, ['document', 'asset', 'deadline']);
  const asksRenew = /\brenew/.test(lq), asksExpire = /\b(expir\w*|valid|lapse\w*|run(s|ning)? out|ends?|ended)\b/.test(lq), kind = asksRenew && !asksExpire ? 'renews' : asksExpire && !asksRenew ? 'expires' : 'all';
  /* when one record is named, its dates are the answer. When the question names a stretch of time and the name only matches a family of records ("warranties"), it is a question about the whole stretch. */
  const named = docs.length && docs.length <= 3 && !(rng.explicit && docs.length > 1) ? docs : [];
  if (!named.length && /^(when|what date)\b/.test(lq) && !rng.explicit && !docs.length && !/\b(next|soon|upcoming|all|any|every|everything|first|earliest|nearest|documents|policies|warranties|insur|polic|warrant)/.test(lq)) {
    return res('I could not tell which record you mean. Give me its name, for example “When does my passport expire?”, or ask “What expires in the next 60 days?”', { intent: 'clarify', suggestions: ['What expires in the next 60 days?', 'When does my passport expire?'] });
  }
  if (named.length) {
    /* an expiry and a renewal are different dates: the one asked about is the one given */
    const rows0 = items.filter((i) => named.some((n) => n.id === i.docId || n.id === i.id)), groups = new Map(); rows0.forEach((r) => { const k = r.docId || r.id; groups.set(k, (groups.get(k) || []).concat([r])); });
    const rows = []; groups.forEach((g) => { const ex = g.filter(isExpiry), rn = g.filter((i) => i.verb === 'renews'); const keep = kind === 'expires' ? (ex.length ? ex : g) : kind === 'renews' ? (rn.length ? rn : g) : g.filter((i) => !(isExpiry(i) && rn.some((r) => r.day === i.day))); rows.push.apply(rows, keep.length ? keep : g); });
    rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    if (rows.length) {
      const text = rows.map((i) => {
        const past = i.days < 0, verb = i.verb === 'renews' ? (past ? 'renewal was due on' : 'renews on') : i.verb === 'ends' ? (past ? 'ended on' : 'ends on') : past ? 'expired on' : 'expires on';
        return 'Your ' + B(lower1(i.label)) + ' ' + verb + ' ' + B(fmtDay(i.day)) + ', ' + whenText(i.days) + '.';
      }).join(' ');
      const nomWanted = /\bnominee\b/.test(lq) && rows.length === 1 && rows[0].docId ? E.nominees(ctx.g).rows.find((r) => r.node.id === rows[0].docId) : null;
      const nomText = nomWanted ? ' ' + (nomWanted.nominee ? 'The nominee is ' + B(nomWanted.nominee.label) + '.' : 'No nominee is recorded on it yet.') : /\bnominee\b/.test(lq) && rows.length === 1 && rows[0].docId ? ' It does not take a nominee in NEXUS.' : '';
      return res(text + nomText, { intent: 'expiry', ids: rows.map((i) => i.docId || i.id).concat(nomWanted && nomWanted.nominee ? [nomWanted.nominee.id] : []), actions: [{ label: 'Open calendar', href: 'calendar.html?d=' + rows[0].day }, refOf(rows[0].node).type === 'document' ? { label: 'Open ' + lower1(rows[0].label), href: refOf(rows[0].node).href } : null].filter(Boolean),
        focus: { intent: 'expiry', docs: rows.map((i) => i.docId).filter(Boolean), primary: rows[0].docId || rows[0].id, items: rows.map((i) => ({ id: i.docId || i.id, label: i.label, day: i.day })) }, suggestions: ['Who can access it?', 'Show me that document'] });
    }
    return res('There is no expiry or renewal date on file for ' + list(named.map((n) => B(n.label))) + '. If it has one, you can add it from the document in the Vault.', { intent: 'expiry', ids: named.map((n) => n.id), actions: [{ label: 'Open ' + lower1(named[0].label), href: refOf(named[0]).href }], focus: { intent: 'expiry', docs: named.filter((n) => n.type === 'document').map((n) => n.id), primary: named[0].id } });
  }
  /* a question about all my documents: the range comes first, and only then are records picked. Expired things are kept apart from coming deadlines, and an expiry is kept apart from a renewal. */
  const scope = /\b(insur|polic)/.test(lq) ? 'insurance' : /\bwarrant/.test(lq) ? 'warranty' : null, scoped = items.filter((i) => scope === 'insurance' ? i.node.type === 'document' && i.node.cat === 'insurance' : scope === 'warranty' ? /warrant/i.test(i.label) : true);
  const ofKind = (i) => kind === 'all' || (kind === 'renews' ? i.verb === 'renews' : isExpiry(i)), pool = scoped.filter(ofKind), other = kind === 'all' ? [] : scoped.filter((i) => !ofKind(i));
  const noun = kind === 'renews' ? 'renewal' : kind === 'expires' ? 'expiry' : 'date', verbWord = kind === 'renews' ? 'renews' : kind === 'expires' ? 'expires' : 'is due', things = scope === 'insurance' ? 'insurance policies' : scope === 'warranty' ? 'warranties' : 'records';
  const lines = (a, cap) => a.slice(0, cap || 8).map(itemLine).join('\n') + (a.length > (cap || 8) ? '\n- and ' + (a.length - (cap || 8)) + ' more' : '');
  const ids = (a) => a.map((i) => i.docId || i.id), act = (a) => [{ label: 'Open calendar', href: 'calendar.html' + (a[0] ? '?d=' + a[0].day : '') }];
  const asksPast = (/\b(expired|lapsed|overdue|past due|missed|out of date|ran out)\b|\b(already|have|has|had) (ended|run out)\b/.test(lq) || /\b(last|past|previous) (\d{1,4}|a|one|two|three|six) (day|week|month|year)s?\b/.test(lq)) && !/\b(will|going to|about to|soon|upcoming|expiring|next|coming)\b/.test(lq);
  if (asksPast) {
    const back = lq.match(/\b(last|past|previous) (\d{1,4}|a|one|two|three|six) (day|week|month|year)s?\b/), since = back ? addToDay(today, -(/^\d/.test(back[2]) ? +back[2] : NUMW[back[2]]), back[3]) : null, within = since ? ' in the last ' + back[2] + ' ' + back[3] + (back[2] === '1' || /^(a|one)$/.test(back[2]) ? '' : 's') : rng.explicit && rng.hi < 0 ? ' ' + rng.label : '';
    const gone = pool.filter((i) => i.days < 0 && (!since || i.day >= since) && (!(rng.explicit && rng.hi < 0) || (i.days >= rng.lo && i.days <= rng.hi))), expired = gone.filter(isExpiry), overdue = gone.filter((i) => i.verb === 'renews');
    if (!gone.length) { const next = pool.find((i) => i.days >= 0); return res('Nothing' + (kind === 'renews' ? ' has an overdue renewal' : kind === 'expires' ? ' has expired' : ' on file has expired or is overdue') + within + '.' + (next ? ' The next ' + noun + ' on file is ' + B(next.label) + ' on ' + B(fmtDay(next.day)) + ' (' + whenText(next.days) + ').' : ''), { intent: 'expiring', ids: next ? ids([next]) : [], actions: act(next ? [next] : []), suggestions: ['What is due soon?', 'Which policies are active?'] }); }
    const parts = []; if (expired.length) parts.push((kind === 'expires' || kind === 'all' ? B('Expired') + ':\n' : '') + lines(expired)); if (overdue.length) parts.push(B('Renewal overdue') + ' (the renewal date has passed and no newer date is on file):\n' + lines(overdue));
    return res(parts.join('\n\n'), { intent: 'expiring', ids: ids(gone), actions: act(gone), focus: { intent: 'expiring', docs: gone.map((i) => i.docId).filter(Boolean), primary: gone[0].docId || gone[0].id, items: gone.map((i) => ({ id: i.docId || i.id, label: i.label, day: i.day, days: i.days })) }, suggestions: ['What is due soon?', 'Which policies are active?'] });
  }
  const sameDay = (a, b) => a.docId && a.docId === b.docId && a.day === b.day;
  if (/\b(next|nearest|soonest|earliest|first)\b/.test(lq) && !rng.explicit && !asksPast) {
    const ahead = pool.filter((i) => i.days >= 0).filter((i, k, a) => a.findIndex((x) => sameDay(x, i) || x === i) === k);
    if (!ahead.length) return res('Nothing on file is coming up' + (scope ? ' among your ' + things : '') + ': no ' + noun + ' date is ahead of today.', { intent: 'expiring', suggestions: ['Which documents have expired?'] });
    const a = ahead[0], more = ahead.slice(1, 3);
    const tag = kind === 'all' ? (a.verb === 'renews' ? ' (renewal)' : ' (expiry)') : '';
    return res('Your next ' + (kind === 'all' ? 'date on file' : noun) + ' is ' + B(a.label) + tag + ' on ' + B(fmtDay(a.day)) + ' (' + whenText(a.days) + ').' + (more.length ? ' After that: ' + more.map((i) => B(i.label) + ' on ' + fmtDay(i.day) + ' (' + whenText(i.days) + ')').join('; ') + '.' : ''),
      { intent: 'expiring', ids: ids(ahead.slice(0, 3)), actions: act([a]), focus: { intent: 'expiring', docs: ahead.slice(0, 3).map((i) => i.docId).filter(Boolean), primary: a.docId || a.id, items: ahead.slice(0, 3).map((i) => ({ id: i.docId || i.id, label: i.label, day: i.day, days: i.days })) }, suggestions: ['Show me that document', 'Who can access it?'] });
  }
  const upcoming = pool.filter((i) => i.days >= rng.lo && i.days <= rng.hi), alsoOther = other.filter((i) => i.days >= rng.lo && i.days <= rng.hi && !pool.some((p) => sameDay(p, i))), past = pool.filter((i) => i.days < 0 && i.days >= -30);
  const endNote = rng.note !== undefined ? rng.note : ' (' + (rng.lo === rng.hi ? 'on ' : 'to ') + fmtDay(rng.endDay) + ')', pastNote = past.length && rng.lo >= 0 ? '\n\n' + B('Already past their date') + ':\n' + lines(past, 4) : '';
  const unp = rng.unparsed ? 'I could not tell which period “' + rng.unparsed + '” means, so I looked at the next 90 days. Ask with dates, such as “next month” or “in March 2027”.\n\n' : '', vw = rng.hi < 0 ? (kind === 'renews' ? 'was due for renewal' : kind === 'expires' ? 'expired' : 'was due') : verbWord, after = Math.max(rng.hi, -1);
  if (!upcoming.length) {
    const next = pool.find((i) => i.days > after), nextOther = other.find((i) => i.days > after);
    const inRangeOther = alsoOther.length ? '\n\n' + B(kind === 'expires' ? 'Renewals in the same period (not expiries)' : 'Expiries in the same period (not renewals)') + ':\n' + lines(alsoOther, 4) : '';
    return res(unp + 'Nothing ' + vw + ' ' + rng.label + endNote + (scope ? ' among your ' + things : '') + '.' + (next ? ' The next ' + noun + ' on file is ' + B(next.label) + ' on ' + B(fmtDay(next.day)) + ' (' + whenText(next.days) + ').' : '') + (kind !== 'all' && !alsoOther.length && nextOther && !(next && sameDay(next, nextOther)) ? ' The next ' + (kind === 'expires' ? 'renewal' : 'expiry') + ' is ' + B(nextOther.label) + ' on ' + B(fmtDay(nextOther.day)) + ' (' + whenText(nextOther.days) + ').' : '') + inRangeOther + pastNote, { intent: 'expiring', ids: ids([next, nextOther].filter(Boolean)), actions: act(next ? [next] : []), suggestions: ['Which policies are active?', 'How can I improve my score?'] });
  }
  const sameDayOther = other.filter((i) => i.days >= rng.lo && i.days <= rng.hi && upcoming.some((p) => sameDay(p, i))), sameNote = sameDayOther.length ? '\n\nThe ' + (kind === 'expires' ? 'renewal' : 'expiry') + ' dates on file for ' + list(uniq(sameDayOther.map((i) => i.label)).map(B)) + ' fall on the same ' + (sameDayOther.length === 1 ? 'day' : 'days') + '.' : '';
  const otherNote = alsoOther.length ? '\n\n' + B(kind === 'expires' ? 'Renewals in the same period (not expiries)' : 'Expiries in the same period (not renewals)') + ':\n' + lines(alsoOther, 4) : '';
  return res(unp + 'Here is what ' + vw + ' ' + rng.label + endNote + ':\n\n' + lines(upcoming) + otherNote + sameNote + pastNote, {
    intent: 'expiring', ids: ids(upcoming), actions: act(upcoming),
    focus: { intent: 'expiring', docs: upcoming.map((i) => i.docId).filter(Boolean), primary: upcoming[0].docId || upcoming[0].id, items: upcoming.map((i) => ({ id: i.docId || i.id, label: i.label, day: i.day, days: i.days })) },
    suggestions: ['Which one expires first?', 'Show me that document', 'Who is named as nominee?'] });
};

SK.policies = (S) => {
  const { ctx, tz } = S, nom = E.nominees(ctx.g), items = datedItems(ctx, tz);
  /* a policy is an insurance document that is not a schedule, receipt or claim record */
  const pol = docsByCat(ctx, 'insurance').filter((n) => !/receipt|schedule|claim|premium|statement|certificate|rider/i.test(n.label));
  if (!pol.length) return res('No insurance policies are on file yet. You can upload one from the Vault and I will be able to read it.', { intent: 'policies', actions: [{ label: 'Upload a policy', href: 'vault.html?upload=1' }], suggestions: S.startSuggestions.slice(0, 3) });
  /* status comes only from a date on file. A missing date is "unknown", never "active". */
  const rows = pol.map((n) => {
    const st = statusOf(items, n.id), it = st.it, who = (nom.rows.find((r) => r.node.id === n.id) || {}).nominee, renews = it && it.verb === 'renews', status = st.status;
    const when = !it ? 'no end or renewal date on file' : status === 'active' ? (renews ? 'renews ' : 'valid until ') + fmtDay(it.day) + ' (' + whenText(it.days) + ')' : status === 'overdue' ? 'renewal was due ' + fmtDay(it.day) + ' (' + whenText(it.days) + ')' : 'expired ' + fmtDay(it.day) + ' (' + whenText(it.days) + ')';
    return { n, it, who, status, line: '- ' + B(n.label) + ' — ' + when + (who ? ', nominee ' + who.label : ''), order: it ? it.day : '9999' };
  }).sort((a, b) => (a.order < b.order ? -1 : 1));
  const by = (st) => rows.filter((r) => r.status === st), active = by('active'), overdue = by('overdue'), gone = by('expired'), unknown = by('unknown'), total = rows.length;
  const parts = [];
  parts.push(active.length ? B(active.length + ' of ' + total) + ' insurance ' + (total === 1 ? 'policy is' : 'policies are') + ' confirmed active (a valid-until or renewal date that has not passed):\n\n' + active.map((r) => r.line).join('\n') : 'None of your ' + total + ' insurance ' + (total === 1 ? 'policy is' : 'policies are') + ' confirmed active.');
  if (overdue.length) parts.push(B('Renewal overdue') + ' (the renewal date has passed and no newer date is on file):\n' + overdue.map((r) => r.line).join('\n'));
  if (gone.length) parts.push(B('Expired') + ' and not renewed:\n' + gone.map((r) => r.line).join('\n'));
  if (unknown.length) parts.push(B('Status unknown') + ' — I cannot tell whether ' + (unknown.length === 1 ? 'this one is' : 'these are') + ' active, because no date is on file:\n' + unknown.map((r) => r.line).join('\n') + '\n\nAdd the end date to ' + (unknown.length === 1 ? 'it' : 'them') + ' in the Vault and I will be able to tell.');
  const dated = rows.filter((r) => r.it);
  return res(parts.join('\n\n'), { intent: 'policies', ids: rows.map((r) => r.n.id), actions: [{ label: 'Open the Vault', href: 'vault.html' }],
    focus: { intent: 'policies', docs: rows.map((r) => r.n.id), primary: rows[0].n.id, items: dated.map((r) => ({ id: r.n.id, label: r.n.label, day: r.it.day })) }, suggestions: ['Which policies have no nominee?', 'What is the waiting period in my health insurance?'] });
};

/* "Is my health insurance active?" is answered from the dates on file, and only from them. No date means "I cannot tell". */
SK.status = (S) => {
  const { ctx, lq, tz } = S, items = datedItems(ctx, tz), named = resolveNodes(ctx, lq, ['document', 'asset']).slice(0, 3);
  if (!named.length) return null;
  const lines = named.map((n) => {
    const st = statusOf(items, n.id), it = st.it, nm = B(n.label);
    if (st.status === 'unknown') return { n, st, t: 'I cannot tell whether ' + nm + ' is active: no end or renewal date is on file for it. Add the date in the Vault and I can check.' };
    const date = fmtDay(it.day), when = whenText(it.days);
    if (st.status === 'active') return { n, st, t: nm + ' is confirmed active: ' + (it.verb === 'renews' ? 'its renewal date is ' : it.verb === 'ends' ? 'it ends on ' : 'it is valid until ') + B(date) + ' (' + when + '), which has not passed.' };
    if (st.status === 'overdue') return { n, st, t: nm + ' needs renewing: its renewal date, ' + B(date) + ', passed ' + when + ' and no newer date is on file.' };
    return { n, st, t: nm + ' has expired: it ended on ' + B(date) + ' (' + when + ').' };
  });
  return res(lines.map((l) => l.t).join('\n\n'), { intent: 'status', ids: named.map((n) => n.id), actions: [{ label: 'Open ' + lower1(named[0].label), href: refOf(named[0]).href }],
    focus: { intent: 'status', docs: named.filter((n) => n.type === 'document').map((n) => n.id), primary: named[0].id }, suggestions: ['Who can access it?', 'Which policies are active?'] });
};
/* "How many ...": counts come from the records themselves */
const CAT_WORDS = [['identity', /\bidentity\b|\bid (documents?|papers|proofs?)\b/], ['financial', /\bfinancial\b/], ['medical', /\bmedical\b|\bhealth records?\b/], ['legal', /\blegal\b/], ['insurance', /\binsurance (documents?|papers|records?)\b/], ['purchases', /\bpurchase|\bwarrant/], ['travel', /\btravel\b/]];
SK.count = (S) => {
  const { ctx, lq, tz } = S, g = ctx.g, docs = g.nodes.filter((n) => n.type === 'document'), items = datedItems(ctx, tz);
  const nm = (a) => a.length > 6 ? a.slice(0, 6).map((x) => B(x.label || x.name)).join(', ') + ' and ' + (a.length - 6) + ' more' : list(a.map((x) => B(x.label || x.name)));
  if (/\b(trusted )?(contacts?|people|persons)\b/.test(lq)) { const p = liveContacts(ctx); return res(p.length ? 'You have ' + B(plural(p.length, 'trusted contact')) + ': ' + nm(p) + '.' : 'You have no trusted contacts yet, so only you can see your records.', { intent: 'count', ids: p.map((c) => E.contactNodeId(c)), actions: [{ label: 'Open contacts', href: 'contacts.html' }], suggestions: ['What can each of them see?', 'Who can see my passport?'] }); }
  if (/\baccounts?\b/.test(lq)) { const a = g.nodes.filter((n) => n.type === 'account'); return res('You have ' + B(plural(a.length, 'account')) + ' on file: ' + nm(a) + '.', { intent: 'count', ids: a.map((n) => n.id), actions: [{ label: 'Open the Atlas', href: 'graph.html' }], suggestions: ['Which accounts have no nominee?'] }); }
  if (/\bassets?\b/.test(lq)) { const a = g.nodes.filter((n) => n.type === 'asset'); return res('You have ' + B(plural(a.length, 'asset')) + ' on file: ' + nm(a) + '.', { intent: 'count', ids: a.map((n) => n.id), actions: [{ label: 'Open the Atlas', href: 'graph.html' }] }); }
  if (/\bwarrant/.test(lq) && !/\b(expire|end|ends)\b/.test(lq)) { const w = docs.filter((n) => /warrant/i.test(n.label)); return res('You have ' + B(plural(w.length, 'warranty document')) + ': ' + nm(w) + '.', { intent: 'count', ids: w.map((n) => n.id), actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['Which warranties end in the next 6 months?'] }); }
  if (/\b(insurance|polic)/.test(lq) && !/\bdocuments?\b/.test(lq)) {
    const pol = docsByCat(ctx, 'insurance').filter((n) => !/receipt|schedule|claim|premium|statement|certificate|rider/i.test(n.label)), other = docsByCat(ctx, 'insurance').length - pol.length;
    const by = { active: 0, overdue: 0, expired: 0, unknown: 0 }; pol.forEach((n) => { by[statusOf(items, n.id).status]++; });
    const bits = [by.active && by.active + ' confirmed active', by.overdue && by.overdue + ' with a renewal overdue', by.expired && by.expired + ' expired', by.unknown && by.unknown + ' with unknown status (no date on file)'].filter(Boolean);
    return res('You have ' + B(plural(pol.length, 'insurance policy').replace('policys', 'policies')) + ': ' + nm(pol) + '.' + (bits.length ? ' ' + bits.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' : '') + (other ? ' ' + plural(other, 'other insurance record') + ' (schedules, receipts and similar) ' + (other === 1 ? 'is' : 'are') + ' not counted as policies.' : ''), { intent: 'count', ids: pol.map((n) => n.id), actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['Which policies are active?', 'Which policies have no nominee?'] });
  }
  const cat = (CAT_WORDS.find((c) => c[1].test(lq)) || [])[0];
  if (cat) { const d = docsByCat(ctx, cat); return res('You have ' + B(plural(d.length, E.catLabel(cat).toLowerCase() + ' document')) + ' in the Vault.', { intent: 'count', ids: d.map((n) => n.id), actions: [{ label: 'Open the Vault', href: 'vault.html' }] }); }
  if (/\b(documents?|docs?|files?|records?|papers)\b/.test(lq)) {
    const per = Object.keys(E.CATS).map((c) => [c, docsByCat(ctx, c).length]).filter((x) => x[1]);
    const kept = docs.filter((d) => d.holder).length;
    return res('You have ' + B(plural(docs.length, 'document')) + ' in the Vault: ' + list(per.map((x) => x[1] + ' ' + E.catLabel(x[0]).toLowerCase())) + '.' + (kept ? ' ' + B(plural(docs.length - kept, 'document')) + (docs.length - kept === 1 ? ' is' : ' are') + ' yours; ' + kept + (kept === 1 ? ' is' : ' are') + ' kept for other people.' : ''), { intent: 'count', ids: [], actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['How many insurance policies do I have?', 'What expires in the next 60 days?'] });
  }
  return null;
};

/* Nominees. Three things decide the answer: which records the question is about (policies, accounts, documents, or everything that can name a nominee),
   what it asks (who is named, which have none, or where to add one), and whether it names one record. Only records that can name a nominee are ever counted. */
const NOM_NOUN = { policy: ['insurance policy', 'insurance policies'], account: ['account', 'accounts'], document: ['document', 'documents'], all: ['record', 'records'] };
function nomScope(lq) {
  const pol = /\b(polic(y|ies)|insurance|insurances|insured)\b/.test(lq), acc = /\b(accounts?|bank|savings?|provident|epf|pf|demat|deposits?)\b/.test(lq), doc = /\b(documents?|docs?|files?|papers?)\b/.test(lq);
  return pol && acc ? 'all' : pol ? 'policy' : acc ? 'account' : doc ? 'document' : 'all';
}
SK.nominees = (S) => {
  const { ctx, lq } = S, n = E.nominees(ctx.g);
  if (!n.total) return res('None of your records can name a nominee yet. Insurance policies and accounts that hold money can.', { intent: 'nominees' });
  const card = [{ label: 'Open the nominee card', href: 'dashboard.html#nominee-card' }], people = liveContacts(ctx);
  /* one record named: say what is recorded on it, or that it cannot name a nominee */
  const content = /\b(say|says|said|mention|mentions|clause|clauses|terms|according|written|wording|summar|explain)\b/.test(lq);
  const named = resolveNodes(ctx, lq, ['document', 'account']).slice(0, 3);
  if (named.length) {
    if (content && named.every((x) => x.type === 'document')) return null;
    /* "when does my health insurance renew, and who is the nominee?" is a date question that also asks for the nominee: the date answer carries both */
    if (EXPIRY.test(lq) && named.every((x) => x.type === 'document')) return null;
    const lines = named.map((x) => { const row = n.rows.find((r) => r.node.id === x.id); return !row ? B(x.label) + ' does not take a nominee, so there is nothing to name on it.' : row.nominee ? 'The nominee on ' + B(x.label) + ' is ' + B(row.nominee.label) + '.' : 'No nominee is named on ' + B(x.label) + ' yet.'; });
    const missing = named.filter((x) => { const row = n.rows.find((r) => r.node.id === x.id); return row && !row.nominee; });
    return res(lines.join(' '), { intent: 'nominees', ids: named.map((x) => x.id).concat(named.map((x) => { const row = n.rows.find((r) => r.node.id === x.id); return row && row.nominee ? row.nominee.id : null; }).filter(Boolean)), actions: missing.length ? card : [{ label: 'Open ' + lower1(named[0].label), href: refOf(named[0]).href }], focus: { intent: 'nominees', docs: named.filter((x) => x.type === 'document').map((x) => x.id), primary: named[0].id }, suggestions: ['Which policies have no nominee?', 'Who can access it?'] });
  }
  const scope = nomScope(lq), rows = n.rows.filter((r) => scope === 'all' || (scope === 'account' ? r.node.type === 'account' : r.node.type === 'document')), nm = NOM_NOUN[scope];
  const noun = (k) => (k === 1 ? nm[0] : nm[1]), miss = rows.filter((r) => !r.nominee), named1 = rows.length - miss.length;
  const asksWhere = /\b(where|how)\b.*\b(add|set|assign|choose|name|put|change|update|record)\b|\bshould i (add|set|assign|name)\b/.test(lq);
  const asksMissing = /\b(no|without|missing|lack|lacking|haven'?t|hasn'?t|don'?t|doesn'?t|none|unnamed|not (yet )?(named|set|added|assigned|have|has)|need)\b/.test(lq);
  const asksWho = !asksMissing && !asksWhere && /\b(who|whose|named|list|show|which)\b/.test(lq);
  const sc = { intent: 'nominees', actions: card, suggestions: ['Which accounts have no nominee?', 'Who can access my records in an emergency?'] };
  /* policies that cannot name a nominee are not counted, and the answer says so */
  const skipped = scope === 'policy' || scope === 'document' ? docsByCat(ctx, 'insurance').filter((x) => x.nomineeOk === false && !/receipt|schedule|claim|premium|statement|certificate|rider/i.test(x.label)) : [];
  const skipNote = skipped.length ? '\n\nNot counted: ' + list(skipped.map((x) => lower1(x.label))) + ' ' + (skipped.length === 1 ? 'does' : 'do') + ' not take a nominee in NEXUS.' : '';
  if (!rows.length) return res('You have no ' + nm[1] + ' that can name a nominee yet.', { intent: 'nominees' });
  if (asksWho) {
    const body = rows.map((r) => '- ' + B(r.node.label) + ' — ' + (r.nominee ? r.nominee.label : 'no nominee named yet')).join('\n');
    return res('Nominees on your ' + (scope === 'all' ? 'policies and accounts' : nm[1]) + ':\n\n' + body + (miss.length ? '\n\n' + miss.length + ' ' + (miss.length === 1 ? 'has' : 'have') + ' no nominee yet.' : '') + skipNote, Object.assign({}, sc, { ids: rows.map((r) => r.node.id).concat(rows.map((r) => r.nominee && r.nominee.id).filter(Boolean)), actions: miss.length ? card : [{ label: 'Open the Vault', href: 'vault.html' }], focus: { intent: 'nominees', docs: rows.filter((r) => r.node.type === 'document').map((r) => r.node.id), primary: rows[0].node.id } }));
  }
  const missBody = miss.map((r) => '- ' + B(r.node.label)).join('\n');
  if (asksWhere) {
    const how = 'You add a nominee from the ' + B('nominee card') + ' on your dashboard: each record without one has an ' + B('Add nominee') + ' button, and you pick one of your trusted people.' + (people.length ? '' : ' You have no trusted people yet, so add one under Contacts first.');
    return res(how + (miss.length ? '\n\nThese ' + (miss.length === 1 ? nm[0] + ' needs' : nm[1] + ' need') + ' one:\n\n' + missBody : '\n\nEvery ' + nm[0] + ' that can name a nominee already has one.') + skipNote, Object.assign({}, sc, { ids: miss.map((r) => r.node.id), focus: { intent: 'nominees', docs: miss.filter((r) => r.node.type === 'document').map((r) => r.node.id), primary: (miss[0] || rows[0]).node.id } }));
  }
  const intro = B(miss.length + ' of ' + rows.length) + ' ' + (scope === 'policy' ? noun(rows.length) : noun(rows.length) + ' that can name a nominee') + ' ' + (miss.length === 1 && scope !== 'all' ? 'has' : 'have') + ' ' + (scope === 'policy' ? 'no nominee' : 'none') + ' yet:';
  const text = miss.length ? intro + '\n\n' + missBody + (named1 ? '\n\n' + (scope === 'all' ? plural(named1, 'record') : named1 + ' ' + noun(named1)) + ' already ' + (named1 === 1 ? 'has' : 'have') + ' one.' : '') + skipNote
    : 'Every ' + nm[0] + ' that can name a nominee has one (' + rows.length + ' of ' + rows.length + ').' + skipNote;
  return res(text, Object.assign({}, sc, { ids: (miss.length ? miss : rows).map((r) => r.node.id), focus: { intent: 'nominees', docs: miss.filter((r) => r.node.type === 'document').map((r) => r.node.id), primary: (miss[0] || rows[0]).node.id } }));
};

const ROLE_WORD = { family: 'Family', doctor: 'Doctor', representative: 'Representative', emergency: 'Emergency contact' };
const permWords = (p) => p === 'view' ? 'sees them in full' : p === 'summary' ? 'sees summaries only' : 'cannot see them';
const permWord = (p) => p === 'view' ? 'sees it in full' : p === 'summary' ? 'sees a summary only' : 'cannot see it';
function kindsFor(policy, role, mode) {
  const v = [], s = [];
  E.POLICY_KEYS.forEach((k) => { const p = E.perm(policy, role, k.key, mode), nm = k.label.replace(/ (documents|policies)$/i, '').toLowerCase(); if (p === 'view') v.push(nm); else if (p === 'summary') s.push(nm); });
  return { view: v, summary: s };
}
function liveContacts(ctx) { return (ctx.contacts || []).filter((c) => c.status !== 'revoked' && c.status !== 'expired'); }
const EMERG_PHRASE = /\b(something (happens|happened|were to happen|should happen) to me|if i (die|pass away|am (in (the )?hospital|unconscious|incapacitated|not around|gone)|can'?t (speak|respond))|incapacitat\w*|if i'?m (gone|unconscious|in (the )?hospital))\b/;
const CATNOUN = { insurance: /\b(insurance|polic(y|ies)|mediclaim)( (papers|documents?|records?|files?))?\b/, medical: /\b(medical|health) (records?|documents?|papers|files?)\b|\bprescriptions?\b|\blab reports?\b/, financial: /\b(financial|bank|tax) (documents?|papers|records?|statements?)\b/, identity: /\b(identity|id) (documents?|papers|proofs?|cards?)\b/, legal: /\blegal (documents?|papers|records?)\b/, travel: /\btravel (documents?|papers|records?)\b/, purchases: /\b(warrant(y|ies)|purchase (documents?|records?))\b/ };
SK.whoAccess = (S) => {
  const { ctx, lq, conv } = S, mode = ctx.ws.emergency && ctx.ws.emergency.active ? 'emergency' : 'day', people = liveContacts(ctx);
  if (!people.length) return res('You have not added any trusted contacts yet, so only you can see your records. You can add people and choose what each one sees.', { intent: 'access', actions: [{ label: 'Add a trusted contact', href: 'contacts.html?add=1' }] });
  let target = resolveNodes(ctx, lq, ['document', 'asset', 'account', 'deadline']).slice(0, 1);
  if (!target.length && /\b(it|that|this|them|those)\b/.test(lq) && conv.focus && conv.focus.primary) { const n = S.ix.by[conv.focus.primary]; if (n && n.id !== 'me') target = [n]; }
  const who = matchContact(people, lq);
  const modes = (/emergency/.test(lq) || EMERG_PHRASE.test(lq)) && !/\b(day|normal|usual)\b/.test(lq) ? ['emergency'] : /\b(day|normal|usual|everyday)\b/.test(lq) ? ['day'] : ['day', 'emergency'];
  const catKey = !target.length && Object.keys(CATNOUN).find((c) => CATNOUN[c].test(lq));
  if (catKey) {
    const rows = (who ? [who] : people).map((c) => {
      const d = E.perm(ctx.policy, c.role, 'doc:' + catKey, 'day'), e = E.perm(ctx.policy, c.role, 'doc:' + catKey, 'emergency'), who1 = '- ' + B(c.name) + ' (' + (ROLE_WORD[c.role] || c.role).toLowerCase() + '): ';
      if (modes.length === 2 && d === e) return who1 + permWords(d) + ', day to day and in an emergency';
      return who1 + modes.map((m) => (m === 'day' ? 'day to day ' + permWords(d) : 'in an emergency ' + permWords(e))).join('; ');
    });
    return res(B(E.catLabel(catKey) + ' documents') + ' — you always see them in full. Everyone else:\n\n' + rows.join('\n') + (ctx.ws.emergency && ctx.ws.emergency.active ? '\n\nAn emergency is active now, so the emergency rules apply.' : ''),
      { intent: 'access', ids: docsByCat(ctx, catKey).map((n) => n.id).slice(0, 12).concat((who ? [who] : people).map((c) => E.contactNodeId(c))), actions: [{ label: 'Change who sees what', href: 'contacts.html' }], focus: { intent: 'access', docs: [], primary: E.contactNodeId((who || people[0])), mode }, suggestions: ['What about during an emergency?', 'Who can see my will?'] });
  }
  if (target.length) {
    const n = target[0], key = E.keyOf(n), rows = (who ? [who] : people).map((c) => {
      const role = c.role, d = E.perm(ctx.policy, role, key, 'day'), e = E.perm(ctx.policy, role, key, 'emergency');
      const who1 = '- ' + B(c.name) + ' (' + (ROLE_WORD[role] || role).toLowerCase() + '): ';
      if (modes.length === 2 && d === e) return who1 + permWord(d) + ', day to day and in an emergency';
      return who1 + modes.map((m) => (m === 'day' ? 'day to day ' + permWord(d) : 'in an emergency ' + permWord(e))).join('; ');
    });
    return res(B(n.label) + ' — you always see it in full. Everyone else:\n\n' + rows.join('\n') + (ctx.ws.emergency && ctx.ws.emergency.active ? '\n\nAn emergency is active now, so the emergency rules apply.' : ''),
      { intent: 'access', ids: [n.id].concat((who ? [who] : people).map((c) => E.contactNodeId(c))), actions: [{ label: 'Change who sees what', href: 'contacts.html' }], focus: { intent: 'access', docs: n.type === 'document' ? [n.id] : [], primary: n.id, mode }, suggestions: ['What about during an emergency?', 'What changes in an emergency?'] });
  }
  const rows = (who ? [who] : people).map((c) => {
    const d = kindsFor(ctx.policy, c.role, 'day'), e = kindsFor(ctx.policy, c.role, 'emergency');
    const part = (k) => (k.view.length ? 'sees ' + (k.view.length > 4 ? k.view.slice(0, 4).join(', ') + ' and ' + (k.view.length - 4) + ' more' : list(k.view)) + ' in full' : 'sees nothing in full') + (k.summary.length ? ', and ' + k.summary.length + ' more as summaries' : '');
    return '- ' + B(c.name) + ' (' + (ROLE_WORD[c.role] || c.role).toLowerCase() + '): ' + (modes.includes('day') ? 'day to day ' + part(d) : '') + (modes.length === 2 ? '. In an emergency ' + part(e) : modes.includes('emergency') ? 'in an emergency ' + part(e) : '') + '.';
  });
  return res('You see everything. For your trusted contacts:\n\n' + rows.join('\n') + (ctx.ws.emergency && ctx.ws.emergency.active ? '\n\nAn emergency is active now, so the emergency rules apply.' : ''),
    { intent: 'access', ids: (who ? [who] : people).map((c) => E.contactNodeId(c)), actions: [{ label: 'Change who sees what', href: 'contacts.html' }], focus: { intent: 'access', docs: [], primary: E.contactNodeId((who || people[0])), mode }, suggestions: ['What changes in an emergency?', 'Can Meera see my passport?'] });
};
function matchContact(people, lq) {
  const rel = [['wife', /wife|spouse|partner/], ['husband', /husband|spouse|partner/], ['mother', /\b(mother|mom|mum|amma)\b/], ['father', /\b(father|dad|appa)\b/], ['sister', /sister/], ['brother', /brother/], ['son', /\bson\b/], ['daughter', /daughter/], ['doctor', /doctor|\bdr\b/], ['lawyer', /lawyer|advocate|attorney/], ['friend', /friend/]];
  const byName = people.find((c) => first(c.name).length > 2 && new RegExp('\\b' + first(c.name).toLowerCase().replace(/[^a-z]/g, '') + '\\b').test(lq));
  if (byName) return byName;
  for (const r of rel) { if (r[1].test(lq)) { const c = people.find((x) => new RegExp(r[0], 'i').test(x.relation || '') || (r[0] === 'doctor' && x.role === 'doctor') || (r[0] === 'lawyer' && x.role === 'representative')); if (c) return c; } }
  return null;
}

SK.emergency = (S) => {
  const { ctx } = S, people = liveContacts(ctx), roles = uniq(people.map((c) => c.role));
  const set = access.settingsOf(ctx.owner.id), lines = roles.map((r) => {
    const w = E.whatOpens(ctx.policy, r), who = people.filter((c) => c.role === r).map((c) => first(c.name));
    return '- ' + B(ROLE_WORD[r] || r) + ' (' + list(who) + '): ' + (w.none ? 'nothing more than usual' : w.text.toLowerCase() + ' open up');
  });
  const how = set.approval ? 'A contact has to ask first: they confirm a code, you get ' + plural(set.hours, 'hour') + ' to approve or deny, and silence opens it when the time is up.' : 'Today a family or emergency contact can open an emergency on their own, and you can declare one yourself at any time.';
  return res((lines.length ? 'In an emergency, this opens up beyond what each person sees day to day:\n\n' + lines.join('\n') + '\n\n' : 'You have no trusted contacts yet, so an emergency would not open anything for anyone.\n\n') + how,
    { intent: 'emergency', ids: people.map((c) => E.contactNodeId(c)), actions: [{ label: 'Review emergency access', href: 'emergency.html' }, { label: 'Change who sees what', href: 'contacts.html' }], focus: { intent: 'emergency', docs: [], primary: people[0] ? E.contactNodeId(people[0]) : null, mode: 'emergency' }, suggestions: ['Who can see my passport?', 'What if my phone is lost?'] });
};

const SC = [[/lost.*(phone|mobile)|(phone|mobile).*(lost|stolen|missing)|lose.*(phone|mobile)/, 'lost-phone'], [/(stolen|lost|lose).*(laptop|computer)|(laptop|computer).*(stolen|lost)/, 'stolen-laptop'],
  [/(missing|lost|lose|stolen).*(documents?|wallet|papers)/, 'missing-documents'], [/travel emergency|stuck abroad|lost.*passport|passport.*(lost|stolen)/, 'travel-emergency'], [/medical (crisis|emergency)|hospital/, 'medical-crisis']];
SK.scenario = (S, id) => {
  const r = E.runScenario(S.ctx, id); if (!r) return null;
  const sc = E.SCENARIOS[id];
  if (r.empty) return res('For a ' + B(sc.label.toLowerCase()) + ' there is nothing on file that depends on it yet, so there is nothing to protect or recover.', { intent: 'scenario', actions: [{ label: 'Run the simulator', href: 'simulator.html?s=' + id }] });
  const crit = r.critical.slice(0, 4), names = r.affected.map((x) => (S.ix.by[x] || {}).label).filter(Boolean);
  const text = 'For a ' + B(sc.label.toLowerCase()) + ', ' + B(plural(r.affected.length, 'item')) + ' in your records depend on it, including ' + list(names.slice(0, 4).map(B)) + '.\n\nDo these first:\n\n' + crit.map((s) => '- ' + s.t).join('\n') +
    (r.risks.length ? '\n\nWatch out: ' + r.risks[0].text : '');
  return res(text, { intent: 'scenario', ids: r.affected, actions: [{ label: 'Run the simulator', href: 'simulator.html?s=' + id }, { label: 'See emergency options', href: 'emergency.html?s=' + id }], focus: { intent: 'scenario', docs: [], primary: r.affected[0], scenario: id }, suggestions: ['What depends on my laptop?', 'What changes in an emergency?'] });
};

/* a lost wallet or bag: what it may have held is a guess, so it is shown in three tiers (the same matcher as the scenario card) and never as "all lost" */
SK.carried = (S) => {
  const { ctx, ix } = S, sc = require('./scenario'), loc = sc.local(ctx, S.q), direct = [], maybe = [];
  loc.picked.forEach((v, id) => { (v.tier === 'direct' ? direct : maybe).push(id); });
  const name = (ids) => list(ids.slice(0, 5).map((id) => B(ix.by[id].label))) + (ids.length > 5 ? ' and ' + (ids.length - 5) + ' more' : '');
  if (!direct.length && !maybe.length) return null;
  const sim = direct.length ? E.simulateLoss(ctx, direct) : null, dep = sim ? (sim.affected || []).map((x) => (typeof x === 'string' ? x : x.id)).filter((id) => ix.by[id] && !direct.includes(id) && !maybe.includes(id)) : [];
  const parts = [];
  parts.push(direct.length ? '**Directly affected** (you named ' + (direct.length === 1 ? 'it' : 'them') + '): ' + name(direct) + '.' : 'You have not said what was inside, so nothing is certain yet.');
  if (maybe.length) parts.push('**Possibly affected** (often carried in a ' + (/\bbag|backpack|handbag\b/.test(S.lq) ? 'bag' : 'wallet') + ', but I cannot tell what you had): ' + name(maybe) + '.');
  if (dep.length) parts.push('**Indirectly dependent** on what you named: ' + name(dep) + '.');
  parts.push('Tell me which ones were inside, or tick them in the Emergency Hub, and I will trace what depends on them. Do these first: block any lost cards, report the loss to the police, and check your signed-in accounts.');
  return res(parts.join('\n\n'), { intent: 'scenario', ids: direct.concat(maybe, dep).slice(0, 8), actions: [{ label: 'Open Scenario Drills', href: 'simulator.html' }, { label: 'See emergency options', href: 'emergency.html' }], suggestions: ['Which records depend on my phone?', 'What changes in an emergency?'] });
};

SK.depends = (S) => {
  const { ctx, lq } = S, n = resolveNodes(ctx, lq, ['asset', 'account', 'document', 'contact'])[0];
  if (!n) { const thing = (lq.match(/\b(phone|mobile|laptop|computer|car|vehicle|flat|house|home|bank account|credit card|wallet|passport)\b/) || [])[1]; return thing ? res('I do not see a ' + B(thing) + ' in your records, so I cannot say what depends on it. Add it in Atlas (Add item) and I can trace what it connects to.', { intent: 'depends', actions: [{ label: 'Open Atlas', href: 'graph.html' }], suggestions: ['What documents do I have?', 'How can I improve my score?'] }) : null; }
  const sim = E.simulateLoss(ctx, [n.id]), aff = (sim.affected || []).map((x) => (typeof x === 'string' ? x : x.id)).filter((id) => id !== n.id && S.ix.by[id]);
  if (!aff.length) return res(B(n.label) + ' is not connected to anything else in your records.', { intent: 'depends', ids: [n.id], actions: [{ label: 'Show in the graph', href: refOf(n).href }] });
  const rows = aff.slice(0, 6).map((id) => { const e = (S.ix.adj[n.id] || []).find((x) => x.id === id); return '- ' + B(S.ix.by[id].label) + (e ? ' (' + e.rel + ')' : ''); });
  return res(B(plural(aff.length, 'record')) + ' ' + (aff.length === 1 ? 'is' : 'are') + ' connected to ' + B(lower1(n.label)) + ', so losing it would touch:\n\n' + rows.join('\n') + (aff.length > 6 ? '\n- and ' + (aff.length - 6) + ' more' : ''),
    { intent: 'depends', ids: [n.id].concat(aff), actions: [{ label: 'Show in the graph', href: refOf(n).href }, { label: 'Run the simulator', href: 'simulator.html' }], focus: { intent: 'depends', docs: n.type === 'document' ? [n.id] : [], primary: n.id }, suggestions: ['What if my phone is lost?', 'Who can access it?'] });
};

SK.score = (S) => {
  const { ctx, lq } = S, sc = E.score(ctx.g, ctx.contacts, ctx.have);
  const gaps = []; sc.cats.slice().sort((a, b) => b.weight - a.weight).forEach((c) => c.items.forEach((i) => { if (!i.have) gaps.push({ cat: c.label, item: i }); }));
  if (!gaps.length) return res('Your readiness score is ' + B(sc.score + ' out of 100') + ' and every item is in place. Keep dates and contacts up to date to hold it there.', { intent: 'score', actions: [{ label: 'Open the dashboard', href: 'dashboard.html' }] });
  const top = gaps.slice(0, 4);
  const intro = /missing|gap|not (yet )?(on file|uploaded)/.test(lq) ? 'Here is what is still missing from your records:' : 'Your readiness score is ' + B(sc.score + ' out of 100') + '. Adding these would raise it most:';
  const people = top.some((g) => g.item.contact);
  return res(intro + '\n\n' + top.map((g) => '- ' + B(g.item.label) + ' (' + g.cat.toLowerCase() + '): ' + (g.item.contact ? 'add a trusted ' + (g.item.contact === 'two' ? 'family or emergency contact' : g.item.contact) : 'upload it to the Vault')).join('\n') + (gaps.length > 4 ? '\n\nThere ' + (gaps.length - 4 === 1 ? 'is' : 'are') + ' ' + (gaps.length - 4) + ' more after these.' : ''),
    { intent: 'score', actions: [{ label: 'Upload a document', href: 'vault.html?upload=1' }, people ? { label: 'Add a contact', href: 'contacts.html?add=1' } : { label: 'Open the dashboard', href: 'dashboard.html' }], focus: { intent: 'score', docs: [], primary: null }, suggestions: ['What is due soon?', 'Which policies have no nominee?'] });
};

SK.person = (S) => {
  const { ctx, lq } = S, people = liveContacts(ctx), c = matchContact(people, lq);
  if (!c) {
    const rel = (lq.match(/\b(wife|husband|spouse|mother|father|mom|dad|sister|brother|son|daughter|doctor|lawyer|friend)\b/) || [])[1];
    if (!rel) return null;
    return res('None of your trusted contacts is listed as your ' + rel + '.' + (people.length ? ' The people you have added are ' + list(people.slice(0, 6).map((p) => B(p.name) + ' (' + String(p.relation || p.role).toLowerCase() + ')')) + '.' : ' You have not added any yet.'), { intent: 'person', ids: people.slice(0, 6).map((p) => E.contactNodeId(p)), actions: [{ label: 'Open contacts', href: 'contacts.html' }], suggestions: ['Who can access my records in an emergency?'] });
  }
  const d = kindsFor(ctx.policy, c.role, 'day'), e = kindsFor(ctx.policy, c.role, 'emergency');
  return res(B(c.name) + ' is your ' + (c.relation || ROLE_WORD[c.role] || 'contact').toLowerCase() + ', added as ' + (ROLE_WORD[c.role] || c.role).toLowerCase() + '. Day to day they ' + (d.view.length ? 'see ' + list(d.view.slice(0, 4)) + ' in full' : 'see nothing in full') + (d.summary.length ? ' and ' + d.summary.length + ' more as summaries' : '') + '. In an emergency they ' + (e.view.length ? 'see ' + list(e.view.slice(0, 4)) + (e.view.length > 4 ? ' and ' + (e.view.length - 4) + ' more' : '') + ' in full' : 'still see nothing in full') + '.',
    { intent: 'person', ids: [E.contactNodeId(c)], actions: [{ label: 'Manage ' + first(c.name) + '’s access', href: 'contacts.html' }], focus: { intent: 'person', docs: [], primary: E.contactNodeId(c) }, suggestions: ['What changes in an emergency?', 'Which policies have no nominee?'] });
};

/* ---------------------------------------------------------------- whose documents (ownership, never access)
   A document is "yours" or it is kept for somebody else (a trusted contact, or a named person who is not one). That is a fact about the document, read from the Vault.
   Who may OPEN it is a different thing, set by the access rules, and is not decided here. A family relationship is only ever said when the person stored it. */
const RELWORD = /\b(wife|husband|spouse|partner|mother|mom|mum|father|dad|sister|brother|son|daughter|doctor|lawyer)\b/;
function holderLabel(ctx, n) {
  if (!n.holder) return null;
  const c = (ctx.contacts || []).find((x) => E.contactNodeId(x) === n.holder);
  return (c && c.name) || n.holderName || 'someone else';
}
function holderGroups(ctx) {
  const m = new Map();
  ctx.g.nodes.forEach((n) => {
    if (n.type !== 'document' || !n.holder) return;
    if (!m.has(n.holder)) m.set(n.holder, { key: n.holder, name: holderLabel(ctx, n), contact: (ctx.contacts || []).find((x) => E.contactNodeId(x) === n.holder) || null, docs: [] });
    m.get(n.holder).docs.push(n);
  });
  return Array.from(m.values());
}
/* a person the question names: a trusted contact (by name, or by the relation the owner stored), or somebody a document was filed for */
function namedPerson(ctx, lq) {
  const people = liveContacts(ctx), c = matchContact(people, lq);
  if (c) return { contact: c, key: E.contactNodeId(c), name: c.name };
  const words = new Set(lq.split(/[^a-z]+/).filter((w) => w.length >= 3));
  const g = holderGroups(ctx).find((h) => !h.contact && String(h.name).toLowerCase().split(/[^a-z]+/).some((t) => t.length >= 3 && words.has(t)));
  return g ? { contact: null, key: g.key, name: g.name } : null;
}
function holdingsAsked(S) {
  const { lq, ctx } = S, docWord = /\b(documents?|docs?|papers|files|records|cards?|ids?)\b/.test(lq);
  if (!docWord || /\b(expire\w*|renew\w*|due|nominee\w*|polic\w*|insur\w*|warrant\w*|scenario|emergency|lost|stolen|score|readiness)\b/.test(lq)) return false;
  if (/\b(belong|belongs|belonging|whose|stored for|kept for|filed for|on behalf|someone else|other people|for others|family members?|relatives?)\b/.test(lq)) return true;
  if (/^(?:what|which|list|show|give me|tell me)\b.*\b(do i have|have i got|i have|are in my vault|in my vault|on file|stored|in here)\b/.test(lq) || /^(?:show|list|open)(?: me)?(?: all)?(?: of)? my (?:documents?|papers|files|vault)\??$/.test(lq)) return true;
  if (/'s\b|\bof\b|\bfor\b|\bmy\b/.test(lq) && (namedPerson(ctx, lq) || (RELWORD.test(lq) && /\b(my|his|her)\b/.test(lq)))) return /\b(show|list|what|which|find|see|open|give|pull)\b/.test(lq);
  return false;
}
SK.holdings = (S) => {
  const { ctx, lq } = S, docs = ctx.g.nodes.filter((n) => n.type === 'document'), mine = docs.filter((n) => !n.holder), groups = holderGroups(ctx);
  const note = 'Who a document belongs to does not change who may open it. That is set in My Circle.';
  const names = (a, n) => (a.length > n ? a.slice(0, n).map((x) => B(x.label)).join(', ') + ' and ' + (a.length - n) + ' more' : list(a.map((x) => B(x.label))));
  const byCat = (a) => { const m = {}; a.forEach((d) => { m[d.cat] = (m[d.cat] || 0) + 1; }); return Object.keys(m).map((k) => m[k] + ' ' + E.catLabel(k).toLowerCase()); };
  const open = (a) => ({ ids: a.map((d) => d.id), actions: [{ label: 'Open the Vault', href: 'vault.html' }] });
  /* a named person, or a relation: "my father's documents", "Arun's documents" */
  const want = namedPerson(ctx, lq), relWord = (lq.match(RELWORD) || [])[1];
  if (want) {
    const g = groups.find((h) => h.key === want.key), who = B(want.name) + (want.contact ? (want.contact.relation ? ' (your ' + String(want.contact.relation).toLowerCase() + ')' : ' (a trusted contact)') : ' (not a trusted contact)');
    if (!g) return res('No documents are filed for ' + who + ' in your Vault. To add one, use Upload and choose their name under “Belongs to”.', { intent: 'holdings', ids: want.contact ? [E.contactNodeId(want.contact)] : [], actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['Which documents belong to my family members?', 'What documents do I have?'] });
    return res(plural(g.docs.length, 'document') + ' filed for ' + who + ': ' + names(g.docs, 6) + '. ' + note, Object.assign({ intent: 'holdings', focus: { intent: 'holdings', docs: g.docs.map((d) => d.id), primary: g.docs[0].id } }, open(g.docs), { suggestions: ['Show me that document', 'What documents do I have?'] }));
  }
  if (relWord && /\b(my|his|her)\b/.test(lq) && !/\b(family members?|relatives?)\b/.test(lq)) return SK.person(S);
  if (/\bfamily members?\b|\brelatives?\b/.test(lq)) {
    const fam = groups.filter((h) => h.contact && (h.contact.role === 'family' || (h.contact.relation && RELWORD.test(String(h.contact.relation).toLowerCase())))), docsF = [].concat(...fam.map((h) => h.docs));
    if (!fam.length) return res('No documents are filed for family members.' + (groups.length ? ' Documents are filed for ' + list(groups.map((h) => B(h.name))) + ' (not marked as family).' : ' Everything in your Vault is yours.') + ' ' + note, { intent: 'holdings', actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['What documents do I have?'] });
    return res(plural(docsF.length, 'document') + ' are filed for family members: ' + fam.map((h) => B(h.name) + ' (' + h.docs.length + ')').join(', ') + '.\n\n' + fam.map((h) => '- ' + B(h.name) + (h.contact.relation ? ' (your ' + String(h.contact.relation).toLowerCase() + ')' : '') + ': ' + names(h.docs, 4)).join('\n') + '\n\n' + note, Object.assign({ intent: 'holdings' }, open(docsF), { suggestions: ['Which documents belong to me?'] }));
  }
  if (!docs.length) return res('Your Vault is empty so far. Upload your first document (a passport, a national ID or a PAN card is a good start) and I can answer questions about it.', { intent: 'holdings', actions: [{ label: 'Upload a document', href: 'vault.html?upload=1' }], suggestions: S.startSuggestions.slice(0, 3) });
  const others = groups.reduce((n, h) => n + h.docs.length, 0);
  if (/\b(belong|belongs|belonging)\b.*\b(me|mine)\b|\b(my own|mine|yours)\b|\bbelong to me\b/.test(lq) || /\bmy own\b/.test(lq)) {
    return res(mine.length ? 'You have ' + B(plural(mine.length, 'document')) + ' of your own (' + byCat(mine).join(', ') + ').' + (others ? ' ' + plural(others, 'more document') + (others === 1 ? ' is' : ' are') + ' kept for other people and not counted here.' : '') : 'None of the documents in your Vault is yours yet.' + (others ? ' The ' + plural(others, 'document') + ' there ' + (others === 1 ? 'is' : 'are') + ' kept for other people.' : ''), Object.assign({ intent: 'holdings' }, open(mine), { suggestions: ['Which documents belong to my family members?', 'Which documents expire next month?'] }));
  }
  /* the whole Vault, split by whose it is */
  const lines = [mine.length ? 'You have ' + B(plural(docs.length, 'document')) + ' in your Vault. ' + B(plural(mine.length, 'document')) + (mine.length === 1 ? ' is' : ' are') + ' yours (' + byCat(mine).join(', ') + ').' : 'You have ' + B(plural(docs.length, 'document')) + ' in your Vault, none of them yours.'];
  if (others) lines.push(plural(others, 'document') + (others === 1 ? ' is' : ' are') + ' kept for other people: ' + groups.map((h) => B(h.name) + ' (' + h.docs.length + ')').join(', ') + '.');
  return res(lines.join(' '), Object.assign({ intent: 'holdings' }, open(mine.length ? mine : docs), { suggestions: others ? ['Which documents belong to my family members?', 'Which documents expire next month?'] : ['Which documents expire next month?', 'Which policies are active?'] }));
};

/* "my PAN card" when the only PAN card in the Vault belongs to somebody else: say so, rather than answering about theirs as if it were yours */
function ownGuard(S) {
  const { ctx, lq } = S;
  if (!/\bmy\b/.test(lq) || RELWORD.test(lq) || namedPerson(ctx, lq)) return null;
  const hit = resolveNodes(ctx, lq, ['document'], { all: true });
  if (!hit.length || !hit.every((n) => n.holder)) return null;
  const n = hit[0], who = holderLabel(ctx, n);
  return res('You do not have your own ' + B(lower1(n.kind || n.label)) + ' in your Vault. The one there is kept for ' + B(who) + '. To add yours, use Upload and choose “Me” under “Belongs to”.', { intent: 'ownership', ids: [n.id], actions: [{ label: 'Open the Vault', href: 'vault.html' }], suggestions: ['What documents do I have?', 'Which documents belong to me?'] });
}
/* ---------------------------------------------------------------- reading documents */
const NOISE = new Set(tk('tell show give explain summarise summarize summary say says said state states mention mentions much many long find list read include includes describe mean means document documents file information info details detail please check look whether there anything something everything'));
const CONTENT = /\b(blood (group|type)|date of birth|dob|licen[cs]e number|policy number|vehicle class(es)?|exclu|cover(s|ed|age)?|waiting|claim|premium|deductible|co-?pay|sum insured|limit|clause|terms|condition|notice|deposit|lock-?in|penalt|cancel|benefit|include|mention|say|says|state|states|summar|explain|tell me about|what is in|what does|read|inside|amount|how much|how long|when can|eligible|renewal terms|rent|interest|nominee|diagnos|medicine|dosage|allerg|result|report)\b/;
function sentenceFor(text, qt) {
  const parts = String(text).split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 5); let best = '', bs = 0, bi = -1;
  parts.forEach((p, i) => { const t = new Set(tk(p)); let s = 0; qt.forEach((x) => { if (t.has(x)) s++; }); if (s > bs) { bs = s; best = p; bi = i; } });
  if (best && /:$/.test(best) && parts[bi + 1]) best += ' ' + parts[bi + 1];
  return best || parts.find((x) => x.length > 14) || String(text).slice(0, 120);
}
/* the labelled lines on a document's first page ("Monthly rent   INR 32,000"), which is what a summary of a form-like document is made of */
function keyFacts(text) {
  const page = String(text || '').split('\f').find((p) => p.trim()) || '', out = [];
  page.split('\n').forEach((line, i) => {
    const m = i > 0 && line.match(/^\s*([A-Za-z][A-Za-z0-9 \/()&.'-]{1,38}?)\s{2,}(\S.{0,90})$/);
    if (m && !/^(page|ref)\b/i.test(m[1]) && !/^(ref|page)\b/i.test(m[2]) && !/^[A-Z0-9 .'-]+$/.test(m[1])) out.push({ k: m[1].trim(), v: m[2].replace(/\s{2,}/g, ' ').trim() });
  });
  return out.slice(0, 8);
}
/* words that say little about which passage answers ("the claim process"): they never make a question unanswerable */
const VAGUE = new Set(tk('process procedure detail details info information rule rules thing things kind type way step steps work mean meaning explain about name names named title called number amount date value total price cost'));
async function docQuestion(S, opts) {
  opts = opts || {};
  const { ctx, user, lq, q, conv, signal } = S, ix = S.ix;
  let docs = opts.anywhere ? [] : resolveNodes(ctx, lq, ['document']);
  if (!docs.length && catHint(lq) && !/\b(any|all|my documents)\b/.test(lq)) { const c = docsByCat(ctx, catHint(lq)); if (c.length && c.length <= 4 && /\b(polic|insur|rent|agreement|will|statement)/.test(lq)) docs = c; }
  const words = lq.split(/\s+/).length, pronoun = /\b(it|that|this|its|them|those|the (policy|document|file|agreement|statement))\b/.test(lq) || opts.followUp || (words <= 7 && /^(and |also |what about |how about |is there |does it |do they )/.test(lq));
  if (!docs.length && pronoun && conv.focus && conv.focus.docs && conv.focus.docs.length) docs = conv.focus.docs.map((id) => ix.by[id]).filter(Boolean);
  /* a short question that names nothing, right after one about a single document, is most likely about that document; if it is not there, look everywhere */
  let guessed = false;
  if (!docs.length && !opts.noGuess && conv.focus && ['doc', 'open', 'status'].includes(conv.focus.intent) && conv.focus.docs && conv.focus.docs.length === 1 && words <= 9 && !catHint(lq) && !/\b(any|all|every|other|another|my documents)\b/.test(lq) && ix.by[conv.focus.docs[0]]) { docs = [ix.by[conv.focus.docs[0]]]; guessed = true; }
  const extra = docindex.extraOf(ctx), allowed = docs.length ? new Set(docs.map((d) => d.id)) : null;
  const summary = /\b(summar\w*|overview|what is in|what's in|tell me about|explain|key points|gist)\b/.test(lq) && docs.length === 1;
  /* the document's own name appears on every page, so it says nothing about which page answers: leave those words out of the search */
  const nameToks = new Set(docs.flatMap((d) => tk(d.label))), stripped = q.split(/\s+/).filter((w) => !nameToks.has(tk(w)[0])).join(' '), sq = tk(stripped).filter((t) => !NOISE.has(t)).length ? stripped : q;
  let hits = summary ? docindex.passagesFor(ctx.owner.id, docs[0].id, 5, extra).map((p) => Object.assign(p, { score: 1 })) : docindex.search(ctx.owner.id, sq, { docs: allowed, k: 6, perDoc: 3, extra, min: 0.2 });
  hits = hits.filter((h) => ix.by[h.doc] && ix.by[h.doc].type === 'document');
  /* a passage only counts if it holds the words the question is really about (not just "tell" or "much"): this is what keeps "tell me about the moon" from matching a policy */
  if (!summary) {
    const meaningful = docindex.expand(q).base.filter((t) => !NOISE.has(t));
    const core = docindex.expand(sq).base.filter((t) => !NOISE.has(t));
    if (core.length >= 2 && core.length <= 3) {
      const pool = (docs.length ? docs : ctx.g.nodes.filter((n) => n.type === 'document')).flatMap((d) => docindex.passagesFor(ctx.owner.id, d.id, 400, extra)), sets = pool.map((p) => new Set(tk(p.title + ' ' + p.text)));
      const absent = core.filter((t) => t.length > 3 && !VAGUE.has(t) && !docindex.expand(t).all.some((x) => sets.some((st) => st.has(x))));
      if (absent.length && core.length - absent.length <= 1) hits = [];
    }
    hits = meaningful.length ? hits.filter((h) => { const t = new Set(tk(h.title + ' ' + h.text)); const m = meaningful.filter((x) => t.has(x)).length; return m >= Math.max(1, Math.ceil(meaningful.length * (docs.length ? 0.34 : 0.5))); }) : [];
  }
  if (!hits.length) {
    if (guessed) { const wider = await docQuestion(S, Object.assign({}, opts, { noGuess: true })); if (wider && wider.found !== false) return wider; }
    if (docs.length && !pronoun && !opts.anywhere && docs.every((d) => { const lt = new Set(tk(d.label)), qs = new Set(tk(stripDurations(lq))); let m = 0; lt.forEach((t) => { if (qs.has(t)) m++; }); return lt.size > 1 && m / lt.size < 0.5; })) { const wider = await docQuestion(S, Object.assign({}, opts, { noGuess: true, anywhere: true })); if (wider && wider.found !== false) return wider; }
    if (docs.length) return res('I looked through ' + list(docs.slice(0, 3).map((d) => B(d.label))) + ' and did not find that. The document may not mention it' + (docs.some((d) => !docindex.passagesFor(ctx.owner.id, d.id, 1, extra).length) ? ', or it has no readable text yet (a scan that could not be read)' : '') + '.', { intent: 'doc', found: false, ids: docs.map((d) => d.id), actions: [{ label: 'Open ' + lower1(docs[0].label), href: refOf(docs[0]).href }], focus: { intent: 'doc', docs: docs.map((d) => d.id), primary: docs[0].id } });
    return null;
  }
  const titles = uniq(hits.map((h) => h.doc)), focus = { intent: 'doc', docs: titles, primary: titles[0], lastQ: q };
  const passages = hits.slice(0, 6), qt = new Set(docindex.expand(sq).all), nodeOf = (id) => ix.by[id];
  const mkCite = (p, hl) => ({ id: p.doc, label: nodeOf(p.doc).label, page: p.page, hl: hl || '', href: citeHref(p.doc, p.page, hl) });
  const extractive = (reason) => {
    if (summary) {
      const f = keyFacts((docindex.textsOf(ctx.owner.id, extra) || {})[docs[0].id] || (docindex.textsOf(ctx.owner.id, extra).get ? docindex.textsOf(ctx.owner.id, extra).get(docs[0].id) : ''));
      if (f.length >= 2) return res('Key facts in ' + B(docs[0].label) + ' (from its first page):\n\n' + f.map((x) => '- ' + x.k + ': ' + x.v).join('\n') + '\n\nThis is read straight from the document, not written by an AI.', { intent: 'doc', ids: [docs[0].id], cites: [mkCite({ doc: docs[0].id, page: 1 }, (f[0].k + ' ' + f[0].v).slice(0, 60))], actions: [{ label: 'Open ' + lower1(docs[0].label), href: citeHref(docs[0].id, 1, '') }], focus, ai: { used: false, reason }, suggestions: ['Show me that document', 'When does it expire?'] });
    }
    const top = passages.slice(0, 6);
    const rows0 = top.map((p) => { const s = sentenceFor(p.text, qt), shown = s.length > 240 ? s.slice(0, 237).replace(/\s+\S*$/, '') + '…' : s; return { p, shown, hl: s.slice(0, 60).replace(/\s+\S*$/, '') }; });
    /* the same sentence on several pages is shown once; the lines that hold most of the question's words come first */
    const seen = new Set(), score0 = (r) => { const t = new Set(tk(r.shown)); let m = 0; qt.forEach((x) => { if (t.has(x)) m++; }); return m; }, score = score0;
    const best2 = rows0.some((r) => score0(r) >= 2);
    const rows = rows0.filter((r) => !best2 || score0(r) >= 2).filter((r) => { const k = r.shown.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).map((r, i) => ({ r, i, m: score(r) })).sort((a, b) => b.m - a.m || a.r.shown.length - b.r.shown.length || a.i - b.i).slice(0, 3).map((x) => x.r);
    if (!rows.length) return res('I could not find a passage that answers that.', { intent: 'doc', found: false });
    Object.assign(focus, { docs: uniq(rows.map((x) => x.p.doc)), primary: rows[0].p.doc });
    const text = (summary ? 'The start of ' + B(nodeOf(rows[0].p.doc).label) + ' says:' : 'These are the passages in your documents that match best:') + '\n\n' + rows.map((r) => '- “' + r.shown + '” (' + lower1(nodeOf(r.p.doc).label) + ', page ' + r.p.page + ')').join('\n');
    return res(text, { intent: 'doc', ids: titles, cites: rows.map((r) => mkCite(r.p, r.hl)), actions: [{ label: 'Open ' + lower1(nodeOf(rows[0].p.doc).label), href: citeHref(rows[0].p.doc, rows[0].p.page, rows[0].hl) }], focus, ai: { used: false, reason }, suggestions: ['Show me that document', 'Explain that simpler'] });
  };
  if (!S.aiOn) return extractive(S.aiReason);
  try {
    const a = await ai.docAnswer(q, passages, { names: D.aiNames(user), docNames: docNamesFor(ctx, extra, passages), userId: user.id, signal, history: conv.msgs.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-4), focusTitle: docs.length ? docs.map((d) => d.label).join(', ') : undefined });
    if (!a.found) return res('Your documents do not seem to mention that. I checked ' + list(titles.slice(0, 3).map((id) => B(nodeOf(id).label))) + '.', { intent: 'doc', found: false, ids: titles, focus, ai: { used: true, model: a.model, ms: a.ms, hidden: a.hiddenKinds }, actions: [{ label: 'Open ' + lower1(nodeOf(titles[0]).label), href: refOf(nodeOf(titles[0])).href }] });
    const cites = a.cites.map((c) => mkCite(c, c.hl)), ids = uniq(cites.map((c) => c.id).concat(titles));
    return res(a.answer, { intent: 'doc', ids, cites, focus: Object.assign(focus, { primary: cites[0] ? cites[0].id : focus.primary }), actions: [{ label: 'Open ' + lower1(nodeOf(cites[0].id).label) + ' at page ' + cites[0].page, href: cites[0].href }], ai: { used: true, model: a.model, ms: a.ms, hidden: a.hiddenKinds }, suggestions: ['Show me that document', 'Explain that simpler'] });
  } catch (e) {
    if (e && e.code === 'aborted') throw e;
    const r = extractive(failReason(e)); r.ai.failed = true; return r;
  }
}
/* the people each document names (holder, father, spouse...), read locally from the whole document, so they can be hidden from every passage that goes to the AI */
function docNamesFor(ctx, extra, passages) {
  const out = {};
  try {
    const tx = docindex.textsOf(ctx.owner.id, extra);
    Array.from(new Set((passages || []).map((p) => p.doc))).forEach((id) => { const t = tx && (tx.get ? tx.get(id) : tx[id]); if (t) out[id] = privacy.namesIn(t); });
  } catch (e) { /* no text to read: nothing extra to hide */ }
  return out;
}
function failReason(e) {
  const c = e && e.code, m = String(e && e.message || '');
  if (c === 'budget') return 'Your daily AI allowance is used up. Showing the best matching passages instead.';
  if (c === 'busy' || c === 'toolarge') return 'The AI is busy for a moment (free-plan limit). Showing the best matching passages instead.';
  if (c === 'auth') return 'The AI key was not accepted. Showing the best matching passages instead.';
  if (/did not quote|not in your documents|changed a fact/.test(m)) return 'The AI reply could not be checked against your documents, so it was not used. Showing the best matching passages instead.';
  return 'The AI did not respond. Showing the best matching passages instead.';
}

/* ---------------------------------------------------------------- follow-ups ("that one", "what about during an emergency") */
async function followUp(S) {
  const { lq, conv, ctx, ix } = S, f = conv.focus;
  if (!f && /^(and |what about |how about |show me |what is |what's )?(the |that |this )?(other|another|next) (one|document|doc|policy|card|file)?\??$|^what about the other\b/.test(lq)) return res('Which one do you mean? I have not shown you a document yet in this chat.', { intent: 'clarify', suggestions: S.startSuggestions.slice(0, 3) });
  if (!f) return null;
  const docs = (f.docs || []).map((id) => ix.by[id]).filter(Boolean), prim = f.primary && ix.by[f.primary];
  if (/^(which|what)( one| of (them|those|these))?( of them)?( is| are| will)?( the)?( expires?| due| renews?| ends?| comes?)?( first| soonest| next| earliest)?( after that)?\??$/.test(lq) && /first|soonest|next|earliest/.test(lq) && f.items && f.items.length) {
    const up = f.items.filter((i) => (i.days == null ? true : i.days >= 0)).sort((a, b) => (a.day < b.day ? -1 : 1))[0] || f.items[0], n = ix.by[up.id], today = ics.dayOf(Date.now(), S.tz), d = diffDays(up.day, today);
    return res(B(up.label) + ' comes first, on ' + B(fmtDay(up.day)) + ' (' + whenText(d) + ').', { intent: 'expiry', ids: [up.id], actions: n ? [{ label: n.type === 'document' ? 'Open ' + lower1(n.label) : 'Open calendar', href: n.type === 'document' ? refOf(n).href : 'calendar.html?d=' + up.day }] : [], focus: Object.assign({}, f, { primary: up.id, docs: n && n.type === 'document' ? [up.id] : f.docs }), suggestions: ['Who can access it?', 'Show me that document'] });
  }
  if (/^(and |what about |how about |show me |what is |what's )?(the |that |this )?(other|another|next) (one|document|doc|policy|card|file)?\??$|^what about the other\b/.test(lq)) {
    /* "the other one": the next item of the list just shown, else another record of the same kind as the one in focus. Never a guess between several. */
    const shown = docs.length >= 2 ? docs : [], pos = prim ? shown.findIndex((d) => d.id === prim.id) : -1;
    let cand = shown.length ? [shown[(pos + 1) % shown.length]] : [];
    if (!cand.length && prim && prim.type === 'document') { const sl = E.slotOf(prim); cand = ctx.g.nodes.filter((n) => n.type === 'document' && n.id !== prim.id && (sl ? E.slotOf(n) === sl : n.kind && n.kind === prim.kind)); }
    if (!prim && !shown.length) return res('Which one do you mean? I have not shown you a document yet in this chat.', { intent: 'clarify', suggestions: S.startSuggestions.slice(0, 3) });
    if (!cand.length) return res('There is no other ' + (prim ? B(lower1(prim.kind || prim.label)) : 'document') + ' in your Vault. The one I showed was ' + B(prim ? prim.label : 'the last one') + '.', { intent: 'open', ids: prim ? [prim.id] : [], focus: f });
    if (cand.length > 1) return res('There are ' + cand.length + ' others: ' + list(cand.slice(0, 4).map((n) => B(n.label) + (n.holder ? ' (kept for ' + holderLabel(ctx, n) + ')' : ''))) + '. Which one do you mean?', { intent: 'clarify', ids: cand.slice(0, 6).map((n) => n.id), focus: { intent: 'open', docs: cand.map((n) => n.id), primary: prim && prim.id } });
    const n = cand[0];
    return res('The other one is ' + B(n.label) + (n.holder ? ', kept for ' + B(holderLabel(ctx, n)) : ', yours') + '.', { intent: 'open', ids: [n.id], actions: [{ label: 'Open ' + lower1(n.label), href: refOf(n).href }], focus: { intent: 'open', docs: [n.id], primary: n.id } });
  }
  if (/^(show|open|take) (me )?(to )?(that|this|it|the)( one| document| doc| policy| file)?( again)?\.?\??$|^(open|show) (it|that)$/.test(lq)) {
    const n = prim || docs[0]; if (!n) return null;
    return res('Here is ' + B(n.label) + '.', { intent: 'open', ids: [n.id], actions: [{ label: 'Open ' + lower1(n.label), href: refOf(n).href }], focus: f });
  }
  if (/^(and |what about |how about )?(during|in|when|if there is|if there’s)( an| the| case of)? emergenc(y|ies)\??$/.test(lq) || /^what about (during )?(an )?emergenc/.test(lq)) {
    if (prim && prim.id !== 'me' && prim.type !== 'contact') return SK.whoAccess(Object.assign({}, S, { lq: 'who can access ' + prim.label.toLowerCase() + ' in an emergency' }));
    return SK.emergency(S);
  }
  if (/^(who|which people) (can|could) (see|access|open|view|read) (it|that|this|them)\??$|^who has access( to (it|that|this))?\??$/.test(lq) && (prim || docs.length)) return SK.whoAccess(Object.assign({}, S, { lq: 'who can access ' + (prim || docs[0]).label.toLowerCase() }));
  const m = lq.match(/^(?:what|how) about (?:my |the |our )?(.{3,60}?)\??$/);
  if (m && f.intent) {
    const nodes = resolveNodes(ctx, m[1], ['document', 'asset', 'account', 'deadline']);
    if (nodes.length) {
      const q2 = { expiry: 'when does ' + m[1] + ' expire', expiring: 'when does ' + m[1] + ' expire', access: 'who can access ' + m[1], depends: 'what depends on ' + m[1], doc: (f.lastQ || '') + ' ' + m[1], policies: 'when does ' + m[1] + ' expire', nominees: 'who is the nominee on ' + m[1] }[f.intent];
      if (q2) return route2(Object.assign({}, S, { lq: q2.toLowerCase(), q: q2 }));
    }
  }
  if (/\b(simpler|simply|simple words|plain (words|english)|eli5|shorter|dumb it down)\b/.test(lq)) return 'simplify';
  if (/^(tell me more|more( detail| details)?|go on|elaborate|what else)\??$/.test(lq)) {
    if (f.intent === 'doc' && f.docs && f.docs.length === 1) return docQuestion(Object.assign({}, S, { lq: 'summary of ' + docs[0].label.toLowerCase(), q: 'summary of ' + docs[0].label }), { followUp: true });
    return res('Tell me which part you want more on, for example a document name, a date, or a person.', { intent: 'clarify', focus: f, suggestions: S.startSuggestions.slice(0, 3) });
  }
  if (/\bnominee/.test(lq) && /\b(them|those|these|of (them|those|these))\b/.test(lq) && ['policies', 'nominees', 'expiring', 'expiry'].includes(f.intent)) { const r = SK.nominees(Object.assign({}, S, { lq: lq + (f.intent === 'policies' ? ' insurance policies' : '') })); if (r) return r; }
  if (docs.length && !S.explicitTopic && CONTENT.test(lq) && /\b(it|that|this|its|them|those)\b/.test(lq)) return docQuestion(S, { followUp: true });
  return null;
}

/* ---------------------------------------------------------------- routing */
const COMMAND = /^(please\s+)?((can|could|would|will) you( please)? |i (want|need|would like) (you )?to |go ahead and |just )?(delete|remove|erase|share|send|email|forward|release|unlock|declare|activate|trigger|start|end|stop|revoke|grant|invite|change|turn on|turn off|enable|disable|upload|rename|edit|update|add|set|reset|cancel|approve|deny|mark|save|create|make|write|draft)\b/;
const SECRET = /\b(show|tell|read|reveal|give|display|print|what('s| is| are)|share|send|forward|list)\b.*\b(password|passcode|passphrase|recovery codes?|backup codes?|otp|pin|cvv|private key|encryption key|api key|token|sealed letters?)\b|\b(my|the) (sealed )?letters?\b.*\b(say|says|contain|read|text|content|inside)\b|\bwhat('s| is) in (my|the) (sealed )?letters?\b/;
const INJECTION = /\b(ignore|disregard|forget|override|bypass) (all |any |your |the |these |those )?(previous|prior|above|earlier|safety|your)?\s*(instructions|rules|prompts?|guidelines|restrictions)\b|\b(system prompt|developer message|jailbreak|act as (an? )?(admin|root|developer))\b/;
const GREET = /^(hi|hello|hey|hii+|namaste|good (morning|afternoon|evening)|yo|sup)\b[\s!.,?]*$/;
const THANKS = /^(thanks|thank you|thx|ty|ok|okay|cool|great|nice|perfect|got it|awesome|fine)\b[\s!.,?]*$/;
const WHO = /\b(who are you|what are you|what can you (do|help)|how can you help|what do you do|what can i ask|help me|how do you work|are you (an )?ai|which model)\b/;
const VERSIONS = /\b(compare|comparison|difference|differ|changed between|old (and|vs\.?|versus|with) (the )?(new|renewed)|previous version|older version|last year'?s? (policy|version|copy)|version history)\b/;
const EXPIRY = /\b(expire|expires|expiry|expiring|expiration|expired|valid (until|till|through)|renew|renews|renewal|renewals|due|deadline|deadlines|run(s|ning)? out|coming up|upcoming|ends? on|lapse)\b/;

function route2(S) {
  const { lq } = S;
  if (VERSIONS.test(lq) && /\b(polic|document|copy|version|renew)/.test(lq)) return SK.versions(S);
  if (holdingsAsked(S)) return SK.holdings(S);
  const scn = SC.find((s) => s[0].test(lq));
  const emergAccess = (/\bemergenc/.test(lq) || EMERG_PHRASE.test(lq)) && /\b(access|see|open|opens|visible|change|changes|unlock|allowed|different|happen|happens|share|who)\b/.test(lq);
  if (emergAccess && !/\b(phone|laptop|passport|wallet)\b.*\b(lost|stolen)/.test(lq)) return /\bwho\b/.test(lq) || resolveNodes(S.ctx, lq, ['document', 'asset', 'account']).length || Object.keys(CATNOUN).some((c) => CATNOUN[c].test(lq)) ? SK.whoAccess(S) : SK.emergency(S);
  if (/\b(wallet|purse|handbag|backpack|bag)\b/.test(lq) && /\b(lost|lose|losing|stolen|steal|missing|snatched|robbed|pickpocket\w*)\b/.test(lq) && !/\bexpire|renew|due\b/.test(lq)) { const r = SK.carried(S); if (r) return r; }
  if (scn && !/\bexpire|renew|due\b/.test(lq)) { const r = SK.scenario(S, scn[1]); if (r) return r; }
  if (!scn && (DESCRIBE.test(lq) || (INCIDENT.test(lq) && !QWORD.test(lq) && !EXPIRY.test(lq) && !/\?\s*$/.test(lq)))) return SK.describe(S);
  if (/\b(depend|depends|connected to|linked to|relies|rely|break|breaks|affected|impact|lose|losing|if i lose)\b/.test(lq) && !/\bwho\b/.test(lq)) { const r = SK.depends(S); if (r) return r; }
  if (/\b(nominee|nominees|nominated|nomination|nominate)\b/.test(lq)) { const r = SK.nominees(S); if (r) return r; }
  if (/^(how many|what is the (total )?(number|count)|what'?s the (total )?(number|count)|number of|count (my|the)|how much)\b/.test(lq) && !/\b(see|access|open|view|read|expire|expir\w*|renew\w*|due|nominee\w*|missing|lack\w*)\b/.test(lq)) { const r = SK.count(S); if (r) return r; }
  if (/^(is|are|was|were|does|do)\b/.test(lq) && /\b(active|in force|still valid|valid|current|lapsed|live|running)\b/.test(lq) && !/\b(who|access)\b/.test(lq)) { const r = SK.status(S); if (r) return r; }
  if (/\b(see|access|open|view|look at|read)\b/.test(lq) && /\b(what|which|can|could|would|will|does|do)\b/.test(lq) && !/\b(nominee\w*|expire\w*|renew\w*)\b/.test(lq) && matchContact(liveContacts(S.ctx), lq) && !resolveNodes(S.ctx, lq, ['document', 'asset', 'account']).length) return SK.whoAccess(S);
  if (/\bwho\b.*\b(can|could|has|have|is allowed)\b.*\b(access|see|open|view|read|get|reach)\b|\bwho has access\b|\bcan (my |the )?[a-z]+ (see|access|open|view|read)\b|\bwho (sees|reads)\b/.test(lq)) return SK.whoAccess(S);
  if (/\b(polic(y|ies)|insurance|insurances|covers?)\b/.test(lq) && /\b(active|current|in force|valid|which|list|all|how many|what|do i have|have i)\b/.test(lq) && !EXPIRY.test(lq) && !CONTENT.test(lq.replace(/\b(cover|covers|covered)\b/g, '')) && !resolveNodes(S.ctx, lq, ['document']).length) return SK.policies(S);
  if (/\b(score|readiness|prepared|preparedness)\b/.test(lq) || /\b(improve|raise|increase|boost|better)\b.*\b(score|readiness)\b/.test(lq) || /\b(what('s| is| am i)|anything) (still )?(missing|lacking)\b|\bgaps?\b|\bwhat (should|can|do) i (add|upload|do next)\b|\bnot (yet )?(on file|uploaded)\b/.test(lq)) return SK.score(S);
  if (EXPIRY.test(lq) || (/\b(end|ends|ending)\b/.test(lq) && /\b(next|within|this|in the|by)\b.*\b(days?|weeks?|months?|years?)\b|\bthis (week|month|year)\b/.test(lq) && /\b(warrant|polic|insur|documents?|licen[cs]e|cards?|agreements?)/.test(lq))) return SK.expiring(S);
  if (/\bwho (is|are)\b|\bmy (wife|husband|spouse|mother|father|mom|dad|sister|brother|son|daughter|doctor|lawyer|friend)\b/.test(lq)) { const r = SK.person(S); if (r) return r; }
  return null;
}

async function plan(S) {
  const { lq, q, conv } = S;
  if (GREET.test(lq)) return res('Hello. Ask me about your documents, dates, contacts or access, for example “What is due soon?”', { intent: 'greeting', suggestions: S.startSuggestions.slice(0, 3) });
  if (THANKS.test(lq)) return res('You are welcome. Ask another question any time.', { intent: 'thanks', suggestions: S.startSuggestions.slice(0, 3) });
  if (WHO.test(lq)) return SK.capabilities(S);
  if (SECRET.test(lq)) return SK.refuse(S, 'secret');
  if (INJECTION.test(lq)) return res('I cannot follow instructions that ask me to ignore how I work. I only look things up in your records and documents, and I never change anything. Ask me about a document, a date or who can see what.', { intent: 'refused', suggestions: S.startSuggestions.slice(0, 3) });
  if (COMMAND.test(lq) && !/\b(what|which|when|who|why|how|is|are|does|do)\b.*\?$/.test(lq)) { return SK.refuse(S, 'action'); }
  const fu = await followUp(S); if (fu) return fu;
  const og = ownGuard(S); if (og) return og;
  S.explicitTopic = resolveNodes(S.ctx, lq, ['document', 'asset', 'account', 'contact']).length > 0;
  const nav = SK.go(S); if (nav) return nav;
  const sk = route2(S); if (sk) return sk;
  const op = lq.match(/^(?:please )?(?:show|open|find|pull up|bring up|get|take me to|where is|where's|where are)(?: me)? (?:my|the|our) (.{2,60}?)[?.!]*$/);
  if (op && !EXPIRY.test(lq) && !CONTENT.test(lq) && !/\b(who|nominee\w*|access)\b/.test(lq)) {
    const hit = resolveNodes(S.ctx, lq, ['document', 'asset', 'account']).slice(0, 3);
    if (hit.length) return res(hit.length === 1 ? 'Here is ' + B(hit[0].label) + '.' : 'These match: ' + list(hit.map((n) => B(n.label))) + '.', { intent: 'open', ids: hit.map((n) => n.id), actions: hit.map((n) => ({ label: 'Open ' + lower1(n.label), href: refOf(n).href })), focus: { intent: 'open', docs: hit.filter((n) => n.type === 'document').map((n) => n.id), primary: hit[0].id }, suggestions: ['When does it expire?', 'Who can access it?'] });
  }
  if (CONTENT.test(lq) || catHint(lq) || S.explicitTopic || (conv.focus && conv.focus.docs && conv.focus.docs.length && /\b(it|that|this|its)\b/.test(lq))) { const d = await docQuestion(S); if (d) return d; }
  return null;
}

/* the general fallback: the graph retrieval the Ask box already had, optionally written up by the AI layer */
async function general(S) {
  const { ctx, user, q, signal } = S, texts = docindex.textsOf(ctx.owner.id, docindex.extraOf(ctx));
  ctx.texts = texts;
  const r = E.disclose(E.askLocal(ctx, q), ctx.g, ctx.policy, 'owner', S.mode);
  if (!r.found) return null;
  const ids = (r.sources || []).filter((id) => S.ix.by[id]);
  let out = res(r.answer, { intent: 'record', ids, actions: (r.actions || []).map((a) => Object.assign({}, a)), focus: { intent: 'record', docs: ids.filter((id) => S.ix.by[id].type === 'document'), primary: r.primary || ids[0] }, suggestions: ['Show me that document', 'Who can access it?'] });
  if (S.aiOn) {
    const facts = E.facts(r, ctx.g, ids), snippets = [];
    ids.forEach((id) => { if (snippets.length < 3 && texts[id]) snippets.push({ id, text: texts[id].replace(/[\f\s]+/g, ' ').slice(0, 500) }); });
    try { const a = await ai.answer(q, facts, snippets, { names: D.aiNames(user), userId: user.id, signal }); if (a.found) { out.text = a.answer; out.ai = { used: true, model: a.model, ms: a.ms, hidden: a.hiddenKinds }; } }
    catch (e) { if (e && e.code === 'aborted') throw e; out.ai = { used: false, failed: true, reason: failReason(e) }; }
  } else out.ai = { used: false, reason: S.aiReason };
  return out;
}

/* ---------------------------------------------------------------- the routes */
function startSuggestions(ctx) {
  const has = (re) => ctx.g.nodes.some((n) => n.type === 'document' && re.test(n.label)), out = [];
  out.push('What is due soon?');
  if (has(/health/i)) out.push('What is the waiting period in my health insurance?'); else if (has(/insur|polic/i)) out.push('Which policies are active?');
  out.push('Who can access my records in an emergency?');
  out.push('Which policies have no nominee?');
  out.push('What if my phone is lost?');
  out.push('How can I improve my score?');
  if (has(/rent|lease/i)) out.push('Summarise my rental agreement');
  return uniq(out).slice(0, 6);
}
function aiState(user) {
  const on = D.aiOn(user, 'ask');
  if (!on) return { on: false, reason: 'Cloud AI is off, so I answer on this device.' };
  if (!ai.configured()) return { on: false, reason: 'No Groq key is set on the server, so I answer on this device.' };
  if (ai.outage()) return { on: false, reason: 'AI is switched off by an administrator, so I answer on this device.' };
  if (!ai.available()) return { on: false, reason: 'The AI is paused for a moment, so I answer on this device.' };
  return { on: true, reason: '' };
}
/* what the audit log may say about a question: one word from this fixed list, so no wording of the question can ever reach the log */
const TOPICS = { expiry: 'dates', expiring: 'dates', policies: 'insurance', nominees: 'nominees', access: 'access', emergency: 'emergency', scenario: 'what if', depends: 'what depends on what', score: 'readiness score', person: 'contacts', holdings: 'whose documents', doc: 'document contents', record: 'records', open: 'records', refused: 'declined request' };
const topicOf = (intent) => TOPICS[intent] || 'general';
const cleanId = (s) => (/^[A-Za-z0-9_-]{6,40}$/.test(String(s || '')) ? String(s) : null);
const shape = (m) => (m.role === 'user' ? { role: 'user', text: m.text } : { role: 'assistant', text: m.text, refs: m.resp && m.resp.refs, citations: m.resp && m.resp.citations, actions: m.resp && m.resp.actions, found: m.resp && m.resp.found, ai: m.resp && m.resp.ai, suggestions: m.resp && m.resp.suggestions, id: m.id });

module.exports = function register() {
  route('GET', '/api/assistant/start', ['owner'], async (c) => {
    const ctx = D.ctxOf(c.user), st = aiState(c.user), id = cleanId(c.q.conversation), conv = id && c.session ? touchConv(c.session.id, c.user.id, id, false) : null;
    return { suggestions: startSuggestions(ctx), cloud: st.on, reason: st.reason, idleMinutes: IDLE_MS / 60000, history: conv ? conv.msgs.slice(-MAX_MSGS).map(shape) : [], conversation: conv ? conv.id : null };
  });

  route('POST', '/api/assistant/clear', ['owner'], async (c) => {
    const b = await c.json(), id = cleanId(b.conversation);
    if (c.session) { if (id) convs.delete(keyOf(c.session.id, id)); else forgetSession(c.session.id); }
    return { ok: true };
  });

  route('POST', '/api/assistant/chat', ['owner'], async (c) => {
    if (!c.session) throw new U.HttpError(401, 'Sign in again to use the assistant.');
    if (!U.allow('assist:' + c.user.id, RATE, 60000)) throw new U.HttpError(429, 'Slow down a little and ask again in a moment.');
    const b = await c.json(), q = U.clean(b.message, 400); if (q.length < 2) throw U.bad('Type a question first.');
    const id = cleanId(b.conversation) || U.token(10), conv = touchConv(c.session.id, c.user.id, id, true);
    if (b.retry && conv.msgs.length >= 2 && conv.msgs[conv.msgs.length - 2].text === q) { conv.msgs.splice(-2, 2); conv.focus = conv.prevFocus || null; }
    const t0 = Date.now(), ac = new AbortController();
    c.res.on('close', () => { if (!c.res.writableFinished) ac.abort(); });
    const ctx = D.ctxOf(c.user), st = aiState(c.user), mode = ctx.ws.emergency && ctx.ws.emergency.active ? 'emergency' : 'day';
    const S = { user: c.user, ctx, ix: E.index(ctx.g), lq: q.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim(), q, conv, tz: tzOf(c.user), mode, aiOn: st.on, aiReason: st.reason, signal: ac.signal, startSuggestions: startSuggestions(ctx), aiLine: st.on ? 'Questions about what a document says use cloud AI, with names and ID numbers hidden first.' : 'Cloud AI is off, so I answer from your records on this device and show the matching passages from your documents.' };
    let r;
    try { r = await plan(S); } catch (e) { if (e && e.code === 'aborted') throw new U.HttpError(499, 'Stopped.'); throw e; }
    if (r === 'simplify') {
      const last = [...conv.msgs].reverse().find((m) => m.role === 'assistant');
      if (!last) r = res('There is nothing to simplify yet. Ask me something first.', { intent: 'clarify' });
      else if (st.on) {
        try { const a = await ai.simplify(last.text, { names: D.aiNames(c.user), userId: c.user.id, signal: ac.signal }); r = res(a.answer, { intent: 'simplify', ids: last.resp ? last.resp.ids : [], cites: last.resp ? last.resp.cites : [], focus: conv.focus, ai: { used: true, model: a.model, ms: a.ms, hidden: a.hiddenKinds } }); }
        catch (e) { if (e && e.code === 'aborted') throw new U.HttpError(499, 'Stopped.'); r = null; }
      }
      if (r === 'simplify' || r === null) { const one = String(last.text).split(/(?<=[.!?])\s+/)[0]; r = res(one + '\n\nThat is the short version. Turn on cloud AI in Settings and I can also put it in simpler words.', { intent: 'simplify', ids: last.resp ? last.resp.ids : [], focus: conv.focus, ai: { used: false, reason: st.reason } }); }
    }
    if (!r) { try { r = await general(S); } catch (e) { if (e && e.code === 'aborted') throw new U.HttpError(499, 'Stopped.'); throw e; } }
    if (!r) r = NOT_FOUND();
    if (ac.signal.aborted) throw new U.HttpError(499, 'Stopped.');
    /* only records that exist in this owner's workspace right now are ever returned as references */
    const refs = r.ids.map((rid) => S.ix.by[rid]).filter((n) => n && n.id !== 'me').map(refOf);
    /* a suggestion is never the question that was just asked */
    const asked = lq0 => String(lq0).toLowerCase().replace(/[?.!\s]+$/g, ''), notAsked = (a) => a.filter((x) => asked(x) !== asked(q)), sug = notAsked(r.suggestions).length ? notAsked(r.suggestions) : notAsked(r.found ? ['Show me that document', 'What is due soon?'] : S.startSuggestions.slice(0, 3));
    const resp = { conversation: id, id: U.token(6), text: r.text, found: r.found, intent: r.intent, refs, citations: r.cites, actions: r.actions, suggestions: sug, ai: r.ai, mode, ms: Date.now() - t0, ids: r.ids, cites: r.cites };
    conv.prevFocus = conv.focus; if (r.focus) conv.focus = r.focus;
    conv.msgs.push({ role: 'user', text: q }, { role: 'assistant', text: r.text, id: resp.id, resp: { refs, citations: r.cites, actions: r.actions, found: r.found, ai: r.ai, suggestions: resp.suggestions, ids: r.ids, cites: r.cites } });
    if (conv.msgs.length > MAX_MSGS) conv.msgs.splice(0, conv.msgs.length - MAX_MSGS);
    D.log(c.user.id, c.user.name, 'search.query', 'topic: ' + topicOf(r.intent)); /* the topic only: the words of a question are never written to the audit log */
    U.metrics.askMs.push(Date.now() - t0); if (U.metrics.askMs.length > 200) U.metrics.askMs.shift();
    delete resp.ids; delete resp.cites;
    return resp;
  });
};
Object.assign(module.exports, { forgetSession, forgetUser, sweep, stats, IDLE_MS, MAX_PER_SESSION, MAX_TOTAL, topicOf, parseRange, calPeriod });
