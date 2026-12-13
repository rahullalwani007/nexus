(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$;
  var st = { q: '', cat: 'all', sort: 'recent', view: NX.ls.get('nx.vaultView', 'grid') }, entered = false, enter = true;
  var fresh = {}; // ids added this session, for the "New" badge
  var maxMb = D.config().maxUploadMb || 15;
  $('#dz-sub').textContent = 'PDF, PNG, JPG, WebP or text, up to ' + maxMb + ' MB. NEXUS reads it, files it and links it.';

  function expBadge(d) {
    if (!d.expires) return '';
    var days = NX.daysUntil(d.expires);
    return '<span class="badge ' + NX.dueTone(days) + '">' + (days < 0 ? NX.dueText(days) : 'Expires ' + NX.dueText(days).replace(/^In /, 'in ')) + '</span>';
  }
  function forWho(d) { return d.holderName ? '<span class="badge muted" data-tip="This document belongs to ' + NX.esc(d.holderName) + '">For ' + NX.esc(String(d.holderName).split(/\s+/)[0]) + '</span>' : ''; }
  function how(d) { return forWho(d) + how0(d); }
  function how0(d) {
    if (d.sample) return '<span class="badge muted" data-tip="Sample record">Sample</span>';
    var ai = d.via === 'AI', you = d.via === 'you', tip = you ? 'You chose this type' : ai ? 'Suggested by the AI model, which saw a short excerpt with personal details hidden' : d.how === 'none' ? 'The built-in rules could not tell what this is' : 'Built-in rules read the name and text on this device';
    return '<span class="badge ' + (you ? 'ok' : ai ? 'ai' : 'muted') + '" data-tip="' + tip + '">' + I(ai ? 'sparkles' : 'check', 12) + NX.engine.howText(d) + '</span>';
  }
  /* how long is left, in the words a card uses; the bar fills as the date comes closer (empty at four months out) */
  function left(days) { return days < 0 ? 'Expired ' + (days === -1 ? 'yesterday' : -days + ' days ago') : days === 0 ? 'Expires today' : days === 1 ? '1 day left' : days < 366 ? days + ' days left' : (days / 365).toFixed(1).replace('.0', '') + ' yrs left'; }
  function fill(days) { return days < 0 ? 100 : Math.round(Math.max(4, Math.min(100, (1 - days / 120) * 100))); }
  function renews(d) { return d.cat === 'insurance' || /policy|subscription|membership|lease/i.test(d.label); }
  function meta(d) {
    if (d.expires) return (renews(d) ? 'Renews ' : 'Expires ') + NX.fmtDate(d.expires);
    var tail = String(d.number || '').replace(/[^A-Za-z0-9]/g, '').slice(-4);
    if (tail.length === 4) return 'No expiry, ends ' + tail;
    return d.issued ? 'Dated ' + NX.fmtDate(d.issued) : d.pages ? d.pages + (d.pages === 1 ? ' page' : ' pages') + ' read' : 'No expiry';
  }
  /* who can open it: small neutral initials (the people the sharing rules allow day to day), or "Only you" */
  function avs(d) {
    var key = 'doc:' + d.cat;
    var who = D.contacts().filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired' && NX.policy.perm(c.role, key, 'day') !== 'hidden'; });
    if (!who.length) return '<span class="dc-only">' + I('lock', 12) + 'Only you</span>';
    return '<span class="dc-av" role="img" aria-label="' + NX.esc(who.map(function (c) { return c.name; }).join(', ')) + ' can open this">' + who.slice(0, 3).map(function (c) { return '<span class="mi">' + NX.esc(NX.initials(c.name)) + '</span>'; }).join('') + (who.length > 3 ? '<span class="mi more">+' + (who.length - 3) + '</span>' : '') + '</span>';
  }
  function card(d, i) {
    var c = D.cat(d), days = d.expires ? NX.daysUntil(d.expires) : null, show = days !== null && days <= 120, bt = !show ? '' : days < 15 ? 'late' : days < 60 ? 'soon' : 'far', lt = !show ? '' : days < 0 ? 'late' : days < 60 ? 'soon' : 'far';
    return '<div class="doc-card cat-' + d.cat + '" data-id="' + NX.esc(d.id) + '" style="--i:' + Math.min(i || 0, 14) + '">' +
      '<button class="dc-main" type="button" aria-label="Open ' + NX.esc(d.label) + '"></button>' +
      '<span class="qa"><button type="button" data-qa="open" aria-label="Open ' + NX.esc(d.label) + '" data-tip="Open">' + I('eye', 14) + '</button><button type="button" data-qa="share" aria-label="Share ' + NX.esc(d.label) + ' with a link" data-tip="Share with a link">' + I('link', 14) + '</button><button type="button" data-qa="atlas" aria-label="Show ' + NX.esc(d.label) + ' in Atlas" data-tip="Show in Atlas">' + I('graph', 14) + '</button></span>' +
      '<span class="dc-top"><span class="dc-cat"><i class="dot"></i>' + c.label + '</span>' + (fresh[d.id] ? '<span class="dc-new">New</span>' : '') + '</span>' +
      '<b class="dc-title">' + NX.esc(d.label) + '</b><span class="dc-sub">' + NX.esc(meta(d)) + '</span>' +
      (show ? '<span class="dc-bar ' + bt + '"><i style="width:' + fill(days) + '%"></i></span>' : '') +
      '<span class="dc-foot">' + avs(d) + (show ? '<span class="dc-left ' + lt + '">' + left(days) + '</span>' : '') + '</span></div>';
  }
  function row(d, i) {
    var c = D.cat(d), days = d.expires ? NX.daysUntil(d.expires) : null;
    return '<button type="button" class="vrow cat-' + d.cat + '" data-id="' + NX.esc(d.id) + '" style="--i:' + Math.min(i, 14) + '"><span class="vr-name"><span class="vr-ic">' + I(c.icon, 17) + '</span><b>' + NX.esc(d.label) + '</b>' + (fresh[d.id] ? '<span class="dc-new">New</span>' : '') + '</span>' +
      '<span class="vr-cat"><i class="dot"></i>' + c.label + '</span><span class="vr-key">' + NX.esc(meta(d)) + (days !== null && days < 60 ? '<span class="st a"><i></i>' + (days < 0 ? 'Expired' : days === 1 ? '1 day' : days + ' days') + '</span>' : '') + '</span><span class="vr-who">' + avs(d) + '</span></button>';
  }
  function size(kb) { return kb > 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'; }
  function when(d) { return d.added ? +d.added : +d.issued; }

  function filtered() {
    var q = st.q.toLowerCase().trim();
    var list = D.docs().filter(function (d) {
      return (st.cat === 'all' || d.cat === st.cat) && (!q || (d.label + ' ' + (d.number || '') + ' ' + (d.kind || '') + ' ' + D.cat(d).label).toLowerCase().indexOf(q) > -1);
    });
    var s = st.sort;
    list.sort(function (a, b) {
      if (s === 'name') return a.label.localeCompare(b.label);
      if (s === 'expiry') return (a.expires ? +a.expires : 9e15) - (b.expires ? +b.expires : 9e15);
      return when(b) - when(a);
    });
    return list;
  }
  function renderChips() {
    var docs = D.docs(), counts = { all: docs.length };
    docs.forEach(function (d) { counts[d.cat] = (counts[d.cat] || 0) + 1; });
    var keys = ['all'].concat(Object.keys(D.CATS).filter(function (k) { return counts[k]; }));
    $('#chips').innerHTML = keys.map(function (k) {
      return '<button class="chip' + (k === 'all' ? '' : ' cat-' + k) + '" aria-pressed="' + (st.cat === k) + '" data-cat="' + k + '">' + (k === 'all' ? '' : '<i class="dot"></i>') + (k === 'all' ? 'All' : D.CATS[k].label) + '<span class="n">' + counts[k] + '</span></button>';
    }).join('');
  }
  function emptyVault() {
    return '<div class="card empty" style="padding:44px 20px">' + I('vault', 34) + '<h4>Your vault is empty</h4><p>Drop a passport, a policy or a bill anywhere on this page. Each file is read, filed and linked into your Atlas.</p>' +
      '<div class="row gap-8 wrap" style="justify-content:center;margin-top:14px"><button class="btn primary" type="button" data-empty="upload">' + I('upload', 18) + 'Choose a file</button><button class="btn ghost" type="button" data-empty="sample">' + I('sparkles', 18) + 'Explore with sample records</button></div></div>';
  }
  function renderDocs() {
    var list = filtered(), box = $('#docs'), none = !D.docs().length;
    $('.vault-bar').hidden = none; $('#v-grid').parentElement.hidden = none;
    if (none) { box.innerHTML = emptyVault(); NX.hydrateIcons(box); return; }
    if (!list.length) { box.innerHTML = '<div class="card empty">' + I('search', 30) + '<h4>No documents match</h4><p>Try a different word, or clear the category filter.</p></div>'; NX.hydrateIcons(box); return; }
    var run = enter; enter = false;
    if (st.view === 'grid') {
      box.innerHTML = '<div class="docs-grid' + (run ? ' enter' : '') + '">' + list.map(card).join('') + '</div>';
    } else {
      box.innerHTML = '<div class="vlist' + (run ? ' enter' : '') + '" role="group" aria-label="Documents"><div class="vh" aria-hidden="true"><span>Name</span><span>Category</span><span>Key detail</span><span>Who can open it</span></div>' + list.map(row).join('') + '</div>';
    }
    if (run) { var g = box.firstChild; setTimeout(function () { g.classList.remove('enter'); }, 1800); }
    NX.hydrateIcons(box);
  }
  function render() {
    renderChips(); renderDocs();
    var n = D.docs().length; $('#v-sub').textContent = n ? n + (n === 1 ? ' record' : ' records') + ', filed and linked automatically.' : 'Filed and linked automatically.';
    $('#v-grid').setAttribute('aria-pressed', st.view === 'grid'); $('#v-list').setAttribute('aria-pressed', st.view === 'list'); $('.vt').dataset.v = st.view;
  }

  /* ---------- edit details ---------- */
  function editDoc(d) {
    var cats = Object.keys(D.CATS), exp = d.expires ? new Date(d.expires) : null, iso = exp ? exp.getFullYear() + '-' + ('0' + (exp.getMonth() + 1)).slice(-2) + '-' + ('0' + exp.getDate()).slice(-2) : '';
    var body = '<div class="field"><label for="e-name">Name</label><input class="input" id="e-name" maxlength="80" value="' + NX.esc(d.label) + '"><span class="err">Give the document a name.</span></div>' +
      '<div class="field"><label for="e-cat">Category</label><select class="input" id="e-cat">' + cats.map(function (k) { return '<option value="' + k + '"' + (k === d.cat ? ' selected' : '') + '>' + D.CATS[k].label + '</option>'; }).join('') + '</select><span class="hint">Sharing rules follow the category.</span></div>' +
      '<div class="field"><label for="e-exp">Expiry date</label><input class="input" id="e-exp" type="date" value="' + iso + '"><span class="hint">Leave empty if it does not expire. NEXUS reminds you before this date.</span></div>';
    NX.dialog({
      title: 'Edit details', sub: NX.esc(d.label), body: body, size: 'sm',
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save changes', kind: 'primary', onClick: function (api, btn) {
        var name = $('#e-name', api.el); if (!name.value.trim()) { name.closest('.field').classList.add('invalid'); name.focus(); return false; }
        var patch = {}; if (name.value.trim() !== d.label) patch.label = name.value.trim();
        if ($('#e-cat', api.el).value !== d.cat) patch.cat = $('#e-cat', api.el).value;
        var ex = $('#e-exp', api.el).value; if (ex !== iso) patch.expires = ex || null;
        if (!Object.keys(patch).length) return;
        NX.busy(btn, 'Saving…', function () { return NX.api.patch('/api/docs/' + encodeURIComponent(d.id), patch); }).then(function (snap) { D.apply(snap); api.close(); NX.toast('Changes saved'); render(); }, function () {});
        return false;
      } }]
    });
  }

  /* ---------- open a record: the viewer (pages, text, details) ---------- */
  function openDoc(id, from) {
    var d = D.docs().filter(function (x) { return x.id === id; })[0];
    if (!d) { NX.toast('That document is no longer in your Vault.', { type: 'info' }); return; }
    var c = D.cat(d), key = 'doc:' + d.cat, links = D.neighbors(d.id).filter(function (n) { return n.id !== 'me'; }), roles = ['family', 'doctor', 'representative', 'emergency'], can = NX.viewer.can(d);
    var perm = function (r, m) { var p = NX.policy.perm(r, key, m); return '<span class="perm ' + p + '">' + p.charAt(0).toUpperCase() + p.slice(1) + '</span>'; };
    var body = '<div class="drawer-hero"><div><div class="row gap-8 wrap" style="margin-bottom:8px"><span class="badge brand">' + c.label + '</span>' + expBadge(d) + (d.sample ? '<span class="badge muted">Sample</span>' : '') + '</div><div class="muted" style="font-size:14px">' + (d.uploaded ? 'Added ' + NX.relTime(when(d)) + ' and linked into your graph' : d.sample ? 'Sample record. The pages are drawn by NEXUS so you can see how a document looks here; no real file is stored.' : 'Filed and classified by NEXUS') + '</div></div></div>' +
      '<div class="drawer-sec" style="border-top:0;padding-top:0"><h4>Details</h4><dl class="kv"><dt>Category</dt><dd>' + c.label + ' ' + how(d) + '</dd><dt>Number</dt><dd class="mono">' + NX.esc(d.number || 'None') + '</dd><dt>Issued</dt><dd>' + NX.fmtDate(d.issued) + '</dd><dt>Expires</dt><dd>' + (d.expires ? NX.fmtDate(d.expires) : 'Does not expire') + '</dd><dt>Pages</dt><dd>' + d.pages + '</dd><dt>Size</dt><dd>' + size(d.kb) + '</dd><dt>Source</dt><dd>' + NX.esc(d.uploaded ? 'Uploaded ' + NX.fmtDate(when(d)) : d.source) + '</dd></dl></div>' +
      '<div class="drawer-sec"><h4>Linked in your graph</h4><div class="row wrap gap-8">' + (links.length ? links.map(function (l) { return NX.chip(l.id); }).join('') : '<span class="muted">Not linked to anything yet.</span>') + '</div><a class="btn sm ghost" style="margin-top:14px" href="graph.html?focus=' + encodeURIComponent(d.id) + '">' + I('graph', 16) + 'Show in graph</a></div>' +
      '<div class="drawer-sec"><h4>Who can see this</h4><table class="perm-table"><thead><tr><th>Role</th><th>Day to day</th><th>In an emergency</th></tr></thead><tbody>' + roles.map(function (r) { return '<tr><td>' + D.ROLES[r].label + '</td><td>' + perm(r, 'day') + '</td><td>' + perm(r, 'emergency') + '</td></tr>'; }).join('') + '</tbody></table><p class="faint" style="font-size:12.5px;margin-top:10px">Set in Sharing rules. The AI proposes what is relevant; these rules decide what is shown.</p></div>';
    var acts = [
      { label: I('trash', 16) + 'Delete', kind: 'danger', onClick: function (api) {
        NX.confirm({ title: 'Delete “' + NX.esc(d.label) + '”?', text: 'The file and the deadlines created from it are removed. This is recorded in your audit log and cannot be undone.', confirmLabel: 'Delete document', danger: true }).then(function (ok) {
          if (!ok) return;
          NX.api.del('/api/docs/' + encodeURIComponent(d.id)).then(function (snap) { D.apply(snap); api.close(); NX.toast('Document deleted'); render(); }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
        }); return false;
      } },
      { label: I('edit', 16) + 'Edit details', kind: 'primary', onClick: function (api) { api.close(); setTimeout(function () { editDoc(d); }, 200); return false; } }
    ];
    /* the three facts under the page: when it runs out, who can open it, and the deadline NEXUS made from it */
    var days = d.expires ? NX.daysUntil(d.expires) : null, rows = [];
    if (days !== null) rows.push({ k: renews(d) ? 'Renews' : 'Expires', v: NX.fmtDate(d.expires), n: left(days) });
    else rows.push({ k: d.number ? 'Reference' : 'Pages', v: d.number || String(d.pages || 1), n: d.issued ? 'Dated ' + NX.fmtDate(d.issued) : '' });
    var who = D.contacts().filter(function (x) { return x.status !== 'revoked' && x.status !== 'expired' && NX.policy.perm(x.role, key, 'day') !== 'hidden'; }), rl = {};
    who.forEach(function (x) { rl[x.role] = true; });
    var rk = Object.keys(rl);
    rows.push(who.length ? { k: 'Who can open it', v: who.slice(0, 2).map(function (x) { return x.name; }).join(', ') + (who.length > 2 ? ' +' + (who.length - 2) : ''), n: rk.length === 1 && D.ROLES[rk[0]] ? D.ROLES[rk[0]].label : who.length + ' people' } : { k: 'Who can open it', v: 'Only you', n: 'Private' });
    var dl = links.map(function (l) { return D.node(l.id); }).filter(function (n) { return n && n.type === 'deadline'; })[0];
    if (dl) rows.push({ k: 'Deadline', v: dl.label, n: 'Added to calendar' });
    var v = NX.viewer.open({ base: '/api/docs/' + encodeURIComponent(d.id), title: d.label, sub: 'Added ' + NX.fmtDate(when(d)), cat: d.cat, icon: c.icon, pill: c.label, rows: rows, details: body, actions: acts, page: from && from.page, find: from && from.find });
    NX.hydrateIcons(v.el);
    var rowsEl = v.el.querySelector('.vd-rows');
    if (NX.aiExplain && rowsEl) { var ax = document.createElement('div'); ax.className = 'vd-ai'; rowsEl.after(ax); NX.aiExplain.mount(ax, { kind: 'doc', id: d.id, label: 'Explain this document' }); }
  }

  /* ---------- upload: Scan, Review and edit, Approve (the file is only filed when it is approved) ---------- */
  var hold = false;
  function rects() { var m = {}; Array.prototype.forEach.call($('#docs').querySelectorAll('[data-id]'), function (e) { var r = e.getBoundingClientRect(); m[e.dataset.id] = { x: r.left, y: r.top }; }); return m; }
  /* the new record arrives and the others slide to their new places (a short slide, not a re-draw) */
  function filed(snap, info) {
    var d = snap.doc, before = rects(), why = snap.after - snap.before;
    fresh[d.id] = true; hold = true;
    if (st.cat !== 'all' && st.cat !== d.cat) st.cat = 'all';
    D.apply(snap); enter = false; render();
    var el = $('#docs').querySelector('[data-id="' + d.id + '"]');
    if (el) { el.classList.add('is-new'); if (info && info.last) el.scrollIntoView({ block: 'nearest', behavior: NX.reducedMotion() ? 'auto' : 'smooth' }); }
    if (!NX.reducedMotion()) Array.prototype.forEach.call($('#docs').querySelectorAll('[data-id]'), function (e) {
      var o = before[e.dataset.id]; if (!o || e === el) return; var r = e.getBoundingClientRect(), dx = o.x - r.left, dy = o.y - r.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) e.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 750, easing: 'cubic-bezier(.3333,0,.6667,1)' });
    });
    setTimeout(function () { hold = false; }, 150);
    NX.toast('<b>' + NX.esc(d.label) + '</b> saved' + (why > 0 ? '. Score ' + snap.before + ' to ' + snap.after + '.' : ' to your vault.'), { icon: why > 0 ? 'sparkles' : 'check-circle', duration: 3700 });
  }
  function review(files) { NX.review.open({ files: files, onDone: filed, onOpen: function (id) { openDoc(id); } }); }
  var fin = $('#file-in'), dz = $('#dropzone');
  $('#browse-btn').addEventListener('click', function () { review(); });
  fin.addEventListener('click', function (e) { e.stopPropagation(); });
  fin.addEventListener('change', function () { var f = Array.prototype.slice.call(fin.files); fin.value = ''; if (f.length) review(f); });
  /* files can be dropped anywhere on the page: a veil appears while they are over it */
  function hasFiles(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') > -1); }
  window.addEventListener('dragenter', function (e) { if (hasFiles(e) && !document.querySelector('dialog.up')) { e.preventDefault(); dz.classList.add('over'); } });
  window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  dz.addEventListener('dragleave', function (e) { if (e.target === dz) dz.classList.remove('over'); });
  window.addEventListener('drop', function (e) { if (!hasFiles(e)) return; e.preventDefault(); dz.classList.remove('over'); if (e.target.closest && e.target.closest('dialog.up')) return; review(Array.prototype.slice.call(e.dataTransfer.files)); });

  /* ---------- events ---------- */
  $('#v-grid').addEventListener('click', function () { if (st.view === 'grid') return; st.view = 'grid'; enter = true; NX.ls.set('nx.vaultView', 'grid'); render(); });
  $('#v-list').addEventListener('click', function () { if (st.view === 'list') return; st.view = 'list'; enter = true; NX.ls.set('nx.vaultView', 'list'); render(); });
  $('#chips').addEventListener('click', function (e) { var b = e.target.closest('[data-cat]'); if (b && b.dataset.cat !== st.cat) { st.cat = b.dataset.cat; enter = true; render(); } });
  $('#docs').addEventListener('click', function (e) {
    var em = e.target.closest('[data-empty]');
    if (em) { if (em.dataset.empty === 'upload') review(); else NX.busy(em, 'Adding…', function () { return D.addSample(); }).then(function () { NX.toast('Sample records added. Remove them any time from the dashboard.'); }); return; }
    var qa = e.target.closest('[data-qa]'), card = e.target.closest('[data-id]');
    if (qa && card) { var id = card.dataset.id; if (qa.dataset.qa === 'open') openDoc(id); else if (qa.dataset.qa === 'share') NX.go('app/links.html?new=1&doc=' + encodeURIComponent(id)); else NX.go('app/graph.html?focus=' + encodeURIComponent(id)); return; }
    if (card) openDoc(card.dataset.id);
  });
  /* the card edge catches the light where the pointer is */
  $('#docs').addEventListener('pointermove', function (e) { var c = e.target.closest('.doc-card'); if (!c) return; var r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px'); c.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px'); });
  var rt = 0; document.addEventListener('nx:state', function (e) { if (hold || (e.detail && (e.detail.key === 'notifications' || e.detail.key === 'drill'))) return; clearTimeout(rt); rt = setTimeout(render, 60); });

  render();
  NX.hooks = NX.hooks || {}; NX.hooks.openCite = function (id, page, hl) { if (!D.docs().some(function (x) { return x.id === id; })) return false; openDoc(id, { page: page, find: hl }); return true; }; /* a page reference in an answer opens the viewer here, on that page */
  var qs = new URLSearchParams(location.search);
  if (qs.get('open')) openDoc(qs.get('open'), { page: Math.max(0, parseInt(qs.get('page'), 10) || 0), find: qs.get('hl') || '' });
  if (qs.get('upload')) { var ub = $('#browse-btn'); ub.classList.add('flash'); setTimeout(function () { ub.classList.remove('flash'); }, 2400); }
})();
