/* NEXUS — Presenter panel. Only the demo accounts get the button that opens it, and this file is not even downloaded until then.
   It lists the story for the role you are signed in as, skips ahead in time for the demo owner, and resets the demo. Nothing here exists on a real account. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, A = NX.api, $ = NX.$, esc = NX.esc, role = NX.sess.role;
  var el = null, done = {}, KEY = 'nx.pres.' + role;
  try { done = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { done = {}; }
  var mark = function (i) { done[i] = 1; try { sessionStorage.setItem(KEY, JSON.stringify(done)); } catch (e) { /* ignore */ } };

  function skip(days, hours) {
    return A.post('/api/demo/skip', { days: days || 0, hours: hours || 0 }).then(function (r) {
      NX.toast('Skipped ' + esc(r.skipped) + ' ahead.', { icon: 'clock' });
      D.refresh().catch(function () {}); document.dispatchEvent(new CustomEvent('nx:checkin')); status();
      return r;
    });
  }
  function asKarthik() {
    return A.post('/api/demo/contact-request', {}).then(function (r) { D.hydrate({ access: r.access }); D.changed('access'); NX.toast('Karthik asked for emergency access.', { type: 'warn', icon: 'key' }); });
  }

  /* what to do and what to say, in order */
  var STORY = {
    owner: [
      { t: 'Show your score and check-in', say: 'Everything starts from your own records. The dashboard shows how prepared you are, and whether you are on track to check in.', go: 'dashboard.html' },
      { t: 'Add a document', say: 'Drop in any PDF or photo. NEXUS reads it, files it, links it to related records and updates the score.', go: 'vault.html?upload=1' },
      { t: 'Go quiet for 17 days', say: 'Nobody can wait weeks in a demo, so this moves your last check-in back. Watch the dashboard: you were reminded, then your family was told.', run: function () { return skip(17); }, go: 'dashboard.html' },
      { t: 'A family member asks for access', say: 'Karthik cannot reach you. He confirms with a code sent to his email, so a stolen login is not enough. The request reaches you at once.', run: asKarthik, go: 'emergency.html' },
      { t: 'Approve it, or stay silent', say: 'You can approve or deny right now. If you do nothing, it opens by itself when the wait ends. This button fast-forwards that wait.', run: function () { return skip(0, 24); }, go: 'emergency.html' },
      { t: 'Prove the log cannot be changed', say: 'Every step above is in a chain of hashes. Edit any entry in the database and verification points to exactly where the chain broke.', go: 'audit.html?verify=1' }
    ],
    contact: [
      { t: 'See what is shared with you', say: 'Karthik sees only what Ananya chose. Anything hidden is not in the page at all, and every view is logged for her.', go: 'shared.html' },
      { t: 'Ask to open an emergency', say: 'Ananya asked contacts to request access first. You confirm it is you with a code, then she decides.', go: 'shared.html?ask=1' },
      { t: 'Enter the code', say: 'In demo mode the code is shown on screen, because no email is sent. With email set up it arrives in the inbox.', go: 'shared.html' },
      { t: 'Watch it on her side', say: 'Open a private window, sign in as Ananya, and her screen shows your request live, with the time she has left.', go: 'shared.html' }
    ],
    admin: [
      { t: 'Show the system overview', say: 'Administrators see activity and health, never anyone’s documents.', go: 'admin.html' },
      { t: 'Verify the system audit chain', say: 'The system keeps its own hash-chained log. Verify it, then simulate tampering and verify again.', go: 'audit.html?verify=1' }
    ]
  };

  function status() {
    var box = $('#pr-status', el); if (!box || role !== 'owner') return;
    A.get('/api/checkin', { quiet: true }).then(function (c) {
      var s = c.state, a = D.access(), w = a && (a.requests || []).filter(function (r) { return r.status === 'waiting'; })[0];
      var ci = !s.enabled ? 'Check-in is off' : { ok: 'Check-in on track', due: 'Check-in overdue, you were reminded', missed: 'Check-in missed, contacts were told', escalated: 'Emergency opened by silence' }[s.stage];
      box.innerHTML = '<span class="pr-pill ' + (s.stage === 'ok' ? 'ok' : s.stage === 'due' ? 'warn' : 'danger') + '">' + esc(ci) + '</span>' + (w ? '<span class="pr-pill danger">' + esc(w.contact.name.split(' ')[0]) + ' is waiting for your answer</span>' : '') + (NX.emergency.get().active ? '<span class="pr-pill danger">Emergency is open</span>' : '');
    }, function () {});
  }

  function build() {
    var steps = STORY[role] || [];
    el = document.createElement('aside'); el.className = 'pres-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Presenter'); el.hidden = true;
    el.innerHTML = '<header><div><b>Presenter</b><small>Demo accounts only</small></div><button class="icon-btn" type="button" data-close aria-label="Close presenter">' + I('x', 18) + '</button></header>' +
      (role === 'owner' ? '<div class="pr-status" id="pr-status"></div>' : '') +
      '<ol class="pr-steps">' + steps.map(function (s, i) {
        return '<li class="' + (done[i] ? 'done' : '') + '"><span class="pr-n">' + (done[i] ? I('check', 13) : i + 1) + '</span><div class="grow"><b>' + esc(s.t) + '</b><p>' + esc(s.say) + '</p><button class="btn sm ' + (done[i] ? 'ghost' : 'primary') + '" type="button" data-step="' + i + '">' + I(s.run ? 'zap' : 'arrow-right', 14) + (s.run ? 'Do it' : 'Open') + '</button></div></li>';
      }).join('') + '</ol>' +
      (role === 'owner' ? '<div class="pr-skip"><b>Skip ahead</b><div class="row gap-8 wrap">' + [[0, 6, '6 hours'], [0, 24, '24 hours'], [3, 0, '3 days'], [10, 0, '10 days'], [17, 0, '17 days']].map(function (x) { return '<button class="btn sm ghost" type="button" data-skip="' + x[0] + ',' + x[1] + '">+' + x[2] + '</button>'; }).join('') + '</div><small>Moves your last check-in and any open request back by that much. The real clock is never touched, and each skip is logged.</small></div>' : '') +
      '<footer><p>' + (role === 'owner' ? 'To show both sides at once, open a private window and sign in as Karthik.' : role === 'contact' ? 'To show both sides at once, open a private window and sign in as Ananya.' : 'Switch demo role from your account menu at any time.') + '</p>' + (role === 'owner' ? '<button class="btn sm ghost" type="button" id="pr-reset">' + I('refresh', 14) + 'Reset the demo</button>' : '') + '</footer>';
    document.body.appendChild(el); NX.hydrateIcons(el);
    el.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) return close();
      var st = e.target.closest('[data-step]');
      if (st) {
        var i = +st.dataset.step, s = steps[i]; mark(i);
        NX.busy(st, 'Working…', function () { return Promise.resolve(s.run ? s.run() : null); }).then(function () { if (s.go) { if (location.pathname.split('/').pop() === s.go.split('?')[0] && s.go.indexOf('?') < 0) { close(); D.refreshSoon(); } else NX.go('app/' + s.go); } else { st.closest('li').classList.add('done'); } }, function () {});
        return;
      }
      var sk = e.target.closest('[data-skip]');
      if (sk) { var p = sk.dataset.skip.split(','); NX.busy(sk, '…', function () { return skip(+p[0], +p[1]); }).catch(function () {}); return; }
      if (e.target.closest('#pr-reset')) NX.confirm({ title: 'Reset the demo?', text: 'This restores Ananya’s sample workspace, contacts, history and check-in to how they started. Anything you added is removed.', confirmLabel: 'Reset', danger: true }).then(function (ok) {
        if (ok) A.post('/api/me/reset-demo', {}).then(function () { try { sessionStorage.removeItem(KEY); } catch (x) { /* ignore */ } NX.flash.set('The demo was reset.'); location.reload(); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
      });
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el.hidden && !document.querySelector('dialog[open]')) close(); });
  }
  function open() { if (!el) build(); el.hidden = false; document.body.classList.add('pres-open'); var f = $('#pres-fab'); if (f) f.setAttribute('aria-expanded', 'true'); status(); var c = el.querySelector('[data-close]'); if (c) c.focus({ preventScroll: true }); }
  function close() { if (!el) return; el.hidden = true; document.body.classList.remove('pres-open'); var f = $('#pres-fab'); if (f) { f.setAttribute('aria-expanded', 'false'); f.focus({ preventScroll: true }); } }
  document.addEventListener('nx:state', function (e) { if (el && !el.hidden && e.detail && (e.detail.key === 'refresh' || e.detail.key === 'access')) status(); });
  NX.presenter = { open: open, close: close, toggle: function () { if (el && !el.hidden) close(); else open(); } };
})();
