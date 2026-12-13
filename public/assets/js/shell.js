/* NEXUS — application shell: role guard, sidebar, topbar, command palette, notifications, emergency banner.
   Pages only supply <main id="view"> and set <body data-page="…" data-roles="owner admin" data-title="…">. */
(function () {
  var NX = window.NX, body = document.body, I = NX.icon, D = NX.data;
  var sess = NX.session.get();
  var pageId = body.dataset.page || '';
  /* sign-in and role checks already happened in boot.js, before this file loaded */
  NX.sess = sess;

  var OWNER = sess.role === 'owner';
  /* what a trusted contact is called in the sidebar: the person who shared with them, and the role they were given */
  function fname(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function shareNow() {
    var list = D.shares ? D.shares() : []; if (!list.length) return null;
    var want = null; try { want = sessionStorage.getItem('nx.sharedOwner'); } catch (e) { /* none */ }
    return { list: list, cur: list.filter(function (x) { return x.ownerId === want; })[0] || list[0] };
  }
  /* A contact sees one person's records at a time. Who they are looking at decides the second entry's name and whether Locate is there at all:
     Locate appears only for a family or emergency contact, while that person has an emergency open and has location turned on. */
  function contactGroups() {
    var items = [
      { id: 'shared', label: 'Shared view', icon: 'unlock', href: 'shared.html' },
      { id: 'inbox', label: SN ? 'Letters from ' + fname(SN.cur.ownerName) : 'Letters', icon: 'mail', href: 'inbox.html' }];
    if (SN && SN.cur.canLocate) items.push({ id: 'slocate', label: 'Locate', icon: 'map-pin', href: 'shared-locate.html' });
    return [{ g: 'Shared with you', items: items }];
  }
  var SN = shareNow(), VIEW = { family: 'Family view', doctor: 'Doctor view', representative: 'Representative view', emergency: 'Emergency view' };
  var NAV = {
    owner: [
      { g: 'Your records', items: [
        { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', href: 'dashboard.html' },
        { id: 'vault', label: 'Vault', icon: 'vault', href: 'vault.html' },
        { id: 'atlas', label: 'Atlas', icon: 'graph', href: 'graph.html' },
        { id: 'calendar', label: 'Calendar', icon: 'calendar', href: 'calendar.html' }] },
      { g: 'Be ready', items: [
        { id: 'emergency', label: 'Emergency Hub', icon: 'siren', href: 'emergency.html', tone: 'signal' },
        { id: 'circle', label: 'My Circle', icon: 'users', href: 'contacts.html' },
        { id: 'letters', label: 'Sealed letters', icon: 'mail', href: 'letters.html' }] }
    ],
    contact: [], /* built by contactGroups(): it depends on whose records you are looking at */
    admin: [
      { g: 'Administration', items: [
        { id: 'admin', label: 'Overview', icon: 'dashboard', href: 'admin.html' },
        { id: 'users', label: 'Users', icon: 'users', href: 'users.html' },
        { id: 'policies', label: 'Access policies', icon: 'key', href: 'policies.html' }] },
      { g: 'Oversight', items: [
        { id: 'audit', label: 'Audit trail', icon: 'hash', href: 'audit.html' },
        { id: 'evaluation', label: 'Evaluation', icon: 'target', href: 'evaluation.html' }] }
    ]
  };
  /* Four sidebar entries stand for a small family of pages. Each page keeps its own address; the family is shown as tabs above the page. */
  var HUBS = {
    atlas: { label: 'Atlas', bare: true, tabs: [['graph', 'Graph', 'graph.html']] }, /* bare: Atlas shows no tab bar. Asking a question is the search box's job (Ctrl K). */
    emergency: { label: 'Emergency Hub', tabs: [['emergency', 'Declare emergency', 'emergency.html'], ['simulator', 'Scenario drills', 'simulator.html'], ['card', 'Emergency card', 'card.html'], ['locate', 'Locate', 'locate.html']] },
    circle: { label: 'My Circle', tabs: [['contacts', 'People', 'contacts.html'], ['policies', 'Access matrix', 'policies.html'], ['links', 'Share links', 'links.html'], ['shared', 'Shared with me', 'shared.html']] },
    settings: { label: 'Settings', tabs: [['settings', 'General', 'settings.html'], ['audit', 'Security and audit', 'audit.html']] }
  };
  var hubOf = {};
  Object.keys(HUBS).forEach(function (h) { HUBS[h].tabs.forEach(function (t) { hubOf[t[0]] = h; }); });
  var BOTTOM = { owner: ['dashboard', 'vault', 'atlas', 'emergency'], admin: ['admin', 'users', 'audit', 'evaluation'], contact: ['shared', 'inbox', 'slocate'] };
  var groups, flat;
  function buildGroups() {
    groups = (sess.role === 'contact' ? contactGroups() : NAV[sess.role]).map(function (g) { return { g: g.g, items: g.items.slice() }; }); flat = [];
    groups.forEach(function (g) { flat = flat.concat(g.items); });
  }
  buildGroups();
  /* every page an owner can jump to from the command palette, including the ones that live under a tab */
  var PAL = OWNER ? [
    { label: 'Dashboard', icon: 'dashboard', href: 'dashboard.html' }, { label: 'Vault', icon: 'vault', href: 'vault.html' },
    { label: 'Atlas', kw: 'knowledge graph', icon: 'graph', href: 'graph.html' },
    { label: 'Calendar', icon: 'calendar', href: 'calendar.html' },
    { label: 'Emergency Hub', kw: 'emergency mode declare', icon: 'siren', href: 'emergency.html' }, { label: 'Scenario drills', kw: 'simulator rehearse practise', icon: 'sparkles', href: 'simulator.html' }, { label: 'Emergency card', kw: 'wallet qr crisis link responders', icon: 'id', href: 'card.html' }, { label: 'Locate', kw: 'location where last place globe map', icon: 'map-pin', href: 'locate.html' },
    { label: 'My Circle', kw: 'trusted contacts people', icon: 'users', href: 'contacts.html' }, { label: 'Sealed letters', icon: 'mail', href: 'letters.html' },
    { label: 'Access matrix', kw: 'sharing rules policies access', icon: 'key', href: 'policies.html' }, { label: 'Share links', icon: 'link', href: 'links.html' },
    { label: 'Security and audit', kw: 'audit log verify chain', icon: 'hash', href: 'audit.html' }, { label: 'Settings', kw: 'profile password two-step', icon: 'sliders', href: 'settings.html' }
  ].concat(D.shares().length ? [{ label: 'Shared with me', icon: 'unlock', href: 'shared.html' }] : []) : flat;

  function navIdOf(pid) { return OWNER ? (hubOf[pid] || pid) : pid; }
  /* Settings is two pages under one heading: General (everything you can change) and Security and audit (the log nobody can quietly edit).
     Contacts and administrators have only the first, so they get no tab bar. */
  function settingsBar(pid) {
    var items = [['settings', 'General', 'settings.html'], ['audit', 'Security and audit', 'audit.html']].map(function (t) { return '<a class="hub-tab" href="' + t[2] + '"' + (t[0] === pid ? ' aria-current="page"' : '') + '>' + t[1] + '</a>'; });
    return '<nav class="hub-tabs" aria-label="Settings"><div class="hub-in"><i class="hub-pill" aria-hidden="true"></i>' + items.join('') + '</div></nav>';
  }
  function tabsHtml(pid, forCache) {
    if (pid === 'settings' || pid === 'audit') return OWNER ? settingsBar(pid) : '';
    var hid = OWNER && hubOf[pid]; if (!hid) return '';
    if (HUBS[hid].bare) return '';
    var h = HUBS[hid], tabs = h.tabs.filter(function (t) { return t[0] !== 'shared' || D.shares().length || pid === 'shared'; });
    if (tabs.length < 2) return '';
    return '<nav class="hub-tabs" aria-label="' + h.label + '"><div class="hub-in"><i class="hub-pill" aria-hidden="true"></i>' + tabs.map(function (t) {
      return '<a class="hub-tab" href="' + t[2] + '"' + (t[0] === pid ? ' aria-current="page"' : '') + '>' + t[1] + '</a>';
    }).join('') + '</div></nav>';
  }

  /* ---------- build ---------- */
  var main = document.getElementById('view');
  function ownerCard() {
    var sc = NX.score(), empty = D.isEmpty();
    return '<a class="side-card" href="' + (empty ? 'vault.html?upload=1' : 'dashboard.html') + '"><div class="row between"><span class="sc-l">Continuity score</span><b class="tnum sc-n">' + sc.score + '</b></div><div class="bar ai"><i style="--w:' + sc.score + '%"></i></div>' + (empty ? '<span class="sc-t">Upload your first document to begin</span>' : '') + '</a>';
  }
  function contactCard() {
    return '<div class="side-card static"><b class="sc-h">' + (SN ? VIEW[SN.cur.role] || 'Shared view' : 'Shared view') + '</b><span class="sc-t">' + (SN ? 'You see only what ' + NX.esc(fname(SN.cur.ownerName)) + ' shares with your role.' : 'Nothing is shared with you yet.') + '</span></div>';
  }
  var sideCard = '';
  if (OWNER) {
    sideCard = ownerCard();
  } else if (sess.role === 'admin') {
    sideCard = '<div class="side-card static"><b class="sc-h">Administrator view</b><span class="sc-t">You can manage accounts. You cannot open anyone’s records.</span></div>';
  } else {
    sideCard = contactCard();
  }

  /* the sidebar's entries, as html: the groups, then (only for a contact trusted by two or more people) the switcher */
  function whoHtml() {
    var os = D.owners ? D.owners() : [];
    if (sess.role !== 'contact' || os.length < 2) return '';
    var cur = SN ? SN.cur.ownerId : '';
    return '<div class="nav-group nav-who"><div class="nav-title">People who trust you</div>' + os.map(function (o) {
      var on = o.ownerId === cur;
      return '<button type="button" class="nav-item wp-item" data-owner="' + NX.esc(o.ownerId) + '" data-label="' + NX.esc(o.name) + (o.emergencyActive ? ', emergency active' : '') + '" aria-pressed="' + on + '">' +
        '<i class="wp-av" aria-hidden="true">' + NX.avatar(o.name, 24) + '</i><span class="wp-t"><b>' + NX.esc(fname(o.name)) + '</b><small>' + NX.esc(VIEW[o.role] ? VIEW[o.role].replace(' view', '') : 'Contact') + '</small></span>' +
        (o.emergencyActive ? '<i class="wp-dot" aria-hidden="true"></i><span class="sr-only">Emergency active</span>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function navInner(cur) {
    return groups.map(function (g) {
      return '<div class="nav-group"><div class="nav-title">' + g.g + '</div>' + g.items.map(function (it) {
        return '<a class="nav-item' + (it.tone ? ' ' + it.tone : '') + '" href="' + it.href + '" data-nav="' + it.id + '" data-label="' + it.label + '"' + (it.id === cur ? ' aria-current="page"' : '') + '>' + I(it.icon, 19) + '<span>' + it.label + '</span>' + (it.id === 'emergency' ? '<i class="nav-live" hidden></i>' : '') + '</a>';
      }).join('') + '</div>';
    }).join('') + whoHtml();
  }

  /* the sidebar for a given current entry (null = none). It is also kept in sessionStorage so the next page can draw it before anything loads. */
  function sideHtml(cur) {
    return '<aside class="sidebar" id="sidebar" aria-label="Main navigation">' +
      '<i class="nav-hl" aria-hidden="true"></i>' +
      '<div class="side-top"><a class="nx-brand" href="' + NX.base + 'index.html">' + NX.logo(30) + '<span>NEXUS</span></a><button class="side-toggle" id="side-toggle" type="button" aria-pressed="false" data-label="Collapse sidebar">' + I('panel-left', 17) + '<span class="sr-only">Collapse sidebar</span></button><button class="icon-btn side-close" aria-label="Close menu" data-nav-close>' + I('x', 18) + '</button></div>' +
      '<nav class="side-nav">' + navInner(cur) + '</nav>' +
      '<div class="side-foot">' +
      (OWNER ? '<a class="nav-item" href="settings.html" data-nav="settings" data-label="Settings"' + (cur === 'settings' ? ' aria-current="page"' : '') + '>' + I('sliders', 19) + '<span>Settings</span></a>' : '') + sideCard + '</div></aside>';
  }

  /* the check-in pill: one glance at whether the people who count on you will hear from you */
  function ciInfo(c) {
    if (!c || !c.enabled) return { t: 'Check-ins off', tone: 'off' };
    var days = Math.ceil((c.dueAt - Date.now()) / 864e5);
    if (c.stage === 'missed' || c.stage === 'escalated') return { t: 'Check-in missed', tone: 'danger' };
    if (c.stage === 'due') return { t: 'Check in now', tone: 'warn', act: true };
    if (days <= 0) return { t: 'Check in · due today', tone: 'warn', act: true };
    if (days <= 2) return { t: 'Check in · due in ' + days + ' day' + (days === 1 ? '' : 's'), tone: 'warn', act: true };
    return { t: 'Checked in · ' + days + ' day' + (days === 1 ? '' : 's') + ' left', tone: 'ok' };
  }
  /* when a check-in is near or due, the pill itself is the button: one tap says "I am OK". Otherwise it is a link to the check-in card. */
  function ciHtml() {
    var i = ciInfo(NX.boot && NX.boot.checkin);
    return i.act ? '<button type="button" class="ci-pill ' + i.tone + '" id="ci-pill" data-ci-act aria-label="' + i.t + '. Tap to check in."><i class="ci-dot"></i><span>' + i.t + '</span></button>'
      : '<a class="ci-pill ' + i.tone + '" id="ci-pill" href="dashboard.html?checkin=1"><i class="ci-dot"></i><span>' + i.t + '</span></a>';
  }

  function topHtml() { return '<header class="topbar">' +
    '<button class="icon-btn menu-btn" aria-label="Open menu" data-nav-open>' + I('menu', 21) + '</button>' +
    '<button class="search-trigger" id="cmdk-open" aria-label="Search or ask anything">' + I('search', 17) + '<span>Search or ask anything</span><kbd class="kbd">' + (/Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K') + '</kbd></button>' +
    '<div class="grow"></div>' +
    '<span class="live-pill off" id="live-pill" hidden role="status" aria-live="polite" data-tip="Updates have paused. Trying to reconnect."><i></i><span>Reconnecting</span></span>' +
    (OWNER ? ciHtml() : '') +
    '<div class="pop-host"><button class="icon-btn" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">' + I('bell', 18) + '<span class="pip" hidden></span></button><div class="pop" id="bell-pop" hidden></div></div>' +
    '<div class="pop-host"><button class="avatar-btn" id="me-btn" aria-label="Account menu" aria-haspopup="true" aria-expanded="false">' + NX.avatar(sess.name, 36) + '<span class="who-t">' + NX.esc(sess.name) + '<small>' + (sess.role === 'owner' ? 'Account owner' : sess.role === 'admin' ? 'Admin' : 'Trusted contact') + '</small></span></button><div class="pop pop-sm" id="me-pop" hidden></div></div>' +
    '</header>'; }
  var top = topHtml();

  function bottomIds() { return (BOTTOM[sess.role] || []).filter(function (id) { return flat.some(function (x) { return x.id === id; }); }); }
  function bottomHtml(cur) {
    var bIds = bottomIds();
    if (bIds.length < 2) return '';
    return '<nav class="bottomnav" aria-label="Quick navigation">' + bIds.map(function (id) {
      var it = flat.filter(function (x) { return x.id === id; })[0];
      return '<a href="' + it.href + '" data-nav="' + id + '" class="' + (it.tone ? 'sos ' : '') + '"' + (id === cur ? ' aria-current="page"' : '') + '>' + I(it.icon, 22) + '<span>' + it.label.replace('Emergency Hub', 'SOS').replace('Access policies', 'Policies') + '</span></a>';
    }).join('') + '<button data-nav-open>' + I('menu', 22) + '<span>More</span></button></nav>';
  }

  /* remember what the shell looks like, so the next page can draw it on the very first frame instead of after the scripts have loaded */
  function saveShell() {
    try {
      var pages = {};
      ['dashboard', 'vault', 'graph', 'calendar', 'emergency', 'simulator', 'card', 'contacts', 'policies', 'links', 'shared', 'slocate', 'inbox', 'letters', 'settings', 'audit', 'admin', 'users', 'evaluation'].forEach(function (pid) { pages[pid] = { nav: navIdOf(pid), tabs: '' }; });
      sessionStorage.setItem('nx.shell', JSON.stringify({ k: sess.email, role: sess.role, side: sideHtml(null), top: topHtml(), bottom: bottomHtml(null), pages: pages }));
    } catch (e) { /* no storage: pages simply draw the shell when their scripts arrive */ }
  }
  saveShell();

  /* the check-in pill follows the switch: the dashboard calls this whenever the state changes (checked in, settings saved, a reminder came due).
     With ping it also sends one ring outwards, the way the prototype confirms a check-in. */
  NX.checkinPill = function (st, ping) {
    if (!OWNER) return;
    if (NX.boot) NX.boot.checkin = st;
    var el = document.getElementById('ci-pill'), t = document.createElement('div'); t.innerHTML = ciHtml();
    var nw = t.firstChild; if (ping && !NX.reducedMotion()) nw.classList.add('ping');
    if (el) el.replaceWith(nw);
    saveShell();
  };
  /* tap the pill when a check-in is near: "Checking in…" for a beat, then "Checked in · 14 days left" and the ring */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('#ci-pill[data-ci-act]'); if (!b || b.classList.contains('busy')) return;
    var label = b.querySelector('span'), old = label.textContent, t0 = Date.now(); b.classList.add('busy'); label.textContent = 'Checking in…';
    NX.api.post('/api/checkin', {}).then(function (r) {
      setTimeout(function () {
        NX.checkinPill(r.state, true);
        document.dispatchEvent(new CustomEvent('nx:checkin', { detail: r }));
        if (NX.location) NX.location.after('checkin');
        NX.toast(r.emergencyActive ? 'Checked in. Emergency access is still open. End it from the Emergency page.' : 'Checked in. Your contacts know you are fine.');
      }, Math.max(0, 550 - (Date.now() - t0)));
    }, function (err) { b.classList.remove('busy'); label.textContent = old; NX.toast((err && err.message) || 'Could not check in.', 'error'); });
  });

  var stale = document.querySelector('.shell.early'), early = !!stale; if (stale) stale.remove();
  var shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = sideHtml(navIdOf(pageId)) + '<div class="shell-main">' + top + '<div class="em-banner" id="em-banner" hidden></div><div class="em-banner acc-banner" id="acc-banner" hidden></div></div><div class="scrim" data-nav-close></div>' + bottomHtml(navIdOf(pageId));
  /* the skip link stays first in the tab order, and the page it jumps to can take focus */
  var skip = body.querySelector('a.skip'); body.insertBefore(shell, skip ? skip.nextSibling : body.firstChild);
  main.setAttribute('tabindex', '-1');
  var sm = shell.querySelector('.shell-main'); main.classList.add('nx-view');
  var hubBar = tabsHtml(pageId), tabsEl = hubBar ? NX.h(hubBar) : null;
  sm.appendChild(main);
  /* on a narrow screen a long tab bar scrolls: bring the current tab into view so a link to #appearance does not open with it hidden off the edge */
  NX.tabIntoView = function () { var t = document.querySelector('.hub-in'), c = t && t.querySelector('[aria-current=page]'); if (t && c && t.scrollWidth > t.clientWidth + 2) t.scrollLeft = Math.max(0, c.offsetLeft - (t.clientWidth - c.offsetWidth) / 2); };
  NX.tabIntoView();

  /* ---------- motion of the shell: one highlight and one pill, each sliding to where the page you opened belongs ---------- */
  var sideEl = shell.querySelector('.sidebar'), fam = (function () { var h = (pageId === 'settings' || (OWNER && pageId === 'audit')) ? 'settings' : OWNER && hubOf[pageId] && !HUBS[hubOf[pageId]].bare ? hubOf[pageId] : ''; return h; })(), prevFam = '';
  try { prevFam = sessionStorage.getItem('nx.fam') || ''; sessionStorage.setItem('nx.fam', fam); } catch (e) { /* no storage: every page enters as a whole */ }
  if (fam && fam === prevFam) body.classList.add('pg-same'); /* the next tab of the same family: the heading and the pill stay, only what is under them rises */
  var hlGeo = window.NXHL ? NXHL.place(sideEl, early ? 'real' : 'still') : null; if (hlGeo) NXHL.save(hlGeo);
  var hlRaf = 0; window.addEventListener('resize', function () { cancelAnimationFrame(hlRaf); hlRaf = requestAnimationFrame(function () { var g = window.NXHL && NXHL.place(sideEl, 'still'); if (g) NXHL.save(g); }); });

  /* the tabs live in the heading row, ahead of the page's own buttons. Pages that redraw their heading take them along: the observer puts them back before the next paint. */
  var pillSaved = null; try { pillSaved = JSON.parse(sessionStorage.getItem('nx.pill')); } catch (e) { /* none */ }
  var pillFirst = true;
  function placePill(animate) {
    if (!tabsEl || !tabsEl.isConnected) return;
    var inner = tabsEl.querySelector('.hub-in'), pill = inner.querySelector('.hub-pill'), tabs = [].slice.call(inner.querySelectorAll('.hub-tab')), cur = inner.querySelector('.hub-tab[aria-current="page"]');
    if (!cur) { pill.style.width = '0'; return; }
    var l1 = cur.offsetLeft, w1 = cur.offsetWidth, idx = tabs.indexOf(cur);
    pill.style.width = w1 + 'px'; pill.style.transform = 'translateX(' + l1 + 'px)';
    if (animate && pillFirst && pillSaved && pillSaved.fam === fam && pillSaved.i !== idx && pill.animate && !NX.reducedMotion()) {
      var prev = tabs[pillSaved.i];
      pill.animate([{ transform: 'translateX(' + pillSaved.l + 'px)', width: pillSaved.w + 'px' }, { transform: 'translateX(' + l1 + 'px)', width: w1 + 'px' }], { duration: 450, easing: 'cubic-bezier(.3333, 0, .6667, 1)', fill: 'both' });
      inner.classList.add('slide'); if (prev) prev.classList.add('was');
      setTimeout(function () { inner.classList.remove('slide'); if (prev) prev.classList.remove('was'); }, 225); /* the labels swap colour half way, when the pill reaches the middle */
    }
    pillFirst = false;
    try { sessionStorage.setItem('nx.pill', JSON.stringify({ fam: fam, i: idx, l: l1, w: w1 })); } catch (e) { /* ignore */ }
  }
  function mountTabs() {
    if (!tabsEl) return;
    var head = main.querySelector('.page-head');
    if (!head) { if (!tabsEl.isConnected) { tabsEl.classList.add('bar'); sm.insertBefore(tabsEl, main); placePill(true); } return; }
    if (head.contains(tabsEl)) return;
    var first = !tabsEl.isConnected || tabsEl.classList.contains('bar'); tabsEl.classList.remove('bar');
    var act = head.querySelector(':scope > .page-actions'); if (!act) { act = document.createElement('div'); act.className = 'page-actions'; head.appendChild(act); }
    act.insertBefore(tabsEl, act.firstChild); placePill(first); NX.tabIntoView();
  }
  mountTabs();
  if (tabsEl && typeof MutationObserver === 'function') {
    var tabsQ = false; new MutationObserver(function () {
      if (tabsQ || (tabsEl.isConnected && tabsEl.closest('.page-head'))) return; tabsQ = true;
      Promise.resolve().then(function () { tabsQ = false; mountTabs(); }); /* a microtask: before the next paint, so the tabs never blink */
    }).observe(main, { childList: true, subtree: true });
  }
  window.addEventListener('resize', function () { placePill(false); });

  /* Cards title themselves with an h3 under the page's h1. The look stays; for a screen reader the outline gets no gaps (h1, then h2, then h3). */
  (function () {
    var q = 0;
    function levels() {
      q = 0; var prev = 0;
      main.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(function (h) {
        var n = +h.tagName.charAt(1), cur = n;
        if (prev && n > prev + 1) { cur = prev + 1; h.setAttribute('aria-level', String(cur)); } else if (h.hasAttribute('aria-level')) h.removeAttribute('aria-level');
        prev = cur;
      });
    }
    levels();
    if (typeof MutationObserver === 'function') new MutationObserver(function () { if (!q) q = setTimeout(levels, 250); }).observe(main, { childList: true, subtree: true });
  })();

  /* the top bar gets its hairline and blur only once the page has moved under it */
  (function () { var on = false; function chk() { var n = window.scrollY > 4; if (n !== on) { on = n; body.classList.toggle('scrolled', n); } } window.addEventListener('scroll', chk, { passive: true }); chk(); })();

  body.classList.add('shell-ready');
  if (body.dataset.title) document.title = body.dataset.title + ' · NEXUS';

  /* ---------- collapsible sidebar (wide screens): icons only, remembered, applied before first paint by theme-init.js ---------- */
  (function () {
    var tg = document.getElementById('side-toggle'), root = document.documentElement;
    function rail() { return root.getAttribute('data-side') === 'rail'; }
    function paintToggle() {
      var r = rail(); tg.setAttribute('aria-pressed', String(r)); tg.setAttribute('data-label', r ? 'Expand sidebar' : 'Collapse sidebar'); tg.querySelector('span').textContent = r ? 'Expand sidebar' : 'Collapse sidebar';
      NX.$$('.sidebar .nav-item[data-label]').forEach(function (a) { if (r) a.title = a.getAttribute('data-label'); else a.removeAttribute('title'); }); // icons alone get a hover name
    }
    paintToggle();
    tg.addEventListener('click', function () {
      var r = !rail(); if (r) root.setAttribute('data-side', 'rail'); else root.removeAttribute('data-side');
      try { if (r) localStorage.setItem('nx.side', 'rail'); else localStorage.removeItem('nx.side'); } catch (e) { /* the choice just will not be remembered */ }
      paintToggle();
      requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); }); // canvases (the graph) re-measure once the new width is in place
    });
  })();

  /* ---------- mobile drawer ---------- */
  var navFrom = null;
  function navOpen(o, from) {
    body.classList.toggle('nav-open', o);
    NX.$$('[data-nav-open]').forEach(function (b) { b.setAttribute('aria-expanded', String(o)); });
    if (o) { navFrom = from || navFrom; var first = shell.querySelector('.nav-item'); if (first) setTimeout(function () { first.focus({ preventScroll: true }); }, 60); }
    else if (navFrom) { var f = navFrom; navFrom = null; if (f.getBoundingClientRect().width) f.focus({ preventScroll: true }); }
  }
  body.addEventListener('click', function (e) {
    var op = e.target.closest('[data-nav-open]');
    if (op) navOpen(true, op);
    else if (e.target.closest('[data-nav-close]')) navOpen(false);
    else if (e.target.closest('.nav-item') && window.innerWidth < 960) { navFrom = null; navOpen(false); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && body.classList.contains('nav-open')) { e.preventDefault(); navOpen(false); } });

  /* ---------- popovers ---------- */
  function pops() { return NX.$$('.pop'); }
  function closePops(except) { pops().forEach(function (p) { if (p !== except && !p.hidden) { p.hidden = true; var b = p.parentElement.querySelector('button'); if (b) b.setAttribute('aria-expanded', 'false'); } }); }
  function togglePop(btn, pop, fill) {
    var open = pop.hidden; closePops(pop);
    if (open && fill) fill();
    pop.hidden = !open; btn.setAttribute('aria-expanded', String(open));
  }
  document.addEventListener('click', function (e) { if (!e.target.closest('.pop-host')) closePops(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePops(); });

  /* notifications (owner only; others get a short note) */
  var bell = document.getElementById('bell-btn'), bellPop = document.getElementById('bell-pop');
  function notifs() { return D.notifications().slice(0, 12); }
  function refreshPip() { bell.querySelector('.pip').hidden = !D.unread(); }
  function fillBell() {
    var list = notifs();
    bellPop.innerHTML = '<div class="pop-head"><b>Notifications</b>' + (D.unread() ? '<button class="link-btn" id="mark-read">Mark all read</button>' : '') + '</div>' +
      (list.length ? list.map(function (n) {
        return '<a class="notif' + (n.read ? '' : ' unread') + '" data-nid="' + NX.esc(n.id) + '" href="' + NX.esc(n.href || '#') + '"><span class="ni ' + NX.esc(n.tone) + '">' + I(n.icon || 'bell', 17) + '</span><span class="grow"><b>' + NX.esc(n.title) + '</b><small>' + NX.esc(n.text) + '</small></span><small class="faint">' + NX.relTime(n.ts) + '</small></a>';
      }).join('') : '<div class="empty" style="padding:28px 12px">' + I('bell', 26) + '<h4>All quiet</h4><p>Alerts about deadlines, access and gaps will appear here.</p></div>');
    var mr = document.getElementById('mark-read');
    if (mr) mr.addEventListener('click', function (ev) { ev.stopPropagation(); D.markRead(); fillBell(); refreshPip(); });
  }
  bellPop.addEventListener('click', function (e) { var a = e.target.closest('[data-nid]'); if (a) D.markRead([a.getAttribute('data-nid')]); });
  bell.addEventListener('click', function () { togglePop(bell, bellPop, fillBell); });
  refreshPip();

  /* account menu */
  var meBtn = document.getElementById('me-btn'), mePop = document.getElementById('me-pop');
  /* the shared demo has four people to be: the owner, a family contact, the family doctor and an administrator. Doctor and family are both "contact" accounts. */
  var PERSONAS = [['owner', 'Owner', 'user'], ['contact', 'Family contact', 'users'], ['doctor', 'Doctor', 'stethoscope'], ['admin', 'Administrator', 'shield']];
  function persona() { return sess.role === 'contact' && /^dr\.iyer@/i.test(sess.email) ? 'doctor' : sess.role; }
  function fillMe() {
    mePop.innerHTML = '<div class="pop-head col gap-4" style="align-items:flex-start"><b>' + NX.esc(sess.name) + '</b><small class="faint">' + NX.esc(sess.email) + '</small><small class="faint">' + NX.roles[sess.role].label + '</small></div>' +
      (sess.user.demo ? '<div class="pop-label">Switch demo role</div>' + PERSONAS.map(function (r) { var on = r[0] === persona(); return '<button class="pop-item' + (on ? ' on' : '') + '" data-role="' + r[0] + '">' + I(r[2], 17) + r[1] + (on ? I('check', 16, 'tick') : '') + '</button>'; }).join('') + '<hr class="sep" style="margin:6px 0">' : '') +
      '<button class="pop-item" id="theme-toggle">' + I(NX.theme.get() === 'dark' ? 'sun' : 'moon', 17) + (NX.theme.get() === 'dark' ? 'Use the light theme' : 'Use the dark theme') + '</button><a class="pop-item" href="settings.html">' + I('sliders', 17) + 'Settings</a><button class="pop-item" id="signout">' + I('log-out', 17) + 'Sign out</button>';
  }
  meBtn.addEventListener('click', function () { togglePop(meBtn, mePop, fillMe); });
  var switching = false;
  mePop.addEventListener('click', function (e) {
    var r = e.target.closest('[data-role]');
    if (r) { var want = r.getAttribute('data-role'); if (want !== persona()) { try { sessionStorage.removeItem('nx.shell'); } catch (x) { /* ignore */ } } if (want !== persona() && !switching) { switching = true; /* two quick clicks would sign out and in twice, in a race that could leave nobody signed in */ NX.api.post('/api/auth/logout', {}, { quiet: true }).catch(function () {}).then(function () { return NX.api.post('/api/auth/demo', { role: want }); }).then(function () { NX.go((NX.roles[want] || NX.roles.contact).home); }, function (er) { switching = false; NX.toast(NX.esc(er.message), { type: 'err' }); }); } }
    if (e.target.closest('#theme-toggle')) { NX.theme.toggle(); fillMe(); }
    if (e.target.closest('#signout')) NX.session.signOut();
  });

  /* ---------- emergency banner (all roles, kept in sync via storage events) ---------- */
  var banner = document.getElementById('em-banner'), timer = 0;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clock(ms) { var s = Math.floor(ms / 1000); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); }
  function renderBanner() {
    var em = NX.emergency.get(), live = shell.querySelector('.nav-live');
    if (live) live.hidden = !em.active;
    clearInterval(timer);
    if (!em.active) { banner.hidden = true; body.classList.remove('is-emergency'); return; }
    body.classList.add('is-emergency');
    if ((OWNER && pageId === 'emergency') || (!OWNER && pageId === 'shared')) { banner.hidden = true; return; } /* the Hub and a contact's Shared view each show their own banner */
    var sc = NX.emergency.scenario(em);
    var msg = sess.role === 'owner' ? '<b>Emergency active</b><span>' + sc.label + ' · ' + NX.fmtTime(em.since) + '</span>' :
      '<b>Emergency declared' + (em.ownerName ? ' for ' + NX.esc(em.ownerName) : '') + (em.by ? ' by ' + NX.esc(em.by) : '') + '</b><span>' + NX.esc(sc.label) + ' · your access is widened until it is resolved</span>';
    banner.innerHTML = '<span class="dot live"></span>' + msg + '<span class="grow"></span><span class="mono em-clock">' + clock(Date.now() - em.since) + '</span>' + (sess.role === 'owner' && pageId !== 'emergency' ? '<a class="btn sm ghost" href="emergency.html">Open console</a>' : '');
    banner.hidden = false;
    var ck = banner.querySelector('.em-clock');
    timer = setInterval(function () { ck.textContent = clock(Date.now() - em.since); }, 1000);
  }
  renderBanner();

  /* a contact asked to open an emergency and is waiting for the owner: say so on every page, with the time left */
  var accBanner = document.getElementById('acc-banner'), accTimer = 0;
  function left(ms) { var t = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(t / 86400), h = Math.floor(t % 86400 / 3600), m = Math.floor(t % 3600 / 60); return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + pad(m) + 'm' : m ? m + 'm ' + pad(t % 60) + 's' : t + 's'; }
  function renderAccess() {
    clearInterval(accTimer);
    var r = sess.role === 'owner' && pageId !== 'emergency' ? D.access() && (D.access().requests || []).filter(function (x) { return x.status === 'waiting'; })[0] : null;
    if (!r) { accBanner.hidden = true; return; }
    var first = r.contact.name.replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0];
    accBanner.innerHTML = '<span class="dot live"></span><b>' + NX.esc(first) + ' asked for emergency access</b><span class="acc-when"></span><span class="grow"></span><a class="btn sm primary" href="emergency.html?request=' + NX.esc(r.id) + '">Review</a>';
    accBanner.hidden = false;
    var w = accBanner.querySelector('.acc-when');
    function upd() { var now = D.now(); w.textContent = r.scenarioLabel + ' · ' + (now < r.releaseAt ? 'opens in ' + left(r.releaseAt - now) + ' unless you respond' : r.need > r.approvals.length ? 'waiting for other contacts to agree' : 'opening now'); }
    upd(); accTimer = setInterval(upd, 1000);
  }
  renderAccess();
  var pill = document.getElementById('live-pill');
  function renderLive() { var on = D.live(); pill.hidden = on; pill.classList.add('off'); } /* it is only on screen while updates are paused */
  document.addEventListener('nx:live', renderLive);

  document.addEventListener('nx:state', function () {
    renderBanner(); renderAccess(); refreshPip();
    if (sess.role === 'owner') scoreCard();
    syncContactNav();
  });

  /* ---------- a contact trusted by more than one person ----------
     The sidebar follows the records in front of them: the name on "Letters from …", Locate while that person has an emergency open, and the amber dot
     beside anyone who does. It is changed where it stands, so the highlight and keyboard focus are not lost. */
  function navSigNow() {
    if (sess.role !== 'contact') return '';
    return JSON.stringify([SN ? [SN.cur.ownerId, SN.cur.ownerName, SN.cur.role, !!SN.cur.canLocate] : 0, (D.owners ? D.owners() : []).map(function (o) { return [o.ownerId, o.name, o.role, !!o.emergencyActive]; })]);
  }
  var navSig = navSigNow();
  function syncContactNav() {
    if (sess.role !== 'contact') return;
    SN = shareNow(); var sg = navSigNow(); if (sg === navSig) return; navSig = sg;
    buildGroups(); sideCard = contactCard();
    var act = document.activeElement, keep = '';
    if (act && sideEl.contains(act)) keep = act.getAttribute('data-owner') ? '[data-owner="' + act.getAttribute('data-owner') + '"]' : act.getAttribute('data-nav') ? '[data-nav="' + act.getAttribute('data-nav') + '"]' : '';
    sideEl.querySelector('.side-nav').innerHTML = navInner(navIdOf(pageId));
    var card = sideEl.querySelector('.side-card.static'); if (card) card.outerHTML = sideCard;
    var bn = shell.querySelector('.bottomnav'); if (bn) bn.outerHTML = bottomHtml(navIdOf(pageId));
    if (document.documentElement.getAttribute('data-side') === 'rail') NX.$$('.sidebar .nav-item[data-label]').forEach(function (a) { a.title = a.getAttribute('data-label'); });
    if (keep) { var f = sideEl.querySelector(keep); if (f) f.focus({ preventScroll: true }); }
    var g = window.NXHL && NXHL.place(sideEl, 'still'); if (g) NXHL.save(g);
    saveShell();
  }
  /* choosing another person: remember the choice for this tab, then reopen the page for them. Locate exists only while that person has an emergency open, so from there you land on Shared view instead. */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.wp-item[data-owner]'); if (!b) return;
    var id = b.getAttribute('data-owner'); if (SN && id === SN.cur.ownerId) return;
    var o = (D.owners ? D.owners() : []).filter(function (x) { return x.ownerId === id; })[0]; if (!o) return;
    D.selectOwner(id);
    SN = { list: [], cur: { ownerId: o.ownerId, ownerName: o.name, role: o.role, canLocate: !!o.canLocate } };
    buildGroups(); sideCard = contactCard(); saveShell(); /* the next page's first frame already shows the new person */
    if (pageId === 'slocate' && !o.canLocate) location.href = 'shared.html'; else location.reload();
  });

  /* the sidebar score card is updated where it stands, so the "+N" chip and the count-up are never cut off by a redraw */
  var lastScore = OWNER ? NX.score().score : 0, why = '', pulseA = null;
  NX.scoreWhy = function (t) { why = String(t || ''); };
  function scoreCard() {
    var sf = shell.querySelector('.side-foot .side-card'); if (!sf || sf.classList.contains('static')) return;
    var sc = NX.score(), n = sf.querySelector('.sc-n'), bar = sf.querySelector('.bar > i'), empty = D.isEmpty(), t = sf.querySelector('.sc-t');
    sf.setAttribute('href', empty ? 'vault.html?upload=1' : 'dashboard.html');
    if (empty && !t) { t = document.createElement('span'); t.className = 'sc-t'; t.textContent = 'Upload your first document to begin'; sf.appendChild(t); } else if (!empty && t) t.remove();
    if (sc.score === lastScore) { n.textContent = sc.score; if (bar) bar.style.setProperty('--w', sc.score + '%'); return; }
    var from = lastScore, to = sc.score, delta = to - from; lastScore = to;
    if (bar) bar.style.setProperty('--w', to + '%');
    if (NX.reducedMotion()) n.textContent = to;
    else { var t0 = performance.now(); (function step(now) { var p = Math.min(1, (now - t0) / 900), e = p * p * (3 - 2 * p); n.textContent = Math.round(from + delta * e); if (p < 1) requestAnimationFrame(step); })(t0); }
    pulse(sf, (delta > 0 ? '+' : '−') + Math.abs(delta) + ' ' + (why || 'Score updated')); why = '';
  }
  function pulse(sf, text) {
    var chip = sf.querySelector('.sc-pls'); if (!chip) { chip = document.createElement('span'); chip.className = 'sc-pls'; chip.setAttribute('aria-hidden', 'true'); sf.appendChild(chip); }
    chip.textContent = text; if (pulseA) pulseA.cancel();
    if (!chip.animate || NX.reducedMotion()) { chip.style.opacity = '1'; setTimeout(function () { chip.style.opacity = '0'; }, 3000); return; }
    var ss = 'cubic-bezier(.3333, 0, .6667, 1)'; /* in over 0.3 s, held to 3.0 s, out by 3.4 s, rising 6 px as it arrives */
    pulseA = chip.animate([{ opacity: 0, transform: 'translateY(6px)', offset: 0, easing: ss }, { opacity: 1, transform: 'none', offset: .088 }, { opacity: 1, transform: 'none', offset: .882, easing: ss }, { opacity: 0, transform: 'translateY(6px)', offset: 1 }], { duration: 3400, fill: 'both' });
    var a = pulseA; a.onfinish = function () { if (pulseA === a) chip.style.opacity = '0'; };
  }
  NX.data.connect();

  /* ---------- unconfirmed email: a quiet bar with a way to fix it ---------- */
  (function () {
    var u = sess.user; if (u.verified || u.demo) return;
    var dev = null; try { dev = sessionStorage.getItem('nx.devlink'); } catch (e) { /* ignore */ }
    var bar = document.createElement('div'); bar.className = 'vbar'; bar.setAttribute('role', 'status');
    bar.innerHTML = I('mail', 17) + '<span class="grow"><b>Confirm your email address.</b> ' + (dev ? 'This server cannot send email yet, so open the link instead: <a href="' + NX.esc(dev) + '">confirm ' + NX.esc(u.email) + '</a>.' : 'We sent a link to ' + NX.esc(u.email) + '.') + '</span><button class="btn sm ghost" type="button" data-vresend>Send again</button><button class="icon-btn" type="button" data-vclose aria-label="Dismiss">' + I('x', 16) + '</button>';
    sm.insertBefore(bar, banner);
    bar.addEventListener('click', function (e) {
      if (e.target.closest('[data-vclose]')) bar.remove();
      var rs = e.target.closest('[data-vresend]'); if (!rs) return;
      NX.busy(rs, 'Sending…', function () { return NX.api.post('/api/auth/resend-verification', {}); }).then(function (r) {
        if (r.devLink) { try { sessionStorage.setItem('nx.devlink', r.devLink); } catch (x) { /* ignore */ } bar.querySelector('.grow').innerHTML = '<b>Email is not set up on this server.</b> Open this link to confirm: <a href="' + NX.esc(r.devLink) + '">confirm ' + NX.esc(u.email) + '</a>.'; }
        else NX.toast('Sent. Check your inbox.', { icon: 'send' });
      }, function () {});
    });
  })();

  /* ---------- command palette ---------- */
  var ACTIONS = sess.role === 'owner' ? [
    { label: 'Declare an emergency', icon: 'siren', href: 'emergency.html', tone: 'signal' },
    { label: 'Upload a document', icon: 'upload', href: 'vault.html?upload=1' },
    { label: 'Run a scenario simulation', icon: 'sparkles', href: 'simulator.html' },
    { label: 'Verify the audit log', icon: 'shield-check', href: 'audit.html?verify=1' }
  ] : sess.role === 'admin' ? [{ label: 'Verify the audit trail', icon: 'shield-check', href: 'audit.html?verify=1' }] : [];
  /* Search or ask anything: one overlay (ask.js), loaded the first time it is wanted and warmed up while the page is idle */
  NX.ask = NX.ask || {};
  NX.ask.src = { pages: PAL, actions: ACTIONS, role: sess.role };
  var askLoad = null;
  function loadAsk(cb) {
    if (NX.ask.show) return cb && cb();
    if (!askLoad) { askLoad = []; var sc = document.createElement('script'); sc.src = '/assets/js/ask.js' + (NX.ver ? '?v=' + NX.ver : ''); sc.onload = function () { var q = askLoad; askLoad = null; q.forEach(function (f) { f(); }); }; sc.onerror = function () { askLoad = null; NX.toast('Search did not load. Check your connection and try again.', { type: 'err' }); }; document.head.appendChild(sc); }
    if (cb) askLoad.push(cb);
  }
  NX.ask.open = function (q, o) { loadAsk(function () { NX.ask.show(q, o); }); };
  function openPalette() { NX.ask.open(); }
  (window.requestIdleCallback || function (f) { setTimeout(f, 1200); })(function () { loadAsk(); });
  var askParam = new URLSearchParams(location.search).get('ask'); /* a link that arrives with a question: the old Find anything address redirects here */
  if (askParam && sess.role === 'owner') setTimeout(function () { NX.ask.open(askParam, { run: true }); }, 350);
  document.getElementById('cmdk-open').addEventListener('click', openPalette);
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog.ask')) openPalette(); else { var ai = document.getElementById('ask-in'); if (ai) { ai.focus(); ai.select(); } } }
    else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); openPalette(); }
  });

  /* Presenter mode is off until you ask for it, so nothing about it shows on a normal run. Demo accounts only.
     Turn it on with ?presenter=1 on any page (or Ctrl+Shift+P), off again with ?presenter=0 (or the same keys). The choice is remembered in this browser.
     The panel itself is only downloaded when the button is pressed. */
  if (sess.user && sess.user.demo && D.config().demo) {
    var PKEY = 'nx.presenter', presLoading = false, fab = null;
    var presOn = function () { try { return localStorage.getItem(PKEY) === '1'; } catch (e) { return false; } };
    var presSave = function (on) { try { if (on) localStorage.setItem(PKEY, '1'); else localStorage.removeItem(PKEY); } catch (e) { /* the choice just will not be remembered */ } };
    var presShow = function () {
      if (fab) return;
      fab = document.createElement('button'); fab.type = 'button'; fab.className = 'pres-fab'; fab.id = 'pres-fab'; fab.setAttribute('aria-haspopup', 'dialog'); fab.setAttribute('aria-expanded', 'false');
      fab.setAttribute('aria-label', 'Presenter'); fab.innerHTML = I('play', 15) + '<span>Presenter</span>'; NX.hydrateIcons(fab);
      var tbar = body.querySelector('.topbar'); if (tbar) tbar.insertBefore(fab, tbar.querySelector('#bell-btn').parentNode); else body.appendChild(fab); // in the top bar, so it never covers the page
      fab.addEventListener('click', function () {
        if (NX.presenter) return NX.presenter.toggle();
        if (presLoading) return; presLoading = true;
        var sc = document.createElement('script'); sc.src = '/assets/js/presenter.js' + (NX.ver ? '?v=' + NX.ver : '');
        sc.onload = function () { presLoading = false; NX.presenter.open(); };
        sc.onerror = function () { presLoading = false; NX.toast('The presenter panel did not load. Try again.', { type: 'err' }); };
        document.body.appendChild(sc);
      });
    };
    var presHide = function () { if (NX.presenter) NX.presenter.close(); if (fab) { fab.remove(); fab = null; } };
    try {
      var q = new URLSearchParams(location.search), want = q.get('presenter');
      if (want === '1' || want === '0') {
        presSave(want === '1'); q.delete('presenter');
        history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash); // keep the address tidy
        NX.flash.set(want === '1' ? 'Presenter mode is on. Turn it off with Ctrl+Shift+P.' : 'Presenter mode is off.');
      }
    } catch (e) { /* no query handling in this browser */ }
    if (presOn()) presShow();
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'p') {
        e.preventDefault(); var on = !presOn(); presSave(on); if (on) presShow(); else presHide();
        NX.toast(on ? 'Presenter mode is on. Turn it off with Ctrl+Shift+P.' : 'Presenter mode is off.', { icon: 'play' });
      }
    });
  }

  /* flash message from guard redirects */
  var fl = NX.flash.take();
  if (fl) setTimeout(function () { NX.toast(NX.esc(fl), { type: 'info', duration: 4800 }); }, 300);
})();
