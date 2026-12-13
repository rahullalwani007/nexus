/* NEXUS — data layer. Holds what the server last told us and exposes it to the pages.
   Reads are synchronous (from the loaded state); changes go to the API and update the state when they succeed.
   The domain rules themselves (score, policy filter, scenarios, timeline, audit chain) come from engine.js,
   the same file the server runs, so the browser and the server always agree. */
(function () {
  var NX = (window.NX = window.NX || {}), E = NX.engine, d = (NX.data = {});
  var S = (NX.state = { user: null, config: {}, ws: null, contacts: [], score: null, audit: { recent: [], count: 0, tampered: false }, auditFull: null, notifications: [], shares: [], owners: [], sharedCount: 0, ai: null, system: null, policy: null, policyMeta: null });

  d.TYPES = E.TYPES; d.CATS = E.CATS; d.SCORE_CATS = E.SCORE_CATS; d.ROLES = E.ROLES; d.POLICY_KEYS = E.POLICY_KEYS;
  d.SCENARIOS = E.SCENARIOS; d.PHASES = E.PHASES; d.KINDS = E.KINDS; d.SUGGESTIONS = E.SUGGESTIONS; d.defaultPolicy = E.defaultPolicy;

  function changed(what) { document.dispatchEvent(new CustomEvent('nx:state', { detail: { key: what || 'server' } })); }
  d.changed = changed;

  /* ---------- state in, from the bootstrap payload or from the snapshot a change returns ---------- */
  function hydrate(b) {
    if (!b) return;
    if (b.user) S.user = b.user;
    if (b.config) S.config = b.config;
    if (b.ws) { S.ws = b.ws; S.contacts = b.contacts || []; if (b.audit) { S.audit = b.audit; } if (b.score) S.score = b.score; S.policy = null; }
    if (b.notifications) S.notifications = b.notifications;
    if (b.access) S.access = b.access;
    if (b.serverTime) S.skew = b.serverTime - Date.now(); /* how far this device's clock is from the server's, so countdowns agree with the server */
    if (b.shares) S.shares = b.shares;
    if (b.owners) S.owners = b.owners;
    if (b.shares && b.shares[0] && chosenOwner() && chosenOwner() !== b.shares[0].ownerId) d.selectOwner(b.shares[0].ownerId); /* the person you had chosen no longer trusts you: the page now shows someone else, so the choice follows */
    if (b.sharedCount != null) S.sharedCount = b.sharedCount;
    if (b.ai) S.ai = b.ai;
    if (b.ocr) S.ocr = b.ocr;
    if (b.system) S.system = b.system;
    S._g = null;
  }
  d.hydrate = hydrate;
  d.apply = function (snap) { // what an upload, edit, invite or delete sends back
    if (!snap || !S.ws) return snap;
    if (snap.graph) { S.ws.nodes = snap.graph.nodes; S.ws.edges = snap.graph.edges; }
    if (snap.have) S.ws.have = snap.have;
    if (snap.contacts) S.contacts = snap.contacts;
    if (snap.score) S.score = snap.score;
    S._g = null; S.auditFull = null; changed('graph'); return snap;
  };
  var asked = 0, applied = 0, latest = null;
  d.refresh = function () {
    var mine = ++asked; // answers can arrive out of order; an older answer never replaces a newer one, and asking again cancels the older request still in flight
    var p = NX.api.get('/api/bootstrap' + hintQ(), { quiet: false, key: 'bootstrap' }).then(function (b) {
      /* the account changed underneath this page (another tab signed in as someone else): start over as that account */
      if (S.user && b.user && (b.user.id !== S.user.id || b.user.role !== S.user.role)) { NX.api.reload(); return b; }
      if (mine < applied) return b;
      applied = mine; hydrate(b); S.auditFull = null; changed('refresh'); return b;
    }, function (e) { if (e && e.aborted && mine < asked && latest) return latest; throw e; }); /* cancelled because a newer refresh took over: the caller gets that one's result */
    latest = p; return p;
  };
  var rt = 0; d.refreshSoon = function () { clearTimeout(rt); rt = setTimeout(function () { d.refresh().catch(function () {}); }, 250); };

  /* ---------- the graph, with dates turned back into Date objects ---------- */
  function rev(n) {
    var o = Object.assign({}, n);
    ['date', 'expires', 'issued', 'added'].forEach(function (k) { if (o[k]) o[k] = new Date(o[k]); });
    return o;
  }
  function graph() {
    if (!S._g) {
      var ws = S.ws || { nodes: [], edges: [] }, by = {}, nodes = ws.nodes.map(rev);
      nodes.forEach(function (n) { by[n.id] = n; });
      S._g = { nodes: nodes, edges: ws.edges.slice() }; S._by = by;
    }
    return S._g;
  }
  Object.defineProperty(d, 'nodes', { get: function () { return graph().nodes; } });
  Object.defineProperty(d, 'edges', { get: function () { return graph().edges; } });
  d.node = function (id) { graph(); return S._by[id] || null; };
  d.graphData = graph;
  d.docs = function () { return graph().nodes.filter(function (n) { return n.type === 'document'; }); };
  d.neighbors = function (id) {
    var out = [];
    graph().edges.forEach(function (e) {
      if (e.a === id) out.push({ id: e.b, rel: e.rel, dir: 'out' }); else if (e.b === id) out.push({ id: e.a, rel: e.rel, dir: 'in' });
    });
    return out.filter(function (x) { return S._by[x.id]; });
  };
  d.subgraph = function (ids, depth) {
    var seen = {}, frontier = ids.slice(); ids.forEach(function (i) { seen[i] = 0; });
    for (var k = 0; k < (depth || 1); k++) {
      var next = [];
      frontier.forEach(function (id) { d.neighbors(id).forEach(function (n) { if (seen[n.id] == null && n.id !== 'me') { seen[n.id] = k + 1; next.push(n.id); } }); });
      frontier = next;
    }
    return Object.keys(seen);
  };
  d.cat = function (n) { return d.CATS[n.cat] || { label: 'Other', icon: 'file' }; };
  d.typeIcon = function (n) {
    if (n.type === 'document') return d.cat(n).icon;
    if (n.type === 'asset') return { a_laptop: 'laptop', a_phone: 'smartphone', a_car: 'car', a_flat: 'home' }[n.id] || 'box';
    if (n.type === 'account') return { ac_bank: 'bank', ac_card: 'card', ac_email: 'mail', ac_cloud: 'cloud', ac_upi: 'wallet' }[n.id] || 'wallet';
    return d.TYPES[n.type].icon;
  };
  d.hasSample = function () { return graph().nodes.some(function (n) { return n.sample; }); };
  d.setNominee = function (nodeId, to) { return NX.api.put('/api/nodes/' + encodeURIComponent(nodeId) + '/nominee', { to: to || null }).then(d.apply); };
  d.addSample = function () { return NX.api.post('/api/workspace/sample').then(d.apply); };
  d.removeSample = function () { return NX.api.del('/api/workspace/sample').then(d.apply); };
  d.isEmpty = function () { return graph().nodes.filter(function (n) { return n.id !== 'me'; }).length === 0; };

  /* ---------- score (computed here from the same engine the server uses) ---------- */
  NX.score = function () { return E.score(graph(), S.contacts, S.ws ? S.ws.have : []); };

  /* ---------- contacts, notifications, shares ---------- */
  d.contacts = function () { return S.contacts; };
  d.notifications = function () { return S.notifications; };
  d.unread = function () { return S.notifications.filter(function (n) { return !n.read; }).length; };
  d.markRead = function (ids) {
    var all = !ids; S.notifications.forEach(function (n) { if (all || ids.indexOf(n.id) > -1) n.read = true; }); changed('notifications');
    return NX.api.post('/api/notifications/read', all ? { all: true } : { ids: ids }).catch(function () {});
  };
  d.shares = function () { return S.shares; };
  /* A trusted contact looks at one person's vault at a time. Who they chose lives in this tab's session storage; the server falls back to the first person who invited them. */
  function chosenOwner() { try { return sessionStorage.getItem('nx.sharedOwner') || ''; } catch (e) { return ''; } }
  function hintQ() { var w = chosenOwner(); return w ? '?owner=' + encodeURIComponent(w) : ''; }
  d.owners = function () { return S.owners || []; };
  d.selectedOwner = function () { var s = S.shares[0]; return s ? s.ownerId : null; };
  d.selectOwner = function (id) { try { sessionStorage.setItem('nx.sharedOwner', id); } catch (e) { /* the next page asks the server for the default */ } };
  d.access = function () { return S.access || null; };
  d.now = function () { return Date.now() + (S.skew || 0); };
  d.live = function () { return S.live === true; };
  d.loadShares = function (opts) {
    var want = (opts && opts.view) || chosenOwner() || d.selectedOwner() || '';
    function get(owner) { return NX.api.get('/api/shared' + (owner ? '?' + (opts && opts.view ? 'view=1&' : '') + 'owner=' + encodeURIComponent(owner) : '')); }
    /* a choice that is no longer valid (they stopped trusting you) is dropped, and the first person is shown instead */
    return get(want).catch(function (e) { if (e && e.status === 403 && want) { try { sessionStorage.removeItem('nx.sharedOwner'); } catch (x) { /* ignore */ } return get(''); } throw e; })
      .then(function (r) { S.shares = r.shares; if (r.owners) S.owners = r.owners; changed('shares'); return r.shares; });
  };

  /* ---------- who is signed in ---------- */
  NX.session = {
    get: function () { return S.user ? { name: S.user.name, email: S.user.email, role: S.user.role, user: S.user } : null; },
    signOut: function () { return NX.api.post('/api/auth/logout', {}, { quiet: true }).catch(function () {}).then(function () { try { sessionStorage.setItem('nx.flash', 'You are signed out.'); sessionStorage.removeItem('nx.shell'); } catch (e) { /* ignore */ } NX.go('login.html'); }); }
  };
  d.user = function () { return S.user; };
  d.config = function () { return S.config || {}; };
  d.ocr = function () { return S.ocr || { local: {} }; };
  d.ai = function () { return S.ai || { configured: false, outage: false, available: false }; };

  /* ---------- who may see what ---------- */
  var saveT = 0, saving = false;
  NX.policy = {
    all: function () { return S.policy || (S.ws && S.ws.policy) || E.defaultPolicy(); },
    key: E.keyOf,
    perm: function (role, key, mode) { return E.perm(this.all(), role, key, mode); },
    filter: function (nodes, role, mode) { return E.filter(this.all(), nodes, role, mode); },
    custom: function () { return S.ws ? !!S.ws.customPolicy : !!(S.policyMeta && S.policyMeta.custom); },
    scope: function () { return S.user && S.user.role === 'admin' ? 'template' : 'workspace'; },
    load: function () { return NX.api.get('/api/policy').then(function (r) { if (S.ws) { S.ws.policy = r.policy; S.ws.customPolicy = r.custom; } else S.policy = r.policy; S.policyMeta = r; return r; }); },
    /* change one cell right away, then save the whole set a moment later (so rapid clicks make one request) */
    set: function (mode, role, key, val) {
      var p = JSON.parse(JSON.stringify(this.all())); p[mode][role][key] = val;
      if (S.ws) { S.ws.policy = p; S.ws.customPolicy = true; } else S.policy = p; changed('policy');
      clearTimeout(saveT); saveT = setTimeout(function () {
        saving = true;
        NX.api.put('/api/policy', { policy: NX.policy.all() }).then(function (r) { saving = false; S.policyMeta = r; document.dispatchEvent(new CustomEvent('nx:policy-saved')); }, function (e) {
          saving = false; NX.toast(NX.esc(e.message), { type: 'err' }); NX.policy.load().then(function () { changed('policy'); });
        });
      }, 450);
    },
    reset: function () {
      return NX.api.post('/api/policy/reset').then(function (r) { if (S.ws) { S.ws.policy = r.policy; S.ws.customPolicy = false; } else S.policy = r.policy; S.policyMeta = r; changed('policy'); return r; });
    }
  };

  /* ---------- emergency (the server holds the one true state, every role sees it) ---------- */
  NX.emergency = {
    get: function () {
      if (S.ws) return S.ws.emergency || { active: false };
      var sh = S.shares.filter(function (x) { return x.emergency && x.emergency.active; })[0];
      if (!sh) return { active: false };
      return { active: true, scenario: sh.emergency.scenario, label: sh.emergency.scenarioLabel, since: sh.emergency.since, by: sh.emergency.by || sh.ownerName, ownerId: sh.ownerId, ownerName: sh.ownerName, stage: sh.emergency.stage };
    },
    declare: function (scenario, ctx) {
      return NX.api.post('/api/emergency/declare', { scenario: scenario, ctx: ctx || {} }).then(function (r) { S.ws.emergency = r.emergency; S.auditFull = null; changed('emergency'); d.refreshSoon(); return r.emergency; });
    },
    update: function (patch) {
      Object.assign(S.ws.emergency, patch); changed('emergency');
      return NX.api.patch('/api/emergency', patch).then(function (r) { S.ws.emergency = r.emergency; d.refreshSoon(); return r.emergency; }, function (e) { NX.toast(NX.esc(e.message), { type: 'err' }); d.refresh(); });
    },
    end: function (outcome) {
      return NX.api.post('/api/emergency/end', { outcome: outcome }).then(function (r) { S.ws.emergency = r.emergency; S.auditFull = null; changed('emergency'); d.refreshSoon(); return r.emergency; });
    },
    /* demo only: move the call order on by one wait (the server refuses outside demo mode) */
    skip: function () {
      return NX.api.post('/api/emergency/skip', {}).then(function (r) { S.ws.emergency = r.emergency; S.auditFull = null; changed('emergency'); d.refreshSoon(); return r; });
    },
    /* the emergency in progress, as a scenario-shaped object (label, icon), whether it is one of the five or a custom one */
    scenario: function (em) { em = em || this.get(); return em.scenario === 'custom' && em.label ? { label: em.label, icon: 'siren', blurb: 'Described by the owner', custom: true } : E.emergencyScenario(em); },
    /* who is told when, from the call order the server stored when the emergency opened */
    escalation: function (em) {
      em = em || this.get(); if (!em || !em.esc) return null;
      var by = {}; E.callOrder(S.contacts).forEach(function (c) { by[c.id] = c; });
      var order = (em.esc.order || []).map(function (id) { return by[id]; }).filter(Boolean);
      return E.escalation(order, em.esc.startedAt, d.now(), { waitMin: em.esc.waitMin, stopAfter: em.esc.stopAfter });
    }
  };

  /* ---------- scenarios, timeline, search ---------- */
  function ctx() { return { g: graph(), contacts: S.contacts, have: S.ws ? S.ws.have : [], policy: NX.policy.all(), now: Date.now() }; }
  d.runScenario = function (id, opts) { return E.runScenario(ctx(), id, opts); };
  d.simulateLoss = function (ids) { return E.simulateLoss(ctx(), ids); }; /* what losing these would reach, from the real graph; reads only */
  d.runEmergency = function (em) { return E.runEmergency(ctx(), em); };
  d.drillOf = function (spec, opts) { return E.drillOf(ctx(), spec, opts); }; /* the same shape for one of the five and for a set of records you picked */
  d.customEmergency = function (spec) { return E.customEmergency(spec, ctx()); };
  d.callOrder = function () { return E.callOrder(S.contacts); };
  d.timeline = function () { return E.timeline(graph(), S.audit.recent || []); };
  d.ask = function (q, role) { return NX.api.post('/api/ask', { q: q, role: role || 'owner' }).then(function (r) { S.auditFull = null; return r; }); };

  /* ---------- saved custom drills: practice only, never declarable ---------- */
  NX.drills = {
    cap: E.DRILL_CAP,
    list: function () { return (S.ws && S.ws.drills) || []; },
    save: function (label, ids) { return NX.api.post('/api/drills', { label: label, ids: ids }).then(function (r) { S.ws.drills = r.drills; S.auditFull = null; changed('drills'); return r.drill; }); },
    remove: function (id) { return NX.api.del('/api/drills/' + encodeURIComponent(id)).then(function (r) { S.ws.drills = r.drills; S.auditFull = null; changed('drills'); return r; }); }
  };

  /* ---------- location: off until you turn it on, taken only when you tap, a trail of the last ten places ---------- */
  function locNow(l) { if (S.ws) S.ws.location = l; S.auditFull = null; changed('location'); return l; }
  NX.location = {
    keep: E.LOCATION_KEEP,
    get: function () { return (S.ws && S.ws.location) || { on: false, precise: false, trail: [] }; },
    latest: function () { return this.get().trail[0] || null; },
    set: function (patch) { return NX.api.patch('/api/location/settings', patch).then(function (r) { return locNow(r.location); }); },
    record: function (row) { return NX.api.post('/api/location', row).then(function (r) { return locNow(r.location); }); },
    clear: function () { return NX.api.del('/api/location').then(function (r) { return locNow(r.location); }); },
    /* ask the browser where this device is. Called only from a tap. Rejects with { code, message } in plain words. */
    ask: function () {
      return new Promise(function (res, rej) {
        if (!navigator.geolocation) { rej({ code: 'unsupported', message: 'This browser cannot share a location.' }); return; }
        navigator.geolocation.getCurrentPosition(function (p) { res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); }, function (e) {
          rej({ code: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable', message: e.code === 1 ? 'Location is blocked for this site in your browser.' : e.code === 3 ? 'Your device took too long to find its location.' : 'Your device could not find its location.' });
        }, { enableHighAccuracy: false, timeout: 9000, maximumAge: 60000 });
      });
    },
    /* on a tap that means "here I am" (check-in, declare): save the place if location is on. Never blocks, never fails the action.
       Resolves to { row } when saved, { failed } when it could not be, and null when location is off. */
    capture: function (why) {
      if (!this.get().on) return Promise.resolve(null);
      return this.ask().then(function (p) { return NX.location.record({ lat: p.lat, lng: p.lng, why: why, src: 'browser' }); }).then(function (l) { return { row: l.trail[0] }; }, function (e) { return { failed: e && e.message ? e : { code: 'error', message: 'The place could not be saved.' } }; });
    }
  };

  /* after a tap that means "here I am": save the place when location is on, and say so only if it did not work */
  NX.location.after = function (why) {
    return NX.location.capture(why).then(function (r) {
      if (r && r.failed) NX.toast('Your location was not saved. ' + NX.esc(r.failed.message) + ' You can pick a place in the Emergency Hub.', { type: 'info', duration: 5200 });
      return r;
    });
  };

  /* ---------- the Crisis Link: the emergency card as a page, behind a passcode shown once ---------- */
  NX.crisis = {
    get: function () { return NX.api.get('/api/crisis-link').then(function (r) { return r.link; }); },
    create: function (o) { return NX.api.post('/api/crisis-link', o || {}); },
    revoke: function () { return NX.api.del('/api/crisis-link'); }
  };

  /* ---------- the audit trail: fetched whole, verified in the browser with SHA-256 ---------- */
  NX.audit = {
    GENESIS: E.GENESIS, body: E.auditBody,
    load: function () { return NX.api.get('/api/audit').then(function (r) { S.auditFull = r.entries; S.audit.tampered = r.tampered; S.audit.tamper = r.tamper || null; S.tamperDemo = r.tamperDemo; return r; }); },
    entries: function () { return S.auditFull || (S.audit && S.audit.recent) || []; },
    verify: function (list) { return E.verifyChain(list, NX.sha256); },
    tamperDemo: function () { return !!(S.tamperDemo != null ? S.tamperDemo : S.config.tamperDemo); },
    tamper: function (seq) { return NX.api.post('/api/audit/tamper', seq ? { seq: seq } : {}).then(function () { return NX.audit.load(); }); },
    repair: function () { return NX.api.post('/api/audit/repair').then(function () { return NX.audit.load(); }); },
    /* the server writes the real entries; a drill is the one thing the browser reports */
    drill: function (label) { S.audit.lastDrill = Date.now(); return NX.api.post('/api/audit/event', { action: 'simulation.run', target: label }).then(function () { S.auditFull = null; changed('drill'); }).catch(function () {}); },
    lastDrill: function () { return S.audit && S.audit.lastDrill || null; }
  };

  /* ---------- live events from the server ---------- */
  /* A browser lets one site hold about six connections, and every page needs one to load. Each tab used to keep its own live stream open, so a few tabs left the next
     one waiting for ever. Now the whole browser holds ONE stream per account: the tab that is on screen and first in line opens it (a Web Lock decides who),
     and it hands every event to the other tabs through a BroadcastChannel. A tab nobody is looking at joins no queue and holds nothing, the stream is closed the
     moment the page is left (pagehide), opened again when the browser restores a page from its back/forward cache (pageshow), and passed to the next tab if its holder goes away.
     A browser without Web Locks or BroadcastChannel keeps the old way: one stream per tab on screen. */
  var retryTimer = 0, backoff = 0, lockAc = null, release = null, bc = null, wired = false;
  try { if (window.BroadcastChannel) bc = new BroadcastChannel('nexus-live'); } catch (e) { /* no channel: each tab on screen keeps its own stream */ }
  var HAS_LOCKS = !!(bc && navigator.locks && navigator.locks.request);
  function live(on) { if (S.live === on) return; S.live = on; document.dispatchEvent(new CustomEvent('nx:live', { detail: on })); }
  /* what one event does here; the tab that owns the stream and the tabs that hear about it run the same code */
  function onEvent(type, raw) {
    if (type === 'access') { d.refreshSoon(); document.dispatchEvent(new CustomEvent('nx:access')); }
    else if (type === 'checkin') document.dispatchEvent(new CustomEvent('nx:checkin'));
    else if (type === 'notification') {
      var n; try { n = JSON.parse(raw); } catch (x) { return; }
      if (S.notifications.some(function (y) { return y.id === n.id; })) return;
      S.notifications.unshift(n); changed('notifications');
      if (n.kind === 'deadline') return; /* the reminders the server writes on its own wait in the bell; a toast is for something that just happened */
      NX.toast('<b>' + NX.esc(n.title) + '</b>', { type: n.tone === 'danger' ? 'err' : n.tone === 'warn' ? 'warn' : 'info', duration: 5200 });
    }
    else if (type === 'emergency' || type === 'contact') d.refreshSoon();
    else if (type === 'link') document.dispatchEvent(new CustomEvent('nx:link'));
    else if (type === 'letter') document.dispatchEvent(new CustomEvent('nx:letter'));
  }
  var TYPES = ['access', 'checkin', 'notification', 'emergency', 'contact', 'link', 'letter'];
  function say(m) { if (bc && S.user) { m.u = S.user.id; try { bc.postMessage(m); } catch (e) { /* closed */ } } }
  function openStream() {
    if (S._es || !window.EventSource || !S.user) return;
    clearTimeout(retryTimer);
    var es = S._es = new EventSource('/api/events'), opened = false;
    /* "Live" in the top bar: green while the stream is connected, amber while it reconnects. After a gap, fetch whatever was missed. */
    es.onopen = function () { backoff = 0; if (opened) d.refreshSoon(); opened = true; live(true); say({ t: 'live', on: true }); };
    es.onerror = function () {
      live(false); say({ t: 'live', on: false });
      /* the browser reconnects by itself while the line is merely lost. When the server refused the stream (readyState CLOSED: too many requests, a gateway error) it never will, so ask again later, a little slower each time */
      if (es.readyState === 2 && S._es === es) { closeStream(); backoff = Math.min(30000, (backoff || 2000) * 2); retryTimer = setTimeout(openStream, backoff); }
    };
    TYPES.forEach(function (t) { es.addEventListener(t, function (e) { onEvent(t, e.data); say({ t: 'ev', type: t, data: e.data }); }); });
  }
  function closeStream() { clearTimeout(retryTimer); if (S._es) { try { S._es.close(); } catch (e) { /* already closed */ } S._es = null; } }
  function listen() {
    if (wired || !bc) return; wired = true;
    bc.onmessage = function (m) {
      var x = m.data; if (!x || !S.user || x.u !== S.user.id) return;
      if (x.t === 'live') live(x.on);
      else if (x.t === 'ev') { if (!document.hidden) onEvent(x.type, x.data); } /* a tab in the background catches up when it is shown again */
      else if (x.t === 'hello' && S._es) say({ t: 'live', on: S.live === true });
    };
  }
  /* join the queue for the one stream (only while the tab is on screen) */
  function want() {
    if (!S.user || S._es || release || lockAc || document.hidden) return;
    if (!HAS_LOCKS) { openStream(); return; }
    listen(); say({ t: 'hello' });
    var ac = lockAc = new AbortController(), uid = S.user.id;
    navigator.locks.request('nexus-live:' + uid, { signal: ac.signal }, function () {
      if (lockAc === ac) lockAc = null;
      return new Promise(function (done) { release = done; openStream(); }); /* held until this tab lets go or goes away */
    }).catch(function () { /* we stopped waiting */ });
  }
  function unwant() {
    if (lockAc) { try { lockAc.abort(); } catch (e) { /* ignore */ } lockAc = null; }
    closeStream();
    if (release) { var r = release; release = null; r(); } /* the next tab in line takes over */
  }
  d.connect = want;
  d.disconnect = unwant;
  d.idleMs = 8000; /* a tab left in the background lets go of the stream after this long, and takes its place in line again when you return */
  var idle = null, hiddenAt = document.hidden ? Date.now() : 0;
  document.addEventListener('visibilitychange', function () {
    clearTimeout(idle);
    if (document.hidden) { hiddenAt = Date.now(); if (S._es || release || lockAc) idle = setTimeout(function () { if (document.hidden) unwant(); }, d.idleMs); return; }
    want();
    /* back on screen: fetch what may have changed, but only if the tab was away long enough to have missed something; flicking between tabs fetches nothing */
    if (hiddenAt && Date.now() - hiddenAt > 5000) d.refreshSoon();
    hiddenAt = 0;
  });
  window.addEventListener('pagehide', function () { clearTimeout(idle); unwant(); });
  window.addEventListener('pageshow', function (e) { if (e.persisted && S.user) { unwant(); want(); d.refreshSoon(); } }); /* back/forward restored this page from memory: its stream was closed and its data may be old */
  window.addEventListener('online', function () { if (S.user && !document.hidden) { unwant(); want(); d.refreshSoon(); } });

  /* ---------- the public pages: no account, so they show a sample workspace running on the same engine ---------- */
  if (NX.boot) hydrate(NX.boot);
  if (!NX.boot || NX.boot.pub) {
    var smp = E.sample('Ananya Rao'), sg = E.graph(smp, E.SAMPLE_CONTACTS); /* the graph adds the people (family, doctor) to the records */
    S.ws = { nodes: sg.nodes, edges: sg.edges, have: [], policy: null, customPolicy: false, emergency: { active: false } };
    S.contacts = E.SAMPLE_CONTACTS.map(function (c) { return Object.assign({}, c); });
  }
})();
