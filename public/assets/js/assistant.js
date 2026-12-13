/* NEXUS — the assistant window.
   It lives inside the same overlay as Search (ask.js): ask a question and the panel turns into a conversation with the input at the bottom. The answers come from
   POST /api/assistant/chat, which keeps the conversation in server memory for 30 idle minutes. Nothing about the conversation is saved in this browser
   (only the id that names it, for this tab), and it is dropped when you sign out.
   What is shown is what the server returned: the text, the records it came from, the page references it quoted, and a plain note about whether AI wrote it.
   The words appear one by one only for the eye (the whole answer is already here), so nothing moves while they appear. */
(function () {
  var NX = window.NX, I = NX.icon, esc = NX.esc;
  var S = NX.assistant = NX.assistant || {};
  var TIP = { first: 'Ask about your documents, dates, contacts or access.' };
  var info = null, infoAt = 0;

  function rnd() { var a = new Uint8Array(9); (window.crypto || window.msCrypto).getRandomValues(a); return Array.prototype.map.call(a, function (b) { return b.toString(36).slice(-1) + (b % 7); }).join('') + Date.now().toString(36).slice(-3); }
  function key() { return 'nx.asst.' + ((NX.sess.user && NX.sess.user.id) || 'me'); }
  function convId() { var v = null; try { v = sessionStorage.getItem(key()); } catch (e) { /* private mode */ } if (!v) { v = rnd(); try { sessionStorage.setItem(key(), v); } catch (e) { /* ignore */ } } return v; }
  function stamp(on) { try { var k = key() + '.t'; if (on) sessionStorage.setItem(k, String(Date.now())); else sessionStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function forget() { stamp(false); var v = rnd(); try { sessionStorage.setItem(key(), v); } catch (e) { /* ignore */ } return v; }
  function reduced() { return NX.reducedMotion(); }

  /* a small, safe subset of markdown: paragraphs, "- " lists and **bold**. Everything is escaped first. */
  function md(text) {
    var out = [], list = null, para = [];
    function flushPara() { if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; } }
    function flushList() { if (list) { out.push('<ul>' + list.join('') + '</ul>'); list = null; } }
    function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); }
    String(text || '').split('\n').forEach(function (line) {
      var li = /^\s*[-•]\s+(.*)$/.exec(line);
      if (li) { flushPara(); (list = list || []).push('<li>' + inline(li[1]) + '</li>'); }
      else if (!line.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(inline(line)); }
    });
    flushPara(); flushList();
    return out.join('');
  }
  function plain(text) { return String(text || '').replace(/\*\*(.+?)\*\*/g, '$1'); }

  /* put the words in one by one for the eye. The full text is already in place (opacity 0), so the height never changes. */
  function reveal(el, done) {
    if (reduced()) { done && done(); return { skip: function () {} }; }
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [], n, spans = [];
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (t) {
      var frag = document.createDocumentFragment();
      t.nodeValue.split(/(\s+)/).forEach(function (p) {
        if (!p) return;
        if (/^\s+$/.test(p)) frag.appendChild(document.createTextNode(p));
        else { var s = document.createElement('span'); s.className = 'w'; s.textContent = p; frag.appendChild(s); spans.push(s); }
      });
      t.parentNode.replaceChild(frag, t);
    });
    if (spans.length > 220) { spans.forEach(function (s) { s.className = ''; }); done && done(); return { skip: function () {} }; }
    var total = Math.min(1000, 160 + spans.length * 20), t0 = performance.now(), shown = 0, raf = 0, finished = false;
    function finish() { if (finished) return; finished = true; cancelAnimationFrame(raf); spans.forEach(function (s) { s.classList.add('on'); }); done && done(); }
    function tick(now) {
      if (finished) return;
      var upto = Math.min(spans.length, Math.ceil(((now - t0) / total) * spans.length));
      for (; shown < upto; shown++) spans[shown].classList.add('on');
      if (shown >= spans.length) { finished = true; done && done(); } else raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return { skip: finish };
  }

  S.load = function (force) {
    if (!force && info && Date.now() - infoAt < 20000) return Promise.resolve(info);
    return NX.api.get('/api/assistant/start?conversation=' + encodeURIComponent(convId()), { quiet: true }).then(function (r) { info = r; infoAt = Date.now(); return r; }, function () { return info || { suggestions: [], history: [], cloud: false, reason: '' }; });
  };
  S.cached = function () { return info && Date.now() - infoAt < 20000 ? info : null; };
  function keep(m, text) { stamp(true); if (!info) return; info.history = info.history || []; info.history.push({ role: 'user', text: text }, Object.assign({ role: 'assistant' }, m)); infoAt = Date.now(); }

  /* host: { d, inp, body, row, close, exit, previewAs, remember } from ask.js */
  S.open = function (host, q, o) {
    o = o || {};
    if (host.onLeave) { host.onLeave(); host.onLeave = null; } /* opened again while already open: drop the old listeners */
    var d = host.d, inp = host.inp, body = host.body, row = host.row, cid = convId(), sending = null, last = null, wide = false, closed = false, lastQ = '';
    var already = d.classList.contains('chat');

    /* ---- structure ---- */
    var head = d.querySelector('.asst-head');
    if (!head) {
      head = document.createElement('div'); head.className = 'asst-head';
      head.innerHTML = '<button type="button" class="asst-ib back" data-a="back" aria-label="Back to search">' + I('chevron-left', 17) + '<span>Search</span></button>' +
        '<div class="asst-title"><span class="asst-mark">' + I('sparkles', 15) + '</span><b>NEXUS Assistant</b><span class="asst-pill" data-pill hidden><i></i><span></span></span></div>' +
        '<div class="asst-tools"><button type="button" class="asst-ib" data-a="as" aria-haspopup="menu" aria-label="Preview as another role" data-tip="Preview as a role">' + I('eye-off', 16) + '</button>' +
        '<button type="button" class="asst-ib" data-a="clear" aria-label="Clear conversation" data-tip="Clear">' + I('trash', 16) + '</button>' +
        '<button type="button" class="asst-ib wide-btn" data-a="wide" aria-label="Expand" data-tip="Expand">' + I('maximize', 16) + '</button>' +
        '<button type="button" class="asst-ib" data-a="close" aria-label="Close (Esc)" data-tip="Close">' + I('x', 17) + '</button></div>';
      d.querySelector('.dlg-body').insertBefore(head, d.querySelector('.dlg-body').firstChild);
    }
    var send = row.querySelector('.asst-send');
    if (!send) {
      send = document.createElement('button'); send.type = 'button'; send.className = 'asst-send'; send.setAttribute('aria-label', 'Send'); send.innerHTML = I('arrow-up', 18);
      row.appendChild(send);
    }
    var pill = head.querySelector('[data-pill]');
    function paintPill(i) { pill.hidden = false; pill.classList.toggle('on', !!i.cloud); pill.querySelector('span').textContent = i.cloud ? 'Cloud AI on' : 'On this device'; pill.title = i.cloud ? 'Questions about what a document says are written by AI. Names and ID numbers are hidden first.' : (i.reason || 'Answers are built on this device from your records.'); }

    /* ---- enter chat mode (the panel grows, the input slides to the bottom) ---- */
    if (!already) {
      var h0 = d.offsetHeight, w0 = d.offsetWidth;
      d.style.height = h0 + 'px';
      d.classList.add('chat');
      body.className = 'ask-body asst-chat'; body.removeAttribute('role'); body.setAttribute('role', 'log'); body.setAttribute('aria-live', 'polite'); body.setAttribute('aria-label', 'Conversation');
      body.innerHTML = '';
      inp.placeholder = 'Ask about your records'; inp.maxLength = 400; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-controls'); inp.setAttribute('role', 'textbox');
      d.style.height = '';
      var h1 = d.offsetHeight;
      d.style.height = h0 + 'px';
      var y1 = row.getBoundingClientRect().top - d.getBoundingClientRect().top; /* where the input lands, so it can travel there from the top instead of jumping */
      if (!reduced() && d.animate) {
        var an = d.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 420, easing: 'cubic-bezier(.3333,0,.6667,1)' });
        row.animate([{ transform: 'translateY(' + (-y1) + 'px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3333,0,.6667,1)' });
        head.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 120, easing: 'cubic-bezier(.215,.61,.355,1)', fill: 'backwards' });
        an.onfinish = an.oncancel = function () { d.style.height = ''; };
      } else d.style.height = '';
    } else { body.innerHTML = ''; }
    host.onEnter && host.onEnter();

    /* ---- pieces ---- */
    function iconFor(ref) { var t = NX.data.TYPES[ref.type]; return t ? t.icon : 'file'; }
    function chips(m) {
      var out = [], seenDoc = {};
      (m.citations || []).slice(0, 4).forEach(function (c) { seenDoc[c.id] = 1; out.push('<a class="ask-chip cite" href="' + esc(c.href) + '" data-cite="' + esc(c.id) + '" data-page="' + (c.page || '') + '" data-hl="' + esc(c.hl || '') + '" title="Open the page this came from">' + I('file', 14) + '<span>' + esc(c.label) + '</span><em>p.' + c.page + '</em></a>'); });
      var refs = (m.refs || []).filter(function (r) { return !seenDoc[r.id]; }).slice(0, out.length ? 3 : 5);
      refs.forEach(function (r) { out.push('<a class="ask-chip" href="' + esc(r.href) + '" data-go="' + esc(r.id) + '">' + I(iconFor(r), 14) + '<span>' + esc(r.label) + '</span></a>'); });
      (m.actions || []).slice(0, 3).forEach(function (a) { out.push('<a class="ask-chip go" href="' + esc(a.href) + '">' + esc(a.label) + I('arrow-right', 14) + '</a>'); });
      return out.length ? '<div class="asst-refs">' + out.join('') + '</div>' : '';
    }
    function noteText(m) {
      var a = m.ai || {};
      if (a.used) return 'Written with AI (' + String(a.model || '').replace(/^openai\//, '') + ')' + (m.citations && m.citations.length ? ', and every quote was checked against your documents' : '') + '.' + (a.hidden ? ' Names and ID numbers were hidden first.' : '');
      if (a.reason) return a.reason;
      if (m.intent === 'refused' || m.intent === 'greeting' || m.intent === 'thanks' || m.intent === 'capabilities' || m.intent === 'versions') return '';
      return m.found === false ? 'Nothing was changed.' : 'Answered on this device from your records.';
    }
    function foot(m, isLast) {
      var n = noteText(m);
      return '<div class="asst-foot"><span class="asst-note">' + (n ? esc(n) : '') + '</span><span class="asst-acts"><button type="button" class="asst-ib sm" data-a="copy" aria-label="Copy answer" data-tip="Copy">' + I('copy', 14) + '</button>' + (isLast ? '<button type="button" class="asst-ib sm" data-a="retry" aria-label="Try again" data-tip="Try again">' + I('refresh', 14) + '</button>' : '') + '</span></div>';
    }
    function botEl(m, animate, isLast) {
      var el = document.createElement('div'); el.className = 'asst-msg bot' + (m.found === false ? ' nf' : ''); if (m.id) el.dataset.id = m.id;
      el.innerHTML = '<span class="asst-av">' + I('sparkles', 14) + '</span><div class="asst-main"><div class="asst-text">' + md(m.text) + '</div>' + chips(m) + foot(m, isLast) + '</div>';
      NX.hydrateIcons(el); el._plain = plain(m.text);
      return el;
    }
    function userEl(text) { var el = document.createElement('div'); el.className = 'asst-msg user'; el.innerHTML = '<div class="asst-bub">' + esc(text) + '</div>'; return el; }
    function typingEl() { var el = document.createElement('div'); el.className = 'asst-msg bot typing'; el.setAttribute('role', 'status'); el.setAttribute('aria-label', 'Thinking'); el.innerHTML = '<span class="asst-av">' + I('sparkles', 14) + '</span><div class="asst-main"><div class="asst-dots"><i></i><i></i><i></i></div></div>'; NX.hydrateIcons(el); return el; }
    function suggEl(list) { if (!list || !list.length) return null; var el = document.createElement('div'); el.className = 'asst-sugg'; el.innerHTML = list.slice(0, 3).map(function (s) { return '<button type="button" class="asst-s" data-q="' + esc(s) + '">' + esc(s) + '</button>'; }).join(''); return el; }
    function scrollEnd(el) {
      var top = el ? el.offsetTop : body.scrollHeight, h = el ? el.offsetHeight : 0, view = body.clientHeight, to = h > view - 60 ? top - 10 : top + h - view + 28;
      body.scrollTo({ top: Math.max(0, to), behavior: reduced() ? 'auto' : 'smooth' });
    }
    function clearSugg() { var s = body.querySelector('.asst-sugg'); if (s) s.remove(); }
    function clearRetry() { body.querySelectorAll('.asst-msg.bot [data-a="retry"]').forEach(function (b) { b.remove(); }); }

    function welcome(i) {
      var el = document.createElement('div'); el.className = 'asst-hello';
      el.innerHTML = '<span class="asst-badge">' + I('sparkles', 22) + '</span><h3>What would you like to know?</h3><p>' + esc(TIP.first) + ' I never change anything, and I say so when I cannot find something.</p>' +
        '<div class="asst-grid">' + (i.suggestions || []).slice(0, 6).map(function (s) { return '<button type="button" class="asst-s" data-q="' + esc(s) + '">' + I('sparkles', 14) + '<span>' + esc(s) + '</span></button>'; }).join('') + '</div>';
      NX.hydrateIcons(el); return el;
    }

    /* ---- sending ---- */
    function setBusy(on) {
      d.classList.toggle('busy', on); body.setAttribute('aria-busy', String(on));
      send.innerHTML = on ? I('stop', 16) : I('arrow-up', 18); send.setAttribute('aria-label', on ? 'Stop' : 'Send'); send.classList.toggle('stop', on);
      send.disabled = !on && !inp.value.trim();
    }
    function fail(text) {
      var el = document.createElement('div'); el.className = 'asst-msg bot err'; el.setAttribute('role', 'alert'); el.innerHTML = '<span class="asst-av">' + I('alert-circle', 14) + '</span><div class="asst-main"><div class="asst-text"><p>' + esc(text) + '</p></div><div class="asst-foot"><span class="asst-note"></span><span class="asst-acts"><button type="button" class="asst-ib sm" data-a="again" aria-label="Try again" data-tip="Try again">' + I('refresh', 14) + '</button></span></div></div>';
      NX.hydrateIcons(el); return el;
    }
    function ask(text, opt) {
      opt = opt || {}; text = String(text || '').trim(); if (!text || sending) return;
      var hello = body.querySelector('.asst-hello'); if (hello) hello.remove();
      clearSugg(); clearRetry();
      if (opt.retry) { var bots = body.querySelectorAll('.asst-msg.bot'); if (bots.length) bots[bots.length - 1].remove(); if (info && info.history) info.history.splice(-2, 2); }
      else if (!opt.again) body.appendChild(userEl(text));
      lastQ = text; inp.value = ''; var ty = typingEl(); body.appendChild(ty); scrollEnd(ty);
      var ac = new AbortController(), t0 = Date.now(), skipNow = false, slow = false; sending = { ac: ac, phase: 'fetch' }; setBusy(true);
      var limit = setTimeout(function () { slow = true; ac.abort(); }, 45000); /* the server answers within about 25 s even when the AI is slow; past 45 s something is wrong, and the person is told instead of waiting for ever */
      fetch('/api/assistant/chat', { method: 'POST', credentials: 'same-origin', signal: ac.signal, headers: { 'X-Requested-With': 'nexus', 'Content-Type': 'application/json', 'X-TZ-Offset': String(new Date().getTimezoneOffset()) }, body: JSON.stringify({ message: text, conversation: cid, retry: !!opt.retry }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401) { location.reload(); throw new Error('signed out'); } if (!r.ok) throw new Error(j.error || 'That did not go through. Try again.'); return j; }); })
        .then(function (m) {
          clearTimeout(limit);
          if (closed || !sending) return;
          sending.phase = 'reveal'; sending.skip = function () { skipNow = true; };
          var wait = Math.max(0, 300 - (Date.now() - t0)); /* an instant reply still shows the dots for a moment, so it reads as an answer and not a flash */
          return new Promise(function (res) { setTimeout(res, reduced() ? 0 : wait); }).then(function () {
            if (closed || !sending) return;
            ty.remove(); var el = botEl(m, true, true); body.appendChild(el); last = m; lastQ = text; keep(m, text); if (host.remember && m.found !== false) host.remember(text);
            var sg = suggEl(m.suggestions); if (sg) body.appendChild(sg);
            var rv = reveal(el.querySelector('.asst-text'), function () { if (sending) { sending = null; setBusy(false); } el.classList.add('done'); });
            sending.skip = rv.skip; if (skipNow) rv.skip(); scrollEnd(el);
          });
        })
        .catch(function (e) {
          clearTimeout(limit);
          if (slow) { e = new Error('NEXUS took too long to answer. Try again in a moment.'); }
          else if (e && e.name === 'AbortError') { ty.remove(); sending = null; setBusy(false); var s = document.createElement('div'); s.className = 'asst-stopped'; s.innerHTML = 'Stopped. <button type="button" data-a="again">Try again</button>'; body.appendChild(s); scrollEnd(s); return; }
          if (closed) return;
          ty.remove(); sending = null; setBusy(false); var er = fail(e && e.message && e.message !== 'Failed to fetch' ? e.message : 'Cannot reach the NEXUS server. Check that it is running and try again.'); body.appendChild(er); scrollEnd(er);
        });
    }
    function stop() { if (!sending) return; if (sending.phase === 'fetch') sending.ac.abort(); else if (sending.skip) sending.skip(); }

    /* ---- events ---- */
    var onInput = function () { send.disabled = !sending && !inp.value.trim(); };
    inp.addEventListener('input', onInput);
    var onKey = function (e) { if (e.key === 'ArrowUp' && !inp.value && lastQ) { e.preventDefault(); inp.value = lastQ; onInput(); inp.setSelectionRange(lastQ.length, lastQ.length); return; } if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (sending) return; ask(inp.value); } };
    inp.addEventListener('keydown', onKey);
    send.addEventListener('click', function () { if (sending) stop(); else ask(inp.value); inp.focus(); });
    function copy(text, btn) {
      var ok = function () { btn.innerHTML = I('check', 14); setTimeout(function () { btn.innerHTML = I('copy', 14); }, 1400); NX.toast('Copied', { type: 'ok' }); };
      function old() { var t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'; document.body.appendChild(t); t.select(); var done = false; try { done = document.execCommand('copy'); } catch (e) { /* ignore */ } t.remove(); inp.focus(); if (done) ok(); else NX.toast('Could not copy. Select the text and copy it.', { type: 'err' }); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, old); else old();
    }
    function onBody(e) {
      var b = e.target.closest('[data-a]'), sq = e.target.closest('[data-q]'), cite = e.target.closest('[data-cite]');
      if (sq) { ask(sq.dataset.q); return; }
      if (cite && !(e.metaKey || e.ctrlKey || e.shiftKey) && NX.hooks && NX.hooks.openCite && NX.hooks.openCite(cite.dataset.cite, +cite.dataset.page || 0, cite.dataset.hl || '')) { e.preventDefault(); host.close(); return; }
      if (!b) return;
      if (b.dataset.a === 'copy') { var m = b.closest('.asst-msg'); copy(m._plain || m.querySelector('.asst-text').innerText, b); }
      else if (b.dataset.a === 'retry') { if (lastQ) ask(lastQ, { retry: true }); }
      else if (b.dataset.a === 'again') { var x = b.closest('.asst-stopped, .asst-msg.err'); if (x) x.remove(); if (lastQ) ask(lastQ, { again: true }); }
    }
    body.addEventListener('click', onBody);
    function onHead(e) {
      var b = e.target.closest('[data-a]'); if (!b) return;
      var a = b.dataset.a;
      if (a === 'close') host.close();
      else if (a === 'back') { stop(); host.exit(); }
      else if (a === 'clear') { stop(); clearConv(); }
      else if (a === 'wide') { wide = !wide; d.classList.toggle('wide', wide); b.innerHTML = I(wide ? 'minimize' : 'maximize', 16); b.setAttribute('aria-label', wide ? 'Shrink' : 'Expand'); b.dataset.tip = wide ? 'Shrink' : 'Expand'; setTimeout(function () { body.scrollTop = body.scrollHeight; }, 30); }
      else if (a === 'as') {
        var roles = Object.keys(NX.data.ROLES);
        NX.menu(b, roles.map(function (r) { return { label: NX.data.ROLES[r].label, onClick: function () { stop(); host.previewAs(lastQ || (last && last.q) || '', r); } }; }), { label: 'Preview the last question as' });
      }
    }
    head.onclick = onHead;
    function clearConv() {
      NX.api.post('/api/assistant/clear', { conversation: cid }, { quiet: true }).catch(function () { /* the server forgets it after 30 idle minutes anyway */ });
      cid = forget(); last = null; lastQ = ''; info = null; body.innerHTML = '';
      S.load(true).then(function (i) { if (closed) return; paintPill(i); body.appendChild(welcome(i)); });
      inp.focus();
    }
    host.onLeave = function () {
      closed = true; if (sending && sending.ac) sending.ac.abort(); sending = null;
      inp.removeEventListener('input', onInput); inp.removeEventListener('keydown', onKey); body.removeEventListener('click', onBody); head.onclick = null;
    };
    host.askQuestion = function (t) { ask(t); };
    host.lastQuestion = function () { return lastQ; };

    /* ---- first paint: the earlier conversation (after a page change), or the welcome ---- */
    onInput(); setBusy(false);
    function firstPaint(i) {
      if (closed) return; paintPill(i);
      var hist = i.history || [];
      if (hist.length && !o.fresh) {
        var lastBot = -1; hist.forEach(function (m, k) { if (m.role === 'assistant') lastBot = k; });
        hist.forEach(function (m, k) { var el = m.role === 'user' ? userEl(m.text) : botEl(m, false, k === lastBot); if (m.role === 'user') lastQ = m.text; else last = m; if (m.role === 'assistant') el.classList.add('done'); body.appendChild(el); });
        if (lastBot > -1 && !q) { var sg = suggEl(hist[lastBot].suggestions); if (sg) body.appendChild(sg); }
        body.scrollTop = body.scrollHeight;
      } else if (!q) body.appendChild(welcome(i));
      if (q) ask(q);
      inp.focus();
    }
    var c0 = already ? null : S.cached();
    if (c0) firstPaint(c0); else S.load(false).then(firstPaint);
  };

})();
