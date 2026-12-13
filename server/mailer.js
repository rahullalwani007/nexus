/* Email. Every message is stored in the outbox (so you can read it without a mail server in development);
   if SMTP_* is configured it is also delivered. A small SMTP client is included, so there is nothing to install. */
'use strict';
const net = require('net');
const tls = require('tls');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');

class Conn {
  constructor(sock) {
    this.sock = sock; this.buf = ''; this.cur = null; this.waiters = []; this.queue = []; this.dead = null;
    sock.on('data', (d) => { this.buf += d.toString('utf8'); this.parse(); });
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => this.fail(new Error('SMTP connection closed')));
  }
  parse() {
    let i;
    while ((i = this.buf.indexOf('\r\n')) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2);
      (this.cur = this.cur || []).push(line);
      if (/^\d{3}( |$)/.test(line)) { const r = { code: +line.slice(0, 3), lines: this.cur }; this.cur = null; const w = this.waiters.shift(); if (w) w.resolve(r); else this.queue.push(r); }
    }
  }
  fail(e) { this.dead = this.dead || e; this.waiters.splice(0).forEach((w) => w.reject(e)); }
  next() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.dead) return Promise.reject(this.dead);
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }
  async cmd(line, ok) {
    if (line != null) this.sock.write(line + '\r\n');
    const r = await this.next();
    if (ok && !ok.includes(r.code)) throw new Error('SMTP ' + r.code + ' ' + r.lines.join(' ').slice(0, 160));
    return r;
  }
}
const wrap76 = (s) => s.replace(/(.{76})/g, '$1\r\n');
const enc = (s) => wrap76(Buffer.from(s, 'utf8').toString('base64'));
const addr = (s) => (/<([^>]+)>/.exec(s) || [null, s])[1].trim();

function buildMessage(m) {
  const b = 'nx' + U.token(9), from = cfg.MAIL_FROM, id = '<' + U.token(12) + '@nexus>';
  return [
    'From: ' + from, 'To: ' + m.to, 'Subject: =?UTF-8?B?' + Buffer.from(m.subject, 'utf8').toString('base64') + '?=', 'Date: ' + new Date().toUTCString(), 'Message-ID: ' + id, 'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + b + '"', '',
    '--' + b, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', enc(m.text),
    '--' + b, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', enc(m.html), '--' + b + '--', ''
  ].join('\r\n');
}
async function smtpSend(m) {
  const S = cfg.SMTP;
  let sock = await new Promise((resolve, reject) => {
    const s = S.secure === 'ssl' ? tls.connect({ host: S.host, port: S.port, servername: S.host }, () => resolve(s)) : net.connect({ host: S.host, port: S.port }, () => resolve(s));
    s.setTimeout(20000, () => { s.destroy(new Error('SMTP timeout')); }); s.on('error', reject);
  });
  let c = new Conn(sock);
  try {
    await c.cmd(null, [220]);
    let ehlo = await c.cmd('EHLO nexus.local', [250]);
    if (S.secure === 'starttls') {
      await c.cmd('STARTTLS', [220]);
      sock.removeAllListeners('data'); sock.removeAllListeners('close'); sock.removeAllListeners('error');
      sock = tls.connect({ socket: sock, servername: S.host }); await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      c = new Conn(sock); ehlo = await c.cmd('EHLO nexus.local', [250]);
    }
    if (S.user) {
      await c.cmd('AUTH PLAIN ' + Buffer.from('\0' + S.user + '\0' + S.pass).toString('base64'), [235]);
    }
    await c.cmd('MAIL FROM:<' + addr(cfg.MAIL_FROM) + '>', [250]);
    await c.cmd('RCPT TO:<' + addr(m.to) + '>', [250, 251]);
    await c.cmd('DATA', [354]);
    sock.write(buildMessage(m).replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await c.cmd(null, [250]);
    await c.cmd('QUIT').catch(() => {});
  } finally { try { sock.destroy(); } catch (e) { /* ignore */ } }
}

/* ---------- branded template ---------- */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function layout(o) {
  const btn = o.button ? '<p style="margin:26px 0"><a href="' + esc(o.button.url) + '" style="background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:13px 22px;border-radius:12px;display:inline-block">' + esc(o.button.label) + '</a></p><p style="color:#64748b;font-size:13px;word-break:break-all">If the button does not work, paste this link into your browser:<br>' + esc(o.button.url) + '</p>' : '';
  const html = '<!doctype html><html><body style="margin:0;background:#f4f7f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0e1b30"><div style="max-width:540px;margin:0 auto;padding:32px 20px"><div style="font-weight:800;font-size:20px;letter-spacing:-.02em;margin-bottom:18px">NEXUS</div><div style="background:#ffffff;border-radius:18px;padding:30px;border:1px solid #e3e9ee"><h1 style="font-size:21px;margin:0 0 12px">' + esc(o.title) + '</h1>' + (o.lines || []).map((l) => '<p style="margin:0 0 12px;line-height:1.55;font-size:15px">' + l + '</p>').join('') + btn + (o.foot ? '<p style="color:#64748b;font-size:13px;margin-top:22px">' + esc(o.foot) + '</p>' : '') + '</div><p style="color:#94a3b8;font-size:12px;margin-top:16px">NEXUS, an intelligent digital continuity platform.</p></div></body></html>';
  const text = o.title + '\n\n' + (o.lines || []).map((l) => l.replace(/<[^>]+>/g, '')).join('\n\n') + (o.button ? '\n\n' + o.button.label + ': ' + o.button.url : '') + (o.foot ? '\n\n' + o.foot : '') + '\n';
  return { html, text };
}

async function send(m) {
  const id = U.uid('m_', 8), msg = Object.assign({ kind: 'general' }, m);
  const mail = layout(msg);
  /* the outbox keeps the message body and its link only on a development machine with no mail server; otherwise it is a delivery log (links can reset passwords) */
  const keep = !cfg.SMTP && !cfg.PROD;
  db.run('INSERT INTO outbox(id,to_addr,subject,html,text,kind,link,ts,status) VALUES(?,?,?,?,?,?,?,?,?)', id, msg.to, msg.subject, keep ? mail.html : null, keep ? mail.text : null, msg.kind, keep && msg.button ? msg.button.url : null, Date.now(), cfg.SMTP ? 'sending' : 'stored');
  if (!cfg.SMTP) {
    if (!cfg.PROD) console.log('\n[mail] to ' + msg.to + ': ' + msg.subject + (msg.button ? '\n       ' + msg.button.url : '') + '\n');
    return { id, delivered: false, mode: 'outbox' };
  }
  try { await smtpSend({ to: msg.to, subject: msg.subject, text: mail.text, html: mail.html }); db.run("UPDATE outbox SET status='sent' WHERE id=?", id); return { id, delivered: true, mode: 'smtp' }; }
  catch (e) { db.run("UPDATE outbox SET status='failed', error=? WHERE id=?", String(e.message).slice(0, 300), id); console.error('[mail] delivery to ' + msg.to + ' failed: ' + e.message); return { id, delivered: false, mode: 'smtp', error: e.message }; }
}
const link = (path) => cfg.APP_URL + '/' + path.replace(/^\//, '');
const templates = {
  verify: (u, t) => ({ to: u.email, subject: 'Confirm your email for NEXUS', kind: 'verify', title: 'Confirm your email', lines: ['Hi ' + esc(u.name.split(' ')[0]) + ', welcome to NEXUS. Confirm this address so we can reach you about renewals and emergencies.'], button: { label: 'Confirm email', url: link('login.html?verify=' + t) }, foot: 'This link works for 24 hours. If you did not create an account, ignore this email.' }),
  reset: (u, t) => ({ to: u.email, subject: 'Reset your NEXUS password', kind: 'reset', title: 'Reset your password', lines: ['We got a request to reset the password for ' + esc(u.email) + '.'], button: { label: 'Choose a new password', url: link('forgot-password.html?token=' + t) }, foot: 'This link works for 1 hour and only once. If you did not ask for it, you can ignore this email.' }),
  googleOnly: (u) => ({ to: u.email, subject: 'How to sign in to NEXUS', kind: 'reset', title: 'Sign in with Google', lines: ['This address signs in to NEXUS with Google, so there is no password to reset.'], button: { label: 'Go to sign in', url: link('login.html') } }),
  invite: (owner, c, t) => ({ to: c.email, subject: owner.name + ' added you as a trusted contact on NEXUS', kind: 'invite', title: owner.name + ' trusts you with their records',
    lines: [esc(owner.name) + ' added you as <b>' + esc(c.relation || 'a contact') + '</b>. You will only ever see what they choose to share, and every view is logged for them.', 'Accept to see what is shared with you, and to get an alert if they ever declare an emergency.'], button: { label: 'Accept the invitation', url: link('login.html?invite=' + t) }, foot: 'This invitation works for 14 days.' }),
  emergency: (owner, c, scenario) => ({ to: c.email, subject: owner.name + ' declared an emergency', kind: 'emergency', title: owner.name + ' needs help', lines: [esc(owner.name) + ' declared an emergency (<b>' + esc(scenario) + '</b>) in NEXUS.', 'Open NEXUS to see the records they have shared with you for this situation.'], button: { label: 'Open what is shared with me', url: link('app/shared.html') } }),
  reminder: (u, title, days) => ({ to: u.email, subject: U.deadlinePhrase(title, days), kind: 'reminder', title: U.deadlinePhrase(title, days), lines: [days < 0 ? 'This date has passed. Renewing it now keeps you covered.' : 'This is due ' + (days === 0 ? '<b>today</b>' : 'in <b>' + days + (days === 1 ? ' day' : ' days') + '</b>') + '. Renewing early keeps you covered.'], button: { label: 'Open your calendar', url: link('app/calendar.html') }, foot: 'You can turn these reminders off in Settings.' }),
  checkinDue: (u, overdueDays, graceLeft) => ({ to: u.email, subject: 'Time to check in on NEXUS', kind: 'checkin', title: 'Are you OK? Time to check in',
    lines: ['Hi ' + esc(u.name.split(' ')[0]) + ', your check-in is ' + (overdueDays < 1 ? 'due today' : 'overdue by ' + overdueDays + (overdueDays === 1 ? ' day' : ' days')) + '. One tap tells us you are fine.', 'If you do not check in within ' + graceLeft + (graceLeft === 1 ? ' day' : ' days') + ', your trusted contacts will be told.'], button: { label: 'I am OK', url: link('app/dashboard.html?checkin=1') } }),
  checkinMissed: (owner, c, days) => ({ to: c.email, subject: owner.name + ' has not checked in', kind: 'checkin', title: owner.name + ' has not checked in',
    lines: [esc(owner.name) + ' set NEXUS to ask for a regular check-in, and the last one was ' + days + (days === 1 ? ' day' : ' days') + ' ago. This may be nothing, but please try to reach them.', 'If you cannot reach them and are worried, you can declare an emergency in NEXUS. That opens the records they chose to share with you in an emergency.'], button: { label: 'Open NEXUS', url: link('app/shared.html') } }),
  checkinBack: (owner, c) => ({ to: c.email, subject: owner.name + ' checked in', kind: 'checkin', title: owner.name + ' is OK', lines: [esc(owner.name) + ' has checked in. No action is needed.'], button: { label: 'Open NEXUS', url: link('app/shared.html') } }),
  accessCode: (owner, c, code, scenario) => ({ to: c.email, subject: 'Your NEXUS code is ' + code, kind: 'access', title: 'Confirm it is you',
    lines: ['You asked to open emergency access for <b>' + esc(owner.name) + '</b> (' + esc(scenario) + '). Enter this code in NEXUS to continue:', '<span style="display:inline-block;font-size:32px;font-weight:700;letter-spacing:.32em;font-family:Consolas,Menlo,monospace">' + esc(code) + '</span>'], foot: 'The code works for 10 minutes. If this was not you, ignore this email. Nothing opens without it.' }),
  accessPending: (owner, c, scenario, hours) => ({ to: owner.email, subject: c.name + ' asked to open an emergency', kind: 'access', title: c.name + ' asked for emergency access',
    lines: [esc(c.name) + ' confirmed their identity and asked to open <b>' + esc(scenario) + '</b> for you.', 'It opens by itself in <b>' + hours + (hours === 1 ? ' hour' : ' hours') + '</b> unless you respond. If you are fine, deny the request.'], button: { label: 'Review the request', url: link('app/emergency.html') } }),
  testAlert: (owner, c) => ({ to: c.email, subject: owner.name + ' sent you a test alert', kind: 'test', title: 'A test alert from ' + owner.name,
    lines: [esc(owner.name) + ' is checking that NEXUS can reach you if there is ever an emergency.', 'This is only a test. Nothing is wrong and you do not need to do anything.'], button: { label: 'Open NEXUS', url: link('app/shared.html') } }),
  invitedUser: (admin, u, t) => ({ to: u.email, subject: admin.name + ' invited you to NEXUS', kind: 'invite', title: 'You have been invited to NEXUS', lines: ['An administrator created an account for you. Choose a password to get started.'], button: { label: 'Set your password', url: link('forgot-password.html?token=' + t + '&welcome=1') } })
};
module.exports = { send, templates };
