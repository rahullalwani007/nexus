/* NEXUS — "If you go quiet": the check-in switch as a timeline, with a safe dry run.
   The timeline is worked out here from the owner's own check-in settings and call order (engine.switchPlan, the same rules the server follows).
   "Preview missed check-in" walks through it step by step on the page. It sends nothing, writes nothing and changes nothing.

   NX.hubSwitch.html()        the card (loading), as a string
   NX.hubSwitch.mount(scope)  fetch the check-in state and draw the card inside scope
   NX.hubSwitch.stop()        stop a preview that is running */
(function () {
  var NX = window.NX, E = NX.engine, D = NX.data, I = NX.icon, esc = NX.esc, $ = NX.$;
  var ci = null, plan = null, host = null, run = 0, ico = { checkin: 'heart-pulse', reminder: 'bell', told: 'users', open: 'unlock', hold: 'lock' };

  function html() { return '<section class="eh-sw" id="eh-sw"><div class="eh-hd"><h3 class="eh-h">If you go quiet</h3><span class="st" id="sw-badge">Loading</span></div><p class="eh-p">What happens if you stop checking in. A preview sends nothing.</p><div id="sw-body"><div class="skel" style="height:140px;border-radius:12px"></div></div></section>'; }

  function when(s, i, steps) {
    if (s.at == null) return '';
    var prev = steps[i - 1];
    if (s.kind === 'told' && prev && prev.kind === 'told') { var m = Math.round((s.at - prev.at) / 60000); return m + ' min later'; }
    var ms = s.at - D.now(), d = Math.round(Math.abs(ms) / 864e5), h = Math.round(Math.abs(ms) / 36e5);
    if (Math.abs(ms) < 6e4) return 'now';
    if (ms < 0) return Math.abs(ms) < 864e5 ? h + (h === 1 ? ' hour ago' : ' hours ago') : d + (d === 1 ? ' day ago' : ' days ago');
    return ms < 864e5 ? 'in ' + Math.max(1, h) + ' h' : 'in ' + d + ' day' + (d === 1 ? '' : 's');
  }
  function dayOf(s, last) { return s.at == null ? '' : 'Day ' + Math.floor((s.at - last) / 864e5); }

  function build() {
    var st = ci.state || {}, set = ci.settings || {}, on = !!set.enabled, now = D.now();
    var order = D.callOrder().filter(function (c) { return c.role === 'family' || c.role === 'emergency'; });
    var basis = on && st.enabled ? { last: st.last, intervalDays: st.intervalDays, graceDays: st.graceDays, autoEmergency: !!st.autoEmergency } : { last: now, intervalDays: set.intervalDays || 14, graceDays: set.graceDays || 3, autoEmergency: !!set.autoEmergency };
    plan = E.switchPlan(basis, order, now); plan.basis = basis; plan.on = on;
  }

  function stepsHtml() {
    return '<ol class="eh-tl" id="sw-tl">' + plan.steps.map(function (s, i, a) {
      return '<li class="' + s.state + '" data-i="' + i + '"' + (s.at != null ? ' title="' + esc(NX.fmtDate(s.at) + ' ' + NX.fmtTime(s.at)) + '"' : '') + '><i class="d">' + I(ico[s.kind] || 'check', 12) + '</i><div class="t"><b>' + esc(s.title) + '</b><span>' + esc(s.text) + '</span></div><time>' + esc(when(s, i, a)) + '</time></li>';
    }).join('') + '</ol>';
  }

  function paint() {
    var body = $('#sw-body', host); if (!body || !plan) return;
    var set = ci.settings || {}, badge = $('#sw-badge', host);
    badge.textContent = plan.on ? 'Every ' + set.intervalDays + ' days · ' + set.graceDays + ' days to answer' : 'Check-in is off'; badge.className = 'st' + (plan.on ? '' : ' a');
    var stage = (ci.state || {}).stage, skip = D.config().demo && plan.on && (stage === 'missed' || stage === 'escalated');
    body.innerHTML = (plan.on ? '' : '<p class="eh-note">Check-in is off, so this is what would happen with the usual settings. <a href="settings.html#checkin">Turn it on in Settings</a>.</p>') + stepsHtml() +
      '<p class="eh-pv" id="sw-pv" aria-live="polite" hidden></p>' +
      '<div class="eh-btns"><button class="btn sm primary" type="button" id="sw-run">' + I('play', 14) + 'Preview missed check-in</button><a class="btn sm ghost" href="settings.html#checkin">' + I('sliders', 14) + 'Change settings</a>' + (skip ? '<button class="btn sm ghost" type="button" id="sw-skip">' + I('fast-forward', 14) + 'Skip ahead 30 min (demo)</button>' : '') + '</div>';
    NX.hydrateIcons(body);
    $('#sw-run', host).addEventListener('click', preview);
    var sk = $('#sw-skip', host); if (sk) sk.addEventListener('click', function () { NX.busy(sk, 'Skipping…', function () { return NX.api.post('/api/checkin/skip', {}); }).then(function () { load(); NX.toast('Skipped ahead 30 minutes. The next person in your call order is told.', { type: 'info' }); }, function () {}); });
  }

  /* the dry run: each step lights up in turn with its day, then a line says nothing was sent. The page is the only thing that changes. */
  function preview() {
    var tl = $('#sw-tl', host), btn = $('#sw-run', host), pv = $('#sw-pv', host), badge = $('#sw-badge', host), my = ++run;
    if (!tl) return;
    var items = [].slice.call(tl.children), quick = NX.reducedMotion(), last = plan.basis.last;
    items.forEach(function (li) { li.classList.remove('lit'); var x = li.querySelector('.pvd'); if (x) x.remove(); });
    tl.classList.add('pv'); btn.disabled = true; btn.innerHTML = I('play', 14) + 'Previewing…'; NX.hydrateIcons(btn);
    badge.textContent = 'Preview · nothing is sent'; badge.className = 'st a'; pv.hidden = false; pv.textContent = 'Preview only. Nobody is contacted and nothing changes.';
    (function next(i) {
      if (my !== run || !host || !document.body.contains(tl)) return;
      if (i >= items.length) {
        tl.classList.remove('pv'); btn.disabled = false; btn.innerHTML = I('play', 14) + 'Run the preview again'; NX.hydrateIcons(btn);
        pv.textContent = 'Preview finished. Nobody was told and nothing changed.'; badge.textContent = plan.on ? 'Every ' + (ci.settings.intervalDays) + ' days · ' + ci.settings.graceDays + ' days to answer' : 'Check-in is off'; badge.className = 'st' + (plan.on ? '' : ' a');
        return;
      }
      var li = items[i], s = plan.steps[i]; li.classList.add('lit');
      var d = dayOf(s, last); if (d) { var t = document.createElement('em'); t.className = 'pvd'; t.textContent = d; li.querySelector('.t').appendChild(t); }
      if (s.kind === 'told' || s.kind === 'open') pv.textContent = 'Preview: ' + s.title.toLowerCase() + '. In real life this would send an alert. Here it sends nothing.';
      setTimeout(function () { next(i + 1); }, quick ? 0 : 720);
    })(0);
  }

  function load() {
    return NX.api.get('/api/checkin', { quiet: true }).then(function (r) { ci = r; build(); paint(); }, function () {
      var b = $('#sw-body', host); if (b) b.innerHTML = '<p class="eh-p">The check-in switch could not be loaded. Try again in a moment.</p>';
      var g = $('#sw-badge', host); if (g) g.textContent = '';
    });
  }
  function mount(scope) { host = $('#eh-sw', scope || document); if (!host) return; load(); }
  function stop() { run++; }
  /* the call order or settings changed under the page: redraw from what we already fetched */
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'refresh' && host && document.body.contains(host) && ci && !$('#sw-tl.pv', host)) { build(); paint(); } });
  document.addEventListener('nx:checkin', function () { if (host && document.body.contains(host)) load(); });

  NX.hubSwitch = { html: html, mount: mount, stop: stop };
})();
