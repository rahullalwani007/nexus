/* NEXUS — "Explain" buttons: a short, plain-language explanation of what a page is showing (the continuity score, what losing a record reaches, upcoming
   deadlines, what each trusted contact can see, what a document says).
   It runs only when the person presses the button. The server works out every number and date from the person's own records and writes the plain
   explanation itself; when Cloud AI is on it may ask Groq to put the same facts into friendlier words, and checks the reply against the facts. This file
   only draws what the server returns. It never changes a score, a permission, a share or a record, and a page never waits for it.
   NX.aiExplain.mount(host, { kind, id, label, ready }) → { destroy() }
     kind   'score' | 'impact' | 'calendar' | 'contacts' | 'doc'      id  the record (impact, doc) or the contact (contacts, optional)
     label  the button text when Cloud AI is off (with it on, " with AI" is added)          */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, esc = NX.esc, A = NX.api;

  /* the person's own Cloud AI switch (Settings), and whether the server has a key and is answering: so a screen can say honestly what will happen */
  NX.cloudAI = function () {
    var u = D.user() || {}, p = u.prefs || {}, ai = D.ai(), cls = 'aiClassify' in p ? !!p.aiClassify : !!u.demo, on = 'aiAsk' in p ? !!p.aiAsk : cls;
    if (!on) return { on: false, text: 'Cloud AI is off, so this is worked out from your records here and goes nowhere else. You can turn it on in Settings.' };
    if (!ai.configured) return { on: false, text: 'No Groq key is set on this server, so this is worked out from your records here.' };
    if (ai.outage || !ai.available) return { on: false, text: 'The AI is switched off or paused for a moment, so this is worked out from your records here.' };
    return { on: true, text: 'Cloud AI is on. Only the facts it needs are sent, with names and numbers hidden. It explains, and you stay in charge.' };
  };

  function mount(host, o) {
    o = o || {}; var res = null, ctl = null, off = false, ran = false;
    host.classList.add('ax'); host.innerHTML = '<div class="ax-bar"><button type="button" class="btn ghost sm ax-go"></button><button type="button" class="btn ghost sm ax-stop" hidden>Cancel</button></div><p class="ax-hint"></p><div class="ax-out" aria-live="polite"></div>';
    var go = host.querySelector('.ax-go'), stop = host.querySelector('.ax-stop'), hint = host.querySelector('.ax-hint'), out = host.querySelector('.ax-out');
    function label() { var c = NX.cloudAI(); go.innerHTML = I('sparkles', 15) + (ran ? 'Explain again' : (o.label || 'Explain') + (c.on ? ' with AI' : '')); NX.hydrateIcons(go); hint.textContent = ran ? '' : c.text; hint.hidden = !hint.textContent; }
    label();

    function busy(on) { go.disabled = on; go.setAttribute('aria-busy', String(on)); stop.hidden = !on; if (!on) label(); else { go.textContent = 'Working…'; } }
    function run() {
      if (ctl) return; ctl = typeof AbortController === 'function' ? new AbortController() : { signal: undefined, abort: function () {} }; var mine = ctl; busy(true);
      out.innerHTML = '<p class="ax-wait" role="status"><span class="spin"></span>Reading your records…</p>';
      A.post('/api/ai/explain', { kind: o.kind, id: o.id == null ? undefined : o.id }, { signal: mine.signal, timeout: 40000 }).then(function (r) {
        if (off || ctl !== mine) return; ctl = null; res = r; ran = true; busy(false); paint();
      }, function (e) {
        if (off || ctl !== mine) return; ctl = null; busy(false);
        if (e && e.aborted) { out.innerHTML = '<p class="ax-note">Cancelled. Nothing was changed.</p>'; return; }
        out.innerHTML = '<p class="ax-err" role="alert">' + I('alert-circle', 15) + '<span>' + esc(e && e.message || 'This did not work. Try again.') + '</span><button type="button" class="ax-retry">Try again</button></p>'; NX.hydrateIcons(out);
      });
    }
    go.addEventListener('click', run);
    stop.addEventListener('click', function () { if (!ctl) return; var c = ctl; ctl = null; c.abort(); busy(false); out.innerHTML = '<p class="ax-note">Cancelled. Nothing was changed.</p>'; });
    host.addEventListener('click', function (e) {
      if (e.target.closest('.ax-retry')) run();
      var rf = e.target.closest('[data-refile]');
      if (rf && res && res.suggest) {
        var kind = res.suggest.kind;
        NX.busy(rf, 'Filing…', function () { return A.post('/api/docs/' + encodeURIComponent(o.id) + '/refile', { kind: kind }); }).then(function (s2) {
          D.apply(s2); NX.toast('Filed as ' + kind + '. Links and score updated.', { icon: 'check' }); document.dispatchEvent(new CustomEvent('nx:refiled', { detail: { id: o.id } }));
          res.suggest = null; paint();
        }).catch(function (er) { NX.toast(er && er.message ? er.message : 'Could not file it there.', { type: 'err' }); });
      }
    });

    function paint() {
      if (!res) { out.innerHTML = ''; return; }
      var h = '<div class="ax-head"><span class="ax-badge' + (res.mode === 'ai' ? ' ai' : '') + '">' + (res.mode === 'ai' ? 'Written with AI' : 'Plain explanation') + '</span></div>';
      h += '<p class="ax-sum">' + esc(res.summary) + '</p>';
      if (res.points && res.points.length) h += '<ul class="ax-pts">' + res.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>';
      if (res.fields && res.fields.length) h += '<dl class="ax-kv">' + res.fields.map(function (f) { return '<dt>' + esc(f.label) + '</dt><dd>' + esc(f.value) + '</dd>'; }).join('') + '</dl>';
      if (res.actions && res.actions.length) {
        var head = { score: 'What would help most, in order', impact: 'Do these first', calendar: 'In this order' }[res.kind] || 'Next';
        h += '<div class="ax-lab">' + head + '</div><ol class="ax-acts">' + res.actions.map(function (a) {
          var t = a.href ? '<a href="' + esc(a.href) + '">' + esc(a.label) + '</a>' : esc(a.label);
          return '<li><span class="ax-t">' + t + (a.gain ? ' <b class="ax-gain">+' + esc(a.gain) + ' points</b>' : '') + (a.why ? '<small>' + esc(a.why) + '</small>' : '') + '</span></li>';
        }).join('') + '</ol>';
      }
      if (res.suggest) h += '<div class="ax-sug">' + I('info', 15) + '<span>This reads like <b>' + esc(res.suggest.kind) + '</b>, but it is filed as <b>' + esc(res.suggest.current) + '</b>.' + (res.suggest.canRefile ? '' : ' (Only documents you uploaded can be filed again.)') + '</span>' + (res.suggest.canRefile ? '<button type="button" class="btn sm ghost" data-refile>File as ' + esc(res.suggest.kind) + '</button>' : '') + '</div>';
      if (res.mode !== 'ai' && res.ai && res.ai.reason) h += '<p class="ax-note">' + esc(res.ai.reason) + '</p>';
      if (res.mode === 'ai') h += '<p class="ax-note">Written by AI from your records. Dates, counts and scores are worked out here, not by the AI.</p>';
      out.innerHTML = h; NX.hydrateIcons(out);
    }
    return { destroy: function () { off = true; if (ctl) { try { ctl.abort(); } catch (e) { /* done */ } ctl = null; } } };
  }
  NX.aiExplain = { mount: mount };
})();
