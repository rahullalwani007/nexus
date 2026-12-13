/* Admin overview. Every number here is measured by the server: counts, request volume, layer timings, integrations. No one's records are involved.
   Up front, as in the prototype: four numbers, the accounts (names and roles, never records) and system health with the Document AI switch.
   Everything that was here before (usage, requests, activity, layers, connections, outbox) sits under "More detail". */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, A = NX.api;
  var COLORS = ['var(--brand)', 'var(--info)', 'var(--ai)', 'var(--ink-3)'];
  var ov = null, metrics = null, feed = [], chart = null, hover = false, chartEl = $('#ad-chart'), kpiDone = !!NX.calm, people = null, statsDone = !!NX.calm, more = $('#ad-more');
  var quiet = { quiet: true };

  var EVENT = {
    'auth.login': ['user', 'Signed in'], 'auth.register': ['user-plus', 'Created an account'], 'auth.reset': ['key', 'Reset a password'], 'auth.password': ['key', 'Changed a password'], 'auth.2fa': ['shield-check', 'Two-step verification'],
    'user.suspend': ['lock', 'Suspended an account'], 'user.restore': ['user-check', 'Reactivated an account'], 'user.role': ['key', 'Changed a role'], 'user.reset': ['mail', 'Sent a password reset'], 'user.invite': ['send', 'Invited a user'], 'user.delete': ['trash', 'Account closed'],
    'system.outage': ['cpu', 'AI layer'], 'system.start': ['activity', 'Server started'], 'policy.update': ['sliders', 'Changed the default access rules'], 'policy.reset': ['refresh', 'Restored the default access rules']
  };
  function ago(t) { var s = Math.round((Date.now() - t) / 1000); return s < 10 ? 'now' : s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : s < 86400 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd'; }

  /* ---- KPIs ---- */
  function kpis() {
    var k = ov.kpis, med = k.answer.medianMs, medUnit = med != null && med >= 1000;
    var K = [
      ['Registered users', k.users.n, 'users', 'brand', '', k.users.spark, k.users.recent ? '+' + k.users.recent + ' this week' : 'No new accounts this week'],
      ['Documents indexed', k.docs.n, 'file', 'info', '', k.docs.spark, k.docs.today ? k.docs.today + ' uploaded today' : 'Counts only, never contents'],
      ['Emergencies this month', k.emergencies.month, 'siren', k.emergencies.active ? 'danger' : 'ok', '', k.emergencies.spark, k.emergencies.active ? k.emergencies.active + ' active now' : 'None active right now'],
      ['Median answer time', med == null ? null : medUnit ? med / 1000 : Math.round(med), 'zap', ov.outage || !ov.ai.configured ? 'warn' : 'ok', med == null ? '' : medUnit ? ' s' : ' ms', [], med == null ? 'Shows after a few questions are asked' : (ov.outage || !ov.ai.available ? 'Retrieval only' : 'Retrieval + AI answer') + ' · last ' + k.answer.n]
    ];
    $('#ad-kpis').innerHTML = K.map(function (x) {
      var col = x[3] === 'brand' ? 'brand' : x[3] === 'danger' ? 'signal' : x[3];
      return '<div class="card stat"><div class="k"><span class="tile-ic sm ' + x[3] + '">' + I(x[2], 16) + '</span>' + x[0] + '</div><div class="v tnum" data-n="' + (x[1] == null ? '' : x[1]) + '" data-s="' + x[4] + '">' + (x[1] == null ? '—' : '0') + '</div><div class="s"><span>' + x[6] + '</span>' + (x[5].length ? NX.spark(x[5], { w: 84, h: 28, color: 'var(--' + col + ')' }) : '') + '</div></div>';
    }).join('');
    NX.$$('#ad-kpis .v').forEach(function (el) {
      if (el.dataset.n === '') return; var n = +el.dataset.n;
      if (kpiDone) el.textContent = (n % 1 ? n.toFixed(1) : n.toLocaleString()) + el.dataset.s; else NX.countUp(el, n, { decimals: n % 1 ? 1 : 0, suffix: el.dataset.s });
    });
    kpiDone = true;
  }

  /* ---- chart ---- */
  function drawChart() {
    if (!metrics || !more.open) return; /* it needs room to measure: drawn when the section is opened */
    var series = metrics.series.map(function (s, i) { return { name: s.name, color: COLORS[i % COLORS.length], values: s.values }; });
    $('#ad-legend').innerHTML = series.map(function (s) { return '<span><i class="circle" style="--c:' + s.color + '"></i>' + NX.esc(s.name) + '</span>'; }).join('');
    var total = series.reduce(function (n, s) { return n + s.values.reduce(function (a, b) { return a + b; }, 0); }, 0);
    $('#ad-chart-note').textContent = total ? total.toLocaleString() + ' requests in the last 24 hours' : 'Nothing yet. Requests are counted per hour from when the server started.';
    if (chart) chart.destroy();
    chart = NX.line(chartEl, { labels: metrics.labels, series: series, height: 330, label: 'Requests per hour by account type over the last 24 hours' });
  }
  chartEl.addEventListener('pointerenter', function () { hover = true; }); chartEl.addEventListener('pointerleave', function () { hover = false; });

  /* ---- live activity ---- */
  function describe(e) {
    var d = EVENT[e.action] || ['activity', e.action], text = d[1];
    if (e.action === 'system.outage') text = e.target === 'back online' ? 'AI layer back online' : 'AI layer switched off';
    else if (e.action === 'auth.login') text = 'Signed in' + (e.target && e.target !== 'web' ? ' with ' + e.target : '');
    else if (e.action === 'auth.register') text = 'Created ' + (/owner/.test(e.target) ? 'an owner' : /contact/.test(e.target) ? 'a contact' : 'an') + ' account' + (/google/.test(e.target) ? ' with Google' : '');
    else if (/^user\.(suspend|restore|role|invite|reset)$/.test(e.action) && e.target) text += ': ' + e.target;
    return { ic: d[0], text: text };
  }
  function paintFeed(fresh) {
    $('#ad-feed').innerHTML = feed.length ? feed.map(function (f, i) {
      var d = describe(f);
      return '<div class="feed-row' + (fresh && i === 0 && !NX.reducedMotion() ? ' new' : '') + '"><span class="tile-ic sm">' + I(d.ic, 15) + '</span><span class="grow"><b>' + NX.esc(d.text) + '</b><small>' + NX.esc(f.actor === 'system' ? 'System' : f.actor) + '</small></span><span class="faint tnum" style="font-size:12.5px">' + ago(f.ts) + '</span></div>';
    }).join('') : '<div class="empty" style="padding:24px 8px">' + I('activity', 26) + '<h4>No activity yet</h4><p>Sign-ins, role changes and rule edits appear here.</p></div>';
    NX.hydrateIcons($('#ad-feed'));
  }
  function loadFeed() { return A.get('/api/admin/feed', quiet).then(function (r) { var top = feed[0] && feed[0].id, fresh = !feed.length ? false : (r.entries[0] && r.entries[0].id !== top); feed = r.entries; paintFeed(fresh); }, function () {}); }

  /* ---- layers ---- */
  function layers() {
    var ok = 0;
    $('#ad-layers').innerHTML = ov.layers.map(function (l) {
      var good = l.status === 'ok', down = l.status === 'down'; if (good) ok++;
      var ms = l.ms == null || (!l.ms && l.id === 'ai') ? (good ? '' : 'Fallback') : l.ms >= 1000 ? (l.ms / 1000).toFixed(1) + ' s' : l.ms + ' ms';
      return '<div class="ly-row' + (good ? '' : ' bad') + '"><span class="tile-ic sm ' + (good ? 'ok' : down ? 'danger' : 'warn') + '">' + I(l.icon, 16) + '</span><div class="grow"><b>' + NX.esc(l.name) + '</b><small>' + NX.esc(l.note) + '</small></div><span class="badge ' + (good ? 'ok' : down ? 'danger' : 'warn') + '"><span class="dot' + (good ? ' live' : '') + '"></span>' + (good ? 'Healthy' : down ? 'Down' : 'Degraded') + '</span><span class="mono ly-ms">' + ms + '</span></div>';
    }).join('');
    $('#ad-health').textContent = ok === ov.layers.length ? 'All ' + ok + ' healthy' : ok + ' of ' + ov.layers.length + ' healthy';
    NX.hydrateIcons($('#ad-layers'));
  }

  function banner() {
    $('#ad-banner').innerHTML = ov.outage ? '<div class="note warn" style="margin-bottom:16px">' + I('alert', 17) + '<span><b>The AI layer is switched off.</b> Nothing is corrupted and every Vault stays open. Disclosure rules, the audit log and the graph keep working. “Find anything” returns retrieval-only results, and new uploads are sorted by the built-in rules.</span></div>' : '';
    NX.hydrateIcons($('#ad-banner'));
  }

  /* ---- integrations ---- */
  function integrations() {
    var g = ov.integrations, c = ov.counts, m = ov.mail;
    var rows = [
      ['Google sign-in', g.google, 'cloud', g.google ? 'Ready. People can continue with Google.' : 'Set GOOGLE_CLIENT_ID to turn it on. Email sign-in works without it.'],
      ['Groq AI', g.groq, 'cpu', g.groq ? 'Key is set. The model is used only for accounts that turned on Cloud AI in Settings, and for demo accounts. Everything else runs on this server.' : 'No key. Everything runs on this server. Set GROQ_API_KEY to let people opt in to Cloud AI.'],
      ['Email delivery', g.smtp, 'mail', g.smtp ? 'SMTP is connected. Messages go to real inboxes.' : 'No SMTP settings. Messages are kept in the outbox below, with their links.'],
      ['Document reading', g.ocr, 'scan', g.ocr ? 'Scanned files and images are read with OCR.' : 'OCR tools were not found. Text PDFs and plain text still work; scans are sorted by file name.']
    ];
    $('#ad-int').innerHTML = rows.map(function (r) {
      return '<div class="ly-row"><span class="tile-ic sm ' + (r[1] ? 'ok' : 'warn') + '">' + I(r[2], 16) + '</span><div class="grow"><b>' + r[0] + '</b><small>' + NX.esc(r[3]) + '</small></div><span class="badge ' + (r[1] ? 'ok' : 'muted') + '">' + (r[1] ? 'Connected' : 'Not set') + '</span></div>';
    }).join('');
    $('#ad-counts').innerHTML = [[c.owners, 'Owners'], [c.contacts, 'Contacts'], [c.admins, 'Admins'], [c.online, 'Online now'], [c.links, 'Trust links'], [c.pending, 'Pending invites']].map(function (x) { return '<div><b class="tnum">' + x[0] + '</b><span>' + x[1] + '</span></div>'; }).join('');
    $('#ad-mail').textContent = m.sent + ' sent · ' + m.stored + ' stored' + (m.failed ? ' · ' + m.failed + ' failed' : '');
    NX.hydrateIcons($('#ad-int'));
  }

  function outbox() {
    return A.get('/api/admin/outbox', quiet).then(function (r) {
      var el = $('#ad-outbox');
      if (!r.messages.length) { el.innerHTML = '<div class="empty" style="padding:22px 8px">' + I('mail', 26) + '<h4>No email yet</h4><p>Verification, reset and invitation emails show up here.</p></div>'; NX.hydrateIcons(el); return; }
      el.innerHTML = r.messages.slice(0, 8).map(function (m) {
        var tone = m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'danger' : 'muted';
        return '<div class="feed-row"><span class="tile-ic sm">' + I('mail', 15) + '</span><span class="grow"><b>' + NX.esc(m.subject) + '</b><small>To ' + NX.esc(m.to) + ' · ' + ago(m.ts) + ' ago' + (m.error ? ' · ' + NX.esc(m.error) : '') + '</small></span>' + (m.link ? '<a class="btn ghost sm" href="' + NX.esc(m.link) + '" target="_blank" rel="noopener">Open link</a>' : '') + '<span class="badge ' + tone + '">' + (m.status === 'stored' ? 'Stored' : m.status === 'sent' ? 'Sent' : 'Failed') + '</span></div>';
      }).join('');
      NX.hydrateIcons(el);
      $('#ad-outbox-note').textContent = r.dev ? 'Development mode: links are shown here so you can finish flows without a mail server.' : (r.mode === 'smtp' ? 'Delivered through SMTP.' : 'Stored on the server.');
    }, function () {});
  }

  function priv() {
    var P = [['ok', 'See user counts, roles and account status'], ['ok', 'Change default access rules and see every change logged'], ['ok', 'Suspend an account, change a role, send a password reset'], ['no', 'Open anyone’s Vault, documents or knowledge graph'], ['no', 'See which records a contact opened, beyond the audit entry'], ['no', 'Edit or delete an audit entry. Edits break the chain.']];
    $('#ad-priv').innerHTML = P.map(function (p) { return '<div class="pr-row ' + p[0] + '"><span class="pr-ic">' + I(p[0] === 'ok' ? 'check' : 'x', 14) + '</span><span>' + p[1] + '</span></div>'; }).join('');
    NX.hydrateIcons($('#ad-priv'));
  }

  /* ---- up front: the four numbers, the accounts, system health ---- */
  var ROLE = { owner: 'Owner', contact: 'Contact', admin: 'Admin' }, RANKR = { owner: 0, contact: 1, admin: 2 };
  function lastIn(u) {
    var t = u.lastLogin || u.last; if (!t) return 'Never';
    if (Date.now() - t < 120000) return 'Now';
    var d0 = new Date(); d0.setHours(0, 0, 0, 0); if (t >= d0.getTime()) return 'Today';
    var days = Math.round((d0.getTime() - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
    return days === 1 ? 'Yesterday' : days < 14 ? days + ' days ago' : days < 60 ? Math.round(days / 7) + ' weeks ago' : NX.fmtDate(t);
  }
  function ranAgo(t) {
    if (!t) return 'Not run yet'; var m = Math.floor((Date.now() - t) / 60000);
    return m < 1 ? 'Ran just now' : m < 60 ? 'Ran ' + m + ' min ago' : m < 1440 ? 'Ran ' + Math.round(m / 60) + ' h ago' : 'Ran ' + Math.round(m / 1440) + ' days ago';
  }
  function setStat(k, v) {
    var el = $('#ad-stats [data-k="' + k + '"]'); if (!el) return;
    if (typeof v === 'number' && !statsDone && !NX.reducedMotion()) NX.countUp(el, v, {}); else el.textContent = String(v);
  }
  function stats() {
    var c = ov.counts, k = ov.kpis.emergencies;
    setStat('accounts', c.accounts); setStat('week', c.week); setStat('open', k.active); setStat('ai', ov.outage ? 'Off' : 'On'); statsDone = true;
  }
  function aiText(off) { return off ? 'Off. New records are sorted by built-in rules.' : 'Sorts new records. Falls back to built-in rules on errors.'; }
  function health() {
    var dbl = (ov.layers || []).filter(function (l) { return l.id === 'data'; })[0], mail = ov.mail;
    var rows = [
      ['Database', !dbl ? 'Unknown' : dbl.status === 'ok' ? 'Healthy' : dbl.status === 'down' ? 'Down' : 'Degraded'],
      ['Background jobs', ranAgo(ov.jobsRanAt)],
      ['Email', ov.integrations.smtp ? (mail.failed ? mail.failed + ' failed' : 'Connected') : 'Preview only'],
      ['Live updates', NX.data.live() ? 'Connected' : window.EventSource ? 'Reconnecting' : 'Not available']
    ];
    $('#ad-sys').innerHTML = rows.map(function (r, i) { return '<div class="ad-s"><span>' + r[0] + '</span><span class="r"' + (i === 3 ? ' id="ad-live"' : '') + '>' + NX.esc(r[1]) + '</span></div>'; }).join('');
    var tg = $('#outage'); if (tg && !tg.disabled) { tg.checked = !ov.outage; $('#ad-aitx').textContent = aiText(!!ov.outage); }
  }
  document.addEventListener('nx:live', function () { var el = $('#ad-live'); if (el) el.textContent = NX.data.live() ? 'Connected' : 'Reconnecting'; });
  function accounts() {
    var host = $('#ad-rows'); if (!people) return;
    var list = people.slice().sort(function (a, b) { return (RANKR[a.role] - RANKR[b.role]) || (a.created - b.created); }), shown = list.slice(0, 8);
    host.innerHTML = shown.map(function (u) {
      return '<div class="ad-r" role="row"><div class="nm" role="cell">' + NX.avatar(u.name, 36) + '<span class="n">' + NX.esc(u.name) + (u.status === 'suspended' ? ' <span class="st d">Suspended</span>' : u.invited ? ' <span class="st">Invited</span>' : '') + '</span></div><span class="mt" role="cell">' + (ROLE[u.role] || NX.esc(u.role)) + '</span><span class="mt" role="cell">' + lastIn(u) + '</span><span class="sm ad-priv" role="cell">' + I('lock', 13) + 'Records private</span></div>';
    }).join('');
    NX.hydrateIcons(host);
    var note = $('#ad-acc-note'); note.hidden = list.length <= shown.length; if (!note.hidden) note.textContent = 'Showing ' + shown.length + ' of ' + list.length + '. See everyone under Users.';
  }
  function loadAccounts() { return A.get('/api/admin/users', quiet).then(function (r) { people = r.users; accounts(); }, function () { if (!people) { $('#ad-rows').innerHTML = NX.loadError.html({ title: 'The accounts could not be loaded' }); NX.loadError.wire($('#ad-rows'), loadAccounts); } }); }

  function paint() { stats(); health(); kpis(); layers(); banner(); integrations(); }
  function loadOverview() { return A.get('/api/admin/overview', quiet).then(function (r) { ov = r; paint(); }, function (e) { if (!ov) $('#ad-kpis').innerHTML = '<div class="note warn" style="grid-column:1/-1">' + I('alert', 17) + '<span>' + NX.esc(e.message) + '</span></div>'; NX.hydrateIcons($('#ad-kpis')); }); }
  function loadMetrics() { return A.get('/api/admin/metrics', quiet).then(function (r) { metrics = r; drawChart(); }, function () {}); }

  var sw = $('#outage');
  sw.addEventListener('change', function () {
    var on = !sw.checked; sw.disabled = true; /* checked means the AI is on; the server's flag is "switched off" */
    $('#ad-aitx').textContent = aiText(on); setStat('ai', on ? 'Off' : 'On');
    A.put('/api/admin/outage', { on: on }).then(function () {
      NX.toast(on ? 'AI layer switched off. The built-in rules answer instead.' : 'AI layer back on.', { type: on ? 'warn' : 'ok', icon: 'cpu' });
      return Promise.all([loadOverview(), loadFeed()]);
    }, function (e) { sw.checked = on; $('#ad-aitx').textContent = aiText(!on); setStat('ai', on ? 'On' : 'Off'); NX.toast(NX.esc(e.message), { type: 'err' }); }).then(function () { sw.disabled = false; if (ov) sw.checked = !ov.outage; });
  });
  more.addEventListener('toggle', function () { if (more.open) drawChart(); });

  priv(); paintFeed(false);
  Promise.all([loadOverview(), loadAccounts(), loadMetrics(), loadFeed(), outbox()]);
  var t1 = setInterval(function () { if (!document.hidden) loadFeed(); }, 6000);
  var t2 = setInterval(function () { if (!document.hidden) { loadOverview(); loadAccounts(); outbox(); } }, 20000);
  var t3 = setInterval(function () { if (!document.hidden && !hover) loadMetrics(); }, 60000);
  window.addEventListener('pagehide', function () { clearInterval(t1); clearInterval(t2); clearInterval(t3); });
})();
