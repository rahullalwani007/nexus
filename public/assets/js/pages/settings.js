/* Settings, General: every setting in one page, in the v3 layout. Each section has a title and a sentence on the left and its rows on the right.
   The first three (check-ins, sign-in, reminders) are what the prototype shows; the sections after them keep everything else you can change. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, A = NX.api, OWNER = NX.sess.role === 'owner';
  var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/, DAY = 86400000;
  var ci = null, entered = false;
  function me() { return D.user(); }
  function pref(k, d) { var p = me().prefs || {}; return k in p ? p[k] : d; }
  function savePref(k, v) {
    var body = {}; body[k] = v;
    return A.patch('/api/me', { prefs: body }).then(function (r) { D.hydrate({ user: r.user }); return r.user; });
  }
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  function device(ua) {
    ua = ua || '';
    var b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
    var o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'an unknown system';
    return { name: b + ' on ' + o, mobile: /Android|iPhone|iPad/.test(ua) };
  }
  var METHOD = { password: 'password', google: 'Google', demo: 'demo access', '2fa': 'password and code' };
  function demoNote() { return me().demo ? '<p class="set-note">This is a shared demo account, so changing the name, the password, two-step codes or deleting it is locked. <a href="/register.html">Create your own account</a> to use them.</p>' : ''; }

  /* ---------- the pieces every section is made of ---------- */
  var secN = 0;
  function sec(id, title, text, rows, extra) { return '<section class="setr" id="' + id + '" style="--i:' + Math.min(secN++, 3) + '"><div><h3>' + title + '</h3><p class="sm">' + text + '</p>' + (extra || '') + '</div><div class="setr-rows">' + rows + '</div></section>'; }
  function row(label, hint, right) { return '<div class="srow"><div class="grow">' + label + (hint ? '<small>' + hint + '</small>' : '') + '</div>' + (right || '') + '</div>'; }
  function tog(id, label, hint, on, off) { return '<label class="srow" for="' + id + '"><span class="grow">' + label + (hint ? '<small>' + hint + '</small>' : '') + '</span><span class="switch"><input type="checkbox" id="' + id + '" role="switch"' + (on ? ' checked' : '') + (off ? ' disabled' : '') + '><i></i></span></label>'; }
  function seg(name, opts, cur) { return '<div class="seg" role="group" aria-label="' + name + '">' + opts.map(function (o) { return '<button type="button" data-v="' + o[0] + '" aria-pressed="' + (String(o[0]) === String(cur)) + '">' + o[1] + '</button>'; }).join('') + '</div>'; }
  var hours = function (d) { return d <= 3 ? d * 24 + ' hours' : plural(d, 'day'); };

  /* ---------- the sections ---------- */
  function ciRows() {
    if (!ci) return '<div class="skel" style="height:54px;margin:0"></div><div class="skel" style="height:54px;margin-top:0"></div><div class="skel" style="height:54px"></div>';
    var s = ci.settings, who = ci.alertees || [], hasWho = who.length > 0;
    if (!s.enabled) return row('Check-ins are off', 'Nobody is told if you go quiet. Turn them on and a tap every so often says you are fine.', '<button class="btn sm" type="button" id="ci-on">Turn on check-ins</button>');
    var iv = [3, 7, 14]; if (iv.indexOf(s.intervalDays) < 0) iv.push(s.intervalDays); iv.sort(function (a, b) { return a - b; });
    return row('How often', '', seg('How often', iv.map(function (n) { return [n, n === 1 ? '1 day' : n + ' days']; }), s.intervalDays)) +
      row('Wait after a reminder', '', '<button class="r" type="button" id="ci-grace" aria-haspopup="menu">' + hours(s.graceDays) + '</button>') +
      tog('ci-auto', 'Open emergency access if I miss every reminder', hasWho ? 'Only after every reminder is missed. You chose this.' : 'Add a family or emergency contact first. Someone has to be told.', s.autoEmergency && hasWho, !hasWho);
  }
  /* two small things sit under the sentence on the left, so the rows on the right stay the ones in the prototype */
  function ciSide() {
    if (!ci || !ci.settings.enabled) return '';
    return '<div id="ci-side"><label class="side-opt" for="ci-login"><span>Signing in counts as a check-in</span><span class="switch"><input type="checkbox" id="ci-login" role="switch"' + (ci.settings.countLogin ? ' checked' : '') + '><i></i></span></label><button class="link-btn" type="button" id="ci-off" style="margin-top:14px">Turn off check-ins</button></div>';
  }
  function secCheckin() {
    return sec('checkin', 'Check-in switch', 'Tap “I am OK” every so often. Miss it and NEXUS reminds you, then tells your circle.', ciRows(), ciSide());
  }
  function secSignin() {
    var u = me();
    return sec('security', 'Sign-in', 'How you get into your vault.',
      row('Email', u.verified ? '' : '<button class="link-btn" type="button" id="resend-v">Send the confirmation again</button>', '<span class="r">' + NX.esc(u.email) + '</span>' + (u.verified ? '' : '<span class="st a" style="margin-left:12px"><i></i>Not verified</span>')) +
      row('Google', '', u.google ? '<span class="st"><i></i>Connected</span>' : '<span class="r">Not connected</span>') +
      tog('tf-sw', 'Two-step codes', u.demo && !u.twofa ? 'Not available on the demo accounts.' : '', u.twofa, u.demo) +
      row('Recovery codes', u.twofa && !u.demo ? 'Each works once. They were shown only when you turned two-step on.' : '', u.demo && u.twofa ? '<button class="btn ghost sm" type="button" id="rc-view">View ' + NX.engine.DEMO_RECOVERY.length + ' codes</button>' : u.twofa ? '<span class="r">' + u.recoveryLeft + ' left</span>' : '<span class="r">Made when you turn two-step on</span>'));
  }
  function secReminders() {
    if (!OWNER) return '';
    var exp = pref('notifyExpiry', true), mail = NX.state.config.mail === 'smtp';
    return sec('reminders', 'Reminders', 'Deadlines reach you before they pass.',
      tog('emailReminders', 'Email me about deadlines', mail ? '' : 'Email is not set up on this server yet, so nothing can be delivered.', pref('emailReminders', true) && exp, !exp) +
      row('Remind me', '', '<span class="r">45, 30, 14, 7 and 1 days before</span>'));
  }
  function secProfile() {
    var u = me(), methods = [u.hasPassword ? 'password' : null, u.google ? 'Google' : null, u.demo ? 'demo access' : null].filter(Boolean);
    return sec('profile', 'Profile', 'The name your contacts see' + (OWNER ? ', and the phone number on your emergency card.' : '.'),
      '<form id="pf" class="set-form" novalidate>' + row('<label for="p-name">Full name</label>', '', '<div class="stack field"><input class="input" id="p-name" value="' + NX.esc(u.name) + '" maxlength="80" required' + (u.demo ? ' disabled' : '') + '><span class="err">Enter your full name.</span></div>') +
      (OWNER ? row('<label for="p-phone">Phone</label>', 'Shown on your emergency card.', '<div class="stack"><input class="input" id="p-phone" type="tel" maxlength="30" value="' + NX.esc(pref('phone', '')) + '" placeholder="+91 98765 43210"></div>') : '') +
      row('Role', 'Member since ' + NX.fmtDate(u.created) + '. You sign in with ' + (methods.length ? methods.join(' and ') : 'email') + '.', '<span class="r">' + NX.esc(NX.roles[u.role].label) + '</span>') +
      '<div class="srow" style="justify-content:flex-end"><button class="btn sm primary" type="submit"' + (u.demo && !OWNER ? ' disabled' : '') + '>Save changes</button></div></form>' + demoNote());
  }
  function secDevices() {
    var u = me();
    return sec('devices', 'Password and devices', 'Change your password and see where you are signed in.',
      '<form id="pw" class="set-form" novalidate>' + (u.hasPassword ? row('<label for="pw-old">Current password</label>', '', '<div class="stack field"><input class="input" id="pw-old" type="password" autocomplete="current-password"' + (u.demo ? ' disabled' : '') + '><span class="err">Enter your current password.</span></div>') : row('Add a password', 'You signed up with Google. A password lets you sign in with your email too.', '')) +
      row('<label for="pw-new">New password</label>', 'At least 8 characters. Longer is better.', '<div class="stack field"><input class="input" id="pw-new" type="password" autocomplete="new-password"' + (u.demo ? ' disabled' : '') + '><span class="err">Use at least 8 characters.</span></div>') +
      row('<label for="pw-new2">Confirm new password</label>', '', '<div class="stack field"><input class="input" id="pw-new2" type="password" autocomplete="new-password"' + (u.demo ? ' disabled' : '') + '><span class="err">The two passwords do not match.</span></div>') +
      '<div class="note err" id="pw-err" hidden role="alert" style="margin:4px 0 8px"></div><div class="srow" style="justify-content:flex-end"><button class="btn sm primary" type="submit"' + (u.demo ? ' disabled' : '') + '>' + (u.hasPassword ? 'Update password' : 'Set password') + '</button></div></form>' +
      '<div class="srow" style="margin-top:6px"><div class="grow">Where you are signed in</div><button class="link-btn" id="out-others" type="button" hidden>Sign out everywhere else</button></div><div class="dev-list" id="devs"><div class="skel" style="height:58px"></div></div>');
  }
  function secNotify() {
    var u = me();
    if (!OWNER) return sec('notifications', 'Notifications', 'How NEXUS gets your attention.', '<p class="set-note" style="padding-top:0">' + (u.role === 'contact' ? 'You are told in the bell and in a pop-up when someone shares something with you or declares an emergency.' : 'Operational alerts appear in the bell as they happen.') + '</p>');
    return sec('notifications', 'Notifications', 'What to tell you about, in the bell and in a pop-up while NEXUS is open.',
      tog('notifyExpiry', 'Expiring documents and deadlines', 'A notice 45, 30, 14, 7 and 1 days before, and on the day.', pref('notifyExpiry', true)) +
      tog('notifyAccess', 'Someone opened my shared records', 'Every time a trusted contact views what you share.', pref('notifyAccess', true)) +
      tog('notifyDrill', 'Monthly readiness drill', 'A reminder when you have not rehearsed a scenario for 30 days.', pref('notifyDrill', false)));
  }
  function secLocation() {
    var L = NX.location.get(), t = L.trail, top = t[0];
    return sec('location', 'Location', 'NEXUS saves a place only when you tap check-in, Declare emergency or Update location. Nothing runs in the background.',
      tog('loc-on', 'Save my place with check-ins and emergencies', 'Family and emergency contacts see the last place only while an emergency is open. Never your doctor or representative.', L.on) +
      tog('loc-exact', 'Exact places', L.precise ? 'Places are saved to about 10 metres.' : 'Places are saved to about 1 km. Turn this on to save exact places.', L.precise, !L.on) +
      row('Saved places', top ? 'Last located: ' + NX.esc(top.place) + ' · ' + NX.relTime(top.ts) + '. NEXUS keeps the last ' + NX.location.keep + '.' : (L.on ? 'Nothing saved yet.' : 'Location is off.'), '<button class="btn sm ghost" type="button" id="loc-clear"' + (t.length ? '' : ' disabled') + '>Clear history</button>'));
  }
  function secPrivacy() {
    var u = me(), ai = D.ai(), mail = NX.state.config.mail === 'smtp', sample = OWNER && D.hasSample();
    var aiState = !ai.configured ? 'No Groq key is set on this server, so the built-in rules do the work.' : ai.outage ? 'An administrator has switched the AI off. The built-in rules are doing the work.' : ai.available ? 'Connected.' : 'Paused after repeated errors. The built-in rules are doing the work.';
    var cls = pref('aiClassify', !!u.demo), ask = pref('aiAsk', cls);
    return sec('privacy', 'Privacy and data', 'What is stored, where, and how to take it with you.',
      (OWNER ? tog('aiClassify', 'Use cloud AI to sort uploaded files', 'Off by default. When on, a short excerpt of the file you upload goes to Groq with ID numbers, phone numbers, emails and names hidden first. ' + aiState, cls) +
        tog('aiAsk', 'Use cloud AI for questions and the assistant', 'Off by default. When on, only the few records and passages your question needs go to Groq, with the same hiding. Dates, counts, scores and who can see what are always worked out on this server. The hiding is a filter, not a guarantee. Sealed letters, passwords, codes and contact notes are never sent.', ask) : '') +
      row('Files', '', '<span class="r">Encrypted with AES-256-GCM before they are written to disk</span>') +
      row('Audit log', '', '<span class="r">Never trimmed, so the hash chain stays whole</span>') +
      row('Email', '', '<span class="r">' + (mail ? 'Sent through the server’s mail service' : 'Not set up. Messages wait in the server outbox') + '</span>') +
      row('Your data', 'Download everything NEXUS holds about you' + (u.demo ? '.' : ', or close your account and erase it.'), '<button class="btn sm ghost" id="exp" type="button">' + I('download', 15) + 'Export my data</button>') +
      (sample ? row('Sample records', 'Only the sample records go. Documents you uploaded stay.', '<button class="btn sm ghost" id="rm-sample" type="button">Remove sample records</button>') : '') +
      (u.demo && OWNER ? row('Demo workspace', 'Put the sample documents, contacts, rules and history back to their starting point.', '<button class="btn sm ghost" id="reset-demo" type="button">Reset demo data</button>') : '') +
      (u.demo ? '' : row('Delete my account', 'Erases your vault, graph, contacts and audit history. It cannot be undone.', '<button class="btn sm danger" id="wipe" type="button">' + I('trash', 15) + 'Delete my account</button>')));
  }
  function secAppearance() {
    var th = NX.theme.get();
    return sec('appearance', 'Appearance', 'Light or dark. Dark is the default.',
      row('Theme', '', '<div class="seg" role="radiogroup" aria-label="Theme">' + [['light', 'Light'], ['dark', 'Dark']].map(function (t) { return '<button type="button" role="radio" data-th="' + t[0] + '" aria-checked="' + (th === t[0]) + '" aria-pressed="' + (th === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>') +
      tog('rm', 'Reduce motion', 'Your device already asks for this: ' + (NX.reducedMotion() ? 'yes.' : 'no.') + ' Charts and the graph stay still when it is on.', NX.reducedMotion(), true));
  }

  function render() {
    secN = 0; var body = $('#st-body');
    body.innerHTML = (OWNER ? secCheckin() : '') + secSignin() + secReminders() + secProfile() + secDevices() + secNotify() + (OWNER ? secLocation() : '') + secPrivacy() + secAppearance();
    if (!entered) { body.classList.add('enter'); setTimeout(function () { body.classList.remove('enter'); }, 1600); entered = true; }
    NX.hydrateIcons(body); wire(); loadSessions();
  }
  function renderCi() {
    var el = $('#checkin'); if (!el || !ci) return;
    el.querySelector('.setr-rows').innerHTML = ciRows();
    var old = $('#ci-side', el); if (old) old.remove();
    el.firstElementChild.insertAdjacentHTML('beforeend', ciSide());
    NX.hydrateIcons(el); wireCi();
  }
  /* ---------- sessions ---------- */
  function loadSessions() {
    var box = $('#devs'); if (!box) return;
    A.get('/api/me/sessions').then(function (r) {
      if (!$('#devs')) return;
      var list = r.sessions; $('#out-others').hidden = list.length < 2;
      box.innerHTML = list.map(function (s) {
        var d = device(s.ua);
        return '<div class="dev-row" data-id="' + NX.esc(s.id) + '"><span class="tile-ic">' + I(d.mobile ? 'smartphone' : 'laptop', 18) + '</span><div class="grow"><b>' + d.name + '</b><small>' + (s.ip ? NX.esc(s.ip) + ' · ' : '') + (s.current ? 'Active now' : 'Last active ' + NX.relTime(s.lastSeen)) + ' · signed in with ' + (METHOD[s.method] || 'email') + ' ' + NX.relTime(s.created) + '</small></div>' + (s.current ? '<span class="st"><i></i>This device</span>' : '<button class="btn ghost sm" data-out="' + NX.esc(s.id) + '" type="button">Sign out</button>') + '</div>';
      }).join('');
    }, function (e) { box.innerHTML = '<p class="muted">' + NX.esc(e.message) + '</p>'; });
  }

  /* ---------- two-step sign-in ---------- */
  function codes(list, sample) {
    var txt = 'NEXUS recovery codes for ' + me().email + '\nEach code works once. Keep them somewhere safe.\n\n' + list.join('\n') + '\n';
    NX.dialog({ title: sample ? 'Recovery codes' : 'Save your recovery codes', sub: sample ? 'These are sample codes, the same for everyone who opens the demo. On a real account each code signs you in once, and they are shown only when you turn two-step on.' : 'If you lose your phone, each code signs you in once. They are shown only this time.', size: 'sm',
      body: '<div class="rc-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px">' + list.map(function (c) { return '<code class="mono" style="padding:10px 12px;border:1px solid var(--line);border-radius:10px;text-align:center;font-size:14.5px">' + NX.esc(c) + '</code>'; }).join('') + '</div><div class="row gap-8 wrap"><button class="btn ghost sm" id="rc-copy" type="button">' + I('copy', 15) + 'Copy</button><button class="btn ghost sm" id="rc-dl" type="button">' + I('download', 15) + 'Download</button></div>',
      actions: [{ label: sample ? 'Close' : 'I have saved them', kind: 'primary' }],
      onOpen: function (api) {
        $('#rc-copy', api.el).addEventListener('click', function () { try { navigator.clipboard.writeText(txt).then(function () { NX.toast('Codes copied'); }, function () { NX.toast('Copy is not available here. Use Download.', { type: 'info' }); }); } catch (e) { NX.toast('Copy is not available here. Use Download.', { type: 'info' }); } });
        $('#rc-dl', api.el).addEventListener('click', function () { NX.download('nexus-recovery-codes.txt', txt, 'text/plain'); });
      } });
  }
  function qrFor(text) { try { return NX.qr.svg(text, { size: 188, label: 'QR code to add NEXUS to an authenticator app' }); } catch (e) { return ''; } }
  function twofaOn() {
    A.post('/api/me/2fa/setup', {}).then(function (r) {
      var key = r.secret.replace(/(.{4})/g, '$1 ').trim();
      NX.dialog({ title: 'Turn on two-step sign-in', size: 'md',
        body: '<ol class="what" style="margin-bottom:14px"><li><b>Add NEXUS to your authenticator app</b><span>Google Authenticator, Microsoft Authenticator, Authy, 1Password and similar. Scan this code with the app, or choose “enter a setup key” and type the key below.</span></li></ol>' +
          '<div class="tf-qr">' + qrFor(r.uri) + '</div>' +
          '<div style="padding:14px 16px;border:1px dashed var(--line-strong);border-radius:12px;text-align:center"><code class="mono" id="tf-key" style="font-size:18px;letter-spacing:.06em">' + NX.esc(key) + '</code></div><div class="row gap-8 wrap" style="margin:10px 0 18px;justify-content:center"><button class="btn ghost sm" id="tf-copy" type="button">' + I('copy', 15) + 'Copy key</button><a class="btn ghost sm" href="' + NX.esc(r.uri) + '">' + I('smartphone', 15) + 'Open in authenticator</a></div>' +
          '<div class="field"><label for="tf-code">Then enter the 6-digit code it shows</label><input class="input otp" id="tf-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"><span class="err" id="tf-err">That code is not right.</span></div>',
        actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Turn on', kind: 'primary', onClick: function (api, btn) {
          var c = $('#tf-code', api.el); if (!/^\d{6}$/.test(c.value.trim())) { c.closest('.field').classList.add('invalid'); $('#tf-err', api.el).textContent = 'Enter the 6 digits.'; c.focus(); return false; }
          NX.busy(btn, 'Checking…', function () { return A.post('/api/me/2fa/enable', { code: c.value.trim() }); }).then(function (res) {
            api.close(); return A.get('/api/auth/me').then(function (m) { D.hydrate({ user: m.user }); render(); setTimeout(function () { codes(res.recoveryCodes); }, 220); });
          }, function (e) { c.closest('.field').classList.add('invalid'); $('#tf-err', api.el).textContent = e.message; c.select(); });
          return false;
        } }],
        onOpen: function (api) { $('#tf-copy', api.el).addEventListener('click', function () { try { navigator.clipboard.writeText(r.secret).then(function () { NX.toast('Key copied'); }, function () { NX.toast('Copy is not available here. Select the key by hand.', { type: 'info' }); }); } catch (e) { NX.toast('Copy is not available here. Select the key by hand.', { type: 'info' }); } }); $('#tf-code', api.el).focus(); }
      });
    }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
  }
  function twofaOff() {
    var u = me();
    NX.dialog({ title: 'Turn off two-step sign-in?', sub: 'Anyone with your password will be able to sign in.', size: 'sm',
      body: (u.hasPassword ? '<div class="field"><label for="d-pw">Your password</label><input class="input" id="d-pw" type="password" autocomplete="current-password"></div>' : '') + '<div class="field"><label for="d-code">Code from your authenticator app</label><input class="input otp" id="d-code" inputmode="numeric" maxlength="6" placeholder="000000"></div><div class="note err" id="d-err" hidden role="alert"></div>',
      actions: [{ label: 'Keep it on', kind: 'ghost' }, { label: 'Turn off', kind: 'danger', onClick: function (api, btn) {
        var pw = $('#d-pw', api.el), code = $('#d-code', api.el).value.trim(), er = $('#d-err', api.el);
        NX.busy(btn, 'Turning off…', function () { return A.post('/api/me/2fa/disable', { password: pw ? pw.value : undefined, code: code }); }).then(function () { api.close(); return A.get('/api/auth/me').then(function (m) { D.hydrate({ user: m.user }); render(); NX.toast('Two-step sign-in is off.', { type: 'warn' }); }); }, function (e) { er.hidden = false; er.innerHTML = I('alert-circle', 17) + '<span>' + NX.esc(e.message) + '</span>'; NX.hydrateIcons(er); });
        return false;
      } }] });
  }

  /* ---------- delete the account ---------- */
  function wipe() {
    var u = me();
    NX.dialog({ title: 'Delete your account?', sub: 'This erases your Vault, graph, contacts and audit history. It cannot be undone.', size: 'sm',
      body: (u.hasPassword ? '<div class="field"><label for="x-pw">Your password</label><input class="input" id="x-pw" type="password" autocomplete="current-password"></div>' : '') + '<div class="field"><label for="x-conf">Type <b>DELETE</b> to confirm</label><input class="input" id="x-conf" autocomplete="off" placeholder="DELETE"></div><div class="note err" id="x-err" hidden role="alert"></div>',
      actions: [{ label: 'Keep my account', kind: 'ghost' }, { label: 'Delete everything', kind: 'danger', onClick: function (api, btn) {
        var pw = $('#x-pw', api.el), er = $('#x-err', api.el);
        NX.busy(btn, 'Deleting…', function () { return A.del('/api/me', { confirm: $('#x-conf', api.el).value.trim(), password: pw ? pw.value : undefined }); }).then(function () { NX.flash.set('Your account and everything in it was deleted.'); NX.go('index.html'); }, function (e) { er.hidden = false; er.innerHTML = I('alert-circle', 17) + '<span>' + NX.esc(e.message) + '</span>'; NX.hydrateIcons(er); });
        return false;
      } }] });
  }


  /* ---------- check-in settings ---------- */
  function saveCi(patch, msg) {
    var s = Object.assign({}, ci.settings, patch);
    return A.put('/api/checkin', { enabled: s.enabled, intervalDays: s.intervalDays, graceDays: s.graceDays, countLogin: s.countLogin, autoEmergency: s.enabled && s.autoEmergency }).then(function (r) {
      ci = r; if (NX.checkinPill && r.state) NX.checkinPill(r.state); renderCi(); NX.toast(msg || 'Saved.', { duration: 1600 });
    }, function (e) { renderCi(); NX.toast(NX.esc(e.message || 'Could not save.'), { type: 'err' }); });
  }
  function wireCi() {
    var el = $('#checkin'); if (!el || !ci) return;
    var on = $('#ci-on', el); if (on) on.onclick = function () { NX.busy(on, 'Turning on…', function () { return saveCi({ enabled: true }, 'Check-ins are on.'); }); };
    var off = $('#ci-off', el); if (off) off.onclick = function () { NX.confirm({ title: 'Turn off check-ins?', text: 'Nobody will be told if you go quiet, and emergency access will not open by itself.', confirmLabel: 'Turn off' }).then(function (ok) { if (ok) saveCi({ enabled: false }, 'Check-ins are off.'); }); };
    NX.$$('.seg button', el).forEach(function (b) { b.onclick = function () { var n = +b.dataset.v; if (n !== ci.settings.intervalDays) saveCi({ intervalDays: n }, 'Check in every ' + plural(n, 'day') + '.'); }; });
    var gr = $('#ci-grace', el); if (gr) gr.onclick = function () {
      NX.menu(gr, [1, 2, 3, 5, 7, 14].map(function (d) { return { label: hours(d), tick: d === ci.settings.graceDays, onClick: function () { if (d !== ci.settings.graceDays) saveCi({ graceDays: d }, 'Waiting ' + hours(d) + ' after a reminder.'); } }; }), { label: 'Wait after a reminder', dx: 8 });
    };
    var au = $('#ci-auto', el); if (au && !au.disabled) au.onchange = function () { saveCi({ autoEmergency: au.checked }, au.checked ? 'Emergency access will open if every reminder is missed.' : 'Emergency access stays closed.'); };
    var lg = $('#ci-login', el); if (lg) lg.onchange = function () { saveCi({ countLogin: lg.checked }); };
  }
  function loadCi() { if (!OWNER) return; A.get('/api/checkin', { quiet: true }).then(function (r) { ci = r; renderCi(); }, function () { var el = $('#checkin'); if (el) el.remove(); }); }

  function wire() {
    var b = $('#st-body');
    b.querySelectorAll('input[role=switch]').forEach(function (i) {
      if (i.disabled || /^(ci-|tf-|loc-)/.test(i.id)) return;
      i.addEventListener('change', function () {
        var key = i.id, val = i.checked;
        savePref(key, val).then(function () { NX.toast('Saved.', { duration: 1400 }); if (key === 'notifyExpiry') render(); }, function (e) { i.checked = !val; NX.toast(NX.esc(e.message), { type: 'err' }); });
      });
    });
    var rvw = $('#rc-view'); if (rvw) rvw.addEventListener('click', function () { codes(NX.engine.DEMO_RECOVERY.slice(), true); });
    var tf = $('#tf-sw'); if (tf && !tf.disabled) tf.addEventListener('change', function () { var on = me().twofa; tf.checked = on; if (on) twofaOff(); else twofaOn(); });
    var rv = $('#resend-v'); if (rv) rv.addEventListener('click', function () {
      NX.busy(rv, 'Sending…', function () { return A.post('/api/auth/resend-verification', {}); }).then(function (r) { if (r.devLink) { try { sessionStorage.setItem('nx.devlink', r.devLink); } catch (e) { /* ignore */ } NX.toast('Email is not set up here, so use the link in the banner at the top.', { type: 'info', duration: 6000 }); location.reload(); } else NX.toast('Confirmation sent to ' + NX.esc(me().email), { icon: 'send' }); }, function () {});
    });
    var pf = $('#pf'); if (pf) pf.addEventListener('submit', function (e) {
      e.preventDefault(); var n = $('#p-name'), ph = $('#p-phone'), u = me(), jobs = [];
      if (!u.demo) { var bad = n.value.trim().length < 2; n.closest('.field').classList.toggle('invalid', bad); if (bad) return; if (n.value.trim() !== u.name) jobs.push({ name: n.value.trim() }); }
      var body = Object.assign.apply(null, [{}].concat(jobs)); if (ph && ph.value.trim() !== pref('phone', '')) body.prefs = { phone: ph.value.trim() || null };
      if (!Object.keys(body).length) { NX.toast('Nothing to save.', { type: 'info', duration: 1600 }); return; }
      var btn = pf.querySelector('[type=submit]');
      NX.busy(btn, 'Saving…', function () { return A.patch('/api/me', body); }).then(function (r) { D.hydrate({ user: r.user }); NX.toast('Profile saved.'); NX.$$('.role-pill b').forEach(function (el) { el.textContent = r.user.name; }); render(); loadCi2(); }, function () {});
    });
    var pw = $('#pw'); if (pw) pw.addEventListener('submit', function (e) {
      e.preventDefault(); var o = $('#pw-old'), a = $('#pw-new'), c = $('#pw-new2'), er = $('#pw-err'); er.hidden = true;
      var noOld = o && !o.value, shortPw = a.value.length < 8, mism = a.value !== c.value;
      if (o) o.closest('.field').classList.toggle('invalid', noOld); a.closest('.field').classList.toggle('invalid', shortPw); c.closest('.field').classList.toggle('invalid', !shortPw && mism);
      if (noOld || shortPw || mism) return;
      var btn = pw.querySelector('[type=submit]');
      NX.busy(btn, 'Saving…', function () { return A.post('/api/me/password', { current: o ? o.value : undefined, password: a.value }); }).then(function () { NX.toast('Password updated. Other devices were signed out.'); return A.get('/api/auth/me').then(function (m) { D.hydrate({ user: m.user }); render(); loadCi2(); }); }, function (e2) { er.hidden = false; er.innerHTML = I('alert-circle', 17) + '<span>' + NX.esc(e2.message) + '</span>'; NX.hydrateIcons(er); });
    });
    var oo = $('#out-others'); if (oo) oo.addEventListener('click', function () { NX.busy(oo, 'Signing out…', function () { return A.del('/api/me/sessions/others', {}); }).then(function () { NX.toast('Signed out everywhere else.', { type: 'info' }); loadSessions(); }, function () {}); });
    var dv = $('#devs'); if (dv) dv.addEventListener('click', function (e) {
      var x = e.target.closest('[data-out]'); if (!x) return;
      NX.busy(x, 'Signing out…', function () { return A.del('/api/me/sessions/' + encodeURIComponent(x.dataset.out), {}); }).then(function () { var r = x.closest('.dev-row'); r.style.opacity = '0'; r.style.transform = 'translateX(8px)'; setTimeout(function () { loadSessions(); }, 220); NX.toast('Signed out of that device.', { type: 'info' }); }, function () {});
    });
    b.querySelectorAll('[data-th]').forEach(function (x) { x.addEventListener('click', function () { NX.theme.set(x.dataset.th); NX.$$('[data-th]', b).forEach(function (y) { var on = y.dataset.th === x.dataset.th; y.setAttribute('aria-checked', on); y.setAttribute('aria-pressed', on); }); }); });
    var ex = $('#exp'); if (ex) ex.addEventListener('click', function () {
      NX.busy(ex, 'Preparing…', function () { return A.get('/api/me/export'); }).then(function (data) { NX.download('nexus-export.json', JSON.stringify(data, null, 2), 'application/json'); NX.toast('Export downloaded.', { icon: 'download' }); }, function () {});
    });
    var rs = $('#rm-sample'); if (rs) rs.addEventListener('click', function () {
      NX.confirm({ title: 'Remove the sample records?', text: 'Only the sample records go. Documents you uploaded and items you added stay.', confirmLabel: 'Remove sample records', danger: true }).then(function (ok) { if (ok) NX.busy(rs, 'Removing…', function () { return D.removeSample(); }).then(function () { NX.toast('Sample records removed.'); render(); loadCi2(); }, function () {}); });
    });
    var rd = $('#reset-demo'); if (rd) rd.addEventListener('click', function () {
      NX.confirm({ title: 'Reset the demo workspace?', text: 'The sample documents, contacts, rules and history go back to their starting point. You stay signed in.', confirmLabel: 'Reset demo', danger: true }).then(function (ok) {
        if (ok) NX.busy(rd, 'Resetting…', function () { return A.post('/api/me/reset-demo', {}).then(function () { return D.refresh(); }); }).then(function () { NX.toast('Demo data reset.', { type: 'info' }); render(); loadCi2(); }, function () {});
      });
    });
    var lo = $('#loc-on'); if (lo) lo.addEventListener('change', function () {
      var on = lo.checked;
      if (on) NX.location.set({ on: true }).then(function () { NX.toast('Location is on.', { duration: 1800 }); }, function (e) { lo.checked = false; NX.toast(NX.esc(e.message), { type: 'err' }); });
      else { lo.checked = true; NX.confirm({ title: 'Turn location off?', text: 'NEXUS stops saving places, and the places it kept are cleared now.', confirmLabel: 'Turn off', danger: true }).then(function (ok) { if (ok) NX.location.set({ on: false }).then(function () { NX.toast('Location is off. History cleared.', { type: 'info' }); }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); }); }); }
    });
    var lx = $('#loc-exact'); if (lx && !lx.disabled) lx.addEventListener('change', function () { var v = lx.checked; NX.location.set({ precise: v }).then(function () { NX.toast(v ? 'New places are saved exactly.' : 'New places are saved to about 1 km.', { duration: 1800 }); }, function (e) { lx.checked = !v; NX.toast(NX.esc(e.message), { type: 'err' }); }); });
    var lc = $('#loc-clear'); if (lc) lc.addEventListener('click', function () { NX.confirm({ title: 'Clear saved places?', text: 'The places NEXUS kept are removed. Location stays ' + (NX.location.get().on ? 'on' : 'off') + '.', confirmLabel: 'Clear history', danger: true }).then(function (ok) { if (ok) NX.busy(lc, 'Clearing…', function () { return NX.location.clear(); }).then(function () { NX.toast('History cleared.', { type: 'info' }); }, function () {}); }); });
    var wp = $('#wipe'); if (wp) wp.addEventListener('click', wipe);
    wireCi();
  }
  /* after the page is drawn again, the check-in rows come back from what is already known */
  function loadCi2() { if (ci) renderCi(); }

  /* a link such as settings.html#privacy scrolls to that section once the page has settled */
  function toHash() { var h = (location.hash || '').slice(1), el = h && document.getElementById(h); if (el && el.classList.contains('setr')) setTimeout(function () { el.scrollIntoView({ behavior: NX.reducedMotion() ? 'auto' : 'smooth', block: 'start' }); }, 650); }
  window.addEventListener('hashchange', toHash);
  render(); loadCi(); toHash();
  document.addEventListener('nx:state', function (e) { if (OWNER && e.detail && e.detail.key === 'location' && $('#location')) { var sy = window.scrollY; render(); loadCi2(); window.scrollTo(0, sy); } });
  document.addEventListener('nx:checkin', function (e) { if (OWNER && e.detail && e.detail.settings) { ci = e.detail; renderCi(); } });
})();
