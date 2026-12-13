/* NEXUS — shared app actions: real document ingestion, score explainer, audit wording, node chips. */
(function () {
  var NX = window.NX, I = NX.icon, D = NX.data;

  /* ---------- node chip (shape + colour, so type is never colour-only) ---------- */
  NX.chip = function (id, o) {
    var n = D.node(id) || (o && o.node); if (!n) return '';
    var t = D.TYPES[n.type];
    var href = (o && o.href === false) ? '' : ' href="' + (n.type === 'document' ? 'vault.html?open=' + n.id : 'graph.html?focus=' + n.id) + '"';
    return '<a class="node-chip"' + href + '><i class="' + t.shape + '" style="--c:' + t.color + '"></i>' + NX.esc(n.label) + '</a>';
  };

  /* ---------- how the continuity score is computed ---------- */
  NX.explainScore = function () {
    var s = NX.score();
    var rows = s.cats.map(function (c) {
      return '<tr><td><span class="row gap-8">' + I(c.icon, 17) + '<b>' + c.label + '</b></span></td><td class="tnum">' + c.weight + '</td><td class="tnum">' + c.done + ' of ' + c.total + '</td><td>' +
        (c.complete ? '<span class="badge ok">' + I('check', 13) + '+' + c.weight + '</span>' : c.done ? '<span class="badge info">+' + c.earned + ' of ' + c.weight + '</span>' : '<span class="badge warn">Gap · 0</span>') + '</td></tr>';
    }).join('');
    var dlg = NX.dialog({
      title: 'How your score is calculated', sub: 'A published formula, not an AI estimate. The same records always give the same score.', size: 'md',
      body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Category</th><th>Weight</th><th>Items</th><th>Points</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<div class="formula mono">score = round(Σ weight × items on file ÷ items expected) = <b>' + s.score + '</b></div>' +
        '<p class="muted" style="font-size:14px;margin-top:12px">Every record you add earns its share of its category. Add the missing items and the score rises on the spot.</p>' + (NX.aiExplain ? '<div id="ax-score"></div>' : ''),
      actions: [{ label: 'Close', kind: 'primary' }], onClose: function () { if (axCard) axCard.destroy(); }
    });
    var axCard = null, axHost = dlg && dlg.el && dlg.el.querySelector('#ax-score'); if (axHost) axCard = NX.aiExplain.mount(axHost, { kind: 'score', label: 'Explain my score' });
  };

  /* ---------- real ingestion: upload, read, classify, link. Shows what the server actually did. ---------- */
  var READ = { 'PDF text': 'Read the text inside the PDF (native extraction)', 'OCR (Tesseract)': 'Read the scan with local OCR (Tesseract)', 'plain text': 'Read the text file', none: 'No readable text (manual review required), so the file name was used' };
  function step(ul, html, state) { var li = NX.h('<li class="' + (state || 'done') + '">' + (state === 'doing' ? '<span class="spin"></span>' : I(state === 'bad' ? 'alert' : 'check', 14)) + html + '</li>'); ul.appendChild(li); return li; }
  function setLi(li, html, state) { li.className = state || 'done'; li.innerHTML = (state === 'doing' ? '<span class="spin"></span>' : I(state === 'bad' ? 'alert' : 'check', 14)) + html; }

  /* ---------- the upload moment: what it is, where it landed in the graph, what it did to the score ---------- */
  var SVGNS = 'http://www.w3.org/2000/svg';
  function shape(t, x, y, r) {
    var f = 'fill="' + t.color + '"', pts = function (a) { return a.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '); };
    if (t.shape === 'square') return '<rect x="' + (x - r) + '" y="' + (y - r) + '" width="' + 2 * r + '" height="' + 2 * r + '" rx="4" ' + f + '/>';
    if (t.shape === 'diamond') return '<polygon points="' + pts([[x, y - r * 1.3], [x + r * 1.3, y], [x, y + r * 1.3], [x - r * 1.3, y]]) + '" ' + f + '/>';
    if (t.shape === 'triangle') return '<polygon points="' + pts([[x, y - r * 1.25], [x + r * 1.15, y + r * .95], [x - r * 1.15, y + r * .95]]) + '" ' + f + '/>';
    if (t.shape === 'hexagon') { var h = []; for (var i = 0; i < 6; i++) { var an = Math.PI / 3 * i - Math.PI / 2; h.push([x + Math.cos(an) * r * 1.15, y + Math.sin(an) * r * 1.15]); } return '<polygon points="' + pts(h) + '" ' + f + '/>'; }
    if (t.shape === 'ring') return '<circle cx="' + x + '" cy="' + y + '" r="' + (r - 1.5) + '" fill="none" stroke="' + t.color + '" stroke-width="3.5"/>';
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" ' + f + '/>';
  }
  function short(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  /* a small picture: the document at the bottom, what it is now connected to above it. Edges draw in, then the nodes pop. */
  function mapSvg(doc, snap) {
    var added = {}; (snap.added || []).forEach(function (i) { added[i] = 1; });
    var nb = D.neighbors(doc.id).map(function (n) { return D.node(n.id); }).filter(Boolean);
    var seenL = {}; nb = nb.filter(function (n) { var k = n.type + '|' + n.label; return seenL[k] ? false : (seenL[k] = 1); });
    function lab(n) { return n.type === 'deadline' && n.date ? 'Due ' + NX.fmtDate(n.date).replace(/\s\d{4}$/, '') : short(n.label, 14); }
    nb.sort(function (a, b) { return (added[b.id] ? 2 : 0) + (b.id === 'me' ? 1 : 0) - (added[a.id] ? 2 : 0) - (a.id === 'me' ? 1 : 0); });
    nb = nb.slice(0, 4); if (!nb.length) return '';
    var W = 480, cx = W / 2, gap = Math.min(112, (W - 60) / Math.max(1, nb.length)), yTop = 40, yDoc = 104, out = '<svg class="ing-svg" viewBox="0 0 ' + W + ' 150" role="img" aria-label="' + NX.esc(doc.label) + ' is now connected to ' + nb.map(function (n) { return NX.esc(n.label); }).join(', ') + '">';
    var xs = nb.map(function (n, i) { return cx + (i - (nb.length - 1) / 2) * gap; }), mid = (yTop + yDoc) / 2;
    xs.forEach(function (x, i) { out += '<path class="ing-e" pathLength="1" style="--i:' + i + '" d="M' + cx + ' ' + (yDoc - 14) + ' C' + cx + ' ' + mid + ' ' + x + ' ' + mid + ' ' + x + ' ' + (yTop + 12) + '"/>'; });
    nb.forEach(function (n, i) {
      var t = D.TYPES[n.type] || D.TYPES.document;
      out += '<g class="ing-n' + (added[n.id] ? ' new' : '') + '" style="--i:' + i + '"><title>' + NX.esc(n.label) + '</title>' + (added[n.id] ? '<circle class="ing-pulse" cx="' + xs[i] + '" cy="' + yTop + '" r="11"/>' : '') + shape(t, xs[i], yTop, 9) + '<text x="' + xs[i] + '" y="' + (yTop - 17) + '" text-anchor="middle">' + NX.esc(lab(n)) + '</text></g>';
    });
    out += '<g class="ing-n doc"><title>' + NX.esc(doc.label) + '</title><circle class="ing-pulse" cx="' + cx + '" cy="' + yDoc + '" r="14"/>' + shape(D.TYPES.document, cx, yDoc, 12) + '<text x="' + cx + '" y="' + (yDoc + 32) + '" text-anchor="middle" class="b">' + NX.esc(short(doc.label, 26)) + '</text></g></svg>';
    return out;
  }
  function kindOptions(current) {
    var groups = {}, order = [];
    E_.KINDS_FOR_AI.forEach(function (k) { var r = k === 'Unsorted document' ? { cat: 'other' } : E_.ruleForKind(k), lab = (D.CATS[r.cat] || D.CATS.other).label; if (!groups[lab]) { groups[lab] = []; order.push(lab); } groups[lab].push(k); });
    return order.map(function (g) { return '<optgroup label="' + NX.esc(g) + '">' + groups[g].map(function (k) { return '<option' + (k === current ? ' selected' : '') + '>' + NX.esc(k) + '</option>'; }).join('') + '</optgroup>'; }).join('');
  }
  var E_ = NX.engine;
  function landing(box, snap, ing) {
    var doc = snap.doc, c = D.CATS[doc.cat] || D.CATS.other, res = box.querySelector('.ing-found'), fresh = !res, gain = snap.after - snap.before;
    if (!res) { res = document.createElement('div'); res.className = 'ing-found'; box.appendChild(res); }
    var by = doc.via === 'you' ? '<span class="badge ok">' + I('check', 12) + 'Filed by you</span>' : ing && ing.classifier === 'AI' ? '<span class="badge ai" data-tip="' + NX.esc(ing.model || 'AI model') + '">' + I('sparkles', 12) + NX.esc(NX.engine.howText(doc)) + '</span>' : '<span class="badge muted" data-tip="Built-in rules read the name and text">' + I('check', 12) + NX.esc(NX.engine.howText(doc)) + '</span>';
    var facts = [c.label, doc.expires ? 'expires ' + NX.fmtDate(doc.expires) : 'no expiry date found'];
    res.innerHTML =
      '<div class="ing-detect"><span class="tile-ic brand ing-ic">' + I(c.icon, 20) + '</span><div class="grow"><div class="ing-kind">Looks like <b>' + NX.esc(doc.kind || 'a document') + '</b></div><div class="faint" style="font-size:13px">' + NX.esc(facts.join(' · ')) + '</div></div>' + by + '</div>' +
      '<div class="ing-map">' + mapSvg(doc, snap) + '</div>' +
      '<div class="ing-foot"><div class="ing-score">' + (gain > 0 ? '<span class="faint">Score</span> <b class="tnum">' + snap.before + '</b> <span class="faint">→</span> <b class="tnum ing-after">' + snap.before + '</b> <span class="badge ok">+' + gain + '</span>' : '<span class="faint">Score stays at</span> <b class="tnum">' + snap.after + '</b><span class="faint"> · it is filed and linked</span>') + '</div>' +
      '<div class="row gap-8 wrap"><button class="btn sm ghost" type="button" data-ing="log">What NEXUS did</button><button class="btn sm ghost" type="button" data-ing="change">Not right? Change</button><a class="btn sm" href="vault.html?open=' + NX.esc(doc.id) + '">Open</a></div></div>' +
      '<div class="ing-change" hidden><select aria-label="What kind of document is this?">' + kindOptions(doc.kind) + '</select><button class="btn sm primary" type="button" data-ing="apply">File it here</button><button class="btn sm ghost" type="button" data-ing="cancel">Cancel</button></div>';
    NX.hydrateIcons(res);
    box.classList.add('done'); var paper = box.querySelector('.ing-paper'); if (paper) paper.classList.remove('scan');
    if (fresh) setTimeout(function () { box.classList.add('shut'); }, NX.reducedMotion() ? 0 : 900); else box.classList.add('shut');
    if (gain > 0) setTimeout(function () { var a = res.querySelector('.ing-after'); if (a) NX.countUp(a, snap.after, { dur: 700, from: snap.before }); }, NX.reducedMotion() ? 0 : 900);
    var chg = res.querySelector('.ing-change'), sel = chg.querySelector('select');
    res.querySelector('[data-ing=log]').addEventListener('click', function () { box.classList.toggle('shut'); });
    res.querySelector('[data-ing=change]').addEventListener('click', function () { chg.hidden = !chg.hidden; if (!chg.hidden) sel.focus(); });
    chg.querySelector('[data-ing=cancel]').addEventListener('click', function () { chg.hidden = true; });
    chg.querySelector('[data-ing=apply]').addEventListener('click', function () {
      var b = this, kind = sel.value; if (kind === doc.kind) { chg.hidden = true; return; }
      NX.busy(b, 'Filing…', function () { return NX.api.post('/api/docs/' + encodeURIComponent(doc.id) + '/refile', { kind: kind }); }).then(function (s2) {
        D.apply(s2); landing(box, s2, ing); NX.toast('Filed as ' + kind + '. Links and score updated.', { icon: 'check' });
        var st = box.querySelector('.ing-state'); if (st) st.textContent = 'Added to ' + (D.CATS[s2.doc.cat] || D.CATS.other).label;
        document.dispatchEvent(new CustomEvent('nx:refiled', { detail: { id: s2.doc.id } }));
      }).catch(function (e) { NX.toast(e && e.message ? e.message : 'Could not file it there.', { type: 'err' }); });
    });
  }

  /* files: array of File. opts.fills = score item id the file is meant to fill. container receives one progress card per file. */
  NX.ingest = async function (files, container, opts) {
    opts = opts || {};
    var made = [], before = NX.score(), maxMb = (D.config().maxUploadMb || 15), failed = 0;
    for (var f = 0; f < files.length; f++) {
      var file = files[f];
      var box = NX.h('<div class="ing"><div class="row gap-12"><span class="ing-paper scan" aria-hidden="true"><i></i><i></i><i></i></span><div class="grow"><b class="ing-name"></b><div class="faint ing-state" style="font-size:12.5px">Queued</div></div><span class="ing-badge"></span></div><div class="bar ai" style="margin-top:12px"><i style="--w:0%"></i></div><div class="ing-log"><div class="in"><ul class="ing-steps"></ul></div></div></div>');
      box.querySelector('.ing-name').textContent = file.name; container.appendChild(box);
      var ul = box.querySelector('.ing-steps'), bar = box.querySelector('.bar i'), st = box.querySelector('.ing-state'), badge = box.querySelector('.ing-badge');
      var fail = function (msg, tone, label) { st.textContent = msg; badge.innerHTML = '<span class="badge ' + (tone || 'danger') + '">' + (label || 'Not added') + '</span>'; bar.parentElement.hidden = true; failed++; };
      if (file.size > maxMb * 1048576) { step(ul, 'Too large. The limit is ' + maxMb + ' MB', 'bad'); fail('Too large', 'danger'); continue; }
      var up = step(ul, 'Uploading securely', 'doing'); st.textContent = 'Uploading…';
      try {
        var snap = await NX.api.upload(file, function (p) { bar.style.setProperty('--w', Math.round(p * 40) + '%'); if (p >= 1) st.textContent = 'Reading and classifying…'; }, { fills: opts.fills });
        if (NX.scoreWhy && snap.doc) NX.scoreWhy(snap.doc.label); /* the sidebar score card names what moved the number */
        bar.style.setProperty('--w', '60%'); setLi(up, 'Uploaded securely and encrypted');
        var ing = snap.ingest, readLi = step(ul, (READ[ing.read] || 'Read the file') + (ing.readNote ? ' · ' + NX.esc(ing.readNote) : '') + (ing.textChars ? ' · ' + ing.textChars.toLocaleString() + ' characters' : ''), 'doing');
        await NX.sleep(NX.reducedMotion() ? 0 : 160); setLi(readLi, (READ[ing.read] || 'Read the file') + (ing.readNote ? ' · ' + NX.esc(ing.readNote) : '') + (ing.textChars ? ' · <b>' + ing.textChars.toLocaleString() + '</b> characters' : '')); bar.style.setProperty('--w', '75%');
        var by = ing.classifier === 'AI' ? 'AI model' + (ing.model ? ' (' + NX.esc(ing.model) + ')' : '') : 'built-in rules';
        var cl = step(ul, 'Classified by ' + by, 'doing'); await NX.sleep(NX.reducedMotion() ? 0 : 160);
        setLi(cl, 'Classified by ' + by + ': <b>' + NX.esc(ing.kind) + '</b>' + (ing.how === 'none' ? ' · not recognised, please choose' : '')); bar.style.setProperty('--w', '88%');
        if (snap.ownerAssumed) step(ul, '<span class="faint">No name could be read on this card, so it was filed under you. Use Upload if it belongs to someone else.</span>', 'done');
        if (snap.unshared && snap.unshared.length) step(ul, '<span class="faint">Taken off ' + snap.unshared.length + (snap.unshared.length === 1 ? ' share link' : ' share links') + ' so the old link does not show the new file.</span>', 'done');
        if (ing.aiError) step(ul, '<span class="faint">AI did not take part: ' + NX.esc(ing.aiError) + '. The rules filed it.</span>', 'done');
        var ex = snap.doc.expires ? 'Found an expiry date: <b>' + NX.fmtDate(snap.doc.expires) + '</b>' : 'No expiry date found';
        step(ul, ex + (snap.doc.number ? ' · number kept masked' : ''));
        step(ul, 'Linked into your graph · <b>' + snap.links + ' new link' + (snap.links === 1 ? '' : 's') + '</b>');
        bar.style.setProperty('--w', '100%');
        D.apply(snap);
        st.textContent = 'Added to ' + (D.CATS[snap.doc.cat] || D.CATS.other).label; badge.innerHTML = '<span class="badge ok">' + I('check', 13) + 'Added</span>';
        made.push(snap.doc);
        landing(box, snap, ing);
      } catch (e) {
        if (e.status === 409 && e.data && e.data.id) { var said = e.data.code === 'duplicate' ? NX.esc(e.message) : 'Already in your Vault'; setLi(up, said, 'done'); fail('Already in your Vault', 'warn', 'Duplicate'); box.querySelector('.ing-state').innerHTML = said + ' · <a href="vault.html?open=' + NX.esc(e.data.id) + '">Open it</a>'; }
        else { setLi(up, NX.esc(e.message), 'bad'); fail(e.message); }
      }
    }
    var after = NX.score();
    return { docs: made, before: before, after: after, failed: failed };
  };

  /* fill one gap item: the person picks a real file, and NEXUS counts it toward that item */
  NX.fillGap = function (item, cat) {
    var wrap = document.createElement('div');
    wrap.innerHTML = '<p class="muted" style="margin-bottom:14px;font-size:14.5px">Choose the file for <b>' + NX.esc(item.label.toLowerCase()) + '</b>. NEXUS reads it, files it and counts it toward this item. PDF, PNG, JPG, WebP or text.</p>' +
      '<label class="drop" tabindex="0"><input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,image/*,application/pdf,text/plain">' + I('upload', 22) + '<b>Choose a file</b><span class="faint">or drop it here</span></label><div class="ing-list" style="margin-top:14px"></div>';
    var dlg = NX.dialog({ title: 'Add ' + NX.esc(item.label.toLowerCase()), body: wrap, actions: [{ label: 'Close', kind: 'ghost' }], size: 'md' });
    var input = wrap.querySelector('input'), drop = wrap.querySelector('.drop'), list = wrap.querySelector('.ing-list'), busy = false;
    function run(files) {
      if (busy || !files.length) return; busy = true; drop.hidden = true;
      NX.ingest([files[0]], list, { fills: item.id }).then(function (r) {
        busy = false;
        if (!r.docs.length) { drop.hidden = false; return; }
        var gain = r.after.score - r.before.score, c = r.after.cats.filter(function (x) { return x.id === cat; })[0], filled = c && c.items.some(function (i) { return i.id === item.id && i.have; });
        var msg = !filled ? 'Filed, but it did not match “' + NX.esc(item.label) + '”. Check the category in the Vault.' : c.complete ? '<b>' + c.label + ' is now complete.</b> Your score went from ' + r.before.score + ' to ' + r.after.score + '.' : '<b>' + NX.esc(item.label) + ' is covered.</b> ' + c.label + ' is ' + c.done + ' of ' + c.total + ' complete' + (gain > 0 ? ' and your score is up ' + gain + ' point' + (gain === 1 ? '' : 's') + '.' : '.');
        wrap.appendChild(NX.h('<div class="ing-result ' + (filled ? 'win' : '') + '">' + I(filled ? 'sparkles' : 'alert', 18) + '<span>' + msg + '</span></div>'));
        document.dispatchEvent(new CustomEvent('nx:gapfilled'));
      });
    }
    input.addEventListener('change', function () { run(Array.prototype.slice.call(input.files)); });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    ['dragover', 'dragenter'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function () { drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); run(Array.prototype.slice.call(e.dataTransfer.files)); });
    return dlg;
  };

  NX.download = function (name, text, mime) {
    var a = document.createElement('a'), u = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 500);
  };
  NX.short = function (h) { return h.slice(0, 7) + '…' + h.slice(-5); };

  /* ---------- audit wording ---------- */
  NX.humanAudit = function (e) {
    var t = e.target, a = e.actor;
    var map = {
      'auth.login': ['Signed in' + (t ? ' (' + t + ')' : ''), 'user'], 'auth.register': ['Account created', 'user-plus'], 'auth.password': ['Password ' + (t || 'changed'), 'key'], 'auth.reset': ['Password reset', 'key'], 'auth.2fa': ['Two-factor sign-in ' + t, 'shield-check'],
      'document.upload': ['Uploaded ' + t, 'upload'], 'document.classify': ['Classified ' + t, 'sparkles'], 'document.refile': ['Re-filed ' + t, 'sparkles'], 'document.edit': ['Edited ' + t, 'file'], 'document.delete': ['Deleted ' + (t || 'a document'), 'trash'], 'graph.link': ['Linked ' + t, 'link'],
      'nominee.set': ['Nominee chosen: ' + t, 'user-check'], 'nominee.clear': ['Nominee removed: ' + t, 'user-x'], 'graph.add': ['Added to the graph: ' + t, 'plus'], 'graph.remove': ['Removed from the graph: ' + t, 'trash'], 'workspace.sample': ['Sample records: ' + t, 'sparkles'],
      'contact.view': [a + ' viewed ' + t, 'eye'], 'contact.accept': [a + ' accepted the invitation (' + t + ')', 'user-check'], 'disclosure.filter': ['Disclosure filter applied (' + t + ')', 'shield-check'], 'simulation.run': ['Ran simulation: ' + t, 'sparkles'],
      'policy.update': ['Policy changed: ' + t, 'key'], 'policy.reset': ['Policies reset to defaults', 'refresh'], 'scenario.analyse': ['Described a scenario (' + t + ')', 'sparkles'], 'ai.explain': ['Asked for an explanation (' + t + ')', 'sparkles'], 'search.query': [/^topic: /.test(t) ? 'Asked a question (' + t.slice(7) + ')' : 'Searched “' + t + '”', 'search'], 'score.recompute': ['Score recomputed: ' + t, 'target'], 'contact.invite': ['Invited ' + t, 'user-plus'],
      'audit.verify': ['Verified the audit chain (' + t + ')', 'shield-check'], 'emergency.declare': ['Declared emergency: ' + t, 'siren'], 'checklist.generate': ['Checklist generated: ' + t, 'file-check'],
      'emergency.resolve': ['Resolved emergency: ' + t, 'check-circle'], 'emergency.cancel': ['Cancelled emergency: ' + t, 'x'],
      'contact.revoke': ['Revoked access: ' + t, 'lock'], 'checklist.acknowledge': ['Acknowledged the checklist', 'check-circle'], 'checklist.step': ['Completed a checklist step', 'check'], 'contact.notify': ['Notified ' + t, 'send'], 'contact.declare': [a + ' declared an emergency: ' + t, 'siren'], 'contact.request': [a + ' asked for more access: ' + t, 'key'],
      'user.suspend': ['Suspended ' + t, 'lock'], 'user.restore': ['Reactivated ' + t, 'user-check'], 'user.role': ['Changed role: ' + t, 'key'], 'user.reset': ['Sent a password reset to ' + t, 'mail'], 'user.invite': ['Invited ' + t, 'user-plus'], 'user.delete': ['Account closed', 'trash'],
      'link.create': ['Created a share link: ' + t, 'link'], 'link.open': ['Someone opened the link “' + t + '”', 'eye'], 'link.denied': ['A wrong passcode was tried on “' + t + '”', 'alert'], 'link.revoke': ['Turned off the link “' + t + '”', 'lock'], 'link.download': ['A link visitor downloaded ' + t, 'download'],
      'calendar.export': ['Deadlines exported to a calendar file' + (t ? ' (' + t + ')' : ''), 'calendar-plus'], 'checkin.ok': ['Checked in' + (t ? ' (' + t + ')' : ''), 'heart-pulse'], 'checkin.settings': ['Check-in settings: ' + t, 'heart-pulse'], 'checkin.missed': ['Missed check-in: ' + t, 'alert'], 'checkin.alert': ['Trusted contacts alerted: ' + t, 'bell'], 'checkin.escalate': ['Emergency opened by missed check-in', 'siren'],
      'access.request': [a + ' asked to open an emergency: ' + t, 'key'], 'access.verify': [a + ' confirmed their identity' + (a === 'Presenter shortcut' ? ' (presenter shortcut)' : ' with a code'), 'shield-check'], 'access.approve': [a + ' agreed: ' + t, 'user-check'],
      'access.deny': [a + ' denied the request from ' + t, 'lock'], 'access.cancel': [a + ' withdrew the request', 'x'], 'access.release': ['Emergency access opened: ' + t, 'unlock'], 'access.expire': ['A request closed: ' + t, 'clock'],
      'access.settings': ['Emergency approval: ' + t, 'sliders'], 'demo.skip': ['Presenter skipped ahead ' + t, 'clock'],
      'contact.test': ['Test alert sent to ' + t, 'bell'], 'contact.expire': [t + '’s access ended', 'clock'], 'contact.extend': ['Access extended: ' + t, 'clock'], 'contact.until': ['Access window: ' + t, 'clock'], 'contact.order': ['Call order changed', 'users'],
      'letter.create': ['Wrote a sealed letter ' + t, 'mail'], 'letter.update': ['Edited a sealed letter ' + t, 'edit'], 'letter.release': ['A sealed letter was released to ' + t, 'unlock'], 'letter.open': [a + ' opened ' + t, 'mail'], 'letter.delete': ['Deleted a sealed letter ' + t, 'trash'],
      'emergency.scope': ['Opened only what you chose: ' + t, 'sliders'], 'emergency.revoke': ['Access back to normal: ' + t, 'lock'], 'emergency.acknowledge': [t || (a + ' opened the checklist'), 'eye'], 'escalation.skip': ['Presenter skipped ahead: ' + (t || '30 minutes'), 'clock'], 'checkin.skip': ['Presenter skipped ahead: ' + (t || '30 minutes'), 'clock'],
      'crisislink.create': ['Crisis Link turned on: ' + t, 'link'], 'crisislink.revoke': [t || 'Crisis Link turned off', 'lock'], 'drill.save': ['Saved a drill: ' + t, 'sparkles'], 'drill.delete': ['Deleted a drill: ' + t, 'trash'],
      'location.on': ['Location turned on', 'map-pin'], 'location.off': ['Location turned off and history cleared', 'map-pin'], 'location.settings': ['Location precision: ' + t, 'map-pin'], 'location.update': ['Location saved: ' + t, 'map-pin'], 'location.clear': ['Location history cleared (' + t + ')', 'trash'], 'location.view': [a + ' viewed your last known location (' + t + ')', 'eye'],
      'system.outage': ['AI layer: ' + t, 'cpu'], 'system.start': ['NEXUS started', 'power']
    };
    return map[e.action] || [e.action + (t ? ' · ' + t : ''), 'activity'];
  };
})();
