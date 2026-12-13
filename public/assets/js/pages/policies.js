/* NEXUS — My Circle, second tab: Access matrix. Each role sees only the categories you allow.
   Rows are the four roles (with the people who hold each), columns the kinds of record, and a circle says what a role sees of a kind: nothing
   (an empty ring), a summary (a small dot), or everything (a full dot). One click cycles it; the change is saved a moment later and written to the audit log.
   "Preview as …" shows the exact filtered view for one person. Under "More tools": the other kinds of record, a rule tester, what changes in an
   emergency, and reset. Administrators see the same matrix for the default policy that new accounts start with (no people, no preview). */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, esc = NX.esc, me = NX.sess, admin = me.role === 'admin';
  var SAMPLE = NX.engine.sample('Sample owner').nodes, usingSample = admin || D.isEmpty();
  function pool() { return (usingSample ? SAMPLE : D.nodes).filter(function (n) { return n.id !== 'me'; }); }
  function poolNode(id) { return pool().filter(function (n) { return n.id === id; })[0]; }
  var RK = ['family', 'doctor', 'representative', 'emergency'], RANK = { hidden: 0, summary: 1, view: 2 }, CYCLE = { hidden: 'summary', summary: 'view', view: 'hidden' };
  var LAB = { view: 'Full', summary: 'Summary', hidden: 'Hidden' }, R = { view: 11, summary: 5.5, hidden: 0 };
  var MAIN = D.POLICY_KEYS.slice(0, 7), MORE = D.POLICY_KEYS.slice(7);
  var SHORT = { 'doc:identity': 'Identity', 'doc:financial': 'Financial', 'doc:medical': 'Medical', 'doc:legal': 'Legal', 'doc:insurance': 'Insurance', 'doc:purchases': 'Purchases', 'doc:travel': 'Travel', asset: 'Assets', account: 'Accounts', contact: 'Contacts', deadline: 'Deadlines', event: 'Events' };
  var mode = 'day', test = { role: 'family', mode: 'day', id: 'd_passport' }, who = null /* contact id being previewed */, open = false, saveT = 0, first = true;
  var root = $('#mx-main'), pv = $('#mx-pv'), pvBtn = $('#po-prev');

  function people(r) { return D.contacts().filter(function (c) { return c.role === r && c.status !== 'revoked' && c.status !== 'expired'; }).sort(function (a, b) { return (a.priority || 99) - (b.priority || 99); }); }
  function short(n) { var m = /^(Dr\.|Adv\.)\s+(.*)$/i.exec(String(n || '')); return m ? m[1] + ' ' + m[2].split(' ').pop() : String(n || '').split(' ')[0]; }
  function holders(r) { var p = people(r); return p.length ? p.map(function (c) { return c.name; }).slice(0, 2).join(', ') + (p.length > 2 ? ' +' + (p.length - 2) : '') : (admin ? D.ROLES[r].blurb : 'Nobody yet'); }
  function defPerson() { var cs = D.contacts().filter(function (c) { return c.status === 'active' || c.status === 'invited'; }); return (cs.filter(function (c) { return c.role === 'doctor'; })[0] || cs[0] || {}).id || null; }
  function person() { return D.contacts().filter(function (c) { return c.id === who; })[0] || D.contacts().filter(function (c) { return c.id === defPerson(); })[0] || null; }

  /* ---------- the matrix ---------- */
  function dot(r, k, i, ri, pol, def) {
    var p = pol[r][k.key], ch = p !== def[r][k.key], name = SHORT[k.key] || k.label;
    return '<div class="mx-c"><button class="mx-dot ' + p + (ch ? ' changed' : '') + '" type="button" data-r="' + r + '" data-k="' + k.key + '" style="--d:' + (200 + ri * 120 + i * 40) + 'ms" aria-label="' + esc(D.ROLES[r].label + ', ' + k.label + ', ' + (mode === 'day' ? 'day to day' : 'during an emergency') + ': ' + LAB[p] + (ch ? ', changed from default' : '') + '. Activate to change.') + '">' +
      '<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><circle class="ring" cx="17" cy="17" r="11"/><circle class="f" cx="17" cy="17" r="' + R[p] + '"/></svg></button></div>';
  }
  function grid(keys, id) {
    var pol = NX.policy.all()[mode], def = D.defaultPolicy()[mode];
    return '<div class="mx" id="' + id + '" style="--n:' + keys.length + '"><div class="mx-h"><span></span>' + keys.map(function (k) { return '<span>' + esc(SHORT[k.key] || k.label) + '</span>'; }).join('') + '</div>' +
      RK.map(function (r, ri) {
        var p = people(r)[0], lab = D.ROLES[r].label;
        return '<div class="mx-r" style="--i:' + ri + '"><button class="mx-who" type="button" data-pv="' + r + '" aria-label="Preview as ' + esc(p ? p.name : lab) + '">' + (p ? NX.avatar(p.name, 36) : '<span class="mx-ic">' + I('users', 17) + '</span>') + '<span class="nm"><b>' + esc(lab) + '</b><small>' + esc(holders(r)) + '</small></span></button>' +
          keys.map(function (k, i) { return dot(r, k, i, ri, pol, def); }).join('') + '</div>';
      }).join('') + '</div>';
  }
  function legend() {
    return '<div class="mx-lg"><span><i class="lg0"></i>Hidden</span><span><i class="lg1"></i>Small dot: summary only</span><span><i class="lg2"></i>Full dot: everything</span>' +
      '<div class="seg mx-mode" role="group" aria-label="When the rule applies"><button type="button" data-m="day" aria-pressed="' + (mode === 'day') + '">Day to day</button><button type="button" data-m="emergency" aria-pressed="' + (mode === 'emergency') + '">In an emergency</button></div></div>';
  }
  function diff() {
    var P = NX.policy.all();
    return RK.map(function (r) {
      var up = 0, down = 0; D.POLICY_KEYS.forEach(function (k) { var a = RANK[P.day[r][k.key]], b = RANK[P.emergency[r][k.key]]; if (b > a) up++; else if (b < a) down++; });
      return '<div class="mx-df"><b>' + esc(D.ROLES[r].label) + '</b><span class="df-bar"><i style="width:' + (up / D.POLICY_KEYS.length * 100) + '%"></i></span><span class="badge ' + (up ? 'danger' : 'muted') + '">' + (up ? up + ' open up' : 'No change') + '</span>' + (down ? '<span class="badge warn">' + down + ' narrow</span>' : '') + '</div>';
    }).join('') + '<p class="eh-fine" style="margin-top:10px">How many of the ' + D.POLICY_KEYS.length + ' kinds become more visible once an emergency is declared.</p>';
  }
  function tester() {
    var nodes = pool(), groups = {}; if (!poolNode(test.id)) test.id = (nodes[0] || {}).id; if (!nodes.length) return '<p class="muted">Add a record to test a rule.</p>';
    nodes.forEach(function (n) { (groups[n.type] = groups[n.type] || []).push(n); });
    var n = poolNode(test.id), key = NX.policy.key(n), p1 = NX.policy.perm(test.role, key, test.mode), p2 = NX.policy.perm(test.role, key, test.mode);
    var kl = D.POLICY_KEYS.filter(function (k) { return k.key === key; })[0].label;
    var out = p1 === 'view' ? 'The full record is returned.' : p1 === 'summary' ? 'Only the title is returned. Numbers, dates and files are removed.' : 'Nothing is returned. The person gets no hint that this record exists.';
    return '<p class="eh-p" style="margin:0 0 12px">Pick who is asking and what they ask about. The same inputs always give the same answer.' + (usingSample ? ' <b>These are sample records' + (admin ? '' : ', because your vault is empty') + '.</b>' : '') + '</p>' +
      '<div class="mx-tf"><div class="field"><label for="t-r">Who is asking</label><select class="input" id="t-r">' + RK.map(function (r) { return '<option value="' + r + '"' + (r === test.role ? ' selected' : '') + '>' + esc(D.ROLES[r].label) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>When</label><div class="seg" role="group" aria-label="When"><button type="button" data-tm="day" aria-pressed="' + (test.mode === 'day') + '">Day to day</button><button type="button" data-tm="emergency" aria-pressed="' + (test.mode === 'emergency') + '">Emergency</button></div></div>' +
      '<div class="field"><label for="t-n">About which record</label><select class="input" id="t-n">' + Object.keys(groups).map(function (t) { return '<optgroup label="' + esc(D.TYPES[t].label) + '">' + groups[t].map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === test.id ? ' selected' : '') + '>' + esc(x.label) + '</option>'; }).join('') + '</optgroup>'; }).join('') + '</select></div></div>' +
      '<div class="mx-res"><span class="perm ' + p1 + ' lg">' + LAB[p1] + '</span><span class="faint">' + (p1 === p2 ? 'Evaluated twice, identical result' : 'Results differ') + '</span></div>' +
      '<ol class="po-trace"><li><b>Record type</b><span>' + esc(n.label) + ' is <code>' + key + '</code> (' + esc(kl) + ')</span></li><li><b>Rule lookup</b><span>' + esc(D.ROLES[test.role].label) + ', ' + (test.mode === 'day' ? 'day to day' : 'emergency') + ', ' + esc(kl) + ' gives <b>' + LAB[p1] + '</b></span></li><li><b>Output</b><span>' + out + '</span></li></ol>';
  }
  function scope() {
    var c = NX.policy.custom();
    return admin ? 'You are editing the <b>default policy</b> that new accounts start with. It is ' + (c ? 'customised' : 'unchanged') + '. Existing workspaces keep their own rules.' : (c ? 'These rules are <b>yours</b>. They differ from the defaults.' : 'These are the <b>default rules</b>. Change any circle to make them yours.');
  }
  var moreOpen = false;
  function paint(keepHint) {
    var hint = $('#mx-hint'), hintText = hint ? hint.textContent : '';
    root.innerHTML = '<div class="mx-wrap">' + grid(MAIN, 'mx-a') + legend() +
      '<div class="mx-hint"><span class="ico">' + I('key', 16) + '</span><span id="mx-hint" aria-live="polite">' + esc(keepHint && hintText ? hintText : 'Click a circle to change what a role can see.') + '</span></div>' +
      '<details class="mx-more" id="mx-more"' + (moreOpen ? ' open' : '') + '><summary>' + I('sliders', 15) + 'More tools<span>Other kinds of record, test a rule, what changes in an emergency, reset</span></summary><div class="mx-mb">' +
      '<h4>Other kinds of record</h4>' + grid(MORE, 'mx-b') +
      '<h4>Test a rule</h4><div id="po-test">' + tester() + '</div>' +
      '<h4>What changes in an emergency</h4><div id="po-diff">' + diff() + '</div>' +
      '<h4>Your rules</h4><p class="eh-p" id="po-scope" style="margin:0 0 12px">' + scope() + '</p><button class="btn ghost sm" id="po-reset" type="button">' + I('refresh', 15) + 'Reset to defaults</button></div></details></div>';
    NX.hydrateIcons(root); root.setAttribute('aria-busy', 'false');
    if (first) { first = false; root.classList.add('intro'); setTimeout(function () { root.classList.remove('intro'); }, 2000); }
  }
  function rows(only) { /* only the circles and the test panel redraw after a click, so focus and the open panel stay put */
    var pol = NX.policy.all()[mode], def = D.defaultPolicy()[mode];
    root.querySelectorAll('.mx-dot').forEach(function (b) {
      var r = b.dataset.r, k = b.dataset.k, p = pol[r][k], ch = p !== def[r][k], key = D.POLICY_KEYS.filter(function (x) { return x.key === k; })[0];
      b.className = 'mx-dot ' + p + (ch ? ' changed' : ''); b.querySelector('.f').setAttribute('r', R[p]);
      b.setAttribute('aria-label', D.ROLES[r].label + ', ' + key.label + ', ' + (mode === 'day' ? 'day to day' : 'during an emergency') + ': ' + LAB[p] + (ch ? ', changed from default' : '') + '. Activate to change.');
    });
    var d = $('#po-diff'); if (d) d.innerHTML = diff(); var t = $('#po-test'); if (t && !only) t.innerHTML = tester(); var s = $('#po-scope'); if (s) s.innerHTML = scope();
  }

  /* ---------- the preview: exactly what one person would be sent ---------- */
  function previewHtml() {
    var c = person(), role = c ? c.role : test.role, nodes = pool(), f = NX.policy.filter(nodes, role, mode), by = {};
    f.visible.forEach(function (v) { var k = NX.policy.key(v.node); (by[k] = by[k] || { n: 0, full: 0, sum: 0 }).n++; if (v.perm === 'view') by[k].full++; else by[k].sum++; });
    var shown = MAIN.filter(function (k) { return by[k.key]; }), hidden = MAIN.filter(function (k) { return !by[k.key]; }), others = MORE.filter(function (k) { return by[k.key]; });
    var nm = c ? c.name : D.ROLES[role].label, empty = !nodes.length;
    return '<div class="mx-pc"><div class="mx-cap">What ' + esc(nm) + ' sees' + (mode === 'emergency' ? ' in an emergency' : '') + '</div><div class="mx-big">' + shown.length + ' shown, ' + hidden.length + ' hidden</div>' +
      shown.map(function (k) { var x = by[k.key], full = x.full === x.n; return '<div class="mx-pr"><span class="ico">' + I('check', 14) + '</span><b>' + esc(SHORT[k.key]) + '</b><span class="r">' + (full ? x.n + (x.n === 1 ? ' record, open' : ' records, open') : x.full ? x.full + ' open, ' + x.sum + ' summary' : 'Summary only') + '</span></div>'; }).join('') +
      hidden.map(function (k) { return '<div class="mx-pl"><span class="ico">' + I('lock', 14) + '</span><span>' + esc(SHORT[k.key]) + '</span><i aria-hidden="true"></i></div>'; }).join('') +
      (others.length ? '<p class="eh-fine mx-also">Also sees ' + others.map(function (k) { return SHORT[k.key].toLowerCase(); }).join(', ') + ' (see More tools).</p>' : '') +
      (empty ? '<p class="eh-fine mx-also">Your Vault is empty, so there is nothing to show yet.</p>' : '') + '</div>';
  }
  function setPreview(on) {
    open = on; pvBtn.setAttribute('aria-expanded', on); pvBtn.classList.toggle('on', on);
    if (!on) { pv.classList.remove('in'); pv.hidden = true; return; }
    pv.innerHTML = previewHtml(); NX.hydrateIcons(pv); pv.hidden = false; void pv.offsetWidth; pv.classList.add('in');
    var tx = $('#po-prev-t'); tx.textContent = 'Preview as ' + short((person() || {}).name || D.ROLES[test.role].label);
  }
  function label() { var c = person(); $('#po-prev-t').textContent = 'Preview as ' + (c ? short(c.name) : 'a contact'); pvBtn.hidden = admin || !c; }

  /* ---------- events ---------- */
  var HINT = { view: 'can now see every', summary: 'now sees only a summary of every', hidden: 'no longer sees any' };
  root.addEventListener('click', function (e) {
    var b = e.target.closest('.mx-dot');
    if (b) {
      var r = b.dataset.r, k = b.dataset.k, nx = CYCLE[NX.policy.perm(r, k, mode)]; NX.policy.set(mode, r, k, nx);
      var hs = people(r), who2 = hs.length ? hs.map(function (c) { return c.name; }).join(' and ') : D.ROLES[r].label, kind = (SHORT[k] || k).toLowerCase();
      $('#mx-hint').textContent = 'Saving…'; hintMsg = who2 + ' ' + HINT[nx] + ' ' + kind + ' record' + (nx === 'hidden' ? '' : '') + '. Saved to the audit log.';
      rows(); if (open) { pv.innerHTML = previewHtml(); NX.hydrateIcons(pv); } b.focus(); return;
    }
    var w = e.target.closest('[data-pv]');
    if (w && !admin) { var hs2 = people(w.dataset.pv); if (hs2[0]) { who = hs2[0].id; label(); setPreview(true); } else NX.toast('Nobody holds this role yet.', { type: 'info' }); return; }
    var m = e.target.closest('[data-m]'); if (m) { mode = m.dataset.m; test.mode = mode; paint(); if (open) setPreview(true); return; }
    var t = e.target.closest('[data-tm]'); if (t) { test.mode = t.dataset.tm; $('#po-test').innerHTML = tester(); NX.hydrateIcons($('#po-test')); return; }
    if (e.target.closest('#po-reset')) reset();
  });
  var hintMsg = '';
  root.addEventListener('change', function (e) { if (e.target.id === 't-r') { test.role = e.target.value; $('#po-test').innerHTML = tester(); } else if (e.target.id === 't-n') { test.id = e.target.value; $('#po-test').innerHTML = tester(); } });
  root.addEventListener('toggle', function (e) { if (e.target.id === 'mx-more') moreOpen = e.target.open; }, true);
  pvBtn.addEventListener('click', function () { if (open) setPreview(false); else { label(); setPreview(true); } });
  document.addEventListener('nx:policy-saved', function () { var h = $('#mx-hint'); if (h && hintMsg) { h.textContent = hintMsg; hintMsg = ''; } });
  function reset() {
    NX.confirm({ title: admin ? 'Reset the default policy?' : 'Reset all your rules?', text: admin ? 'The template new accounts start with goes back to the built-in rules.' : 'Every role goes back to the default rules, both day to day and in an emergency.', confirmLabel: 'Reset policies', danger: true }).then(function (ok) {
      if (ok) NX.policy.reset().then(function () { NX.toast('Policies reset to defaults.', { type: 'info' }); rows(); if (open) { pv.innerHTML = previewHtml(); NX.hydrateIcons(pv); } }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
    });
  }
  var top = $('#po-reset-top'); if (top) top.addEventListener('click', reset);
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'contacts' || k === 'refresh' || k === 'user' || k === 'graph') { if (!$('#mx-a')) return; paint(true); label(); if (open) setPreview(true); } });

  if (admin) { $('#po-h').textContent = 'Access policies'; $('#po-sub').textContent = 'Fixed rules decide what each role sees. The AI can summarise what a rule allows but never decides it.'; document.title = 'Access policies · NEXUS'; top.hidden = false; }
  NX.policy.load().then(function () { paint(); label(); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); paint(); label(); });
})();
