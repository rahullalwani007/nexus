/* Dashboard, as laid out in the v3 prototype: one wide column (score, nominee coverage, next best actions) and one narrow column
   (coming up, your circle, recent activity). Nothing else competes for attention. The check-in card (dash-live.js) only joins when it needs you. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, E_ = NX.engine, first = NX.sess.name.split(' ')[0];
  var DAY = 86400000, hr = new Date().getHours();
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  $('#hello').textContent = (hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening') + ', ' + first;

  var dash = $('.dash'), startBox = NX.h('<section class="card pad d-start" id="start" hidden></section>');
  dash.parentNode.insertBefore(startBox, dash);

  /* ---------- the greeting line: the date, one honest sentence, and (only while they are there) a quiet note about sample records ---------- */
  function renderHello() {
    var now = new Date(), sc = NX.score(), empty = D.isEmpty(), date = DAYS[now.getDay()] + ' ' + now.getDate() + ' ' + MONTHS[now.getMonth()] + '. ';
    var line = empty ? 'Welcome to NEXUS. Your vault is ready for its first record.' : sc.score >= 70 ? 'Your continuity is on track.' : sc.score >= 40 ? 'A few gaps still need attention.' : 'Your continuity is exposed. Start with the first action below.';
    var sample = !empty && D.hasSample() && !/@nexus\.demo$/i.test(NX.sess.email || ''); /* the demo account is all sample by design, so it says nothing */
    $('#hello-sub').innerHTML = NX.esc(date + line) + (sample ? ' <span class="hello-note">Includes sample records. <button class="link-btn" id="rm-sample" type="button">Remove</button></span>' : '');
    var rm = $('#rm-sample'); if (rm) rm.addEventListener('click', function () {
      var b = this; NX.confirm({ title: 'Remove the sample records?', text: 'Only the sample records go. Documents you uploaded and items you added stay.', confirmLabel: 'Remove sample records', danger: true }).then(function (ok) {
        if (ok) NX.busy(b, 'Removing…', function () { return D.removeSample(); }).then(function () { NX.toast('Sample records removed.'); });
      });
    });
  }

  /* a workspace with nothing in it gets one clear next step, not a wall of zeros */
  function renderStart() {
    var empty = D.isEmpty(); startBox.hidden = !empty;
    ['#nominee-card', '#deadlines'].forEach(function (s) { $(s).hidden = empty; });
    if (!empty) return;
    startBox.innerHTML = '<div class="row gap-16 start-row"><div class="grow"><h3 style="margin:0 0 4px">Your vault is empty. Start with one record.</h3><p class="muted" style="margin:0;max-width:60ch">Upload a passport, a policy or a bill. NEXUS reads it, files it, finds its dates and begins building your Atlas. Your score climbs with every record.</p></div>' +
      '<div class="row gap-8 wrap"><a class="btn primary" href="vault.html?upload=1">' + I('upload', 16) + 'Upload a record</a><button class="btn ghost" id="try-sample" type="button">Explore with samples</button></div></div>';
    NX.hydrateIcons(startBox);
    $('#try-sample').addEventListener('click', function () {
      var b = this; NX.busy(b, 'Adding…', function () { return D.addSample(); }).then(function () { NX.toast('Sample records added. Remove them any time from the greeting above.'); });
    });
  }

  /* ---------- continuity score, with its history one tap away ----------
     The card is built once. After that only its parts change: the ring and the number move to the new value, the sentence and the line are redrawn
     when the history changes, so nothing flickers when a record lands. */
  var ss = function (p) { return p * p * (3 - 2 * p); }, o3 = function (p) { return 1 - Math.pow(1 - p, 3); };
  var hist = null, histScore = null, histBusy = false, histOpen = /[?&]history=1/.test(location.search), built = false, ring = null, shownScore = null, cnt = null, sparkKey = '', sparkDone = false, ev = [], win = 90, tipI = -1;
  var dayLabel = function (t) { return NX.fmtDate(t).replace(/ \d{4}$/, ''); }, rowTime = function (r) { return Date.parse(r.day + 'T12:00:00'); };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  /* run fn when the page's entrance starts, so the ring does not spend its first half-second behind the curtain */
  function whenShown(fn) {
    if (document.body.classList.contains('pg-ready')) return fn();
    var go = function () { document.removeEventListener('nx:booted', go); clearTimeout(tm); requestAnimationFrame(fn); }, tm = setTimeout(go, 1900);
    document.addEventListener('nx:booted', go);
  }
  function recent() { if (!hist) return []; var cut = Date.now() - 30 * DAY, r = hist.filter(function (x) { return rowTime(x) >= cut; }); return r.length >= 3 ? r : hist; }
  function trend(sc) {
    if (!hist || hist.length < 3) return 'History starts today.';
    var r = recent(), d = sc - r[0].score, span = Math.max(1, Math.round((rowTime(r[r.length - 1]) - rowTime(r[0])) / DAY)), when = span >= 28 ? 'in the last 30 days' : 'in the last ' + plural(span, 'day');
    return d > 0 ? 'Up ' + plural(d, 'point') + ' ' + when + '.' : d < 0 ? 'Down ' + plural(-d, 'point') + ' ' + when + '.' : 'No change ' + when + '.';
  }
  /* the moments that moved the score: the first day, every day with something noted that changed it, and today. The window is 90 days, or the age of the history if that is shorter (30 days at least). */
  function moments() {
    ev = []; win = 90; if (!hist || hist.length < 3) return;
    var now = Date.now(), rows = hist.filter(function (r) { return rowTime(r) >= now - 90 * DAY; }); if (rows.length < 3) rows = hist;
    win = Math.max(30, Math.min(90, Math.ceil((now - rowTime(rows[0])) / DAY)));
    rows.forEach(function (r, i) { if (i === 0 || i === rows.length - 1 || (r.note && r.score !== rows[i - 1].score)) ev.push({ t: rowTime(r), score: r.score, note: r.note || '', day: r.day }); });
  }
  var xAt = function (t, w) { var now = Math.max(Date.now(), ev.length ? ev[ev.length - 1].t : 0); return Math.max(0, Math.min(w, (t - (now - win * DAY)) / (win * DAY) * w)); };
  var pathOf = function (p) { return p.map(function (q, i) { return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' '); };
  function drawSpark() {
    var el = $('#sc-spark'), w = 330, h = 58;
    var key = ev.map(function (p) { return p.day + ':' + p.score; }).join('|');
    if (key === sparkKey) return; sparkKey = key;
    if (ev.length < 3) { el.innerHTML = ''; return; }
    var pts = ev.map(function (p) { return [xAt(p.t, w), h - p.score / 100 * h]; }), end = pts[pts.length - 1];
    el.classList.toggle('anim', !sparkDone); sparkDone = true;
    el.innerHTML = '<svg width="' + (w + 10) + '" height="' + (h + 10) + '" viewBox="-4 -4 ' + (w + 10) + ' ' + (h + 10) + '" fill="none" aria-hidden="true"><path class="sp-line" pathLength="1" d="' + pathOf(pts) + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle class="sp-end" cx="' + end[0].toFixed(1) + '" cy="' + end[1].toFixed(1) + '" r="4.5" fill="currentColor"/></svg>';
  }
  /* the history panel: a time axis of the window, the line through each moment, and the three latest moments as tiles */
  function drawChart() {
    var box = $('#hs-chart'); if (!box) return;
    if (ev.length < 3) { box.innerHTML = ''; $('#hs-ev').innerHTML = ''; return; }
    var w = Math.max(240, box.clientWidth), h = 130, pts = ev.map(function (p) { return [xAt(p.t, w), h - p.score / 100 * h]; }), last = pts[pts.length - 1], d = pathOf(pts), svg;
    svg = '<svg width="' + (w + 8) + '" height="' + (h + 30) + '" viewBox="-4 0 ' + (w + 8) + ' ' + (h + 30) + '" fill="none" style="overflow:visible" aria-hidden="true">';
    [0, 50, 100].forEach(function (v) { var y = h - v / 100 * h; svg += '<line x1="0" x2="' + w + '" y1="' + y + '" y2="' + y + '" stroke="var(' + (v ? '--ln' : '--ln2') + ')"/>'; });
    svg += '<defs><linearGradient id="hs-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".14"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path class="hs-area" d="' + d + ' L' + last[0].toFixed(1) + ' ' + h + ' L' + pts[0][0].toFixed(1) + ' ' + h + 'Z" fill="url(#hs-f)"/>';
    svg += '<path class="hs-line" pathLength="1" d="' + d + '" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
    var k = 0; pts.forEach(function (p, i) { if (ev[i].note || i === 0) svg += '<circle class="hs-dot" style="--d:' + (0.3 + 0.06 * k++).toFixed(2) + 's" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.3" fill="var(--card)" stroke="currentColor" stroke-width="1.4"/>'; });
    svg += '<circle class="hs-mk" r="6" fill="currentColor" cx="0" cy="0"/>';
    [[1, 'start', win + ' days ago'], [2 / 3, 'middle', Math.round(win * 2 / 3) + ' days ago'], [1 / 3, 'middle', Math.round(win / 3) + ' days ago'], [0, 'end', 'Today']].forEach(function (a) {
      svg += '<text x="' + ((1 - a[0]) * w).toFixed(1) + '" y="' + (h + 22) + '" text-anchor="' + a[1] + '" font-size="11" fill="var(--dm)">' + a[2] + '</text>';
    });
    box.innerHTML = svg + '</svg><div class="hs-tip" id="hs-tip" aria-live="polite"><b></b><span></span></div>';
    box._pts = pts; box._h = h; box._w = w;
    $('#hs-ev').innerHTML = ev.filter(function (p) { return p.note; }).slice(-3).reverse().map(function (p) { return '<li><small>' + dayLabel(p.t) + ' · score ' + p.score + '</small><b>' + NX.esc(p.note) + '</b></li>'; }).join('');
    if (tipI >= 0) showTip(Math.min(tipI, pts.length - 1)); 
  }
  function showTip(i) {
    var box = $('#hs-chart'), pts = box && box._pts, tip = $('#hs-tip'), mk = box && box.querySelector('.hs-mk'); if (!pts || !tip || !mk) return;
    tipI = i; var p = pts[i], e = ev[i];
    mk.setAttribute('cx', p[0].toFixed(1)); mk.setAttribute('cy', p[1].toFixed(1)); mk.style.opacity = 1;
    tip.firstChild.textContent = e.note || (i === ev.length - 1 ? 'Today' : 'Score recorded'); tip.lastChild.textContent = dayLabel(e.t) + ' · score ' + e.score;
    var tw = tip.offsetWidth, th = tip.offsetHeight, left = Math.max(0, Math.min(p[0] - 70, box._w - tw)), top = p[1] - th - 12; if (top < -4) top = p[1] + 16;
    tip.style.left = left + 'px'; tip.style.top = top + 'px'; tip.style.opacity = 1;
  }
  function hideTip() { var box = $('#hs-chart'), tip = $('#hs-tip'); tipI = -1; if (!box) return; var mk = box.querySelector('.hs-mk'); if (mk) mk.style.opacity = 0; if (tip) tip.style.opacity = 0; }
  function nearest(x) { var box = $('#hs-chart'), pts = box && box._pts, best = 0; if (!pts) return -1; pts.forEach(function (p, i) { if (Math.abs(p[0] - x) < Math.abs(pts[best][0] - x)) best = i; }); return best; }
  function countTo(el, to, o) {
    if (cnt) cancelAnimationFrame(cnt.raf); cnt = null;
    if (NX.reducedMotion() || o.from === to) { el.textContent = to; return; }
    var c = cnt = { raf: 0 }, t0 = performance.now() + (o.delay || 0), ease = o.ss ? ss : o3; el.textContent = Math.round(o.from);
    (function step(now) { var p = Math.max(0, Math.min(1, (now - t0) / o.dur)); el.textContent = Math.round(o.from + (to - o.from) * ease(p)); if (p < 1) c.raf = requestAnimationFrame(step); else if (cnt === c) cnt = null; })(performance.now());
  }
  function buildScore() {
    var box = $('#score-card'); built = true;
    box.classList.toggle('open', histOpen);
    box.innerHTML = '<div class="sc-top"><div class="sc-ring"><button class="ring-wrap" id="explain" type="button" aria-haspopup="dialog"><div id="ring"></div><div class="ring-center"><b class="tnum" id="score-num">0</b></div></button></div>' +
      '<div class="sc-main"><div class="sc-head"><h3>Continuity score</h3><button class="sc-chip wait" type="button" id="hist-toggle" aria-expanded="' + histOpen + '" aria-controls="hist-panel" tabindex="-1"><span id="hist-lbl">' + (histOpen ? 'Hide history' : 'View history') + '</span>' + I('chevron-right', 13) + '</button></div>' +
      '<p class="sc-line" id="sc-line"></p><div class="sc-spark" id="sc-spark"></div></div></div>' +
      '<div class="sc-hist" id="hist-panel" role="region" aria-label="Score history"><div class="sc-hist-in"><div class="hs"><div class="hs-chart" id="hs-chart" tabindex="0" role="img" aria-label="Score history: use the left and right arrow keys to move between moments"></div><ul class="hs-ev" id="hs-ev"></ul></div></div></div>';
    NX.hydrateIcons(box);
    $('#explain').addEventListener('click', NX.explainScore);
    $('#hist-toggle').addEventListener('click', toggleHist);
    var ch = $('#hs-chart');
    ch.addEventListener('pointermove', function (e) { var r = ch.getBoundingClientRect(); showTip(nearest(e.clientX - r.left)); });
    ch.addEventListener('pointerleave', function () { if (document.activeElement !== ch) hideTip(); });
    ch.addEventListener('blur', hideTip);
    ch.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return; e.preventDefault();
      var n = ev.length, i = tipI < 0 ? n - 1 : tipI; i = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, i + (e.key === 'ArrowRight' ? 1 : -1))); showTip(i);
    });
    var sc = NX.score(), from = NX.calm ? sc.score : 0;
    ring = NX.ring($('#ring'), sc.score, { size: 141, stroke: 6.383, from: from, label: 'Continuity score', hold: from !== sc.score });
    $('#ring svg').setAttribute('aria-hidden', 'true'); $('#score-num').textContent = from;
    if (from !== sc.score) whenShown(function () { ring.set(sc.score); countTo($('#score-num'), sc.score, { from: 0, dur: 1800, delay: 400 }); });
    shownScore = sc.score;
  }
  function renderScore() {
    if (!built) buildScore();
    var sc = NX.score(), box = $('#score-card'), n = $('#score-num');
    moments();
    $('#sc-line').innerHTML = '<b>' + sc.score + ' of 100.</b> ' + NX.esc(trend(sc.score));
    $('#explain').setAttribute('aria-label', 'Continuity score ' + sc.score + ' of 100. See how it is calculated');
    var canHist = ev.length >= 3, tg = $('#hist-toggle'); tg.classList.toggle('wait', !canHist); tg.tabIndex = canHist ? 0 : -1;
    if (hist && !canHist && histOpen) { histOpen = false; box.classList.remove('open'); } /* only once the history has loaded: until then there is nothing to judge it by */
    drawSpark(); drawChart(); sizeHist();
    if (shownScore !== sc.score) {
      var crossed = sc.score > shownScore ? [100, 90, 70].filter(function (m) { return shownScore < m && sc.score >= m; })[0] : 0;
      box.classList.add('upd'); ring.set(sc.score); countTo(n, sc.score, { from: +n.textContent || 0, dur: 1100, ss: true }); shownScore = sc.score;
      if (crossed) setTimeout(function () {
        NX.motion.celebrate($('.ring-wrap'));
        NX.toast(crossed === 100 ? 'Score 100. Every category is covered.' : crossed === 90 ? 'Score ' + sc.score + '. You are ready.' : 'Score ' + sc.score + '. You are almost ready.', { icon: 'sparkles' });
      }, 650);
    }
  }
  /* the open card floats over the cards under it, as in the prototype, so the page does not move: its margin gives back exactly what its panel adds, on the same curve */
  function sizeHist() { var box = $('#score-card'), inn = box.querySelector('.sc-hist-in'); box.style.setProperty('--hx', (inn.scrollHeight + 22) + 'px'); }
  function toggleHist() {
    histOpen = !histOpen; var box = $('#score-card'), t = $('#hist-toggle');
    sizeHist(); box.classList.toggle('open', histOpen); t.setAttribute('aria-expanded', histOpen); $('#hist-lbl').textContent = histOpen ? 'Hide history' : 'View history';
    if (!histOpen) hideTip();
  }
  function loadHistory() {
    if (histBusy) return; histBusy = true;
    NX.api.get('/api/score/history', { quiet: true }).then(function (r) { hist = r.history; histScore = NX.score().score; renderScore(); }, function () {}).then(function () { histBusy = false; });
  }
  var rz = 0; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { drawChart(); sizeHist(); }, 150); });

  /* ---------- nominee coverage: which policies and accounts name someone to receive them. Read from the graph; it never touches the score. ---------- */
  var nmAll = false;
  function renderNominees() {
    var box = $('#nominee-card'), r = E_.nominees({ nodes: D.nodes, edges: D.edges });
    var rows = r.rows.slice().sort(function (a, b) { return (a.nominee ? 1 : 0) - (b.nominee ? 1 : 0) || a.node.label.localeCompare(b.node.label); }), shown = nmAll ? rows : rows.slice(0, 2);
    var seg = '';
    if (r.total) {
      if (r.total <= 12) for (var i = 0; i < r.total; i++) seg += '<i class="' + (i < r.named ? 'on' : '') + '"></i>';
      else seg = '<i class="on" style="flex:' + r.named + '"></i><i style="flex:' + (r.total - r.named) + '"></i>';
    }
    box.innerHTML = '<div class="d-head"><h3>Nominee coverage</h3><span class="d-note">Bank, insurance and investment records</span></div>' +
      (r.total ? '<div class="nm-big"><b class="tnum">' + r.named + ' of ' + r.total + '</b><span>critical assets have a nominee</span></div>' +
        '<div class="nm-seg" role="img" aria-label="' + r.named + ' of ' + r.total + ' records name a nominee">' + seg + '</div>' +
        '<ul class="nm-list">' + shown.map(function (x) {
          var n = x.node;
          return '<li class="nm-row"><span class="nm-ic">' + I(x.nominee ? 'check' : n.type === 'account' ? 'bank' : 'shield', 15) + '</span><span class="grow"><b>' + NX.esc(n.label) + '</b><small>' + (n.type === 'account' ? 'Account' : D.cat(n).label) + ' · ' + (x.nominee ? NX.esc(x.nominee.label) + ' added as nominee' : 'no nominee on file') + '</small></span>' +
            (x.nominee ? '' : '<button class="btn sm ghost" type="button" data-nm="' + NX.esc(n.id) + '" aria-haspopup="menu">Add nominee</button>') + (x.nominee ? '<button class="btn sm ghost" type="button" data-nm="' + NX.esc(n.id) + '" aria-haspopup="menu">Change</button>' : '') + '</li>';
        }).join('') + '</ul>' + (rows.length > 2 ? '<button class="link-btn nm-more" type="button" id="nm-more">' + (nmAll ? 'Show fewer' : 'Show all ' + rows.length) + '</button>' : '')
      : '<div class="empty" style="padding:18px 8px"><h4>No policies or accounts yet</h4><p>Upload an insurance policy or add a bank account. NEXUS then tracks whether each one names a nominee.</p></div>');
    NX.hydrateIcons(box);
    var more = $('#nm-more'); if (more) more.addEventListener('click', function () { nmAll = !nmAll; renderNominees(); });
    NX.$$('[data-nm]', box).forEach(function (b) { b.addEventListener('click', function () { chooseNominee(b.dataset.nm, b); }); });
  }
  /* a small menu of your people opens at the button; one tap names the nominee */
  function chooseNominee(id, anchor) {
    var node = D.node(id); if (!node) return;
    var cur = E_.nominees({ nodes: D.nodes, edges: D.edges }).rows.filter(function (x) { return x.node.id === id; })[0], curId = cur && cur.nominee ? cur.nominee.id : '';
    var people = D.contacts().filter(function (c) { return c.status !== 'revoked'; });
    if (!people.length) {
      NX.dialog({ title: 'Invite someone first', sub: NX.esc(node.label), size: 'sm', body: '<p class="muted">A nominee is one of your trusted contacts. Invite the person you would name, then come back and choose them.</p>', actions: [{ label: 'Not now', kind: 'ghost' }, { label: 'Invite a contact', kind: 'primary', onClick: function () { NX.go('app/contacts.html?add=1'); return false; } }] });
      return;
    }
    var save = function (to) {
      if (to === curId) return;
      anchor.disabled = true;
      D.setNominee(id, to).then(function () { NX.toast(to ? 'Nominee saved.' : 'Nominee removed.'); }, function (e) { anchor.disabled = false; NX.toast(NX.esc(e.message), { type: 'err' }); });
    };
    var items = people.map(function (c) { var nid = E_.contactNodeId(c); return { label: c.name, lead: '<span class="mi" aria-hidden="true">' + NX.esc(NX.initials(c.name)) + '</span>', tick: nid === curId, onClick: function () { save(nid); } }; });
    if (curId) items.push({ label: 'Remove nominee', sep: true, onClick: function () { save(''); } });
    NX.menu(anchor, items, { label: 'Who is the nominee for ' + node.label + '?', dx: 4 });
  }

  /* ---------- next best actions: what is missing, biggest gain first ---------- */
  function renderActions() {
    var sc = NX.score(), rows = [], exact = sc.cats.reduce(function (a, c) { return a + c.earned; }, 0);
    /* every item in a category is worth the same: the category's weight divided by its items */
    sc.cats.filter(function (c) { return !c.complete; }).forEach(function (c) {
      var item = c.items.filter(function (i) { return !i.have; })[0], pts = c.weight / c.total;
      if (item.contact) rows.push({ pts: pts, t: item.contact === 'two' ? 'Add a second emergency contact' : 'Add ' + item.label.toLowerCase(), c: 'Contacts', href: 'contacts.html?add=1' });
      else rows.push({ pts: pts, t: 'Add ' + item.label.toLowerCase(), c: c.label, fn: function () { NX.fillGap(item, c.id); } });
    });
    rows.sort(function (a, b) { return b.pts - a.pts; });
    var scored = rows.slice(0, 3), gain = scored.reduce(function (a, r) { return a + r.pts; }, 0);
    rows = scored.slice();
    if (rows.length < 3) {
      var dl = D.nodes.filter(function (n) { return n.type === 'deadline' && n.date; }).sort(function (a, b) { return a.date - b.date; }).filter(function (n) { return NX.daysUntil(n.date) >= -30; })[0];
      if (dl) {
        var days = NX.daysUntil(dl.date), doc = D.neighbors(dl.id).filter(function (n) { return D.node(n.id).type === 'document'; })[0];
        rows.push({ icon: 'calendar', t: days < 0 ? dl.label + ' passed ' + Math.abs(days) + ' days ago. Check it was renewed' : 'Review ' + dl.label.toLowerCase() + ' in ' + days + ' days', c: 'Calendar', href: doc ? 'vault.html?open=' + doc.id : 'calendar.html' });
      }
    }
    if (rows.length < 3 && !D.isEmpty()) {
      var ld = NX.audit.lastDrill(), dd = ld ? Math.floor((Date.now() - ld) / DAY) : null;
      rows.push({ icon: 'sparkles', t: dd == null ? 'Rehearse a stolen laptop. It takes a minute' : 'Run a drill. Your last one was ' + (dd === 0 ? 'today' : plural(dd, 'day') + ' ago'), c: 'Emergency', href: 'simulator.html?s=stolen-laptop' });
    }
    var note = scored.length > 1 ? 'Doing all ' + (scored.length === 2 ? 'two' : 'three') + ' would lift your score to ' + Math.min(100, Math.round(exact + gain)) + '.' : scored.length === 1 ? 'Doing this would lift your score to ' + Math.min(100, Math.round(exact + gain)) + '.' : '';
    $('#actions-card').innerHTML = '<div class="d-head"><h3>Next best actions</h3>' + (note ? '<span class="d-note">' + note + '</span>' : '') + '</div>' +
      (rows.length ? '<ul class="na-list">' + rows.map(function (r, i) {
        var lead = r.pts ? '<span class="na-pts tnum">+' + Math.round(r.pts) + '</span>' : '<span class="na-pts na-ic">' + I(r.icon || 'check', 15) + '</span>';
        var inner = lead + '<span class="na-t">' + NX.esc(r.t) + '</span><span class="na-c">' + NX.esc(r.c) + '</span>';
        return '<li>' + (r.href ? '<a class="na-row' + (i === 0 && r.pts ? ' top' : '') + '" href="' + r.href + '">' + inner + '</a>' : '<button class="na-row' + (i === 0 && r.pts ? ' top' : '') + '" type="button" data-act="' + i + '">' + inner + '</button>') + '</li>';
      }).join('') + '</ul>' : '<div class="na-done">' + I('check-circle', 18) + '<span>You are all caught up. Nothing needs attention right now.</span></div>');
    NX.hydrateIcons($('#actions-card'));
    NX.$$('[data-act]', $('#actions-card')).forEach(function (b) { b.addEventListener('click', function () { rows[+b.dataset.act].fn(); }); });
  }

  /* ---------- the narrow column ---------- */
  function renderDeadlines() {
    var list = D.nodes.filter(function (n) { return n.type === 'deadline' && n.date; }).sort(function (a, b) { return a.date - b.date; }).filter(function (n) { return NX.daysUntil(n.date) >= -30; }).slice(0, 3);
    $('#deadlines').innerHTML = '<div class="d-head"><h3>Coming up</h3></div>' + (list.length ? '<ul class="cu-list">' + list.map(function (n) {
      var days = NX.daysUntil(n.date), dt = new Date(n.date), doc = D.neighbors(n.id).filter(function (x) { return D.node(x.id).type === 'document'; })[0];
      var pill = days < 0 ? '<span class="st d"><i></i>Overdue</span>' : days <= 45 ? '<span class="st a"><i></i>Soon</span>' : '';
      return '<li><a class="cu-row" href="' + (doc ? 'vault.html?open=' + doc.id : 'graph.html?focus=' + n.id) + '"><span class="cu-day"><b class="tnum">' + dt.getDate() + '</b><small>' + MONTHS[dt.getMonth()].slice(0, 3) + '</small></span><span class="cu-t"><b>' + NX.esc(n.label) + '</b><small>' + NX.dueText(days) + '</small></span>' + pill + '</a></li>';
    }).join('') + '</ul>' : '<p class="d-empty">No deadlines yet. When a record has an expiry date, NEXUS adds it here and reminds you in time.</p>');
  }
  /* what an ordinary day opens for this person, in words: read from the same rules as the People table */
  var KIND7 = [['doc:identity', 'Identity'], ['doc:financial', 'Financial'], ['doc:medical', 'Medical'], ['doc:legal', 'Legal'], ['doc:insurance', 'Insurance'], ['doc:purchases', 'Purchases'], ['doc:travel', 'Travel']];
  function opens(c) {
    var v = [], sm = 0;
    KIND7.forEach(function (k) { var p = NX.policy.perm(c.role, k[0], 'day'); if (p === 'view') v.push(k[1]); else if (p === 'summary') sm++; });
    if (v.length === KIND7.length) return 'full access';
    if (!v.length) return sm ? 'summary' : c.role === 'emergency' ? 'emergency only' : 'nothing shared';
    return v.length === 1 ? v[0].toLowerCase() + ' only' : v.length + ' of ' + KIND7.length + ' categories';
  }
  function renderCircle() {
    var list = D.contacts().filter(function (c) { return c.status !== 'revoked'; }).slice().sort(function (a, b) { return (a.priority || 999) - (b.priority || 999); }).slice(0, 3);
    $('#circle').innerHTML = '<div class="d-head"><h3>Your circle</h3></div>' + (list.length ? '<ul class="ci-list">' + list.map(function (c) {
      var role = (D.ROLES[c.role] || {}).label || '', seen = c.status === 'active' ? (c.last ? NX.relTime(c.last) : 'Not opened yet') : c.status === 'invited' ? 'Invited' : 'Access ended';
      return '<li class="ci-row">' + NX.avatar(c.name, 32) + '<span class="grow"><b>' + NX.esc(c.name) + '</b><small>' + NX.esc(c.relation || role) + (c.status === 'active' ? ', ' + NX.esc(opens(c)) : role && c.relation && role.toLowerCase() !== c.relation.toLowerCase() ? ', ' + NX.esc(role.toLowerCase()) : '') + '</small></span><small class="ci-seen">' + NX.esc(seen) + '</small></li>';
    }).join('') + '</ul>' : '<p class="d-empty">Nobody yet. Invite someone you trust so they can act when you cannot.</p><a class="btn sm ghost" href="contacts.html?add=1" style="margin-top:12px">Invite someone</a>');
  }
  var seenAct = null; /* newest activity already drawn: only rows newer than this slide in */
  function renderActivity() {
    var list = NX.audit.entries().filter(function (e) { return e.action !== 'audit.verify'; }).slice(-4).reverse(), prev = seenAct; seenAct = list.length ? list[0].ts : 0;
    $('#activity').innerHTML = '<div class="d-head"><h3>Recent activity</h3></div>' + (list.length ? '<ul class="act-list">' + list.map(function (e) {
      var h = NX.humanAudit(e);
      return '<li class="feed-row' + (prev != null && e.ts > prev ? ' new' : '') + '"><small class="when">' + NX.esc(NX.relTime(e.ts)) + '</small><span class="grow">' + NX.esc(h[0]) + '</span></li>';
    }).join('') + '</ul><a class="d-more" href="audit.html">View full audit log ' + I('chevron-right', 14) + '</a>' : '<p class="d-empty">Nothing yet. Every sensitive action is recorded here.</p>');
    NX.hydrateIcons($('#activity'));
  }

  function renderAll() { renderHello(); renderStart(); renderScore(); renderNominees(); renderActions(); renderDeadlines(); renderCircle(); renderActivity(); NX.hydrateIcons(); }
  renderAll(); loadHistory();
  var t = 0;
  document.addEventListener('nx:state', function (e) {
    if (e.detail && e.detail.key === 'notifications') return; clearTimeout(t);
    t = setTimeout(function () { renderAll(); if (hist && NX.score().score !== histScore) loadHistory(); }, 60);
  });
  document.addEventListener('nx:gapfilled', function () { /* nx:state already re-renders */ });
})();
