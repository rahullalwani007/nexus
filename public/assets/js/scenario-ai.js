/* NEXUS — "Describe what happened".
   A text box and an "Analyse with AI" button that turn a few plain sentences into a set of the owner's own records, for the Custom scenario in the
   Emergency Hub and in Scenario Drills. The server reads the description (with Groq when Cloud AI is on and reachable, and without it otherwise),
   and this file shows what came back: the records it suggests (ticked, so the person can untick or add), the places where a word fits several records
   (it asks which), and the things that are not in the Vault at all.
   Nothing here declares, notifies, shares or changes anything. What a loss reaches, and the recovery checklist, come from the Atlas graph through
   NX.data.simulateLoss, exactly as in the drills; the AI never writes them.
   NX.scenarioAI.mount(host, { review, ids, onChange, store, useReason }) → { sync(ids), destroy() }
     review    true in the Emergency Hub: the card also lists the records, lets one be added, and traces the impact and the checklist itself.
               false in Scenario Drills: the dialog already has its own list and Trace impact button, so the card only suggests and ticks.
     ids()     the records already chosen (Scenario Drills)       onChange(ids)  called whenever the chosen records change
     store     an object the card keeps its text, answer and choice in, so a page that redraws it does not lose them
     useReason(title)  Emergency Hub: put the suggested title in the "What is happening?" box (the person still declares in the usual way) */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, esc = NX.esc, MAX = 12, seq = 0;
  var KIND_ICON = { asset: 'box', account: 'wallet', document: 'file' };
  var PHASE = { secure: 'Secure', replace: 'Replace', notify: 'Tell people', update: 'Update NEXUS' };

  /* the person's own Cloud AI switch (Settings), and whether the server has a key: so the card says honestly what will happen to the text */
  function cloud() { return NX.cloudAI(); }

  function mount(host, o) {
    o = o || {}; var st = o.store || {}, n = ++seq, review = !!o.review;
    var sel = (st.sel || (o.ids ? o.ids() : []) || []).slice(), res = st.res || null, ctl = null, off = false;
    var tid = 'ds-t' + n;
    host.innerHTML = '<section class="sa" aria-label="Describe what happened">' +
      '<label class="ds-l" for="' + tid + '">Describe what happened</label>' +
      '<textarea class="input ds-text" id="' + tid + '" rows="3" maxlength="600" placeholder="For example: my phone was stolen on the train and I am still signed in to my email and UPI"></textarea>' +
      '<div class="ds-bar"><button type="button" class="btn primary ds-go">' + I('sparkles', 16) + 'Analyse with AI</button><button type="button" class="btn ghost ds-stop" hidden>Cancel</button><span class="ds-n faint" aria-hidden="true"></span></div>' +
      '<p class="ds-hint"></p><div class="ds-out" aria-live="polite"></div></section>';
    NX.hydrateIcons(host);
    var $ = function (s) { return host.querySelector(s); }, ta = $('#' + tid), go = $('.ds-go'), stop = $('.ds-stop'), out = $('.ds-out'), cnt = $('.ds-n'), hint = $('.ds-hint');
    ta.value = st.text || ''; hint.textContent = cloud().text;
    function count() { var l = ta.value.length; cnt.textContent = l > 480 ? (600 - l) + ' left' : ''; go.disabled = ta.value.trim().length < 4 && !ctl; }
    ta.addEventListener('input', function () { st.text = ta.value; count(); });
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } });
    count();

    function save() { st.sel = sel.slice(); st.res = res; st.text = ta.value; }
    function changed() { save(); if (o.onChange) o.onChange(sel.slice()); }
    function node(id) { return D.node(id); }

    /* ---- asking ---- */
    function busy(on) {
      go.disabled = on; go.setAttribute('aria-busy', String(on)); go.innerHTML = on ? 'Analysing…' : I('sparkles', 16) + 'Analyse with AI'; NX.hydrateIcons(go);
      stop.hidden = !on; if (!on) count();
    }
    function run() {
      var text = ta.value.trim(); if (text.length < 4 || ctl) return;
      var key = text + '|' + cloud().on; if (res && st.last === key) { out.scrollIntoView && out.scrollIntoView({ block: 'nearest' }); return; } /* the same words, the same answer: do not ask (or send anything) again */
      ctl = typeof AbortController === 'function' ? new AbortController() : { signal: undefined, abort: function () {} }; var mine = ctl; busy(true); out.innerHTML = '<p class="ds-wait" role="status"><span class="spin"></span>Reading your description and matching it to your records…</p>';
      NX.api.post('/api/scenario/analyse', { text: text }, { signal: mine.signal, timeout: 40000 }).then(function (r) {
        if (off || ctl !== mine) return; ctl = null; busy(false);
        if (r && r.cancelled) { out.innerHTML = ''; return; }
        res = r; st.last = key; sel = r.direct.map(function (x) { return x.id; }).filter(node).slice(0, MAX); hint.textContent = cloud().text; paint(); changed();
      }, function (e) {
        if (off || ctl !== mine) return; ctl = null; busy(false);
        if (e && e.aborted) { out.innerHTML = '<p class="ds-note">Cancelled. Nothing was changed.</p>'; return; }
        out.innerHTML = '<p class="ds-err" role="alert">' + I('alert-circle', 15) + '<span>' + esc(e && e.message || 'This did not work. Try again.') + '</span><button type="button" class="ds-retry">Try again</button></p>'; NX.hydrateIcons(out);
      });
    }
    go.addEventListener('click', run);
    stop.addEventListener('click', function () { if (ctl) { var c = ctl; ctl = null; c.abort(); busy(false); out.innerHTML = '<p class="ds-note">Cancelled. Nothing was changed.</p>'; } });
    host.addEventListener('click', function (e) { if (e.target.closest('.ds-retry')) run(); });

    /* ---- showing the answer ---- */
    function rowOf(x, on) {
      var chosen = sel.indexOf(x.id) > -1, full = !chosen && sel.length >= MAX;
      return '<label class="cs-row ds-row"><input type="checkbox" value="' + esc(x.id) + '"' + (chosen ? ' checked' : '') + (full ? ' disabled' : '') + '><span class="bx">' + I('check', 12) + '</span>' +
        '<span class="ds-ic" aria-hidden="true">' + I(KIND_ICON[x.type] || 'file', 15) + '</span><span class="t">' + esc(x.label) + '<small>' + esc(x.kind) + (x.why ? ' · ' + esc(x.why) : '') + '</small></span></label>';
    }
    function paint() {
      if (!res) { out.innerHTML = ''; return; }
      var h = '', ai = res.ai || {};
      h += '<div class="ds-head"><span class="ds-read">' + I('check-circle', 15) + '<span>Reading it as <b>' + esc(res.title) + '</b></span></span><span class="ds-badge' + (res.mode === 'ai' ? ' ai' : '') + '">' + (res.mode === 'ai' ? 'Matched with AI' : 'Matched without AI') + '</span></div>';
      if (res.mode !== 'ai' && ai.reason) h += '<p class="ds-note">' + I('info', 14) + '<span>' + esc(ai.reason) + '</span></p>';
      if (res.mode === 'ai' && ai.meta && ai.meta.dropped) h += '<p class="ds-note">' + I('info', 14) + '<span>The AI named ' + ai.meta.dropped + (ai.meta.dropped === 1 ? ' record' : ' records') + ' that are not in your Vault. ' + (ai.meta.dropped === 1 ? 'It was' : 'They were') + ' left out.</span></p>';
      if (res.none) h += '<p class="ds-empty">Nothing in your Vault matched that. Try naming the thing, for example “phone”, “passport” or “car”, or choose records yourself' + (review ? ' below' : ' in the list under this box') + '.</p>';
      if (res.direct.length) h += '<div class="ds-lab">Directly affected <small>named by you, ticked for you</small></div><div class="ds-list" data-g="direct">' + res.direct.map(rowOf).join('') + '</div>';
      if (res.maybe.length) h += '<div class="ds-lab">Possibly affected <small>suggestions, not ticked: tick any that were involved</small></div><div class="ds-list" data-g="maybe">' + res.maybe.map(rowOf).join('') + '</div>';
      res.ambiguous.forEach(function (g, i) { h += '<div class="ds-lab">Which did you mean by “' + esc(g.phrase) + '”? <small>tick all that apply</small></div><div class="ds-list" data-g="amb' + i + '">' + g.options.map(rowOf).join('') + '</div>'; });
      if (res.unmatched.length) h += '<p class="ds-note">' + I('info', 14) + '<span>Not in your Vault: <b>' + res.unmatched.map(esc).join(', ') + '</b>. Add ' + (res.unmatched.length === 1 ? 'it' : 'them') + ' in the Vault or the Atlas if you want ' + (res.unmatched.length === 1 ? 'it' : 'them') + ' traced.</span></p>';
      if (review) h += reviewBlock() + '<div class="ds-live" aria-live="polite"></div><div class="ds-trace" hidden></div>';
      out.innerHTML = h; NX.hydrateIcons(out); live();
    }
    function reviewBlock() {
      var shown = {}; [res.direct, res.maybe].concat(res.ambiguous.map(function (g) { return g.options; })).forEach(function (a) { a.forEach(function (x) { shown[x.id] = 1; }); });
      var extra = sel.filter(function (id) { return !shown[id] && node(id); }), rest = D.graphData().nodes.filter(function (x) { return (x.type === 'document' || x.type === 'asset' || x.type === 'account') && sel.indexOf(x.id) < 0; });
      var h = '';
      if (extra.length) h += '<div class="ds-lab">Added by you</div><div class="ds-list" data-g="extra">' + extra.map(function (id) { var x = node(id); return rowOf({ id: id, label: x.label, type: x.type, kind: x.type === 'document' ? NX.engine.catLabel(x.cat) : (D.TYPES[x.type] || {}).label || x.type, why: '' }); }).join('') + '</div>';
      h += '<div class="ds-add"><label for="' + tid + '-add">Add another record</label><select class="input" id="' + tid + '-add"><option value="">Choose a record…</option>' +
        ['document', 'asset', 'account'].map(function (t) { var a = rest.filter(function (x) { return x.type === t; }).sort(function (p, q) { return p.label.localeCompare(q.label); }); return a.length ? '<optgroup label="' + ({ document: 'Documents', asset: 'Devices and assets', account: 'Accounts' })[t] + '">' + a.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.label) + '</option>'; }).join('') + '</optgroup>' : ''; }).join('') + '</select></div>';
      return h + '<div class="ds-go2"><button type="button" class="btn primary ds-trace-go"' + (sel.length ? '' : ' disabled') + '>Trace impact</button></div>';
    }
    function live() {
      var el = out.querySelector('.ds-live'); if (!el) return;
      if (!sel.length) { el.textContent = 'Tick at least one record to see what it reaches.'; } else {
        var r = D.drillOf({ ids: sel }); el.innerHTML = r.empty ? 'Losing ' + (sel.length === 1 ? 'this' : 'these') + ' would not reach anything else.' : 'Losing ' + (sel.length === 1 ? 'this' : 'these') + ' reaches <b>' + r.depends + (r.depends === 1 ? ' other thing' : ' other things') + '</b>' + (r.gaps ? ' and leaves <b class="hot">' + r.gaps + (r.gaps === 1 ? ' critical gap' : ' critical gaps') + '</b>' : '') + '.';
      }
      var t = out.querySelector('.ds-trace-go'); if (t) t.disabled = !sel.length;
    }
    out.addEventListener('change', function (e) {
      var c = e.target; if (c.id === tid + '-add') { if (c.value && sel.indexOf(c.value) < 0 && sel.length < MAX) { sel.push(c.value); changed(); paint(); } return; }
      if (!c.value || c.type !== 'checkbox') return; var i = sel.indexOf(c.value);
      if (c.checked && i < 0 && sel.length < MAX) sel.push(c.value); else if (!c.checked && i > -1) sel.splice(i, 1);
      changed(); out.querySelectorAll('.ds-list input[type=checkbox]').forEach(function (b) { if (b.value === c.value) b.checked = sel.indexOf(c.value) > -1; if (!b.checked) b.disabled = sel.length >= MAX; else b.disabled = false; });
      var tr = out.querySelector('.ds-trace'); if (tr && !tr.hidden) tr.hidden = true; /* the picture below belonged to the old choice */
      live();
    });

    /* ---- Emergency Hub: what the loss reaches, and the checklist (from the graph, never from the AI) ---- */
    function trace() {
      var r = D.simulateLoss(sel), box = out.querySelector('.ds-trace'); if (!box) return;
      var lab = function (id) { var x = node(id); return x ? esc(x.label) : esc(id); }, d1 = r.affected.filter(function (a) { return a.depth === 1; }), d2 = r.affected.filter(function (a) { return a.depth === 2; });
      var more = function (l) { return l.length > 8 ? '<li class="faint">and ' + (l.length - 8) + ' more, all in the checklist below</li>' : ''; };
      var li = function (a) { return '<li>' + lab(a.id) + '<small>' + esc(a.rel) + ' ' + lab(a.via) + (a.crit ? ' · <b class="hot">Critical</b>' : '') + '</small></li>'; };
      var h = '<h4>What this reaches</h4><p class="ds-roots"><b>Directly missing:</b> ' + r.roots.map(lab).join(', ') + '</p>';
      if (!r.affected.length) h += '<p class="ds-note">' + I('info', 14) + '<span>Nothing else in your Atlas hangs off these.</span></p>';
      else {
        h += '<div class="ds-cols"><div><div class="ds-lab">Depends on what was lost <small>' + d1.length + '</small></div><ul class="ds-ul">' + (d1.slice(0, 8).map(li).join('') + more(d1) || '<li class="faint">None</li>') + '</ul></div>' +
          '<div><div class="ds-lab">Indirectly dependent <small>' + d2.length + '</small></div><ul class="ds-ul">' + (d2.slice(0, 8).map(li).join('') + more(d2) || '<li class="faint">None</li>') + '</ul></div></div>';
      }
      if (r.risks.length) h += '<div class="ds-lab">Watch for</div><ul class="ds-ul ds-risks">' + r.risks.slice(0, 5).map(function (k) { return '<li' + (k.sev === 'high' ? ' class="hi"' : '') + '>' + esc(k.text) + '</li>'; }).join('') + '</ul>';
      var no = 0, steps = '';
      r.phases.forEach(function (p) {
        var list = p.steps.slice().sort(function (a, b) { return (b.crit ? 1 : 0) - (a.crit ? 1 : 0); }); if (!list.length) return;
        steps += '<li class="ds-ph">' + esc(PHASE[p.id] || p.label) + '</li>' + list.map(function (s) { no++; return '<li class="ds-step' + (s.crit ? ' crit' : '') + '"><span class="no">' + no + '</span><span class="t">' + esc(s.t) + (s.crit ? ' <b class="hot">Critical</b>' : '') + '<small>' + esc(s.why) + (s.eta ? ' · about ' + esc(s.eta) : '') + '</small></span></li>'; }).join('');
      });
      h += '<h4>Recovery checklist, in the order to do it</h4><ol class="ds-steps">' + steps + '</ol><p class="ds-note">' + I('info', 14) + '<span>This is advice only. Nothing has been declared and nobody has been told. To declare an emergency, finish the form and confirm it yourself.</span></p>';
      if (o.useReason) h += '<button type="button" class="btn ghost ds-use">Use “' + esc(res.title) + '” as what is happening</button>';
      box.innerHTML = h; box.hidden = false; NX.hydrateIcons(box); box.scrollIntoView && box.scrollIntoView({ block: 'nearest', behavior: NX.reducedMotion() ? 'auto' : 'smooth' });
    }
    out.addEventListener('click', function (e) {
      if (e.target.closest('.ds-trace-go')) trace();
      if (e.target.closest('.ds-use') && o.useReason) { o.useReason(res.title); NX.toast('Added to “What is happening?”. Nothing is declared until you press Declare.', { type: 'info' }); }
    });

    if (res) paint();
    return {
      sync: function (ids) { sel = ids.slice(); st.sel = sel.slice(); if (res) { out.querySelectorAll('.ds-list input[type=checkbox]').forEach(function (b) { b.checked = sel.indexOf(b.value) > -1; b.disabled = !b.checked && sel.length >= MAX; }); live(); } },
      destroy: function () { off = true; if (ctl) { try { ctl.abort(); } catch (e) { /* done */ } ctl = null; } }
    };
  }
  NX.scenarioAI = { mount: mount, cloud: cloud };
})();
