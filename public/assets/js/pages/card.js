/* NEXUS — Emergency Hub, third tab: Emergency card.
   What first responders see: a wallet-size card with the few things that matter (name, blood group, allergies, doctor, who to call first) and a QR that
   opens the Crisis Link, a page behind a six-digit passcode that stops working by itself. The card carries no document numbers.
   Print it, save it as an image for the phone wallet or lock screen, or edit what is on it. All drawing is done here, with no libraries. */
(function () {
  var NX = window.NX, D = NX.data, E = NX.engine, I = NX.icon, $ = NX.$, esc = NX.esc, root = $('#cd-root');
  var link; /* undefined while loading, null when there is none */

  function who(c) { return c ? c.name + ', ' + (c.role === 'emergency' ? 'emergency contact' : (c.relation || (E.ROLES[c.role] || {}).label || '').toLowerCase()) : ''; }
  function span(ms) {
    var h = Math.round(ms / 36e5), d = Math.round(ms / 864e5);
    if (ms < 6e4) return 'under a minute'; if (ms < 36e5) return Math.round(ms / 6e4) + ' minutes';
    return h < 48 ? h + (h === 1 ? ' hour' : ' hours') : d + ' days';
  }
  function live() { return link && link.status === 'active' ? link : null; }
  function born(dob) { if (!dob) return ''; var d = new Date(/^\d{4}-\d\d-\d\d$/.test(dob) ? dob + 'T00:00:00' : dob); return isNaN(d) ? '' : 'Born ' + NX.fmtDate(d); }
  function caption(l) { return l ? 'Scan for the medical file. It asks for a passcode and stops working ' + (l.expires ? 'after ' + span(l.expires - l.created) : 'when you turn it off') + '.' : 'Turn the link on to add a QR that opens your emergency page.'; }

  /* ================= the card ================= */
  function field(k, v, miss) { return '<div><dt>' + k + '</dt><dd>' + (v ? esc(v) : '<button class="cd-miss" type="button" data-edit="1">' + miss + '</button>') + '</dd></div>'; }
  function cardHtml(c, l) {
    var qr = l ? '<div class="cd-qr" role="img" aria-label="QR code that opens your Crisis Link">' + NX.qr.svg(l.url, { size: 108, margin: 0, dark: '#0a0a0a', light: '#ffffff' }) + '</div>' : '<div class="cd-qr none"><span>No link yet</span></div>';
    return '<div class="cd-card" id="e-card"><div class="cd-top"><span class="cd-brand">' + NX.logo(22) + '<b>NEXUS</b></span><span class="cd-pill"><i></i>Emergency card</span></div>' +
      '<div class="cd-name">' + esc(c.name) + '</div>' + (c.dob ? '<div class="cd-born">' + esc(born(c.dob)) + '</div>' : '<div class="cd-born"><button class="cd-miss" type="button" data-edit="1">Add date of birth</button></div>') +
      '<dl class="cd-grid">' + field('Blood group', c.blood, 'Add blood group') + field('Allergies', c.allergies, 'Add allergies') + field('Primary doctor', c.doctor, 'Add a doctor in My Circle') + field('Emergency contact', c.first ? who(c.first) : '', 'Add a contact') + '</dl>' +
      qr + '<p class="cd-cap">' + esc(caption(l)) + '</p></div><p class="cd-size">Wallet size, 85.6 by 54 mm. It carries no document numbers.</p>';
  }
  function opens(l) {
    var left = l && l.maxViews ? Math.max(0, l.maxViews - l.views) : null;
    var rows = [['Page', 'Emergency page, view only'], ['Protected by', l ? 'A passcode you share by phone' : 'A passcode you choose'], ['Stops working', l ? (l.expires ? 'In ' + span(Math.max(0, l.expires - Date.now())) : 'When you turn it off') : 'Not set up'], ['Opens left', l ? (left != null ? left + ' of ' + l.maxViews : 'No limit') : 'Not set up']];
    return '<dl class="cd-kv' + (l ? '' : ' off') + '">' + rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' +
      '<label class="cd-link" for="cd-sw"><b>' + (l ? 'Link is on' : link === undefined ? 'Link' : 'Link is off') + '</b><span>' + (l ? 'Turn it off any time' : 'Turn it on to add the QR') + '</span><span class="switch"><input type="checkbox" id="cd-sw" role="switch"' + (l ? ' checked' : '') + (link === undefined ? ' disabled' : '') + '><i></i></span></label>';
  }
  var ROWS = [['printer', 'Print a wallet card', 'Print', 'print'], ['download', 'Save to your phone wallet', 'Save', 'save'], ['smartphone', 'Use as your lock-screen image', 'Set up', 'lock'], ['edit', 'Edit what is on the card', 'Edit', 'edit'], ['book', 'Family handbook, to print', 'Preview', 'book']];
  function paint() {
    var c = NX.cardInfo.data(), l = live();
    root.innerHTML = '<div class="page-head"><div><h1>Emergency Hub</h1><p>What first responders see. The QR asks for a passcode.</p></div><div class="page-actions"><button class="btn primary" type="button" id="cd-dl">' + I('download', 16) + 'Download card</button></div></div>' +
      '<div class="cd-grid2"><div class="cd-left" id="cd-left">' + cardHtml(c, l) + '</div><div class="cd-right"><h3 class="eh-h">What the QR opens</h3><div id="cd-opens">' + opens(l) + '</div>' +
      '<h3 class="eh-h cd-keep">Keep it where help will look</h3><div class="cd-rows">' + ROWS.map(function (r) { return '<div class="cd-row"><span class="ico">' + I(r[0], 16) + '</span><b>' + r[1] + '</b><button class="btn sm ghost" type="button" data-do="' + r[3] + '">' + r[2] + '</button></div>'; }).join('') + '</div></div></div>';
    NX.hydrateIcons(root);
  }

  /* ================= the card as an image: drawn on a canvas, no libraries ================= */
  function drawCard(cv, c, l) {
    var W = 1712, H = 1080, u = W / 540, x = cv.getContext('2d'); cv.width = W; cv.height = H;
    function rr(a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
    x.clearRect(0, 0, W, H);
    rr(0, 0, W, H, 30 * u); x.save(); x.clip();
    x.fillStyle = '#0d0d0d'; x.fillRect(0, 0, W, H);
    var g = x.createRadialGradient(W * .9, H * .08, 0, W * .9, H * .08, W * .7); g.addColorStop(0, 'rgba(255,176,46,.20)'); g.addColorStop(1, 'rgba(255,176,46,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.restore(); rr(u * .5, u * .5, W - u, H - u, 30 * u); x.strokeStyle = 'rgba(255,255,255,.14)'; x.lineWidth = u * 1.2; x.stroke();
    var F = function (w, s) { return w + ' ' + Math.round(s * u) + 'px Inter, system-ui, sans-serif'; }, P = 30 * u;
    /* brand */
    x.save(); x.translate(P + 12 * u, 36 * u); x.strokeStyle = '#f4f4f2'; x.lineWidth = 2.2 * u; x.lineCap = 'round'; x.beginPath(); x.arc(0, 0, 10 * u, -0.2, Math.PI * 1.55); x.stroke(); x.fillStyle = '#ffb02e'; x.beginPath(); x.arc(0, 0, 2.8 * u, 0, 7); x.fill(); x.restore();
    x.fillStyle = '#f4f4f2'; x.font = F('700', 13.5); x.textBaseline = 'middle'; x.fillText('NEXUS', P + 32 * u, 36 * u);
    var pill = 'Emergency card'; x.font = F('600', 11.5); var pw = x.measureText(pill).width + 34 * u; rr(W - P - pw, 24 * u, pw, 24 * u, 12 * u); x.fillStyle = 'rgba(255,255,255,.08)'; x.fill();
    x.fillStyle = '#ff6b8a'; x.beginPath(); x.arc(W - P - pw + 13 * u, 36 * u, 3.4 * u, 0, 7); x.fill(); x.fillStyle = 'rgba(244,244,242,.78)'; x.fillText(pill, W - P - pw + 22 * u, 36.5 * u);
    /* name and birth date */
    x.textBaseline = 'alphabetic'; x.fillStyle = '#f4f4f2'; x.font = F('700', 36); x.fillText(c.name, P, 106 * u);
    if (c.dob) { x.fillStyle = 'rgba(244,244,242,.55)'; x.font = F('500', 12.5); x.fillText(born(c.dob), P, 128 * u); }
    /* the four facts */
    var cells = [['Blood group', c.blood || 'Not on file', 0, 0], ['Allergies', c.allergies || 'Not on file', 1, 0], ['Primary doctor', c.doctor || 'Not on file', 0, 1], ['Emergency contact', c.first ? who(c.first) : 'Not on file', 1, 1]];
    cells.forEach(function (k) {
      var cx = P + k[2] * 214 * u, cy = 168 * u + k[3] * 54 * u, max = (k[2] ? 146 : 200) * u;
      x.fillStyle = 'rgba(244,244,242,.55)'; x.font = F('500', 11.5); x.fillText(k[0], cx, cy);
      x.fillStyle = k[1] === 'Not on file' ? 'rgba(244,244,242,.4)' : '#f4f4f2'; x.font = F('600', 15.5);
      var ws = k[1].split(' '), ln = '', out = []; ws.forEach(function (w) { var t = ln ? ln + ' ' + w : w; if (x.measureText(t).width > max && ln) { out.push(ln); ln = w; } else ln = t; }); out.push(ln);
      out.slice(0, 2).forEach(function (t, i) { x.fillText(t, cx, cy + (21 + i * 18) * u); });
    });
    /* QR */
    var qx = W - P - 108 * u, qy = H - P - 108 * u;
    if (l) {
      rr(qx, qy, 108 * u, 108 * u, 14 * u); x.fillStyle = '#fff'; x.fill();
      var m = NX.qr.matrix(l.url), n = m.length, cell = (108 * u - 16 * u) / n, o = 8 * u; x.fillStyle = '#0a0a0a';
      for (var r = 0; r < n; r++) for (var q = 0; q < n; q++) if (m[r][q]) x.fillRect(qx + o + q * cell, qy + o + r * cell, Math.ceil(cell), Math.ceil(cell));
    }
    /* caption, wrapped */
    x.fillStyle = 'rgba(244,244,242,.7)'; x.font = F('500', 11.5); var words = caption(l).split(' '), line = '', lines = [], lh = 18 * u;
    words.forEach(function (w) { var t = line ? line + ' ' + w : w; if (x.measureText(t).width > 290 * u && line) { lines.push(line); line = w; } else line = t; }); lines.push(line);
    var by = H - P - 6 * u - (lines.length - 1) * lh; lines.forEach(function (t, i) { x.fillText(t, P, by + i * lh); });
    return cv;
  }
  function png(cv, name, note) {
    cv.toBlob(function (b) {
      if (!b) { NX.toast('This browser could not make the image.', { type: 'err' }); return; }
      var a = document.createElement('a'), url = URL.createObjectURL(b); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      NX.toast('<b>Saved as ' + esc(name) + '</b><small style="display:block;margin-top:2px;opacity:.7;font-weight:500">' + esc(note || 'Print it, or keep it in your phone wallet.') + '</small>', { icon: 'check-circle' });
    }, 'image/png');
  }
  function ready() { return Promise.all([document.fonts.load('700 36px Inter'), document.fonts.load('600 16px Inter'), document.fonts.load('500 12px Inter')]).catch(function () {}); }
  function download(note) { return ready().then(function () { png(drawCard(document.createElement('canvas'), NX.cardInfo.data(), live()), 'nexus-emergency-card.png', note); }); }

  /* the lock screen: the same card on a phone-shaped picture, so it can be set as the wallpaper and read without unlocking */
  function lockScreen() {
    return ready().then(function () {
      var card = drawCard(document.createElement('canvas'), NX.cardInfo.data(), live()), cv = document.createElement('canvas'), W = 1170, H = 2532, x; cv.width = W; cv.height = H; x = cv.getContext('2d');
      x.fillStyle = '#050505'; x.fillRect(0, 0, W, H); var g = x.createRadialGradient(W * .8, H * .2, 0, W * .8, H * .2, H * .5); g.addColorStop(0, 'rgba(255,176,46,.10)'); g.addColorStop(1, 'rgba(255,176,46,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
      var cw = W - 120, ch = cw * card.height / card.width; x.drawImage(card, 60, H - ch - 420, cw, ch);
      x.fillStyle = 'rgba(244,244,242,.6)'; x.font = '500 38px Inter, system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('If found, or if I need help, scan the card', W / 2, H - 300); x.textAlign = 'left';
      return cv;
    });
  }
  function lockDialog() {
    lockScreen().then(function (cv) {
      var body = NX.h('<div class="cd-lock"><img alt="Your emergency card on a lock screen" src="' + cv.toDataURL('image/png') + '"><div><p class="muted" style="font-size:14px;margin:0 0 12px">A phone-sized picture with your card near the bottom, where the lock screen leaves room.</p><ol class="cd-steps"><li>Save the image to your photos.</li><li>Open it, then choose <b>Use as wallpaper</b> (iPhone) or <b>Set as wallpaper</b> (Android).</li><li>Pick <b>Lock screen</b>.</li></ol><p class="eh-fine">First responders can read the card without unlocking your phone. It carries no document numbers.</p></div></div>');
      NX.dialog({ title: 'Use as your lock-screen image', size: 'md', body: body, actions: [{ label: 'Close', kind: 'ghost' }, { label: I('download', 16) + 'Save image', kind: 'primary', onClick: function () { png(cv, 'nexus-lock-screen.png', 'Set it as your lock screen from your photos.'); return false; } }] });
    });
  }

  /* ================= edit ================= */
  function edit() {
    var c = NX.cardInfo.data(), v = function (s) { return esc(s || ''); };
    var body = '<p class="muted" style="font-size:14px;margin-bottom:14px">These details appear on your card, the offline packet and the Crisis Link page. The doctor and the first person to call come from My Circle.</p>' +
      '<div class="field"><label for="c-dob">Date of birth</label><input class="input" id="c-dob" type="date" value="' + v(/^\d{4}-\d\d-\d\d$/.test(c.dob) ? c.dob : '') + '"></div>' +
      '<div class="field"><label for="c-blood">Blood group</label><input class="input" id="c-blood" maxlength="40" placeholder="B positive" value="' + v(c.blood) + '"></div>' +
      '<div class="field"><label for="c-all">Allergies</label><input class="input" id="c-all" maxlength="190" placeholder="Penicillin, peanuts" value="' + v(c.allergies) + '"></div>' +
      '<div class="field"><label for="c-meds">Regular medication</label><input class="input" id="c-meds" maxlength="190" placeholder="Metformin 500 mg, twice a day" value="' + v(c.meds) + '"></div>' +
      '<div class="field"><label for="c-phone">Your phone number</label><input class="input" id="c-phone" type="tel" maxlength="30" placeholder="+91 98765 43210" value="' + v(c.phone) + '"></div>' +
      '<div class="field"><label for="c-note">Anything responders should know</label><input class="input" id="c-note" maxlength="190" placeholder="Wears a pacemaker" value="' + v(c.note) + '"></div>';
    NX.dialog({
      title: 'Edit emergency card', body: body, size: 'sm',
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save card', kind: 'primary', onClick: function (api, btn) {
        var g = function (id) { return $('#' + id, api.el).value.trim() || null; };
        NX.busy(btn, 'Saving…', function () { return NX.api.patch('/api/me', { prefs: { ecDob: g('c-dob'), ecBlood: g('c-blood'), ecAllergies: g('c-all'), ecMeds: g('c-meds'), phone: g('c-phone'), ecNote: g('c-note') } }); }).then(function (r) { D.hydrate({ user: r.user }); D.changed('user'); api.close(); NX.toast('Emergency card saved.'); }, function () {});
        return false;
      } }]
    });
  }
  function printCard() {
    var b = document.body; b.classList.add('print-card');
    var done = function () { b.classList.remove('print-card'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500);
  }

  /* ================= wiring ================= */
  root.addEventListener('click', function (e) {
    var b = e.target.closest('[data-do],[data-edit],#cd-dl'); if (!b) return;
    if (b.id === 'cd-dl') { NX.busy(b, 'Saving…', function () { return download('Print it, or keep it in your phone wallet.'); }); return; }
    var k = b.dataset.edit ? 'edit' : b.dataset.do;
    if (k === 'print') printCard(); else if (k === 'save') NX.busy(b, 'Saving…', function () { return download('Add it to your phone wallet from your photos.'); });
    else if (k === 'lock') lockDialog(); else if (k === 'edit') edit(); else if (k === 'book') NX.handbook.open();
  });
  root.addEventListener('click', function (e) {
    var sw = e.target.closest('#cd-sw'); if (!sw) return;
    e.preventDefault(); /* the switch only moves once the link really exists or is really off */
    if (live()) NX.crisisUI.off(sw, function () { link = null; refresh(); });
    else NX.crisisUI.create(function (l) { link = l; refresh(); });
  });
  function refresh() { var c = NX.cardInfo.data(), l = live(); $('#cd-left').innerHTML = cardHtml(c, l); $('#cd-opens').innerHTML = opens(l); NX.hydrateIcons(root); }
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'user' || k === 'refresh' || k === 'graph' || k === 'contacts') { if ($('#cd-left')) refresh(); } });
  paint();
  NX.crisis.get().then(function (l) { link = l || null; refresh(); }, function () { link = null; refresh(); });
})();
