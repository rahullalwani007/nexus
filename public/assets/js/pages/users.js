/* Users: accounts and roles only. Names, emails, role, status and a document count. Never titles or files. */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, A = NX.api, me = NX.sess;
  var st = { role: 'all', q: '', status: 'all' }, users = [], loaded = false;
  var RL = { owner: 'Account owner', contact: 'Trusted contact', admin: 'Administrator' };
  var RB = { owner: 'brand', contact: 'info', admin: 'ai' };
  var status = function (u) { return u.status === 'suspended' ? 'suspended' : u.invited ? 'invited' : 'active'; };
  var stb = function (s) { return '<span class="badge ' + (s === 'active' ? 'ok' : s === 'invited' ? 'warn' : 'danger') + '">' + s.charAt(0).toUpperCase() + s.slice(1) + '</span>'; };
  var isMe = function (u) { return u.id === (NX.data.user() || {}).id; };

  function load() {
    return A.get('/api/admin/users').then(function (r) { users = r.users; loaded = true; all(); }, function (e) {
      $('#us-body').innerHTML = '<tr><td colspan="6">' + NX.loadError.html({ title: 'Could not load users', text: e.message }) + '</td></tr>'; NX.loadError.wire($('#us-body'), load);
    });
  }
  function chips() {
    var c = { all: users.length, owner: 0, contact: 0, admin: 0 }; users.forEach(function (u) { c[u.role]++; });
    $('#us-chips').innerHTML = [['all', 'Everyone'], ['owner', 'Account owners'], ['contact', 'Trusted contacts'], ['admin', 'Administrators']].map(function (x) { return '<button class="chip" data-r="' + x[0] + '" aria-pressed="' + (st.role === x[0]) + '">' + x[1] + '<span class="n">' + c[x[0]] + '</span></button>'; }).join('');
  }
  function tags(u) {
    var t = []; if (u.google) t.push('Google'); if (u.twofa) t.push('2-step'); if (!u.verified && !u.invited) t.push('Email not verified'); if (u.demo) t.push('Demo');
    return t.length ? '<span class="us-tags">' + t.map(function (x) { return '<span>' + x + '</span>'; }).join('') + '</span>' : '';
  }
  function body() {
    if (!loaded) { $('#us-body').innerHTML = '<tr><td colspan="6"><div class="skel" style="height:56px;margin:6px 0"></div><div class="skel" style="height:56px;margin:6px 0"></div><div class="skel" style="height:56px;margin:6px 0"></div></td></tr>'; return; }
    var q = st.q.toLowerCase(), rows = users.filter(function (u) { return (st.role === 'all' || u.role === st.role) && (st.status === 'all' || status(u) === st.status) && (!q || (u.name + ' ' + u.email).toLowerCase().indexOf(q) > -1); });
    $('#us-body').innerHTML = rows.map(function (u) {
      var self = isMe(u);
      return '<tr data-id="' + NX.esc(u.id) + '"><td><span class="row gap-12">' + NX.avatar(u.name, 36) + '<span class="col" style="gap:1px"><b>' + NX.esc(u.name) + (self ? ' <span class="faint" style="font-weight:500">(you)</span>' : '') + '</b><small class="faint">' + NX.esc(u.email) + '</small>' + tags(u) + '<span class="badge us-rm ' + RB[u.role] + '">' + RL[u.role] + '</span></span></span></td><td><span class="badge ' + RB[u.role] + '">' + RL[u.role] + '</span></td><td>' + stb(status(u)) + '</td><td class="num tnum">' + (u.role === 'owner' ? u.docs : '<span class="faint">—</span>') + '</td><td class="nowrap faint">' + (u.last ? NX.relTime(u.last) : 'Never') + '</td><td class="act"><button class="icon-btn" data-menu="' + NX.esc(u.id) + '" aria-label="Actions for ' + NX.esc(u.name) + '" aria-haspopup="true">' + I('more', 18) + '</button></td></tr>';
    }).join('') || '<tr><td colspan="6"><div class="empty">' + I('search', 28) + '<h4>No users match</h4><p>Clear the search or filters.</p></div></td></tr>';
    NX.hydrateIcons($('#us-body'));
  }
  function all() { chips(); body(); }
  function swap(u) { users = users.map(function (x) { return x.id === u.id ? u : x; }); all(); }

  var pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function menu(btn) {
    closePop(); var u = users.filter(function (x) { return x.id === btn.dataset.menu; })[0]; if (!u) return; var self = isMe(u), susp = u.status === 'suspended';
    pop = NX.h('<div class="us-pop" role="menu"><button role="menuitem" data-a="role"' + (self ? ' disabled' : '') + '>' + I('key', 16) + 'Change role</button><button role="menuitem" data-a="reset"' + (u.demo ? ' disabled' : '') + '>' + I('mail', 16) + (u.invited ? 'Send the invite again' : 'Send password reset') + '</button><hr class="sep"><button role="menuitem" class="danger" data-a="' + (susp ? 'restore' : 'suspend') + '"' + (self ? ' disabled' : '') + '>' + I(susp ? 'user-check' : 'lock', 16) + (susp ? 'Reactivate account' : 'Suspend account') + '</button></div>');
    document.body.appendChild(pop); NX.hydrateIcons(pop);
    var r = btn.getBoundingClientRect(); pop.style.top = (r.bottom + window.scrollY + 6) + 'px'; pop.style.left = Math.max(12, r.right + window.scrollX - pop.offsetWidth) + 'px';
    pop.addEventListener('click', function (e) { var a = e.target.closest('[data-a]'); if (a && !a.disabled) { closePop(); act(a.dataset.a, u); } });
    var f = pop.querySelector('button:not([disabled])'); if (f) f.focus();
  }
  document.addEventListener('click', function (e) { if (pop && !e.target.closest('.us-pop') && !e.target.closest('[data-menu]')) closePop(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });

  function linkDialog(u, link, title) {
    var body = NX.h('<div><p class="muted" style="font-size:14.5px;margin-bottom:12px">This server has no email service set up, so the message was not sent. Give ' + NX.esc(u.name.split(' ')[0]) + ' this link instead.</p><div class="row gap-8"><input class="input grow" id="us-link" readonly value="' + NX.esc(link) + '"><button class="btn primary" id="us-copy" type="button">' + I('copy', 16) + 'Copy</button></div></div>');
    NX.dialog({ title: title, sub: NX.esc(u.name) + ' · ' + NX.esc(u.email), body: body, size: 'sm', actions: [{ label: 'Done', kind: 'primary' }], onOpen: function (api) {
      var inp = $('#us-link', api.el); $('#us-copy', api.el).addEventListener('click', function () { try { navigator.clipboard.writeText(inp.value).then(function () { NX.toast('Link copied'); }, function () { inp.select(); }); } catch (e) { inp.select(); } });
    } });
  }

  function act(a, u) {
    if (a === 'reset') {
      A.post('/api/admin/users/' + encodeURIComponent(u.id) + '/reset', {}).then(function (r) {
        if (r.delivered) NX.toast((u.invited ? 'Invite' : 'Reset link') + ' sent to ' + NX.esc(u.email), { icon: 'mail' });
        else if (r.devLink) linkDialog(u, r.devLink, u.invited ? 'Invite ready' : 'Reset link ready');
        else NX.toast('Email is not set up on this server, so nothing was sent to ' + NX.esc(u.email) + '.', { type: 'warn', duration: 7000 });
      }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
    } else if (a === 'suspend') {
      NX.confirm({ title: 'Suspend ' + NX.esc(u.name) + '?', text: 'They are signed out right away and cannot sign in until you reactivate the account. Their data is kept.', confirmLabel: 'Suspend', danger: true }).then(function (ok) {
        if (ok) A.patch('/api/admin/users/' + encodeURIComponent(u.id), { status: 'suspended' }).then(function (r) { swap(r.user); NX.toast('Account suspended.', { type: 'warn' }); }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
      });
    } else if (a === 'restore') {
      A.patch('/api/admin/users/' + encodeURIComponent(u.id), { status: 'active' }).then(function (r) { swap(r.user); NX.toast('Account reactivated.'); }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); });
    } else if (a === 'role') {
      var f = NX.h('<div class="field"><label for="ur">Role</label><select class="input" id="ur">' + Object.keys(RL).map(function (r) { return '<option value="' + r + '"' + (r === u.role ? ' selected' : '') + '>' + RL[r] + '</option>'; }).join('') + '</select><span class="hint">Roles decide which pages a person can open. Their records are kept when the role changes.</span></div>');
      NX.dialog({ title: 'Change role for ' + NX.esc(u.name), body: f, size: 'sm', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save role', kind: 'primary', onClick: function (api, btn) {
        var r = f.querySelector('#ur').value; if (r === u.role) return;
        NX.busy(btn, 'Saving…', function () { return A.patch('/api/admin/users/' + encodeURIComponent(u.id), { role: r }); }).then(function (res) { api.close(); swap(res.user); NX.toast('Role updated to ' + RL[r].toLowerCase() + '.'); }, function () {});
        return false;
      } }] });
    }
  }
  $('#us-body').addEventListener('click', function (e) { var b = e.target.closest('[data-menu]'); if (b) { e.stopPropagation(); menu(b); } });
  $('#us-chips').addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (b) { st.role = b.dataset.r; all(); } });
  $('#us-q').addEventListener('input', NX.debounce(function (e) { st.q = e.target.value; body(); }, 120));
  $('#us-status').addEventListener('change', function (e) { st.status = e.target.value; body(); });
  $('#us-invite').addEventListener('click', function () {
    var f = NX.h('<form class="col" style="gap:16px" novalidate><div class="field"><label for="iu-n">Name</label><input class="input" id="iu-n" autocomplete="off" maxlength="80" placeholder="Full name"><span class="err">Enter their name.</span></div><div class="field"><label for="iu-m">Email</label><input class="input" id="iu-m" type="email" autocomplete="off" placeholder="name@example.com"><span class="err">Enter a valid email address.</span></div><div class="field"><label for="iu-r">Role</label><select class="input" id="iu-r">' + Object.keys(RL).map(function (r) { return '<option value="' + r + '">' + RL[r] + '</option>'; }).join('') + '</select></div></form>');
    NX.dialog({ title: 'Invite a user', sub: 'They get an email with a link to choose a password.', body: f, size: 'sm', actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Send invite', kind: 'primary', onClick: function (api, btn) {
      var n = f.querySelector('#iu-n'), m = f.querySelector('#iu-m'), badN = n.value.trim().length < 2, badM = !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.value.trim());
      n.closest('.field').classList.toggle('invalid', badN); m.closest('.field').classList.toggle('invalid', badM); if (badN || badM) return false;
      NX.busy(btn, 'Sending…', function () { return A.post('/api/admin/users', { name: n.value.trim(), email: m.value.trim(), role: f.querySelector('#iu-r').value }); }).then(function (r) {
        api.close(); users.unshift(r.user); all();
        if (r.devLink) linkDialog(r.user, r.devLink, 'Invite ready'); else NX.toast('Invite sent to ' + NX.esc(r.user.email), { icon: 'send' });
      }, function () {});
      return false;
    } }] });
  });
  body(); load();
})();
