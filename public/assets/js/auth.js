/* NEXUS — sign in, sign up, Google, two-step check, password reset, email confirmation, invitations. All of it talks to the server. */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, $$ = NX.$$, A = NX.api;
  NX.hydrateIcons();
  var params = new URLSearchParams(location.search), page = document.body.dataset.page;
  var cfg = (NX.boot && NX.boot.config) || {}, me = NX.boot && NX.boot.user;
  var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  var DEMO = { owner: ['AR', 'Ananya Rao', 'Account owner, sample records'], contact: ['KR', 'Karthik Rao', 'Trusted contact, family'], doctor: ['SI', 'Dr. Sunita Iyer', 'Trusted contact, doctor'], admin: ['AD', 'Administrator', 'Accounts and health only'] };
  var invite = params.get('invite') || '', inviteInfo = null;

  function safeNext(n) { n = String(n || '').replace(/^\//, ''); return /^app\/[a-z-]+\.html(\?[\w=&.%-]*)?$/.test(n) ? n : null; }
  /* someone who just accepted an invitation goes to what was shared with them, whichever role they hold */
  function inviteNote(r) { if (r.invite && r.invite.error) NX.flash.set(r.invite.error); else if (r.invite && r.invite.ok) NX.flash.set('Invitation accepted. You can now see what ' + (r.invite.ownerName || 'they') + ' shares with you.'); }
  function finish(r) { NX.go(safeNext(params.get('next')) || (r.invite && r.invite.ok ? 'app/shared.html' : '') || r.next || 'app/dashboard.html'); }
  function field(el, bad) { var f = el.closest('.field'); f.classList.toggle('invalid', !!bad); return !bad; }
  function eye(btn, input) {
    btn.innerHTML = I('eye', 18);
    btn.addEventListener('click', function () { var show = input.type === 'password'; input.type = show ? 'text' : 'password'; btn.innerHTML = I(show ? 'eye-off' : 'eye', 18); btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); btn.setAttribute('aria-pressed', show); });
  }
  function busy(btn, on, label) { btn.classList.toggle('is-loading', on); btn.disabled = on; btn.innerHTML = on ? '<span class="spin"></span>' + label : btn.dataset.label; }
  function say(el, kind, html) { el.className = 'note ' + kind; el.innerHTML = I(kind === 'err' ? 'alert-circle' : kind === 'ok' ? 'check-circle' : 'info', 17) + '<span>' + html + '</span>'; el.hidden = false; }
  function clear(el) { el.hidden = true; }
  function strength(v) { var s = 0; if (v.length >= 8) s++; if (v.length >= 12) s++; if (/[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v)) s++; if (/[^A-Za-z0-9]/.test(v) || v.length >= 16) s++; return v.length < 8 ? Math.min(s, 1) : Math.max(s, 1); }

  var th = $('#a-theme'); if (th) { var ti = function () { th.innerHTML = I(NX.theme.get() === 'dark' ? 'sun' : 'moon', 20); th.setAttribute('aria-label', NX.theme.get() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'); }; th.addEventListener('click', function () { NX.theme.toggle(); ti(); }); ti(); }

  /* ---------- Google: the browser gets a signed ID token from Google, the server checks it ---------- */
  function googleButton(slot, mode) {
    if (!slot) return;
    if (!cfg.googleClientId) {
      slot.innerHTML = '<button class="btn ghost lg block" type="button" disabled>' + (mode === 'signup' ? 'Sign up with Google' : 'Continue with Google') + '</button><p class="fine">Google sign-in is not switched on for this server yet. The README explains the two-minute setup.</p>';
      NX.hydrateIcons(slot); return;
    }
    var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
    s.onerror = function () { slot.innerHTML = '<p class="fine">Google could not be reached from this network. Use your email and password instead.</p>'; };
    s.onload = function () {
      if (!window.google || !google.accounts) return s.onerror();
      google.accounts.id.initialize({
        client_id: cfg.googleClientId, ux_mode: 'popup', context: mode === 'signup' ? 'signup' : 'signin', itp_support: true,
        callback: function (resp) {
          var err = $('#form-err'); clear(err); slot.style.opacity = '.55'; slot.style.pointerEvents = 'none';
          A.post('/api/auth/google', { credential: resp.credential, invite: invite || undefined }).then(function (r) {
            inviteNote(r);
            finish(r);
          }, function (e) { slot.style.opacity = ''; slot.style.pointerEvents = ''; say(err, 'err', NX.esc(e.message)); });
        }
      });
      var w = Math.max(220, Math.min(400, slot.parentElement.clientWidth || 380));
      google.accounts.id.renderButton(slot, { type: 'standard', theme: NX.theme.get() === 'dark' ? 'filled_black' : 'outline', size: 'large', text: mode === 'signup' ? 'signup_with' : 'continue_with', shape: 'rectangular', logo_alignment: 'left', width: w });
    };
    document.head.appendChild(s);
  }

  /* ---------- an invitation link (?invite=…) ---------- */
  function loadInvite() {
    if (!invite) return Promise.resolve(null);
    return A.get('/api/invites/' + encodeURIComponent(invite), { quiet: true }).then(function (r) { inviteInfo = r; return r; }, function (e) { var n = $('#notice'); if (n) say(n, 'err', NX.esc(e.message)); invite = ''; return null; });
  }

  /* ---------- sign in ---------- */
  if (page === 'login') {
    var form = $('#f'), em = $('#email'), pw = $('#pw'), sub = $('#go'), ferr = $('#form-err'), notice = $('#notice'), ticket = null, recMode = false;
    sub.dataset.label = sub.innerHTML; eye($('#pw-eye'), pw);
    var fl = NX.flash.take(); if (fl) say(notice, 'info', NX.esc(fl));

    try { localStorage.setItem('nx.demo', cfg.demo ? '1' : '0'); } catch (e) { /* storage off */ }
    if (!cfg.demo) document.documentElement.classList.remove('demo-hint');
    if (cfg.demo) {
      var demo = $('#demo-grid'); $('#demo-wrap').hidden = false;
      demo.innerHTML = Object.keys(DEMO).map(function (r) { return '<button type="button" class="demo-btn" data-d="' + r + '"><span class="avt" aria-hidden="true">' + DEMO[r][0] + '</span><span>' + DEMO[r][1] + '<small>' + DEMO[r][2] + '</small></span></button>'; }).join('');
      var demoIn = function (r) {
        $('#signing').hidden = false; $('#signing-t').textContent = 'Signing you in as ' + DEMO[r][1] + '…'; var sb = demo.querySelector('[data-d="' + r + '"]'); if (sb) sb.classList.add('sel');
        (me ? A.post('/api/auth/logout', {}, { quiet: true }).catch(function () {}) : Promise.resolve()).then(function () { return A.post('/api/auth/demo', { role: r }); }).then(finish, function (e) { $('#signing').hidden = true; demo.querySelectorAll('.sel').forEach(function (x) { x.classList.remove('sel'); }); say(ferr, 'err', NX.esc(e.message)); });
      };
      demo.addEventListener('click', function (e) { var b = e.target.closest('[data-d]'); if (b) demoIn(b.dataset.d); });
      var d = params.get('demo'); if (DEMO[d]) demoIn(d);
    }
    googleButton($('#g-slot'), 'signin');

    if (me && !params.get('demo') && !params.get('verify') && !invite) {
      var n = $('#already'); n.hidden = false; n.querySelector('span').innerHTML = 'You are signed in as <b>' + NX.esc(me.name) + '</b>.';
      $('#a-go').href = '/' + (safeNext(params.get('next')) || NX.roles[me.role].home);
      $('#a-out').addEventListener('click', function () { A.post('/api/auth/logout', {}, { quiet: true }).catch(function () {}).then(function () { n.hidden = true; me = null; }); });
    }

    if (params.get('verify')) {
      A.post('/api/auth/verify', { token: params.get('verify') }, { quiet: true }).then(function () { say(notice, 'ok', 'Your email is confirmed. Sign in to continue.'); }, function (e) { say(notice, 'err', NX.esc(e.message)); });
      history.replaceState(null, '', location.pathname);
    }
    loadInvite().then(function (inv) {
      if (!inv) return;
      if (!inv.hasAccount) { location.replace('/register.html?invite=' + encodeURIComponent(invite)); return; }
      $('#h').textContent = 'Accept the invitation'; $('#sub').innerHTML = '<b>' + NX.esc(inv.ownerName) + '</b> added you as <b>' + NX.esc(inv.roleLabel.toLowerCase()) + '</b>. Sign in as ' + NX.esc(inv.email) + ' to accept.';
      em.value = inv.email; em.readOnly = true;
      /* already signed in: accept straight away if it is the right person, otherwise say who it is for */
      if (me && me.email && me.email.toLowerCase() === inv.email.toLowerCase()) {
        $('#sub').textContent = 'Accepting the invitation…'; $('#go').disabled = true;
        A.post('/api/invites/accept', { token: invite }).then(function (r) { NX.flash.set('Invitation accepted. You can now see what ' + (r.ownerName || 'they') + ' shares with you.'); NX.go('app/shared.html'); }, function (e) { $('#go').disabled = false; $('#sub').innerHTML = 'Sign in as ' + NX.esc(inv.email) + ' to accept.'; say(notice, 'err', NX.esc(e.message)); });
        return;
      }
      if (me) {
        var n2 = $('#already'); n2.hidden = false; n2.querySelector('span').innerHTML = 'You are signed in as <b>' + NX.esc(me.email) + '</b>, but this invitation is for <b>' + NX.esc(inv.email) + '</b>.';
        $('#a-go').hidden = true;
        $('#a-out').addEventListener('click', function () { A.post('/api/auth/logout', {}, { quiet: true }).catch(function () {}).then(function () { n2.hidden = true; me = null; pw.focus(); }); });
      } else pw.focus();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault(); clear(ferr);
      var a = field(em, !EMAIL.test(em.value.trim())), b = field(pw, !pw.value);
      if (!a || !b) { (a ? pw : em).focus(); return; }
      busy(sub, true, 'Signing in…');
      A.post('/api/auth/login', { email: em.value.trim(), password: pw.value, invite: invite || undefined }).then(function (r) {
        if (r.needs2fa) { ticket = r.ticket; busy(sub, false); $('#step-login').hidden = true; $('#demo-wrap').hidden = true; $('#f2').hidden = false; $('#otp').focus(); return; }
        inviteNote(r);
        finish(r);
      }, function (er) { busy(sub, false); say(ferr, 'err', NX.esc(er.message)); pw.select(); });
    });
    em.addEventListener('input', function () { if (em.closest('.field').classList.contains('invalid')) field(em, !EMAIL.test(em.value.trim())); });

    /* second step */
    var f2 = $('#f2'), otp = $('#otp'), go2 = $('#go2'), err2 = $('#form-err2'); go2.dataset.label = go2.innerHTML;
    $('#recovery').addEventListener('click', function () {
      recMode = !recMode; otp.value = ''; otp.maxLength = recMode ? 12 : 6; otp.placeholder = recMode ? 'xxxxx-xxxxx' : '000000'; otp.inputMode = recMode ? 'text' : 'numeric'; otp.classList.toggle('otp', !recMode);
      $('#otp-l').textContent = recMode ? 'Recovery code' : 'Authenticator code'; this.textContent = recMode ? 'Use the authenticator app instead' : 'Use a recovery code';
      $('#sub2').textContent = recMode ? 'Enter one of the recovery codes you saved when you turned on two-step sign-in. Each works once.' : 'Open your authenticator app and enter the 6-digit code for NEXUS.'; otp.focus();
    });
    $('#back').addEventListener('click', function () { f2.hidden = true; $('#step-login').hidden = false; if (cfg.demo) $('#demo-wrap').hidden = false; ticket = null; pw.value = ''; pw.focus(); });
    otp.addEventListener('input', function () { if (!recMode && /^\d{6}$/.test(otp.value)) f2.requestSubmit(); });
    f2.addEventListener('submit', function (e) {
      e.preventDefault(); clear(err2); if (!field(otp, !otp.value.trim())) return;
      busy(go2, true, 'Checking…');
      A.post('/api/auth/2fa', { ticket: ticket, code: otp.value.trim() }).then(function (r) { inviteNote(r); finish(r); }, function (er) {
        busy(go2, false); say(err2, 'err', NX.esc(er.message)); if (er.status === 401 && /expired/i.test(er.message)) { setTimeout(function () { $('#back').click(); }, 1400); } otp.select();
      });
    });
  }

  /* ---------- create an account ---------- */
  if (page === 'register') {
    var rf = $('#f'), nm = $('#name'), rem = $('#email'), rpw = $('#pw'), meter = $('#meter'), mlab = $('#mlab'), rsub = $('#go'), rerr = $('#form-err');
    rsub.dataset.label = rsub.innerHTML; eye($('#pw-eye'), rpw);
    googleButton($('#g-slot'), 'signup');
    rpw.addEventListener('input', function () { var s = rpw.value ? strength(rpw.value) : 0; meter.dataset.s = s; mlab.textContent = rpw.value ? ['', 'Weak', 'Okay', 'Good', 'Strong'][s] : 'At least 8 characters. Longer is better; mix in numbers and a symbol.'; });
    if (me && !invite) { say($('#notice'), 'info', 'You are already signed in as <b>' + NX.esc(me.name) + '</b>. <a href="/' + NX.roles[me.role].home + '">Continue</a>'); }
    loadInvite().then(function (inv) {
      if (!inv) return;
      if (inv.hasAccount) { location.replace('/login.html?invite=' + encodeURIComponent(invite)); return; }
      $('#h').textContent = 'Join ' + inv.ownerName; $('#sub').innerHTML = '<b>' + NX.esc(inv.ownerName) + '</b> added you as <b>' + NX.esc(inv.roleLabel.toLowerCase()) + '</b>. Create a password to see what they choose to share with you.';
      rem.value = inv.email; rem.readOnly = true; $('#login-link').href = '/login.html?invite=' + encodeURIComponent(invite); nm.focus();
    });
    rf.addEventListener('submit', function (e) {
      e.preventDefault(); clear(rerr);
      var a = field(nm, nm.value.trim().length < 2), b = field(rem, !EMAIL.test(rem.value.trim())), c = field(rpw, rpw.value.length < 8);
      if (!(a && b && c)) { (!a ? nm : !b ? rem : rpw).focus(); return; }
      busy(rsub, true, 'Creating account…');
      A.post('/api/auth/register', { name: nm.value.trim(), email: rem.value.trim(), password: rpw.value, invite: invite || undefined }).then(function (r) {
        if (r.devLink) { try { sessionStorage.setItem('nx.devlink', r.devLink); } catch (x) { /* ignore */ } }
        inviteNote(r);
        finish(r);
      }, function (er) {
        busy(rsub, false);
        if (er.status === 409) say(rerr, 'err', NX.esc(er.message) + ' <a href="/login.html">Sign in</a>'); else { say(rerr, 'err', NX.esc(er.message)); if (/password/i.test(er.message)) { field(rpw, true); $('#pw-err').textContent = er.message; } }
      });
    });
  }

  /* ---------- forgot password, and choosing a new one ---------- */
  if (page === 'forgot') {
    var ff = $('#f'), fe = $('#email'), fs = $('#go'), ferr2 = $('#form-err'); fs.dataset.label = fs.innerHTML;
    var token = params.get('token');
    if (token) {
      $('#ask').hidden = true; $('#foot').hidden = true;
      var np = $('#np'), np2 = $('#np2'), gn = $('#go-new'), nerr = $('#form-err-new'), nm2 = $('#meter'); gn.dataset.label = gn.innerHTML; eye($('#np-eye'), np);
      if (params.get('welcome')) { $('#c-h').textContent = 'Welcome to NEXUS'; $('#c-sub').textContent = 'An administrator set up your account. Choose a password to get started.'; }
      A.get('/api/auth/reset/' + encodeURIComponent(token), { quiet: true }).then(function () { $('#choose').hidden = false; np.focus(); }, function () { $('#bad').hidden = false; });
      np.addEventListener('input', function () { nm2.dataset.s = np.value ? strength(np.value) : 0; });
      $('#f-new').addEventListener('submit', function (e) {
        e.preventDefault(); clear(nerr);
        var a = field(np, np.value.length < 8), b = field(np2, np.value !== np2.value); if (!a || !b) { (a ? np2 : np).focus(); return; }
        busy(gn, true, 'Saving…');
        A.post('/api/auth/reset', { token: token, password: np.value }, { quiet: true }).then(function () { $('#choose').hidden = true; $('#done').hidden = false; history.replaceState(null, '', location.pathname); }, function (er) { busy(gn, false); say(nerr, 'err', NX.esc(er.message)); });
      });
    }
    ff.addEventListener('submit', function (e) {
      e.preventDefault(); clear(ferr2); if (!field(fe, !EMAIL.test(fe.value.trim()))) { fe.focus(); return; }
      busy(fs, true, 'Sending…');
      A.post('/api/auth/forgot', { email: fe.value.trim() }, { quiet: true }).then(function (r) {
        $('#ask').hidden = true; $('#sent').hidden = false; $('#sent-to').textContent = fe.value.trim();
        if (r.devLink) { $('#dev-box').hidden = false; $('#dev-link').href = r.devLink; }
      }, function (er) { busy(fs, false); say(ferr2, 'err', NX.esc(er.message)); });
    });
    $('#again').addEventListener('click', function () { $('#sent').hidden = true; $('#ask').hidden = false; busy(fs, false); });
  }
})();
