/* Calendar: renewals, expiries and the check-in date on a month grid. Pick a day to see what is due and add it to a calendar app (.ics). */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, esc = NX.esc, DAY = 86400000;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], WFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var keyOf = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var parse = function (k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
  /* the day a stored date means: "2026-12-27" is that day, a timestamp is the day it is here (the server does the same for .ics files) */
  var dayOf = function (v) { if (v == null || v === '') return null; if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10); var d = new Date(v); return isNaN(d) ? null : keyOf(d); };
  var todayKey = function () { return keyOf(new Date()); };
  var daysTo = function (k) { return Math.round((parse(k) - parse(todayKey())) / DAY); };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var tz = new Date().getTimezoneOffset();
  var icsUrl = function (id) { return id ? '/api/calendar/' + encodeURIComponent(id) + '/event.ics?tz=' + tz : '/api/calendar.ics?tz=' + tz; };

  var now = new Date(), view = { y: now.getFullYear(), m: now.getMonth() }, sel = todayKey(), showPast = false, ci = null;
  /* a reminder opens the calendar on its date: calendar.html?d=2027-03-31 */
  (function () { var q = /[?&]d=(\d{4}-\d{2}-\d{2})/.exec(location.search); if (!q) return; var pd = parse(q[1]); if (!isNaN(pd) && keyOf(pd) === q[1]) { view = { y: pd.getFullYear(), m: pd.getMonth() }; sel = q[1]; } })();

  function events() {
    var out = [];
    D.nodes.filter(function (n) { return n.type === 'deadline' && n.date; }).forEach(function (n) {
      var k = dayOf(n.date); if (!k) return;
      var doc = D.neighbors(n.id).filter(function (x) { return D.node(x.id).type === 'document'; })[0], dd = daysTo(k);
      out.push({ id: n.id, day: k, title: n.label, sub: n.sub || '', kind: 'deadline', tone: NX.dueTone(dd), days: dd, doc: doc ? doc.id : null, icon: 'calendar' });
    });
    if (ci && ci.state && ci.state.enabled) { var ck = dayOf(ci.state.dueAt); if (ck) out.push({ id: 'checkin', day: ck, title: 'Check in with NEXUS', short: 'Check in', sub: 'Tap "I am OK" so your contacts know you are fine.', kind: 'checkin', tone: ci.state.stage === 'ok' ? 'ok' : 'warn', days: daysTo(ck), icon: 'heart-pulse' }); }
    if (showPast) D.timeline().forEach(function (x) {
      if (x.kind === 'renewal') return; var k = dayOf(x.date); if (!k || parse(k) > parse(todayKey())) return;
      out.push({ id: null, day: k, title: x.title, sub: x.detail || '', kind: 'activity', tone: 'muted', days: daysTo(k), icon: (D.KINDS[x.kind] || {}).icon || 'history', node: x.node || null });
    });
    return out;
  }
  var byDay = function (evs) { var m = {}; evs.forEach(function (e) { (m[e.day] = m[e.day] || []).push(e); }); return m; };
  var rank = { deadline: 0, checkin: 1, activity: 2 };

  /* ---------- month grid ---------- */
  var picked = false, enterDone = false, noteShown = false;
  function gridHtml(evs) {
    var map = byDay(evs), first = new Date(view.y, view.m, 1), lead = (first.getDay() + 6) % 7, total = Math.ceil((lead + new Date(view.y, view.m + 1, 0).getDate()) / 7) * 7, tk = todayKey(), cells = '';
    for (var i = 0; i < total; i++) {
      var d = new Date(view.y, view.m, 1 - lead + i), k = keyOf(d), list = (map[k] || []).slice().sort(function (a, b) { return rank[a.kind] - rank[b.kind]; }), out = d.getMonth() !== view.m;
      var label = WFULL[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + (k === tk ? ', today' : '') + (list.length ? '. ' + list.map(function (e) { return e.title; }).join('; ') : '. Nothing due');
      cells += '<button type="button" class="cal-cell' + (out ? ' out' : '') + (k === tk ? ' today' : '') + (picked && k === sel ? ' sel' : '') + '" data-d="' + k + '" tabindex="' + (k === sel ? 0 : -1) + '" aria-label="' + esc(label) + '"' + (k === sel ? ' aria-current="date"' : '') + '>' +
        '<span class="cal-n">' + d.getDate() + '</span>' +
        list.slice(0, 2).map(function (e) { return '<span class="cal-ev ' + e.tone + '">' + esc(e.short || e.title) + '</span>'; }).join('') + (list.length > 2 ? '<span class="cal-more">+' + (list.length - 2) + ' more</span>' : '') + '</button>';
    }
    return cells;
  }
  function renderMonth(evs) {
    var cal = $('#cal');
    if (!$('#cal-grid')) {
      cal.innerHTML = '<div class="cal-head"><h2 id="cal-title"></h2><button class="ib" type="button" id="cal-prev" aria-label="Previous month">' + I('chevron-left', 16) + '</button><button class="ib" type="button" id="cal-next-m" aria-label="Next month">' + I('chevron-right', 16) + '</button>' +
        '<div class="grp"><button class="chip past" type="button" id="cal-past" aria-pressed="false">Past activity</button><button class="chip" type="button" id="cal-today">Today</button></div></div>' +
        '<div class="cal-stage enter" id="cal-stage"><div class="cal-dow" aria-hidden="true">' + WDAY.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div><div class="cal-grid" id="cal-grid" role="group"></div></div>' +
        '<p class="cal-note" id="cal-note" style="opacity:0;transition:opacity .5s var(--ease-ss)">Every file includes reminders 30, 7 and 1 days before each deadline.</p>';
      NX.hydrateIcons(cal); setTimeout(function () { var st = $('#cal-stage'); if (st) st.classList.remove('enter'); }, 1200);
    }
    $('#cal-title').textContent = MONTHS[view.m] + ' ' + view.y; $('#cal-past').setAttribute('aria-pressed', showPast);
    var g = $('#cal-grid'); g.setAttribute('aria-label', MONTHS[view.m] + ' ' + view.y); g.innerHTML = gridHtml(evs);
  }

  /* the month slides: the old one drifts out one way while the new one drifts in from the other, then its dates appear one by one */
  function slide(dir, evs) {
    var g = $('#cal-grid'), st = $('#cal-stage'), t = $('#cal-title');
    if (NX.reducedMotion() || !g.animate) { renderMonth(evs); return; }
    var ghost = g.cloneNode(true); ghost.removeAttribute('id'); ghost.classList.add('cal-ghost'); ghost.setAttribute('aria-hidden', 'true'); NX.$$('button', ghost).forEach(function (b) { b.tabIndex = -1; });
    ghost.style.top = g.offsetTop + 'px'; st.appendChild(ghost);
    var ss = 'cubic-bezier(.3333,0,.6667,1)';
    ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(' + (-dir * 24) + 'px)' }], { duration: 600, easing: ss, fill: 'forwards' }).onfinish = function () { ghost.remove(); };
    var was = t.textContent; renderMonth(evs); t.textContent = was;
    setTimeout(function () { t.textContent = MONTHS[view.m] + ' ' + view.y; }, 300);
    g.animate([{ opacity: 0, transform: 'translateX(' + (dir * 24) + 'px)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: ss });
    NX.$$('.cal-ev', g).forEach(function (e, i) { e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 500 + i * 250, easing: ss, fill: 'backwards' }); });
  }

  /* ---------- the chosen day, only once you pick one ---------- */
  function renderDay(evs) {
    var box = $('#cal-day'); box.hidden = !picked; if (!picked) return;
    var list = evs.filter(function (e) { return e.day === sel; }).sort(function (a, b) { return rank[a.kind] - rank[b.kind]; }), d = parse(sel), dd = daysTo(sel);
    var rel = dd === 0 ? 'Today' : dd === 1 ? 'Tomorrow' : dd === -1 ? 'Yesterday' : dd > 0 ? 'In ' + plural(dd, 'day') : plural(-dd, 'day') + ' ago';
    var anyDeadline = evs.some(function (e) { return e.kind === 'deadline'; });
    box.className = 'cal-sec cal-day';
    box.innerHTML = '<h3>' + WFULL[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + '<span class="st">' + rel + '</span></h3>' +
      (list.length ? list.map(function (e) {
        var open = e.kind === 'checkin' ? '<a class="btn sm ghost" href="dashboard.html?checkin=1">Open</a>' : e.doc ? '<a class="btn sm ghost" href="vault.html?open=' + encodeURIComponent(e.doc) + '">Open document</a>' : e.kind === 'deadline' ? '<a class="btn sm ghost" href="graph.html?focus=' + encodeURIComponent(e.id) + '">Show in graph</a>' : '';
        var add = e.kind !== 'activity' ? '<a class="btn sm ghost" href="' + icsUrl(e.id) + '" download data-ics>' + I('calendar-plus', 15) + 'Add to calendar</a>' : '';
        return '<div class="cal-item"><span class="tile-ic">' + I(e.icon, 17) + '</span><div class="grow"><b>' + esc(e.title) + '</b>' +
          (e.kind === 'deadline' ? '<span class="due">' + NX.dueText(e.days) + '</span>' : '') + (e.sub ? '<span class="muted">' + esc(e.sub) + '</span>' : '') +
          '<div class="row gap-8 wrap" style="margin-top:8px">' + add + open + '</div></div></div>';
      }).join('') : '<p class="cal-empty">' + (anyDeadline ? 'Nothing is due on this day.' : 'Upload a document with an expiry date and NEXUS adds the deadline here.') + '</p>');
    NX.hydrateIcons(box);
  }

  /* ---------- coming up ---------- */
  function renderNext(evs) {
    var up = evs.filter(function (e) { return e.kind !== 'activity' && e.days >= 0; }).sort(function (a, b) { return a.days - b.days; }).slice(0, 5);
    $('#cal-next').innerHTML = '<h3>Coming up</h3>' + (up.length ? up.map(function (e, i) {
      var dd = parse(e.day);
      return '<button type="button" class="cal-up" data-d="' + e.day + '" style="--i:' + i + '"><span class="cu-day"><b class="tnum">' + dd.getDate() + '</b><small>' + dd.toLocaleString('en-GB', { month: 'short' }) + '</small></span><span class="cu-t"><b>' + esc(e.title) + '</b><small>' + NX.dueText(e.days) + '</small></span>' + (e.days <= 45 ? '<span class="st a"><i></i>Soon</span>' : '') + '</button>';
    }).join('') : '<p class="cal-empty">Nothing is due soon. Deadlines come from the expiry dates NEXUS finds in your documents.</p>');
    if (!enterDone) { enterDone = true; setTimeout(function () { var sd = $('#cal-side'); if (sd) sd.classList.remove('enter'); }, 1800); }
  }

  function render() {
    var evs = events(); renderMonth(evs); renderDay(evs); renderNext(evs);
    var all = $('#cal-all'), n = evs.filter(function (e) { return e.kind !== 'activity'; }).length; all.disabled = !n; all.title = n ? '' : 'Add a document with an expiry date first';
  }
  function go(k, focus) {
    sel = k; picked = true; var d = parse(k), same = view.y === d.getFullYear() && view.m === d.getMonth(); view = { y: d.getFullYear(), m: d.getMonth() }; render();
    if (focus) { var c = $('.cal-cell[data-d="' + k + '"]'); if (c) c.focus(); }
  }
  function monthBy(n) {
    var d = new Date(view.y, view.m + n, 1); view = { y: d.getFullYear(), m: d.getMonth() }; var s = parse(sel), last = new Date(view.y, view.m + 1, 0).getDate(); sel = keyOf(new Date(view.y, view.m, Math.min(s.getDate(), last)));
    var evs = events(); slide(n, evs); renderDay(evs);
  }
  /* "Add to calendar": one menu, one file. Every choice downloads the same .ics, which carries reminders; the toast says what to do with it in that app. */
  var HOW = { google: 'In Google Calendar open Settings, choose Import, and pick the file.', apple: 'Open the file to add it to Calendar.', outlook: 'Open the file in Outlook, or choose Import in Outlook calendar.', all: 'Open it to add every deadline, with reminders.' };
  function download(kind) {
    var a = document.createElement('a'); a.href = icsUrl(); a.download = 'nexus-deadlines.ics'; document.body.appendChild(a); a.click(); a.remove();
    NX.toast('Calendar file downloaded. ' + HOW[kind]); noteShown = true; var n = $('#cal-note'); if (n) n.style.opacity = 1;
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var cell = t.closest('.cal-cell'); if (cell) { sel = cell.dataset.d; picked = true; var d = parse(sel); if (d.getMonth() !== view.m) view = { y: d.getFullYear(), m: d.getMonth() }; render(); var c = $('.cal-cell[data-d="' + sel + '"]'); if (c) c.focus(); return; }
    var up = t.closest('.cal-up'); if (up) { go(up.dataset.d); return; }
    if (t.closest('#cal-prev')) return monthBy(-1); if (t.closest('#cal-next-m')) return monthBy(1);
    if (t.closest('#cal-today')) return go(todayKey(), true);
    if (t.closest('#cal-past')) { showPast = !showPast; render(); return; }
    var all = t.closest('#cal-all'); if (all && !all.disabled) {
      NX.menu(all, [{ label: 'Google Calendar', onClick: function () { download('google'); } }, { label: 'Apple Calendar', onClick: function () { download('apple'); } }, { label: 'Outlook', onClick: function () { download('outlook'); } }, { label: 'All deadlines (.ics)', sep: true, onClick: function () { download('all'); } }], { label: 'Add to calendar', dy: all.offsetHeight + 16 });
      return;
    }
    if (t.closest('[data-ics]')) NX.toast('Calendar file downloaded. Open it to add the event.');
  });
  document.addEventListener('keydown', function (e) {
    var cell = e.target.closest && e.target.closest('.cal-cell'); if (!cell) return;
    var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) { e.preventDefault(); var d = parse(sel); d.setDate(d.getDate() + step); go(keyOf(d), true); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); monthBy(e.key === 'PageDown' ? 1 : -1); var c = $('.cal-cell[data-d="' + sel + '"]'); if (c) c.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); var s = parse(sel); s.setDate(s.getDate() - ((s.getDay() + 6) % 7) + (e.key === 'End' ? 6 : 0)); go(keyOf(s), true); }
  });

  /* the page opens on this month, with today marked; the next dates are always listed on the right */
  render();
  var axBox = $('#cal-ai'); if (axBox && NX.aiExplain) { axBox.innerHTML = '<h3>Which first?</h3><div></div>'; NX.aiExplain.mount(axBox.lastChild, { kind: 'calendar', label: 'Explain my deadlines' }); }
  NX.api.get('/api/checkin', { quiet: true }).then(function (r) { ci = r; render(); }, function () {});
  var ct = 0; document.addEventListener('nx:checkin', function () { clearTimeout(ct); ct = setTimeout(function () { NX.api.get('/api/checkin', { quiet: true }).then(function (r) { ci = r; render(); }, function () {}); }, 150); });
  var t = 0; document.addEventListener('nx:state', function (e) { if (e.detail && e.detail.key === 'notifications') return; clearTimeout(t); t = setTimeout(render, 80); });
})();
