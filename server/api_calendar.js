/* Calendar downloads: every deadline (or one) as an .ics file, with reminders built in. The page itself is drawn in the browser from the same records. */
'use strict';
const U = require('./util');
const D = require('./domain');
const ics = require('./ics');
const checkin = require('./checkin');
const cfg = require('./config');
const { route } = require('./router');

const ALARMS = [30, 7, 1];
const tzOf = (c) => { const n = parseInt(c.q.tz, 10); return Number.isFinite(n) && n >= -840 && n <= 840 ? n : 0; };
const origin = () => cfg.APP_URL;

function eventsFor(owner, tz, c) {
  const ctx = D.ctxOf(owner), base = origin(c), out = [];
  ctx.g.nodes.filter((n) => n.type === 'deadline' && n.date).forEach((n) => {
    const day = ics.dayOf(n.date, tz); if (!day) return;
    const doc = ctx.g.edges.map((e) => (e.a === n.id ? e.b : e.b === n.id ? e.a : null)).filter(Boolean).map((id) => ctx.g.nodes.find((x) => x.id === id)).find((x) => x && x.type === 'document');
    out.push({ uid: owner.id + '-' + n.id, day, title: n.label, detail: [n.sub, doc ? 'Document: ' + doc.label : '', 'Kept safe in NEXUS.'].filter(Boolean).join('\n'), alarms: ALARMS, url: base && doc ? base + '/app/vault.html?open=' + encodeURIComponent(doc.id) : '', id: n.id });
  });
  const st = checkin.stateFor(owner);
  if (st.enabled) out.push({ uid: owner.id + '-checkin', day: ics.dayOf(st.dueAt, tz), title: 'Check in with NEXUS', detail: 'Tap "I am OK" so your trusted contacts know you are fine.', alarms: [1], url: base ? base + '/app/dashboard.html?checkin=1' : '', id: 'checkin' });
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}
function send(c, body, name) {
  const buf = Buffer.from(body, 'utf8');
  c.res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': U.disposition('attachment', name) });
  c.res.end(buf); c.handled = true;
}

module.exports = function register() {
  route('GET', '/api/calendar.ics', ['owner'], async (c) => {
    const ev = eventsFor(c.user, tzOf(c), c);
    if (!ev.length) throw new U.HttpError(404, 'There are no deadlines to add yet. Upload a document with an expiry date first.');
    D.log(c.user.id, c.user.name, 'calendar.export', ev.length + ' events');
    send(c, ics.build(ev, { name: 'NEXUS deadlines' }), 'nexus-deadlines.ics');
  });
  route('GET', '/api/calendar/:id/event.ics', ['owner'], async (c) => {
    const ev = eventsFor(c.user, tzOf(c), c).filter((e) => e.id === c.params.id);
    if (!ev.length) throw new U.HttpError(404, 'That deadline was not found.');
    send(c, ics.build(ev, { name: ev[0].title }), U.clean(ev[0].title, 60).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() + '.ics');
  });
};
