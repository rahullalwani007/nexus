/* What a trusted contact sees. Everything here arrived already filtered by the server: records the person may not see are not in the page at all.
   Layout (as in the prototype): the sections the role may open on the left, the categories it may not see as redaction bars under them,
   and on the right the sealed letter that opens in place. Locate (family and emergency roles, emergency only) is a one-line status card under the letter; the full view is its own page in the sidebar. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, A = NX.api, me = NX.sess;
  var RANK = { hidden: 0, summary: 1, view: 2 }, ownerId = null, pending = false;
  var STAGE = { triggered: 'Triggered', assessing: 'Assessing', checklist: 'Checklist ready', recovery: 'Recovery in progress', resolved: 'Resolved' };
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function clock(ms) { var t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60); return (h ? h + 'h ' : '') + m + 'm'; }
  function short(k) { return k.label.split(' ')[0]; } /* "Medical documents" → "Medical" */
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function current() {
    var l = D.shares(); if (!l.length) return null;
    var want = ownerId || (function () { try { return sessionStorage.getItem('nx.sharedOwner'); } catch (e) { return null; } })();
    return l.filter(function (s) { return s.ownerId === want; })[0] || l[0];
  }

  function empty() {
    var owner = me.role === 'owner';
    $('#sh-root').innerHTML = '<div class="page-head"><div><h1>Shared with you</h1><p>Records other people chose to share with you appear here.</p></div></div><div class="card pad"><div class="empty" style="padding:50px 16px">' + I('unlock', 36) + '<h4>Nothing is shared with you yet</h4><p style="max-width:48ch">' + (owner ? 'Nobody has added you as a trusted contact. When someone does and you accept, what they share shows up here.' : 'When someone adds you as a trusted contact and you accept their invitation, what they share with you appears here. Each view is logged for them.') + '</p>' + (owner ? '<a class="btn primary" href="dashboard.html" style="margin-top:12px">Back to my dashboard</a>' : '') + '</div></div>';
    NX.hydrateIcons($('#sh-root'));
  }

  /* what a row says on its right: the date for a record you can open, what the summary holds for one you can only see exists */
  function when(n) { var d = n.date || n.issued; return d ? NX.fmtDate(d) : n.expires ? 'Valid to ' + NX.fmtDate(n.expires) : (n.number || n.sub || ''); }
  /* a summary row says what kind of detail is being held back, never the detail itself */
  var HELD = { insurance: 'Insurer and policy number', financial: 'Institution and account number', identity: 'Type and number', legal: 'Type and parties', purchases: 'Item and store', travel: 'Trip and dates', medical: 'Provider and date' };
  function rowHtml(n, k, mode) {
    var T = D.TYPES[n.type] || D.TYPES.document, sum = mode === 'summary';
    return '<button class="sx-r' + (sum ? ' sum' : '') + '" type="button" data-id="' + NX.esc(n.id) + '"><span class="nm"><span class="sx-ic">' + I(n.type === 'document' ? D.cat(n).icon : T.icon, 16) + '</span><b>' + NX.esc(n.label) + '</b></span><span class="mt">' + NX.esc(sum ? ((n.type === 'document' && HELD[n.cat]) || n.sub || 'Details hidden') : when(n)) + '</span></button>';
  }

  function banner(sh, kinds) {
    var em = sh.emergency, of = first(sh.ownerName), asks = !!(sh.access && sh.access.approval), out = '';
    if (em.active) {
      var opened = kinds.filter(function (k) { return RANK[k.perm] > RANK[k.day]; }), what;
      if (!opened.length) what = 'Nothing extra opens for your role.';
      else if (opened.length === 1 && opened[0].key === 'doc:medical') what = 'You can see the medical file until ' + NX.esc(of) + ' resolves it.';
      else what = 'You can see ' + (opened.length === 1 ? 'the ' : '') + list(opened.map(function (k) { return short(k).toLowerCase(); })) + ' records until ' + NX.esc(of) + ' resolves it.';
      out = '<section class="eh-banner sx-bn sh-em" role="status"><i class="eh-pd"></i><div class="tx"><b>Emergency is active.</b> ' + NX.esc(em.scenarioLabel) + '. ' + what + (em.ctx && em.ctx.note ? ' “' + NX.esc(em.ctx.note) + '”' : '') + '</div><span class="by">Declared by ' + NX.esc(em.by) + (em.via ? ' (' + NX.esc(em.via) + ')' : '') + ' <span id="em-ago">' + clock(Date.now() - em.since) + '</span> ago</span></section>';
    } else {
      if (sh.checkin) out += '<section class="sx-note warm">' + I('heart-pulse', 18) + '<span><b>' + NX.esc(of) + ' has not checked in for ' + sh.checkin.daysSince + ' days.</b> ' + NX.esc(of) + ' asked NEXUS to alert you. Try to reach them first. If you cannot and you are worried, you can declare an emergency.</span>' + (sh.canDeclare ? '<button class="btn sm danger" id="ci-decl" type="button">' + (asks ? 'Request emergency access' : 'Declare emergency') + '</button>' : '') + '</section>';
      if (em.last) out += '<section class="sx-note">' + I('check-circle', 17) + '<span>The last emergency was ' + (em.last.outcome === 'cancelled' ? 'cancelled as a false alarm' : 'resolved') + ' ' + NX.relTime(em.last.ended) + '. Access is back to normal.</span></section>';
      out = NX.access.approveBanner(sh) + out;
    }
    return out;
  }

  function render() {
    var sh = current(); if (!sh) return empty();
    if (document.querySelector('#sh-root .lt-ev.go')) { pending = true; return; } /* a seal is breaking: redraw once it has finished */
    pending = false;
    ownerId = sh.ownerId; try { sessionStorage.setItem('nx.sharedOwner', ownerId); } catch (e) { /* ignore */ }
    var em = sh.emergency, owner = sh.ownerName, of = first(owner);
    var kinds = (sh.kinds || []).map(function (k) { var p = D.POLICY_KEYS.filter(function (x) { return x.key === k.key; })[0] || {}; return { key: k.key, perm: k.perm, day: k.day, label: p.label || k.key, icon: p.icon }; });
    var kv = {}; kinds.forEach(function (k) { kv[k.key] = k; });
    var nodes = sh.nodes.filter(function (n) { return n.id !== 'me' && n.id !== sh.contactId; }); /* not the viewer's own entry */
    var MAIN = D.POLICY_KEYS.slice(0, 7), seen = MAIN.filter(function (k) { return kv[k.key] && kv[k.key].perm !== 'hidden'; }).length;
    var isNew = function (n) { return em.active && RANK[n.perm] > RANK[n.dayPerm || 'hidden']; };
    var asks = !!(sh.access && sh.access.approval);

    var head = '<div class="page-head"><div><h1>Shared with you</h1><p>' + NX.esc(owner) + ' shares these with your role. You see ' + seen + ' of 7 categories.</p></div></div>';

    /* left: what you can open, then what you cannot */
    var secs = D.POLICY_KEYS.filter(function (k) { return kv[k.key] && kv[k.key].perm !== 'hidden'; }).sort(function (a, b) { return RANK[kv[b.key].perm] - RANK[kv[a.key].perm]; }).map(function (k) { /* what opens fully first, then what shows as a summary; each group in the usual order */
      var rows = nodes.filter(function (n) { return NX.policy.key(n) === k.key; }); if (!rows.length && MAIN.indexOf(k) < 0) return '';
      var mode = kv[k.key].perm, fresh = rows.some(isNew);
      return '<section class="sx-sec"><h3 class="sx-h">' + NX.esc(short(k)) + ' <span class="sx-tag' + (fresh ? ' a' : '') + '">' + (mode === 'summary' ? 'summary only' : fresh ? 'newly open' : 'open') + '</span></h3>' +
        (rows.length ? rows.map(function (n) { return rowHtml(n, k, n.perm === 'summary' ? 'summary' : 'view'); }).join('') : '<div class="sx-r sum" style="cursor:default"><span class="nm" style="color:var(--dm);font-weight:500">Nothing added yet</span></div>') + '</section>';
    }).join('');
    var hid = MAIN.filter(function (k) { return kv[k.key] && kv[k.key].perm === 'hidden'; });
    var locked = hid.length ? '<section class="sx-sec hid"><h3 class="sx-h">Hidden by ' + NX.esc(of) + '’s rules</h3>' + hid.map(function (k) { return '<div class="sx-lock"><span class="sx-ic">' + I('lock', 14) + '</span><span class="sx-nm">' + NX.esc(short(k)) + '</span><i aria-hidden="true"></i></div>'; }).join('') + '</section>' : '';
    var none = !secs && !nodes.length ? '<div class="card pad"><div class="empty">' + I('lock', 32) + '<h4>Nothing is shared with you yet</h4><p>' + (sh.role === 'emergency' ? 'Your role opens only when an emergency is declared. Until then this page stays empty.' : NX.esc(of) + ' has not shared any records with this role.') + '</p></div></div>' : '';
    var fine = '<p class="sx-fine">' + (sh.hidden ? sh.hidden + ' other record' + (sh.hidden === 1 ? ' is' : 's are') + ' not shown to your role. ' : 'Nothing else is held back from your role. ') + NX.esc(of) + ' sees every time you open something.</p>';
    var left = '<div class="sx-l">' + (secs || none) + locked + fine + '</div>';

    /* right: the letter, where they are (family and emergency roles), progress, and what you can ask for */
    var L = NX.letters, mail = L ? L.inboxFor(sh.ownerId).slice().sort(function (a, b) { return (a.openedAt ? 1 : 0) - (b.openedAt ? 1 : 0) || b.releasedAt - a.releasedAt; }) : [];
    var right = (mail.length ? L.envStage(mail[0]) + (mail.length > 1 ? '<p class="sx-more">' + (mail.length - 1) + ' more letter' + (mail.length === 2 ? '' : 's') + ' from ' + NX.esc(of) + '. <a href="inbox.html">See all</a></p>' : '') : '') +
      (NX.sharedLoc ? NX.sharedLoc.compact(sh) : '');
    if (em.active) {
      var pr = sh.progress || { done: 0, total: 0, stage: 'checklist' }, pct = pr.total ? Math.round(pr.done / pr.total * 100) : 0;
      right += '<section class="sx-q sx-prog"><h3>Recovery progress</h3><div class="row between wrap gap-8" style="margin-top:6px"><span class="muted" style="font-size:13.5px">' + pr.done + ' of ' + pr.total + ' steps done</span><span class="st ' + (pr.done && pr.done === pr.total ? 'w' : 'a') + '">' + NX.esc(STAGE[pr.stage] || 'In progress') + '</span></div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Recovery checklist"><i style="width:' + pct + '%"></i></div><p class="faint" style="font-size:12.5px;margin:0">You see how far the checklist is, not its private details.</p></section>';
    }
    right += '<section class="sx-q sx-acts"><h3>Your access</h3><p><b>' + NX.esc(D.ROLES[sh.role].label) + '</b>' + (sh.relation ? ' · ' + NX.esc(sh.relation.toLowerCase()) : '') + '. ' + (em.active ? 'Widened while the emergency is active.' : NX.esc(D.ROLES[sh.role].blurb) + '.') + '</p><button class="btn ghost" id="req" type="button">' + I('key', 16) + 'Request more access</button></section>';
    if (!em.active && sh.canDeclare) {
      right += asks ? NX.access.contactSide(sh) : '<section class="sx-q sx-acts sh-declare"><h3>Cannot reach ' + NX.esc(of) + '?</h3><p>You can declare an emergency for ' + NX.esc(of) + '. Your role opens up more records right away, and they are told at once.</p><button class="btn danger" id="decl" type="button">' + I('siren', 16) + 'Declare an emergency for ' + NX.esc(of) + '</button></section>';
    }

    $('#sh-root').innerHTML = head + banner(sh, kinds) + '<div class="sx-cols">' + left + '<aside class="sx-side" aria-label="Letter, location and your access">' + right + '</aside></div>';
    NX.hydrateIcons($('#sh-root'));
    if (L) L.wireEnv($('#sh-root'), function () { L.loadInbox().catch(function () {}); });
    if (NX.sharedLoc) NX.sharedLoc.mountCompact($('#sh-root'), sh);
    wire(sh);
  }

  function wire(sh) {
    var r = $('#sh-root');
    r.querySelectorAll('.sx-r[data-id]').forEach(function (b) { b.addEventListener('click', function () { openRecord(sh, sh.nodes.filter(function (n) { return n.id === b.dataset.id; })[0]); }); });
    $('#req').addEventListener('click', function () { requestAccess(sh); });
    NX.access.wire(r, sh, function () { D.loadShares().catch(function () {}); });
    var cdc = $('#ci-decl'); if (cdc) cdc.addEventListener('click', function () { declare(sh); });
    var dc = $('#decl'); if (dc && !dc.disabled) dc.addEventListener('click', function () { declare(sh); });
  }

  function openRecord(sh, n) {
    if (!n) return;
    var ofirst = first(sh.ownerName);
    if (n.perm === 'view') {
      var rows = [['Type', n.type === 'document' ? D.cat(n).label : (D.TYPES[n.type] || {}).label], ['Reference', n.number || null], ['Issued', n.issued && n.type === 'document' ? NX.fmtDate(n.issued) : null], ['Valid until', n.expires ? NX.fmtDate(n.expires) : null], ['Date', n.date ? NX.fmtDate(n.date) : null], ['Pages', n.pages || null], ['Details', n.sub || null]].filter(function (x) { return x[1]; });
      var kvHtml = '<dl class="kv" style="grid-template-columns:130px 1fr">' + rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + NX.esc(x[1]) + '</dd>'; }).join('') + '</dl>';
      if (NX.viewer.can(n)) {
        var cc = n.type === 'document' ? D.cat(n) : { icon: 'file' };
        var vw = NX.viewer.open({ base: '/api/shared/' + encodeURIComponent(sh.ownerId) + '/docs/' + encodeURIComponent(n.id), title: n.label, sub: 'Shared by ' + NX.esc(sh.ownerName), cat: n.cat, icon: cc.icon, pill: n.type === 'document' ? D.cat(n).label : '', rows: rows.slice(0, 3).map(function (x) { return { k: x[0], v: String(x[1]), n: '' }; }),
          details: kvHtml + '<div class="note info" style="margin-top:16px">' + I('eye', 17) + '<span>This view is logged. ' + NX.esc(ofirst) + ' can see that you opened it.</span></div>', viewerNote: I('eye', 14) + 'Opening this is recorded in ' + NX.esc(ofirst) + '’s audit trail.' });
        NX.hydrateIcons(vw.el); return;
      }
      NX.dialog({ title: NX.esc(n.label), sub: 'Shared by ' + NX.esc(sh.ownerName), size: 'md', body: '<dl class="kv" style="grid-template-columns:130px 1fr">' + rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + NX.esc(x[1]) + '</dd>'; }).join('') + '</dl><div class="note info" style="margin-top:16px">' + I('eye', 17) + '<span>This view is logged. ' + NX.esc(ofirst) + ' can see that you opened it.</span></div>',
        actions: n.hasFile ? [{ label: 'Close', kind: 'ghost' }, { label: I('download', 16) + 'Open the file', kind: 'primary', onClick: function () { window.open('/api/shared/' + encodeURIComponent(sh.ownerId) + '/docs/' + encodeURIComponent(n.id) + '/file', '_blank', 'noopener'); return false; } }] : [{ label: 'Close', kind: 'primary' }] });
    } else {
      NX.dialog({ title: NX.esc(n.label), sub: 'Summary only', size: 'sm', body: '<div class="empty" style="padding:6px 0">' + I('lock', 30) + '<h4>Details are hidden</h4><p>' + NX.esc(ofirst) + ' shares that this record exists, not what is in it.' + (sh.role === 'emergency' || sh.role === 'family' ? ' It may open if an emergency is declared.' : '') + '</p></div>', actions: [{ label: 'Close', kind: 'ghost' }, { label: 'Request access', kind: 'primary', onClick: function () { setTimeout(function () { requestAccess(sh, n); }, 200); } }] });
    }
  }

  function requestAccess(sh, pre) {
    var ofirst = first(sh.ownerName), key = pre ? NX.policy.key(pre) : null;
    var seen = sh.nodes.filter(function (n) { return n.id !== 'me'; });
    if (!sh.hidden && seen.every(function (n) { return n.perm === 'view'; }) && seen.length) { NX.toast('You already see everything ' + NX.esc(ofirst) + ' has shared.', { type: 'info' }); return; }
    var opts = D.POLICY_KEYS.concat([{ key: 'other', label: 'Something else' }]);
    var form = NX.h('<form class="col" style="gap:16px" novalidate><div class="field"><label for="rq-k">What do you need?</label><select class="input" id="rq-k">' + opts.map(function (k) { return '<option value="' + k.key + '"' + (k.key === key ? ' selected' : '') + '>' + k.label + '</option>'; }).join('') + '</select></div><div class="field"><label for="rq-r">Why do you need it?</label><textarea class="input" id="rq-r" rows="3" maxlength="150" placeholder="For example: taking her to the hospital and need her insurance number."></textarea><span class="err">Add a short reason so ' + NX.esc(ofirst) + ' can decide.</span></div></form>');
    NX.dialog({ title: 'Request more access', sub: NX.esc(ofirst) + ' gets a notification and decides. The request is logged.', body: form, size: 'md', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Send request', kind: 'primary', onClick: function (api, btn) {
      var t = form.querySelector('#rq-r'), bad = t.value.trim().length < 5; t.closest('.field').classList.toggle('invalid', bad); if (bad) return false;
      var k = form.querySelector('#rq-k'), item = k.options[k.selectedIndex].text + ': ' + t.value.trim();
      NX.busy(btn, 'Sending…', function () { return A.post('/api/shared/' + encodeURIComponent(sh.ownerId) + '/request', { item: item }); }).then(function () { api.close(); NX.toast('Request sent to ' + NX.esc(ofirst) + '.', { icon: 'send' }); }, function () {});
      return false;
    } }] });
  }

  function declare(sh) {
    if (sh.access && sh.access.approval) { NX.access.askFlow(sh, function () { D.loadShares().catch(function () {}); }); return; }
    var ofirst = first(sh.ownerName);
    var form = NX.h('<form class="col" style="gap:16px" novalidate><div class="field"><label for="dc-s">What happened?</label><select class="input" id="dc-s">' + Object.keys(D.SCENARIOS).map(function (k) { return '<option value="' + k + '"' + (k === 'medical-crisis' ? ' selected' : '') + '>' + D.SCENARIOS[k].label + '</option>'; }).join('') + '</select></div><div class="field"><label for="dc-n">Anything ' + NX.esc(ofirst) + ' or the team should know?</label><input class="input" id="dc-n" maxlength="300" placeholder="Where they were last seen, who is with them"></div><label class="sw-row" for="dc-c"><span class="grow"><b>I have tried to reach ' + NX.esc(ofirst) + ' and cannot</b><small>Declaring by mistake is logged and they can cancel it.</small></span><span class="switch"><input type="checkbox" id="dc-c" role="switch"><i></i></span></label><span class="err" id="dc-e" hidden style="color:var(--signal-strong);font-size:13px">Confirm that you could not reach them.</span></form>');
    NX.dialog({ title: 'Declare an emergency for ' + NX.esc(sh.ownerName), sub: 'This opens emergency access for trusted contacts and starts their checklist.', body: form, size: 'md', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Declare emergency', kind: 'danger', onClick: function (api, btn) {
      var ok = form.querySelector('#dc-c').checked; form.querySelector('#dc-e').hidden = ok; if (!ok) return false;
      NX.busy(btn, 'Declaring…', function () { return A.post('/api/shared/' + encodeURIComponent(sh.ownerId) + '/declare', { scenario: form.querySelector('#dc-s').value, note: form.querySelector('#dc-n').value.trim() }); }).then(function () {
        api.close(); NX.toast('Emergency declared. Trusted contacts have been told.', { type: 'warn', icon: 'siren' }); D.loadShares().then(render, function () {});
      }, function () {});
      return false;
    } }] });
  }

  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'notifications') return; render(); });
  setInterval(function () { var s = current(), el = $('#em-ago'); if (el && s && s.emergency.active) el.textContent = clock(Date.now() - s.emergency.since); }, 30000);
  render();
  /* letters left for this person: shown at the top once they are loaded, refreshed when the server says one was released */
  if (NX.letters) {
    document.addEventListener('nx:inbox', function () { render(); });
    document.addEventListener('nx:env-done', function () { if (pending) render(); });
    document.addEventListener('nx:letter', function () { NX.letters.loadInbox().catch(function () {}); });
    NX.letters.loadInbox().then(function () { if (location.hash === '#letters') { var el = $('#letters'); if (el) el.scrollIntoView({ block: 'start' }); } }, function () {});
  }
  var s0 = current();
  if (s0 && /[?&]ask=1/.test(location.search) && s0.canDeclare && s0.access && s0.access.approval && !s0.emergency.active) setTimeout(function () { NX.access.askFlow(s0, function () { D.loadShares().catch(function () {}); }); }, 400);
  if (s0) D.loadShares({ view: s0.ownerId }).catch(function () {}); /* opening this page is itself logged for the owner */
})();
