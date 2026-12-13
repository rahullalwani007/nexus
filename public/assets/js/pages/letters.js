/* Sealed letters: what you have left for people on the left, the letter you picked on the right.
   The panel is the place to write, edit, seal, release and delete, and to watch the moment a letter opens for the person it is for.
   The words stay on the server, encrypted; the page asks for one letter's words only when you pick it. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, L = NX.letters, A = NX.api, esc = NX.esc;
  var sel = null, mode = 'view' /* view | edit | preview */, draft = null, bodies = {}, sig = '', raf = 0;
  var IDEAS = ['A note about where things are kept, and who to call first.', 'What you would want said, and to whom.', 'A few words for a milestone you may not be there for.'];
  var RULES = [['emergency', 'An emergency'], ['checkin', 'A missed check-in'], ['date', 'A date'], ['manual', 'When I release it']];
  var ORDER = { released: 0, sealed: 1, opened: 2 };
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  /* how the letter's author would say the name: "Dr. Iyer", "Karthik" */
  function short(n) { var m = /^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i.exec(String(n || '')); return m ? m[1] + ' ' + String(n).trim().split(/\s+/).pop() : first(n); }
  function sorted() { return L.state.letters.slice().sort(function (a, b) { return (ORDER[a.state] - ORDER[b.state]) || ((b.created || 0) - (a.created || 0)); }); }
  function byId(id) { return L.state.letters.filter(function (l) { return l.id === id; })[0]; }
  function people() { return D.contacts().filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; }); }
  function dateVal(ts) { var d = new Date(ts); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function noon(v) { var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return p ? new Date(+p[1], +p[2] - 1, +p[3], 9, 0, 0).getTime() : NaN; }
  function ruleWords(l) { return { emergency: 'in an emergency', checkin: 'if a check-in is missed', manual: 'when you release it', date: 'on ' + NX.fmtDate(l.releaseAt) }[l.rule]; }
  function dot(t) { t = String(t); return /\.$/.test(t) ? t : t + '.'; }
  function sub(l) { return esc(dot('For ' + l.contactName)) + ' ' + esc(dot(l.state === 'sealed' ? 'Opens ' + ruleWords(l) : String(L.statusLine(l)))); }

  /* ---------- the list ---------- */
  function pill(l) {
    if (l.state === 'sealed') return '<span class="st">' + I('lock', 12) + 'Sealed</span>';
    if (l.state === 'released') return '<span class="st a">Waiting</span>';
    return '<span class="st">' + I('check', 12) + 'Opened</span>';
  }
  function item(l) {
    return '<button type="button" class="lt-item ' + l.state + (l.id === sel && !(draft && !draft.id) ? ' on' : '') + '" data-id="' + esc(l.id) + '" aria-pressed="' + (l.id === sel && !(draft && !draft.id)) + '">' +
      '<span class="lt-ico" aria-hidden="true">' + I(l.state === 'opened' ? 'check-circle' : 'mail', 17) + '</span>' +
      '<span class="grow"><b>' + esc(l.title) + '</b><small>' + sub(l) + '</small></span>' + pill(l) + '</button>';
  }
  function draftItem() {
    var c = people().filter(function (x) { return x.id === draft.to; })[0];
    return '<button type="button" class="lt-item on draft" data-draft aria-pressed="true"><span class="lt-ico" aria-hidden="true">' + I('edit', 17) + '</span><span class="grow"><b>' + esc(draft.title.trim() || 'New letter') + '</b><small>' + (c ? 'For ' + esc(c.name) + '. ' : '') + 'Not sealed yet.</small></span><span class="st a">Draft</span></button>';
  }
  function paintList() {
    var el = $('#lt-list'); if (!el) return;
    el.innerHTML = (draft && !draft.id ? draftItem() : '') + sorted().map(item).join(''); NX.hydrateIcons(el);
  }

  /* ---------- the panel: view ---------- */
  function chips(l) {
    return '<div class="lt-chs" role="group" aria-label="When it opens">' + RULES.map(function (r) {
      var on = l.rule === r[0], t = on && r[0] === 'date' ? 'On ' + NX.fmtDate(l.releaseAt) : r[1];
      return '<span class="lt-ch' + (on ? ' on' : '') + '"' + (on ? ' aria-current="true"' : '') + '>' + esc(t) + '</span>';
    }).join('') + '</div>';
  }
  function sealRow(l) {
    var f = esc(first(l.contactName));
    if (l.state === 'sealed') return '<span class="st w">' + I('check', 13) + 'Sealed</span><span class="lt-sm">Sealed and encrypted. Only ' + esc(l.contactName) + ' can open it, and only ' + esc(ruleWords(l)) + '.</span>';
    if (l.state === 'released') return '<span class="st a">Waiting</span><span class="lt-sm">Released ' + NX.relTime(l.releasedAt) + (l.releasedBy === 'owner' ? ' by you' : '') + '. ' + f + ' has been told and can open it whenever they choose.</span>';
    return '<span class="st">' + I('check', 13) + 'Opened</span><span class="lt-sm">' + f + ' opened it ' + NX.relTime(l.openedAt) + '. Every opening is in your audit log, without the words.</span>';
  }
  function view(l) {
    var b = bodies[l.id], text = b && b.key === l.id + ':' + l.updated ? b.body : null, acts = '';
    if (l.state === 'sealed') acts = '<button class="btn ghost sm" type="button" data-lt="edit">' + I('edit', 15) + 'Edit letter</button><button class="btn ghost sm" type="button" data-lt="preview">' + I('mail', 15) + 'What ' + esc(short(l.contactName)) + ' sees</button><button class="btn ghost sm" type="button" data-lt="release">' + I('unlock', 15) + 'Release now</button>';
    else acts = '<button class="btn ghost sm" type="button" data-lt="preview">' + I('mail', 15) + 'What ' + esc(short(l.contactName)) + ' sees</button>';
    if (l.state !== 'opened') acts += '<button class="btn ghost sm" type="button" data-lt="del" aria-label="Delete this letter">' + I('trash', 15) + 'Delete</button>';
    return '<div class="lt-ph"><h2 class="lt-h">' + esc(l.title) + '</h2><span class="st">For ' + esc(l.contactName) + '</span></div>' +
      '<div class="lt-cap">Opens when</div>' + chips(l) +
      '<div class="lt-cap">Letter</div>' + (text == null ? '<div class="skel" style="height:96px"></div>' : '<div class="lt-body" tabindex="0">' + esc(text) + '</div>') +
      '<div class="lt-sealrow' + (l.state === 'sealed' && l.id === popId ? ' just' : '') + '">' + sealRow(l) + '</div><div class="lt-pa">' + acts + '</div>';
  }
  var popId = null;

  /* ---------- the panel: write and edit, in place ---------- */
  function startDraft(o) {
    var ps = people(); if (!ps.length) { NX.toast('Invite a trusted contact first. A letter needs someone to receive it.', { type: 'info' }); return; }
    var cur = o && o.letter;
    draft = cur ? { id: cur.id, to: cur.contactId, title: cur.title, body: cur.body || '', rule: cur.rule, date: cur.releaseAt ? dateVal(cur.releaseAt) : '' }
      : { id: null, to: (o && o.contactId && ps.some(function (c) { return c.id === o.contactId; })) ? o.contactId : ps[0].id, title: '', body: '', rule: 'emergency', date: '' };
    draft.start = JSON.stringify([draft.to, draft.title, draft.body, draft.rule, draft.date]);
    mode = 'edit'; paintAll(); var t = $('#lt-title'); if (t) { try { (cur ? $('#lt-body') : t).focus({ preventScroll: true }); } catch (e) { /* none */ } }
    if (window.innerWidth < 900) $('#lt-detail').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }
  function dirty() { return !!draft && JSON.stringify([draft.to, draft.title, draft.body, draft.rule, draft.date]) !== draft.start; }
  function leaveDraft() { if (!draft) return Promise.resolve(true); if (!dirty()) return Promise.resolve(true); return NX.confirm({ title: 'Discard this draft?', text: 'Nothing has been sealed. The words you typed will be lost.', confirmLabel: 'Discard', danger: true }); }
  function editor() {
    var ps = people(), lim = L.state.limits, c = ps.filter(function (x) { return x.id === draft.to; })[0] || ps[0], n = (draft.body.match(/\S+/g) || []).length, editing = !!draft.id;
    var notes = noteHtml(c);
    return '<form id="lt-form" novalidate autocomplete="off"><div class="lt-ph"><div class="grow lt-ti-w field"><label class="sr-only" for="lt-title">Title</label><input class="lt-ti" id="lt-title" maxlength="' + lim.title + '" placeholder="If you are reading this" value="' + esc(draft.title) + '"><span class="err">Give the letter a title of at least two characters.</span></div>' +
      '<label class="lt-for st" id="lt-for"><span class="sr-only">Who is it for?</span><select id="lt-to">' + ps.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === draft.to ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select><span id="lt-for-t">For ' + esc(c.name) + '</span>' + I('chevron-down', 12) + '</label></div>' +
      '<div class="lt-cap" id="lt-wc-l">Opens when</div><div class="lt-chs" role="group" aria-labelledby="lt-wc-l">' + RULES.map(function (r) { return '<button type="button" class="lt-ch' + (draft.rule === r[0] ? ' on' : '') + '" data-rule="' + r[0] + '" aria-pressed="' + (draft.rule === r[0]) + '">' + r[1] + '</button>'; }).join('') + '</div>' +
      '<div class="lt-date field" id="lt-date-f"' + (draft.rule === 'date' ? '' : ' hidden') + '><label for="lt-date">Open on</label><input class="input" type="date" id="lt-date" min="' + dateVal(Date.now() + 2 * 86400000) + '" value="' + esc(draft.date) + '"><span class="err">Pick a date at least a day from now.</span></div>' +
      '<div class="lt-cap">Letter</div><div class="field"><label class="sr-only" for="lt-body">Your words</label><textarea class="lt-ta" id="lt-body" rows="7" maxlength="' + lim.body + '" placeholder="Write it the way you would say it.">' + esc(draft.body) + '</textarea><div class="lt-count"><span id="lt-wc">' + n + (n === 1 ? ' word' : ' words') + '</span><span id="lt-cc">' + draft.body.length.toLocaleString() + ' / ' + lim.body.toLocaleString() + '</span></div><span class="err">Write at least a few words.</span></div>' +
      '<div id="lt-notes" class="col" style="gap:10px">' + notes + '</div>' +
      '<div class="lt-sealrow"><button class="btn primary" type="submit" id="lt-seal">' + I('lock', 15) + (editing ? 'Save changes' : 'Seal letter') + '</button><button class="btn ghost" type="button" id="lt-cancel">Cancel</button><span class="lt-sm">Encrypted. Nobody can read it until the rule is met.</span></div></form>';
  }
  function noteHtml(c) {
    var notes = [];
    if (draft.rule === 'emergency' && !L.state.approval) notes.push('<div class="note warn">' + I('alert', 17) + '<span>Emergency approval is off, so any family or emergency contact can open an emergency on their own, and that would open this letter. Turn approval on in Emergency mode to keep the final say yours.</span></div>');
    if (c && c.status === 'invited') notes.push('<div class="note info">' + I('mail', 17) + '<span>' + esc(first(c.name)) + ' has not accepted the invitation yet. The letter opens to them once they have joined.</span></div>');
    if (c && draft.rule === 'date' && draft.date && !isNaN(noon(draft.date))) notes.push('<div class="note info">' + I('calendar', 17) + '<span>It opens to ' + esc(first(c.name)) + ' on <b>' + NX.fmtDate(noon(draft.date)) + '</b>.</span></div>');
    return notes.join('');
  }
  function wireEditor() {
    var f = $('#lt-form'); if (!f) return;
    var ta = $('#lt-body'), ti = $('#lt-title'), to = $('#lt-to'), dt = $('#lt-date'), lim = L.state.limits;
    function sync() {
      draft.title = ti.value; draft.body = ta.value; draft.to = to.value; draft.date = dt.value;
      var c = people().filter(function (x) { return x.id === draft.to; })[0], n = (draft.body.match(/\S+/g) || []).length;
      $('#lt-for-t').textContent = 'For ' + (c ? c.name : ''); $('#lt-wc').textContent = n + (n === 1 ? ' word' : ' words'); $('#lt-cc').textContent = draft.body.length.toLocaleString() + ' / ' + lim.body.toLocaleString();
      $('#lt-notes').innerHTML = noteHtml(c); NX.hydrateIcons($('#lt-notes'));
      if (!draft.id) { cancelAnimationFrame(raf); raf = requestAnimationFrame(paintList); }
    }
    ['input', 'change'].forEach(function (ev) { f.addEventListener(ev, function (e) { if (e.target.closest('.field')) e.target.closest('.field').classList.remove('invalid'); sync(); }); });
    f.querySelectorAll('[data-rule]').forEach(function (b) {
      b.addEventListener('click', function () {
        draft.rule = b.dataset.rule; f.querySelectorAll('[data-rule]').forEach(function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
        $('#lt-date-f').hidden = draft.rule !== 'date'; sync(); if (draft.rule === 'date' && !dt.value) { try { dt.focus(); } catch (e) { /* none */ } }
      });
    });
    $('#lt-cancel').addEventListener('click', function () { leaveDraft().then(function (ok) { if (!ok) return; draft = null; mode = 'view'; if (!byId(sel)) sel = null; paintAll(); }); });
    f.addEventListener('submit', function (e) { e.preventDefault(); submit($('#lt-seal')); });
  }
  function submit(btn) {
    var t = draft.title.trim(), b = draft.body.trim(), ok = true, at;
    $('#lt-title').closest('.field').classList.toggle('invalid', t.length < 2); if (t.length < 2) ok = false;
    $('#lt-body').closest('.field').classList.toggle('invalid', b.length < 5); if (b.length < 5) ok = false;
    if (draft.rule === 'date') { at = noon(draft.date); var bad = isNaN(at) || at < Date.now() + 3600000; $('#lt-date-f').classList.toggle('invalid', bad); if (bad) ok = false; }
    if (!ok) { var fi = $('#lt-form .field.invalid input, #lt-form .field.invalid textarea'); if (fi) fi.focus(); return; }
    var data = { contactId: draft.to, title: t, body: b, rule: draft.rule }; if (draft.rule === 'date') data.releaseAt = at;
    var editing = !!draft.id;
    NX.busy(btn, editing ? 'Saving…' : 'Sealing…', function () { return editing ? A.patch('/api/letters/' + encodeURIComponent(draft.id), data) : A.post('/api/letters', data); }).then(function (res) {
      var l = res.letter; delete bodies[l.id]; popId = l.id; draft = null; mode = 'view'; sel = l.id;
      NX.toast(editing ? 'Letter updated.' : 'Letter sealed. It stays shut until ' + (data.rule === 'manual' ? 'you release it' : data.rule === 'date' ? NX.fmtDate(at) : data.rule === 'checkin' ? 'a check-in is missed' : 'an emergency opens') + '.', { icon: 'lock' });
      L.load().then(function () { paintAll(); }, function () { paintAll(); });
    }, function (e) { if (e && e.status === 409) NX.toast(esc(e.message), { type: 'err' }); });
  }

  /* ---------- the panel: what the person it is for sees when it opens ---------- */
  function excerpt(text) {
    var parts = String(text || '').trim().split(/\n\s*\n/), greet = '', rest = text || '';
    if (parts.length > 1 && parts[0].length <= 40) { greet = parts[0]; rest = parts.slice(1).join('\n\n'); }
    rest = rest.replace(/\s+/g, ' ').trim(); if (rest.length > 250) rest = rest.slice(0, 247).replace(/\s\S*$/, '') + '…';
    return (greet ? '<b>' + esc(greet) + '</b>' : '') + esc(rest);
  }
  function why(l) { return { emergency: 'Their emergency opened.', checkin: 'A check-in was missed and the grace period ended.', date: 'The day arrived.', manual: 'You released it.' }[l.rule] + ' The seal breaks and the letter slides out.'; }
  function preview(l) {
    var b = bodies[l.id], text = b && b.key === l.id + ':' + l.updated ? b.body : null, s = esc(short(l.contactName));
    return '<div class="lt-pvh"><h2 class="lt-h">What ' + s + ' sees when it opens</h2><p class="lt-sm">' + esc(why(l)) + '</p></div>' +
      '<div class="lt-ev" id="lt-ev" aria-hidden="true"><div class="ev-fb"></div><div class="ev-pp">' + (text == null ? '' : excerpt(text)) + '</div><div class="ev-bd"><span>Sealed for ' + esc(l.contactName) + '</span></div><div class="ev-ff"></div><div class="ev-sl"></div><div class="ev-sr"></div></div>' +
      '<div class="lt-pvn"><span class="pd"></span><span><b>Preview only.</b> <span class="lt-mt">Nothing is logged, nobody is told, and the letter stays sealed.</span></span></div>' +
      '<div class="lt-pa lt-pva"><button class="btn ghost sm" type="button" data-lt="back">' + I('arrow-left', 15) + 'Back to the letter</button><button class="btn ghost sm" type="button" data-lt="replay">' + I('refresh', 15) + 'Play again</button></div>';
  }
  function play() {
    var ev = $('#lt-ev'); if (!ev) return; ev.classList.remove('go', 'static');
    if (reduce) { ev.classList.add('static'); return; }
    void ev.offsetWidth; requestAnimationFrame(function () { ev.classList.add('go'); });
  }

  /* ---------- putting it together ---------- */
  function loadBody(l) {
    var key = l.id + ':' + l.updated; if (bodies[l.id] && bodies[l.id].key === key) return;
    bodies[l.id] = { key: key, body: null, busy: true };
    A.get('/api/letters/' + encodeURIComponent(l.id)).then(function (r) {
      bodies[l.id] = { key: key, body: (r.letter && r.letter.body) || '' };
      if (sel === l.id && mode !== 'edit') paintPanel(true);
    }, function () { bodies[l.id] = { key: key, body: '' }; if (sel === l.id && mode !== 'edit') paintPanel(true); });
  }
  function paintPanel(keepAnim) {
    var l = byId(sel), box = $('#lt-detail'); if (!box) return;
    box.className = 'lt-panel' + (mode === 'preview' ? ' pv' : '');
    if (mode === 'edit' && draft) { box.innerHTML = editor(); NX.hydrateIcons(box); wireEditor(); return; }
    if (!l) { box.innerHTML = ''; return; }
    var keep = box.querySelector('.lt-body'), top = keep ? keep.scrollTop : 0;
    box.innerHTML = mode === 'preview' ? preview(l) : view(l); NX.hydrateIcons(box);
    var v = box.querySelector('.lt-body'); if (v) v.scrollTop = top;
    if (mode === 'preview') { if (!keepAnim) play(); else { var ev = $('#lt-ev'); if (ev) ev.classList.add(reduce ? 'static' : 'go', 'settled'); } }
    if (!keepAnim && !(mode === 'preview')) { box.classList.add('in'); }
  }
  function paintAll() { paintList(); var l = byId(sel); if (l && mode !== 'edit') loadBody(l); paintPanel(false); }
  function render(force) {
    var root = $('#lt-root');
    if (!L.state.loaded) { root.innerHTML = '<div class="skel" style="height:240px;border-radius:16px"></div>'; return; }
    var ls = L.state.letters;
    var s = JSON.stringify([ls, D.contacts().map(function (c) { return [c.id, c.name, c.status]; }), L.state.approval]);
    if (!force && s === sig && $('#lt-list')) return; sig = s;
    if (!ls.length && !(draft && mode === 'edit')) {
      sel = null; mode = 'view';
      root.innerHTML = '<div class="empty lt-empty">' + I('mail', 34) + '<h4>No letters yet</h4><p style="max-width:50ch">A letter is the one thing in NEXUS that is not a record. It is for whatever a document cannot say.</p><div class="lt-ideas">' + IDEAS.map(function (t) { return '<div class="lt-idea">' + t + '</div>'; }).join('') + '</div><div style="margin-top:20px"><button class="btn primary" type="button" data-write>' + I('plus', 16) + 'Write your first letter</button></div></div>';
      NX.hydrateIcons(root); return;
    }
    if (!$('#lt-list')) root.innerHTML = '<div class="lt-split"><div class="lt-list" id="lt-list" role="group" aria-label="Your letters"></div><section class="lt-panel" id="lt-detail" aria-live="polite"></section></div>';
    var list = sorted(); if ((!sel || !byId(sel)) && list.length) sel = list[0].id;
    if (mode === 'edit') { paintList(); return; } /* never redraw the words you are typing */
    if (mode === 'preview' && !byId(sel)) mode = 'view';
    paintList(); var l = byId(sel); if (l) loadBody(l); paintPanel(true);
  }
  function write(contactId) { startDraft({ contactId: contactId }); }
  function pick(id) {
    leaveDraft().then(function (ok) {
      if (!ok) return; draft = null; mode = 'view'; sel = id; popId = null; paintList(); var l = byId(sel); if (l) loadBody(l); paintPanel(false);
      if (window.innerWidth < 900) $('#lt-detail').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  }
  function refresh() { L.load().then(function () { render(true); }, function () { render(true); }); }

  $('#lt-root').addEventListener('click', function (e) {
    if (e.target.closest('[data-write]')) { write(); return; }
    var it = e.target.closest('.lt-item');
    if (it) { if (it.hasAttribute('data-draft')) return; pick(it.dataset.id); return; }
    var b = e.target.closest('[data-lt]'), l = byId(sel); if (!b || !l) return;
    var k = b.dataset.lt;
    if (k === 'preview') { mode = 'preview'; loadBody(l); paintPanel(false); }
    else if (k === 'back') { mode = 'view'; paintPanel(false); }
    else if (k === 'replay') play();
    else if (k === 'edit') A.get('/api/letters/' + encodeURIComponent(l.id)).then(function (r) { startDraft({ letter: r.letter }); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
    else if (k === 'release') L.release(l, function () { mode = 'view'; refresh(); });
    else if (k === 'del') L.remove(l, function () { mode = 'view'; sel = null; refresh(); });
  });
  $('#write').addEventListener('click', function () { if (mode === 'edit' && draft && !draft.id) { var t = $('#lt-title'); if (t) t.focus(); return; } leaveDraft().then(function (ok) { if (ok) write(); }); });
  document.addEventListener('nx:letters', function () { render(); });
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'notifications' || k === 'drill') return; render(); });
  render();
  function start() {
    return L.load().then(function () { render(); var w = new URLSearchParams(location.search).get('write'); if (w) write(w === '1' ? undefined : w); }, function () { $('#lt-root').innerHTML = NX.loadError.html({ cls: 'lt-empty', title: 'Letters could not load' }); NX.loadError.wire($('#lt-root'), start); });
  }
  start();
})();
