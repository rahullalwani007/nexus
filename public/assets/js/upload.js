/* NEXUS — upload with review: Scan → Review & edit → Approve.
   A file is sent to /api/docs/analyse, which reads it and keeps it (encrypted, not in the graph) for an hour. The person sees what was found, next to the
   page with a box on each fact that was read, fixes anything, and only "Approve & Save to Vault" files it (POST /api/docs/pending/<id>/approve).
   NX.review.open({ files, onDone(snapshot), onClose() }) — files may be empty: the modal then asks for them.
   NX.datePick(anchor, { value, hints, onPick, clearable }) — the small calendar popover the review uses (and anything else may). */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, E = NX.engine;
  var DAY = 864e5, MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], WK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var isoOf = function (y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); };
  var todayIso = function () { var t = new Date(); return isoOf(t.getFullYear(), t.getMonth(), t.getDate()); };
  var sizeOf = function (b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; };

  /* ---------- date picker: a month grid in a popover, with the dates found on the page offered first ---------- */
  var openDp = null;
  NX.datePick = function (anchor, opt) {
    if (openDp) openDp.close(true);
    opt = opt || {};
    var cur = opt.value && /^\d{4}-\d{2}-\d{2}/.test(opt.value) ? opt.value.slice(0, 10) : todayIso(), vy = +cur.slice(0, 4), vm = +cur.slice(5, 7) - 1, focusIso = cur, done = false;
    var prevFocus = document.activeElement, el = document.createElement('div');
    el.className = 'dp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Choose a date');
    NX.modalHost().appendChild(el);
    function draw(keepFocus) {
      var first = new Date(vy, vm, 1), lead = (first.getDay() + 6) % 7, days = new Date(vy, vm + 1, 0).getDate(), t = todayIso(), cells = '';
      for (var i = 0; i < lead; i++) cells += '<span></span>';
      for (var d = 1; d <= days; d++) {
        var iso = isoOf(vy, vm, d), dt = new Date(vy, vm, d);
        cells += '<button type="button" class="dp-d' + (iso === opt.value ? ' on' : '') + (iso === t ? ' today' : '') + (opt.hints && opt.hints.some(function (h) { return h.iso === iso; }) ? ' hint' : '') + '" data-iso="' + iso + '" tabindex="' + (iso === focusIso ? 0 : -1) + '" aria-label="' + dt.toDateString() + (iso === t ? ', today' : '') + '"' + (iso === opt.value ? ' aria-pressed="true"' : '') + '>' + d + '</button>';
      }
      el.innerHTML =
        (opt.hints && opt.hints.length ? '<div class="dp-hints"><span>On the page</span>' + opt.hints.map(function (h) { return '<button type="button" data-iso="' + h.iso + '" class="' + (h.iso === opt.value ? 'on' : '') + '">' + NX.esc(NX.fmtDate(h.iso)) + '</button>'; }).join('') + '</div>' : '') +
        '<div class="dp-top"><button type="button" class="dp-nav" data-m="-1" aria-label="Previous month">' + I('chevron-left', 16) + '</button><b aria-live="polite">' + MON[vm] + ' ' + vy + '</b><button type="button" class="dp-nav" data-m="1" aria-label="Next month">' + I('chevron-right', 16) + '</button></div>' +
        '<div class="dp-wk" aria-hidden="true">' + WK.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div><div class="dp-grid" role="grid">' + cells + '</div>' +
        (opt.clearable ? '<div class="dp-foot"><button type="button" class="link-btn" data-clear>No date</button></div>' : '');
      NX.hydrateIcons(el);
      if (keepFocus) { var f = el.querySelector('.dp-d[tabindex="0"]'); if (f) f.focus({ preventScroll: true }); }
    }
    function place() {
      var r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      var left = Math.max(12, Math.min(r.left, vw - w - 12)), top = r.bottom + 8; if (top + h > vh - 12) top = Math.max(12, r.top - h - 8);
      el.style.left = left + 'px'; el.style.top = top + 'px';
    }
    function close(quiet) {
      if (done) return; done = true; openDp = null; document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', onResize);
      el.classList.add('out'); setTimeout(function () { el.remove(); }, NX.reducedMotion() ? 0 : 140); if (!quiet && prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
    }
    function onResize() { close(true); }
    function away(e) { if (!el.contains(e.target)) close(anchor.contains(e.target) ? false : true); }
    function move(days) { var t = new Date(focusIso + 'T12:00:00'); t.setDate(t.getDate() + days); focusIso = isoOf(t.getFullYear(), t.getMonth(), t.getDate()); vy = t.getFullYear(); vm = t.getMonth(); draw(true); }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (!el.contains(document.activeElement)) return;
      var k = e.key; if (!e.target.closest('.dp-d')) return;
      if (k === 'ArrowLeft') { e.preventDefault(); move(-1); } else if (k === 'ArrowRight') { e.preventDefault(); move(1); } else if (k === 'ArrowUp') { e.preventDefault(); move(-7); } else if (k === 'ArrowDown') { e.preventDefault(); move(7); }
      else if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); var t = new Date(focusIso + 'T12:00:00'); t.setMonth(t.getMonth() + (k === 'PageUp' ? -1 : 1)); focusIso = isoOf(t.getFullYear(), t.getMonth(), t.getDate()); vy = t.getFullYear(); vm = t.getMonth(); draw(true); }
    }
    el.addEventListener('click', function (e) {
      var n = e.target.closest('[data-m]'); if (n) { vm += +n.dataset.m; if (vm < 0) { vm = 11; vy--; } else if (vm > 11) { vm = 0; vy++; } focusIso = isoOf(vy, vm, 1); draw(false); return; }
      var b = e.target.closest('[data-iso]'); if (b) { close(true); if (prevFocus && prevFocus.focus) prevFocus.focus(); if (opt.onPick) opt.onPick(b.dataset.iso); return; }
      if (e.target.closest('[data-clear]')) { close(true); if (prevFocus && prevFocus.focus) prevFocus.focus(); if (opt.onPick) opt.onPick(null); }
    });
    draw(false); place();
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key, true); window.addEventListener('resize', onResize);
    var f = el.querySelector('.dp-d[tabindex="0"]'); if (f) f.focus({ preventScroll: true });
    openDp = { close: close, el: el };
    return openDp;
  };

  /* ---------- the review modal ---------- */
  var cur = null;
  var STEPS = ['Scan', 'Review & edit', 'Approve'];
  function stepper(n, allDone) {
    return STEPS.map(function (s, i) {
      var st = allDone || i + 1 < n ? 'done' : i + 1 === n ? 'on' : '';
      return '<li class="' + st + '"' + (st === 'on' ? ' aria-current="step"' : '') + '><span class="up-n">' + (st === 'done' ? I('check', 12) : i + 1) + '</span><span class="up-sl">' + s + '</span></li>';
    }).join('<li class="up-sep" aria-hidden="true"></li>');
  }

  NX.review = {
    open: function (o) {
      if (cur) { if (o && o.files) cur.add(o.files); return cur; }
      o = o || {};
      var maxMb = D.config().maxUploadMb || 15, q = [], qi = 0, st = null, closed = false, done = 0;
      var dlg = document.createElement('dialog');
      dlg.className = 'up'; dlg.setAttribute('aria-labelledby', 'up-t');
      dlg.innerHTML =
        '<div class="up-card" data-step="1">' +
        '<header class="up-head"><div class="up-ht"><h3 id="up-t">Upload records</h3><p class="up-sub" aria-live="polite"></p></div><ol class="up-steps" aria-label="Steps">' + stepper(1) + '</ol><button type="button" class="vd-ib round" data-cancel aria-label="Close (Esc)">' + I('x', 17) + '</button></header>' +
        '<div class="up-body">' +
        '<section class="up-s1" aria-live="polite"></section>' +
        '<section class="up-s2" hidden></section>' +
        '<div class="up-ok" hidden><span class="up-ok-c">' + I('check', 26) + '</span><b>Approved</b><span>Encrypted and saved to your vault.</span></div>' +
        '</div>' +
        '<footer class="up-foot" hidden><span class="up-fn">' + I('lock', 13) + 'Held encrypted until you approve. Cancel and it is deleted.</span><span class="grow"></span><button type="button" class="btn ghost" data-cancel>Cancel</button><button type="button" class="btn primary" data-approve>Approve &amp; Save to Vault</button></footer>' +
        '<input type="file" hidden multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,image/*,application/pdf,text/plain">' +
        '</div>';
      document.body.appendChild(dlg); NX.hydrateIcons(dlg);
      var $ = function (s) { return dlg.querySelector(s); }, card = $('.up-card'), s1 = $('.up-s1'), s2 = $('.up-s2'), foot = $('.up-foot'), fin = $('input[type=file]');
      var api = {
        el: dlg,
        add: function (files) { files = Array.prototype.slice.call(files || []); if (!files.length) return; q = q.concat(files); if (!st || st.phase === 'drop' || st.phase === 'error') next(); else sub(); },
        close: close
      };
      cur = api;

      function stopTimers(m) { if (m) { clearInterval(m.tick); clearInterval(m.poll); } }
      function sub() { var n = q.length; $('.up-sub').textContent = n > 1 ? 'File ' + Math.min(qi + 1, n) + ' of ' + n : ''; }
      function setStep(n, all) { card.dataset.step = String(all ? 4 : n); $('.up-steps').innerHTML = stepper(n, all); $('#up-t').textContent = n === 1 ? 'Upload records' : n === 2 ? 'Review and edit' : 'Approve'; }
      function discard(id) { if (id) NX.api.del('/api/docs/pending/' + encodeURIComponent(id), undefined, { quiet: true }).catch(function () { /* it times out on its own */ }); }
      function close() {
        if (closed) return; closed = true; cur = null;
        if (st && st.up && st.phase === 'scan' && !st.id) { stopTimers(st); st.up.cancel(); } /* closing while a file is still travelling stops it */
        if (st && st.id && !st.saved) discard(st.id);
        if (st && st.url) { try { URL.revokeObjectURL(st.url); } catch (e) { /* ignore */ } }
        if (openDp) openDp.close(true);
        dlg.classList.add('out'); setTimeout(function () { try { dlg.close(); } catch (e) { /* closed */ } dlg.remove(); if (o.onClose) o.onClose({ saved: done }); }, NX.reducedMotion() ? 0 : 260);
      }

      /* ---- 1 · Scan ---- */
      function dropView() {
        st = { phase: 'drop' }; setStep(1); card.classList.remove('wide'); s2.hidden = true; foot.hidden = true; s1.hidden = false; $('.up-ok').hidden = true; sub();
        s1.innerHTML = '<label class="up-drop" tabindex="0" aria-label="Drop files here, or choose files. PDF, PNG, JPG, WebP or text, up to ' + maxMb + ' MB. Your file is encrypted while it is read." title="PDF, PNG, JPG, WebP or text, up to ' + maxMb + ' MB"><b>Drop files here</b><span>or <u>choose files</u></span></label>';
        var dz = s1.querySelector('.up-drop');
        dz.addEventListener('click', function (e) { e.preventDefault(); fin.click(); });
        dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fin.click(); } });
        ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
        ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function () { dz.classList.remove('over'); }); });
        dz.addEventListener('drop', function (e) { e.preventDefault(); api.add(e.dataTransfer.files); });
        dz.focus({ preventScroll: true });
      }
      fin.addEventListener('change', function () { api.add(fin.files); fin.value = ''; });

      function next() {
        if (closed) return;
        if (qi >= q.length) { if (done || !q.length) return close(); return dropView(); }
        scan(q[qi]);
      }
      function fail(msg, dupId, again) {
        st.phase = 'error'; s1.hidden = false; s2.hidden = true; foot.hidden = true; card.classList.remove('wide');
        var more = qi + 1 < q.length;
        s1.innerHTML = '<div class="up-err">' + I(dupId ? 'check-circle' : 'alert-circle', 28) + '<b>' + (dupId ? 'Already in your Vault' : 'This file could not be added') + '</b><p>' + NX.esc(msg) + '</p><div class="row gap-8 wrap" style="justify-content:center">' +
          (dupId ? '<a class="btn ghost" href="vault.html?open=' + encodeURIComponent(dupId) + '" data-open="' + NX.esc(dupId) + '">Open it</a>' : '') +
          (again ? '<button type="button" class="btn ghost" data-again>Try again</button>' : '') +
          '<button type="button" class="btn primary" data-skip>' + (more ? 'Skip this file' : 'Choose another file') + '</button></div></div>';
        NX.hydrateIcons(s1); var b = s1.querySelector('[data-skip]'); b.focus({ preventScroll: true });
        b.addEventListener('click', function () { qi++; if (qi >= q.length) { q = []; qi = 0; dropView(); } else next(); });
        var ag = s1.querySelector('[data-again]'); if (ag) ag.addEventListener('click', function () { scan(again); }); /* the same file again: an unsaved upload can be repeated safely */
        var op = s1.querySelector('[data-open]'); if (op) op.addEventListener('click', function (e) { e.preventDefault(); var id = op.dataset.open; close(); if (o.onOpen) o.onOpen(id); });
      }
      function scan(file) {
        st = { phase: 'scan', file: file }; setStep(1); sub(); card.classList.remove('wide'); s2.hidden = true; foot.hidden = true; s1.hidden = false;
        var isImg = /^image\//.test(file.type); if (isImg) { try { st.url = URL.createObjectURL(file); } catch (e) { /* no preview */ } }
        s1.innerHTML = '<div class="up-scan"><div class="up-thumb' + (st.url ? ' img' : '') + '" aria-hidden="true">' + (st.url ? '<img alt="" src="' + st.url + '">' : '<i></i><i></i><i></i><i></i><i></i><i></i>') + '<span class="up-band"></span></div>' +
          '<div class="up-stat"><span class="up-file">' + I('file', 16) + '<span class="nm"></span></span><p class="up-fmeta"></p><b class="up-msg">Uploading…</b><span class="up-bar"><i style="--w:4%"></i></span>' +
          '<p class="up-note">Your file is encrypted while it waits for you. It is not added to your Vault until you approve it, and it is deleted if you cancel or leave it for an hour.</p><button type="button" class="btn ghost sm up-stop" data-stop-scan>Cancel this file</button></div></div>';
        NX.hydrateIcons(s1); s1.querySelector('.up-file .nm').textContent = file.name; var fmeta = s1.querySelector('.up-fmeta'); var plan = ocrPlan(file); fmeta.textContent = sizeOf(file.size) + (plan ? ' · ' + plan : '');
        var msg = s1.querySelector('.up-msg'), bar = s1.querySelector('.up-bar i'), t0 = Date.now(), fast = NX.reducedMotion(), mine = st;
        function set(t, w) { if (closed || st !== mine) return; msg.textContent = t; bar.style.setProperty('--w', w + '%'); }
        if (file.size > maxMb * 1048576) return fail('That file is larger than ' + maxMb + ' MB.');
        /* what the server is doing is asked for while it reads: the upload carries an id, and the steps are Extracting PDF text, Scanning document, then Analysing document */
        var uid = ''; try { var ab = new Uint8Array(9); crypto.getRandomValues(ab); uid = Array.prototype.map.call(ab, function (b) { return (b % 36).toString(36); }).join('') + Date.now().toString(36); } catch (e) { uid = String(Math.random()).slice(2, 12) + Date.now().toString(36); }
        var isPdf = /pdf/.test(file.type) || /\.pdf$/i.test(file.name), STAGE = { text: ['Extracting PDF text…', 50], scan: ['Scanning document…', 60], analyse: ['Analysing document…', 90] };
        var first = isPdf ? STAGE.text : isImg ? STAGE.scan : ['Reading text…', 50];
        function listen() {
          var busy = false; mine.poll = setInterval(function () {
            if (closed || st !== mine) return stopTimers(mine); if (busy) return; busy = true;
            NX.api.get('/api/docs/progress/' + uid, { quiet: true, timeout: 4000 }).then(function (r) { busy = false; var g = r && STAGE[r.stage]; if (g && !closed && st === mine) { mine.w = Math.max(mine.w, g[1]); set(g[0], mine.w); } }, function () { busy = false; });
          }, 700);
        }
        var up = mine.up = NX.api.upload(file, function (p) {
          if (p < 1) return set('Uploading…', Math.round(p * 45));
          if (mine.reading) return; mine.reading = true; mine.w = 45; set(first[0], 45);
          mine.tick = setInterval(function () { mine.w = Math.min(88, mine.w + 3); if (closed || st !== mine) return stopTimers(mine); bar.style.setProperty('--w', mine.w + '%'); }, 140); listen();
        }, { url: '/api/docs/analyse', uid: uid });
        var stop = s1.querySelector('[data-stop-scan]'); if (stop) stop.addEventListener('click', function () { /* leave this file: the upload is cancelled and the next file (or the drop area) comes up */
          stopTimers(mine); up.cancel(); qi++; if (qi >= q.length) { q = []; qi = 0; dropView(); } else next();
        });
        up.then(function (r) {
          stopTimers(mine);
          if (closed || st !== mine) { discard(r.id); return; }
          mine.id = r.id; mine.r = r; if (r.pages) fmeta.textContent = r.pages + (r.pages === 1 ? ' page, ' : ' pages, ') + sizeOf(file.size) + (r.readLabel ? ' · ' + r.readLabel : ''); set('Analysing document…', 92);
          var dwell = fast ? 0 : Math.max(0, 1500 - (Date.now() - t0));
          setTimeout(function () { if (closed || st !== mine) return; var manual = r.read === 'none'; set(manual ? 'Manual review required' : 'Ready for review', 100); msg.classList.add(manual ? 'warn' : 'ok'); setTimeout(function () { if (!closed && st === mine) review(r); }, fast ? 0 : 520); }, Math.min(dwell, 900));
        }, function (e) {
          stopTimers(mine); if (closed || st !== mine || (e && e.aborted)) return;
          var slow = e && (e.code === 'timeout' || e.code === 'network' || e.code === 'offline');
          fail(e && e.code === 'timeout' ? 'Reading this file took too long. Try again, or choose a smaller file.' : e && e.message ? e.message : 'The upload failed. Try again.', e && e.status === 409 && e.data && e.data.id, slow ? file : null);
        });
      }

      /* ---- 2 · Review & edit ---- */
      var readTag = function (r) { return r.read === 'OCR (Tesseract)' ? 'OCR' : 'Read'; };
      /* where a file will be read, said before it is read, and what to expect if the reading tools are missing (the file can still be added: its details are filled in by hand) */
      function ocrPlan(file) {
        var isImg = /^image\//.test(file.type), isPdf = /pdf/.test(file.type) || /\.pdf$/i.test(file.name); if (!isImg && !isPdf) return '';
        var t = (D.ocr() || {}).local || {};
        if (isImg && t.tesseract === false) return 'Tesseract is not installed, so you will fill in the details by hand';
        if (isPdf && t.pdftotext === false && !(t.pdftoppm && t.tesseract)) return 'Poppler is not installed, so you will fill in the details by hand';
        return 'Read on this server';
      }
      function catRow(k) { var c = D.CATS[k] || D.CATS.other; return c; }
      function review(r) {
        st.phase = 'review'; st.r = r; setStep(2);
        var f = st.f = { label: r.label, cat: r.cat, number: r.number || '', expires: r.expires, nominee: null, moved: false, mode: null, sameKey: '', titleAuto: true };
        var g0 = r.holder || { type: 'me' };
        f.holder = g0.type === 'contact' ? { type: 'contact', id: g0.id, name: g0.name } : g0.type === 'other' ? { type: 'other', name: g0.name || '' } : g0.type === 'unknown' ? { type: 'unknown' } : { type: 'me' };
        f.label = autoTitle();
        var tag = readTag(r), unsure = r.dates.length > 1, hasBoxes = r.boxes && r.boxes.length;
        var pageUrl = '/api/docs/pending/' + encodeURIComponent(r.id) + '/page/1', k = r.preview && r.preview.kind;
        var left = k === 'pages' || k === 'image'
          ? '<div class="up-sheet"><img alt="Page 1 of ' + NX.esc(r.name) + '" src="' + pageUrl + '">' + (hasBoxes ? r.boxes.map(function (b, i) {
            var cls = b.state === 'unsure' ? 'unsure' + (b.chosen ? ' cur' : '') : 'read', box = 'left:' + (b.x * 100) + '%;top:' + (b.y * 100) + '%;width:' + (b.w * 100) + '%;height:' + (b.h * 100) + '%';
            return b.field === 'expires' ? '<button type="button" class="up-box ' + cls + '" style="' + box + ';--i:' + i + '" data-date="' + b.iso + '" aria-label="Use this date as the end date" data-tip="Use this date"></button>' : '<i class="up-box ' + cls + '" style="' + box + ';--i:' + i + '" aria-hidden="true"></i>';
          }).join('') : '') + '</div>'
          : k === 'text' ? '<pre class="up-txt" aria-label="Start of the text file"></pre>'
          : '<div class="up-nopv">' + I('file', 30) + '<b>No preview for this file</b><span>You can still check the details on the right.</span></div>';
        s1.hidden = true; s2.hidden = false; foot.hidden = false; card.classList.add('wide');
        var ct = catRow(f.cat);
        s2.innerHTML =
          '<div class="up-l"><div class="up-page">' + left + '</div>' + (r.pages > 1 ? '<p class="up-pn">' + r.pages + ' pages · showing page 1</p>' : '') + '</div>' +
          '<div class="up-r">' +
          '<div class="up-legend" style="--i:0"><span><i class="up-badge">' + tag + '</i>Read from your document</span><span><i class="up-key unsure"></i>Missing or unsure. Please check.</span></div>' +
          '<p class="up-how' + (r.read === 'none' ? ' warn' : '') + '" style="--i:0"><b>How it was read:</b> ' + NX.esc(r.readLabel || (r.read === 'none' ? 'Manual review required' : 'Read')) + (r.readNote ? '<small>' + NX.esc(r.readNote) + '</small>' : (r.read === 'none' ? '<small>No text could be read, so please check every field below.</small>' : '')) + '</p>' +
          '<div class="up-f" style="--i:1"><div class="up-lr"><label for="up-title">Title</label>' + (r.classifier === 'AI' ? '<span class="up-badge">AI</span>' : '') + '</div><input class="input" id="up-title" maxlength="80" autocomplete="off"></div>' +
          '<div class="up-f" style="--i:2"><div class="up-lr"><label id="up-cat-l">Category</label><span class="up-badge" id="up-cb">' + tag + '</span><span class="up-rt" id="up-conf"></span></div><button type="button" class="input up-sel" id="up-cat" aria-haspopup="menu" aria-labelledby="up-cat-l up-cat"><i class="dot"></i><span></span>' + I('chevron-down', 15) + '</button></div>' +
          '<div class="up-f" id="up-own-f" style="--i:3"><div class="up-lr"><label id="up-own-l">Belongs to</label><span class="up-rt" id="up-own-h"></span></div><button type="button" class="input up-sel" id="up-own" aria-haspopup="menu" aria-labelledby="up-own-l up-own"><span class="up-who"></span>' + I('chevron-down', 15) + '</button><input class="input up-own-name" id="up-own-name" maxlength="60" autocomplete="off" placeholder="Their name" aria-label="Name of the person this belongs to" hidden></div>' +
          '<div class="up-dup" id="up-dup" role="group" aria-labelledby="up-dup-t" hidden></div>' +
          '<p class="up-link" id="up-link" aria-live="polite" style="--i:4"></p>' +
          '<div class="up-f" id="up-num-f" style="--i:5"><div class="up-lr"><label for="up-num">Reference / Policy number</label><span class="up-badge" hidden>' + tag + '</span><span class="up-rt warn" hidden></span></div><input class="input" id="up-num" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Not found"></div>' +
          '<div class="up-f" id="up-exp-f" style="--i:6"><div class="up-lr"><label id="up-exp-l">Valid until</label><span class="up-badge" hidden>' + tag + '</span><span class="up-rt warn" id="up-exp-h" hidden></span></div><button type="button" class="input up-sel" id="up-exp" aria-labelledby="up-exp-l up-exp"><span></span>' + I('calendar', 15) + '</button></div>' +
          (r.canNominee ? '<div class="up-f" id="up-nom-f" style="--i:7"><div class="up-lr"><label id="up-nom-l">Nominee</label><span class="up-rt warn" id="up-nom-h">Not found in the document</span></div><span class="up-nom" id="up-nom"></span></div>' : '') +
          '</div>';
        NX.hydrateIcons(s2);
        var title = $('#up-title'), num = $('#up-num'); title.value = f.label; num.value = f.number;
        if (k === 'text') NX.api.get('/api/docs/pending/' + encodeURIComponent(r.id) + '/preview?text=1', { quiet: true }).then(function (pv) { var p = s2.querySelector('.up-txt'); if (p) p.textContent = (pv.text || '').slice(0, 2400); }, function () {});
        syncCat(); syncExp(); syncNum(); syncNom(); syncOwn();
        title.addEventListener('input', function () { f.label = title.value; f.titleAuto = false; });
        num.addEventListener('input', function () { f.number = num.value; syncNum(); });
        $('#up-cat').addEventListener('click', function (e) {
          NX.menu(e.currentTarget, Object.keys(D.CATS).map(function (c) { return { label: D.CATS[c].label, lead: '<i class="dot cat-' + c + '" style="--cr-dot:1"></i>', tick: c === f.cat, onClick: function () { f.cat = c; f.moved = c !== r.cat; syncCat(); } }; }), { align: 'left', label: 'Category' });
        });
        $('#up-exp').addEventListener('click', function (e) {
          NX.datePick(e.currentTarget, { value: f.expires, hints: r.dates, clearable: true, onPick: function (iso) { f.expires = iso; syncExp(); } });
        });
        s2.addEventListener('click', function (e) { var b = e.target.closest('button.up-box'); if (b && b.dataset.date) { f.expires = b.dataset.date; syncExp(); } });
        function syncCat() {
          var c = catRow(f.cat), btn = $('#up-cat'); btn.className = 'input up-sel cat-' + f.cat; btn.querySelector('span').textContent = c.label;
          $('#up-conf').textContent = f.moved ? 'Your choice' : E.howText({ how: r.how, via: r.classifier === 'AI' ? 'AI' : 'rules' }); $('#up-conf').setAttribute('data-tip', r.classifier === 'AI' && r.hidden ? 'The AI saw a short excerpt with these hidden first: ' + r.hidden : ''); $('#up-cb').hidden = f.moved || r.via === 'file name';
          syncNom(); refresh();
        }
        function syncNum() { var has = !!f.number.trim(), fld = $('#up-num-f'); fld.querySelector('.up-badge').hidden = !(has && f.number === (r.number || '')); var h = fld.querySelector('.up-rt'); h.hidden = has; h.textContent = 'Not found in the document'; fld.classList.toggle('warn', !has); refresh(); }
        function syncExp() {
          var has = !!f.expires, b = $('#up-exp'), fld = $('#up-exp-f'), badge = fld.querySelector('.up-badge'), h = $('#up-exp-h'), pickedFromPage = has && r.dates.some(function (d) { return d.iso === f.expires; });
          b.querySelector('span').textContent = has ? NX.fmtDate(f.expires) : 'No date'; badge.hidden = !pickedFromPage;
          var msg = !has ? (r.dates.length ? r.dates.length + (r.dates.length === 1 ? ' date is' : ' dates are') + ' on the page. Pick one.' : 'No date found') : unsure && pickedFromPage ? r.dates.length + ' dates on the page. Check this one.' : !pickedFromPage ? 'You set this date yourself' : '';
          h.hidden = !msg; h.textContent = msg; fld.classList.toggle('warn', !has || (unsure && pickedFromPage));
          s2.querySelectorAll('button.up-box').forEach(function (x) { x.classList.toggle('cur', !!f.expires && x.dataset.date === f.expires); }); refresh();
        }
        /* ---- who it belongs to, whether it doubles up a current document, and where it will link: all worked out again whenever any of them changes ---- */
        function first(n) { return String(n || '').trim().split(/\s+/)[0] || 'them'; }
        function autoTitle() {
          var base = r.label || '', who = f.holder.type === 'other' || f.holder.type === 'contact' ? first(f.holder.name) : '';
          return who && base.toLowerCase().indexOf(who.toLowerCase()) < 0 ? base + ' (' + who + ')' : base;
        }
        function slotNow() { if (f.moved) return null; var ru = E.ruleForKind(r.kind); return ru && ru.slot || null; }
        function numNow() { var n = String(f.number || '').trim(); return n.indexOf('•') >= 0 ? n : E.mask(n); }
        function holderName() { return f.holder.type === 'me' ? 'You' : f.holder.name || 'Someone else'; }
        function unknown() { return f.holder.type === 'unknown'; }
        function syncOwn() {
          var btn = $('#up-own'), nm = $('#up-own-name'), h = $('#up-own-h'), fld = $('#up-own-f'), sg = r.holder || { type: 'me', docName: '' }, who = btn.querySelector('.up-who');
          who.innerHTML = f.holder.type === 'me' ? NX.avatar((D.user() || {}).name || 'Me', 24) + '<b>Me</b>' : f.holder.type === 'contact' ? NX.avatar(f.holder.name, 24) + '<b>' + NX.esc(f.holder.name) + '</b>' : f.holder.type === 'unknown' ? NX.avatar('?', 24) + '<b>Choose who this belongs to</b>' : NX.avatar(f.holder.name || '?', 24) + '<b>Someone else</b>';
          nm.hidden = f.holder.type !== 'other'; if (f.holder.type === 'other' && nm.value !== f.holder.name) nm.value = f.holder.name || '';
          var notYou = sg.docName && f.holder.type === 'me' && sg.type !== 'me', unsure = sg.docName && sg.sure === false && f.holder.type === sg.type && sg.type !== 'unknown';
          h.textContent = f.holder.type === 'unknown' ? (sg.partial ? 'Only part of a name could be read (' + sg.partial + '). Choose whose it is.' : 'No name could be read on this card. Choose whose it is.') : sg.docName ? 'Name on the document: ' + sg.docName + (notYou ? '. Not you?' : unsure ? '. Not a full match: check it is the same person.' : '') : sg.assumed && f.holder.type === 'me' ? 'Filed under you unless you change it.' : '';
          h.classList.toggle('warn', !!notYou || !!unsure || f.holder.type === 'unknown');
          fld.classList.toggle('warn', !!notYou || !!unsure || f.holder.type === 'unknown'); if (f.holder.type !== 'unknown') fld.classList.remove('invalid');
          samePerson(); refresh();
        }
        /* a typed name that matches somebody NEXUS already knows: offered, never applied on its own */
        function samePerson() {
          var box = $('#up-own-sp'); if (!box) { box = document.createElement('p'); box.id = 'up-own-sp'; box.className = 'up-own-sp'; $('#up-own-f').appendChild(box); }
          box.hidden = true; box.textContent = ''; if (f.holder.type !== 'other') return;
          var typed = String(f.holder.name || '').trim(); if (typed.length < 3) return;
          var me = (D.user() || {}).name || '', hit = null;
          if (E.sameName(typed, me)) hit = { kind: 'me', label: 'you (' + me + ')', set: { type: 'me' } };
          if (!hit) D.contacts().some(function (c) { if (c.status === 'revoked' || c.status === 'expired' || !E.sameName(typed, c.name)) return false; hit = { kind: 'contact', label: 'your trusted contact ' + c.name, set: { type: 'contact', id: E.contactNodeId(c), name: c.name } }; return true; });
          if (!hit) { var key = E.holderKey(f.holder), seen = {}; D.nodes.some(function (n) { if (!n.holderName || !/^x:/.test(n.holder || '') || n.holder === key || seen[n.holder]) return false; seen[n.holder] = 1; if (!E.sameName(typed, n.holderName)) return false; hit = { kind: 'other', label: n.holderName + ', who already has a document here', set: { type: 'other', name: n.holderName } }; return true; }); }
          if (!hit) return;
          box.hidden = false; box.innerHTML = 'That looks like ' + NX.esc(hit.label) + '. <button type="button" class="link-btn" data-sp>Use this person</button>';
          box.querySelector('[data-sp]').addEventListener('click', function () { setHolder(hit.set); });
        }
        function setHolder(h) {
          f.holder = h; if (f.titleAuto) { f.label = autoTitle(); $('#up-title').value = f.label; }
          syncOwn();
        }
        function drawDup(box, same) {
          var n = same.node, kind = r.kind || 'document', real = !same.sample, who = f.holder.type === 'me' ? '' : ' for ' + first(f.holder.name), added = n.added ? NX.fmtDate(n.added) : '';
          var head = real ? (same.same ? 'This looks like the ' + kind + ' already in your Vault' : 'You already have a ' + kind + who + ' in your Vault') : 'A sample ' + kind + ' is in your Vault';
          var det = real ? '“' + n.label + '”' + (n.number ? ' · ' + n.number : '') + (added ? ' · added ' + added : '') + '. ' + (same.same ? 'The number matches.' : n.number && numNow() ? 'The number is different. If this belongs to someone else, change “Belongs to”.' : '')
            : 'It is placeholder data. This file can fill it in and keep its place in Atlas, or you can keep both.';
          box.className = 'up-dup' + (real ? '' : ' sample');
          box.innerHTML = '<p class="up-dup-t" id="up-dup-t">' + NX.esc(head) + '</p><p class="up-dup-s">' + NX.esc(det) + '</p>' +
            '<div class="up-seg" role="radiogroup" aria-label="What to do with the existing ' + NX.esc(kind) + '">' +
            '<button type="button" role="radio" data-mode="' + (real ? 'replace' : 'fill') + '">' + (real ? 'Replace existing' : 'Fill the sample record') + '</button><button type="button" role="radio" data-mode="keep">Keep both</button></div>' +
            '<p class="up-dup-x" id="up-dup-x" aria-live="polite"></p>';
          syncDup();
        }
        /* a document that is on a share link keeps its id when it is replaced, so the link would show the new file: it is taken off the link instead, and the person is told first */
        function shareNote(box, same, mode) {
          var w = box.querySelector('#up-dup-w'); if (!w) { w = document.createElement('p'); w.id = 'up-dup-w'; w.className = 'up-dup-x warn'; w.setAttribute('aria-live', 'polite'); box.appendChild(w); }
          w.hidden = true; if (!same || (mode !== 'replace' && mode !== 'fill')) return;
          var id = same.node.id; st.shares = st.shares || {};
          function show(list) {
            if (!list || !list.length || f.mode !== mode || !st.same || st.same.node.id !== id) return;
            var names = list.slice(0, 3).map(function (l) { return '“' + l.label + '”'; }).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
            w.textContent = 'This document is shared on ' + (list.length === 1 ? 'a link' : list.length + ' links') + ' (' + names + '). ' + (mode === 'fill' ? 'Saving a real file takes it off ' : 'Replacing it takes it off ') + (list.length === 1 ? 'that link' : 'those links') + ' so nobody sees the new file by mistake. Their other documents stay. Share it again afterwards if you want to.';
            w.hidden = false;
          }
          if (st.shares[id]) return show(st.shares[id]);
          NX.api.get('/api/docs/' + encodeURIComponent(id) + '/shares', { quiet: true, timeout: 6000 }).then(function (r) { st.shares[id] = (r && r.links) || []; show(st.shares[id]); }).catch(function () { /* no warning is better than a stuck panel */ });
        }
        function syncDup() {
          var box = $('#up-dup'); if (box.hidden) return; var x = $('#up-dup-x'), same = st.same, kind = r.kind || 'document';
          box.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-checked', b.dataset.mode === f.mode ? 'true' : 'false'); });
          var t = { replace: 'Replacing keeps the existing record where it is in Atlas, with its links, nominee and reminders. This file’s title, number and end date take over. The old file is deleted only after this one is saved.',
            fill: 'This file fills the sample record. Its links in Atlas stay and the Sample tag goes away.',
            keep: 'Both stay in your Vault. This one is added to Atlas as a separate ' + kind + ' record.' }[f.mode];
          x.textContent = t || 'Choose one to continue.'; x.classList.toggle('warn', !t); box.classList.remove('invalid');
          shareNote(box, same, f.mode);
          var ap = $('[data-approve]'); if (ap && !ap.disabled) ap.textContent = f.mode === 'replace' ? 'Replace and Save to Vault' : 'Approve & Save to Vault';
        }
        function refresh() {
          if (!$('#up-own') || !$('#up-link')) return;
          var slot = slotNow(), nodes = D.nodes, same = unknown() ? null : E.findSame(nodes, { slot: slot, holder: f.holder, number: numNow() });
          var key = same ? same.node.id + (same.sample ? ':s' : '') : '';
          var fresh = key !== f.sameKey; if (fresh) { f.sameKey = key; f.mode = same && same.sample ? 'fill' : null; }
          st.same = same; var box = $('#up-dup'); box.hidden = !same;
          if (same) { drawDup(box, same); if (fresh && !same.sample && f.sawFirst) box.scrollIntoView({ block: 'nearest' }); } else { var ap = $('[data-approve]'); if (ap && !ap.disabled) ap.textContent = 'Approve & Save to Vault'; }
          f.sawFirst = true; drawLink();
        }
        /* "Will link to": the same rules the server uses when it files the document, so what is shown is what is made */
        function drawLink() {
          if (unknown()) { $('#up-link').innerHTML = '<b>Will link to:</b> choose who this belongs to first'; return; }
          var same = st.same, plan = E.planLinks(D.nodes, { slot: slotNow(), cat: f.cat, holder: f.holder, expires: f.expires }, same && (f.mode === 'replace' || f.mode === 'fill') ? same.node.id : null);
          var shown = plan.preview.slice(0, 5), more = plan.preview.length - shown.length;
          $('#up-link').innerHTML = '<b>Will link to:</b> ' + NX.esc(shown.join(', ') || 'Nothing yet') + (more > 0 ? NX.esc(' and ' + more + ' more') : '') +
            (f.holder.type === 'me' ? '' : '<small>Kept apart from your own accounts, tax returns, readiness score and sharing settings.</small>');
        }
        $('#up-own').addEventListener('click', function (e) {
          var items = [{ label: 'Me', lead: NX.avatar((D.user() || {}).name || 'Me', 22), tick: f.holder.type === 'me', onClick: function () { setHolder({ type: 'me' }); } }];
          D.contacts().filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; }).forEach(function (c) {
            var id = E.contactNodeId(c); items.push({ label: c.name, lead: NX.avatar(c.name, 22), tick: f.holder.type === 'contact' && f.holder.id === id, onClick: function () { setHolder({ type: 'contact', id: id, name: c.name }); } });
          });
          items.push({ label: 'Someone else…', lead: NX.avatar('+', 22), tick: f.holder.type === 'other', onClick: function () { var keep = f.holder.type === 'other' ? f.holder.name : (r.holder && r.holder.type === 'other' ? r.holder.name : ''); setHolder({ type: 'other', name: keep }); setTimeout(function () { $('#up-own-name').focus(); }, 30); } });
          NX.menu(e.currentTarget, items, { align: 'left', label: 'Belongs to' });
        });
        $('#up-own-name').addEventListener('input', function (e) { f.holder = { type: 'other', name: e.target.value }; e.target.closest('.up-f').classList.remove('invalid'); if (f.titleAuto) { f.label = autoTitle(); $('#up-title').value = f.label; } samePerson(); refresh(); });
        $('#up-dup').addEventListener('click', function (e) { var b = e.target.closest('[data-mode]'); if (!b) return; f.mode = b.dataset.mode; syncDup(); drawLink(); $('#up-dup').scrollIntoView({ block: 'nearest' }); });
        function syncNom() {
          var box = $('#up-nom'); if (!box) return; var nf = $('#up-nom-f'); var can = E.canHaveNominee({ type: 'document', cat: f.cat }); nf.hidden = !can; if (!can) { f.nominee = null; return; }
          var ct = f.nominee ? D.contacts().filter(function (c) { return E.contactNodeId(c) === f.nominee; })[0] : null;
          $('#up-nom-h').hidden = !!ct;
          box.innerHTML = ct ? '<span class="up-who">' + NX.avatar(ct.name, 24) + '<b>' + NX.esc(ct.name) + '</b></span><button type="button" class="link-btn" data-nom="clear">Remove</button>' : '<span class="up-miss">No nominee found</span><button type="button" class="up-add" data-nom="add">' + I('plus', 14) + 'Add nominee</button>';
          NX.hydrateIcons(box);
        }
        $('#up-nom-f') && $('#up-nom-f').addEventListener('click', function (e) {
          var b = e.target.closest('[data-nom]'); if (!b) return;
          if (b.dataset.nom === 'clear') { f.nominee = null; syncNom(); return; }
          var list = D.contacts().filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; });
          if (!list.length) { NX.toast('Add a trusted contact in My Circle first, then name them here.', { type: 'info' }); return; }
          NX.menu(b, list.map(function (c) { return { label: c.name, lead: NX.avatar(c.name, 22), onClick: function () { f.nominee = E.contactNodeId(c); syncNom(); } }; }), { align: 'left', label: 'Nominee' });
        });
        sub();
        card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); /* focus waits on the card, not on a field: Enter cannot approve by accident, and Tab goes to the first control */
      }

      /* ---- 3 · Approve ---- */
      function approve(btn) {
        var f = st.f, r = st.r; if (!f.label.trim()) { var t = $('#up-title'); t.closest('.up-f').classList.add('invalid'); t.focus(); NX.toast('Give the document a name.', { type: 'warn' }); return; }
        if (f.holder.type === 'unknown') { var ow = $('#up-own'); ow.closest('.up-f').classList.add('invalid'); ow.focus(); NX.toast('Choose who this belongs to.', { type: 'warn' }); return; }
        if (f.holder.type === 'other' && !String(f.holder.name || '').trim()) { var nm = $('#up-own-name'); nm.closest('.up-f').classList.add('invalid'); nm.focus(); NX.toast('Enter the name of the person this belongs to.', { type: 'warn' }); return; }
        if (st.same && !st.same.sample && !f.mode) { var dp = $('#up-dup'); dp.classList.add('invalid'); dp.scrollIntoView({ block: 'nearest' }); var rb = dp.querySelector('[data-mode]'); if (rb) rb.focus(); NX.toast('Choose Replace existing or Keep both first.', { type: 'warn' }); return; }
        var body = { label: f.label.trim(), cat: f.cat, expires: f.expires || null, number: f.number.trim(), holder: f.holder.type === 'other' ? { type: 'other', name: String(f.holder.name).trim() } : f.holder };
        if (st.same && (f.mode === 'replace' || f.mode === 'keep')) body.mode = f.mode;
        if (f.nominee) body.nominee = f.nominee;
        btn.disabled = true; btn.setAttribute('aria-busy', 'true'); var html = btn.innerHTML; btn.textContent = 'Saving…';
        NX.api.post('/api/docs/pending/' + encodeURIComponent(r.id) + '/approve', body).then(function (snap) {
          st.saved = true; done++; setStep(3, true);
          btn.innerHTML = I('check', 16) + 'Approved'; btn.classList.add('ok'); NX.hydrateIcons(btn);
          var ok = $('.up-ok'); s2.classList.add('away'); foot.classList.add('away'); ok.hidden = false;
          if (NX.scoreWhy && snap.doc) NX.scoreWhy(snap.doc.label);
          if (snap.unshared && snap.unshared.length) NX.toast('Taken off ' + snap.unshared.length + (snap.unshared.length === 1 ? ' share link' : ' share links') + ' so the old link does not show the new file. Share it again if you want to.', { type: 'info' });
          var wait = NX.reducedMotion() ? 0 : 1100;
          setTimeout(function () {
            if (closed) return;
            var last = qi + 1 >= q.length;
            if (o.onDone) o.onDone(snap, { last: last });
            if (last) close(); else { qi++; ok.hidden = true; s2.classList.remove('away'); foot.classList.remove('away'); btn.disabled = false; btn.removeAttribute('aria-busy'); btn.classList.remove('ok'); btn.innerHTML = html; next(); }
          }, wait);
        }, function (e) {
          btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = html;
          if (e && e.status === 404) { NX.toast('That upload timed out. Choose the file again.', { type: 'warn' }); st.saved = true; qi++; if (qi >= q.length) { q = []; qi = 0; dropView(); } else next(); return; }
          NX.toast(NX.esc(e && e.message || 'Could not save it. Try again.'), { type: 'err' });
        });
      }

      dlg.addEventListener('click', function (e) {
        if (e.target.closest('[data-cancel]')) return close();
        var a = e.target.closest('[data-approve]'); if (a && !a.disabled) approve(a);
      });
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
      dlg.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches('#up-title, #up-num')) { e.preventDefault(); var a = $('[data-approve]'); if (a && !a.disabled) approve(a); } });
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      dropView();
      if (o.files && o.files.length) api.add(o.files);
      return api;
    }
  };
})();
