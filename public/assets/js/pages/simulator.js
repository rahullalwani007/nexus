/* NEXUS — Emergency Hub, second tab: Scenario drills.
   Rehearse a bad day. Nobody is told and nothing is declared. Pick one of the five, or your own custom scenario (any records, devices or accounts),
   see what depends on it, and walk through what to do, in order. Marking a drill complete writes one line to the audit log.
   Everything here is worked out on the page from the real graph (engine.drillOf / engine.simulateLoss). Saved custom drills are practice only. */
(function () {
  var NX = window.NX, D = NX.data, E = NX.engine, I = NX.icon, $ = NX.$, esc = NX.esc, root = $('#sd-root');
  var qs = new URLSearchParams(location.search);
  var SIX = Object.keys(D.SCENARIOS);
  var sel = { kind: 'scenario', id: D.SCENARIOS[qs.get('s')] ? qs.get('s') : SIX[0] };
  var opts = {}, ticks = {}, openWhy = {}, recorded = {}, ids0 = (qs.get('loss') || '').split(',').filter(function (x) { return D.node(x); });
  if (qs.get('drill') && NX.drills.list().some(function (d) { return d.id === qs.get('drill'); })) sel = { kind: 'drill', id: qs.get('drill') };
  else if (ids0.length) sel = { kind: 'draft', ids: ids0.slice(0, 12), label: '' };
  var MAXPICK = 12;

  function key() { return sel.kind === 'scenario' ? sel.id : sel.kind === 'drill' ? 'drill:' + sel.id : 'draft'; }
  function plural(n, a, b) { return n + ' ' + (n === 1 ? a : b); }
  function mins(n) { return n >= 90 ? Math.round(n / 6) / 10 + ' hours' : n + ' minutes'; }
  function drillSpec() { return sel.kind === 'scenario' ? sel.id : sel.kind === 'drill' ? (NX.drills.list().filter(function (d) { return d.id === sel.id; })[0] || null) : { ids: sel.ids, label: sel.label }; }
  function current() {
    var spec = drillSpec(); if (!spec) return null;
    var r = sel.kind === 'scenario' ? D.drillOf(spec, opts[sel.id] || {}) : D.drillOf(spec);
    return r;
  }

  /* ================= the page ================= */
  function frame() {
    root.innerHTML = '<div class="page-head"><div><h1>Emergency Hub</h1><p>Rehearse a bad day. Nobody is notified.</p></div><div class="page-actions"><button class="btn ghost" type="button" id="sd-all">Run all five</button></div></div>' +
      '<div class="sd-grid"><nav class="sd-list" id="sd-list" aria-label="Scenarios"></nav><section class="sd-main" id="sd-main" aria-live="polite"></section></div>';
    $('#sd-all').addEventListener('click', runAll);
    $('#sd-list').addEventListener('click', onList);
    $('#sd-main').addEventListener('click', onMain);
    $('#sd-main').addEventListener('change', onToggle);
    paintList(); paintMain();
  }

  function paintList() {
    var drills = NX.drills.list(), full = drills.length >= NX.drills.cap;
    var rows = SIX.map(function (k) {
      var s = D.SCENARIOS[k], on = sel.kind === 'scenario' && sel.id === k;
      return '<button class="sd-row' + (on ? ' on' : '') + '" type="button" data-k="' + k + '"' + (on ? ' aria-current="true"' : '') + '><span class="ico">' + I(s.icon, 17) + '</span><span class="t"><b>' + esc(s.label) + '</b><small>' + esc(s.blurb) + '</small></span></button>';
    }).join('');
    if (drills.length) rows += '<div class="sd-sub">Your drills</div>' + drills.map(function (d) {
      var on = sel.kind === 'drill' && sel.id === d.id;
      return '<button class="sd-row' + (on ? ' on' : '') + '" type="button" data-d="' + esc(d.id) + '"' + (on ? ' aria-current="true"' : '') + '><span class="ico">' + I('layers', 17) + '</span><span class="t"><b>' + esc(d.label) + '</b><small>' + plural(d.ids.length, 'record', 'records') + ' · practice only</small></span></button>';
    }).join('');
    var draftOn = sel.kind === 'draft';
    rows += '<button class="sd-row sd-new' + (draftOn ? ' on' : '') + '" type="button" data-new="1"><span class="ico">' + I('plus', 17) + '</span><span class="t"><b>Custom scenario</b><small>' + (full ? 'You have ' + NX.drills.cap + ' saved. Delete one to add another.' : 'Pick what you would lose') + '</small></span></button>';
    $('#sd-list').innerHTML = rows; NX.hydrateIcons($('#sd-list'));
  }

  function onList(e) {
    var b = e.target.closest('.sd-row'); if (!b) return;
    if (b.dataset.k) sel = { kind: 'scenario', id: b.dataset.k };
    else if (b.dataset.d) sel = { kind: 'drill', id: b.dataset.d };
    else if (b.dataset.new) { pickDialog(sel.kind === 'draft' ? sel.ids : []); return; }
    paintList(); paintMain(true);
  }

  /* the big three numbers, the findings, what depends on it, then the checklist */
  function paintMain(fresh) {
    var r = current(), host = $('#sd-main'), k = key();
    if (!r) { sel = { kind: 'scenario', id: SIX[0] }; paintList(); r = current(); k = key(); }
    var tg = sel.kind === 'scenario' ? (r.toggles || []) : [];
    var o = opts[sel.id] || {};
    var head = '';
    if (tg.length) head = '<div class="sd-q">What was true when it happened?</div><div class="sd-tg">' + tg.map(function (t) {
      return '<label class="sd-tsw" for="sd-t-' + t.id + '"><span class="t"><b>' + esc(t.label) + '</b><small>' + esc(t.hint || '') + '</small></span><span class="switch"><input type="checkbox" id="sd-t-' + t.id + '" role="switch" data-t="' + t.id + '"' + (o[t.id] === false ? '' : ' checked') + '><i></i></span></label>';
    }).join('') + '</div>';
    else if (sel.kind !== 'scenario') {
      var ids = sel.kind === 'draft' ? sel.ids : (drillSpec() || { ids: [] }).ids;
      head = '<div class="sd-q">' + (sel.kind === 'draft' ? 'If you lost these' : 'This drill: if you lost these') + '</div><div class="sd-lost">' + ids.map(function (id) { return D.node(id) ? NX.chip(id, { href: false }) : ''; }).join('') + '</div>';
    }
    var body;
    if (r.empty) {
      body = '<div class="sd-none"><b>' + (sel.kind === 'scenario' ? 'Nothing in your Vault is tied to this yet' : 'Nothing else is tied to these') + '</b><p>' + (sel.kind !== 'scenario' ? 'Losing them would not reach anything else, so there is nothing to practise. It is still worth keeping them up to date.' : D.isEmpty() ? 'Your Vault is empty, so there is nothing to trace. Add a few documents, or load the sample records to see how it works.' : 'None of your records depend on this. Try another scenario, or add the documents it involves.') + '</p>' +
        (sel.kind === 'scenario' ? '<div class="eh-btns"><a class="btn sm primary" href="vault.html?upload=1">' + I('upload', 15) + 'Upload a document</a>' + (D.isEmpty() ? '<button class="btn sm ghost" type="button" data-sample="1">' + I('sparkles', 15) + 'Use sample records</button>' : '') + '</div>' : '') + '</div>';
    } else body = stats(r) + findings(r) + deps(r) + steps(r, k) + actions(r, k);
    if (fresh) host.classList.remove('in'); host.innerHTML = head + body;
    if (fresh) { void host.offsetWidth; host.classList.add('in'); }
    NX.hydrateIcons(host);
  }

  function stats(r) {
    var s = [[r.depends, r.depends === 1 ? 'thing depends on ' + r.subject : 'things depend on ' + r.subject, false], [r.gaps, r.gaps === 1 ? 'critical gap' : 'critical gaps', r.gaps > 0], [r.steps.length, r.steps.length === 1 ? 'step to take' : 'steps to take', false]];
    return '<div class="sd-stats">' + s.map(function (x) { return '<div class="sd-stat' + (x[2] ? ' hot' : '') + '"><b class="tnum" data-n="' + x[0] + '">' + x[0] + '</b><span>' + esc(x[1]) + '</span></div>'; }).join('') + '</div>';
  }
  var SEV = { critical: ['c', 'Critical'], high: ['h', 'High'], medium: ['m', 'Medium'] };
  function findings(r) {
    if (!r.risks.length) return '';
    return '<div class="sd-fnds">' + r.risks.map(function (k) { var v = SEV[k.sev] || SEV.medium; return '<div class="sd-fnd"><span class="sd-sev ' + v[0] + '">' + v[1] + '</span><span>' + esc(k.text) + '</span></div>'; }).join('') + '</div>';
  }
  function deps(r) { return r.deps.length ? '<div class="sd-deps" aria-label="What depends on it">' + r.deps.map(function (d) { return '<span class="chip">' + esc(d) + '</span>'; }).join('') + '</div>' : ''; }
  function steps(r, k) {
    var t = ticks[k] || {}, n = 0;
    return '<h3 class="eh-h sd-h">What to do, in order</h3><div class="sd-steps" role="list">' + r.steps.map(function (s) {
      var more = openWhy[k + s.id];
      return '<div class="eh-item' + (t[s.id] ? ' done' : '') + '" role="listitem" data-s="' + s.id + '"><div class="eh-row"><label class="eh-ck"><input type="checkbox" data-step="' + s.id + '"' + (t[s.id] ? ' checked' : '') + ' aria-label="Done: ' + esc(s.t) + '"><span class="bx">' + I('check', 13) + '</span></label><button class="eh-t" type="button" data-why="' + s.id + '" aria-expanded="' + !!more + '">' + esc(s.t) + '</button>' + (s.crit ? '<span class="eh-crit">Critical</span>' : '') + '<span class="eh-as">' + esc(s.eta) + '</span></div><div class="eh-more"' + (more ? '' : ' hidden') + '><p>' + esc(s.why || '') + '</p></div></div>';
    }).join('') + '</div>';
  }
  function actions(r, k) {
    var done = recorded[k], b = '';
    if (sel.kind === 'draft') b = '<button class="btn sm primary" type="button" data-save="1">' + I('check', 15) + 'Save as drill</button><button class="btn sm ghost" type="button" data-edit="1">Change records</button>';
    else b = '<button class="btn sm primary" type="button" data-done="1"' + (done ? ' disabled' : '') + '>' + I('check-circle', 15) + (done ? 'Drill recorded' : 'Mark drill complete') + '</button>';
    b += '<button class="btn sm ghost" type="button" data-copy="1">' + I('copy', 15) + 'Copy as text</button>';
    if (sel.kind === 'drill') b += '<button class="btn sm ghost" type="button" data-del="1">' + I('trash', 15) + 'Delete drill</button>';
    return '<div class="eh-btns sd-acts">' + b + '</div><p class="eh-fine sd-fine">' + (sel.kind === 'draft' ? 'A saved drill stays in this list for practice. It can never be declared as a real emergency.' : done ? 'Saved in your activity. Nobody was told.' : 'Marking it complete writes one line in your activity. Nobody is told and nothing changes.') + '</p>';
  }

  /* ================= clicks ================= */
  function onToggle(e) {
    var t = e.target.dataset.t, s = e.target.dataset.step;
    if (t) { var o = opts[sel.id] = opts[sel.id] || {}; o[t] = e.target.checked; recorded[key()] = 0; paintMain(); keepFocus('#sd-t-' + t); }
    else if (s) {
      var k = key(), m = ticks[k] = ticks[k] || {}; m[s] = e.target.checked;
      var item = e.target.closest('.eh-item'); item.classList.toggle('done', e.target.checked);
    }
  }
  function keepFocus(sel2) { var el = $(sel2); if (el) el.focus({ preventScroll: true }); }
  function textOf(r) {
    return r.label + ' drill\nPrepared ' + NX.fmtDate(Date.now()) + ' for ' + NX.sess.name + '. ' + r.depends + ' ' + (r.depends === 1 ? 'thing depends' : 'things depend') + ' on ' + r.subject + ', ' + plural(r.gaps, 'critical gap', 'critical gaps') + ', about ' + mins(r.minutes) + ' end to end.\n' +
      (r.risks.length ? '\nWhat could go wrong\n' + r.risks.map(function (k) { return ' - ' + (SEV[k.sev] || SEV.medium)[1] + ': ' + k.text; }).join('\n') + '\n' : '') +
      '\nWhat to do, in order\n' + r.steps.map(function (s, i) { return ' ' + (i + 1) + '. [ ] ' + s.t + (s.crit ? ' (critical)' : '') + ' - ' + s.eta; }).join('\n') + '\n';
  }
  function onMain(e) {
    var w = e.target.closest('[data-why]');
    if (w) { var id = w.dataset.why, kk = key() + id, item = w.closest('.eh-item'), more = $('.eh-more', item); openWhy[kk] = !openWhy[kk]; more.hidden = !openWhy[kk]; w.setAttribute('aria-expanded', !!openWhy[kk]); return; }
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.done) {
      var r = current(), label = r ? r.label : 'Drill';
      NX.busy(b, 'Saving…', function () { return NX.audit.drill(label); }).then(function () { recorded[key()] = Date.now(); paintMain(); NX.toast('Drill recorded in your activity.', { icon: 'check-circle' }); }, function () {});
    } else if (b.dataset.copy) {
      var rr = current(); if (!rr) return;
      try { navigator.clipboard.writeText(textOf(rr)).then(function () { NX.toast('Copied as text.'); }, function () { NX.toast('Copy is not available in this browser.', { type: 'info' }); }); } catch (x) { NX.toast('Copy is not available in this browser.', { type: 'info' }); }
    } else if (b.dataset.save) saveDraft(b);
    else if (b.dataset.edit) pickDialog(sel.ids);
    else if (b.dataset.del) {
      var dr = drillSpec(); if (!dr) return;
      NX.confirm({ title: 'Delete this drill?', text: '“' + esc(dr.label) + '” is removed from your list. Your records are not touched.', confirmLabel: 'Delete', danger: true }).then(function (ok) {
        if (ok) NX.busy(b, 'Deleting…', function () { return NX.drills.remove(dr.id); }).then(function () { sel = { kind: 'scenario', id: SIX[0] }; paintList(); paintMain(true); NX.toast('Drill deleted.'); }, function () {});
      });
    } else if (b.dataset.sample) NX.busy(b, 'Adding…', function () { return D.addSample(); }).then(function () { NX.toast('Sample records added.'); paintMain(); }, function () {});
  }
  function saveDraft(b) {
    if (NX.drills.list().length >= NX.drills.cap) { NX.toast('You have ' + NX.drills.cap + ' saved drills. Delete one to save another.', { type: 'info' }); return; }
    NX.busy(b, 'Saving…', function () { return NX.drills.save(sel.label, sel.ids); }).then(function (d) { sel = { kind: 'drill', id: d.id }; paintList(); paintMain(true); NX.toast('Saved as a drill. It stays in this list.', { icon: 'sparkles' }); }, function () {});
  }

  /* ================= Run all five ================= */
  function runAll() {
    var rows = SIX.map(function (k) { var r = D.drillOf(k, {}); return { k: k, r: r, s: D.SCENARIOS[k] }; });
    var body = NX.h('<div class="sd-all"><p class="muted" style="font-size:14px;margin:0 0 6px">Each scenario with the usual conditions. Nothing is declared and nobody is told.</p><div id="sa-rows">' + rows.map(function (x) {
      return '<div class="sa-row" data-k="' + x.k + '"><span class="ico">' + I(x.s.icon, 16) + '</span><span class="t"><b>' + esc(x.s.label) + '</b><small class="sa-sm">Tracing…</small></span><button class="btn sm ghost" type="button" data-open="' + x.k + '" hidden>Open</button></div>';
    }).join('') + '</div><p class="eh-fine" id="sa-sum" style="margin-top:12px" aria-live="polite"></p></div>');
    var dlg = NX.dialog({ title: 'All five scenarios', size: 'md', body: body, actions: [{ label: 'Close', kind: 'ghost' }, { label: 'Record all five', kind: 'primary', keepOpen: true, onClick: function (api, btn) {
      NX.busy(btn, 'Saving…', function () { return NX.audit.drill('All five scenarios'); }).then(function () { api.close(); NX.toast('All five recorded in your activity.', { icon: 'check-circle' }); }, function () {});
      return false;
    } }] });
    NX.hydrateIcons(body);
    var rec = dlg.el.querySelector('[data-act="1"]'); if (rec) rec.disabled = true;
    var gaps = 0, st = 0, i = 0, quick = NX.reducedMotion();
    (function next() {
      if (!document.body.contains(body)) return;
      if (i >= rows.length) { $('#sa-sum').textContent = 'Together: ' + plural(gaps, 'critical gap', 'critical gaps') + ' and ' + plural(st, 'step', 'steps') + ' to practise.'; if (rec) rec.disabled = false; return; }
      var x = rows[i++], el = body.querySelector('.sa-row[data-k="' + x.k + '"]'), r = x.r;
      gaps += r.gaps; st += r.steps.length;
      el.querySelector('.sa-sm').textContent = r.empty ? 'Nothing in your Vault is tied to this yet' : r.depends + ' depend on it · ' + plural(r.gaps, 'critical gap', 'critical gaps') + ' · ' + plural(r.steps.length, 'step', 'steps') + ' · about ' + mins(r.minutes);
      el.classList.add('done'); if (r.gaps) el.classList.add('hot'); el.querySelector('[data-open]').hidden = false;
      setTimeout(next, quick ? 0 : 260);
    })();
    body.addEventListener('click', function (e) { var o = e.target.closest('[data-open]'); if (!o) return; sel = { kind: 'scenario', id: o.dataset.open }; dlg.close(); paintList(); paintMain(true); });
  }

  /* ================= Custom scenario: pick anything, trace what depends on it ================= */
  /* the assistant can send someone here with what they wrote: simulator.html?custom=1&d=… (the text only fills the box; nothing runs until they press Analyse) */
  var seedText = (function () { try { var m = /[?&]d=([^&]*)/.exec(location.search); return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')).replace(/[\u0000-\u001f]/g, ' ').slice(0, 600) : ''; } catch (e) { return ''; } })();
  var KIND = { asset: 'Devices and assets', account: 'Accounts', document: 'Documents', contact: 'People' };
  function pickDialog(start) {
    var picked = (start || []).filter(function (id) { return D.node(id); }), nodes = D.graphData().nodes.filter(function (n) { return n.type !== 'person' && KIND[n.type]; });
    var ord = Object.keys(KIND); nodes.sort(function (a, b) { return ord.indexOf(a.type) - ord.indexOf(b.type) || a.label.localeCompare(b.label); });
    var body = NX.h('<div><p class="muted" style="font-size:14px;margin:0 0 14px">Pick the records, devices or accounts you would lose, up to ' + MAXPICK + '. NEXUS traces what depends on them. Nothing is declared and nobody is told.</p>' +
      '<div id="cs-ai"></div>' +
      '<div class="field"><label for="cs-q">Or choose the records yourself</label><input class="input" id="cs-q" autocomplete="off" placeholder="Phone, email, passport…"></div>' +
      '<div class="cs-picked" id="cs-picked" aria-live="polite"></div><div class="cs-list" id="cs-list" role="group" aria-label="Your records"></div>' +
      '<p class="cs-live" id="cs-live" aria-live="polite"></p>' +
      '<div class="field" style="margin-top:14px"><label for="cs-name">Name <span class="faint" style="font-weight:500">Optional</span></label><input class="input" id="cs-name" maxlength="60" autocomplete="off" placeholder="Losing my phone and email" value="' + esc(sel.kind === 'draft' ? sel.label : '') + '"></div></div>');
    var q = $('#cs-q', body), list = $('#cs-list', body), chosen = $('#cs-picked', body), live = $('#cs-live', body);
    function drawPicked() {
      chosen.innerHTML = picked.map(function (id) { var n = D.node(id); return '<button type="button" class="chip" data-x="' + esc(id) + '" aria-label="Remove ' + esc(n.label) + '">' + esc(n.label) + I('x', 13) + '</button>'; }).join('');
      NX.hydrateIcons(chosen);
      if (!picked.length) { live.textContent = 'Pick at least one.'; }
      else { var r = D.drillOf({ ids: picked }); live.innerHTML = r.empty ? 'Losing ' + (picked.length === 1 ? 'this' : 'these') + ' would not reach anything else.' : 'Losing ' + (picked.length === 1 ? 'this' : 'these') + ' reaches <b>' + plural(r.depends, 'other thing', 'other things') + '</b>' + (r.gaps ? ' and leaves <b class="hot">' + plural(r.gaps, 'critical gap', 'critical gaps') + '</b>' : '') + '.'; }
      var go = dlg && dlg.el.querySelector('[data-act="1"]'); if (go) go.disabled = !picked.length;
    }
    function drawRows() {
      var term = q.value.trim().toLowerCase(), last = '';
      var shown = nodes.filter(function (n) { return !term || (n.label + ' ' + (n.sub || '')).toLowerCase().indexOf(term) > -1; });
      list.innerHTML = shown.map(function (n) {
        var h = ''; if (n.type !== last) { last = n.type; h = '<div class="cs-h">' + KIND[n.type] + '</div>'; }
        var on = picked.indexOf(n.id) > -1;
        return h + '<label class="cs-row"><input type="checkbox" value="' + esc(n.id) + '"' + (on ? ' checked' : '') + (!on && picked.length >= MAXPICK ? ' disabled' : '') + '><span class="bx">' + I('check', 12) + '</span><span class="t">' + esc(n.label) + (n.sub ? '<small>' + esc(n.sub) + '</small>' : '') + '</span></label>';
      }).join('') || '<p class="faint" style="font-size:13px;padding:8px 2px">No record by that name.</p>';
      NX.hydrateIcons(list);
    }
    var aiStore = { sel: picked.slice(), text: seedText }, aiCard = null; seedText = '';
    aiCard = NX.scenarioAI ? NX.scenarioAI.mount($('#cs-ai', body), { review: false, store: aiStore, ids: function () { return picked; }, onChange: function (ids) {
      picked.length = 0; ids.forEach(function (id) { if (D.node(id) && picked.length < MAXPICK) picked.push(id); }); drawPicked(); drawRows();
      var nm = $('#cs-name', body), t = aiStore.res && aiStore.res.title; if (nm && t && !nm.value.trim()) { nm.value = String(t).slice(0, 60); nm.dataset.ai = '1'; }
    } }) : null;
    var dlg = NX.dialog({ title: 'Custom scenario', onClose: function () { if (aiCard) aiCard.destroy(); }, size: 'md', body: body, actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Trace impact', kind: 'primary', keepOpen: true, onClick: function (api, btn) {
      if (!picked.length) return false;
      var nm = $('#cs-name', body).value.trim();
      sel = { kind: 'draft', ids: picked.slice(), label: nm };
      api.close(); paintList(); paintMain(true); return false;
    } }] });
    list.addEventListener('change', function (e) {
      var c = e.target; if (!c.value) return; var i = picked.indexOf(c.value);
      if (c.checked && i < 0) picked.push(c.value); else if (!c.checked && i > -1) picked.splice(i, 1);
      drawPicked(); drawRows(); if (aiCard) aiCard.sync(picked);
    });
    chosen.addEventListener('click', function (e) { var x = e.target.closest('[data-x]'); if (!x) return; picked.splice(picked.indexOf(x.dataset.x), 1); drawPicked(); drawRows(); if (aiCard) aiCard.sync(picked); });
    q.addEventListener('input', drawRows);
    drawPicked(); drawRows(); setTimeout(function () { q.focus(); }, 60);
  }

  document.addEventListener('nx:state', function (e) {
    var k = e.detail && e.detail.key;
    if (k === 'drills' || k === 'refresh') { if (sel.kind === 'drill' && !NX.drills.list().some(function (d) { return d.id === sel.id; })) sel = { kind: 'scenario', id: SIX[0] }; if ($('#sd-list')) { paintList(); if (k === 'drills') paintMain(); } }
  });
  frame();
  if (/[?&]custom=1\b/.test(location.search)) setTimeout(function () { if ($('#sd-list')) pickDialog([]); }, 60);
})();
