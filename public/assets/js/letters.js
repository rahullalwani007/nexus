/* NEXUS — sealed letters (browser side).
   Shared by the owner's pages (write, edit, release, read) and by a trusted contact's page (the letters waiting for them).
   The server keeps every letter encrypted and decides who may open it and when; this file only draws, asks and shows. */
(function () {
  var NX = window.NX, I = NX.icon, A = NX.api, $ = NX.$, esc = NX.esc, L = (NX.letters = {});
  var RULES = [
    { id: 'emergency', icon: 'siren', title: 'When an emergency is opened', hint: 'The moment an emergency starts for you: declared by you, by a trusted contact, or after a missed check-in.' },
    { id: 'checkin', icon: 'heart-pulse', title: 'If I miss a check-in', hint: 'After a missed check-in and its grace period, at the point your contacts are alerted.' },
    { id: 'date', icon: 'calendar', title: 'On a date', hint: 'On a day you choose, whether or not anything has happened.' },
    { id: 'manual', icon: 'unlock', title: 'Only when I release it', hint: 'It stays sealed until you press Release.' }
  ];
  L.RULES = RULES;
  var STATE = { sealed: ['Sealed', 'brand'], released: ['Waiting to be opened', 'warn'], opened: ['Opened', 'ok'] };
  L.STATE = STATE;
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function day(ts) { return NX.fmtDate(ts); }

  /* ---------- the owner's letters, loaded once and shared by every part of the page ---------- */
  var S = (L.state = { letters: [], limits: { all: 40, perContact: 8, body: 5000, title: 80 }, approval: false, loaded: false }), inflight = null;
  L.load = function () {
    if (inflight) return inflight;
    inflight = A.get('/api/letters').then(function (r) {
      S.letters = r.letters || []; S.limits = r.limits || S.limits; S.approval = !!r.approval; S.loaded = true; inflight = null;
      document.dispatchEvent(new CustomEvent('nx:letters')); return S;
    }, function (e) { inflight = null; throw e; });
    return inflight;
  };
  L.forContact = function (id) { return S.letters.filter(function (l) { return l.contactId === id; }); };
  document.addEventListener('nx:letter', function () { if (S.loaded) L.load().catch(function () {}); });

  /* when a letter opens, in words */
  L.whenText = function (l) {
    if (l.rule === 'date') return 'Opens on ' + day(l.releaseAt);
    return { emergency: 'Opens when an emergency is opened', checkin: 'Opens if a check-in is missed', manual: 'Opens when you release it' }[l.rule];
  };
  L.statusLine = function (l) {
    if (l.state === 'opened') return 'Opened ' + NX.relTime(l.openedAt);
    if (l.state === 'released') return 'Released ' + NX.relTime(l.releasedAt) + (l.releasedBy === 'owner' ? ' by you' : ' (' + l.ruleText + ')') + ', not opened yet';
    return L.whenText(l);
  };

  /* ---------- the paper, and the seal that breaks ---------- */
  function paper(o) {
    return '<article class="lt-paper' + (o.small ? ' sm' : '') + '" aria-label="Letter">' +
      (o.title ? '<h4 class="lt-title">' + esc(o.title) + '</h4>' : '') + '<div class="lt-text">' + esc(o.body || '') + '</div>' +
      (o.foot ? '<footer class="lt-foot">' + o.foot + '</footer>' : '') + '</article>';
  }
  function envelope(ownerName) {
    var ini = NX.initials(ownerName || 'N');
    return '<div class="lt-env" aria-hidden="true"><div class="lt-env-back"></div><div class="lt-env-flap"></div><div class="lt-env-front"></div>' +
      '<div class="lt-seal"><i>' + esc(ini) + '</i><i>' + esc(ini) + '</i></div></div>';
  }
  /* the reader. real: a function that fetches the body (and so records that it was opened). preview: shows the same thing without telling anyone. */
  L.read = function (o) {
    var title = o.title || 'A letter', sealed = !!o.sealed, loaded = o.body != null ? { body: o.body } : null, busy = false;
    var dlg = NX.dialog({
      title: o.heading || 'A letter from ' + esc(first(o.ownerName)), sub: o.sub || '', size: 'lg', body: '<div class="lt-stage"></div>',
      actions: [{ label: 'Close', kind: 'primary' }]
    });
    dlg.el.classList.add('lt-reader');
    var stage = dlg.body.querySelector('.lt-stage');
    function showPaper(animate) {
      stage.innerHTML = paper({ title: title, body: loaded.body, foot: o.foot || '' }); stage.classList.remove('lt-wait');
      var p = stage.firstChild; if (animate) { p.classList.add('rise'); }
      dlg.body.scrollTop = 0;
    }
    if (!sealed) {
      if (loaded) { showPaper(false); return dlg; }
      stage.innerHTML = '<p class="lt-loading muted">Opening the letter…</p>';
      o.fetch().then(function (r) { loaded = r; showPaper(false); }, function (e) { dlg.close(); NX.toast(esc(e.message || 'This letter could not be opened.'), { type: 'err' }); });
      return dlg;
    }
    stage.classList.add('lt-wait');
    stage.innerHTML = envelope(o.ownerName) + '<div class="lt-ask"><h4>' + esc(title) + '</h4><p class="muted">' + esc(o.note || 'This letter was left for you. Opening it is recorded for ' + first(o.ownerName) + '.') + '</p>' +
      '<button class="btn primary" type="button" id="lt-break">' + I('unlock', 18) + 'Break the seal</button></div>';
    NX.hydrateIcons(stage);
    var btn = stage.querySelector('#lt-break');
    btn.addEventListener('click', function () {
      if (busy) return; busy = true; btn.disabled = true;
      var got = loaded ? Promise.resolve(loaded) : o.fetch();
      got.then(function (r) {
        loaded = r; var env = stage.querySelector('.lt-env');
        if (env && !NX.reducedMotion()) { env.classList.add('open'); setTimeout(function () { stage.querySelector('.lt-ask').classList.add('gone'); }, 120); setTimeout(function () { showPaper(true); }, 900); }
        else showPaper(false);
        if (o.onOpened) o.onOpened(r);
      }, function (e) { busy = false; btn.disabled = false; NX.toast(esc(e.message || 'This letter could not be opened.'), { type: 'err' }); });
    });
    setTimeout(function () { try { btn.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 80);
    return dlg;
  };

  /* ---------- writing and editing ---------- */
  function eligible() { return NX.data.contacts().filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; }); }
  function dateVal(ts) { var d = new Date(ts); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function noon(v) { var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return p ? new Date(+p[1], +p[2] - 1, +p[3], 9, 0, 0).getTime() : NaN; }

  L.compose = function (o) {
    o = o || {};
    var cur = o.letter || null, people = eligible(), ownerFirst = first(NX.data.user().name), lim = S.limits;
    if (!people.length) { NX.toast('Invite a trusted contact first. A letter needs someone to receive it.', { type: 'info' }); return null; }
    var pick = (cur && cur.contactId) || o.contactId || people[0].id, rule = cur ? cur.rule : 'emergency';
    var min = dateVal(Date.now() + 2 * 86400000);
    var body = NX.h('<div class="lt-compose"><form class="lt-form col" novalidate style="gap:16px">' +
      '<div class="field"><label for="lt-to">Who is it for?</label><select class="input" id="lt-to">' + people.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === pick ? ' selected' : '') + '>' + esc(c.name) + ' · ' + esc(c.relation || NX.data.ROLES[c.role].label) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="lt-title">Title</label><input class="input" id="lt-title" maxlength="' + lim.title + '" autocomplete="off" placeholder="If you are reading this" value="' + esc(cur ? cur.title : '') + '"><span class="err">Give the letter a title of at least two characters.</span></div>' +
      '<div class="field"><label for="lt-body">Your words</label><textarea class="input" id="lt-body" rows="7" maxlength="' + lim.body + '" placeholder="Write it the way you would say it."></textarea><div class="lt-count"><span id="lt-wc">0 words</span><span id="lt-cc">0 / ' + lim.body.toLocaleString() + '</span></div><span class="err">Write at least a few words.</span></div>' +
      '<fieldset class="lt-rules"><legend>When should it open?</legend>' + RULES.map(function (r) {
        return '<label class="lt-rule"><input type="radio" name="lt-rule" value="' + r.id + '"' + (r.id === rule ? ' checked' : '') + '><span class="tile-ic sm">' + I(r.icon, 16) + '</span><span><b>' + r.title + '</b><small>' + r.hint + '</small></span></label>';
      }).join('') + '</fieldset>' +
      '<div class="field" id="lt-date-f" hidden><label for="lt-date">Open on</label><input class="input" type="date" id="lt-date" min="' + min + '" value="' + (cur && cur.releaseAt ? dateVal(cur.releaseAt) : '') + '"><span class="err">Pick a date at least a day from now.</span></div>' +
      '<div id="lt-notes" class="col" style="gap:10px"></div></form>' +
      '<aside class="lt-side" aria-label="Preview"><div class="lt-side-head">' + I('eye', 15) + '<span>How it will read</span></div><div id="lt-prev"></div>' +
      '<p class="faint lt-enc">' + I('lock', 14) + '<span>Encrypted on the server. Only the person it is for can open it, and only after the rule you chose.</span></p></aside></div>');
    var ta = body.querySelector('#lt-body'); ta.value = cur ? cur.body || '' : '';
    var title = body.querySelector('#lt-title'), to = body.querySelector('#lt-to'), dateF = body.querySelector('#lt-date-f'), dateI = body.querySelector('#lt-date');
    function curRule() { return (body.querySelector('input[name=lt-rule]:checked') || {}).value || 'emergency'; }
    var raf = 0;
    function paint() {
      var c = people.filter(function (x) { return x.id === to.value; })[0] || people[0], r = curRule(), notes = [];
      var n = (ta.value.match(/\S+/g) || []).length;
      body.querySelector('#lt-wc').textContent = n + (n === 1 ? ' word' : ' words'); body.querySelector('#lt-cc').textContent = ta.value.length.toLocaleString() + ' / ' + lim.body.toLocaleString();
      body.querySelector('#lt-prev').innerHTML = paper({ small: true, title: title.value.trim() || 'Untitled', body: ta.value || 'Your words appear here as you write them.', foot: '<span>For ' + esc(c.name) + '</span>' });
      dateF.hidden = r !== 'date';
      if (r === 'emergency' && !S.approval) notes.push('<div class="note warn">' + I('alert', 17) + '<span>Emergency approval is off, so any family or emergency contact can open an emergency on their own, and that would open this letter. Turn approval on in Emergency mode to keep the final say yours.</span></div>');
      if (c.status === 'invited') notes.push('<div class="note info">' + I('mail', 17) + '<span>' + esc(first(c.name)) + ' has not accepted the invitation yet. The letter opens to them once they have joined.</span></div>');
      if (r === 'date' && dateI.value && !isNaN(noon(dateI.value))) notes.push('<div class="note info">' + I('calendar', 17) + '<span>It opens to ' + esc(first(c.name)) + ' on <b>' + day(noon(dateI.value)) + '</b>.</span></div>');
      body.querySelector('#lt-notes').innerHTML = notes.join(''); NX.hydrateIcons(body.querySelector('#lt-notes'));
    }
    function soon() { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }
    ['input', 'change'].forEach(function (ev) { body.addEventListener(ev, soon); });
    var dlg = NX.dialog({
      title: cur ? 'Edit this letter' : 'Write a sealed letter', sub: 'Kept shut until the moment you choose. Every step is logged, without the words.', body: body, size: 'xl',
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: I('lock', 16) + (cur ? 'Save changes' : 'Seal the letter'), kind: 'primary', onClick: function (api, btn) {
        var t = title.value.trim(), b = ta.value.trim(), r = curRule(), ok = true, payload;
        title.closest('.field').classList.toggle('invalid', t.length < 2); if (t.length < 2) ok = false;
        ta.closest('.field').classList.toggle('invalid', b.length < 5); if (b.length < 5) ok = false;
        if (r === 'date') { var at = noon(dateI.value); var bad = isNaN(at) || at < Date.now() + 3600000; dateI.closest('.field').classList.toggle('invalid', bad); if (bad) ok = false; payload = at; }
        if (!ok) { var f = body.querySelector('.field.invalid input, .field.invalid textarea'); if (f) f.focus(); return false; }
        var data = { contactId: to.value, title: t, body: b, rule: r }; if (r === 'date') data.releaseAt = payload;
        NX.busy(btn, 'Sealing…', function () { return cur ? A.patch('/api/letters/' + encodeURIComponent(cur.id), data) : A.post('/api/letters', data); }).then(function (res) {
          api.close(); NX.toast(cur ? 'Letter updated.' : 'Letter sealed. It stays shut until ' + (r === 'manual' ? 'you release it' : r === 'date' ? day(payload) : r === 'checkin' ? 'a check-in is missed' : 'an emergency opens') + '.', { icon: 'lock' });
          L.load().then(function () { if (o.onSaved) o.onSaved(res.letter); }, function () { if (o.onSaved) o.onSaved(res.letter); });
        }, function (e) { var f2 = e.status === 409 ? to : null; if (f2) NX.toast(esc(e.message), { type: 'err' }); });
        return false;
      } }]
    });
    paint(); setTimeout(function () { try { (cur ? ta : title).focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 60);
    return dlg;
  };

  /* ---------- the same letter, seen as its owner and as the person who receives it ---------- */
  L.ownerRead = function (l) {
    return A.get('/api/letters/' + encodeURIComponent(l.id)).then(function (r) {
      var x = r.letter;
      L.read({ title: x.title, body: x.body, ownerName: NX.data.user().name, heading: 'Your letter to ' + esc(first(x.contactName)), sub: esc(x.contactName) + ' · ' + esc(L.whenText(x)),
        foot: '<span>Written ' + day(x.created) + '</span><span>' + x.words + ' words</span>' });
    }, function (e) { NX.toast(esc(e.message), { type: 'err' }); });
  };
  /* what the receiver will see, including the seal, without telling anyone and without moving the letter to "opened" */
  L.previewAsReceiver = function (l) {
    return A.get('/api/letters/' + encodeURIComponent(l.id)).then(function (r) {
      var x = r.letter;
      L.read({ title: x.title, body: x.body, ownerName: NX.data.user().name, sealed: true, heading: 'A letter from ' + esc(first(NX.data.user().name)), sub: 'This is how it looks to ' + esc(first(x.contactName)) + '. Previewing is private: nothing is logged and the letter stays sealed.',
        note: 'Previewing the moment ' + first(x.contactName) + ' opens it.', foot: '<span>Left for you by ' + esc(first(NX.data.user().name)) + '</span><span>' + x.words + ' words</span>' });
    }, function (e) { NX.toast(esc(e.message), { type: 'err' }); });
  };
  L.release = function (l, done) {
    NX.confirm({ title: 'Release this letter now?', text: esc(first(l.contactName)) + ' will be told it is waiting for them' + (l.contactStatus === 'active' ? '' : ' once they have joined') + '. Once released it cannot be sealed again; you can still delete it until it is opened.', confirmLabel: 'Release the letter' }).then(function (ok) {
      if (!ok) return;
      A.post('/api/letters/' + encodeURIComponent(l.id) + '/release', {}).then(function () { NX.toast('Letter released to ' + esc(first(l.contactName)) + '.', { icon: 'unlock' }); L.load().then(function () { if (done) done(); }); }, function (e) { NX.toast(esc(e.message), { type: 'err' }); });
    });
  };
  L.remove = function (l, done) {
    NX.confirm({ title: 'Delete this letter?', text: 'The letter to ' + esc(first(l.contactName)) + ' is erased for good. Deleting is logged.', confirmLabel: 'Delete the letter', danger: true }).then(function (ok) {
      if (!ok) return;
      A.del('/api/letters/' + encodeURIComponent(l.id)).then(function () { NX.toast('Letter deleted.', { type: 'info' }); L.load().then(function () { if (done) done(); }); }, function (e) { NX.toast(esc(e.message), { type: 'err' }); });
    });
  };

  /* a letter as a row. Used on the Letters page and on a contact's Letters tab. */
  L.row = function (l, o) {
    o = o || {}; var st = STATE[l.state], when = L.statusLine(l);
    var acts = '';
    if (l.state === 'sealed') acts = '<button class="btn ghost sm" data-lt="edit">' + I('edit', 15) + 'Edit</button><button class="btn ghost sm" data-lt="release">' + I('unlock', 15) + 'Release now</button>';
    if (l.state !== 'opened') acts += '<button class="btn ghost sm" data-lt="del" aria-label="Delete this letter">' + I('trash', 15) + '</button>';
    return '<div class="lt-row ' + l.state + '" data-id="' + esc(l.id) + '"><span class="lt-ico" aria-hidden="true">' + I(l.state === 'sealed' ? 'lock' : l.state === 'released' ? 'mail' : 'check-circle', 20) + '</span>' +
      '<div class="grow"><div class="row gap-8 wrap"><b>' + esc(l.title) + '</b><span class="badge ' + st[1] + '">' + st[0] + '</span></div>' +
      '<small>' + (o.showTo === false ? '' : 'For ' + esc(l.contactName) + ' · ') + esc(when) + ' · ' + l.words + ' words</small></div>' +
      '<div class="lt-acts"><button class="btn ghost sm" data-lt="read">' + I('eye', 15) + 'Read</button>' + (l.state === 'sealed' ? '<button class="btn ghost sm" data-lt="preview">' + I('mail', 15) + 'See it as ' + esc(first(l.contactName)) + '</button>' : '') + acts + '</div></div>';
  };
  L.wireRows = function (root, refresh) {
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-lt]'), row = e.target.closest('.lt-row'); if (!b || !row) return;
      var l = S.letters.filter(function (x) { return x.id === row.dataset.id; })[0]; if (!l) return;
      var k = b.dataset.lt;
      if (k === 'read') L.ownerRead(l);
      else if (k === 'preview') L.previewAsReceiver(l);
      else if (k === 'edit') A.get('/api/letters/' + encodeURIComponent(l.id)).then(function (r) { L.compose({ letter: r.letter, onSaved: refresh }); }, function (er) { NX.toast(esc(er.message), { type: 'err' }); });
      else if (k === 'release') L.release(l, refresh);
      else if (k === 'del') L.remove(l, refresh);
    });
  };

  /* ---------- the person it is for ---------- */
  var inbox = { letters: [], loaded: false }, inboxInflight = null;
  L.loadInbox = function () {
    if (inboxInflight) return inboxInflight;
    var who = ''; try { who = sessionStorage.getItem('nx.sharedOwner') || ''; } catch (e) { /* the server then uses the first person who invited you */ }
    inboxInflight = A.get('/api/letters/inbox' + (who ? '?owner=' + encodeURIComponent(who) : '')).then(function (r) { inbox.letters = r.letters || []; inbox.loaded = true; inboxInflight = null; document.dispatchEvent(new CustomEvent('nx:inbox')); return inbox; }, function (e) { inboxInflight = null; throw e; });
    return inboxInflight;
  };
  L.inboxAll = function () { return inbox.letters.slice(); };
  L.inboxLoaded = function () { return inbox.loaded; };
  L.inboxFor = function (ownerId) { return inbox.letters.filter(function (l) { return l.ownerId === ownerId; }); };
  /* ---------- the envelope on a contact's page ----------
     The same envelope the owner previews: the seal is a button, pressing it asks the server for the words (which is what records the opening),
     then the seal splits, the flap folds back and the paper slides out. A letter opened on this page keeps its paper out when the page redraws. */
  var opened = {}; /* id → { body, at } for letters opened on this page */
  L.excerpt = function (text) {
    var parts = String(text || '').trim().split(/\n\s*\n/), greet = '', rest = text || '';
    if (parts.length > 1 && parts[0].length <= 40) { greet = parts[0]; rest = parts.slice(1).join('\n\n'); }
    rest = rest.replace(/\s+/g, ' ').trim(); if (rest.length > 250) rest = rest.slice(0, 247).replace(/\s\S*$/, '') + '…';
    return (greet ? '<b>' + esc(greet) + '</b>' : '') + esc(rest);
  };
  var WHY = { emergency: 'the emergency is active', checkin: 'a check-in was missed', date: 'the day has come', manual: 'they chose to send it' };
  L.envStage = function (l) {
    var o = opened[l.id], isOpen = !!(l.openedAt || o), f = esc(first(l.ownerName));
    var paperHtml = o ? L.excerpt(o.body) : '<b>' + esc(l.title) + '</b>Opened ' + esc(NX.relTime(l.openedAt)) + '. Use the button below to read it again.';
    return '<div class="lt-live" data-env="' + esc(l.id) + '">' +
      '<div class="lt-ev live' + (isOpen ? ' static' : '') + '"><div class="ev-fb"></div><div class="ev-pp">' + (isOpen ? paperHtml : '') + '</div><div class="ev-bd"><span>Sealed by ' + esc(l.ownerName) + '</span></div><div class="ev-ff"></div><div class="ev-sl"></div><div class="ev-sr"></div>' +
      (isOpen ? '' : '<button class="ev-btn" type="button" aria-label="Break the seal on ' + esc(l.title) + '"></button>') + '</div>' +
      '<div class="lt-cap2"><h3>' + esc(l.title) + '</h3><p>' + (isOpen ? 'A letter from ' + f + '.' : 'A sealed letter from ' + f + '. It opens because ' + (WHY[l.rule] || 'it is time') + '.') + '</p>' +
      '<p class="lt-op' + (isOpen ? ' show' : '') + '">' + (isOpen ? (o ? 'Opened just now.' : 'Opened ' + esc(NX.relTime(l.openedAt)) + '.') + ' ' + f + ' can see when you opened it.' : '') + '</p>' +
      (isOpen ? '<button class="btn ghost sm lt-more" type="button" data-read="' + esc(l.id) + '">' + I('eye', 15) + (o ? 'Read the whole letter' : 'Read it again') + '</button>' : '') + '</div></div>';
  };
  /* wires every envelope inside root. onOpened(letter) runs once the paper is out. */
  L.wireEnv = function (root, onOpened) {
    function find(id) { return inbox.letters.filter(function (x) { return x.id === id; })[0]; }
    root.querySelectorAll('[data-env]').forEach(function (host) {
      var l = find(host.dataset.env); if (!l) return;
      var ev = host.querySelector('.lt-ev'), btn = host.querySelector('.ev-btn'), busy = false;
      if (btn) btn.addEventListener('click', function () {
        if (busy) return; busy = true; btn.disabled = true;
        A.get('/api/letters/inbox/' + encodeURIComponent(l.id)).then(function (r) {
          var body = (r.letter && r.letter.body) || '', reduce = NX.reducedMotion();
          opened[l.id] = { body: body, at: Date.now() };
          host.querySelector('.ev-pp').innerHTML = L.excerpt(body); btn.remove();
          var done = function () {
            ev.classList.remove('go'); ev.classList.add('static'); /* the animation's end state, kept as the resting state */
            var op = host.querySelector('.lt-op'); op.textContent = 'Opened just now. ' + first(l.ownerName) + ' can see when you opened it.'; op.classList.add('show');
            if (!host.querySelector('.lt-more')) host.querySelector('.lt-cap2').insertAdjacentHTML('beforeend', '<button class="btn ghost sm lt-more" type="button" data-read="' + esc(l.id) + '">' + I('eye', 15) + 'Read the whole letter</button>'); NX.hydrateIcons(host);
            if (onOpened) onOpened(l);
            document.dispatchEvent(new CustomEvent('nx:env-done'));
          };
          if (reduce) { ev.classList.add('static'); done(); } else { ev.classList.add('go'); setTimeout(done, 2250); }
        }, function (e) { busy = false; btn.disabled = false; NX.toast(esc((e && e.message) || 'This letter could not be opened.'), { type: 'err' }); });
      });
    });
    if (root.__envWired) return; root.__envWired = true; /* one reader listener per container, however often the page redraws */
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-read]'); if (!b || !root.contains(b)) return;
      var l = find(b.dataset.read); if (!l) return;
      var o = opened[l.id];
      L.read({ title: l.title, ownerName: l.ownerName, sealed: false, body: o ? o.body : undefined, heading: 'A letter from ' + esc(first(l.ownerName)), sub: 'Left for you by ' + esc(l.ownerName),
        fetch: function () { return A.get('/api/letters/inbox/' + encodeURIComponent(l.id)).then(function (r) { return r.letter; }); }, foot: '<span>Released ' + day(l.releasedAt) + '</span><span>' + l.words + ' words</span>' });
    });
  };
})();
