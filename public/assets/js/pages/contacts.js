/* People: who can act for you, what each person sees, when they last looked, and whether they can actually be reached.
   The table is the page. The person you pick gets their activity and a test alert under it; the rest (role, access window,
   letters, note, call order, removal) lives in one Manage drawer. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, A = NX.api, L = NX.letters, esc = NX.esc;
  var sel = null, tab = 'access', mode = 'day', acts = {}, DAY = 86400000, drawer = null, ta = null /* the test alert in flight or just done */, taTimer = 0;
  var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  var WINDOWS = [['', 'No end date'], ['30', '30 days'], ['90', '90 days'], ['180', '6 months'], ['365', '1 year'], ['date', 'Until a date…']];
  var CAPS = {
    family: { open: true, approve: true, alerts: true }, emergency: { open: true, approve: true, alerts: true }, doctor: { open: false, approve: false, alerts: false }, representative: { open: false, approve: false, alerts: false }
  };

  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function all() { return D.contacts().filter(function (c) { return c.status !== 'revoked'; }).slice().sort(function (a, b) { return (a.priority || 999) - (b.priority || 999); }); }
  function byId(id) { return all().filter(function (c) { return c.id === id; })[0]; }
  function live(c) { return c.status === 'active' || c.status === 'invited'; }
  function stale(c) { return c.status === 'invited' && c.invitedAt && Date.now() - c.invitedAt > 7 * DAY; }
  function untested(c) { return live(c) && (!c.tested || Date.now() - c.tested > 90 * DAY); }

  /* a screen only redraws when something it shows has changed, so a live update never makes it blink or throws away what you were typing */
  var sigs = {};
  function changed(key, v) { var s = JSON.stringify(v); if (sigs[key] === s) return false; sigs[key] = s; return true; }
  function dirtyField() { var a = document.activeElement; return a && a.closest && a.closest('.ct-dr') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.dataset.keep !== undefined; }

  /* ---------- the people table: who, what they can see, when they last looked, when access ends, and the one thing to do next ---------- */
  function lastText(c) {
    if (c.status === 'active') return c.last ? 'Active ' + NX.relTime(c.last) : 'Not opened yet';
    if (c.status === 'invited') return (stale(c) ? '<span class="ct-warn">' : '<span>') + 'Invited ' + NX.relTime(c.invitedAt) + '</span>';
    return 'Access ended';
  }
  function endsCell(c) {
    if (!c.until) return '<span class="faint">No end date</span>';
    var d = Math.ceil((c.until - Date.now()) / DAY);
    if (c.status === 'expired' || d <= 0) return '<span class="ct-warn">Ended ' + NX.fmtShort(c.until) + '</span>';
    return '<span class="ct-warn">' + (d <= 120 ? 'Ends in ' + d + (d === 1 ? ' day' : ' days') : 'Until ' + NX.fmtShort(c.until)) + '</span>';
  }
  var KINDS = [['doc:identity', 'Identity'], ['doc:financial', 'Financial'], ['doc:medical', 'Medical'], ['doc:legal', 'Legal'], ['doc:insurance', 'Insurance'], ['doc:purchases', 'Purchases'], ['doc:travel', 'Travel']];
  /* what the person sees on an ordinary day, in words: read from the Access matrix, so the two pages can never disagree */
  function scope(c) {
    if (c.status === 'expired') return 'Access ended';
    var vis = [], full = 0;
    KINDS.forEach(function (k) { var p = NX.policy.perm(c.role, k[0], 'day'); if (p !== 'hidden') { vis.push(k[1]); if (p === 'view') full++; } });
    var n = vis.length;
    if (!n) return c.role === 'emergency' ? 'Emergency only' : 'Not shared';
    if (n === KINDS.length && full === n) return 'Full access';
    if (!full) return 'Summary only';
    if (n === 1) return vis[0] + ' only';
    return n + ' of ' + KINDS.length + ' categories';
  }
  function accessCell(c, on) {
    return '<span class="st' + (on && c.status !== 'expired' ? ' w' : '') + '" title="' + esc('Role: ' + D.ROLES[c.role].label) + '">' + esc(scope(c)) + '</span>';
  }
  function rowAct(c, on) {
    if (c.status === 'expired') return '<button class="btn ghost sm" type="button" data-act="extend">Restore access</button>';
    if (stale(c)) return '<button class="btn ghost sm" type="button" data-act="resend">Resend invite</button>';
    if (c.status === 'invited') return '<span class="ct-act-note">Waiting to accept</span>';
    if (ta && ta.id === c.id) return ta.phase === 'sending' ? '<button class="btn ghost sm" type="button" disabled aria-busy="true">Sending…</button>' : ta.ok ? '<span class="st w">Reached in ' + ta.secs + ' s</span>' : '<button class="btn ghost sm" type="button" data-act="test">Try again</button>';
    if (c.tested && Date.now() - c.tested < 90 * DAY && !on) return '<span class="ct-act-note ok">' + I('check', 14) + 'Reached ' + NX.relTime(c.tested) + '</span>';
    if (on) return '<button class="btn ghost sm" type="button" data-act="test">Send test alert</button>';
    return '';
  }
  function renderList() {
    var cs = all(), n = cs.length;
    $('#ct-sub').textContent = n ? (n === 1 ? '1 person you trust. ' : n + ' people you trust. ') + 'They are contacted in the order shown.' : 'Choose who can act for you, and what each of them can see.';
    var axBox = $('#ct-ai'); if (axBox) { axBox.hidden = !n; if (n && !axBox.dataset.on && NX.aiExplain) { axBox.dataset.on = '1'; axBox.innerHTML = '<h3>What can each person see?</h3><p class="sub">A plain explanation of your sharing rules. It never changes them.</p><div></div>'; NX.aiExplain.mount(axBox.lastChild, { kind: 'contacts', label: 'Explain' }); } }
    if (!n) { $('#ct-list').innerHTML = ''; sigs.list = ''; return; }
    if (!sel || !cs.some(function (c) { return c.id === sel; })) sel = cs[0].id;
    if (!changed('list', [cs.map(function (c) { return [c.id, c.name, c.relation, c.role, c.status, c.last, c.tested, c.until, c.invitedAt, c.note, scope(c)]; }), sel, ta && [ta.id, ta.phase, ta.ok, ta.secs]])) return;
    $('#ct-list').innerHTML = '<div class="ct-hd" aria-hidden="true"><span></span><span>Person</span><span>Access</span><span>Last active</span><span>Ends</span><span>Private note</span><span></span></div>' +
      cs.map(function (c, i) {
        var on = c.id === sel;
        return '<div class="ct-row' + (on ? ' on' : '') + (c.status === 'expired' ? ' ended' : '') + '" data-id="' + esc(c.id) + '">' +
          '<b class="ct-n tnum" title="Call order">' + (i + 1) + '</b>' +
          '<div class="ct-who">' + NX.avatar(c.name, 36) + '<span class="ct-nm"><button type="button" class="ct-pick" aria-pressed="' + on + '">' + esc(c.name) + '</button><small>' + esc(c.relation) + '</small></span></div>' +
          '<div class="ct-access">' + accessCell(c, on) + '</div>' +
          '<div class="ct-last">' + lastText(c) + '</div>' +
          '<div class="ct-ends">' + endsCell(c) + '</div>' +
          '<div class="ct-note">' + (c.note ? esc(c.note) : '<span class="faint">No note</span>') + '</div>' +
          '<div class="ct-act">' + rowAct(c, on) + '</div></div>';
      }).join('');
    NX.hydrateIcons($('#ct-list'));
  }

  /* ---------- the selected person: activity and a test alert, what they can see, their letters, and the housekeeping ---------- */
  function perms(role, m) {
    return D.POLICY_KEYS.map(function (k) {
      var p = NX.policy.perm(role, k.key, m);
      return '<div class="pm-row"><span class="tile-ic sm">' + I(k.icon, 16) + '</span><span class="grow">' + k.label + '</span><span class="perm ' + p + '">' + p.charAt(0).toUpperCase() + p.slice(1) + '</span></div>';
    }).join('');
  }
  function emptyState() {
    $('#ct-detail').innerHTML = '<div class="empty ct-empty">' + I('users', 34) + '<h4>Nobody can act for you yet</h4><p style="max-width:44ch">A trusted contact is someone who can see the right documents when you cannot, such as a parent, a doctor or a lawyer. Each sees only what their role allows, and every view is logged.</p><button class="btn primary" type="button" data-invite>' + I('plus', 16) + 'Invite your first contact</button></div>';
    NX.hydrateIcons($('#ct-detail'));
  }
  function managePanel(c, rank, total) {
    var f = first(c.name);
    var joined = c.status === 'active' ? 'Joined ' + (c.acceptedAt ? NX.relTime(c.acceptedAt) : 'earlier') : c.status === 'invited' ? 'Invitation sent ' + NX.relTime(c.invitedAt) : 'Access ended ' + NX.relTime(c.until);
    return '<div class="ct-cols">' +
      '<section class="ct-sec"><h3>Private note</h3><p class="faint ct-lead">Only you see this. ' + esc(f) + ' never does.</p>' +
      '<textarea class="input" id="ct-note" data-keep rows="3" maxlength="300" placeholder="Where they keep a spare key, the best time to call, anything that helps in an emergency.">' + esc(c.note || '') + '</textarea>' +
      '<div style="margin-top:10px"><button class="btn ghost sm" id="note-save" type="button" hidden>' + I('check', 15) + 'Save note</button></div></section>' +
      '<section class="ct-sec"><h3>Call order</h3><p class="muted ct-lead">' + (c.status === 'expired' ? 'Not in use while access has ended.' : '<b>' + esc(f) + '</b> is number <b>' + rank + '</b> of ' + total + '. The Emergency Hub and your emergency card list people in this order.') + '</p>' +
      '<div class="row gap-8 wrap" style="margin-top:12px"><button class="btn ghost sm" id="up" type="button"' + (rank === 1 ? ' disabled' : '') + ' aria-label="Move earlier">' + I('chevron-up', 15) + 'Earlier</button><button class="btn ghost sm" id="down" type="button"' + (rank === total ? ' disabled' : '') + ' aria-label="Move later">' + I('chevron-down', 15) + 'Later</button><button class="link-btn" id="order-all" type="button">Reorder everyone</button></div></section></div>' +
      '<section class="ct-sec"><h3>Contact</h3><p class="muted ct-lead">' + esc(c.email) + (c.phone ? ' · ' + esc(c.phone) : '') + ' · ' + esc(joined) + '</p>' +
      '<div class="row gap-8 wrap" style="margin-top:12px">' + (c.status === 'invited' ? '<button class="btn ghost sm" id="resend" type="button">' + I('send', 15) + 'Resend invite</button>' : '') +
      '<button class="btn danger sm" id="revoke" type="button">' + (c.status === 'invited' ? 'Cancel invitation' : c.status === 'expired' ? 'Remove from my circle' : 'Remove access') + '</button></div></section>';
  }
  function accessPanel(c) {
    var counts = { view: 0, summary: 0, hidden: 0 }; D.POLICY_KEYS.forEach(function (k) { counts[NX.policy.perm(c.role, k.key, mode)]++; });
    var cap = CAPS[c.role] || CAPS.emergency, win = '';
    var preset = c.until ? 'date' : '';
    win = '<div class="ct-block"><h4>Access window</h4><p class="muted" style="font-size:14px;margin-bottom:12px">' + (c.status === 'expired' ? '<b>Access ended ' + NX.fmtDate(c.until) + '.</b> Pick a new window to give ' + esc(first(c.name)) + ' access again.' : 'Access can end by itself. When it does, ' + esc(first(c.name)) + ' stops seeing anything, even in an emergency, and you are told.') + '</p>' +
      '<div class="row gap-12 wrap"><div class="field" style="min-width:200px"><label for="win-sel">Keep access</label><select class="input" id="win-sel" data-keep>' + WINDOWS.map(function (w) { return '<option value="' + w[0] + '"' + (w[0] === preset && c.status !== 'expired' ? ' selected' : '') + '>' + (w[0] === 'date' && c.until && c.status !== 'expired' ? 'Until ' + NX.fmtDate(c.until) : w[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field" id="win-date-f" hidden><label for="win-date">End date</label><input class="input" type="date" id="win-date" data-keep min="' + new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10) + '"></div>' +
      '<button class="btn ' + (c.status === 'expired' ? 'primary' : 'ghost') + '" id="win-save" type="button" style="align-self:flex-end">' + (c.status === 'expired' ? 'Restore access' : 'Save window') + '</button></div></div>';
    return '<div class="row between wrap gap-16"><div class="field" style="min-width:220px"><label for="role-sel">Access role</label><select class="input" id="role-sel">' + Object.keys(D.ROLES).map(function (r) { return '<option value="' + r + '"' + (r === c.role ? ' selected' : '') + '>' + D.ROLES[r].label + '</option>'; }).join('') + '</select><span class="hint">' + D.ROLES[c.role].blurb + '</span></div>' +
      '<div class="seg" role="group" aria-label="When"><button data-m="day" aria-pressed="' + (mode === 'day') + '">Day to day</button><button data-m="emergency" aria-pressed="' + (mode === 'emergency') + '">During an emergency</button></div></div>' +
      '<div class="pm-sum"><span class="perm view">' + counts.view + ' full</span><span class="perm summary">' + counts.summary + ' summary</span><span class="perm hidden">' + counts.hidden + ' hidden</span></div><div class="pm-list">' + perms(c.role, mode) + '</div>' +
      '<div class="ct-block"><h4>What this role can do</h4><ul class="ct-caps">' +
      [['Open an emergency for you', cap.open], ['Approve another contact’s request', cap.approve], ['Be alerted if you miss a check-in', cap.alerts], ['Receive your sealed letters', true]].map(function (x) { return '<li class="' + (x[1] ? 'yes' : 'no') + '">' + I(x[1] ? 'check-circle' : 'minus', 16) + '<span>' + x[0] + '</span></li>'; }).join('') + '</ul></div>' + win;
  }
  function feed(c) {
    var a = acts[c.id];
    if (!a || Date.now() - a.at > 20000) { loadActivity(c.id); }
    if (!a || !a.list) return '<div class="ct-feed" aria-hidden="true"><div class="skel" style="height:14px;margin:11px 0"></div><div class="skel" style="height:14px;margin:11px 0;width:86%"></div><div class="skel" style="height:14px;margin:11px 0;width:72%"></div></div>';
    if (!a.list.length) return '<p class="ct-none">No activity yet. When ' + esc(first(c.name)) + ' opens something, or you change their access, it shows up here.</p>';
    return '<ul class="ct-feed">' + a.list.slice(0, 4).map(function (e) {
      var h = NX.humanAudit(e), who = String(c.name || ''), tx = h[0].indexOf(who + ' ') === 0 ? h[0].slice(who.length + 1) : h[0];
      tx = tx.charAt(0).toUpperCase() + tx.slice(1);
      return '<li><time datetime="' + new Date(e.ts).toISOString() + '" title="' + esc(NX.fmtDate(e.ts) + ' ' + NX.fmtTime(e.ts)) + '">' + NX.relTime(e.ts) + '</time><span>' + esc(tx) + '</span></li>';
    }).join('') + '</ul><p class="ct-foot">' + c.views + (c.views === 1 ? ' view' : ' views') + ' in total. Each one is in your audit log.</p>';
  }
  /* the Test alert panel: what a test does, then what is happening, then what happened */
  function testBox(c) {
    var f = first(c.name), un = all().filter(function (x) { return live(x) && untested(x); }), ico = 'bell', txt, mine = ta && ta.id === c.id ? ta : null, extra = '';
    if (!live(c)) txt = 'Access has ended for ' + esc(f) + ', so no alert can be sent.';
    else if (mine && mine.phase === 'sending') txt = 'Alert sent. Checking that it was delivered.';
    else if (mine && mine.ok) { ico = 'check'; txt = esc(f) + ' was reached in ' + mine.secs + (mine.secs === 1 ? ' second' : ' seconds') + '. ' + esc(mine.how); }
    else if (mine) { ico = 'alert'; txt = esc(mine.msg); }
    else if (c.tested) { ico = 'check'; txt = esc(f) + ' was reached ' + NX.relTime(c.tested) + '. Sending another shows it still works. It does not open anything.'; }
    else txt = 'Sends a real alert to prove ' + esc(f) + ' can be reached. It does not open anything.';
    if (live(c) && un.length > (untested(c) ? 1 : 0)) extra = '<p class="ct-foot"><button class="link-btn" id="test-all" type="button">Test all ' + un.length + ' people not reached lately</button></p>';
    return '<div class="ct-ta' + (mine && mine.phase === 'sending' ? ' busy' : '') + '"><span class="ico' + (ico === 'check' ? ' ok' : ico === 'alert' ? ' warn' : '') + '">' + I(ico, 16) + '</span><div id="ct-ta-t">' + txt + '</div></div>' + extra;
  }
  function loadActivity(id) {
    if (acts[id] && acts[id].busy) return; acts[id] = acts[id] || { at: 0, list: null }; acts[id].busy = true;
    A.get('/api/contacts/' + encodeURIComponent(id) + '/activity').then(function (r) { acts[id] = { at: Date.now(), list: r.activity || [] }; if (id === sel) renderDetail(true); }, function () { acts[id] = { at: Date.now(), list: [] }; if (id === sel) renderDetail(true); });
  }
  function lettersPanel(c) {
    if (!L) return '';
    if (!L.state.loaded) { L.load().then(function () { renderAll(); }, function () {}); return '<div class="skel" style="height:64px"></div>'; }
    var ls = L.forContact(c.id);
    return '<div class="row between wrap gap-12" style="margin-bottom:14px"><div><h3 class="ct-h3">Sealed letters for ' + esc(first(c.name)) + '</h3><p class="muted ct-lead">Words kept shut until a rule you choose says otherwise.</p></div><button class="btn primary sm" id="wr-letter" type="button"' + (live(c) ? '' : ' disabled') + '>' + I('mail', 15) + 'Write a letter</button></div>' +
      (ls.length ? '<div class="col" id="ct-letters" style="gap:8px">' + ls.map(function (l) { return L.row(l, { showTo: false }); }).join('') + '</div>' :
        '<div class="empty" style="padding:30px 10px">' + I('mail', 30) + '<h4>No letters for ' + esc(first(c.name)) + '</h4><p>Leave a note about where things are, what you want said, or simply how you feel. It opens only when you decide.</p></div>') +
      '<p style="margin-top:14px"><a class="link-btn" href="letters.html">Manage all sealed letters</a></p>';
  }
  /* ---------- under the table: the person you picked ---------- */
  function renderDetail(force) {
    var c = byId(sel); if (!c) { sigs.detail = ''; return emptyState(); }
    var sig = [c.id, c.name, c.status, c.views, c.tested, c.role, acts[c.id] && acts[c.id].at, ta && [ta.id, ta.phase, ta.ok, ta.secs], all().length];
    if (force) sigs.detail = JSON.stringify(sig); else if (!changed('detail', sig)) return;
    $('#ct-detail').innerHTML = '<div class="ct-two"><section aria-labelledby="ct-ah"><div class="ct-sh"><h3 class="h2" id="ct-ah">' + esc(c.name) + '’s activity</h3><button class="btn ghost sm" id="manage" type="button">Manage ' + esc(first(c.name)) + '</button></div>' + feed(c) + '</section>' +
      '<section aria-labelledby="ct-th"><div class="ct-sh"><h3 class="h2" id="ct-th">Test alert</h3></div><div id="ct-tb" aria-live="polite">' + testBox(c) + '</div></section></div>';
    NX.hydrateIcons($('#ct-detail'));
    var m = $('#manage'); if (m) m.addEventListener('click', function () { openDrawer('access'); });
    var all2 = $('#test-all'); if (all2) all2.addEventListener('click', function () { testAll(all2); });
  }

  /* ---------- the Manage drawer: role and window, letters, and the details ---------- */
  function openDrawer(t) {
    var c = byId(sel); if (!c) return; if (t) tab = t;
    if (drawer) { paintDrawer(true); return; }
    drawer = NX.dialog({ drawer: true, title: ' ', sub: ' ', body: '<div id="ct-dr-b"></div>', actions: [], onClose: function () { drawer = null; sigs.drawer = null; } });
    drawer.el.classList.add('ct-dr'); paintDrawer(true);
  }
  function paintDrawer(force) {
    if (!drawer) return;
    var cs = all(), c = byId(sel); if (!c) { drawer.close(); drawer = null; return; }
    if (!force && dirtyField()) return;
    var ln = L && L.state.loaded ? L.forContact(c.id) : null;
    var sig = [c, tab, mode, cs.length, cs.indexOf(c), ln && ln.map(function (l) { return [l.id, l.state, l.updated, l.title]; }), scope(c)];
    if (force) sigs.drawer = JSON.stringify(sig); else if (!changed('drawer', sig)) return;
    var rank = cs.indexOf(c) + 1, f = first(c.name), tabs = [['access', 'Access'], ['letters', 'Letters'], ['manage', 'Details']];
    var body = tab === 'letters' ? lettersPanel(c) : tab === 'manage' ? managePanel(c, rank, cs.length) : accessPanel(c);
    var st = drawer.body.scrollTop;
    drawer.el.querySelector('.dlg-head h3').textContent = c.name; drawer.el.querySelector('.dlg-head p').textContent = c.relation + ' · ' + scope(c);
    drawer.body.querySelector('#ct-dr-b').innerHTML = '<div class="ct-dbar"><div class="seg ct-tabs" role="tablist" aria-label="About ' + esc(f) + '">' + tabs.map(function (t) { return '<button role="tab" data-tab="' + t[0] + '" aria-selected="' + (t[0] === tab) + '">' + t[1] + (t[0] === 'letters' && ln && ln.length ? '<span class="count">' + ln.length + '</span>' : '') + '</button>'; }).join('') + '</div></div>' +
      '<div class="ct-panel">' + body + '</div>' +
      (tab === 'access' ? '<div class="ct-dacts"><button class="btn ghost sm" id="preview" type="button">' + I('eye', 15) + 'Preview as ' + esc(f) + '</button></div>' : tab === 'manage' ? '<div class="ct-dacts"><button class="btn ghost sm" id="edit-ct" type="button">Edit ' + esc(f) + '’s details</button></div>' : '');
    NX.hydrateIcons(drawer.body); drawer.body.scrollTop = st;
    wireDrawer(c);
  }

  function wireDrawer(c) {
    var d = drawer.body, on = function (id, fn) { var el = d.querySelector(id); if (el) el.addEventListener('click', fn); };
    on('#preview', function () { openPreview(c); });
    on('#edit-ct', function () { editContact(c); });
    var rs = d.querySelector('#role-sel');
    if (rs) rs.addEventListener('change', function (e) {
      var sel2 = e.target, role = sel2.value, was = c.role;
      A.patch('/api/contacts/' + encodeURIComponent(c.id), { role: role }).then(function (snap) { D.apply(snap); NX.toast(esc(first(c.name)) + ' is now ' + D.ROLES[role].label.toLowerCase() + '. The change is logged.'); }, function (er) { sel2.value = was; NX.toast(esc(er.message), { type: 'err' }); });
    });
    d.querySelectorAll('[data-m]').forEach(function (b) { b.addEventListener('click', function () { mode = b.dataset.m; paintDrawer(true); }); });
    d.querySelectorAll('[data-tab]').forEach(function (b) { b.addEventListener('click', function () { tab = b.dataset.tab; paintDrawer(true); }); });
    on('#revoke', function () {
      var inv = c.status === 'invited';
      NX.confirm({ title: (inv ? 'Cancel the invitation for ' : 'Remove ') + esc(c.name) + (inv ? '?' : '’s access?'), text: inv ? 'The invitation link stops working. You can invite them again later.' : 'They stop seeing anything straight away, even in an emergency, and the invitation link stops working. Letters left for them stay with you. You can invite them again later.', confirmLabel: inv ? 'Cancel invitation' : 'Remove access', danger: true }).then(function (ok) {
        if (ok) A.del('/api/contacts/' + encodeURIComponent(c.id)).then(function (snap) { if (drawer) { drawer.close(); drawer = null; } D.apply(snap); NX.toast(inv ? 'Invitation cancelled.' : 'Access removed and logged.', { type: 'info' }); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
      });
    });
    var re = d.querySelector('#resend'); if (re) re.addEventListener('click', function () { NX.busy(re, 'Sending…', function () { return A.post('/api/contacts/' + encodeURIComponent(c.id) + '/resend', {}); }).then(function (r) { mailResult(c, r.mail, true); }, function () {}); });
    var note = d.querySelector('#ct-note'), ns = d.querySelector('#note-save');
    if (note) {
      note.addEventListener('input', function () { ns.hidden = note.value.trim() === (c.note || ''); });
      ns.addEventListener('click', function () { NX.busy(ns, 'Saving…', function () { return A.patch('/api/contacts/' + encodeURIComponent(c.id), { note: note.value.trim() }); }).then(function (snap) { D.apply(snap); NX.toast('Note saved.'); }, function () {}); });
    }
    on('#up', function () { move(c, -1); }); on('#down', function () { move(c, 1); });
    on('#order-all', function () { if (all().length < 2) { NX.toast('Add a second contact to set an order.', { type: 'info' }); return; } orderDialog(); });
    var ws = d.querySelector('#win-sel');
    if (ws) {
      var df = d.querySelector('#win-date-f'), di = d.querySelector('#win-date');
      ws.addEventListener('change', function () { df.hidden = ws.value !== 'date'; });
      on('#win-save', function (e) {
        var until = null, v = ws.value;
        if (v === 'date' && !di.value && c.until && c.status !== 'expired') { NX.toast('The end date is unchanged.', { type: 'info' }); return; }
        if (v === 'date') { var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(di.value); if (!p) { df.hidden = false; di.focus(); NX.toast('Pick the day access should end.', { type: 'warn' }); return; } until = new Date(+p[1], +p[2] - 1, +p[3], 23, 59).getTime(); }
        else if (v) until = Date.now() + (+v) * DAY;
        NX.busy(e.currentTarget, 'Saving…', function () { return A.patch('/api/contacts/' + encodeURIComponent(c.id), { until: until }); }).then(function (snap) { D.apply(snap); NX.toast(until ? esc(first(c.name)) + '’s access now ends on ' + NX.fmtDate(until) + '.' : esc(first(c.name)) + ' keeps access until you remove it.', { icon: 'clock' }); }, function () {});
      });
    }
    var wl = d.querySelector('#wr-letter'); if (wl) wl.addEventListener('click', function () { L.compose({ contactId: c.id, onSaved: function () { paintDrawer(true); } }); });
    var lt = d.querySelector('#ct-letters'); if (lt && L) L.wireRows(lt, function () { paintDrawer(true); });
  }

  function move(c, dir) {
    var ids = all().map(function (x) { return x.id; }), i = ids.indexOf(c.id), j = i + dir; if (j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    A.patch('/api/contacts/order', { ids: ids }).then(function (snap) { D.apply(snap); NX.toast(esc(first(c.name)) + ' is now number ' + (j + 1) + ' in the call order.', { icon: 'users' }); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
  }
  /* Sending, then Reached in N s: the row button and the panel under the table tell the same story */
  function testAlert(c) {
    if (ta && ta.phase === 'sending') return;
    var t0 = Date.now(); ta = { id: c.id, phase: 'sending' }; clearTimeout(taTimer); renderAll();
    var req = A.post('/api/contacts/' + encodeURIComponent(c.id) + '/test', {}).then(function (r) { return { r: r }; }, function (e) { return { e: e }; });
    Promise.all([req, new Promise(function (ok) { setTimeout(ok, 900); })]).then(function (x) {
      var res = x[0], f = first(c.name);
      if (res.e) { ta = { id: c.id, phase: 'done', ok: false, msg: res.e.message || 'The alert could not be sent. Try again.' }; NX.toast(esc(ta.msg), { type: 'err' }); }
      else {
        var r = res.r, m = r.mail || {}, ok = !!(r.inApp || m.delivered);
        ta = { id: c.id, phase: 'done', ok: ok, secs: Math.max(1, Math.round((Date.now() - t0) / 1000)),
          how: r.inApp && m.delivered ? 'It was delivered to their NEXUS account and email.' : r.inApp ? 'It was delivered to their NEXUS account.' : m.delivered ? 'It was emailed to ' + c.email + '. They have no NEXUS account yet.' : '',
          msg: f + ' has no NEXUS account yet and email is not set up on this server, so nothing could be delivered. The test is saved.' };
        D.apply(r);
      }
      if (acts[c.id]) acts[c.id].at = 0; /* the alert is in their activity: ask again */
      sigs.list = null; sigs.detail = null; renderAll();
      taTimer = setTimeout(function () { ta = null; sigs.list = null; sigs.detail = null; renderAll(); }, 25000);
    });
  }
  function testAll(btn) {
    var todo = all().filter(function (c) { return live(c) && untested(c); }), done = 0, fail = 0;
    NX.busy(btn, 'Sending…', function () {
      return todo.reduce(function (p, c) { return p.then(function () { return A.post('/api/contacts/' + encodeURIComponent(c.id) + '/test', {}).then(function (r) { D.apply(r); done++; }, function () { fail++; }); }); }, Promise.resolve());
    }).then(function () { NX.toast(done ? 'Test alerts sent to ' + done + (done === 1 ? ' person.' : ' people.') + (fail ? ' ' + fail + ' could not be sent.' : '') : 'No test alerts could be sent.', { icon: 'bell', type: done ? 'ok' : 'warn' }); });
  }
  function renderAll() { renderList(); renderDetail(); paintDrawer(); }

  /* ---------- the invitation has to reach the person: say honestly whether it did ---------- */
  function mailResult(c, mail, again) {
    mail = mail || {};
    if (mail.delivered) { NX.toast('Invitation ' + (again ? 're-sent' : 'sent') + ' to ' + esc(c.email), { icon: 'send' }); return; }
    if (mail.devLink) {
      var body = NX.h('<div><p class="muted" style="font-size:14.5px;margin-bottom:12px">This server has no email service set up, so NEXUS cannot send the message itself. Give ' + esc(first(c.name)) + ' this link. It works once and expires in 14 days.</p><div class="row gap-8"><input class="input grow" id="inv-link" readonly value="' + esc(mail.devLink) + '"><button class="btn ghost" type="button" id="copy-inv">' + I('copy', 16) + 'Copy</button></div></div>');
      NX.dialog({ title: 'Invitation ready', sub: esc(c.name) + ' · ' + esc(c.email), body: body, size: 'sm', actions: [{ label: 'Done', kind: 'primary' }], onOpen: function (api) {
        var inp = $('#inv-link', api.el); $('#copy-inv', api.el).addEventListener('click', function () { try { navigator.clipboard.writeText(inp.value).then(function () { NX.toast('Link copied'); }, function () { inp.select(); }); } catch (e) { inp.select(); } });
      } });
      return;
    }
    NX.toast('Saved, but email is not set up on this server, so ' + esc(c.email) + ' was not emailed. Ask your administrator to configure email.', { type: 'warn', duration: 7000 });
  }

  /* ---------- the demonstration: same data, different person ---------- */
  function openPreview(c) {
    var m = 'day';
    var dlg = NX.dialog({ title: 'What ' + esc(first(c.name)) + ' sees', sub: esc(c.name) + ' · ' + D.ROLES[c.role].label + '. This is the exact filtered view, not a mock-up.', size: 'lg', body: '<div id="pv"></div>', actions: [{ label: 'Close', kind: 'primary' }] });
    function paint() {
      var nodes = D.nodes.filter(function (n) { return n.id !== 'me'; }), f = NX.policy.filter(nodes, c.role, m);
      var full = f.visible.filter(function (v) { return v.perm === 'view'; }), sum = f.visible.filter(function (v) { return v.perm === 'summary'; });
      var row = function (v) {
        var n = v.node, T = D.TYPES[n.type];
        return '<div class="pv-row' + (v.perm === 'summary' ? ' mask' : '') + '"><span class="tile-ic sm">' + I(D.typeIcon(n), 16) + '</span><div class="grow"><b>' + esc(n.label) + '</b><small>' + (v.perm === 'summary' ? 'Details hidden' : esc(n.number ? n.cat ? D.cat(n).label + ' · ' + n.number : n.number : n.sub || T.label)) + '</small></div><span class="perm ' + v.perm + '">' + (v.perm === 'view' ? 'Full' : 'Summary') + '</span></div>';
      };
      dlg.body.querySelector('#pv').innerHTML = '<div class="row between wrap gap-16" style="margin-bottom:16px"><div class="seg"><button data-m="day" aria-pressed="' + (m === 'day') + '">Day to day</button><button data-m="emergency" aria-pressed="' + (m === 'emergency') + '">During an emergency</button></div><div class="row gap-8"><span class="perm view">' + full.length + ' full</span><span class="perm summary">' + sum.length + ' summary</span></div></div>' +
        (f.visible.length ? '<div class="pv-grid">' + full.concat(sum).map(row).join('') + '</div>' : '<div class="empty">' + I('lock', 30) + '<h4>Nothing is shared</h4><p>' + (nodes.length ? (m === 'day' ? 'This role sees nothing until an emergency is declared.' : 'No records are visible even in an emergency.') : 'Your vault is empty, so there is nothing to share yet.') + '</p></div>') +
        '<p class="faint" style="font-size:12.5px;margin-top:14px">' + f.hidden + ' record' + (f.hidden === 1 ? ' is' : 's are') + ' omitted entirely, with no hint that they exist.</p>';
      NX.hydrateIcons(dlg.body);
      dlg.body.querySelectorAll('[data-m]').forEach(function (b) { b.addEventListener('click', function () { m = b.dataset.m; paint(); }); });
    }
    paint();
  }

  /* ---------- edit, invite, call order ---------- */
  function editContact(c) {
    var body = '<div class="field"><label for="x-name">Full name</label><input class="input" id="x-name" maxlength="80" value="' + esc(c.name) + '"><span class="err">Enter their name.</span></div><div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:14px"><div class="field"><label for="x-rel">Relationship</label><input class="input" id="x-rel" maxlength="40" value="' + esc(c.relation) + '"></div><div class="field"><label for="x-ph">Phone <span class="faint">(optional)</span></label><input class="input" id="x-ph" maxlength="30" value="' + esc(c.phone) + '"></div></div>';
    NX.dialog({ title: 'Edit contact', body: body, size: 'sm', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save', kind: 'primary', onClick: function (api, btn) {
      var n = $('#x-name', api.el); if (n.value.trim().length < 2) { n.closest('.field').classList.add('invalid'); n.focus(); return false; }
      NX.busy(btn, 'Saving…', function () { return A.patch('/api/contacts/' + encodeURIComponent(c.id), { name: n.value.trim(), relation: $('#x-rel', api.el).value.trim(), phone: $('#x-ph', api.el).value.trim() }); }).then(function (snap) { D.apply(snap); api.close(); NX.toast('Contact updated'); }, function () {});
      return false;
    } }] });
  }
  function invite(role) {
    var form = NX.h('<form class="col" style="gap:16px" novalidate><div class="field"><label for="i-name">Full name</label><input class="input" id="i-name" required maxlength="80" placeholder="Asha Verma" autocomplete="off"><span class="err">Enter their name.</span></div>' +
      '<div class="field"><label for="i-mail">Email</label><input class="input" id="i-mail" type="email" required maxlength="160" placeholder="asha@example.com" autocomplete="off"><span class="err">Enter a valid email address.</span></div>' +
      '<div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:14px"><div class="field"><label for="i-rel">Relationship</label><input class="input" id="i-rel" maxlength="40" placeholder="Sister"></div>' +
      '<div class="field"><label for="i-role">What can they see?</label><select class="input" id="i-role">' + Object.keys(D.ROLES).map(function (r) { return '<option value="' + r + '"' + (r === (role || 'family') ? ' selected' : '') + '>' + D.ROLES[r].label + ' · ' + D.ROLES[r].blurb + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field"><label for="i-win">How long?</label><select class="input" id="i-win">' + WINDOWS.filter(function (w) { return w[0] !== 'date'; }).map(function (w) { return '<option value="' + w[0] + '">' + (w[0] ? 'For ' + w[1] : 'Until I remove them') + '</option>'; }).join('') + '</select><span class="hint">A lawyer for a few months, a house-sitter for a week. Access ends by itself and you are told.</span></div></form>');
    NX.dialog({ title: 'Invite a trusted contact', sub: 'They get an email with a link to join. You choose what they can see.', body: form, size: 'md', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Send invite', kind: 'primary', onClick: function (api, btn) {
      var n = form.querySelector('#i-name'), m = form.querySelector('#i-mail'), ok = true;
      n.closest('.field').classList.toggle('invalid', n.value.trim().length < 2); if (n.value.trim().length < 2) ok = false;
      var bad = !EMAIL.test(m.value.trim()); m.closest('.field').classList.toggle('invalid', bad); if (bad) ok = false;
      if (!ok) return false;
      var w = form.querySelector('#i-win').value;
      NX.busy(btn, 'Sending…', function () { return A.post('/api/contacts', { name: n.value.trim(), email: m.value.trim(), relation: form.querySelector('#i-rel').value.trim(), role: form.querySelector('#i-role').value, until: w ? Date.now() + (+w) * DAY : null }); }).then(function (r) {
        D.apply(r); api.close(); sel = r.contact.id; renderAll(); mailResult(r.contact, r.mail, false);
      }, function (er) { var f = er.status === 409 ? m : null; if (f) { f.closest('.field').classList.add('invalid'); f.closest('.field').querySelector('.err').textContent = er.message; } });
      return false;
    } }] });
  }
  function orderDialog() {
    var ids = all().map(function (c) { return c.id; });
    var body = NX.h('<div><p class="muted" style="font-size:14.5px;margin-bottom:14px">The first person is the first to try. The Emergency page and your emergency card list people in this order.</p><ol class="ct-order" id="ord"></ol></div>');
    function paint() {
      body.querySelector('#ord').innerHTML = ids.map(function (id, i) {
        var c = byId(id); return '<li data-id="' + esc(id) + '"><span class="ct-rank static">' + (i + 1) + '</span>' + NX.avatar(c.name, 34) + '<span class="grow"><b>' + esc(c.name) + '</b><small>' + esc(c.relation) + (c.status === 'expired' ? ' · access ended' : '') + '</small></span>' +
          '<button class="icon-btn" data-d="-1" aria-label="Move ' + esc(first(c.name)) + ' earlier"' + (i === 0 ? ' disabled' : '') + '>' + I('chevron-up', 18) + '</button><button class="icon-btn" data-d="1" aria-label="Move ' + esc(first(c.name)) + ' later"' + (i === ids.length - 1 ? ' disabled' : '') + '>' + I('chevron-down', 18) + '</button></li>';
      }).join(''); NX.hydrateIcons(body);
    }
    body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-d]'); if (!b || b.disabled) return;
      var li = b.closest('li'), i = ids.indexOf(li.dataset.id), j = i + (+b.dataset.d); if (j < 0 || j >= ids.length) return;
      ids.splice(j, 0, ids.splice(i, 1)[0]); paint();
      var again = body.querySelector('li[data-id="' + li.dataset.id + '"] [data-d="' + b.dataset.d + '"]'); if (again && !again.disabled) again.focus(); else { var other = body.querySelector('li[data-id="' + li.dataset.id + '"] [data-d]:not([disabled])'); if (other) other.focus(); }
    });
    paint();
    NX.dialog({ title: 'Call order', sub: 'Who to try first when something is wrong.', body: body, size: 'sm', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save order', kind: 'primary', onClick: function (api, btn) {
      NX.busy(btn, 'Saving…', function () { return A.patch('/api/contacts/order', { ids: ids }); }).then(function (snap) { D.apply(snap); api.close(); NX.toast('Call order saved.', { icon: 'users' }); }, function () {});
      return false;
    } }] });
  }

  /* ---------- wiring ---------- */
  $('#ct-list').addEventListener('click', function (e) {
    var row = e.target.closest('.ct-row'); if (!row) return;
    var c = byId(row.dataset.id); if (!c) return;
    var g = e.target.closest('[data-act]');
    if (g) {
      if (g.dataset.act === 'test') { sel = c.id; testAlert(c); }
      else if (g.dataset.act === 'resend') NX.busy(g, 'Sending…', function () { return A.post('/api/contacts/' + encodeURIComponent(c.id) + '/resend', {}); }).then(function (r) { mailResult(c, r.mail, true); }, function () {});
      else if (g.dataset.act === 'extend') { sel = c.id; renderAll(); openDrawer('access'); }
      return;
    }
    if (sel !== c.id && acts[c.id]) acts[c.id].at = 0; /* picking someone asks again, so what they just did is there */
    sel = c.id; renderAll();
    if (window.innerWidth < 1000) $('#ct-detail').scrollIntoView({ behavior: NX.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  });
  $('#ct-detail').addEventListener('click', function (e) { if (e.target.closest('[data-invite]')) invite(); });
  $('#invite').addEventListener('click', function () { invite(); });
  var rt = 0;
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'notifications' || k === 'drill') return; clearTimeout(rt); rt = setTimeout(renderAll, 60); });
  document.addEventListener('nx:letters', function () { clearTimeout(rt); rt = setTimeout(renderAll, 60); });
  setInterval(function () { if (!document.hidden) { sigs.list = null; sigs.detail = null; sigs.drawer = null; renderAll(); } }, 60000); // "5 min ago" stays true without a reload

  var qs = new URLSearchParams(location.search);
  if (qs.get('c') && byId(qs.get('c'))) sel = qs.get('c');
  renderAll();
  if (L) L.load().catch(function () {});
  if (qs.get('c') && /^(manage|access|letters)$/.test(qs.get('tab') || '')) setTimeout(function () { openDrawer(qs.get('tab')); }, 250);
  if (qs.get('add')) invite();
})();
