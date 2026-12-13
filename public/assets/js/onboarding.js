/* First-run setup for a new account owner: who you are, one trusted contact, what opens in an emergency. Each step saves to the server when you finish. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, $ = NX.$, A = NX.api, s = NX.session.get();
  if (!s) { location.replace('/login.html?next=' + encodeURIComponent('/onboarding.html')); return; }
  if (s.role !== 'owner') { NX.go(NX.roles[s.role].home); return; }
  if (s.user.onboarded) { NX.go('app/dashboard.html'); return; }
  NX.hydrateIcons();
  var th = $('#a-theme'); if (th) { var ti = function () { th.innerHTML = I(NX.theme.get() === 'dark' ? 'sun' : 'moon', 20); th.setAttribute('aria-label', NX.theme.get() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'); }; th.addEventListener('click', function () { NX.theme.toggle(); ti(); }); ti(); }
  var demo = !!s.user.demo, prefs = s.user.prefs || {};
  var step = 0, done = { profile: false, contact: false }, mail = null;
  var data = { name: s.name, phone: prefs.phone || '', contact: null, rules: { fam: true, doc: true, rep: true } };
  var RULES = [['fam', 'family', 'doc:identity', 'Family can see my identity documents', 'Passport, national ID and licence open to family when an emergency is declared.'], ['doc', 'doctor', 'doc:medical', 'My doctor can open my medical records', 'Lab reports and vaccination records open to your doctor in an emergency.'], ['rep', 'representative', 'doc:legal', 'My lawyer can see my legal documents', 'Agreements and registrations open to your representative in an emergency.']];
  var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function bar() { NX.$$('#steps i').forEach(function (b, i) { b.classList.toggle('on', i <= step); }); }
  function show(html, onMount) { $('#ob-body').innerHTML = html; NX.hydrateIcons($('#ob-body')); bar(); var h = $('#ob-body h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } if (onMount) onMount(); }
  function foot(back, nextLabel) { return '<div class="ob-foot">' + (back ? '<button class="btn ghost" id="back" type="button">Back</button>' : '<span></span>') + '<button class="btn primary lg" id="next" type="button">' + nextLabel + '</button></div>'; }
  function enter(sel, fn) { NX.$$(sel).forEach(function (el) { el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); fn(); } }); }); }

  function s0() {
    show('<h1>Welcome, ' + NX.esc(data.name.split(' ')[0]) + '</h1><p class="sub">Three quick steps and your workspace is ready. You can change everything later in Settings.</p><div class="ob-card"><div class="field"><label for="o-name">Your name</label><input class="input" id="o-name" maxlength="80" autocomplete="name" value="' + NX.esc(data.name) + '"' + (demo ? ' readonly' : '') + '><span class="err">Enter your full name.</span></div><div class="field"><label for="o-phone">Phone (optional)</label><input class="input" id="o-phone" type="tel" maxlength="30" autocomplete="tel" placeholder="+91 98765 43210" value="' + NX.esc(data.phone) + '"><span class="hint">Shown on your emergency card so people can reach you.</span></div></div>' + foot(false, 'Continue'), function () {
      function go() { var n = $('#o-name'), bad = n.value.trim().length < 2; n.closest('.field').classList.toggle('invalid', bad); if (bad) return; data.name = n.value.trim(); data.phone = $('#o-phone').value.trim(); step = 1; s1(); }
      $('#next').addEventListener('click', go); enter('#o-name,#o-phone', go);
    });
  }
  function s1() {
    var c = data.contact || {};
    show('<h1>Add your first trusted contact</h1><p class="sub">Someone who should be able to help if you cannot. They get an invitation, and they only ever see what their role allows.</p><div class="ob-card"><div class="field"><label for="c-name">Full name</label><input class="input" id="c-name" maxlength="80" value="' + NX.esc(c.name || '') + '" placeholder="Karthik Rao"><span class="err">Enter their name.</span></div><div class="field"><label for="c-mail">Email</label><input class="input" id="c-mail" type="email" value="' + NX.esc(c.email || '') + '" placeholder="karthik@example.com"><span class="err">Enter a valid email address.</span></div><div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:16px"><div class="field"><label for="c-rel">Relationship</label><input class="input" id="c-rel" maxlength="40" value="' + NX.esc(c.relation || '') + '" placeholder="Brother"></div><div class="field"><label for="c-role">Access role</label><select class="input" id="c-role">' + Object.keys(D.ROLES).map(function (r) { return '<option value="' + r + '"' + ((c.role || 'family') === r ? ' selected' : '') + '>' + D.ROLES[r].label + '</option>'; }).join('') + '</select></div></div></div>' + foot(true, 'Continue') + '<p style="text-align:center;margin-top:14px"><button class="btn ghost sm" id="skip1" type="button">Skip for now</button></p>', function () {
      $('#back').addEventListener('click', function () { step = 0; s0(); });
      $('#skip1').addEventListener('click', function () { data.contact = null; step = 2; s2(); });
      function go() {
        var n = $('#c-name'), m = $('#c-mail'), bad1 = n.value.trim().length < 2, bad2 = !EMAIL.test(m.value.trim());
        n.closest('.field').classList.toggle('invalid', bad1); m.closest('.field').classList.toggle('invalid', bad2); if (bad1 || bad2) return;
        data.contact = { name: n.value.trim(), email: m.value.trim(), relation: $('#c-rel').value.trim() || 'Contact', role: $('#c-role').value }; step = 2; s2();
      }
      $('#next').addEventListener('click', go); enter('#c-name,#c-mail,#c-rel', go);
    });
  }
  function s2() {
    show('<h1>Choose what opens in an emergency</h1><p class="sub">These rules only apply once an emergency is declared. On an ordinary day each role sees far less. You can fine-tune every rule later in Access policies.</p><div class="ob-card">' + RULES.map(function (r) { return '<label class="ob-opt" for="r-' + r[0] + '"><span class="grow"><b>' + r[3] + '</b><small>' + r[4] + '</small></span><span class="switch"><input type="checkbox" id="r-' + r[0] + '" role="switch"' + (data.rules[r[0]] ? ' checked' : '') + '><i></i></span></label>'; }).join('') + '</div>' + foot(true, 'Finish setup'), function () {
      $('#back').addEventListener('click', function () { step = 1; s1(); });
      $('#next').addEventListener('click', function () { RULES.forEach(function (r) { data.rules[r[0]] = $('#r-' + r[0]).checked; }); finish($('#next')); });
    });
  }

  /* every part is saved once, so pressing the button again after an error only repeats what failed */
  function finish(btn) {
    NX.busy(btn, 'Setting up…', function () {
      var chain = Promise.resolve();
      if (!done.profile) chain = chain.then(function () {
        var body = { prefs: { phone: data.phone || null } }; if (!demo && data.name !== s.name) body.name = data.name;
        return A.patch('/api/me', body).then(function () { done.profile = true; });
      });
      if (data.contact && !done.contact) chain = chain.then(function () {
        return A.post('/api/contacts', data.contact).then(function (r) { done.contact = true; mail = r.mail || {}; });
      });
      chain = chain.then(function () {
        return A.get('/api/policy').then(function (r) {
          var p = JSON.parse(JSON.stringify(r.policy)), diff = false;
          RULES.forEach(function (x) { var want = data.rules[x[0]] ? 'view' : 'summary'; if (p.emergency[x[1]][x[2]] !== want) { p.emergency[x[1]][x[2]] = want; diff = true; } });
          return diff ? A.put('/api/policy', { policy: p }) : null;
        });
      });
      return chain.then(function () { return A.patch('/api/me', { onboarded: true }); });
    }).then(complete, function () {});
  }

  function mailLine() {
    if (!data.contact) return 'No contact added yet. You can add one from Trusted contacts at any time.';
    var who = NX.esc(data.contact.name), role = D.ROLES[data.contact.role].label.toLowerCase();
    if (mail && mail.delivered) return who + ' was emailed an invitation as your ' + role + ' contact.';
    if (mail && mail.devLink) return who + ' is added as your ' + role + ' contact. This server has no email service, so give them the link below.';
    return who + ' is added as your ' + role + ' contact, but email is not set up on this server, so no invitation was sent. Send it again from Trusted contacts once email works.';
  }
  function complete() {
    step = 3; var on = RULES.filter(function (r) { return data.rules[r[0]]; }).length;
    show('<div class="done-card"><span class="tile-ic ok"><i data-i="check-circle" data-s="32"></i></span><h1>You are all set</h1><p class="sub">' + mailLine() + ' ' + on + ' of 3 emergency rules are on.</p>' +
      (mail && mail.devLink ? '<div class="row gap-8" style="max-width:520px;margin:0 auto 22px;text-align:left"><input class="input grow" id="ob-link" readonly value="' + NX.esc(mail.devLink) + '" aria-label="Invitation link"><button class="btn ghost" id="ob-copy" type="button">' + I('copy', 16) + 'Copy</button></div>' : '') +
      '<div class="row gap-12" style="justify-content:center;flex-wrap:wrap"><a class="btn primary lg" href="/app/dashboard.html">Open my dashboard</a><button class="btn ghost lg" id="ob-sample" type="button">' + I('sparkles', 17) + 'Fill with sample records first</button></div><p class="faint" style="font-size:13px;margin-top:14px">Sample records are clearly marked, and you can remove them in one click.</p></div>', function () {
      var cp = $('#ob-copy'); if (cp) cp.addEventListener('click', function () { var inp = $('#ob-link'); try { navigator.clipboard.writeText(inp.value).then(function () { NX.toast('Link copied'); }, function () { inp.select(); }); } catch (e) { inp.select(); } });
      $('#ob-sample').addEventListener('click', function () { var b = this; NX.busy(b, 'Adding…', function () { return A.post('/api/workspace/sample', {}); }).then(function () { NX.go('app/dashboard.html'); }, function () {}); });
    });
  }

  /* skipping still counts as set up, otherwise every page would send you back here */
  $('#skip').addEventListener('click', function (e) { e.preventDefault(); A.patch('/api/me', { onboarded: true }).then(function () { NX.go('app/dashboard.html'); }, function (err) { NX.toast(NX.esc(err.message), { type: 'err' }); }); });
  s0();
})();
