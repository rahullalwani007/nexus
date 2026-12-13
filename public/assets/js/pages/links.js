/* Share links. "Create a link" on the left, "Your link" on the right: copy it, scan it, see who opened it, switch it off. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, A = NX.api, $ = NX.$;
  var make = $('#lk-make'), body = $('#lk-body'), grid = $('#lk-grid');
  var links = [], loaded = false, selId = null, fresh = {}, MAX_DOCS = 12, exp = '24h', reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var qs = new URLSearchParams(location.search);

  function all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function left(ts) {
    var m = Math.round((ts - Date.now()) / 60000); if (m < 1) return 'under a minute'; if (m < 60) return m + ' min';
    var h = Math.round(m / 60); if (h < 48) return h + (h === 1 ? ' hour' : ' hours'); return Math.round(h / 24) + ' days';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function hostless(u) { return String(u).replace(/^https?:\/\//, ''); }
  function copyText(t) {
    return (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { return true; }, function () {
      var i = NX.h('<input value="' + NX.esc(t) + '" style="position:fixed;opacity:0;left:-9999px">'); document.body.appendChild(i); i.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} i.remove(); return ok;
    });
  }
  function genPass() { var a = 'abcdefghjkmnpqrstuvwxyz23456789', s = '', r = crypto.getRandomValues(new Uint32Array(8)); for (var i = 0; i < 8; i++) s += a[r[i] % a.length]; return s.slice(0, 4) + '-' + s.slice(4); }

  /* ---------- the form ---------- */
  var HEALTH = /health|allerg|blood (group|type)/i;
  function docList() {
    var rank = function (d) { return HEALTH.test(d.label + ' ' + d.cat) && d.cat !== 'identity' ? 0 : d.cat === 'identity' ? 1 : 2; };
    return D.docs().slice().sort(function (a, b) { return rank(a) - rank(b) || a.label.localeCompare(b.label); });
  }
  function recRow(d, on) {
    var c = D.cat(d);
    return '<label class="lk-rec check' + (on ? ' on' : '') + '" data-q="' + NX.esc((d.label + ' ' + c.label).toLowerCase()) + '"><input type="checkbox" value="' + NX.esc(d.id) + '"' + (on ? ' checked' : '') + '><b>' + NX.esc(d.label) + '</b><span class="c">' + NX.esc(c.label) + '</span></label>';
  }
  function buildForm() {
    var docs = docList(), want = qs.get('doc'), emergency = qs.get('new') === 'emergency';
    var pre = {}; if (want) pre[want] = 1; else if (!emergency) docs.forEach(function (d) { if (HEALTH.test(d.label + ' ' + d.cat) && d.cat !== 'identity') pre[d.id] = 1; });
    var list = docs.length ? docs.map(function (d) { return recRow(d, !!pre[d.id]); }).join('') : '<p class="lk-none">Your Vault is empty. You can still share your emergency card.</p>';
    make.innerHTML = '<h2 class="lk-h" id="lk-mh">Create a link</h2>' +
      '<form id="lk-f" novalidate autocomplete="off">' +
      '<div class="lk-cap" id="lk-rc">Records to share <span class="lk-n" id="lk-n"></span></div>' +
      (docs.length > 6 ? '<div class="lk-find"><span class="ico">' + I('search', 15) + '</span><input id="lk-q" type="search" placeholder="Find a record" aria-label="Find a record" autocomplete="off" spellcheck="false"></div>' : '') +
      '<div class="lk-recs" id="lk-recs" role="group" aria-labelledby="lk-rc" tabindex="-1">' + list + '<p class="lk-none" id="lk-nomatch" hidden>No record matches that.</p></div>' +
      '<label class="lk-rec check lk-card' + (emergency || !want ? ' on' : '') + '"><input type="checkbox" id="lk-ppl"' + (emergency || !want ? ' checked' : '') + '><b>Emergency card</b><span class="c">Card</span></label>' +
      '<p class="lk-err" id="lk-err" role="alert" hidden>Choose at least one record, or tick the emergency card.</p>' +
      '<div class="lk-cap">Expires after</div>' +
      '<div class="seg lk-exp" id="lk-exp" role="group" aria-label="Expires after"><button type="button" data-v="1h">1 hour</button><button type="button" data-v="24h" aria-pressed="true">24 hours</button><button type="button" data-v="7d">7 days</button></div>' +
      '<div class="lk-two"><div><div class="lk-cap" id="lk-pcc">Passcode</div><div class="lk-box" id="lk-pcb"><span class="lk-off" id="lk-pct">Off</span><input class="lk-pcin" id="lk-pci" type="password" autocomplete="new-password" spellcheck="false" aria-label="Passcode" hidden><button class="link-btn lk-show" id="lk-show" type="button" hidden>Show</button><span class="switch"><input type="checkbox" id="lk-pc" role="switch" aria-labelledby="lk-pcc"><i></i></span></div></div>' +
      '<div><div class="lk-cap" id="lk-olc">Open limit</div><label class="lk-box lk-sel"><select id="lk-max" aria-labelledby="lk-olc"><option value="">Unlimited opens</option><option value="1">1 open</option><option value="3" selected>3 opens</option><option value="10">10 opens</option><option value="50">50 opens</option></select><span class="lk-sv" id="lk-sv">3 opens</span><span class="chev">' + I('chevron-right', 14) + '</span></label></div></div>' +
      '<details class="lk-more"><summary>More options</summary><div class="lk-mb">' +
      '<div class="field"><label for="lk-label">Name this link <span class="faint">(only you see it)</span></label><input class="input" id="lk-label" maxlength="80" placeholder="For example: Passport copy for the bank"></div>' +
      '<div class="field"><label for="lk-long">Keep it longer</label><select class="input" id="lk-long"><option value="">Use the time chosen above</option><option value="30d">30 days</option><option value="never">No expiry</option></select></div>' +
      '<label class="sw-row" for="lk-dl"><span class="grow"><b>Let them download the original</b><small>Off means they can only look. Downloads are logged.</small></span><span class="switch"><input type="checkbox" id="lk-dl" role="switch"><i></i></span></label>' +
      '<div class="field"><label for="lk-note">Message on the page <span class="faint">(optional)</span></label><input class="input" id="lk-note" maxlength="300" placeholder="For example: For the KYC check, as discussed"></div></div></details>' +
      '<button class="btn primary lk-go" id="lk-go" type="submit">' + I('link', 16) + 'Create link</button></form>';
    NX.hydrateIcons(make);
    wireForm();
    count();
  }
  function count() {
    var n = all('#lk-recs input:checked', make).length, c = $('#lk-ppl', make).checked, el = $('#lk-n', make);
    el.textContent = n + (c ? 1 : 0) ? '(' + (n + (c ? 1 : 0)) + ' chosen)' : '';
    all('.lk-rec', make).forEach(function (r) { r.classList.toggle('on', r.querySelector('input').checked); });
  }
  function wireForm() {
    var f = $('#lk-f', make);
    f.addEventListener('change', function (e) { if (e.target.closest('.lk-rec')) { $('#lk-err', make).hidden = true; count(); } });
    var rc = $('#lk-recs', make), fade = function () { rc.classList.toggle('more', rc.scrollHeight > rc.clientHeight + 2 && rc.scrollTop + rc.clientHeight < rc.scrollHeight - 4); };
    rc.addEventListener('scroll', fade, { passive: true }); requestAnimationFrame(fade);
    var q = $('#lk-q', make);
    if (q) q.addEventListener('input', function () {
      var t = q.value.trim().toLowerCase(), n = 0;
      all('#lk-recs .lk-rec', make).forEach(function (r) { var hit = !t || r.dataset.q.indexOf(t) >= 0; r.hidden = !hit; if (hit) n++; });
      $('#lk-nomatch', make).hidden = n > 0; fade();
    });
    q && q.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });
    $('#lk-exp', make).addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return; exp = b.dataset.v; $('#lk-long', make).value = '';
      all('#lk-exp button', make).forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
    });
    $('#lk-long', make).addEventListener('change', function (e) {
      var v = e.target.value; if (v) { exp = v; all('#lk-exp button', make).forEach(function (x) { x.setAttribute('aria-pressed', 'false'); }); }
      else { exp = '24h'; all('#lk-exp button', make).forEach(function (x) { x.setAttribute('aria-pressed', x.dataset.v === exp); }); }
    });
    var mx = $('#lk-max', make); mx.addEventListener('change', function () { $('#lk-sv', make).textContent = mx.options[mx.selectedIndex].text; });
    var pc = $('#lk-pc', make), pci = $('#lk-pci', make), pct = $('#lk-pct', make), show = $('#lk-show', make);
    pc.addEventListener('change', function () {
      if (pc.checked) { pci.value = genPass(); pci.type = 'password'; show.textContent = 'Show'; }
      pci.hidden = show.hidden = !pc.checked; pct.hidden = pc.checked; if (pc.checked) pci.focus({ preventScroll: true });
    });
    show.addEventListener('click', function () { var on = pci.type === 'password'; pci.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; });
    f.addEventListener('submit', function (e) { e.preventDefault(); submit($('#lk-go', make)); });
  }
  function submit(btn) {
    var ids = all('#lk-recs input:checked', make).map(function (i) { return i.value; }), ppl = $('#lk-ppl', make).checked, err = $('#lk-err', make);
    err.hidden = !!(ids.length || ppl); if (!ids.length && !ppl) { err.textContent = 'Choose at least one record, or tick the emergency card.'; $('#lk-recs', make).focus({ preventScroll: false }); return; }
    if (ids.length > MAX_DOCS) { err.hidden = false; err.textContent = 'Share up to ' + MAX_DOCS + ' records in one link. You chose ' + ids.length + '.'; return; }
    var on = $('#lk-pc', make).checked, pass = on ? $('#lk-pci', make).value : '';
    if (on && pass.length < 4) { NX.toast('A passcode needs at least 4 characters.', { type: 'warn' }); $('#lk-pci', make).focus(); return; }
    NX.busy(btn, 'Creating…', function () {
      return A.post('/api/links', { label: $('#lk-label', make).value, docIds: ids, withContacts: ppl, expiresIn: exp, maxViews: $('#lk-max', make).value || null, passcode: pass || null, allowDownload: $('#lk-dl', make).checked, note: $('#lk-note', make).value });
    }).then(function (r) {
      links = links.filter(function (x) { return x.id !== r.link.id; }); links.unshift(r.link); if (pass) fresh[r.link.id] = pass;
      selId = r.link.id; show(r.link, true);
      if (matchMedia('(max-width: 1100px)').matches) $('#lk-view').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }, function () {});
  }

  /* ---------- the link on the right ---------- */
  var STATUS = { active: ['w', 'Live'], expired: ['', 'Expired'], revoked: ['', 'Turned off'], used: ['a', 'Used up'] };
  var OFFTEXT = { revoked: 'Link is off. It no longer opens for anyone.', expired: 'Link has expired. It no longer opens.', used: 'All opens are used up. It no longer opens.' };
  var EV = { open: 'Opened', denied: 'Wrong passcode', download: 'Downloaded a file' };
  function facts(l) {
    var n = l.docIds.filter(function (id) { return D.node(id); }).length, parts = [];
    parts.push(l.status === 'active' ? (l.expires ? 'Expires in ' + left(l.expires) + '.' : 'Never expires.') : l.status === 'expired' ? 'Expired ' + NX.relTime(l.expires) + '.' : l.status === 'revoked' ? 'Turned off ' + NX.relTime(l.revoked) + '.' : 'Used up.');
    parts.push(l.locked ? 'Passcode on.' : 'No passcode.');
    parts.push(l.maxViews ? plural(l.maxViews, 'open') + ' allowed.' : 'Unlimited opens.');
    var what = [n ? plural(n, 'record') : '', l.withContacts ? 'the emergency card' : ''].filter(Boolean).join(' and ');
    parts.push((what ? 'Shares ' + what : 'Shares nothing') + (l.allowDownload ? ', downloads allowed' : '') + '.');
    return parts.map(NX.esc).join('<br>');
  }
  function show(l, isNew) {
    if (!l) { body.innerHTML = '<div class="lk-empty">Your link and QR code appear here.</div>'; renderList(); return; }
    var st = STATUS[l.status], on = l.status === 'active', svg = NX.qr.svg(l.url, { size: 148, margin: 0, label: 'QR code for ' + l.label }), pass = fresh[l.id];
    body.innerHTML = '<div class="lk-res' + (isNew && !reduce ? ' in' : '') + '" data-id="' + l.id + '">' +
      '<div class="lk-url">' + I('link', 16) + '<input id="lk-url" readonly value="' + NX.esc(l.url) + '" aria-label="Link" spellcheck="false"><button class="st" data-a="copy" type="button">Copy</button></div>' +
      '<div class="lk-qrw"><div class="lk-qr2' + (on ? '' : ' off') + '" id="lk-qr">' + svg + '</div>' +
      '<div class="lk-side"><span class="st ' + st[0] + '">' + (on ? '<i></i>' : '') + st[1] + '</span><p class="lk-facts">' + facts(l) + '</p>' +
      (pass ? '<div class="lk-pass"><span>Passcode</span><code id="lk-pass-v">' + NX.esc(pass) + '</code><button class="link-btn" data-a="cpass" type="button">Copy</button></div><p class="lk-tell">Tell them the passcode in a different message from the link.</p>' : '') +
      (on ? '<button class="btn ghost sm lk-print" data-a="print" type="button">' + I('printer', 14) + (l.withContacts ? 'Print emergency card' : 'Print QR card') + '</button>' : '') + '</div></div>' +
      '<div class="lk-who"><div class="lk-wh"><h3>Who opened it</h3><span class="lk-wc" id="lk-wc"></span></div><div id="lk-log" aria-live="polite"><p class="lk-nobody">Checking…</p></div></div>' +
      '<div class="lk-sw"><label class="switch"><input type="checkbox" id="lk-onoff" role="switch" aria-label="Link is on"' + (on ? ' checked' : ' disabled') + '><i></i></label><span id="lk-onoff-t">' + (on ? 'Link is on' : OFFTEXT[l.status]) + '</span></div></div>';
    NX.hydrateIcons(body); renderList(); loadLog(l);
  }
  function loadLog(l) {
    var id = l.id; A.get('/api/links/' + id + '/log').then(function (r) {
      if (selId !== id) return; var el = $('#lk-log'); if (!el) return;
      var rows = r.log.slice(0, 4);
      $('#lk-wc').textContent = l.maxViews ? l.views + ' of ' + l.maxViews + ' opens' : plural(l.views, 'open');
      el.innerHTML = rows.length ? rows.map(function (x) { return '<div class="lk-ev"><span class="when">' + NX.relTime(x.ts) + '</span><span>' + (EV[x.event] || x.event) + ' from ' + NX.esc(x.ua || 'a browser') + '.</span></div>'; }).join('') + (r.log.length > rows.length ? '<button class="link-btn lk-all" data-a="log" type="button">See all ' + r.log.length + '</button>' : '')
        : '<p class="lk-nobody">Nobody yet. You get a notification the moment someone opens it.</p>';
    }, function () { var el = $('#lk-log'); if (el) el.innerHTML = '<p class="lk-nobody">Could not load the activity.</p>'; });
  }
  function renderList() {
    var el = $('#lk-others'); if (el) el.remove(); if (links.length < 2) return;
    var h = '<div class="lk-others" id="lk-others"><h3>All links</h3><div class="lk-li-wrap">' + links.map(function (l) {
      var st = STATUS[l.status]; return '<button class="lk-li' + (l.id === selId ? ' on' : '') + '" data-pick="' + l.id + '" type="button" aria-pressed="' + (l.id === selId) + '"><span class="n">' + NX.esc(l.label) + '</span><span class="st ' + st[0] + '">' + st[1] + '</span><span class="o">' + (l.maxViews ? l.views + ' of ' + l.maxViews : plural(l.views, 'open')) + '</span></button>';
    }).join('') + '</div></div>';
    $('#lk-view').insertAdjacentHTML('beforeend', h);
  }

  /* wallet-size card: QR on one side, what it opens and how to use it */
  function printCard(l) {
    var svg = NX.qr.svg(l.url, { size: 220, label: 'QR code for ' + l.label });
    var old = $('#qr-print'); if (old) old.remove();
    var d = NX.h('<div id="qr-print"><div class="qrp-card"><div class="qrp-qr">' + svg + '</div><div><b>' + NX.esc(l.label) + '</b><p>Scan to view. View only.' + (l.locked ? ' Ask for the passcode.' : '') + '</p><small>' + NX.esc(hostless(l.url)) + '</small></div></div></div>');
    document.body.appendChild(d); var b = document.body; b.classList.add('print-qr');
    var done = function () { b.classList.remove('print-qr'); d.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done); window.print(); setTimeout(done, 2000);
  }
  var LEV = { open: ['eye', 'Opened'], denied: ['alert', 'Wrong passcode'], download: ['download', 'Downloaded a file'] };
  function activity(l) {
    var dlg = NX.dialog({ title: 'Who opened it', sub: NX.esc(l.label), body: '<div class="skel" style="height:16px"></div><div class="skel" style="height:16px;margin-top:12px;width:80%"></div>', size: 'md', actions: [{ label: 'Close', kind: 'primary' }] });
    A.get('/api/links/' + l.id + '/log').then(function (r) {
      dlg.body.innerHTML = r.log.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>When</th><th>What happened</th><th>From</th></tr></thead><tbody>' + r.log.map(function (x) {
        var e = LEV[x.event] || ['info', x.event];
        return '<tr><td>' + NX.relTime(x.ts) + '<div class="faint" style="font-size:12px">' + NX.fmtDate(x.ts) + ' ' + NX.fmtTime(x.ts) + '</div></td><td><span class="row gap-8">' + I(e[0], 15) + e[1] + '</span></td><td>' + NX.esc(x.ua || '') + '<div class="faint mono" style="font-size:12px">' + NX.esc(x.ip || '') + '</div></td></tr>';
      }).join('') + '</tbody></table></div><p class="faint" style="font-size:12.5px;margin-top:12px">Addresses are shortened to protect the visitor’s privacy.</p>' : '<div class="empty" style="padding:20px 0">' + I('eye-off', 30) + '<h4>Nobody has opened this link</h4><p>You will get a notification the moment someone does.</p></div>';
      NX.hydrateIcons(dlg.body);
    }, function (e) { dlg.body.innerHTML = '<p class="muted">' + NX.esc(e.message) + '</p>'; });
  }
  function current() { return links.filter(function (x) { return x.id === selId; })[0]; }

  $('#lk-view').addEventListener('click', function (e) {
    var p = e.target.closest('[data-pick]'); if (p) { selId = p.dataset.pick; show(current()); return; }
    var b = e.target.closest('[data-a]'); if (!b) return; var l = current(), a = b.dataset.a; if (!l) return;
    if (a === 'copy') copyText(l.url).then(function (ok) { if (ok) { NX.toast('Link copied'); b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); } else { $('#lk-url').select(); NX.toast('Select the link and copy it.', { type: 'info' }); } });
    else if (a === 'cpass') copyText(fresh[l.id]).then(function (ok) { NX.toast(ok ? 'Passcode copied' : 'Select the passcode and copy it.', { type: ok ? 'ok' : 'info' }); });
    else if (a === 'print') printCard(l);
    else if (a === 'log') activity(l);
  });
  body.addEventListener('focusin', function (e) { if (e.target.id === 'lk-url') e.target.select(); });
  body.addEventListener('change', function (e) {
    if (e.target.id !== 'lk-onoff' || e.target.checked) return; var l = current(), box = e.target; if (!l) return; box.checked = true;
    NX.confirm({ title: 'Turn off “' + NX.esc(l.label) + '”?', text: 'It stops working straight away, even for someone who is reading it now. You can make a new link later.', confirmLabel: 'Turn off link', danger: true }).then(function (ok) {
      if (!ok) return;
      A.del('/api/links/' + l.id).then(function (r) { links = links.map(function (x) { return x.id === l.id ? r.link : x; }); delete fresh[l.id]; show(r.link); NX.toast('Link turned off'); }, function (x) { NX.toast(NX.esc(x.message), { type: 'err' }); });
    });
  });

  function load() {
    return A.get('/api/links').then(function (r) {
      links = r.links; MAX_DOCS = (r.limits && r.limits.docs) || 12;
      if (!loaded) { loaded = true; buildForm(); }
      var cur = current() || links.filter(function (l) { return l.status === 'active'; })[0] || links[0]; selId = cur ? cur.id : null; show(cur);
    }, function (e) { make.innerHTML = NX.loadError.html({ cls: 'card', title: 'Could not load your links', text: e.message }); NX.loadError.wire(make, load); });
  }
  document.addEventListener('nx:link', function () { var id = selId; A.get('/api/links').then(function (r) { links = r.links; var cur = current(); if (cur) show(cur); else renderList(); }, function () {}); });
  load();
})();
