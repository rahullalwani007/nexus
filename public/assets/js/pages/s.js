/* A shared link, as the person who received it sees it: a passcode gate, then the documents, view only. No account needed. */
(function () {
  var NX = window.NX, I = NX.icon, A = NX.api, root = document.getElementById('pub-root');
  var token = location.pathname.replace(/\/$/, '').split('/').pop(), api = '/api/public/links/' + encodeURIComponent(token);
  NX.hydrateIcons(document.body);
  var pass = '';

  function card(html, cls) { root.innerHTML = '<div class="pub-card ' + (cls || '') + '">' + html + '</div>'; NX.hydrateIcons(root); }
  function stateCard(icon, tone, title, text) { card('<div class="pub-state ' + tone + '"><span class="tile-ic lg">' + I(icon, 26) + '</span><h1>' + title + '</h1><p>' + text + '</p></div>'); }
  function untilText(ts) { if (!ts) return 'No expiry'; var d = Math.round((ts - Date.now()) / 60000); if (d < 1) return 'Expires in under a minute'; if (d < 90) return 'Expires in ' + d + ' minutes'; var h = Math.round(d / 60); return h < 48 ? 'Expires in ' + h + ' hours' : 'Expires in ' + Math.round(h / 24) + ' days'; }

  function fail(e) {
    var d = (e && e.data) || {};
    if (e && e.status === 410) return stateCard(d.state === 'revoked' ? 'lock' : 'clock', 'warn', d.state === 'expired' ? 'This link has expired' : d.state === 'used' ? 'This link has been used' : 'This link was turned off', NX.esc(e.message) + (d.ownerName ? ' Ask ' + NX.esc(d.ownerName) + ' for a new one.' : ' Ask the person who sent it for a new one.'));
    if (e && e.status === 404) return stateCard('file-x', 'err', 'This link does not work', 'We could not find it. Check that you copied the whole address, including the end.');
    stateCard('alert-circle', 'err', 'Something went wrong', NX.esc((e && e.message) || 'Try again in a moment.'));
  }

  function gate(m) {
    if (m.kind === 'crisis') return crisisGate(m);
    card('<div class="pub-head"><span class="tile-ic lg">' + I(m.locked ? 'lock' : 'shield-check', 26) + '</span><div><h1>' + NX.esc(m.ownerName) + ' shared “' + NX.esc(m.label) + '” with you</h1><p class="muted">View only. ' + untilText(m.expires) + (m.viewsLeft != null ? '. ' + (m.viewsLeft === 1 ? 'It can be opened once more' : 'It can be opened ' + m.viewsLeft + ' more times') : '') + '.</p></div></div>' +
      '<form class="pub-gate" id="gate" novalidate>' + (m.locked ? '<div class="field"><label for="pc">Passcode</label><div class="input-wrap"><i data-i="key" data-s="18"></i><input class="input" id="pc" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="The passcode you were given" required></div><span class="err" id="pc-err">Enter the passcode.</span></div>' : '') +
      '<button class="btn primary lg block" type="submit" id="go">' + I('eye', 18) + (m.locked ? 'Unlock and view' : 'View documents') + '</button><p class="faint" style="font-size:13px;margin-top:12px;text-align:center">Opening this link is recorded for ' + NX.esc(m.ownerName.split(' ')[0]) + '.</p></form>');
    var f = document.getElementById('gate'), pc = document.getElementById('pc'); if (pc) pc.focus();
    f.addEventListener('submit', function (e) {
      e.preventDefault(); var err = document.getElementById('pc-err');
      if (pc && !pc.value) { pc.closest('.field').classList.add('invalid'); err.textContent = 'Enter the passcode.'; pc.focus(); return; }
      pass = pc ? pc.value : '';
      NX.busy(document.getElementById('go'), 'Opening…', function () { return A.post(api + '/open', { passcode: pass }, { quiet: true }); }).then(show, function (x) {
        if (x.status === 403 && pc) { pc.closest('.field').classList.add('invalid'); err.textContent = x.message; pc.select(); return; }
        if (x.status === 429) { NX.toast(NX.esc(x.message), { type: 'warn' }); return; }
        fail(x);
      });
    });
  }

  /* a Crisis Link: someone is helping the owner. A passcode, then the emergency card: who this is, what matters medically, who to call. */
  function crisisGate(m) {
    var first = NX.esc(String(m.ownerName).split(' ')[0]);
    card('<div class="pub-head"><span class="tile-ic lg">' + I('siren', 26) + '</span><div><h1>' + NX.esc(m.ownerName) + '’s emergency card</h1><p class="muted">View only. ' + untilText(m.expires) + (m.viewsLeft != null ? '. ' + (m.viewsLeft === 1 ? 'It can be opened once more' : 'It can be opened ' + m.viewsLeft + ' more times') : '') + '.</p></div></div>' +
      '<form class="pub-gate" id="gate" novalidate><div class="field"><label for="pc">Passcode</label><div class="input-wrap"><i data-i="key" data-s="18"></i><input class="input code-input" id="pc" type="text" inputmode="numeric" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="7" placeholder="6 digits" required></div><span class="err" id="pc-err"></span><span class="hint">' + first + ' or someone with ' + first + ' gave you this passcode, usually by phone.</span></div>' +
      '<button class="btn primary lg block" type="submit" id="go">' + I('eye', 18) + 'Open the card</button><p class="faint" style="font-size:13px;margin-top:12px;text-align:center">Opening this page is recorded for ' + first + '.</p></form>');
    var f = document.getElementById('gate'), pc = document.getElementById('pc'); if (pc) pc.focus();
    f.addEventListener('submit', function (e) {
      e.preventDefault(); var err = document.getElementById('pc-err'), v = pc.value.replace(/\s+/g, '');
      if (!v) { pc.closest('.field').classList.add('invalid'); err.textContent = 'Enter the passcode.'; pc.focus(); return; }
      pass = v;
      NX.busy(document.getElementById('go'), 'Opening…', function () { return A.post(api + '/open', { passcode: pass }, { quiet: true }); }).then(crisisShow, function (x) {
        if (x.status === 403) { pc.closest('.field').classList.add('invalid'); err.textContent = x.message; pc.select(); return; }
        if (x.status === 429) { NX.toast(NX.esc(x.message), { type: 'warn' }); return; }
        fail(x);
      });
    });
  }
  function crisisShow(d) {
    var c = d.card || {}, esc = NX.esc, row = function (k, v) { return v ? '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>' : ''; };
    var born = c.dob && !isNaN(new Date(c.dob + 'T00:00:00')) ? 'Born ' + NX.fmtDate(new Date(c.dob + 'T00:00:00')) : '';
    function person(p, tag) {
      if (!p) return ''; var tel = String(p.phone || '').replace(/[^\d+]/g, '');
      return '<div class="pub-person">' + NX.avatar(p.name, 40) + '<div class="grow"><b>' + esc(p.name) + '</b><span class="muted">' + esc(tag + (p.relation ? ' · ' + p.relation : '')) + '</span></div>' + (/^\+?\d{6,}$/.test(tel) ? '<a class="btn sm primary" href="tel:' + tel + '">' + I('phone', 15) + esc(p.phone) + '</a>' : '<span class="muted" style="font-size:13px">No number on file</span>') + '</div>';
    }
    card('<div class="pub-head"><span class="tile-ic lg">' + I('siren', 26) + '</span><div><h1>' + esc(c.name || d.ownerName) + '’s emergency card</h1><p class="muted">View only · ' + untilText(d.expires) + (d.viewsLeft != null ? ' · ' + d.viewsLeft + (d.viewsLeft === 1 ? ' open' : ' opens') + ' left' : '') + '</p></div></div>' +
      '<div class="cd-card cd-pub"><div class="cd-top"><span class="cd-brand">' + NX.logo(22) + '<b>NEXUS</b></span><span class="cd-pill"><i></i>Emergency card</span></div><div class="cd-name">' + esc(c.name || d.ownerName) + '</div><div class="cd-born">' + esc(born) + '</div>' +
      '<dl class="cd-grid cd-wide">' + row('Blood group', c.blood || 'Not on file') + row('Allergies', c.allergies || 'Not on file') + row('Regular medication', c.meds) + row('Health cover', String(c.cover || '').split(' · ')[0]) + row('Primary doctor', c.doctor) + row('Phone', c.phone) + row('Good to know', c.note) + '</dl></div>' +
      '<section class="pub-people"><h2>' + I('phone', 18) + 'Call first</h2><div class="pub-ppl">' + (person(c.first, 'First') + person(c.then, 'Then') || '<p class="muted" style="margin:0">No emergency contacts are on file.</p>') + '</div></section>' +
      '<p class="faint" style="font-size:13px;margin-top:18px">This page carries no document numbers. It stops working ' + (d.expires ? untilText(d.expires).toLowerCase().replace('expires ', '') : 'when the owner turns it off') + '.</p>', 'wide');
  }

  var data = null;
  function show(d) {
    data = d; var docs = d.docs || [];
    var dl = d.allowDownload;
    var cards = docs.map(function (x) {
      return '<button class="doc-card cat-' + x.cat + '" data-id="' + NX.esc(x.id) + '" aria-label="Open ' + NX.esc(x.label) + '"><span class="dc-top"><span class="dc-cat"><i class="dot"></i>' + NX.esc(x.catLabel) + '</span></span><b class="dc-title">' + NX.esc(x.label) + '</b><span class="dc-sub">' + (x.expires ? 'Valid until ' + NX.fmtDate(x.expires) : x.number ? NX.esc(x.number) : 'View only') + '</span><span class="dc-foot"><span class="dc-only">' + I('eye', 12) + 'View only</span></span></button>';
    }).join('');
    var people = d.contacts && d.contacts.length ? '<section class="pub-people"><h2>' + I('phone', 18) + 'Emergency contacts</h2><div class="pub-ppl">' + d.contacts.map(function (c) {
      var tel = String(c.phone || '').replace(/[^\d+]/g, '');
      return '<div class="pub-person">' + NX.avatar(c.name, 40) + '<div class="grow"><b>' + NX.esc(c.name) + '</b><span class="muted">' + NX.esc(c.relation || '') + '</span></div>' + (/^\+?\d{6,}$/.test(tel) ? '<a class="btn sm soft" href="tel:' + tel + '">' + I('phone', 15) + NX.esc(c.phone) + '</a>' : '<span class="mono">' + NX.esc(c.phone) + '</span>') + '</div>';
    }).join('') + '</div></section>' : '';
    card('<div class="pub-head"><span class="tile-ic lg">' + I('shield-check', 26) + '</span><div><h1>' + NX.esc(d.ownerName) + ' shared “' + NX.esc(d.label) + '”</h1><p class="muted">' + (docs.length ? docs.length + (docs.length === 1 ? ' document' : ' documents') : 'Contact details') + ' · view only' + (dl ? ' · download allowed' : '') + ' · ' + untilText(d.expires) + '</p></div></div>' +
      (d.note ? '<div class="note info" style="margin-bottom:18px">' + I('info', 17) + '<span>' + NX.esc(d.note) + '</span></div>' : '') + people + (docs.length ? '<div class="docs-grid pub-grid">' + cards + '</div>' : ''), 'wide');
    if (docs.length === 1) setTimeout(function () { openDoc(docs[0].id); }, 120);
  }
  function openDoc(id) {
    var x = data.docs.filter(function (d) { return d.id === id; })[0]; if (!x) return;
    var rows = [['Type', x.catLabel], ['Reference', x.number], ['Issued', x.issued ? NX.fmtDate(x.issued) : null], ['Valid until', x.expires ? NX.fmtDate(x.expires) : null]].filter(function (r) { return r[1]; });
    var base = api + '/docs/' + encodeURIComponent(id);
    var v = NX.viewer.open({ base: base, title: x.label, sub: 'Shared by ' + NX.esc(data.ownerName), cat: x.cat, icon: 'file', pill: x.catLabel, rows: rows.map(function (r) { return { k: r[0], v: r[1], n: '' }; }).slice(0, 3), noEmbed: true, noSave: !data.allowDownload, downloadUrl: data.allowDownload && x.original ? base + '/file' : null,
      details: '<dl class="kv" style="grid-template-columns:130px 1fr">' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + NX.esc(r[1]) + '</dd>'; }).join('') + '</dl><div class="note info" style="margin-top:16px">' + I('eye', 17) + '<span>View only. Opening this link was recorded for ' + NX.esc(data.ownerName.split(' ')[0]) + '.</span></div>',
      viewerNote: I('lock', 14) + 'View only · ' + untilText(data.expires) });
    NX.hydrateIcons(v.el);
  }
  root.addEventListener('click', function (e) { var b = e.target.closest('.doc-card[data-id]'); if (b) openDoc(b.dataset.id); });
  /* the reading session lasts a while; when it ends, ask again rather than showing broken pages */
  document.addEventListener('error', function () { /* images retry through the viewer's own message */ }, true);

  A.get(api, { quiet: true }).then(gate, fail);
})();
