/* Administrator endpoints. Admins see accounts, counts and system health. There is deliberately no endpoint that reads anyone's records. */
'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const auth = require('./auth');
const audit = require('./audit');
const mailer = require('./mailer');
const ocr = require('./ocr');
const ai = require('./ai');
const D = require('./domain');
const E = require('../public/assets/js/engine.js');
const stats = require('./stats');
const { route } = require('./router');

const DAY = 86400000;
const n = (sql, ...p) => db.get(sql, ...p).n;
const spark = (rows, field, days) => { const out = []; const t0 = new Date(); t0.setHours(0, 0, 0, 0); for (let i = days - 1; i >= 0; i--) { const a = t0.getTime() - i * DAY, b = a + DAY; out.push(rows.filter((r) => r[field] >= a && r[field] < b).length); } return out; };
const cum = (arr, base) => { let s = base; return arr.map((v) => (s += v)); };
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const timed = (fn) => { const t = process.hrtime.bigint(); const v = fn(); return { v, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

function userRow(u) {
  const ws = u.role === 'owner' ? D.getWs(u.id) : null, docs = ws ? ws.nodes.filter((x) => x.type === 'document').length : 0; /* records in the vault, uploaded or sample */
  return { id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, docs, last: u.last_active, lastLogin: u.last_login || null, created: u.created, verified: !!u.email_verified, twofa: !!u.totp_enabled, google: !!u.google_sub, demo: !!u.demo, invited: !u.pw_hash && !u.google_sub };
}
const SYSTEM_POLICY = () => D.template() || E.defaultPolicy();

module.exports = function register() {
  route('GET', '/api/admin/overview', ['admin'], async () => {
    const now = Date.now(), users = db.all('SELECT created, role, last_active, last_login, status FROM users'), docs = db.all('SELECT created FROM docs');
    const dayAgo = now - DAY, monthAgo = now - 30 * DAY;
    let active = 0, monthEm = 0;
    let docNodes = 0;
    db.all('SELECT json FROM workspaces').forEach((w) => { const j = D.parse(w.json, {}); if (j.emergency && j.emergency.active) active++; docNodes += (j.nodes || []).filter((x) => x.type === 'document').length; });
    monthEm = n("SELECT COUNT(*) AS n FROM audit WHERE action='emergency.declare' AND ts>?", monthAgo) + n("SELECT COUNT(*) AS n FROM audit WHERE action='contact.declare' AND ts>?", monthAgo);
    const emSpark = (() => { const rows = db.all("SELECT ts FROM audit WHERE action IN ('emergency.declare','contact.declare') AND ts>?", now - 7 * DAY); return spark(rows, 'ts', 7); })();
    const asks = U.metrics.askMs.slice(-80), a = ai.snapshot();
    const mail = { sent: n("SELECT COUNT(*) AS n FROM outbox WHERE status='sent'"), stored: n("SELECT COUNT(*) AS n FROM outbox WHERE status='stored'"), failed: n("SELECT COUNT(*) AS n FROM outbox WHERE status='failed'"), mode: cfg.SMTP ? 'smtp' : 'outbox' };
    /* layers: each one measured now */
    const idx = timed(() => fs.statSync(path.join(cfg.PUBLIC, 'index.html')));
    const dbT = timed(() => db.get('SELECT COUNT(*) AS n FROM users'));
    const sys = timed(() => audit.verify('system'));
    const reqs = U.metrics.reqs.slice(-10), avgReq = reqs.reduce((s, r) => s + r.ms, 0) / Math.max(1, reqs.reduce((s, r) => s + r.n, 0));
    const aiState = !a.configured ? 'warn' : a.outage ? 'warn' : a.paused || (a.lastError && !a.lastOk) ? 'warn' : 'ok';
    const layers = [
      { id: 'presentation', name: 'Presentation', icon: 'layers', status: 'ok', ms: Math.round(idx.ms * 10) / 10, note: 'Static pages and scripts served from the same origin as the API' },
      { id: 'application', name: 'Application', icon: 'activity', status: 'ok', ms: Math.round(avgReq * 10) / 10 || 0, note: 'Node.js API: sign-in by email' + (cfg.GOOGLE_CLIENT_ID ? ' and Google' : '') + ', documents, rules, emergency. ' + U.metrics.counts.requests + ' requests since start.' },
      { id: 'ai', name: 'AI reasoning', icon: 'cpu', status: aiState, ms: a.avgMs, note: !a.configured ? 'No Groq key set. Classification and answers use the built-in rules.' : a.outage ? 'Switched off by an administrator. Answers are retrieval-only.' : a.paused ? 'Paused after repeated errors. Retrying shortly.' : 'Groq (' + (a.model || a.models[0]) + '): classifies uploads and drafts grounded answers' },
      { id: 'data', name: 'Data', icon: 'database', status: 'ok', ms: Math.round(dbT.ms * 10) / 10, note: 'SQLite: records, links and encrypted files at rest' },
      { id: 'audit', name: 'Security and audit', icon: 'shield-check', status: sys.v.ok ? 'ok' : 'down', ms: Math.round(sys.ms * 10) / 10, note: sys.v.ok ? 'System audit chain intact (' + sys.v.entries + ' entries)' : 'The system audit chain is broken at entry #' + sys.v.at }
    ];
    const tools = await ocr.available();
    return {
      kpis: {
        users: { n: users.length, spark: cum(spark(users, 'created', 7), users.filter((u) => u.created < now - 7 * DAY).length), recent: users.filter((u) => u.created > now - 7 * DAY).length },
        docs: { n: docNodes, spark: cum(spark(docs, 'created', 7), Math.max(0, docNodes - docs.filter((d) => d.created >= now - 7 * DAY).length)), today: docs.filter((d) => d.created > dayAgo).length },
        emergencies: { month: monthEm, active, spark: emSpark },
        answer: { medianMs: median(asks), n: asks.length }
      },
      counts: { accounts: users.length, week: users.filter((u) => (u.last_login || u.last_active || 0) > now - 7 * DAY).length, owners: users.filter((u) => u.role === 'owner').length, contacts: users.filter((u) => u.role === 'contact').length, admins: users.filter((u) => u.role === 'admin').length, suspended: users.filter((u) => u.status !== 'active').length, activeToday: users.filter((u) => u.last_active > dayAgo).length, online: D.onlineCount(), links: n("SELECT COUNT(*) AS n FROM contacts WHERE status='active'"), pending: n("SELECT COUNT(*) AS n FROM contacts WHERE status='invited'") },
      layers, ai: a, outage: !!db.setting('aiOutage', false), mail, tools, uptime: Math.round((now - U.metrics.startedAt) / 1000), jobsRanAt: require('./jobs').ranAt(),
      integrations: { google: !!cfg.GOOGLE_CLIENT_ID, groq: !!cfg.GROQ_API_KEY, smtp: !!cfg.SMTP, ocr: tools.tesseract && (tools.pdftotext || tools.pdftoppm) }
    };
  });

  route('GET', '/api/admin/metrics', ['admin'], async () => {
    stats.flush();
    const now = Math.floor(Date.now() / 3600000), hours = [], labels = [];
    for (let i = 23; i >= 0; i--) { hours.push(now - i); const d = new Date((now - i) * 3600000); labels.push(d.getHours() + ':00'); }
    const rows = db.all('SELECT hour, role, n FROM reqstats WHERE hour>=?', now - 23);
    const names = [['Account owners', 'owner'], ['Trusted contacts', 'contact'], ['Administrators', 'admin'], ['Signed out', 'anon']];
    return { labels, series: names.map((nm) => ({ name: nm[0], role: nm[1], values: hours.map((h) => { const r = rows.find((x) => x.hour === h && x.role === nm[1]); return r ? r.n : 0; }) })) };
  });
  route('GET', '/api/admin/feed', ['admin'], async () => ({ entries: audit.recent('system', 12).reverse() }));

  route('PUT', '/api/admin/outage', ['admin'], async (c) => {
    const b = await c.json(), on = !!b.on; db.setSetting('aiOutage', on);
    audit.append('system', c.user.name, 'system.outage', on ? 'simulated outage on' : 'back online'); return { outage: on, ai: ai.snapshot() };
  });

  /* ---------- users: metadata only ---------- */
  route('GET', '/api/admin/users', ['admin'], async () => ({ users: db.all('SELECT * FROM users ORDER BY created DESC').map(userRow) }));
  route('PATCH', '/api/admin/users/:id', ['admin'], async (c) => {
    const b = await c.json(), u = db.get('SELECT * FROM users WHERE id=?', c.params.id);
    if (!u) throw new U.HttpError(404, 'That user was not found.');
    if (u.id === c.user.id) throw new U.HttpError(409, 'You cannot change your own role or status.');
    const admins = n("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'");
    if (b.status) {
      if (!['active', 'suspended'].includes(b.status)) throw U.bad('Status must be active or suspended.');
      if (u.role === 'admin' && b.status === 'suspended' && admins <= 1) throw new U.HttpError(409, 'That is the only active administrator.');
      db.run('UPDATE users SET status=? WHERE id=?', b.status, u.id);
      if (b.status === 'suspended') auth.revokeAll(u.id);
      audit.append('system', c.user.name, b.status === 'suspended' ? 'user.suspend' : 'user.restore', u.name);
    }
    if (b.role) {
      if (!['owner', 'contact', 'admin'].includes(b.role)) throw U.bad('Role must be owner, contact or admin.');
      if (u.role === 'admin' && b.role !== 'admin' && admins <= 1) throw new U.HttpError(409, 'That is the only active administrator.');
      db.run('UPDATE users SET role=? WHERE id=?', b.role, u.id); if (b.role === 'owner') D.ensureWs(db.get('SELECT * FROM users WHERE id=?', u.id));
      audit.append('system', c.user.name, 'user.role', u.name + ' → ' + b.role);
    }
    return { user: userRow(db.get('SELECT * FROM users WHERE id=?', u.id)) };
  });
  route('POST', '/api/admin/users/:id/reset', ['admin'], async (c) => {
    const u = db.get('SELECT * FROM users WHERE id=?', c.params.id); if (!u) throw new U.HttpError(404, 'That user was not found.');
    if (u.demo) throw new U.HttpError(403, 'This is a shared demo account, so its password cannot be changed.');
    const t = auth.issueToken('reset', u.id, null, 3600000), m = mailer.templates.reset(u, t), r = await mailer.send(m);
    audit.append('system', c.user.name, 'user.reset', u.email);
    return { ok: true, delivered: !!r.delivered, devLink: !cfg.PROD && r.mode === 'outbox' ? m.button.url : undefined };
  });
  route('POST', '/api/admin/users', ['admin'], async (c) => {
    const b = await c.json(), email = U.normEmail(b.email), name = U.clean(b.name, 80), role = b.role;
    if (name.length < 2) throw U.bad('Enter their name.'); if (!U.EMAIL_RE.test(email)) throw U.bad('Enter a valid email address.');
    if (!['owner', 'contact', 'admin'].includes(role)) throw U.bad('Choose a role.');
    if (db.get('SELECT 1 AS x FROM users WHERE email=?', email)) throw new U.HttpError(409, 'An account with this email already exists.');
    const id = U.uid('u_', 8);
    db.run('INSERT INTO users(id,email,name,role,email_verified,onboarded,created) VALUES(?,?,?,?,1,?,?)', id, email, name, role, role === 'owner' ? 0 : 1, Date.now());
    const u = db.get('SELECT * FROM users WHERE id=?', id); if (role === 'owner') D.ensureWs(u);
    const t = auth.issueToken('reset', id, null, 7 * DAY), m = mailer.templates.invitedUser(c.user, u, t), r = await mailer.send(m);
    audit.append('system', c.user.name, 'user.invite', email);
    return { user: userRow(u), devLink: !cfg.PROD && r.mode === 'outbox' ? m.button.url : undefined };
  });

  /* ---------- system-wide defaults for new workspaces (the Access policies page) ---------- */
  route('GET', '/api/admin/outbox', ['admin'], async () => {
    const dev = !cfg.SMTP && !cfg.PROD;
    return { dev, mode: cfg.SMTP ? 'smtp' : 'outbox', messages: db.all('SELECT id,to_addr,subject,kind,link,ts,status,error FROM outbox ORDER BY ts DESC LIMIT 40').map((m) => ({ id: m.id, to: m.to_addr, subject: m.subject, kind: m.kind, link: dev ? m.link : null, ts: m.ts, status: m.status, error: m.error })) };
  });

  /* ---------- evaluation: real checks, run on the server against the sample workspace ---------- */
  const GOLD = [
    ['Where is my laptop warranty?', 'd_lap_war'], ['When does my passport expire?', 'd_passport'], ['Who is my family doctor?', 'c_doc'], ['What if my phone is lost?', 'a_phone'], ['Which insurance covers my car?', 'd_car_ins'],
    ['What is due soon?', '#due'], ['health insurance policy number', 'd_health'], ['rental agreement', 'd_rent'], ['my PAN card', 'd_pan'], ['driving licence expiry', 'd_dl'], ['bank statement', 'd_bank_stmt'], ['vaccination certificate', 'd_vacc'],
    ['lab report', 'd_lab'], ['phone warranty', 'd_phone_war'], ['income tax return', 'd_itr'], ['vehicle registration', 'd_car_rc'], ['national id', 'd_aadhaar'], ['degree certificate', 'd_degree'], ['travel insurance', 'd_travel_ins'], ['laptop invoice', 'd_lap_inv']
  ];
  const FILES = [['passport_scan.pdf', 'identity'], ['aadhaar-card.jpg', 'identity'], ['PAN_card.png', 'identity'], ['driving_licence.pdf', 'identity'], ['bank-statement-nov.pdf', 'financial'], ['form16_2026.pdf', 'financial'],
    ['health_insurance_policy.pdf', 'insurance'], ['lab-report-oct.pdf', 'medical'], ['prescription_rx.jpg', 'medical'], ['rental_agreement.pdf', 'legal'], ['power-of-attorney.pdf', 'legal'], ['laptop-invoice.pdf', 'purchases'],
    ['phone_warranty_card.pdf', 'purchases'], ['flight-ticket-goa.pdf', 'travel'], ['holiday_photo_beach.jpg', 'other'], ['random_notes.txt', 'other']];
  const RK = ['family', 'doctor', 'representative', 'emergency'], MODES = ['day', 'emergency'];
  function sampleCtx() { const ws = E.sample('Sample Owner'), contacts = E.SAMPLE_CONTACTS; return { ws, contacts, g: E.graph(ws, contacts), have: ws.have, policy: SYSTEM_POLICY(), now: Date.now() }; }
  const goldWant = (ctx, w) => (w === '#due' ? ctx.g.nodes.filter((x) => x.type === 'deadline').sort((a, b) => E.T(a.date) - E.T(b.date))[0].id : w);
  const runners = {
    async ret() { const ctx = sampleCtx(); let ok = 0; const miss = []; GOLD.forEach((g) => { const r = E.askLocal(ctx, g[0]); if (r.found && r.primary === goldWant(ctx, g[1])) ok++; else miss.push(g[0]); }); return { ok, n: GOLD.length, miss }; },
    async cls() {
      let ok = 0; const miss = []; let usedAi = 0;
      for (const f of FILES) {
        const rules = E.classify(f[0], ''); let cat = rules.cat; /* same decision as the upload route: the model's answer, unless it gives up and the rules know */
        if (ai.available()) { try { const r = await ai.classify({ filename: f[0], text: '' }), rule = E.ruleForKind(r.kind); if (rule) cat = rule.cat; usedAi++; } catch (e) { /* rules answer stands */ } }
        if (cat === f[1]) ok++; else miss.push(f[0] + ' → ' + cat);
      }
      return { ok, n: FILES.length, miss, note: usedAi ? 'Classified by the AI model (' + usedAi + ' of ' + FILES.length + ')' : 'Classified by the built-in rules' };
    },
    async grd() { const ctx = sampleCtx(), ix = E.index(ctx.g); let tot = 0, bad = 0; GOLD.forEach((g) => { (E.askLocal(ctx, g[0]).sources || []).forEach((id) => { tot++; if (!ix.has(id)) bad++; }); }); return { ok: tot - bad, n: tot, miss: [] }; },
    async aut() {
      const ctx = sampleCtx(), P = ctx.policy; let nn = 0, bad = 0; const nodes = ctx.g.nodes.filter((x) => x.id !== 'me'), miss = [];
      RK.forEach((r) => MODES.forEach((m) => {
        const f1 = E.filter(P, ctx.g.nodes, r, m), f2 = E.filter(P, ctx.g.nodes, r, m); if (JSON.stringify(f1) !== JSON.stringify(f2)) bad++;
        const vis = {}; f1.visible.forEach((v) => { vis[v.node.id] = v.perm; });
        nodes.forEach((x) => { nn++; const want = P[m][r][E.keyOf(x)] || 'hidden', got = vis[x.id] || 'hidden'; if (want !== got) { bad++; miss.push(r + '/' + m + ' ' + x.id); } });
        GOLD.forEach((g) => { const a = E.disclose(E.askLocal(ctx, g[0]), ctx.g, P, r, m); (a.sources || []).forEach((id) => { nn++; if (!vis[id]) { bad++; miss.push(r + '/' + m + ' leaked ' + id); } }); });
      }));
      /* and the real sharing path: what the server would actually send to each demo contact */
      const owner = db.get("SELECT * FROM users WHERE id='u_ananya'");
      if (owner) db.all("SELECT * FROM contacts WHERE owner_id=? AND status='active'", owner.id).forEach((c) => {
        const v = D.shareView(c); if (!v) return;
        v.nodes.forEach((x) => { nn++; if (x.perm === 'hidden') { bad++; miss.push('shared view leaked ' + x.id); } if (x.perm === 'summary' && (x.number || x.expires || x.issued || x.pages)) { bad++; miss.push('summary leaked details of ' + x.id); } });
      });
      return { ok: nn - bad, n: nn, miss: miss.slice(0, 12) };
    },
    async lat() {
      const ctx = sampleCtx(), t = []; ctx.texts = {};
      for (let i = 0; i < 60; i++) { const s = process.hrtime.bigint(); E.disclose(E.askLocal(ctx, GOLD[i % GOLD.length][0]), ctx.g, ctx.policy, 'owner', 'day'); t.push(Number(process.hrtime.bigint() - s) / 1e6); }
      t.sort((a, b) => a - b); const a = ai.snapshot();
      return { med: t[30], p95: t[56], n: t.length, note: a.avgMs ? 'Plus ' + a.avgMs + ' ms average for the AI answer' : 'Retrieval and filtering only (no AI calls yet)' };
    },
    async aud() {
      const ch = 'eval:' + U.uid('', 6);
      try {
        for (let i = 0; i < 30; i++) audit.append(ch, i % 3 ? 'Sample Owner' : 'system', ['document.upload', 'search.query', 'policy.update'][i % 3], 'entry ' + i);
        const list = audit.all(ch), sha = audit.sha, base = E.verifyChain(list, sha).ok; let ok = 0;
        list.forEach((e, i) => { const c = list.map((x) => Object.assign({}, x)); c[i].action = c[i].action === 'document.delete' ? 'x' : 'document.delete'; const v = E.verifyChain(c, sha); if (!v.ok && v.at === e.id) ok++; });
        return { ok: base ? ok : 0, n: list.length, miss: base ? [] : ['The test chain was not intact to begin with'] };
      } finally { db.run('DELETE FROM audit WHERE chain=?', ch); }
    },
    async hal() {
      if (!ai.available()) return { skipped: true, reason: !ai.configured() ? 'Set GROQ_API_KEY to measure this.' : ai.outage() ? 'AI is switched off.' : 'AI is paused.' };
      const ctx = sampleCtx(); const picks = GOLD.filter((g, i) => [0, 1, 4, 6, 9, 13].includes(i)); /* records that carry a date, so a made-up date would show */ let ok = 0, nn = 0; const miss = [];
      for (const g of picks) {
        const res = E.disclose(E.askLocal(ctx, g[0]), ctx.g, ctx.policy, 'owner', 'day'); if (!res.found) continue; nn++;
        try {
          const a = await ai.answer(g[0], E.facts(res, ctx.g, res.sources), []), node = ctx.g.nodes.find((x) => x.id === goldWant(ctx, g[1])), exp = node && (node.expires || node.date);
          const ids = new Set(ctx.g.nodes.map((x) => x.id)), citesOk = a.sources.every((id) => ids.has(id));
          const clue = exp ? E.fmtDate(exp).split(' ').slice(0, 2).join(' ') : (node && node.number ? node.number.slice(-2) : node && node.label.split(' ')[0]);
          if (citesOk && (!clue || a.answer.toLowerCase().includes(String(clue).toLowerCase()))) ok++; else miss.push(g[0] + ' → "' + a.answer.slice(0, 80) + '"');
        } catch (e) { miss.push(g[0] + ' → AI error'); }
      }
      return { ok, n: nn, miss };
    }
  };
  route('POST', '/api/admin/evaluation', ['admin'], async (c) => {
    const b = await c.json(), fn = runners[b.check]; if (!fn) throw U.bad('Unknown check.');
    return { result: await fn() };
  });
};
