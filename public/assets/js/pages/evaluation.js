/* Evaluation: the checks run on the server, against the sample records and the live rules, and this page shows what came back. */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, A = NX.api;
  var CK = [
    { id: 'ret', icon: 'search', name: 'Retrieval accuracy', req: 'FR4', what: '20 questions, each with one right record. The top result must be that record', unit: 'correct' },
    { id: 'cls', icon: 'sparkles', name: 'Classification accuracy', req: 'FR2', what: '16 file names with a known category. Uses the AI model when it is on, and the built-in rules otherwise', unit: 'correct' },
    { id: 'hal', icon: 'alert', name: 'Made-up facts', req: 'NFR1', what: 'The AI answers questions about dated records. Every date it states must match the record, and every source it cites must exist', unit: 'faithful' },
    { id: 'grd', icon: 'link', name: 'Ungrounded citations', req: 'NFR1', what: 'Every source an answer cites must exist in the knowledge graph', unit: 'grounded' },
    { id: 'aut', icon: 'lock', name: 'Authorisation violations', req: 'FR8, NFR4', what: 'Every role, mode and question, plus what the server actually sends to each demo contact. Nothing outside a role’s view may appear', unit: 'safe' },
    { id: 'lat', icon: 'zap', name: 'Latency', req: 'NFR5', what: 'Time to find and filter an answer on the server, over 60 questions', unit: '' },
    { id: 'aud', icon: 'hash', name: 'Tamper detection', req: 'FR10, NFR3', what: 'Edit each entry of a 30-entry audit chain in turn. The check must flag exactly that entry', unit: 'caught' }
  ];
  var res = {};
  function frame() { return NX.reducedMotion() ? Promise.resolve() : new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 70); }); }); }

  function row(c) {
    var r = res[c.id], state = r === 'run' ? 'run' : r ? (r.skipped ? 'idle' : r.error ? 'part' : r.med != null ? 'ok' : r.n && r.ok === r.n ? 'ok' : 'part') : 'idle', pct = r && r.n && r.med == null ? Math.round(r.ok / r.n * 100) : 0, big = '';
    if (state === 'run') big = '<span class="spin"></span>';
    else if (r && r.skipped) big = '<small class="faint">Skipped</small>';
    else if (r && r.error) big = '<small style="color:var(--signal-strong)">Failed</small>';
    else if (r && r.med != null) big = '<b class="tnum">' + (r.med < 0.1 ? '<0.1' : r.med.toFixed(1)) + ' ms</b><small>median · p95 ' + (r.p95 < 0.1 ? '<0.1' : r.p95.toFixed(1)) + ' ms</small>';
    else if (r) big = '<b class="tnum">' + (r.n ? pct : 0) + '%</b><small>' + r.ok + ' of ' + r.n + ' ' + c.unit + '</small>';
    else big = '<small class="faint">Not run yet</small>';
    return '<div class="ev-row ' + state + '"><span class="tile-ic ' + (state === 'ok' ? 'ok' : state === 'part' ? 'warn' : '') + '">' + I(c.icon, 18) + '</span><div class="grow"><div class="row gap-8 wrap"><b>' + c.name + '</b><span class="badge muted">' + c.req + '</span></div><small>' + c.what + '</small>' + (r && r.skipped ? '<small class="ev-note">' + NX.esc(r.reason) + '</small>' : '') + (r && r.error ? '<small class="ev-note">' + NX.esc(r.error) + '</small>' : '') + (r && r.note ? '<small class="ev-note">' + NX.esc(r.note) + '</small>' : '') +
      (r && r.n && r.med == null && !r.skipped ? '<div class="bar" style="margin-top:10px;max-width:420px"><i style="--w:' + pct + '%;background:' + (r.ok === r.n ? 'var(--ok)' : 'var(--warn)') + '"></i></div>' : '') +
      (r && r.miss && r.miss.length ? '<details class="ev-miss"><summary>Show ' + r.miss.length + ' miss' + (r.miss.length > 1 ? 'es' : '') + '</summary><ul>' + r.miss.map(function (m) { return '<li>' + NX.esc(m) + '</li>'; }).join('') + '</ul></details>' : '') + '</div><div class="ev-big">' + big + '</div></div>';
  }
  function paint() { $('#ev-live').innerHTML = CK.map(row).join(''); }

  var running = false;
  async function run() {
    if (running) return; running = true; var b = $('#ev-run'); b.disabled = true; b.innerHTML = '<span class="spin"></span>Running…';
    res = {}; paint();
    for (var i = 0; i < CK.length; i++) {
      res[CK[i].id] = 'run'; paint(); await frame();
      try { res[CK[i].id] = (await A.post('/api/admin/evaluation', { check: CK[i].id })).result; }
      catch (e) { res[CK[i].id] = { error: e.message }; if (e.status === 401 || e.status === 0) { break; } }
      paint(); await frame();
    }
    var ran = CK.filter(function (c) { var r = res[c.id]; return r && r !== 'run' && !r.skipped; }), done = ran.filter(function (c) { var r = res[c.id]; return !r.error && (r.med != null || r.ok === r.n); }).length;
    b.disabled = false; b.innerHTML = I('refresh', 17) + 'Run again'; running = false;
    NX.toast(done + ' of ' + ran.length + ' checks passed completely.', { type: done === ran.length ? 'ok' : 'warn' });
  }
  $('#ev-run').addEventListener('click', run);

  /* plan + requirement map */
  var PLAN = [
    ['Retrieval accuracy', 'Share of questions where the top answer is the right record', 'A labelled question set from real users', 'Live check'],
    ['Classification accuracy', 'Share of uploads filed under the correct category', 'Real documents with human-checked labels', 'Live check'],
    ['Made-up facts', 'Share of answers that state a date or detail the record does not hold', 'Manual review of a sample of real answers', 'Live check'],
    ['Authorisation violations', 'Records shown to a role that should not see them', 'The same exhaustive test, plus an outside security review', 'Live check'],
    ['Latency', 'Time from question to grounded answer', 'Timing on the deployed service under load', 'Live check'],
    ['Tamper detection', 'Share of edited audit entries that the check catches', 'Run against a copy of production logs', 'Live check']
  ];
  $('#ev-plan').innerHTML = '<thead><tr><th>Metric</th><th>What it measures</th><th>What a full study adds</th><th>Status</th></tr></thead><tbody>' + PLAN.map(function (p) { return '<tr><td><b>' + p[0] + '</b></td><td>' + p[1] + '</td><td>' + p[2] + '</td><td><span class="badge ok">' + p[3] + '</span></td></tr>'; }).join('') + '</tbody>';
  var WH = [
    ['FR2', 'Upload and auto-categorise', 'vault.html', 'Vault', 'upload'], ['FR4', 'Ask in plain language', 'graph.html?ask=' + encodeURIComponent('When does my passport expire?'), 'Search or ask (Ctrl K)', 'search'], ['FR5', 'Continuity score and timeline', 'dashboard.html', 'Dashboard', 'target'],
    ['FR6', 'Declare an emergency, including as a trusted contact', 'emergency.html', 'Emergency mode', 'siren'], ['FR7', 'Rehearse without declaring', 'simulator.html', 'Scenario simulator', 'sparkles'],
    ['FR8, FR9', 'Rules filter every disclosure; admins edit them', 'policies.html', 'Access policies', 'key'], ['FR10, NFR3', 'Hash-chained audit with tamper check', 'audit.html', 'Audit trail', 'hash'],
    ['FR12', 'A contact sees only what their role permits', 'shared.html', 'Shared view', 'unlock'], ['NFR7', 'AI layer fails over to retrieval-only', 'admin.html', 'Admin overview', 'cpu']
  ];
  $('#ev-where').innerHTML = WH.map(function (w) { return '<a class="wh-card" href="' + w[2] + '"><span class="tile-ic sm">' + I(w[4], 16) + '</span><span class="grow"><b>' + w[1] + '</b><small>' + w[0] + ' · ' + w[3] + '</small></span>' + I('chevron-right', 16) + '</a>'; }).join('');
  NX.hydrateIcons($('#ev-where'));
  paint();
})();
