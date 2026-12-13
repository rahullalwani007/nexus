/* Dashboard, the card that talks to the server:
   · Check-in switch: how long until you need to say you are fine, an "I'm OK" button, and the settings that decide who is told and when.
   The top-bar pill is the everyday view of it, so the card joins the page only when it needs you (a check-in is due or missed) or when you
   come from the pill or a reminder (?checkin=1). The score history now lives inside the score card (dashboard.js). */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, DAY = 86400000, esc = NX.esc;
  var ci = null, ciBox = $('#checkin-card'), asked = /[?&]checkin=1/.test(location.search);
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var left = function (t) { var d = Math.ceil((t - Date.now()) / DAY); return d <= 0 ? 'less than a day' : plural(d, 'day'); };
  var dayLabel = function (t) { return NX.fmtDate(t).replace(/ \d{4}$/, ''); };

  /* ---------- check-in ---------- */
  function track(s) {
    var a = s.intervalDays * DAY, b = s.graceDays * DAY, c = s.autoEmergency ? 2 * DAY : Math.round((a + b) * 0.22), tot = a + b + c;
    var pos = Math.max(0, Math.min(1, (Date.now() - s.last) / tot)), pa = a / tot * 100, pb = b / tot * 100;
    return '<div class="ci-track" role="img" aria-label="' + esc(plural(Math.max(0, Math.ceil((s.dueAt - Date.now()) / DAY)), 'day') + ' until the next check-in') + '">' +
      '<i class="ok" style="width:' + pa + '%"></i><i class="warn" style="width:' + pb + '%"></i><i class="danger" style="width:' + (100 - pa - pb) + '%"></i><b class="ci-you" style="left:' + (pos * 100) + '%"></b></div>' +
      '<dl class="ci-key"><div><dt><span class="dot ok"></span>Check in by</dt><dd>' + dayLabel(s.dueAt) + '</dd></div><div><dt><span class="dot warn"></span>Contacts told</dt><dd>' + dayLabel(s.missAt) + '</dd></div>' +
      (s.autoEmergency ? '<div><dt><span class="dot danger"></span>Emergency access</dt><dd>' + dayLabel(s.escalateAt) + '</dd></div>' : '') + '</dl>';
  }
  function renderCheckin(v) {
    if (v) ci = v;
    if (!ci) return;
    if (NX.checkinPill && ci.state) NX.checkinPill(ci.state);
    var s = ci.state, set = ci.settings, who = ci.alertees || [], names = who.map(function (p) { return p.name.split(' ')[0]; });
    ciBox.hidden = !(asked || (s.enabled && s.stage !== 'ok'));
    if (!s.enabled) {
      ciBox.innerHTML = '<div class="card-head"><h3>Check-in switch</h3><span class="badge muted">Off</span></div>' +
        '<div class="ci-off"><span class="tile-ic lg brand">' + I('heart-pulse', 26) + '</span><div><b>If you go quiet, the people you trust find out.</b>' +
        '<p class="muted">Check in every so often with one tap. If you miss it, NEXUS reminds you first, then tells your ' + (who.length ? esc(names.slice(0, 2).join(' and ')) : 'family and emergency contacts') + '.</p></div></div>' +
        '<div class="row gap-8 wrap"><button class="btn primary" type="button" id="ci-on">' + I('check', 18) + 'Turn on check-ins</button></div>';
      NX.hydrateIcons(ciBox); $('#ci-on').addEventListener('click', function () { settings(true); }); return;
    }
    var tone = s.stage === 'ok' ? 'ok' : s.stage === 'due' ? 'warn' : 'danger', badge = { ok: 'On track', due: 'Check in now', missed: 'Contacts told', escalated: 'Emergency opened' }[s.stage];
    var head = s.stage === 'ok' ? 'Next check-in in ' + left(s.dueAt) : s.stage === 'due' ? 'Time to check in' : s.stage === 'missed' ? 'Your contacts have been told' : 'Emergency access is open';
    var sub = s.stage === 'ok' ? 'Last check-in ' + (s.daysSince === 0 ? 'today' : plural(s.daysSince, 'day') + ' ago') + '. Every ' + plural(s.intervalDays, 'day') + '.' :
      s.stage === 'due' ? 'Your contacts are told in ' + left(s.missAt) + ' if you do not.' :
      s.stage === 'missed' ? 'You have not checked in for ' + plural(s.daysSince, 'day') + '. Check in so they know you are fine.' : 'Opened automatically after ' + plural(s.daysSince, 'day') + ' without a check-in. End it from Emergency once you are back.';
    ciBox.innerHTML = '<div class="card-head"><h3>Check-in switch</h3><span class="badge ' + tone + '">' + badge + '</span></div>' +
      '<div class="ci-body"><div class="ci-main"><b class="ci-head ' + tone + '">' + esc(head) + '</b><p class="muted">' + esc(sub) + '</p></div>' + track(s) + '</div>' +
      '<div class="row gap-8 wrap ci-act"><button class="btn primary" type="button" id="ci-ok">' + I('heart-pulse', 18) + 'I am OK</button><button class="btn ghost" type="button" id="ci-set">' + I('sliders', 18) + 'Settings</button></div>' +
      (!who.length ? '<p class="ci-warn">' + I('alert-circle', 15) + 'No family or emergency contact yet, so nobody would be told. <a href="contacts.html">Invite one</a>.</p>' : '<p class="ci-who">' + I('users', 15) + 'Told if you miss: ' + esc(names.join(', ')) + '</p>');
    NX.hydrateIcons(ciBox);
    $('#ci-ok').addEventListener('click', function () {
      var b = this; NX.busy(b, 'Checking in…', function () { return NX.api.post('/api/checkin', {}); }).then(function (r) {
        renderCheckin(r); if (NX.location) NX.location.after('checkin'); NX.toast(r.emergencyActive ? 'Checked in. Emergency access is still open. End it from the Emergency page.' : 'Checked in. Your contacts know you are fine.');
      }, function (e) { NX.toast(e.message || 'Could not check in.', 'error'); });
    });
    $('#ci-set').addEventListener('click', function () { settings(false); });
  }
  function sw(id, label, hint, on) { return '<label class="sw-row" for="' + id + '"><span class="grow"><b>' + label + '</b><small>' + hint + '</small></span><span class="switch"><input type="checkbox" id="' + id + '" role="switch"' + (on ? ' checked' : '') + '><i></i></span></label>'; }
  function preview(iv, gr, auto) {
    var out = ['<li><b>Day ' + iv + '.</b> You get a reminder by email and in the app' + '. Tap “I am OK” to reset the clock.</li>', '<li><b>Day ' + (iv + gr) + '.</b> Your family and emergency contacts are told you have not checked in.</li>'];
    out.push(auto ? '<li><b>Day ' + (iv + gr + 2) + '.</b> Emergency access opens for your contacts.</li>' : '<li>Emergency access stays closed unless you or a contact opens it.</li>');
    return out.join('');
  }
  function settings(first) {
    var s = ci.settings, who = ci.alertees || [], hasWho = who.length > 0;
    var body = '<form class="col" style="gap:16px" id="cs-f" novalidate>' +
      '<div class="grid g2" style="gap:14px"><div class="field"><label for="cs-iv">Check in every</label><select class="input" id="cs-iv">' + [1, 3, 7, 14, 30, 60, 90].map(function (n) { return '<option value="' + n + '"' + (n === s.intervalDays ? ' selected' : '') + '>' + (n === 1 ? 'Day' : n % 7 === 0 && n < 60 ? plural(n / 7, 'week') : plural(n, 'day')) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="cs-gr">Then wait</label><select class="input" id="cs-gr">' + [1, 2, 3, 5, 7, 14].map(function (n) { return '<option value="' + n + '"' + (n === s.graceDays ? ' selected' : '') + '>' + plural(n, 'more day') + '</option>'; }).join('') + '</select></div></div>' +
      sw('cs-login', 'Signing in counts as a check-in', 'If you open NEXUS, the clock resets by itself.', s.countLogin) +
      sw('cs-auto', 'Open emergency access automatically', hasWho ? 'Two days after your contacts are told, they can see what your emergency rules allow.' : 'Add a family or emergency contact first. Someone has to be told.', s.autoEmergency && hasWho).replace('<input', hasWho ? '<input' : '<input disabled') +
      '<div class="ci-prev"><b>What happens</b><ol id="cs-prev"></ol></div></form>';
    var dlg = NX.dialog({ title: first ? 'Turn on check-ins' : 'Check-in settings', sub: 'You stay in control. Check in any time to start over.', body: body, size: 'md', actions: [
      { label: 'Cancel', kind: 'ghost' },
      s.enabled ? { label: 'Turn off', kind: 'ghost', onClick: function (d, b) { save(false, d, b); return false; }, keepOpen: true } : null,
      { label: first || !s.enabled ? 'Turn on' : 'Save', kind: 'primary', onClick: function (d, b) { save(true, d, b); return false; }, keepOpen: true }
    ].filter(Boolean) });
    var el = dlg.el, g = function (id) { return $(id, el); };
    function pv() { g('#cs-prev').innerHTML = preview(+g('#cs-iv').value, +g('#cs-gr').value, g('#cs-auto').checked); }
    ['#cs-iv', '#cs-gr', '#cs-auto'].forEach(function (k) { g(k).addEventListener('change', pv); }); pv();
    function save(on, d, b) {
      NX.busy(b, 'Saving…', function () { return NX.api.put('/api/checkin', { enabled: on, intervalDays: +g('#cs-iv').value, graceDays: +g('#cs-gr').value, countLogin: g('#cs-login').checked, autoEmergency: on && g('#cs-auto').checked }); }).then(function (r) {
        renderCheckin(r); d.close(); NX.toast(on ? 'Check-ins are on.' : 'Check-ins are off.');
      }, function (e) { NX.toast(e.message || 'Could not save.', 'error'); });
    }
  }
  function loadCheckin() {
    NX.api.get('/api/checkin', { quiet: true }).then(function (r) { renderCheckin(r); }, function () { ciBox.hidden = true; });
  }

  loadCheckin();
  /* coming back from the reminder e-mail or notification */
  if (/[?&]checkin=1/.test(location.search)) setTimeout(function () { ciBox.scrollIntoView({ block: 'center' }); ciBox.classList.add('flash'); }, 500);
  /* the stage can change while the tab is open: a skip from the presenter, or the server moving it on */
  var ct = 0;
  document.addEventListener('nx:checkin', function () {
    clearTimeout(ct);
    ct = setTimeout(function () {
      var before = ci && ci.state && ci.state.stage;
      NX.api.get('/api/checkin', { quiet: true }).then(function (r) {
        renderCheckin(r);
        if (before && r.state.stage !== before && !NX.reducedMotion()) { ciBox.classList.remove('flash'); void ciBox.offsetWidth; ciBox.classList.add('flash'); setTimeout(function () { ciBox.classList.remove('flash'); }, 1900); }
      }, function () {});
    }, 150);
  });
  /* a check-in made from the top-bar pill: the card follows without asking the server again */
  document.addEventListener('nx:checkin', function (e) { if (e.detail && e.detail.state) renderCheckin(e.detail); });
  /* the stage can change while the tab is open */
  setInterval(function () { if (!document.hidden && ci && ci.state.enabled) NX.api.get('/api/checkin', { quiet: true }).then(renderCheckin, function () {}); }, 5 * 60000);
})();
