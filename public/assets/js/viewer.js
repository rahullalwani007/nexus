/* NEXUS — document viewer: a drawer that slides in from the right, used everywhere a record is opened (Vault, shared records, share links).
   NX.viewer.open({ base, title, sub, cat, icon, pill, rows, details, actions, noEmbed, noSave, downloadUrl, viewerNote })
     base  — '/api/docs/<id>' for the owner, '/api/shared/<ownerId>/docs/<id>' for a trusted contact, '/api/public/links/<token>/docs/<id>' for a link
     rows  — [{ k, v, n }]: the facts under the page (what, the value, a note on the right)
   Pages are real images from the server (PDF pages, uploaded pictures, drawn sample documents). Search puts a box on each match in the page
   (the server finds the words' positions); when a file has none (a scan without OCR boxes, a text file) the search reads the text instead.
   Nothing here trusts a file's content as HTML. */
(function () {
  var NX = window.NX, I = NX.icon;
  var STEPS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3], HOME = 1;
  var cur = null;

  function closeCurrent() { if (cur) cur.close(); }

  NX.viewer = {
    /* a record can be viewed when it is a document that has a file or is a sample */
    can: function (n) { return !!n && n.type === 'document' && (n.hasFile || n.sample); },
    open: function (o) {
      closeCurrent();
      var base = o.base, st = { info: null, zoom: HOME, page: 1, mode: 'pages', text: null, hits: [], hit: -1 }, findTok = 0;
      /* what this viewer asks the server for stops the moment it is closed, so a slow preview can never arrive after you moved on */
      var life = typeof AbortController === 'function' ? new AbortController() : null, sig = life ? life.signal : undefined;
      var dlg = document.createElement('dialog');
      dlg.className = 'vw cat-' + String(o.cat || 'other').replace(/[^a-z-]/g, ''); dlg.setAttribute('aria-label', 'Document viewer');
      dlg.innerHTML =
        '<header class="vd-head"><span class="vd-ic">' + I(o.icon || 'file', 18) + '</span><div class="vd-t"><h3>' + NX.esc(o.title) + '</h3><p>' + (o.sub || '') + '</p></div>' + (o.pill ? '<span class="vd-pill">' + o.pill + '</span>' : '') +
        '<button type="button" class="vd-ib round" data-close aria-label="Close viewer (Esc)">' + I('x', 17) + '</button></header>' +
        '<div class="vd-tools"><button type="button" class="vd-ib" data-z="out" aria-label="Zoom out" data-tip="Zoom out (−)">' + I('zoom-out', 16) + '</button><button type="button" class="vd-ib" data-z="in" aria-label="Zoom in" data-tip="Zoom in (+)">' + I('zoom-in', 16) + '</button>' +
        '<span class="vw-pg" aria-live="polite"></span>' +
        '<label class="vd-find">' + I('search', 14) + '<input type="search" placeholder="Search in text" aria-label="Search in this document" autocomplete="off" spellcheck="false"><span class="vw-count" aria-live="polite"></span></label>' +
        '<button type="button" class="vd-ib" data-print aria-label="Print" data-tip="Print">' + I('printer', 16) + '</button><button type="button" class="vd-ib" data-more aria-haspopup="menu" aria-label="More" data-tip="More" hidden>' + I('more', 16) + '</button></div>' +
        '<div class="vd-view"><section class="vw-stage" tabindex="0" aria-label="Pages"><div class="vw-pages"></div></section><section class="vw-textpane" aria-label="Text of the document" hidden><pre class="vw-text"></pre></section></div>' +
        '<div class="vd-rows"></div><details class="vd-more"><summary>' + I('chevron-down', 15) + 'All details</summary><div class="vd-more-in"></div></details>' +
        (o.viewerNote ? '<p class="vw-note">' + o.viewerNote + '</p>' : '');
      document.body.appendChild(dlg); NX.hydrateIcons(dlg);
      var $ = function (s) { return dlg.querySelector(s); }, $$ = function (s) { return Array.prototype.slice.call(dlg.querySelectorAll(s)); };
      var stage = $('.vw-stage'), pages = $('.vw-pages'), tpane = $('.vw-textpane'), pre = $('.vw-text'), inp = $('.vd-find input'), cnt = $('.vw-count');

      var api = {
        el: dlg,
        close: function () {
          if (dlg.classList.contains('out')) return;
          dlg.classList.add('out'); document.body.classList.remove('vw-open', 'vw-printing'); if (life) life.abort();
          setTimeout(function () { try { dlg.close(); } catch (e) { /* closed */ } dlg.remove(); if (cur === api) cur = null; if (o.onClose) o.onClose(); }, 320);
        }
      };
      cur = api;

      /* ---------- the facts under the page, and everything else behind "All details" ---------- */
      var rowsEl = $('.vd-rows');
      rowsEl.innerHTML = (o.rows || []).map(function (r, i) { return '<div class="vd-row" style="--i:' + i + '"><span>' + NX.esc(r.k) + '</span><b>' + NX.esc(r.v) + '</b>' + (r.n ? '<em>' + NX.esc(r.n) + '</em>' : '<em></em>') + '</div>'; }).join('');
      var more = $('.vd-more'), mi = $('.vd-more-in');
      if (o.details || (o.actions && o.actions.length)) {
        mi.innerHTML = (o.details || '');
        if (o.actions && o.actions.length) {
          var bar = document.createElement('div'); bar.className = 'vw-acts';
          bar.innerHTML = o.actions.map(function (a, i) { return '<button type="button" class="btn ' + (a.kind || 'ghost') + '" data-act="' + i + '">' + a.label + '</button>'; }).join('');
          mi.appendChild(bar);
          bar.addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (!b) return; var a = o.actions[+b.dataset.act], r = a.onClick ? a.onClick(api, b) : null; if (r !== false && !a.keepOpen) api.close(); });
        }
        NX.hydrateIcons(mi);
      } else more.hidden = true;
      if (!(o.rows && o.rows.length)) rowsEl.hidden = true;

      /* ---------- zoom: a page is 300 px wide at 100%, like the prototype; more zoom scrolls inside the panel ---------- */
      function applyZoom() {
        var z = STEPS[st.zoom]; stage.style.setProperty('--z', z);
        $('[data-z="out"]').disabled = st.zoom === 0; $('[data-z="in"]').disabled = st.zoom === STEPS.length - 1;
      }
      function zoom(d) { st.zoom = d === 'fit' ? HOME : NX.clamp(st.zoom + d, 0, STEPS.length - 1); applyZoom(); }
      $('.vd-tools').addEventListener('click', function (e) {
        var z = e.target.closest('[data-z]'); if (z) return zoom(z.dataset.z === 'in' ? 1 : -1);
        if (e.target.closest('[data-print]')) return print();
        var mb = e.target.closest('[data-more]'); if (mb) return moreMenu(mb);
      });
      pages.addEventListener('dblclick', function () { st.zoom = st.zoom === HOME ? 4 : HOME; applyZoom(); });
      stage.addEventListener('wheel', function (e) { if (!e.ctrlKey) return; e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });

      /* ---------- pages ---------- */
      function pageUrl(n) { return base + '/page/' + n; }
      var io = null, vis = {}, hold = 0;
      /* The page label follows the page most in view; while a "go to page" scroll is running the observer leaves it alone so it does not flicker back. */
      function track() {
        if (io) io.disconnect();
        vis = {};
        if (!('IntersectionObserver' in window)) return;
        io = new IntersectionObserver(function (es) {
          es.forEach(function (en) { vis[+en.target.dataset.p] = en.isIntersecting ? en.intersectionRatio : 0; });
          if (Date.now() < hold) return;
          var best = 0, top = 0.3;
          Object.keys(vis).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) { if (vis[p] > top + 0.0001) { best = p; top = vis[p]; } });
          if (best && best !== st.page) setPage(best);
        }, { root: stage, threshold: [0.3, 0.6, 0.9] });
        $$('.vw-sheet').forEach(function (s) { io.observe(s); });
      }
      function setPage(n) {
        st.page = n; var total = st.info ? st.info.pages : 1;
        $('.vw-pg').textContent = st.info && st.info.kind === 'pages' && st.mode === 'pages' ? 'Page ' + n + ' of ' + total + (st.info.of > total ? ' (first ' + total + ' of ' + st.info.of + ' shown)' : '') : '';
        if (st.info && st.info.sample && !o.noSave) st.dl = { href: pageUrl(n), label: 'Save this page', file: (o.title || 'page').replace(/[^\w.-]+/g, '-') + '-page-' + n + '.svg' };
        moreBtn();
      }
      function goPage(n) {
        n = NX.clamp(n, 1, st.info ? st.info.pages : 1); var s = pages.querySelector('[data-p="' + n + '"]');
        hold = Date.now() + 700; if (s) stage.scrollTo({ top: s.offsetTop - 12, behavior: NX.reducedMotion() ? 'auto' : 'smooth' }); setPage(n);
      }
      function sheet(n, alt) {
        var s = document.createElement('figure'); s.className = 'vw-sheet loading'; s.dataset.p = n;
        var im = new Image(); im.alt = alt; im.decoding = 'async'; if (n > 2) im.loading = 'lazy';
        im.onload = function () { s.classList.remove('loading'); s.style.aspectRatio = im.naturalWidth + ' / ' + im.naturalHeight; };
        im.onerror = function () { s.classList.remove('loading'); s.classList.add('broken'); s.innerHTML = '<div class="vw-err">' + I('alert-circle', 22) + '<b>This page could not be drawn.</b><span>Try the download button, or open the original file.</span></div>'; NX.hydrateIcons(s); };
        im.src = pageUrl(n); s.appendChild(im); return s;
      }
      function renderPreview() {
        var info = st.info; pages.innerHTML = ''; stage.classList.remove('embed');
        if (info.kind === 'none') {
          pages.innerHTML = '<div class="vw-empty">' + I('file-x', 34) + '<h4>There is no file to show</h4><p>This record has details but no stored file. Add the document to the Vault to read it here.</p></div>';
        } else if (info.kind === 'pdf' && o.noEmbed) {
          pages.innerHTML = '<div class="vw-empty">' + I('file', 34) + '<h4>This PDF cannot be previewed here</h4><p>' + (o.downloadUrl ? 'Download it to read it.' : 'The owner did not allow downloads for this link.') + '</p></div>';
        } else if (info.kind === 'pdf') {
          pages.innerHTML = '<div class="vw-emb"><iframe title="' + NX.esc(o.title) + '" src="' + base + '/file#toolbar=1&navpanes=0"></iframe></div>';
          stage.classList.add('embed');
        } else if (info.kind === 'text') {
          pages.innerHTML = '';
        } else {
          for (var i = 1; i <= info.pages; i++) pages.appendChild(sheet(i, (o.title || 'Document') + ', page ' + i + ' of ' + info.pages));
          track(); setPage(1);
        }
        $$('.vd-tools [data-z]').forEach(function (b) { b.hidden = info.kind !== 'pages' && info.kind !== 'image'; });
        $$('.vd-tools [data-print]').forEach(function (b) { b.hidden = info.kind === 'none'; });
        if (info.original) st.dl = { href: base + '/file?download=1', label: 'Download the original' };
        else if (o.downloadUrl) st.dl = { href: o.downloadUrl, label: 'Download the original' };
        else if (!info.sample || o.noSave) st.dl = null;
        moreBtn();
        if (info.kind === 'text') setMode('text'); else setMode('pages');
        if (inp.value.trim().length > 1) runFind(inp.value);
        else if (o.find && String(o.find).length > 1 && !st.arrived) { st.arrived = true; st.preferPage = +o.page || 0; inp.value = String(o.find).slice(0, 80); runFind(inp.value); } /* arriving from an answer: the quoted words are already found, on the page it cited */
        else if (o.page && !st.arrived && st.info && st.info.kind === 'pages') { st.arrived = true; setTimeout(function () { if (dlg.isConnected) goPage(+o.page); }, NX.reducedMotion() ? 0 : 260); }
      }

      /* the less used tools live behind one button: read the file as text, and save it */
      function canText() { return !!st.info && st.info.kind !== 'none' && st.info.kind !== 'text'; }
      function moreBtn() { $('[data-more]').hidden = !(canText() || st.dl); }
      function moreMenu(btn) {
        var items = [];
        if (canText()) items.push({ label: st.mode === 'text' ? 'Show the pages' : 'Read as text', lead: I('file', 16), onClick: function () { setMode(st.mode === 'text' ? 'pages' : 'text'); } });
        if (st.dl) items.push({ label: st.dl.label, lead: I('download', 16), href: st.dl.href, download: !!st.dl.file });
        NX.menu(btn, items, { label: 'More', align: 'left' });
      }

      /* ---------- pages or text ---------- */
      function setMode(m) {
        st.mode = m;
        stage.hidden = m === 'text'; tpane.hidden = m !== 'text'; moreBtn();
        if (m === 'text') loadText(); else if (st.hits.length && st.hit >= 0) showHit(st.hit, true);
        setPage(st.page);
      }
      function loadText(done) {
        if (st.text !== null) { drawText(); if (done) done(); return; }
        pre.textContent = 'Reading…';
        NX.api.get(base + '/preview?text=1', { signal: sig, timeout: 45000 }).then(function (r) { st.text = r.text || ''; drawText(); if (done) done(); }, function (e) { if (e && e.aborted) return; pre.textContent = e.message; });
      }
      function drawText() {
        if (!st.text) { pre.innerHTML = '<span class="vw-none">No text was read from this file. It may be a scan, and scanned files are read automatically when Tesseract is installed on the server.</span>'; return; }
        pre.textContent = st.text; if (inp.value.trim().length > 1) markText(inp.value);
      }
      function markText(q) {
        q = q.trim(); st.hits = []; st.hit = -1;
        if (!st.text || q.length < 2) { if (st.text) pre.textContent = st.text; cnt.textContent = ''; return; }
        var re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), out = '', last = 0, m;
        while ((m = re.exec(st.text)) && st.hits.length < 500) { out += NX.esc(st.text.slice(last, m.index)) + '<mark>' + NX.esc(m[0]) + '</mark>'; last = m.index + m[0].length; st.hits.push(1); if (m[0].length === 0) re.lastIndex++; }
        pre.innerHTML = out + NX.esc(st.text.slice(last));
        if (st.hits.length) stepHit(1); else cnt.textContent = 'No match';
      }

      /* ---------- search: a box on every match in the page ---------- */
      function clearBoxes() { $$('.vd-hit').forEach(function (h) { h.remove(); }); }
      function runFind(q) {
        q = q.trim(); var tok = ++findTok; clearBoxes(); st.hits = []; st.hit = -1;
        if (q.length < 2) { cnt.textContent = ''; if (st.text) pre.textContent = st.text; if (st.back !== undefined) { st.zoom = st.back; st.back = undefined; applyZoom(); } return; }
        if (st.mode === 'text' || !st.info || (st.info.kind !== 'pages' && st.info.kind !== 'image')) { loadText(function () { markText(q); }); return; }
        NX.api.get(base + '/find?q=' + encodeURIComponent(q), { quiet: true, signal: sig, key: 'vw-find' }).then(function (r) {
          if (tok !== findTok) return;
          if (r.boxes === false) { setMode('text'); loadText(function () { markText(q); }); return; } /* no word positions for this file: search its text */
          st.hits = r.hits.map(function (h) { var s = pages.querySelector('[data-p="' + h.p + '"]'), el = document.createElement('i'); el.className = 'vd-hit'; el.setAttribute('aria-hidden', 'true');
            el.style.cssText = 'left:' + (h.x * 100) + '%;top:' + (h.y * 100) + '%;width:' + (h.w * 100) + '%;height:' + (h.h * 100) + '%'; if (s) s.appendChild(el); return el; });
          if (!st.hits.length) { cnt.textContent = 'No match'; return; }
          cnt.textContent = st.hits.length === 1 ? '1 match' : '1 of ' + st.hits.length; /* said at once, before the page steps in to the first box */
          /* a match is a few words on a small page: come in a step so it can be read, and go back when the search is cleared */
          var first = 0; if (st.preferPage) { var k = -1; st.hits.some(function (h, i) { if (+(h.parentNode && h.parentNode.dataset.p) === st.preferPage) { k = i; return true; } return false; }); if (k > -1) first = k; st.preferPage = 0; }
          if (st.zoom < 2) { st.back = st.zoom; st.zoom = 2; applyZoom(); setTimeout(function () { if (tok === findTok) showHit(first); }, NX.reducedMotion() ? 0 : 380); } else showHit(first);
        }, function () { if (tok === findTok) cnt.textContent = ''; });
      }
      function showHit(i, quiet) {
        if (st.mode === 'text') return;
        st.hits.forEach(function (h) { h.classList.remove('cur'); });
        st.hit = (i + st.hits.length) % st.hits.length; var h = st.hits[st.hit]; h.classList.add('cur');
        cnt.textContent = st.hits.length === 1 ? '1 match' : (st.hit + 1) + ' of ' + st.hits.length;
        var sh = h.parentNode, r = h.getBoundingClientRect(), sr = stage.getBoundingClientRect();
        if (!quiet || r.top < sr.top || r.bottom > sr.bottom || r.left < sr.left || r.right > sr.right) stage.scrollTo({ top: sh.offsetTop + h.offsetTop - stage.clientHeight / 2 + h.offsetHeight / 2, left: Math.max(0, sh.offsetLeft + h.offsetLeft - stage.clientWidth / 2 + h.offsetWidth / 2), behavior: NX.reducedMotion() ? 'auto' : 'smooth' });
        if (sh.dataset.p) hold = Date.now() + 700, setPage(+sh.dataset.p);
      }
      function stepHit(d) {
        if (st.mode === 'text') {
          var ms = pre.querySelectorAll('mark'); if (!ms.length) return; if (st.hit >= 0 && ms[st.hit]) ms[st.hit].classList.remove('cur');
          st.hit = (st.hit + d + ms.length) % ms.length; ms[st.hit].classList.add('cur'); ms[st.hit].scrollIntoView({ block: 'center', behavior: NX.reducedMotion() ? 'auto' : 'smooth' });
          cnt.textContent = ms.length === 1 ? '1 match' : (st.hit + 1) + ' of ' + ms.length; return;
        }
        if (st.hits.length) showHit(st.hit + d);
      }
      inp.addEventListener('input', NX.debounce(function () { runFind(inp.value); }, 160));
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); stepHit(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (inp.value) { inp.value = ''; runFind(''); } else api.close(); } /* the first Esc clears the search, the next one closes */
      });

      /* ---------- print ---------- */
      function print() {
        if (!st.info) return;
        if (st.info.kind === 'pdf') { var f = pages.querySelector('iframe'); try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { NX.toast('Use the download button, then print the file.', { type: 'info' }); } return; }
        if (st.mode === 'text' || st.info.kind === 'text') { document.body.classList.add('vw-printing'); window.print(); return; }
        $$('.vw-sheet img').forEach(function (im) { im.loading = 'eager'; });
        var ready = $$('.vw-sheet img').map(function (im) { return im.complete ? Promise.resolve() : new Promise(function (r) { im.addEventListener('load', r); im.addEventListener('error', r); }); });
        Promise.all(ready).then(function () { document.body.classList.add('vw-printing'); setTimeout(function () { window.print(); }, 50); });
      }
      window.addEventListener('afterprint', function () { document.body.classList.remove('vw-printing'); });

      /* ---------- keyboard ---------- */
      dlg.addEventListener('keydown', function (e) {
        if (e.target.closest('input, textarea, select, [contenteditable], summary') || e.ctrlKey || e.metaKey || e.altKey) return;
        if (st.mode !== 'pages') return;
        if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(1); }
        else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoom(-1); }
        else if (e.key === '0') { e.preventDefault(); zoom('fit'); }
        else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goPage(st.page + 1); }
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goPage(st.page - 1); }
        else if (e.key === 'Home') { e.preventDefault(); goPage(1); }
        else if (e.key === 'End' && st.info) { e.preventDefault(); goPage(st.info.pages); }
      });
      dlg.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) api.close(); else if (e.target === dlg) api.close(); });
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); api.close(); });

      /* ---------- go ---------- */
      document.body.classList.add('vw-open');
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      requestAnimationFrame(function () { dlg.classList.add('in'); });
      applyZoom();
      pages.innerHTML = '<div class="vw-sheet loading" style="aspect-ratio:210/297"></div>';
      NX.api.get(base + '/preview', { signal: sig, timeout: 45000 }).then(function (info) {
        st.info = info; if (!dlg.isConnected) return;
        renderPreview();
      }, function (e) {
        if (e && e.aborted) return;
        pages.innerHTML = '<div class="vw-empty">' + I('alert-circle', 34) + '<h4>Could not open this file</h4><p>' + NX.esc(e.message) + '</p></div>'; NX.hydrateIcons(pages);
      });
      return api;
    }
  };
  window.addEventListener('pagehide', closeCurrent);
})();
