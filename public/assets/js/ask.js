/* NEXUS — Search or ask anything (⌘K / Ctrl K).
   One overlay does two jobs: type a few letters to jump to a page, an action or a record; type a question and press Enter to get the answer
   in place, with the records it came from. It replaces the old "Find anything" page. Loaded the first time it is needed (shell.js).
   For the owner, a question turns the panel into a conversation with the NEXUS assistant (assistant.js, POST /api/assistant/chat): follow-up questions work,
   answers from documents carry page references, and nothing is invented here: the sources shown are the ones the server returned.
   "Preview as a role" (the eye in the conversation header) still uses the one-shot answer (POST /api/ask), filtered by role, as before. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, esc = NX.esc;
  var A = NX.ask = NX.ask || {};
  var HIST = function () { return 'nx.queries.' + ((NX.sess.user && NX.sess.user.id) || 'me'); };
  var QWORD = /^(who|what|when|where|why|how|which|whose|do|does|did|is|are|am|can|could|should|will|would|tell|show|find|list|give|explain)\b/i;

  var asstLoad = null;
  function loadAssistant(ok, bad) {
    if (NX.assistant && NX.assistant.open) return ok();
    if (!asstLoad) {
      asstLoad = []; var sc = document.createElement('script'); sc.src = '/assets/js/assistant.js' + (NX.ver ? '?v=' + NX.ver : '');
      sc.onload = function () { var q = asstLoad; asstLoad = null; q.forEach(function (f) { f[0](); }); };
      sc.onerror = function () { var q = asstLoad; asstLoad = null; q.forEach(function (f) { f[1](); }); };
      document.head.appendChild(sc);
    }
    asstLoad.push([ok, bad || function () {}]);
  }
  A.warm = function () { if (NX.sess.role === 'owner') loadAssistant(function () {}); };
  /* a conversation is alive on the server for 30 idle minutes; this tab remembers when it was last used so the list can offer it at once, with no jump */
  function chatAlive() { try { var t = +sessionStorage.getItem('nx.asst.' + ((NX.sess.user && NX.sess.user.id) || 'me') + '.t'); return !!t && Date.now() - t < 29 * 60000; } catch (e) { return false; } }
  function history() { return NX.ls.get(HIST(), []); }
  function remember(q) { var h = history().filter(function (x) { return x !== q; }); h.unshift(q); NX.ls.set(HIST(), h.slice(0, 5)); }
  function isQuestion(q) { q = q.trim(); return q.length > 2 && (/\?$/.test(q) || QWORD.test(q) || q.split(/\s+/).length >= 4); }
  function md(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); }
  function dateText(n) {
    if (!n.expires) return 'No expiry';
    var renew = n.cat === 'insurance' && !/travel/i.test(n.label);
    return (renew ? 'Renews ' : NX.daysUntil(n.expires) < 0 ? 'Expired ' : 'Valid until ') + NX.fmtDate(n.expires);
  }
  function kindWord(n) { return n.type === 'document' ? 'document' : D.TYPES[n.type].label.toLowerCase(); }
  function href(n) { return n.type === 'document' ? 'vault.html?open=' + encodeURIComponent(n.id) : 'graph.html?focus=' + encodeURIComponent(n.id); }

  A.show = function (q0, o) {
    o = o || {};
    var src = A.src || { pages: [], actions: [], role: NX.sess.role }, owner = src.role === 'owner';
    var existing = document.querySelector('dialog.ask');
    if (existing && existing.__ask) { if (existing.classList.contains('chat') && q0 && o.run) { existing.__ask.chat(q0); } else existing.__ask.set(q0 || '', !!o.run); return; }
    var idx = 0, shown = [], role = 'owner', busy = 0, mode = 'list', host = {};
    var dlg = NX.dialog({
      title: '', size: 'ask', onClose: function () { if (host.onLeave) { host.onLeave(); host.onLeave = null; } },
      body: '<div class="ask-row"><span class="ask-ic">' + I('search', 21) + '</span><input class="ask-in" id="ask-in" role="combobox" aria-expanded="true" aria-controls="ask-body" aria-label="Search or ask anything" placeholder="' + (owner ? 'Search your records or ask a question' : 'Jump to a page or an action') + '" autocomplete="off" spellcheck="false"><kbd class="ask-esc">esc</kbd></div><div class="ask-body" id="ask-body" role="listbox"></div>'
    });
    var d = dlg.el, inp = d.querySelector('#ask-in'), body = d.querySelector('#ask-body'), esck = d.querySelector('.ask-esc');
    d.classList.add('ask'); d.querySelector('.dlg-head').remove(); d.setAttribute('aria-label', 'Search or ask anything');
    esck.addEventListener('click', function () { dlg.close(); });

    /* swap what is under the input, easing the panel's height so it grows rather than jumps */
    function swap(html, next) {
      var h0 = d.offsetHeight; body.innerHTML = html; NX.hydrateIcons(body); mode = next || mode;
      if (NX.reducedMotion() || !d.animate) return;
      var h1 = d.offsetHeight; if (Math.abs(h1 - h0) < 2) return;
      d.style.overflow = 'hidden';
      var an = d.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 340, easing: 'cubic-bezier(.3333,0,.6667,1)' });
      an.onfinish = an.oncancel = function () { d.style.overflow = ''; };
    }

    /* ---- the list: pages, actions, records, earlier questions ---- */
    function items(q) {
      var raw = q.trim(), lq = raw.toLowerCase(), out = [], pagesF, actF;
      pagesF = src.pages.filter(function (x) { return !lq || (x.label + ' ' + (x.kw || '')).toLowerCase().indexOf(lq) > -1; }).map(function (x) { return { label: x.label, icon: x.icon, href: x.href, kind: 'Go to' }; });
      actF = src.actions.filter(function (x) { return !lq || x.label.toLowerCase().indexOf(lq) > -1; }).map(function (x) { return Object.assign({ kind: 'Action' }, x); });
      var askRow = owner && lq.length > 2 ? { label: 'Ask NEXUS: “' + raw + '”', icon: 'sparkles', ask: raw, kind: 'Ask', tone: 'ai' } : null;
      var hit = pagesF.length + actF.length > 0, q1 = isQuestion(raw);
      if (askRow && (!hit || q1)) out.push(askRow);       /* a question comes first; a word that names a page or action puts that first */
      if (!lq) out = out.concat(actF, pagesF); else out = out.concat(pagesF, actF);
      if (owner && !lq) out.unshift({ label: chatAlive() ? 'Continue your conversation' : 'Ask the NEXUS assistant', icon: 'sparkles', cont: true, kind: 'Assistant', tone: 'ai' });
      if (askRow && hit && !q1) out.push(askRow);
      if (owner && lq.length > 1) {
        D.nodes.filter(function (n) { return n.id !== 'me' && n.type !== 'person' && (n.label + ' ' + (n.sub || '')).toLowerCase().indexOf(lq) > -1; }).slice(0, 4).forEach(function (n) {
          out.splice(Math.min(out.length, (askRow && (!hit || q1) ? 1 : 0) + pagesF.length + actF.length), 0, { label: n.label, icon: D.typeIcon(n), href: href(n), kind: n.type === 'document' ? D.cat(n).label : D.TYPES[n.type].label });
        });
      }
      if (owner && !lq) {
        var h = history(); h.slice(0, 2).forEach(function (s) { out.push({ label: s, icon: 'history', ask: s, kind: 'Asked before', tone: 'ai' }); });
        D.SUGGESTIONS.filter(function (s) { return h.indexOf(s) < 0; }).slice(0, 3).forEach(function (s) { out.push({ label: s, icon: 'sparkles', ask: s, kind: 'Ask', tone: 'ai' }); });
      }
      return out.slice(0, 9);
    }
    function paintList() {
      shown = items(inp.value);
      var html = shown.length ? shown.map(function (x, i) {
        var cls = 'ask-item' + (i === idx ? ' on' : '') + (x.tone ? ' ' + x.tone : ''), inner = '<span class="ci">' + I(x.icon, 16) + '</span><span class="grow">' + esc(x.label) + '</span><small>' + esc(x.kind) + '</small>';
        return x.href ? '<a class="' + cls + '" role="option" aria-selected="' + (i === idx) + '" href="' + esc(x.href) + '" data-i="' + i + '">' + inner + '</a>' : '<button class="' + cls + '" role="option" aria-selected="' + (i === idx) + '" type="button" data-i="' + i + '">' + inner + '</button>';
      }).join('') : '<div class="ask-none">Nothing matches. Try “vault” or “emergency”' + (owner ? ', or ask a question.' : '.') + '</div>';
      if (mode === 'list' && body.firstElementChild && body.firstElementChild.classList.contains('ask-list')) { body.firstElementChild.innerHTML = html; NX.hydrateIcons(body); } else swap('<div class="ask-list">' + html + '</div>', 'list');
    }
    function pick(i) { var x = shown[i]; if (!x) return; if (x.cont) { startChat('', {}); return; } if (x.ask) { inp.value = x.ask; run(x.ask); } else location.href = x.href; }

    /* ---- the answer ---- */
    function chip(id, perm) {
      var n = D.node(id); if (!n) return '';
      return '<a class="ask-chip" href="' + esc(href(n)) + '" data-go="' + esc(id) + '">' + I(perm === 'summary' ? 'eye-off' : D.typeIcon(n), 14) + esc(n.label + ', ' + kindWord(n)) + (perm === 'summary' ? ' (summary)' : '') + '</a>';
    }
    function related(res) {
      if (role !== 'owner' || res.blocked) return '';
      var ids = (res.sources || []).filter(function (id) { var n = D.node(id); return n && n.type === 'document'; }), seed = D.node(ids[0] || ''), cat = seed ? seed.cat : null;
      var rows = ids.map(function (id) { return D.node(id); });
      if (cat) D.docs().filter(function (n) { return n.cat === cat && ids.indexOf(n.id) < 0; }).sort(function (a, b) { return (a.expires || 'z') < (b.expires || 'z') ? -1 : 1; }).forEach(function (n) { rows.push(n); });
      rows = rows.slice(0, 3); if (!rows.length) return '';
      return '<div class="ask-rel"><h3>Related records</h3>' + rows.map(function (n) {
        return '<a class="ask-rr" href="' + esc(href(n)) + '" data-go="' + esc(n.id) + '"><span class="nm"><span class="ico">' + I(D.typeIcon(n), 15) + '</span>' + esc(n.label) + '</span><span class="ask-pill"><i style="background:var(--c-' + (n.cat || 'other') + ')"></i>' + esc(D.cat(n).label) + '</span><span class="mt">' + esc(dateText(n)) + '</span></a>';
      }).join('') + '</div>';
    }
    /* ---- the conversation: the panel becomes a chat, the input moves to the bottom (assistant.js) ---- */
    host = { d: d, inp: inp, body: body, row: d.querySelector('.ask-row'), close: function () { dlg.close(); }, exit: exitChat, previewAs: previewAs, remember: remember, onLeave: null };
    function startChat(q, o2) {
      mode = 'chat'; busy++;
      loadAssistant(function () { if (!d.isConnected) return; NX.assistant.open(host, q, o2 || {}); }, function () { if (q) { mode = 'ask'; run(q, true); } else { mode = 'list'; paintList(); } });
    }
    function exitChat() {
      if (host.onLeave) { host.onLeave(); host.onLeave = null; }
      var h0 = d.offsetHeight; d.style.height = h0 + 'px'; d.classList.remove('chat', 'wide', 'busy');
      var hd = d.querySelector('.asst-head'); if (hd) hd.remove(); var sb = d.querySelector('.asst-send'); if (sb) sb.remove();
      body.className = 'ask-body'; body.setAttribute('role', 'listbox'); body.removeAttribute('aria-live'); body.removeAttribute('aria-busy'); body.removeAttribute('aria-label');
      inp.placeholder = owner ? 'Search your records or ask a question' : 'Jump to a page or an action'; inp.removeAttribute('maxlength'); inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'ask-body');
      inp.value = ''; idx = 0; mode = 'list'; body.innerHTML = ''; paintList();
      d.style.height = ''; var h1 = d.offsetHeight; d.style.height = h0 + 'px';
      if (!NX.reducedMotion() && d.animate) { var an = d.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 320, easing: 'cubic-bezier(.3333,0,.6667,1)' }); an.onfinish = an.oncancel = function () { d.style.height = ''; }; } else d.style.height = '';
      inp.focus();
    }
    function previewAs(q, r) { role = r; exitChat(); inp.value = q || ''; if (q) run(q); }
    async function run(q, legacy) {
      q = q.trim(); if (!q || !owner) return;
      if (role === 'owner' && !legacy) { startChat(q); return; }
      var my = ++busy; mode = 'ask';
      swap('<div class="ask-sm" role="status">Searching your records<span class="ask-dots"><i>.</i><i>.</i><i>.</i></span></div>', 'ask');
      var res; try { res = await D.ask(q, role); } catch (e) { res = { error: e }; }
      if (my !== busy || !d.isConnected) return;
      if (res.error) { swap('<div class="ask-sm err" role="alert">' + I('alert-circle', 15) + esc(res.error.message || 'That did not go through. Try again.') + '</div>', 'ask'); return; }
      var ids = res.sources || [], perms = res.perms || {}, ai = res.ai || { used: false }, n = ids.length;
      var note = res.blocked ? 'Shown as the ' + D.ROLES[role].label + ' role would see it.' : (role === 'owner' ? '' : 'Shown as the ' + D.ROLES[role].label + ' role would see it. ') + (ai.used ? 'Written with AI from ' : 'Built from ') + n + ' of your record' + (n === 1 ? '' : 's') + '. Every source is checked against your graph before it is shown.';
      var acts = (res.actions || []).map(function (a) { return '<a class="ask-chip go" href="' + esc(a.href) + '">' + esc(a.label) + I('arrow-right', 14) + '</a>'; }).join('');
      swap('<div class="ask-a" aria-live="polite">' + md(res.answer) + '</div>' +
        ((ids.length || acts) ? '<div class="ask-src">' + ids.map(function (id) { return chip(id, perms[id]); }).join('') + acts + '</div>' : '') +
        '<div class="ask-note"><span>' + esc(note) + '</span><button class="ask-as" type="button" id="ask-as" aria-haspopup="menu">' + I(role === 'owner' ? 'unlock' : 'lock', 12) + 'As ' + (role === 'owner' ? 'you' : esc(D.ROLES[role].label)) + I('chevron-down', 12) + '</button></div>' + related(res), 'ask');
      var as = body.querySelector('#ask-as');
      if (as) as.addEventListener('click', function () {
        NX.menu(as, [{ label: 'You (the owner), back to the conversation', tick: role === 'owner', onClick: function () { role = 'owner'; startChat('', {}); } }].concat(Object.keys(D.ROLES).map(function (r) { return { label: D.ROLES[r].label, tick: role === r, onClick: function () { role = r; run(q); } }; })), { label: 'Answer as' });
      });
      if (res.found !== false && !res.blocked) remember(q);
    }

    function set(q, go) { inp.value = q; idx = 0; if (go && owner) run(q); else paintList(); inp.focus(); inp.setSelectionRange(q.length, q.length); }
    d.__ask = { set: set, chat: function (q) { startChat(q, {}); } };
    inp.addEventListener('input', function () { if (d.classList.contains('chat')) return; idx = 0; busy++; if (role !== 'owner') role = 'owner'; paintList(); });
    inp.addEventListener('keydown', function (e) {
      if (d.classList.contains('chat') || mode === 'chat') return;
      if (mode === 'ask') { if (e.key === 'Enter') { e.preventDefault(); if (isQuestion(inp.value) || !items(inp.value).length) run(inp.value); else { mode = 'list'; paintList(); } } return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(shown.length - 1, idx + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
    });
    function mark() { body.querySelectorAll('.ask-item').forEach(function (n, i) { n.classList.toggle('on', i === idx); n.setAttribute('aria-selected', String(i === idx)); if (i === idx) n.scrollIntoView({ block: 'nearest' }); }); }
    body.addEventListener('mousemove', function (e) { var a = e.target.closest('.ask-item'); if (a && +a.dataset.i !== idx) { idx = +a.dataset.i; mark(); } });
    body.addEventListener('click', function (e) {
      var a = e.target.closest('.ask-item'); if (a && a.tagName === 'BUTTON') { pick(+a.dataset.i); return; }
      var go = e.target.closest('[data-go]'); /* a record in an answer: the page can take you there without leaving (the Atlas does), otherwise it is a normal link */
      if (go && !(e.metaKey || e.ctrlKey || e.shiftKey)) { var ev = new CustomEvent('nx:ask-go', { detail: { id: go.dataset.go }, cancelable: true }); if (!document.dispatchEvent(ev)) { e.preventDefault(); dlg.close(); } }
    });
    set(q0 || '', !!o.run);
  };
  (window.requestIdleCallback || function (f) { setTimeout(f, 1500); })(A.warm);
})();
