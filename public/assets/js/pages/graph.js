(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, $$ = NX.$$;
  var ALL = { person: true, document: true, asset: true, account: true, contact: true, deadline: true, event: true };
  /* the pills in the header: one kind of thing at a time, or everything. The owner stays on the map whichever is chosen. */
  var KINDSET = {
    all: ['All', ['document', 'asset', 'account', 'contact', 'deadline', 'event']],
    document: ['Documents', ['document']], account: ['Accounts', ['account']], asset: ['Assets', ['asset']], contact: ['People', ['contact']], deadline: ['Deadlines', ['deadline', 'event']]
  };
  var vis = Object.assign({}, ALL), pick = 'all';
  var g, sel = null, axCard = null;

  function visFor(k) { var v = { person: true }; Object.keys(ALL).forEach(function (t) { if (t !== 'person') v[t] = false; }); KINDSET[k][1].forEach(function (t) { v[t] = true; }); return v; }
  function pills() {
    $('#at-filter').innerHTML = Object.keys(KINDSET).map(function (k) { return '<button class="chip" type="button" data-k="' + k + '" aria-pressed="' + (pick === k) + '">' + KINDSET[k][0] + '</button>'; }).join('');
  }
  $('#at-filter').addEventListener('click', function (e) {
    var b = e.target.closest('[data-k]'); if (!b || b.dataset.k === pick) return;
    pick = b.dataset.k; vis = visFor(pick); pills(); g.setVisibleTypes(Object.assign({}, vis));
    g.select(g.sel && g.map[g.sel] && vis[g.map[g.sel].type] ? g.sel : null);
  });
  /* what each colour means, from the records that are actually here */
  function legend() {
    var cats = {}, has = {}; D.nodes.forEach(function (n) { has[n.type] = true; if (n.type === 'document') cats[n.cat || 'other'] = true; });
    var items = Object.keys(D.CATS).filter(function (k) { return cats[k]; }).map(function (k) { return '<span><i style="background:var(--c-' + k + ')"></i>' + D.CATS[k].label + '</span>'; });
    if (has.contact) items.push('<span><i style="background:var(--ink)"></i>People</span>');
    if (has.asset || has.account) items.push('<span><i style="background:var(--ink-2)"></i>Devices and accounts</span>');
    if (has.deadline || has.event) items.push('<span><i style="background:var(--warm)"></i>Deadline due</span>');
    $('#legend').innerHTML = items.join('');
  }

  function emptyInspector() { if (axCard) { axCard.destroy(); axCard = null; } var el = $('#inspect'); el.hidden = true; el.innerHTML = ''; el.classList.remove('sim'); }

  /* ---------- the card: what is tied to this, in a few words each ---------- */
  var KIND_ORDER = { contact: 0, account: 1, asset: 2, document: 3, deadline: 4, event: 5, x: 9 }, DEP_ORDER = { account: 0, contact: 1, asset: 2, document: 3, deadline: 4, event: 5, x: 9 };
  var REL = [
    [/nominee/i, 'Nominee'], [/treated by/i, 'Doctor'], [/represented by/i, 'Lawyer'], [/emergency contact/i, 'Emergency contact'], [/^friend$/i, 'Friend'], [/helpline for/i, 'Helpline'], [/sim from/i, 'Mobile carrier'],
    [/bought from|ordered by/i, 'Seller'], [/issued by/i, 'Issued by'], [/booked with/i, 'Booked with'], [/signed in on/i, 'Login'], [/sends otp/i, 'Reset codes'], [/backs up/i, 'Photos, files'], [/syncs with/i, 'Files'],
    [/recovers/i, 'Can reset'], [/kyc for/i, 'KYC'], [/paid from|billed on|refund to/i, 'Payments'], [/pays rent for/i, 'Rent'], [/linked to/i, 'Linked'], [/covers/i, 'Covers'], [/proves purchase of/i, 'Proof of purchase'],
    [/issued with|issued against/i, 'Issued with'], [/^holds$/i, 'Holds'], [/^owns$/i, 'Owner'], [/^insures$/i, 'Insures']
  ];
  function relText(rel, o) {
    if (o.date && /renews on|ends on|expires/i.test(rel)) { var d = NX.daysUntil(o.date); return NX.fmtDate(o.date) + ', ' + NX.dueText(d).toLowerCase(); }
    for (var i = 0; i < REL.length; i++) if (REL[i][0].test(rel)) return REL[i][1];
    return rel.charAt(0).toUpperCase() + rel.slice(1);
  }
  function tied(id) { var nb = D.neighbors(id), per = D.nodes.filter(function (x) { return x.type === 'person'; })[0]; return nb.filter(function (c) { return !per || c.id !== per.id; }); }
  function kickerText(n, t) {
    if (n.type === 'document') return D.cat(n).label + ', document';
    var kind = n.type === 'asset' && D.neighbors(n.id).some(function (c) { var o = D.node(c.id); return o && o.type === 'account'; }) ? 'Device' : D.TYPES[n.type].label;
    if (n.type === 'deadline' || n.type === 'event' || n.type === 'contact') return kind;
    return t.length ? kind + ', ' + t.length + (t.length === 1 ? ' thing depends on it' : ' things depend on it') : kind;
  }
  function rowHtml(c) {
    var o = D.node(c.id); if (!o) return '';
    var r = relText(c.rel, o), long = o.label.length + r.length > 34; /* a long name and a long date would squeeze each other: stack them */
    return '<button class="in-row' + (long ? ' stack' : '') + '" type="button" data-go="' + NX.esc(c.id) + '"><span class="ico">' + I(D.typeIcon(o), 15) + '</span>' + (long ? '<span class="nm">' + NX.esc(o.label) + '<small>' + NX.esc(r) + '</small></span>' : '<span class="nm">' + NX.esc(o.label) + '</span><span class="r">' + NX.esc(r) + '</span>') + '</button>';
  }
  var ROWS = 5;
  function showInspector(id) {
    if (simRes && id === simRoot) return;                                   /* a refresh in the middle of a simulation keeps it */
    if (simRes) { simRes = null; g.setSimFocus(null); g.setSim(null); }       /* picking another record ends it */
    var fresh = id !== sel; sel = id;
    var box = $('#inspect');
    if (!id) return emptyInspector();
    var n = D.node(id); if (!n) return emptyInspector();
    var ord = n.type === 'asset' || n.type === 'account' ? DEP_ORDER : KIND_ORDER; /* what depends on a device or account first; for a record, the people first */
    var t = tied(id).sort(function (a, b) { var A = D.node(a.id), B = D.node(b.id); return (ord[A ? A.type : 'x'] - ord[B ? B.type : 'x']) || 0; }), colr = g && g.map[id] ? g.map[id].color : 'var(--ink-3)';
    var key = NX.policy.key(n), roles = ['family', 'doctor', 'representative'], removable = ['asset', 'account', 'event', 'deadline'].indexOf(n.type) > -1 && !n.derived, more = '', sub = '';
    if (n.type === 'document') more += '<dl class="in-kv"><dt>Number</dt><dd class="mono">' + NX.esc(n.number || 'None') + '</dd><dt>Expires</dt><dd>' + (n.expires ? NX.fmtDate(n.expires) + ', ' + NX.dueText(NX.daysUntil(n.expires)).toLowerCase() : 'Does not expire') + '</dd></dl>';
    if (n.date) { var days = NX.daysUntil(n.date); sub = NX.fmtDate(n.date) + (days < 0 ? ', ' + Math.abs(days) + ' days ago' : ', in ' + days + ' days'); }
    if (n.sub && n.type !== 'document') more += '<dl class="in-kv"><dt>About</dt><dd>' + NX.esc(n.sub) + '</dd></dl>';
    if (n.type !== 'person') more += '<div class="in-h">Who can see it day to day</div><div class="in-perm">' + roles.map(function (r) { var p = NX.policy.perm(r, key, 'day'); return '<span class="perm ' + p + '">' + D.ROLES[r].label + ': ' + p + '</span>'; }).join('') + '</div>';
    var primary = n.type === 'document' ? '<a class="btn sm primary" href="vault.html?open=' + encodeURIComponent(n.id) + '">Open in vault</a>' : n.type === 'person' ? '' : '<button class="btn sm primary" id="sim-go" type="button">Simulate losing this</button>';
    var second = n.type === 'document' ? '<button class="btn sm ghost" id="sim-go" type="button">Simulate losing this</button>' : n.type === 'contact' ? '<a class="btn sm ghost" href="contacts.html">Manage</a>' : '';
    var sc = Object.keys(D.SCENARIOS).filter(function (k) { return D.SCENARIOS[k].root === id; })[0];
    if (sc) second += '<a class="btn sm ghost" href="simulator.html?s=' + sc + '">Run ' + NX.esc(D.SCENARIOS[sc].label.toLowerCase()) + ' drill</a>';
    box.hidden = false; box.classList.remove('sim');
    box.innerHTML = '<button class="icon-btn sm in-x" type="button" id="in-x" aria-label="Close details">' + I('x', 16) + '</button>' + (n.type === 'person' ? '' : '<button class="icon-btn sm in-dots" type="button" id="in-dots" aria-label="More for this record" aria-haspopup="menu">' + I('more', 16) + '</button>') +
      '<div class="in-k"><i class="kd" style="background:' + colr + '"></i>' + NX.esc(kickerText(n, t)) + '</div><h3>' + NX.esc(n.label) + '</h3>' + (sub ? '<p class="in-sub">' + NX.esc(sub) + '</p>' : '') +
      (t.length ? '<div class="in-rows">' + t.slice(0, ROWS).map(rowHtml).join('') + (t.length > ROWS ? '<div class="in-restwrap" hidden>' + t.slice(ROWS).map(rowHtml).join('') + '</div><button class="in-row in-moreb" type="button" id="in-rest"><span class="nm">' + (t.length - ROWS) + ' more</span><span class="r">Show</span></button>' : '') + '</div>' : (n.type === 'person' ? '' : '<p class="in-none">Nothing else is tied to this yet. Link it to a document or an account and it shows up here.</p>')) +
      (more ? '<button class="in-det" type="button" id="in-det" aria-expanded="false">Details</button><div class="in-more" hidden>' + more + '</div>' : '') +
      (NX.aiExplain && ['document', 'asset', 'account'].indexOf(n.type) > -1 ? '<div class="in-ai"></div>' : '') +
      '<div class="in-acts">' + primary + second + '</div>';
    NX.hydrateIcons(box);
    if (axCard) { axCard.destroy(); axCard = null; }
    var axHost = $('.in-ai', box); if (axHost) axCard = NX.aiExplain.mount(axHost, { kind: 'impact', id: n.id, label: 'Explain impact' });
    $('#in-x').addEventListener('click', function () { g.select(null); });
    var rest = $('#in-rest'); if (rest) rest.addEventListener('click', function () { var w = $('.in-restwrap', box); w.hidden = false; rest.remove(); });
    var det = $('#in-det'); if (det) det.addEventListener('click', function () { var m = $('.in-more', box), open = m.hidden; m.hidden = !open; det.setAttribute('aria-expanded', String(open)); det.textContent = open ? 'Hide details' : 'Details'; });
    var go = $('#sim-go'); if (go) go.addEventListener('click', function () { simulate(id); });
    var dots = $('#in-dots'); if (dots) dots.addEventListener('click', function () {
      var items = [{ label: 'Ask NEXUS about this', lead: I('sparkles', 15), onClick: function () { NX.ask.open('Tell me about ' + n.label); } }];
      if (removable) items.push({ label: 'Remove from Atlas', lead: I('trash', 15), sep: true, danger: true, onClick: function () { removeNode(n); } });
      NX.menu(dots, items, { label: 'More for ' + n.label });
    });
    if (fresh) revealOnPhone();
  }
  /* on a phone the map is taller than the screen; bring the card and its buttons up above the tab bar the first time a record is chosen */
  function revealOnPhone() {
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    var at = $('#atlas'); if (!at) return; var r = at.getBoundingClientRect();
    if (r.bottom <= window.innerHeight - 92) return;
    at.scrollIntoView({ block: 'end', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function removeNode(n) {
    NX.confirm({ title: 'Remove “' + NX.esc(n.label) + '”?', text: 'It and its links leave your Atlas. This is recorded in your audit log.', confirmLabel: 'Remove', danger: true }).then(function (ok) {
      if (ok) NX.api.del('/api/nodes/' + encodeURIComponent(n.id)).then(function (snap) { D.apply(snap); NX.toast('Removed from your Atlas'); }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
    });
  }
  $('#inspect').addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) g.select(b.dataset.go, true); });

  /* ---------- "Simulate losing this": the real graph, two steps out ---------- */
  var simRes = null, simRoot = null, simStep = null;
  var KIND_WORD = { account: ['account', 'accounts'], device: ['device', 'devices'], asset: ['asset', 'assets'], document: ['document', 'documents'], contact: ['person', 'people'], date: ['date', 'dates'] };
  function words(n, k) { return n + ' ' + KIND_WORD[k][n === 1 ? 0 : 1]; }
  function eta(min) { return min >= 90 ? (Math.round(min / 6) / 10) + ' hours' : min + ' minutes'; }
  function simulate(id, quiet) {
    var res = D.simulateLoss([id]); simRes = res; simRoot = id; simStep = null;
    g.setSimFocus(null); g.setSim(res.empty ? { roots: res.roots, d: (function () { var d = {}; res.roots.forEach(function (r) { d[r] = 0; }); return d; })() } : { roots: res.roots, d: res.depth }, quiet);
    paintSim();
  }
  function paintSim() {
    var r = simRes, box = $('#inspect'), root = D.node(simRoot); if (!r || !root) return;
    var lvl = { High: ['danger', 'High impact'], Medium: ['warn', 'Medium impact'], Low: ['muted', 'Low impact'] }[r.level];
    var kinds = ['account', 'device', 'asset', 'document', 'contact', 'date'].filter(function (k) { return r.counts[k]; }).map(function (k) { return words(r.counts[k], k); });
    var n = 0;
    box.hidden = false; box.classList.add('sim');
    box.innerHTML = '<button class="icon-btn sm in-x" type="button" id="in-x" aria-label="Back to details">' + I('x', 16) + '</button>' +
      '<div class="in-k"><i class="kd" style="background:var(--signal)"></i>If you lost this</div><h3>' + NX.esc(root.label) + '</h3>' +
      (r.empty ? '<p class="in-none">Nothing else is tied to this, so losing it would not reach anything else. It is still worth keeping up to date.</p>' :
        '<div class="sim-sum"><span class="badge ' + lvl[0] + '">' + lvl[1] + '</span><span class="tnum">' + r.affected.length + ' records</span><span class="faint">·</span><span>' + (r.critical.length ? r.critical.length + ' cannot wait' : 'nothing urgent') + '</span><span class="faint">·</span><span>about ' + eta(r.minutes) + '</span></div>' +
        '<p class="sim-lede">It reaches ' + kinds.join(', ') + ', one or two steps out. Everything stays as it is. This is only a picture.</p>' +
        (r.risks.length ? '<div class="in-h">What could go wrong</div><ul class="sim-risks">' + r.risks.slice(0, 4).map(function (k) { return '<li><i class="sev ' + k.sev + '"></i><span>' + NX.esc(k.text) + '</span></li>'; }).join('') + '</ul>' : '') +
        '<div class="in-h">What to do, in order</div>' + r.phases.filter(function (p) { return p.steps.length; }).map(function (p) {
          return '<div class="sim-ph"><div class="sim-phh">' + I(p.icon, 14) + '<b>' + p.label + '</b></div>' + p.steps.map(function (s) {
            n++; return '<button class="sim-step' + (simStep === s.id ? ' on' : '') + '" type="button" data-s="' + s.id + '"><span class="sn">' + n + '</span><span class="sb"><b>' + NX.esc(s.t) + '</b><small>' + NX.esc(s.why) + '</small></span><span class="se">' + (s.crit ? '<i class="now">Now</i>' : '') + '<small>' + s.eta + '</small></span></button>';
          }).join('') + '</div>';
        }).join('')) +
      '<div class="in-acts">' + (r.empty ? '' : '<button class="btn sm primary" id="sim-save" type="button">' + I('sparkles', 15) + 'Save as drill</button><button class="btn sm ghost" id="sim-copy" type="button">' + I('copy', 15) + 'Copy plan</button>') + '<button class="btn sm ghost" id="sim-back" type="button">Back to details</button></div>';
    NX.hydrateIcons(box);
    $('#in-x').addEventListener('click', leaveSim); $('#sim-back').addEventListener('click', leaveSim);
    $$('.sim-step', box).forEach(function (b) { b.addEventListener('click', function () {
      var on = simStep === b.dataset.s; simStep = on ? null : b.dataset.s;
      $$('.sim-step', box).forEach(function (x) { x.classList.toggle('on', x.dataset.s === simStep); });
      var st = simRes.steps.filter(function (s) { return s.id === simStep; })[0]; g.setSimFocus(st ? st.n : null);
    }); });
    var sv = $('#sim-save'); if (sv) sv.addEventListener('click', function () {
      NX.busy(sv, 'Saving…', function () { return NX.drills.save('', [simRoot]); }).then(function () { sv.disabled = true; sv.innerHTML = I('check', 15) + 'Saved as a drill'; NX.toast('Saved. Find it under Scenario drills.', { icon: 'sparkles' }); }, function () {});
    });
    var cp = $('#sim-copy'); if (cp) cp.addEventListener('click', function () {
      var txt = 'If I lost ' + root.label + ' (' + r.level.toLowerCase() + ' impact, about ' + eta(r.minutes) + ')\n' + r.phases.filter(function (p) { return p.steps.length; }).map(function (p) { return '\n' + p.label + '\n' + p.steps.map(function (s) { return '  - ' + s.t + (s.crit ? ' (now)' : '') + ' [' + s.eta + ']'; }).join('\n'); }).join('\n');
      try { navigator.clipboard.writeText(txt).then(function () { NX.toast('Plan copied'); }, function () { NX.toast('Copy is not available in this browser.', { type: 'info' }); }); } catch (e) { NX.toast('Copy is not available in this browser.', { type: 'info' }); }
    });
  }
  function leaveSim() {
    var id = simRoot; simRes = null; simStep = null; g.setSimFocus(null); g.setSim(null);
    if (id && g.map[id]) { g.select(id); } else { g.fit(); emptyInspector(); }
  }

  /* ---------- add something by hand ---------- */
  var KINDS = { asset: ['Asset', 'A laptop, a car, a flat. Anything you own that has paperwork.', 'box', 'Name', 'Dell XPS 15'], account: ['Account', 'A bank account, an email, a cloud login. Never store passwords here.', 'wallet', 'Name', 'HDFC savings account'], deadline: ['Deadline', 'Something that must happen by a date.', 'calendar', 'What is due', 'Renew car insurance'], event: ['Event', 'Something that happened, for your timeline.', 'flag', 'What happened', 'Bought the laptop'] };
  function addNode() {
    var docs = D.docs().slice().sort(function (a, b) { return a.label.localeCompare(b.label); }), type = 'asset';
    var body = document.createElement('div');
    function paint() {
      var k = KINDS[type], dated = type === 'deadline' || type === 'event';
      body.innerHTML = '<div class="chips" id="n-type" role="group" aria-label="What are you adding" style="margin-bottom:14px">' + Object.keys(KINDS).map(function (t) { return '<button class="chip" type="button" data-t="' + t + '" aria-pressed="' + (t === type) + '">' + I(KINDS[t][2], 15) + KINDS[t][0] + '</button>'; }).join('') + '</div><p class="muted" style="font-size:14px;margin-bottom:14px">' + k[1] + '</p>' +
        '<div class="field"><label for="n-name">' + k[3] + '</label><input class="input" id="n-name" maxlength="80" placeholder="' + k[4] + '" autocomplete="off"><span class="err">Give it a name of at least two letters.</span></div>' +
        '<div class="field"><label for="n-sub">Detail (optional)</label><input class="input" id="n-sub" maxlength="80" placeholder="' + (dated ? 'Policy number, provider, anything useful' : 'Model, provider, where it is kept') + '" autocomplete="off"></div>' +
        (dated ? '<div class="field"><label for="n-date">Date</label><input class="input" id="n-date" type="date"><span class="err">Pick a date.</span></div>' : '') +
        (docs.length ? '<div class="field"><label>Link to documents (optional)</label><div class="n-links" style="max-height:170px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:6px">' + docs.map(function (d) { return '<label class="tf" style="padding:6px 8px"><input type="checkbox" value="' + NX.esc(d.id) + '"><span class="grow">' + NX.esc(d.label) + '</span><span class="faint" style="font-size:12px">' + D.cat(d).label + '</span></label>'; }).join('') + '</div><span class="hint">Up to six. Linked records show up together when you search.</span></div>' : '');
      NX.hydrateIcons(body);
    }
    paint();
    body.addEventListener('click', function (e) { var b = e.target.closest('[data-t]'); if (b) { var v = { n: $('#n-name', body).value, s: $('#n-sub', body).value }; type = b.dataset.t; paint(); $('#n-name', body).value = v.n; $('#n-sub', body).value = v.s; } });
    NX.dialog({
      title: 'Add to your graph', body: body, size: 'sm',
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Add', kind: 'primary', onClick: function (api, btn) {
        var name = $('#n-name', body), date = $('#n-date', body), bad = false;
        name.closest('.field').classList.toggle('invalid', name.value.trim().length < 2); bad = name.value.trim().length < 2;
        if (date) { date.closest('.field').classList.toggle('invalid', !date.value); bad = bad || !date.value; }
        if (bad) return false;
        var links = NX.$$('.n-links input:checked', body).map(function (i) { return i.value; }).slice(0, 6);
        NX.busy(btn, 'Adding…', function () { return NX.api.post('/api/nodes', { type: type, label: name.value.trim(), sub: $('#n-sub', body).value.trim(), date: date ? date.value : undefined, links: links }); }).then(function (snap) {
          D.apply(snap); api.close(); NX.toast('Added to your graph'); setTimeout(function () { if (g.map[snap.node.id]) g.select(snap.node.id, true); }, 120);
        }, function () {});
        return false;
      } }]
    });
  }
  $('#add-node').addEventListener('click', addNode);

  /* ---------- the canvas ---------- */
  function overlay() {
    var wrap = $('#atlas'), el = $('#g-empty'), empty = D.isEmpty();
    if (empty && !el) { el = NX.h('<div id="g-empty" class="empty" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:2;text-align:center"></div>'); wrap.appendChild(el); }
    if (el) { el.hidden = !empty; if (empty) { el.innerHTML = I('graph', 36) + '<h4>Your Atlas is empty</h4><p style="max-width:34ch">Every document you upload becomes a node, and NEXUS links it to the people, assets and deadlines it belongs with.</p><div class="row gap-8 wrap" style="justify-content:center;margin-top:12px"><a class="btn primary" href="vault.html?upload=1">' + I('upload', 16) + 'Upload a document</a></div>'; NX.hydrateIcons(el); } }
  }
  g = new NX.Graph($('#gcanvas'), {
    nodes: D.nodes, edges: D.edges, labels: 'auto', padding: 44, nodeScale: 1.2, link: 84, fitMax: 1.3, onSelect: showInspector,
    camera: true, flow: true, ambient: true, drift: 3.4, hubDeg: 4, edgeLabels: false,
    fitInset: function (gr) { return gr.w >= 760 ? { r: Math.round(gr.w * 0.19) } : null; },
    dueSoon: function (n) { var d = n.date ? NX.daysUntil(n.date) : null; return d != null && d >= -7 && d <= 60; },   /* amber only while a date is close */
    frame: function () { /* the part of the map no card covers */
      if (!g.sel && !g.sim) return null;
      var phone = window.matchMedia('(max-width: 760px)').matches; return phone ? { b: Math.round($('#atlas').clientHeight * 0.5) } : { r: g.sim ? 410 : 360 };
    }
  });
  pills(); legend(); overlay(); emptyInspector();
  function count() { var n = D.nodes.length, e = D.edges.length; $('#gl-sub').textContent = n ? n + (n === 1 ? ' record, ' : ' records, ') + e + (e === 1 ? ' link' : ' links') + '. See what depends on what.' : 'See what depends on what.'; }
  count();
  $('#z-in').onclick = function () { g.zoomBy(1.25); }; $('#z-out').onclick = function () { g.zoomBy(0.8); }; $('#z-fit').onclick = function () { g.fit(); };
  var paused = false;
  $('#z-pause').onclick = function () { paused = !paused; g.setPaused(paused); this.innerHTML = I(paused ? 'play' : 'pause', 16); this.setAttribute('aria-label', paused ? 'Resume layout' : 'Pause layout'); };
  $('#lbl').addEventListener('click', function () { var on = this.getAttribute('aria-pressed') !== 'true'; this.setAttribute('aria-pressed', on); g.o.labels = on ? 'always' : 'auto'; g.draw(); });
  $('#gq').addEventListener('input', NX.debounce(function (e) { g.setQuery(e.target.value); }, 120));
  /* Find folds away into a button, so the legend keeps the row */
  var finder = $('#at-find'), gq = $('#gq'), gfind = $('#gfind');
  function findOpen(on) { finder.classList.toggle('open', on); gfind.setAttribute('aria-expanded', String(on)); gq.tabIndex = on ? 0 : -1; if (on) gq.focus(); else { gq.value = ''; g.setQuery(''); } }
  gfind.addEventListener('click', function () { findOpen(!finder.classList.contains('open')); });
  gq.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); findOpen(false); gfind.focus(); } });
  gq.addEventListener('blur', function () { if (!gq.value) findOpen(false); });

  /* the graph follows the server: uploads, edits, accepted invitations, emergencies */
  var rt = 0;
  document.addEventListener('nx:state', function (e) {
    if (e.detail && (e.detail.key === 'notifications' || e.detail.key === 'drill' || e.detail.key === 'policy')) return;
    clearTimeout(rt); rt = setTimeout(function () {
      var keep = sel, was = simRes ? simRoot : null; g.load(D.nodes, D.edges); g.setVisibleTypes(Object.assign({}, vis)); g.resize();
      legend(); overlay(); count();
      if (was && g.map[was]) { g.sel = was; simulate(was, true); }              /* a change in the middle of a simulation redraws it, without replaying the wave */
      else if (keep && g.map[keep]) { simRes = null; g.setSim(null); g.select(keep, false, true); } else { simRes = null; g.setSim(null); sel = null; emptyInspector(); }
    }, 80);
  });

  /* a record picked in an answer (Ctrl K) opens here without leaving the page */
  document.addEventListener('nx:ask-go', function (e) { var id = e.detail && e.detail.id; if (id && g.map[id]) { e.preventDefault(); setTimeout(function () { g.select(id, true); }, 260); } });
  var f = new URLSearchParams(location.search).get('focus');
  if (f && g.map[f]) setTimeout(function () { g.select(f, true); }, 80);
  if (new URLSearchParams(location.search).get('add')) addNode();
})();
