/* NEXUS — emergency access requests: the parts the Emergency page (owner) and the Shared page (trusted contact) both draw.
   Everything real happens on the server (server/access.js). This file shows it, keeps the countdowns moving, and sends the person's choices. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, esc = NX.esc, A = NX.api;
  var HOURS = [1, 6, 12, 24, 48, 72], timer = 0, settledFor = {};

  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  function span(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    if (h >= 48) return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
    return h ? h + 'h ' + pad(m) + 'm' : m ? m + 'm ' + pad(x) + 's' : x + 's';
  }
  function clock(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), x = t % 60;
    return h ? h + ':' + pad(m) + ':' + pad(x) : pad(m) + ':' + pad(x);
  }
  var hoursText = function (h) { return h + (h === 1 ? ' hour' : ' hours'); };
  var first = function (n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; };
  var people = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  function open(r) { return r.status === 'verifying' || r.status === 'waiting'; }

  /* ---------- the four steps ---------- */
  var OUTCOME = { released: 'Emergency opened', denied: 'Denied', cancelled: 'Withdrawn', expired: 'Expired' };
  function steps(r, boss) {
    var st = r.status, idx = { verifying: 1, waiting: 2, released: 3, denied: 2, cancelled: r.verifiedAt ? 2 : 1, expired: r.verifiedAt ? 2 : 1 }[st];
    var bad = st === 'denied' || st === 'cancelled' || st === 'expired';
    var sub = ['', '', '', ''];
    sub[0] = NX.relTime(r.created);
    sub[1] = st === 'verifying' ? 'Waiting for the code' : r.verifiedAt ? NX.relTime(r.verifiedAt) : '';
    if (st === 'waiting') sub[2] = '<b class="acc-count" data-rel="' + r.releaseAt + '" data-need="' + r.need + '" data-got="' + r.approvals.length + '" data-id="' + esc(r.id) + '"></b>';
    else if (st === 'released') sub[2] = r.decidedBy === 'owner' ? 'Approved by ' + (boss === 'you' ? 'you' : boss) : r.decidedBy === 'quorum' ? 'Others agreed' : r.decidedBy === 'timer' ? 'The wait ended' : 'Already open';
    else if (bad) sub[2] = st === 'denied' ? 'Denied by ' + (boss === 'you' ? 'you' : boss) : OUTCOME[st];
    sub[3] = st === 'released' ? NX.relTime(r.decidedAt) : '';
    var labels = ['Asked', 'Identity confirmed', 'Decision', 'Emergency open'];
    return '<ol class="acc-steps" aria-label="Where this request is">' + labels.map(function (l, i) {
      var cls = i < idx ? 'done' : i === idx ? (st === 'released' ? 'done' : bad ? 'bad' : 'now') : '';
      if (st === 'released') cls = 'done';
      var dot = cls === 'done' ? I('check', 14) : cls === 'bad' ? I('x', 14) : i + 1;
      return '<li class="' + cls + '"><span class="sb-dot">' + dot + '</span><span class="acc-l"><b>' + l + '</b>' + (sub[i] ? '<small>' + sub[i] + '</small>' : '') + '</span></li>';
    }).join('') + '</ol>';
  }
  function bar(r) {
    if (r.status !== 'waiting') return '';
    return '<div class="acc-bar" role="presentation"><i class="acc-fill" data-ver="' + r.verifiedAt + '" data-rel="' + r.releaseAt + '"></i></div>';
  }
  function quorum(r) {
    if (r.status !== 'waiting' || !r.need) return '';
    return '<p class="acc-q">' + I('users', 15) + (r.approvals.length >= r.need ? 'Enough contacts agreed' : 'Needs ' + people(r.need - r.approvals.length, 'more contact') + ' to agree') + (r.approvals.length ? ': ' + r.approvals.map(function (a) { return esc(first(a.name)); }).join(', ') + ' agreed' : '') + '.</p>';
  }

  /* ---------- the clock: one timer, only while a countdown is on screen ---------- */
  var beat = 0;
  function paint() {
    var counts = document.querySelectorAll('.acc-count'), fills = document.querySelectorAll('.acc-fill'), lefts = document.querySelectorAll('.acc-left');
    if (!counts.length && !fills.length && !lefts.length) { clearInterval(timer); timer = 0; beat = 0; return; }
    if (++beat % 8 === 0 && !document.hidden) D.refreshSoon(); // safety net while a request is open: if a live message is ever lost on the way, the screen still catches up within about 8 seconds
    var now = D.now();
    counts.forEach(function (el) {
      var rel = +el.dataset.rel, need = +el.dataset.need, got = +el.dataset.got;
      if (now < rel) el.textContent = 'Opens in ' + span(rel - now);
      else {
        el.textContent = got < need ? 'Needs ' + people(need - got, 'more contact') : 'Opening now';
        if (got >= need && !settledFor[el.dataset.id]) { settledFor[el.dataset.id] = 1; setTimeout(function () { D.refreshSoon(); }, 4000); setTimeout(function () { D.refreshSoon(); }, 35000); } // the server opens it within 30 seconds; the live stream usually says so first
      }
    });
    lefts.forEach(function (el) {
      var rel = +el.dataset.rel, need = +el.dataset.need, got = +el.dataset.got, tail = need ? 'Silence opens it once others agree.' : 'Silence opens it.';
      el.textContent = now < rel ? 'You have ' + clock(rel - now) + ' to answer. ' + tail : need && got < need ? 'Waiting for ' + people(need - got, 'more contact') + ' to agree.' : 'Opening now.';
    });
    fills.forEach(function (el) { var a = +el.dataset.ver, b = +el.dataset.rel; el.style.transform = 'scaleX(' + Math.max(0.02, Math.min(1, (now - a) / Math.max(1, b - a))) + ')'; });
  }
  function ticker() { paint(); if (!timer && (document.querySelector('.acc-count') || document.querySelector('.acc-fill') || document.querySelector('.acc-left'))) timer = setInterval(paint, 1000); }

  /* ---------- the owner ---------- */
  function line(r) {
    if (r.status === 'released') return (r.decidedBy === 'owner' ? 'Approved by you' : r.decidedBy === 'quorum' ? 'Opened after other contacts agreed' : r.decidedBy === 'timer' ? 'Opened after your wait ended' : 'An emergency was already open') + ' · ' + NX.relTime(r.decidedAt);
    if (r.status === 'denied') return 'Denied by you · ' + NX.relTime(r.decidedAt);
    if (r.status === 'cancelled') return (r.decidedBy === 'contact' ? 'Withdrawn by ' + esc(first(r.contact.name)) : 'Cancelled: role changed') + ' · ' + NX.relTime(r.decidedAt);
    return 'Closed without opening · ' + NX.relTime(r.decidedAt);
  }
  function ownerReq(r) {
    var on = open(r);
    if (!on) return '<article class="acc-req closed" data-id="' + esc(r.id) + '">' + NX.avatar(r.contact.name, 30) + '<div class="grow"><b>' + esc(r.contact.name) + '</b> asked to open <b>' + esc(r.scenarioLabel.toLowerCase()) + '</b><small>' + line(r) + '</small></div><span class="badge ' + (r.status === 'released' ? 'danger' : 'muted') + '">' + OUTCOME[r.status] + '</span></article>';
    return '<article class="acc-req st-' + r.status + '" data-id="' + esc(r.id) + '"><header>' + NX.avatar(r.contact.name, 40) + '<div class="grow"><b>' + esc(r.contact.name) + '</b> asked to open <b>' + esc(r.scenarioLabel.toLowerCase()) + '</b>' +
      '<small>' + esc(r.contact.relation || 'Trusted contact') + ' · ' + NX.relTime(r.created) + (r.note ? ' · “' + esc(r.note) + '”' : '') + '</small></div>' +
      '<span class="badge ' + (r.status === 'waiting' ? 'danger' : 'warn') + '">' + (r.status === 'waiting' ? '<span class="dot live"></span>Needs your answer' : 'Confirming identity') + '</span></header>' +
      steps(r, 'you') + bar(r) + quorum(r) +
      '<div class="row gap-8 wrap acc-act"><button class="btn danger sm" type="button" data-acc="deny" data-id="' + esc(r.id) + '">' + I('x', 15) + 'Deny</button>' + (r.status === 'waiting' ? '<button class="btn primary sm" type="button" data-acc="approve" data-id="' + esc(r.id) + '">' + I('unlock', 15) + 'Approve and open now</button>' : '') + '</div></article>';
  }
  function ownerHtml() {
    var a = D.access(); if (!a) return '';
    var s = a.settings, reqs = a.requests || [], hasOpen = reqs.some(open);
    var head = s.approval
      ? 'Contacts must ask first. They confirm a code sent to their email, then you have <b>' + hoursText(s.hours) + '</b> to approve or deny. If you say nothing, it opens' + (s.extra ? ' once <b>' + people(s.extra, 'other contact') + '</b> also agree' : '') + '.'
      : 'Right now any family or emergency contact can open an emergency straight away. Turn on approval so they have to ask you first.';
    return '<section class="card pad acc-card" id="acc-card"><div class="row between wrap gap-16"><div style="min-width:0"><h3 class="sim-h" style="margin-bottom:4px">Who can open an emergency' + (s.approval ? ' <span class="badge ok">' + I('shield-check', 13) + 'Approval on</span>' : ' <span class="badge warn">Approval off</span>') + '</h3><p class="muted" style="font-size:14px;max-width:64ch">' + head + '</p></div>' +
      '<button class="btn sm ' + (s.approval ? 'ghost' : 'primary') + '" type="button" id="acc-set">' + I(s.approval ? 'sliders' : 'shield-check', 16) + (s.approval ? 'Change' : 'Turn on approval') + '</button></div>' +
      (reqs.length ? '<div class="acc-list">' + reqs.map(ownerReq).join('') + '</div>' : (s.approval ? '<p class="acc-none">' + I('check-circle', 17) + 'No one has asked. When they do, it shows up here and in your notifications.</p>' : '')) + '</section>';
  }

  /* the Emergency Hub shows requests flat, with no card around them: who asks, what for, how long is left, and the button */
  function hubReq(r) {
    var on = open(r), what = esc(r.scenarioLabel.toLowerCase());
    if (!on) return '<article class="eh-rq closed" data-id="' + esc(r.id) + '">' + NX.avatar(r.contact.name, 30) + '<div class="grow"><b>' + esc(r.contact.name) + ' asked to open ' + what + '</b><small>' + line(r) + '</small></div><span class="st' + (r.status === 'released' ? ' a' : '') + '">' + OUTCOME[r.status] + '</span></article>';
    var verifying = r.status === 'verifying';
    return '<article class="eh-rq st-' + r.status + '" data-id="' + esc(r.id) + '"><header>' + NX.avatar(r.contact.name, 40) + '<div class="grow"><b>' + esc(r.contact.name) + ' asks to open ' + what + '</b><small>' + (verifying ? 'Confirming it is them with a code sent to their email' : 'Verified with a code sent to their email') + (r.note ? ' · “' + esc(r.note) + '”' : '') + '</small></div></header>' +
      '<div class="eh-rq-foot">' + (verifying ? '<span class="eh-rq-t">Nothing opens until they confirm the code.</span>' : '<span class="eh-rq-t acc-left" data-rel="' + r.releaseAt + '" data-need="' + r.need + '" data-got="' + r.approvals.length + '"></span>') +
      '<span class="eh-rq-b"><button class="btn sm ghost" type="button" data-acc="deny" data-id="' + esc(r.id) + '">Deny</button>' + (verifying ? '' : '<button class="btn sm primary" type="button" data-acc="approve" data-id="' + esc(r.id) + '">Approve</button>') + '</span></div></article>';
  }
  function hubHtml() {
    var a = D.access(); if (!a) return '';
    var s = a.settings, reqs = a.requests || [], live = reqs.filter(open), past = reqs.filter(function (r) { return !open(r); }).slice(0, 2);
    var head = s.approval
      ? 'Contacts must ask first. They confirm a code sent to their email, then you have <b>' + hoursText(s.hours) + '</b> to approve or deny. If you say nothing, it opens' + (s.extra ? ' once <b>' + people(s.extra, 'other contact') + '</b> also agree' : '') + '.'
      : 'Right now any family or emergency contact can open an emergency straight away. Turn on approval so they have to ask you first.';
    return live.map(hubReq).join('') +
      '<section class="eh-aset"><div class="eh-hd"><h3 class="eh-h">Who can open an emergency</h3><span class="st' + (s.approval ? '' : ' a') + '">' + (s.approval ? 'Approval on' : 'Approval off') + '</span></div><p class="eh-p">' + head + '</p>' +
      (live.length ? '' : s.approval ? '<p class="eh-fine" style="margin-top:10px">No one has asked. When they do, it shows up here and in your notifications.</p>' : '') +
      '<div class="eh-btns"><button class="btn sm ' + (s.approval ? 'ghost' : 'primary') + '" type="button" id="acc-set">' + I(s.approval ? 'sliders' : 'shield-check', 15) + (s.approval ? 'Change' : 'Turn on approval') + '</button></div>' +
      (past.length ? '<div class="eh-rqs">' + past.map(hubReq).join('') + '</div>' : '') + '</section>';
  }
  function ownerWire(host) {
    var set = $('#acc-set', host); if (set) set.addEventListener('click', settingsDialog);
    host.querySelectorAll('[data-acc]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.id, r = (D.access().requests || []).filter(function (x) { return x.id === id; })[0]; if (!r) return;
        var nm = esc(r.contact.name);
        if (b.dataset.acc === 'approve') NX.confirm({ title: 'Open emergency access now?', text: nm + ' will be able to see what your emergency rules allow, and your trusted contacts are told. You can end it from this page.', confirmLabel: 'Approve and open' }).then(function (ok) {
          if (ok) NX.busy(b, 'Opening…', function () { return A.post('/api/access/' + encodeURIComponent(id) + '/approve', {}); }).then(function (v) { D.hydrate({ access: v }); D.changed('access'); D.refresh().catch(function () {}); NX.toast('Emergency access is open.', { type: 'warn', icon: 'siren' }); }, function () {});
        });
        else NX.confirm({ title: 'Deny this request?', text: 'Nothing opens, and ' + nm + ' is told. If this was a mistake on their side, no harm is done.', confirmLabel: 'Deny', danger: true }).then(function (ok) {
          if (ok) NX.busy(b, 'Denying…', function () { return A.post('/api/access/' + encodeURIComponent(id) + '/deny', {}); }).then(function (v) { D.hydrate({ access: v }); D.changed('access'); NX.toast('Denied. ' + first(r.contact.name) + ' was told.', { type: 'info' }); }, function () {});
        });
      });
    });
  }
  /* draws into #acc-host now, and again whenever the data changes, for as long as that element is on the page */
  var wired = false;
  function mount() {
    var host = $('#acc-host'); if (!host) return;
    host.innerHTML = host.classList.contains('eh-acc') ? hubHtml() : ownerHtml(); NX.hydrateIcons(host); ownerWire(host); ticker();
    var want = new URLSearchParams(location.search).get('request');
    if (want && !host.dataset.shown) { host.dataset.shown = '1'; var el = host.querySelector('[data-id="' + want + '"]'); if (el) setTimeout(function () { el.scrollIntoView({ block: 'center', behavior: NX.reducedMotion() ? 'auto' : 'smooth' }); el.classList.add('flash'); }, 300); }
    if (!wired) { wired = true; document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if ((k === 'refresh' || k === 'access') && $('#acc-host')) mount(); }); }
  }

  function settingsDialog() {
    var a = D.access(), s = a.settings, pool = a.approvers, maxExtra = Math.max(0, Math.min(2, pool - 1));
    var sw = '<label class="sw-row" for="ac-on"><span class="grow"><b>Contacts must ask me first</b><small>They confirm a code from their email, then wait for your answer.</small></span><span class="switch"><input type="checkbox" id="ac-on" role="switch"' + (s.approval ? ' checked' : '') + '><i></i></span></label>';
    var body = '<form class="col" style="gap:16px" novalidate>' + sw +
      '<div class="grid g2" style="gap:14px"><div class="field"><label for="ac-h">If I do not answer, open it after</label><select class="input" id="ac-h">' + HOURS.map(function (h) { return '<option value="' + h + '"' + (h === s.hours ? ' selected' : '') + '>' + hoursText(h) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="ac-x">And also require</label><select class="input" id="ac-x">' + [0, 1, 2].map(function (n) { return '<option value="' + n + '"' + (n === s.extra ? ' selected' : '') + (n > maxExtra ? ' disabled' : '') + '>' + (n === 0 ? 'No one else' : people(n, 'other contact') + ' to agree') + '</option>'; }).join('') + '</select><span class="hint">' + (pool < 2 ? 'Needs at least 2 family or emergency contacts who have joined. You have ' + pool + '.' : 'You have ' + pool + ' family or emergency contacts who have joined.') + '</span></div></div>' +
      '<div class="ci-prev"><b>What happens</b><ol id="ac-prev"></ol></div></form>';
    var dlg = NX.dialog({ title: 'Emergency approval', sub: 'You stay in control. You can approve or deny any request while it waits.', body: body, size: 'md', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save', kind: 'primary', keepOpen: true, onClick: function (d, b) { save(d, b); return false; } }] });
    var el = dlg.el, g = function (id) { return $(id, el); };
    function pv() {
      var on = g('#ac-on').checked, h = +g('#ac-h').value, x = +g('#ac-x').value;
      g('#ac-prev').innerHTML = on ? '<li><b>1.</b> A family or emergency contact asks, and confirms a code sent to their email.</li><li><b>2.</b> You are notified at once and can approve or deny.</li><li><b>3.</b> If you do not answer within ' + hoursText(h) + (x ? ', and ' + people(x, 'other contact') + ' agree' : '') + ', emergency access opens.</li>' : '<li>Any family or emergency contact can open an emergency straight away, and you are told.</li>';
      g('#ac-h').disabled = !on; g('#ac-x').disabled = !on;
    }
    ['#ac-on', '#ac-h', '#ac-x'].forEach(function (k) { g(k).addEventListener('change', pv); }); pv();
    function save(d, b) {
      NX.busy(b, 'Saving…', function () { return A.put('/api/access', { approval: g('#ac-on').checked, hours: +g('#ac-h').value, extra: +g('#ac-x').value }); }).then(function (v) { D.hydrate({ access: v }); D.changed('access'); d.close(); NX.toast(v.settings.approval ? 'Approval is on.' : 'Approval is off.'); }, function () {});
    }
  }

  /* ---------- the trusted contact ---------- */
  function mine(sh) { var m = sh.access && sh.access.mine; return m; }
  function contactSide(sh) {
    var acc = sh.access, m = mine(sh), of = first(sh.ownerName);
    var intro = '<p class="muted" style="font-size:14px;margin-bottom:14px">' + esc(of) + ' asks to approve first. You confirm a code sent to your email, then ' + esc(of) + ' has <b>' + hoursText(acc.hours) + '</b> to respond. If they do not' + (acc.extra ? ' and ' + people(acc.extra, 'other contact') + ' agree' : '') + ', emergency access opens.</p>';
    if (m && open(m)) {
      return '<section class="card pad acc-mine"><h3 style="margin-bottom:10px">Your request</h3>' + steps(m, of) + bar(m) + quorum(m) +
        '<div class="row gap-8 wrap acc-act" style="margin-top:14px">' + (m.status === 'verifying' ? '<button class="btn primary sm" type="button" data-acc="code" data-id="' + esc(m.id) + '">' + I('key', 15) + 'Enter the code</button>' : '') + '<button class="btn ghost sm" type="button" data-acc="cancel" data-id="' + esc(m.id) + '">Withdraw request</button></div></section>';
    }
    var result = '';
    if (m && !open(m)) result = '<div class="note ' + (m.status === 'released' ? 'info' : 'warn') + '" style="margin-bottom:14px;align-items:center">' + I(m.status === 'released' ? 'unlock' : 'lock', 17) + '<span>Your last request: <b>' + OUTCOME[m.status].toLowerCase() + '</b>' + (m.status === 'denied' ? '. ' + esc(of) + ' said no. Try to reach them another way.' : '.') + '</span></div>';
    return '<section class="card pad sh-declare"><h3 style="margin-bottom:4px">Cannot reach ' + esc(of) + '?</h3>' + intro + result + '<button class="btn danger" type="button" data-acc="ask" style="width:100%">' + I('siren', 16) + 'Request emergency access</button></section>';
  }
  function approveBanner(sh) {
    var list = (sh.access && sh.access.toApprove) || []; if (!list.length) return '';
    return list.map(function (r) {
      return '<section class="note warn acc-ask" style="margin-bottom:16px;align-items:center">' + I('key', 18) + '<span><b>' + esc(r.contact.name) + '</b> asked to open an emergency for ' + esc(first(sh.ownerName)) + ' (' + esc(r.scenarioLabel.toLowerCase()) + '). ' + esc(first(sh.ownerName)) + ' has not answered. If you also think they need help, agree so it can open when the wait ends.</span><button class="btn sm primary" type="button" data-acc="agree" data-id="' + esc(r.id) + '" style="margin-left:auto">' + I('user-check', 15) + 'I agree</button></section>';
    }).join('');
  }
  function contactWire(root, sh, after) {
    root.querySelectorAll('[data-acc]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.dataset.acc, id = b.dataset.id, base = '/api/shared/' + encodeURIComponent(sh.ownerId) + '/access';
        if (k === 'ask') askFlow(sh, after);
        else if (k === 'code') codeDialog(sh, mine(sh), null, after);
        else if (k === 'cancel') NX.confirm({ title: 'Withdraw this request?', text: 'Nothing opens. ' + esc(first(sh.ownerName)) + (mine(sh) && mine(sh).status === 'waiting' ? ' is told you withdrew it.' : ' is not told.'), confirmLabel: 'Withdraw', danger: true }).then(function (ok) {
          if (ok) NX.busy(b, 'Withdrawing…', function () { return A.post(base + '/' + encodeURIComponent(id) + '/cancel', {}); }).then(function () { NX.toast('Request withdrawn.', { type: 'info' }); after(); }, function () {});
        });
        else if (k === 'agree') NX.busy(b, 'Saving…', function () { return A.post(base + '/' + encodeURIComponent(id) + '/approve', {}); }).then(function () { NX.toast('Thanks. Your agreement is recorded.', { icon: 'user-check' }); after(); }, function () {});
      });
    });
    ticker();
  }

  /* step 1: what happened; step 2: the code */
  function askFlow(sh, after) {
    var of = first(sh.ownerName), acc = sh.access;
    var form = NX.h('<form class="col" style="gap:16px" novalidate><div class="field"><label for="ra-s">What happened?</label><select class="input" id="ra-s">' + Object.keys(D.SCENARIOS).map(function (k) { return '<option value="' + k + '"' + (k === 'medical-crisis' ? ' selected' : '') + '>' + D.SCENARIOS[k].label + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="ra-n">Anything ' + esc(of) + ' or the team should know?</label><input class="input" id="ra-n" maxlength="300" placeholder="Where they were last seen, who is with them"></div>' +
      '<label class="sw-row" for="ra-c"><span class="grow"><b>I have tried to reach ' + esc(of) + ' and cannot</b><small>We email you a code next. ' + esc(of) + ' then has ' + hoursText(acc.hours) + ' to answer.</small></span><span class="switch"><input type="checkbox" id="ra-c" role="switch"><i></i></span></label><span class="err" id="ra-e" hidden style="color:var(--signal-strong);font-size:13px">Confirm that you could not reach them.</span></form>');
    NX.dialog({ title: 'Request emergency access for ' + esc(sh.ownerName), sub: 'Nothing opens yet. First we check it is you, then ' + esc(of) + ' decides.', body: form, size: 'md', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: I('key', 16) + 'Send me a code', kind: 'danger', onClick: function (api, btn) {
      var ok = form.querySelector('#ra-c').checked; form.querySelector('#ra-e').hidden = ok; if (!ok) return false;
      NX.busy(btn, 'Sending…', function () { return A.post('/api/shared/' + encodeURIComponent(sh.ownerId) + '/access', { scenario: form.querySelector('#ra-s').value, note: form.querySelector('#ra-n').value.trim() }); }).then(function (r) {
        api.close(); after(); setTimeout(function () { codeDialog(sh, r.request, r.demoCode, after); }, 220);
      }, function () {});
      return false;
    } }] });
  }
  function codeDialog(sh, req, demoCode, after) {
    var of = first(sh.ownerName), base = '/api/shared/' + encodeURIComponent(sh.ownerId) + '/access/' + encodeURIComponent(req.id);
    var body = NX.h('<form class="col" style="gap:14px" novalidate><p class="muted" style="font-size:15px;margin:0">We sent a 6-digit code to your email. Enter it to continue. It works for 10 minutes.</p>' +
      '<div class="demo-code" id="rc-demo" ' + (demoCode ? '' : 'hidden') + '>' + I('info', 16) + '<span>Demo mode: nothing was emailed. Your code is <b class="mono" id="rc-show">' + esc(demoCode || '') + '</b>.</span><button class="btn sm ghost" type="button" id="rc-fill">Fill it in</button></div>' +
      '<div class="field"><label for="rc-code">Code</label><input class="input code-input" id="rc-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" aria-describedby="rc-err"><span class="err" id="rc-err"></span></div>' +
      '<p class="faint" style="font-size:13px;margin:0">No email? Check spam, or <button class="link-btn" type="button" id="rc-again">send a new code</button>.</p></form>');
    var dlg = NX.dialog({ title: 'Confirm it is you', sub: 'This stops anyone else from asking for ' + esc(of) + '.', body: body, size: 'sm', actions: [{ label: 'Later', kind: 'ghost' }, { label: 'Confirm', kind: 'primary', keepOpen: true, onClick: function (api, btn) { go(api, btn); return false; } }] });
    var inp = body.querySelector('#rc-code'), err = body.querySelector('#rc-err'); setTimeout(function () { inp.focus(); }, 80);
    function show(m) { err.textContent = m; err.style.display = m ? 'block' : 'none'; inp.closest('.field').classList.toggle('invalid', !!m); }
    body.querySelector('#rc-fill').addEventListener('click', function () { inp.value = body.querySelector('#rc-show').textContent; inp.focus(); });
    body.querySelector('#rc-again').addEventListener('click', function (e) {
      NX.busy(e.target, 'Sending…', function () { return A.post(base + '/resend', {}); }).then(function (r) {
        NX.toast('A new code is on its way.', { icon: 'mail' }); show('');
        if (r.demoCode) { body.querySelector('#rc-show').textContent = r.demoCode; body.querySelector('#rc-demo').hidden = false; }
      }, function () {});
    });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); dlg.el.querySelector('[data-act="1"]').click(); } });
    function go(api, btn) {
      var v = inp.value.replace(/\s+/g, ''); if (!/^\d{6}$/.test(v)) { show('Enter the 6 digits.'); return; } show('');
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      A.post(base + '/verify', { code: v }).then(function () { api.close(); NX.toast('Confirmed. ' + esc(of) + ' has been told.', { type: 'warn', icon: 'shield-check' }); after(); }, function (e) { btn.disabled = false; btn.removeAttribute('aria-busy'); show(e.message); if (e.status === 410 || e.status === 429 || e.status === 409) after(); });
    }
  }

  /* ---------- the banner on every owner page ---------- */
  function pending() { var a = D.access(); return a ? (a.requests || []).filter(function (r) { return r.status === 'waiting'; })[0] || null : null; }

  NX.access = { mount: mount, contactSide: contactSide, approveBanner: approveBanner, wire: contactWire, askFlow: askFlow, settings: settingsDialog, pending: pending, span: span, ticker: ticker, steps: steps };
})();
