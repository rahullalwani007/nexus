/* iCalendar (.ics) files: the owner's deadlines as all-day events with reminders, readable by Google, Apple and Outlook calendars.
   Lines end in CRLF, are folded at 75 bytes, and text is escaped as RFC 5545 asks. */
'use strict';

const esc = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
/* fold a content line at 75 bytes without cutting a UTF-8 character in two */
function fold(line) {
  if (Buffer.byteLength(line) <= 75) return line;
  const out = []; let cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > limit) { out.push(cur); cur = ' '; bytes = 1; limit = 75; }
    cur += ch; bytes += b;
  }
  out.push(cur); return out.join('\r\n');
}
const pad = (n) => String(n).padStart(2, '0');
const stamp = (t) => { const d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z'; };

/* the calendar day a stored date means. A plain "2026-12-27" is that day; a timestamp is the day it is in the viewer's time zone (tz = minutes behind UTC, as the browser reports it) */
function dayOf(date, tz) {
  if (date == null || date === '') return null;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0, 10);
  const t = typeof date === 'number' ? date : Date.parse(date);
  if (!Number.isFinite(t)) return null;
  return new Date(t - (tz || 0) * 60000).toISOString().slice(0, 10);
}
const nextDay = (day) => new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const compact = (day) => day.replace(/-/g, '');

/* ev: { uid, day: 'YYYY-MM-DD', title, detail, alarms: [days before], url } */
function build(events, o) {
  o = o || {}; const now = o.now || Date.now(), L = [];
  L.push('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//NEXUS//Digital continuity//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + esc(o.name || 'NEXUS deadlines'));
  events.forEach((e) => {
    L.push('BEGIN:VEVENT', 'UID:' + String(e.uid).replace(/[^A-Za-z0-9._@-]/g, '-') + '@nexus', 'DTSTAMP:' + stamp(now), 'DTSTART;VALUE=DATE:' + compact(e.day), 'DTEND;VALUE=DATE:' + compact(nextDay(e.day)),
      'SUMMARY:' + esc(e.title), 'TRANSP:TRANSPARENT', 'CATEGORIES:NEXUS');
    if (e.detail) L.push('DESCRIPTION:' + esc(e.detail));
    if (e.url) L.push('URL:' + e.url);
    (e.alarms || []).forEach((d) => { L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(e.title), 'TRIGGER:-P' + d + 'D', 'END:VALARM'); });
    L.push('END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
module.exports = { build, dayOf, esc, fold };
