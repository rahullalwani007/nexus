/* NEXUS — Emergency Hub, first tab: Declare emergency.
   Idle: choose what happened (five scenarios, or describe your own), add a note, declare. Active: the live checklist, who can see more and what
   they were told, a request to approve, and the controls — Crisis Link, Stand down, Resolve. The emergency card and the drills are the other two tabs.
   Everything real happens on the server; this page draws it, keeps the clocks moving and sends the owner's choices. */
(function () {
  var NX = window.NX, D = NX.data, E = NX.engine, I = NX.icon, $ = NX.$, esc = NX.esc, root = $('#em-root');
  var qs = new URLSearchParams(location.search), pick = qs.get('s'); if (!D.SCENARIOS[pick] && pick !== 'custom') pick = null;
  var note = '', cu = { reason: '', keys: null, notify: null, letters: false }, aiBox = { text: String(qs.get('d') || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 600) }, aiCard = null, sig = '', tick = 0, seen = null, build = false, crisis, snap = null, closed = null, openStep = {};
  var CARDS = Object.keys(D.SCENARIOS).map(function (k) { return { k: k, label: D.SCENARIOS[k].label, icon: D.SCENARIOS[k].icon, blurb: D.SCENARIOS[k].blurb }; }).concat([{ k: 'custom', label: 'Custom emergency', icon: 'sliders', blurb: 'Describe it, choose what opens and who is told' }]);

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clock(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); }
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function mins(n) { return n >= 90 ? Math.round(n / 6) / 10 + ' hours' : n + ' min'; }
  function active() { return D.contacts().filter(function (c) { return c.status === 'active'; }); }
  function sameDay(ts) { var a = new Date(ts), b = new Date(); return a.toDateString() === b.toDateString(); }
  function when(ts) { return (sameDay(ts) ? 'today at ' : NX.fmtDate(ts) + ' at ') + NX.fmtTime(ts); }

  /* who is on a checklist row: the contact the step names, or you */
  function assignee(s) {
    for (var i = 0; i < (s.n || []).length; i++) {
      var id = s.n[i]; if (id === 'contacts:emergency') return 'Your circle';
      var n = D.node(id); if (n && (n.type === 'person' || n.type === 'contact')) return n.label;
    }
    return 'You';
  }

  /* ================= idle: choose, describe, declare ================= */
  function keyChips() {
    var on = cu.keys || [];
    return D.POLICY_KEYS.map(function (k) { return '<button type="button" class="chip" data-key="' + k.key + '" aria-pressed="' + (on.indexOf(k.key) > -1) + '">' + I(k.icon, 14) + k.label + '</button>'; }).join('');
  }
  function toldRows() {
    var ord = D.callOrder(), pol = NX.policy.all(), sel = cu.notify || ord.filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }).map(function (c) { return c.id; }), keys = cu.keys || [];
    if (!ord.length) return '<p class="eh-p">Nobody has accepted an invitation yet, so nobody would be told. The checklist still works. <a href="contacts.html?add=1">Invite someone</a>.</p>';
    return ord.map(function (c) {
      var op = E.whatOpens(pol, c.role, keys.length ? keys : null);
      return '<label class="eh-told"><input type="checkbox" data-notify="' + esc(c.id) + '"' + (sel.indexOf(c.id) > -1 ? ' checked' : '') + '><span class="bx">' + I('check', 13) + '</span>' + NX.avatar(c.name, 30) + '<span class="t">' + esc(c.name) + '<small>' + esc(c.relation || E.ROLES[c.role].label) + ' · ' + (keys.length ? (op.none ? 'Nothing more than usual' : esc(op.text)) : 'Choose what opens') + '</small></span></label>';
    }).join('');
  }
  function customPanel() {
    return '<div class="eh-cu" id="eh-cu"><div id="eh-ai"></div><div class="field"><label for="cu-reason">What is happening?</label><input class="input" id="cu-reason" maxlength="80" autocomplete="off" placeholder="For example: car accident on the highway" value="' + esc(cu.reason) + '"></div>' +
      '<div class="eh-lab">Which records should open?</div><div class="eh-keys" id="cu-keys">' + keyChips() + '</div>' +
      '<div class="eh-lab">Who is told, in call order</div><div class="eh-tolds" id="cu-told">' + toldRows() + '</div>' +
      '<p class="eh-fine">Each person sees only what their role already allows in an emergency. Choosing a kind of record here never opens more than your sharing rules.</p>' +
      '<label class="eh-tick"><input type="checkbox" id="cu-letters"' + (cu.letters ? ' checked' : '') + '><span class="bx">' + I('check', 13) + '</span><span class="t">Also open my sealed letters<small>Off unless you tick it. Letters set to open in an emergency are then delivered to their people.</small></span></label>' +
      '<p class="eh-err" id="cu-err" role="alert" hidden></p></div>';
  }
  function bullets() {
    var ord = D.callOrder().filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }), custom = pick === 'custom', fam = ord[0];
    var sel = custom && cu.notify ? ord.filter(function (c) { return cu.notify.indexOf(c.id) > -1; })[0] : fam;
    var b = [custom ? 'Only the kinds of record you choose open, and only as far as each person’s role allows.' : 'People you pre-approved get wider access, for as long as it lasts.',
      sel ? 'Your circle is told in call order, starting with ' + esc(sel.name) + '. Each person has ' + E.ESC_WAIT_MIN + ' minutes to answer before the next is told.' : 'Nobody has accepted an invitation yet, so nobody will be told. The checklist still works.',
      'A live checklist opens for everyone who can help.', 'Every step is written to the audit log.'];
    if (NX.location.get().on) b.push('Your place is saved with the alert, and shown only to family and emergency contacts.');
    return b.map(function (t) { return '<div class="eh-bul"><i></i><span>' + t + '</span></div>'; }).join('');
  }
  function renderIdle(em) {
    var cards = CARDS.map(function (c) {
      return '<button class="eh-sc' + (c.k === pick ? ' on' : '') + '" type="button" role="radio" aria-checked="' + (c.k === pick) + '" data-k="' + c.k + '"><span class="ico">' + I(c.icon, 17) + '</span><b>' + esc(c.label) + '</b><span class="d">' + esc(c.blurb) + '</span></button>';
    }).join('');
    var last = em.last ? '<div class="eh-lastrow"><span class="ico">' + I('check-circle', 16) + '</span><div class="grow"><b>' + (em.last.outcome === 'cancelled' ? 'Last emergency stood down' : 'Last emergency resolved') + '</b><span>' + esc(em.last.label || (D.SCENARIOS[em.last.scenario] || {}).label || 'Emergency') + ' · open for ' + clock(em.last.ended - em.last.since) + ' · ' + NX.relTime(em.last.ended) + '. Access is back to normal and the audit entry is sealed.</span></div><a class="btn sm ghost" href="audit.html">View audit log</a></div>' : '';
    root.innerHTML = '<div class="page-head"><div><h1>Emergency Hub</h1><p>Declare a crisis, rehearse one, and keep an emergency card ready.</p></div><div class="page-actions"></div></div>' +
      '<div class="eh-grid"><div class="eh-main"><h3 class="eh-h">What happened?</h3><div class="eh-scs" role="radiogroup" aria-label="What happened">' + cards + '</div>' +
      '<div id="eh-cu-host">' + (pick === 'custom' ? customPanel() : '') + '</div>' +
      '<label class="eh-lab" for="em-note">A short note for your circle</label><textarea class="input eh-note" id="em-note" rows="1" maxlength="400" placeholder="Where you are, what you have done, who is with you"></textarea>' +
      '<div class="eh-go"><button class="btn eh-declare" id="declare" type="button"' + (pick ? '' : ' disabled aria-describedby="eh-pickhint"') + '>' + I('siren', 17) + 'Declare emergency</button><span class="eh-fine" id="eh-pickhint"' + (pick ? ' hidden' : '') + '>Choose what happened first.</span></div>' +
      last + (D.isEmpty() ? '<div class="eh-fine" style="margin-top:18px">' + I('info', 14) + ' Your vault is empty, so the checklist will be generic. <a href="vault.html?upload=1">Add a few documents</a> and it will name your own records.</div>' : '') + '</div>' +
      '<aside class="eh-side"><h3 class="eh-h">When you declare</h3><div class="eh-buls" id="eh-buls">' + bullets() + '</div>' + NX.hubLoc.compact() + NX.hubSwitch.html() + '<div id="acc-host" class="eh-acc"></div></aside></div>';
    if (note) $('#em-note').value = note;
    NX.hydrateIcons(root); NX.access.mount(); NX.hubLoc.mount(root); NX.hubSwitch.mount(root);
    wireIdle();
  }
  function wireIdle() {
    var grid = root.querySelector('.eh-scs');
    grid.addEventListener('click', function (e) {
      var b = e.target.closest('[data-k]'); if (!b) return; pick = b.dataset.k;
      grid.querySelectorAll('.eh-sc').forEach(function (x) { var on = x.dataset.k === pick; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
      $('#eh-cu-host').innerHTML = pick === 'custom' ? customPanel() : ''; if (pick === 'custom') { NX.hydrateIcons($('#eh-cu-host')); wireCustom(); setTimeout(function () { var r = $('#cu-reason'); if (r) r.focus(); }, 40); }
      $('#declare').disabled = false; $('#eh-pickhint').hidden = true; $('#eh-buls').innerHTML = bullets();
    });
    var nt = $('#em-note'); nt.addEventListener('input', function () { note = nt.value; autosize(nt); }); autosize(nt);
    $('#declare').addEventListener('click', confirmDeclare);
    if (pick === 'custom') wireCustom();
  }
  function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(160, Math.max(52, t.scrollHeight + 2)) + 'px'; }
  function wireCustom() {
    var host = $('#eh-cu'); if (!host) return;
    $('#cu-reason').addEventListener('input', function (e) { cu.reason = e.target.value; });
    /* "Describe what happened": suggests records and a checklist. It never fills in who is told or what opens, and declares nothing. */
    if (aiCard) aiCard.destroy();
    aiCard = NX.scenarioAI ? NX.scenarioAI.mount($('#eh-ai'), { review: true, store: aiBox, useReason: function (t) { cu.reason = String(t || '').slice(0, 80); var r = $('#cu-reason'); if (r) { r.value = cu.reason; $('#cu-err').hidden = true; } } }) : null;
    host.addEventListener('click', function (e) {
      var k = e.target.closest('[data-key]'); if (!k) return; var on = cu.keys || []; cu.keys = on.indexOf(k.dataset.key) > -1 ? on.filter(function (x) { return x !== k.dataset.key; }) : on.concat(k.dataset.key);
      k.setAttribute('aria-pressed', cu.keys.indexOf(k.dataset.key) > -1); $('#cu-told').innerHTML = toldRows(); NX.hydrateIcons($('#cu-told')); $('#cu-err').hidden = true;
    });
    host.addEventListener('change', function (e) {
      var n = e.target.closest('[data-notify]');
      if (n) {
        var cur = cu.notify || D.callOrder().filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }).map(function (c) { return c.id; });
        cu.notify = n.checked ? cur.concat(n.dataset.notify).filter(function (x, i, a) { return a.indexOf(x) === i; }) : cur.filter(function (x) { return x !== n.dataset.notify; });
        $('#eh-buls').innerHTML = bullets();
      }
      if (e.target.id === 'cu-letters') cu.letters = e.target.checked;
    });
  }
  function customSpec() { return { reason: cu.reason, keys: cu.keys || [], notify: cu.notify || undefined }; }

  function confirmDeclare() {
    if (!pick) return;
    var custom = pick === 'custom', spec = null, err = $('#cu-err');
    if (custom) {
      spec = D.customEmergency(customSpec());
      if (spec.error) { if (err) { err.textContent = spec.error; err.hidden = false; } var f = !(cu.reason || '').trim() || cu.reason.trim().length < 3 ? $('#cu-reason') : $('#cu-keys .chip'); if (f) f.focus(); return; }
    }
    var r = custom ? D.runScenario('custom', { custom: spec }) : D.runScenario(pick), sc = custom ? { label: spec.label } : D.SCENARIOS[pick];
    var ord = D.callOrder().filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }), told = custom ? ord.filter(function (c) { return spec.notify.indexOf(c.id) > -1; }) : ord;
    var others = active().filter(function (c) { return !(c.role === 'family' || c.role === 'emergency') && (!custom || spec.notify.indexOf(c.id) > -1); });
    var li = function (ic, t) { return '<li>' + I(ic, 17) + '<span>' + t + '</span></li>'; };
    var items = [li('search', 'Build a checklist of <b>' + r.steps.length + ' steps</b> (' + r.critical.length + ' critical)' + (r.affected.length ? ' from <b>' + r.affected.length + ' linked records</b>.' : '.'))];
    if (custom) items.push(li('unlock', 'Open <b>' + spec.keys.map(function (k) { return (D.POLICY_KEYS.filter(function (p) { return p.key === k; })[0] || {}).label.toLowerCase(); }).join(', ') + '</b>, only as far as each person’s role allows.'));
    else items.push(li('unlock', 'Widen access, as your rules allow, for the people you pre-approved.'));
    items.push(li('users', told.length || others.length ? 'Tell <b>' + told.map(function (c) { return esc(first(c.name)); }).join(', then ') + '</b> in call order' + (told.length > 1 ? ', ' + E.ESC_WAIT_MIN + ' minutes apart unless someone answers' : '') + (others.length ? '. ' + others.map(function (c) { return esc(first(c.name)); }).join(' and ') + ' ' + (others.length > 1 ? 'are' : 'is') + ' told at once' : '') + '.' : 'Nobody has accepted an invitation yet, so nobody is told.'));
    if (NX.location.get().on) items.push(li('map-pin', 'Save your place so family and emergency contacts can find you.'));
    items.push(li('hash', 'Write every action to the audit log.'));
    if (custom && cu.letters) items.push(li('mail', 'Open sealed letters that are set to open in an emergency.'));
    NX.dialog({
      title: 'Declare: ' + esc(sc.label.toLowerCase()), sub: 'Please confirm. This alerts your trusted contacts.', body: '<ul class="confirm-list">' + items.join('') + '</ul>',
      actions: [{ label: 'Not now', kind: 'ghost' }, { label: I('siren', 17) + 'Confirm and declare', kind: 'signal', onClick: function (api, btn) {
        var payload = { note: note || '' }; if (custom) { payload.custom = spec; payload.letters = !!cu.letters; }
        NX.busy(btn, 'Declaring…', function () { return NX.emergency.declare(pick, payload); }).then(function () { api.close(); note = ''; NX.location.after('emergency'); NX.toast('Emergency declared. Your checklist is ready.', { type: 'warn', icon: 'siren' }); }, function () {});
        return false;
      } }]
    });
  }

  /* ================= active ================= */
  function who(em, esc2) {
    var pol = NX.policy.all(), ack = em.ackBy || '', steps = {}, prevName = {}; if (esc2) esc2.steps.forEach(function (s, i) { steps[s.id] = s; if (i) prevName[s.id] = esc2.steps[i - 1].name; });
    var ids = em.custom ? em.custom.notify || [] : null, keys = em.scope || null;
    var people = D.contacts().filter(function (c) { return c.status === 'active'; }).slice().sort(function (a, b) { var ia = esc2 ? esc2.steps.findIndex(function (s) { return s.id === a.id; }) : -1, ib = esc2 ? esc2.steps.findIndex(function (s) { return s.id === b.id; }) : -1; return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a.priority || 99) - (b.priority || 99); });
    return people.map(function (c) {
      var op = E.whatOpens(pol, c.role, keys), st = steps[c.id], chip, tone = '';
      if (ack && c.name === ack) { chip = 'Opened the checklist'; tone = ' w'; }
      else if (st && st.state === 'told') chip = 'Told ' + NX.relTime(st.at);
      else if (st && st.state === 'next') chip = 'Told in ' + mins(Math.max(1, Math.ceil((st.at - D.now()) / 60000)));
      else if (st && st.state === 'later') chip = 'Told after ' + first(prevName[c.id]);
      else if (st && st.state === 'stopped') chip = 'No need: ' + first(ack) + ' answered';
      else if (ids && ids.indexOf(c.id) < 0) chip = 'Not told';
      else if ((em.notified || []).indexOf(c.name) > -1) chip = 'Told ' + NX.relTime(em.since);
      else chip = 'Told';
      var line = op.none ? (E.whatOpens(pol, c.role, null).text === 'Everything, as before' ? 'Everything, as before' : 'Nothing more than usual') : op.text;
      return '<div class="eh-cr">' + NX.avatar(c.name, 36) + '<div class="t">' + esc(c.name) + '<span>' + esc(line) + '</span></div><span class="st' + tone + '">' + esc(chip) + '</span></div>';
    }).join('') || '<p class="eh-p">Nobody has accepted an invitation yet, so no one has wider access. <a href="contacts.html?add=1">Invite someone</a>.</p>';
  }
  function escLine(em, esc2) {
    if (!esc2 || !esc2.steps.length) return '';
    if (esc2.stopped && em.ackBy) return '<p class="eh-esc"><b>' + esc(first(em.ackBy)) + ' answered.</b> They opened the checklist, so no one else is called.</p>';
    if (esc2.next) return '<p class="eh-esc"><b>Calling in order.</b> Next, ' + esc(esc2.next.name) + ' is told in ' + mins(esc2.minutesToNext) + ' unless someone answers.</p>';
    return '<p class="eh-esc"><b>Everyone in your call order has been told.</b></p>';
  }
  function crisisHtml(em) {
    var c = crisis;
    if (c === undefined) return '<div class="eh-ctlr"><span class="ico">' + I('link', 17) + '</span><div class="grow"><b>Crisis Link</b><small>Loading…</small></div></div>';
    if (c && c.status === 'active') {
      var left = c.maxViews ? Math.max(0, c.maxViews - c.views) : null;
      return '<div class="eh-ctlr"><span class="ico">' + I('link', 17) + '</span><div class="grow"><b>Crisis Link is on</b><small>' + (left != null ? left + ' of ' + c.maxViews + ' opens left · ' : '') + (c.expires ? 'ends ' + NX.fmtDate(c.expires) + ' ' + NX.fmtTime(c.expires) : 'no end date') + '</small></div><button class="btn sm ghost" type="button" id="cl-copy">' + I('copy', 14) + 'Copy link</button><button class="btn sm ghost" type="button" id="cl-off">Turn off</button></div>';
    }
    return '<div class="eh-ctlr"><span class="ico">' + I('link', 17) + '</span><div class="grow"><b>Crisis Link</b><small>Your emergency card as a page for whoever is helping, behind a 6-digit passcode.</small></div><button class="btn sm primary" type="button" id="cl-new">' + I('link', 14) + 'Create</button></div>';
  }
  function paintFeed(em) {
    var el = $('#feed'); if (!el) return;
    var feed = NX.audit.entries().filter(function (e) { return e.ts >= em.since - 1000; }).slice(-6).reverse();
    el.innerHTML = '<h3 class="eh-h">Live feed</h3>' + (feed.length ? feed.map(function (e) { var h = NX.humanAudit(e); return '<div class="eh-feed"><span class="ico">' + I(h[1], 14) + '</span><span class="grow">' + esc(h[0]) + '</span><small>' + NX.relTime(e.ts) + '</small></div>'; }).join('') : '<p class="eh-p">Actions will appear here as they happen.</p>');
    NX.hydrateIcons(el);
  }
  function packet(em, r) {
    var cd = NX.cardInfo.data(), sc = NX.emergency.scenario(em), done = em.done || [], li = function (t) { return '<li>' + t + '</li>'; };
    var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>NEXUS emergency packet</title><style>body{font:15px/1.5 system-ui,Segoe UI,sans-serif;max-width:760px;margin:32px auto;padding:0 18px;color:#111}h1{margin:0 0 4px}h2{margin:28px 0 8px;border-bottom:2px solid #111;padding-bottom:4px}li{margin:6px 0}small{color:#555}.c{border:2px solid #b45309;border-radius:12px;padding:14px 16px}.k{color:#b45309;font-weight:700}</style></head><body>' +
      '<h1>' + esc(sc.label) + '</h1><small>Packet for ' + esc(D.user().name) + ', prepared ' + esc(NX.fmtDate(Date.now()) + ' ' + NX.fmtTime(Date.now())) + '. Keep it somewhere you can reach without internet.</small>' +
      (cd ? '<h2>Emergency card</h2><div class="c"><b>' + esc(cd.name) + '</b><br>Blood group: ' + esc(cd.blood || 'not on file') + '<br>Allergies: ' + esc(cd.allergies || 'not on file') + (cd.meds ? '<br>Medication: ' + esc(cd.meds) : '') + (cd.cover ? '<br>Health cover: ' + esc(cd.cover) : '') + (cd.phone ? '<br>Phone: ' + esc(cd.phone) : '') + (cd.note ? '<br>Note: ' + esc(cd.note) : '') + '</div>' : '') +
      '<h2>Who to call</h2><ul>' + (D.callOrder().length ? D.callOrder().map(function (p) { return li('<b>' + esc(p.name) + '</b> · ' + esc(p.relation || p.role)); }).join('') : li('No trusted contacts yet.')) + '</ul>' +
      '<h2>Checklist</h2><ul style="list-style:none;padding-left:0">' + r.steps.map(function (s) { return li((done.indexOf(s.id) > -1 ? '&#9745; ' : '&#9744; ') + (s.crit ? '<span class="k">Critical.</span> ' : '') + esc(s.t) + ' <small>(' + esc(s.eta) + ')<br>' + esc(s.why) + '</small>'); }).join('') + '</ul>' +
      '<h2>Documents you will need</h2><ul>' + r.docs.map(function (id) { var n = D.node(id); return n ? li(esc(n.label) + (n.number ? ' · ' + esc(n.number) : '') + (n.expires ? ' · expires ' + esc(NX.fmtDate(n.expires)) : '')) : ''; }).join('') + '</ul></body></html>';
    NX.download('nexus-emergency-packet.html', html, 'text/html');
  }

  function renderActive(em, isClosed) {
    var sc = NX.emergency.scenario(em), r = D.runEmergency(em), steps = r.steps, done = em.done || [], total = steps.length || 1;
    var critLeft = r.critical.filter(function (s) { return done.indexOf(s.id) < 0; }).length, ready = !critLeft, esc2 = NX.emergency.escalation(em);
    var by = em.by === D.user().name ? 'you' : esc(em.by || 'someone');
    var elapsed = clock((isClosed ? closed.ended : Date.now()) - em.since);
    var banner = '<div class="eh-banner' + (isClosed ? ' is-closed' : '') + '"><span class="eh-pd"></span><div><b>' + (isClosed ? (closed.outcome === 'cancelled' ? 'Emergency stood down' : 'Emergency resolved') : 'Emergency is active') + '</b><div class="sub">' + esc(sc.label) + '. Declared by ' + by + ' ' + when(em.since) + '.' + (em.ctx && em.ctx.note ? ' “' + esc(em.ctx.note) + '”' : '') + '</div></div><span class="st ' + (isClosed ? '' : 'a') + '" id="em-t">' + elapsed + ' elapsed</span></div>';
    var rows = steps.map(function (s, i) {
      var d = done.indexOf(s.id) > -1, ex = !!openStep[s.id];
      return '<div class="eh-item' + (d ? ' done' : '') + (ex ? ' open' : '') + (build ? ' new' : '') + '"' + (build ? ' style="--i:' + i + '"' : '') + '><div class="eh-row"><label class="eh-ck" aria-label="' + (d ? 'Mark not done: ' : 'Mark done: ') + esc(s.t) + '"><input type="checkbox" data-id="' + s.id + '"' + (d ? ' checked' : '') + (isClosed ? ' disabled' : '') + '><span class="bx">' + I('check', 14) + '</span></label><button class="eh-t" type="button" data-more="' + s.id + '" aria-expanded="' + ex + '">' + esc(s.t) + '</button>' + (s.crit && !d ? '<span class="eh-crit">Critical</span>' : '') + '<span class="eh-as">' + esc(assignee(s)) + '</span></div>' +
        '<div class="eh-more"' + (ex ? '' : ' hidden') + '><p>' + esc(s.why) + '</p><div class="eh-chips">' + (s.n || []).filter(function (n) { return n.indexOf('contacts:') !== 0; }).map(function (n) { return NX.chip(n, { href: false }); }).join('') + '<span class="eh-eta">' + esc(s.eta) + '</span></div></div></div>';
    }).join('');
    var left = '<div class="eh-hd"><h3 class="eh-h">Live checklist</h3><span class="eh-cnt" id="pc">' + done.filter(function (x) { return steps.some(function (s) { return s.id === x; }); }).length + ' of ' + steps.length + ' done</span></div><div class="eh-prog"><i style="width:' + Math.round(done.filter(function (x) { return steps.some(function (s) { return s.id === x; }); }).length / total * 100) + '%"></i></div><div class="eh-list">' + rows + '</div>' +
      (r.docs.length ? '<h3 class="eh-h" style="margin-top:34px">Documents you will need</h3><div class="eh-docs">' + r.docs.map(function (id) { return NX.chip(id); }).join('') + '</div><div class="eh-btns"><button class="btn sm ghost" type="button" id="packet">' + I('download', 15) + 'Download offline packet</button></div>' : '') +
      '<div id="feed" class="eh-feedbox"></div>';
    var ctl = isClosed ? '<div class="eh-closed"><p class="eh-p">' + (closed.outcome === 'cancelled' ? 'You stood this down. Everything it opened was taken back, and a Crisis Link made during it is off.' : 'This is resolved. Access is back to your day-to-day rules, and a Crisis Link made during it is off.') + ' The audit entry is sealed.</p><div class="eh-btns"><button class="btn sm primary" type="button" id="back-idle">Back to Declare emergency</button><a class="btn sm ghost" href="audit.html">View audit log</a></div></div>' :
      '<h3 class="eh-h" style="margin-top:34px">Controls</h3><div class="eh-ctl"><div id="eh-crisis">' + crisisHtml(em) + '</div><div class="eh-ctlr"><span class="ico">' + I('lock', 17) + '</span><div class="grow"><b>Stand down</b><small>Take back everything this emergency opened. Access returns to your day-to-day rules and a Crisis Link turns off. It is logged.</small></div><button class="btn sm ghost" type="button" id="stand-down">Stand down</button></div></div>';
    var right = '<h3 class="eh-h">Who can see more now</h3><div class="eh-crs" id="eh-who">' + who(em, esc2) + '</div><div id="eh-esc">' + escLine(em, esc2) + '</div>' +
      (!isClosed && D.config().demo && esc2 && esc2.next ? '<div class="eh-btns" id="eh-skipw"><button class="btn sm ghost" type="button" id="skip">' + I('fast-forward', 14) + 'Skip ahead ' + E.ESC_WAIT_MIN + ' min (demo)</button></div>' : '') +
      (isClosed ? '' : '<div id="acc-host" class="eh-acc"></div>') + ctl + (isClosed ? '' : NX.hubLoc.compact());
    root.innerHTML = '<div class="page-head"><div><h1>Emergency Hub</h1><p>Declare a crisis, rehearse one, and keep an emergency card ready.</p></div><div class="page-actions">' + (isClosed ? '' : '<button class="btn primary eh-resolve' + (ready ? ' show' : '') + '" type="button" id="resolve"' + (ready ? '' : ' tabindex="-1" aria-hidden="true"') + '>Resolve emergency</button>') + '</div></div>' +
      banner + '<div class="eh-grid eh-act"><div class="eh-main">' + left + '</div><aside class="eh-side">' + right + '</aside></div>';
    NX.hydrateIcons(root); if (!isClosed) { NX.access.mount(); NX.hubLoc.mount(root); } paintFeed(isClosed ? { since: em.since } : em);
    wireActive(em, r, isClosed);
    var t0 = em.since, et = $('#em-t'), beat = 0; clearInterval(tick);
    if (!isClosed) tick = setInterval(function () { if (et) et.textContent = clock(Date.now() - t0) + ' elapsed'; if (++beat % 15 === 0) livePaint(); }, 1000);
  }
  function livePaint() { /* who is told when moves on with the clock: redraw just those two blocks */
    var em = NX.emergency.get(); if (!em.active || !$('#eh-who')) return; var e2 = NX.emergency.escalation(em);
    $('#eh-who').innerHTML = who(em, e2); NX.hydrateIcons($('#eh-who')); $('#eh-esc').innerHTML = escLine(em, e2);
    var w = $('#eh-skipw'); if (w && !(e2 && e2.next)) w.remove();
  }
  function wireActive(em, r, isClosed) {
    root.querySelectorAll('.eh-item input').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var cur = NX.emergency.get(), d = (cur.done || []).slice(), id = cb.dataset.id;
        if (cb.checked && d.indexOf(id) < 0) d.push(id); else if (!cb.checked) d = d.filter(function (x) { return x !== id; });
        var patch = { done: d }; if (cur.stage === 'checklist') { patch.stage = 'recovery'; patch.ack = true; }
        NX.emergency.update(patch);
      });
    });
    root.querySelectorAll('[data-more]').forEach(function (b) {
      b.addEventListener('click', function () { var id = b.dataset.more, item = b.closest('.eh-item'), on = !openStep[id]; openStep[id] = on; item.classList.toggle('open', on); b.setAttribute('aria-expanded', on); item.querySelector('.eh-more').hidden = !on; });
    });
    var pk = $('#packet'); if (pk) pk.addEventListener('click', function () { packet(em, r); NX.toast('Packet downloaded. It works without internet.', { icon: 'download' }); });
    var bi = $('#back-idle'); if (bi) bi.addEventListener('click', function () { closed = null; snap = null; render(true); });
    if (isClosed) return;
    var rs = $('#resolve'); if (rs) rs.addEventListener('click', function () { NX.confirm({ title: 'Resolve this emergency?', text: 'Access returns to your day-to-day rules, and a Crisis Link made during it turns off. The audit entry is sealed.', confirmLabel: 'Resolve' }).then(function (ok) { if (ok) finish('resolved'); }); });
    var sd = $('#stand-down'); if (sd) sd.addEventListener('click', function () { NX.confirm({ title: 'Stand down?', text: 'Everything this emergency opened is taken back right now: your contacts return to their day-to-day access, and a Crisis Link made during it turns off. The stand-down is written to the audit log.', confirmLabel: 'Stand down', danger: true }).then(function (ok) { if (ok) finish('cancelled'); }); });
    var sk = $('#skip'); if (sk) sk.addEventListener('click', function () { NX.busy(sk, 'Skipping…', function () { return NX.emergency.skip(); }).then(function (x) { NX.toast(x.told ? 'Skipped ahead. ' + x.told + ' more ' + (x.told === 1 ? 'person was' : 'people were') + ' told.' : 'Skipped ahead.', { type: 'info' }); livePaint(); }, function () {}); });
    wireCrisis();
  }
  function finish(outcome) {
    var before = NX.emergency.get(), copy = JSON.parse(JSON.stringify(before));
    NX.emergency.end(outcome).then(function (st) {
      snap = copy; closed = { outcome: outcome, ended: (st.last && st.last.ended) || Date.now() }; crisis = undefined;
      NX.toast(outcome === 'cancelled' ? 'Stood down. Access is back to normal and the audit log has it.' : 'Emergency resolved. Access is back to normal. Audit entry sealed.', { icon: 'check-circle' });
    }, function (e) { NX.toast(esc(e.message), { type: 'err' }); });
  }

  /* ---------- Crisis Link ---------- */
  function loadCrisis() { NX.crisis.get().then(function (l) { crisis = l || null; paintCrisis(); }, function () { crisis = null; paintCrisis(); }); }
  function paintCrisis() { var h = $('#eh-crisis'); if (!h) return; h.innerHTML = crisisHtml(NX.emergency.get()); NX.hydrateIcons(h); wireCrisis(); }
  function wireCrisis() {
    var nw = $('#cl-new'), cp = $('#cl-copy'), off = $('#cl-off');
    if (nw) nw.addEventListener('click', function () { NX.crisisUI.create(function (l) { crisis = l; paintCrisis(); }); });
    if (cp) cp.addEventListener('click', function () { NX.crisisUI.copyText(crisis.url, 'Link copied. The passcode was shown once when you made it.'); });
    if (off) off.addEventListener('click', function () { NX.crisisUI.off(off, function () { crisis = null; paintCrisis(); }); });
  }

  /* ================= render ================= */
  function signature(em) {
    return [em.active, em.scenario, (em.done || []).length, em.ackBy || '', em.last && em.last.ended, (em.notified || []).length, em.esc && em.esc.startedAt, em.esc && em.esc.stopAfter, closed && closed.ended, D.contacts().map(function (c) { return c.id + c.status + c.role + (c.priority || ''); }).join(','), NX.location.get().on].join('|');
  }
  function render(force) {
    var em = NX.emergency.get(), keep = (document.activeElement && document.activeElement.dataset || {}).id; clearInterval(tick);
    var n0 = $('#em-note'); if (n0) note = n0.value;
    sig = signature(em);
    build = seen === false && em.active; seen = !!em.active; /* the checklist builds itself once, when an emergency opens while this page is on screen */
    if (em.active) { snap = JSON.parse(JSON.stringify(em)); closed = null; if (crisis === undefined) loadCrisis(); renderActive(em, false); }
    else if (closed && snap) renderActive(snap, true);
    else { NX.hubLoc.unmount(); NX.hubSwitch.stop(); renderIdle(em); }
    if (keep) { var again = root.querySelector('[data-id="' + keep + '"]'); if (again) again.focus(); }
    void force;
  }

  document.addEventListener('nx:state', function (e) {
    var k = e.detail && e.detail.key; if (k === 'notifications' || k === 'drill' || k === 'drills' || k === 'policy') return;
    if (k === 'location') { NX.hubLoc.refresh(root); if (!NX.emergency.get().active) { var b = $('#eh-buls'); if (b) b.innerHTML = bullets(); } return; }
    var em = NX.emergency.get(), now = signature(em);
    if (now !== sig || k === 'user' || k === 'graph') render(); else if (em.active) { paintFeed(em); livePaint(); }
  });
  render();
  /* the owner may have more than one tab open, or a contact may act: keep the page fresh while the emergency is live */
  setInterval(function () { if (!document.hidden && NX.emergency.get().active) D.refreshSoon(); }, 20000);
})();
