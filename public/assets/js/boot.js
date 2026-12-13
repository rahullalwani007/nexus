/* NEXUS — page loader.
   Every page includes only this script, with data-load="…" listing what it needs, in order.
   For signed-in pages it first asks the server who you are and what you own, so nothing renders half-empty. */
(function () {
  var NX = (window.NX = window.NX || {});
  var me = document.currentScript, load = (me.getAttribute('data-load') || '').split(',').filter(Boolean), mode = me.getAttribute('data-boot') || 'none';
  var body = document.body;
  if (mode === 'app' && load.indexOf('motion') < 0) load.push('motion'); // after the page's own scripts, so the entrance sees what they drew
  NX.base = '/';
  NX.go = function (path) { location.href = '/' + String(path).replace(/^\//, ''); };

  var HOME = { owner: 'app/dashboard.html', contact: 'app/shared.html', admin: 'app/admin.html' };
  var LABEL = { owner: 'an account owner', contact: 'a trusted contact', admin: 'an administrator' };
  function flash(msg) { try { sessionStorage.setItem('nx.flash', msg); } catch (e) { /* ignore */ } }

  /* A message panel. actions: [{ label, run, quiet }]. The buttons get real event listeners: the page's security policy forbids inline on-click attributes,
     which is why the old Try again / Reload buttons did nothing. */
  function panel(title, text, actions) {
    var d = document.createElement('div');
    d.setAttribute('role', 'alert');
    d.style.cssText = 'max-width:520px;margin:12vh auto 0;padding:32px 28px;font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:var(--ink,#0e1b30);background:var(--surface,#fff);border:1px solid var(--line,#dfe6ee);border-radius:20px;box-shadow:0 20px 50px -30px rgba(14,27,48,.35)';
    d.innerHTML = '<h1 style="font-size:22px;margin:0 0 10px;letter-spacing:-.01em">' + title + '</h1><p style="margin:0 0 18px;color:var(--ink-2,#475569)">' + text + '</p>';
    if (actions && actions.length) {
      var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap';
      actions.forEach(function (a) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = a.label; b.style.cssText = a.quiet ? quietBtn : btn;
        b.addEventListener('click', function () { if (b.disabled) return; b.disabled = true; setTimeout(function () { b.disabled = false; }, 700); a.run(); }); /* a second click while it is already working does nothing */
        row.appendChild(b);
      });
      d.appendChild(row);
    }
    body.appendChild(d); body.style.background = body.style.background || 'var(--canvas,#f6f6f4)';
    var v = document.getElementById('view'); if (v) v.style.display = 'none';
    var first = d.querySelector('button'); if (first) { try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    return d;
  }
  function clearPanel() { var p = document.querySelector('body > [role=alert]'); while (p) { p.remove(); p = document.querySelector('body > [role=alert]'); } var v = document.getElementById('view'); if (v) v.style.display = ''; }
  function reload() { location.reload(); }
  var btn = 'display:inline-block;padding:11px 18px;border-radius:12px;background:var(--accent,#0b0b0b);color:var(--on-accent,#fff);font-weight:600;text-decoration:none;border:0;font:inherit;font-weight:600;cursor:pointer';
  var quietBtn = 'display:inline-block;padding:11px 18px;border-radius:12px;background:transparent;color:var(--ink,#0e1b30);text-decoration:none;border:1px solid var(--line,#dfe6ee);font:inherit;font-weight:600;cursor:pointer';

  if (location.protocol === 'file:') {
    panel('NEXUS needs its server', 'This version of NEXUS has a real backend, so it cannot run from a file. Start it, then open the address below.' +
      '<pre style="background:rgba(127,127,127,.12);padding:12px 14px;border-radius:12px;font-size:14px;overflow:auto;margin:0 0 14px">npm start</pre><p style="margin:0">Then visit <b>http://localhost:3000</b>. The README has the full setup, including Google sign-in and Groq.</p>');
    return;
  }

  /* Scripts are fetched all at once and still run in the order listed (async = false), instead of one request after another. */
  var VER = (/[?&]v=([\w-]+)/.exec(me.src || '') || [])[1] || '';
  NX.ver = VER;
  var failed = false, phase = 'data'; /* data: asking who you are · scripts: loading the page's files · done */
  function loadScripts() {
    phase = 'scripts';
    var left = load.length;
    if (!left) { done(); return; }
    load.forEach(function (name) {
      var s = document.createElement('script'); s.async = false; s.src = '/assets/js/' + name + '.js' + (VER ? '?v=' + VER : '');
      s.onload = function () { if (!failed && --left === 0) done(); };
      s.onerror = function () { if (failed) return; failed = true; clearPanel(); panel('A file did not load', 'The page could not load <b>' + name + '.js</b>. Check that the server is still running, then try again.', [{ label: 'Try again', run: reload }]); };
      document.body.appendChild(s);
    });
  }
  function done() { phase = 'done'; clearPanel(); NX.ready = true; document.dispatchEvent(new CustomEvent('nx:booted')); }

  /* ---- asking the server who you are, with a time limit and a retry that works without reloading the page ---- */
  var DATA_MS = 20000, ticket = 0, ctl = null, timer = 0;
  function get(path, signal) {
    return fetch(path, { credentials: 'same-origin', headers: { 'X-Requested-With': 'nexus' }, signal: signal }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, data: j }; }); });
  }
  function bootPath() {
    if (mode === 'auth') return '/api/auth/me';
    try { var w = sessionStorage.getItem('nx.sharedOwner'); return '/api/bootstrap' + (w ? '?owner=' + encodeURIComponent(w) : ''); } catch (e) { return '/api/bootstrap'; }
  }
  function problem(title, text) { clearPanel(); panel(title, text, [{ label: 'Try again', run: function () { askServer(false); } }, { label: 'Reload page', run: reload, quiet: true }]); }
  /* One attempt. A newer attempt makes the older one irrelevant, so a late answer can never act twice. */
  function askServer(first) {
    var mine = ++ticket, early = null;
    if (ctl) { try { ctl.abort(); } catch (e) { /* done already */ } }
    clearTimeout(timer); clearPanel(); phase = 'data';
    if (first && mode === 'app' && window.__nxBoot) { early = window.__nxBoot; ctl = window.__nxBootCtl || null; } else ctl = window.AbortController ? new AbortController() : null;
    window.__nxBoot = null;
    var timedOut = false; timer = setTimeout(function () { if (mine !== ticket) return; timedOut = true; if (ctl) { try { ctl.abort(); } catch (e) { /* ignore */ } } else { ticket++; problem('The server is not answering', 'NEXUS is taking too long to respond. If the server was idle it may be waking up, which can take up to a minute on free hosting. Wait a moment, then try again.'); } }, DATA_MS);
    (early || get(bootPath(), ctl && ctl.signal)).then(function (r) {
      if (mine !== ticket) return; clearTimeout(timer);
      if (mode === 'auth') {
        if (r.status !== 200) return problem('Something went wrong', 'The server could not answer. Try again in a moment.');
        NX.boot = { user: r.data.user, config: r.data.config, pub: true }; return loadScripts();
      }
      if (r.status === 401) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); return; }
      if (r.status !== 200) return problem('Something went wrong', (r.data && r.data.error) || 'The server could not load your workspace.');
      var roles = (body.getAttribute('data-roles') || 'owner').split(' '), b = r.data, role = b.user.role;
      if (roles.indexOf(role) < 0) { flash('That page is for ' + roles.map(function (x) { return LABEL[x]; }).join(' or ') + '. You are signed in as ' + LABEL[role] + '.'); location.replace('/' + HOME[role]); return; }
      /* new owners go through setup once */
      if (role === 'owner' && !b.user.onboarded && body.getAttribute('data-page') !== 'settings') { location.replace('/onboarding.html'); return; }
      NX.boot = b; loadScripts();
    }, function () {
      if (mine !== ticket) return; clearTimeout(timer);
      /* a dropped connection on the very first try is usually a stale keep-alive socket: the read is safe to repeat once, quietly */
      if (first && !timedOut && !askServer.again) { askServer.again = true; setTimeout(function () { if (mine === ticket) askServer(true); }, 400); return; }
      if (timedOut) problem('The server is not answering', 'NEXUS is taking too long to respond. Check that the server is running, then try again.');
      else problem('Cannot reach the server', navigator.onLine === false ? 'You are offline. Reconnect, then try again.' : 'NEXUS could not connect. Check that the server is running and that you are online, then try again.');
    });
  }
  window.addEventListener('online', function () { if (phase === 'data' && document.querySelector('body > [role=alert]')) askServer(false); }); /* the network came back: try again for the person */

  if (mode === 'app' || mode === 'auth') askServer(true); else loadScripts();

  /* Safety net: whatever goes wrong, the person never stares at an empty page. If a load is slow, they can keep waiting or start it again. */
  function watchdog(ms) {
    setTimeout(function () {
      if (NX.ready && (mode !== 'app' || body.classList.contains('shell-ready'))) return;
      if (document.querySelector('body > [role=alert]')) return watchdog(8000); /* an error panel is already showing */
      var p = panel('This is taking longer than usual', 'The page has not finished loading. If the server was idle it may still be waking up, which can take up to a minute on free hosting. You can keep waiting or try again.', [
        { label: 'Try again', run: function () { if (phase === 'data') askServer(false); else reload(); } },
        { label: 'Keep waiting', quiet: true, run: function () { clearPanel(); watchdog(20000); } }
      ]);
      p.id = 'nx-watch';
    }, ms);
  }
  watchdog(12000);
})();
