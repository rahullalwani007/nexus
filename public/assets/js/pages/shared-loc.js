/* NEXUS — Locate, a trusted contact's side.
   Where the owner last was, for family and emergency contacts only, only while an emergency is open, and only if the owner turned location on.
   The server decides all of that: these views ask, and draw nothing (or say why) when the answer is no.
   Two views of one thing, as on the owner's side:
   · a one-line status card on Shared with you: "Last located: Bengaluru, India · 5 min ago" and a button to the page;
   · the Locate page (sidebar, under Letters from …): a large dotted globe on the left; the last place, the earlier places and the facts on the right.
   Opening either is recorded for the owner once (the first request); each then keeps itself fresh with quiet requests that are not recorded.

   NX.sharedLoc.compact(sh)          the one-line card for the share `sh` ('' when this role may not see location right now)
   NX.sharedLoc.mountCompact(r, sh)  wire it after the page drew it: fetch (once per owner and emergency), start the quiet refresh
   NX.sharedLoc.pageHtml(sh)         the Locate page body
   NX.sharedLoc.mountPage(r, sh)     wire the page: fetch, draw the globe, refresh quietly
   NX.sharedLoc.unavailable(sh)      what the page says when this role, today, may not see a place
   NX.sharedLoc.stop()               let go of the globe and the timers */
(function () {
  var NX = window.NX, I = NX.icon, esc = NX.esc, A = NX.api, D = NX.data;
  var cache = {}, globe = null, timer = 0, tick = 0, inflight = {}, shown = { ts: null, lat: 14, lng: -32 };
  var WHY = { checkin: 'saved when they checked in', emergency: 'saved when they declared', manual: 'saved when they updated it', demo: 'a demo place' };
  var TAG = { checkin: 'Check-in', emergency: 'Declared', manual: 'Updated', demo: 'Demo' };
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function num(v) { return String(+Math.abs(v).toFixed(4)); }
  function coords(r) { return num(r.lat) + '°' + (r.lat >= 0 ? 'N' : 'S') + ', ' + num(r.lng) + '°' + (r.lng >= 0 ? 'E' : 'W'); }
  function mapsUrl(r) { return 'https://maps.google.com/?q=' + r.lat + ',' + r.lng; }
  function rel(ts) { return '<span data-rel="' + ts + '">' + NX.relTime(ts) + '</span>'; }
  function key(sh) { return sh.ownerId + ':' + (sh.emergency && sh.emergency.since); }
  function allowed(sh) { return !!(sh && sh.canLocate && sh.emergency && sh.emergency.active); }
  function precise(c) { return c && c.available ? (c.precise ? 'Exact places' : 'About 1 km') : ''; }

  /* ---------- the one-line card ---------- */
  function line(c) {
    if (!c || c.loading) return '<span class="skel slc-sk"></span>';
    if (c.error) return '<b>The location could not be loaded.</b>';
    if (!c.available) return '<b>' + (c.reason === 'off' ? 'Location is off' : 'No place saved yet') + '</b>';
    return '<b title="' + esc(c.last.place) + '">Last located: ' + esc(c.last.place) + '</b><span>' + rel(c.last.ts) + ' · ' + (TAG[c.last.why] || 'Saved') + '</span>';
  }
  function compact(sh) {
    if (!allowed(sh)) return '';
    var c = cache[key(sh)]; if (c && c.denied) return '';
    return '<section class="sh-loc sh-lcc" id="sh-loc" data-mode="compact" aria-label="Where ' + esc(first(sh.ownerName)) + ' was last"><span class="ico">' + I('map-pin', 17) + '</span>' +
      '<div class="slc-t" id="slc-t">' + line(c) + '</div><a class="btn sm ghost" id="slc-open" href="shared-locate.html">Open Locate</a></section>';
  }
  function drawCompact(sh) { var t = document.getElementById('slc-t'); if (t) t.innerHTML = line(cache[key(sh)]); }

  /* ---------- the page ---------- */
  function unavailable(sh) {
    var f = esc(first(sh && sh.ownerName)), fam = sh && (sh.role === 'family' || sh.role === 'emergency'), live = sh && sh.emergency && sh.emergency.active, t, p;
    if (!sh) { t = 'Nothing is shared with you yet'; p = 'Locate shows where someone last was when they trust you with it.'; }
    else if (!fam) { t = 'Locate is not part of your role'; p = 'Only family and emergency contacts can see where ' + f + ' last was.'; }
    else if (!live) { t = 'Locate opens during an emergency'; p = 'You can see where ' + f + ' last was only while ' + f + ' has an emergency open. On an ordinary day nothing is shown.'; }
    else { t = 'No place to show'; p = f + ' has not turned location on, or has not saved a place yet.'; }
    return '<div class="card pad" id="sl-none"><div class="empty" style="padding:50px 16px">' + I('map-pin', 36) + '<h4>' + t + '</h4><p>' + p + '</p><a class="btn sm ghost" href="shared.html" style="margin-top:14px">Back to Shared view</a></div></div>';
  }
  function stage(c) {
    var top = c && c.available ? c.last : null;
    return '<section class="lc-stage" aria-label="Dotted globe"><div class="lc-globe"><canvas id="sl-globe"></canvas></div>' +
      (top ? '<span class="st lc-chip">' + precise(c) + '</span><div class="lc-cap"><b>' + esc(top.place) + '</b><span>' + coords(top) + '</span></div>' : '') + '</section>';
  }
  function side(sh, c) {
    var f = esc(first(sh.ownerName));
    if (!c || c.loading) return '<div class="skel" style="height:14px;width:96px"></div><div class="skel" style="height:34px;width:72%;margin-top:16px"></div><div class="skel" style="height:14px;width:54%;margin-top:14px"></div><div class="skel" style="height:14px;width:40%;margin-top:8px"></div>';
    if (c.error) return '<h3 class="eh-h">The location could not be loaded</h3><p class="eh-p">Check your connection and try again.</p><div class="eh-btns"><button class="btn sm primary" type="button" data-sl="retry">' + I('refresh', 15) + 'Try again</button></div>';
    if (!c.available) return '<h3 class="eh-h">' + (c.reason === 'off' ? f + ' has not turned location on' : 'No place saved yet') + '</h3><p class="eh-p">' +
      (c.reason === 'off' ? 'Only a place ' + f + ' chose to save can ever show here.' : 'A place is saved when ' + f + ' checks in, declares an emergency or taps Update location.') + '</p>';
    var top = c.last, more = (c.trail || []).slice(1);
    var kv = [
      ['Shared by', esc(sh.ownerName)],
      ['Your role', esc((D.ROLES[sh.role] || {}).label || 'Contact')],
      ['Precision', c.precise ? 'Exact places' : 'About 1 km'],
      ['Who can see it', 'Family and emergency contacts, only while an emergency is open'],
      ['Recorded', f + ' can see each time you open this page']
    ];
    return '<h3 class="eh-h">Last located</h3><div class="lc-place">' + esc(top.place) + '</div><div class="lc-when">' + rel(top.ts) + ' · ' + (WHY[top.why] || 'saved') + '</div><div class="lc-co">' + coords(top) + '</div>' +
      '<div class="eh-btns"><a class="btn sm primary" id="sl-map" href="' + mapsUrl(top) + '" target="_blank" rel="noopener noreferrer">' + I('external', 14) + 'Open in Maps</a><button class="btn sm ghost" type="button" data-sl="refresh">' + I('refresh', 14) + 'Refresh</button></div>' +
      '<p class="eh-fine">Open in Maps sends these coordinates to Google.</p>' +
      '<h3 class="eh-h lc-h2">Earlier places</h3>' + (more.length
        ? '<ol class="lc-trail" aria-label="Earlier places">' + more.map(function (r) { return '<li><i></i><span class="p">' + esc(r.place) + '</span><em>' + (TAG[r.why] || 'Saved') + '</em><small>' + rel(r.ts) + '</small></li>'; }).join('') + '</ol>'
        : '<p class="eh-fine">Nothing earlier yet.</p>') +
      '<h3 class="eh-h lc-h2">Privacy and precision</h3><dl class="lc-kv">' + kv.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>';
  }
  function pageHtml(sh) {
    var c = cache[key(sh)]; if (c && c.denied) return unavailable(sh); /* the server said no: show why, not an empty globe */
    return '<div class="lc-grid" id="sl-page" data-mode="page">' + stage(c) + '<aside class="lc-side" aria-label="Where ' + esc(first(sh.ownerName)) + ' was last">' + side(sh, c) + '</aside></div>';
  }

  /* the globe turns once, to the newest place: from where it last was on this page, or from the far side the first time */
  function paintGlobe(sh) {
    var cv = document.getElementById('sl-globe'), c = cache[key(sh)];
    if (globe) { globe.destroy(); globe = null; }
    if (!cv || !NX.globe) return;
    var top = c && c.available ? c.last : null, pts = top ? (c.trail || []).map(function (r) { return { lat: r.lat, lng: r.lng }; }) : [];
    var start = top && shown.ts === top.ts ? { lat: top.lat, lng: top.lng } : { lat: shown.lat, lng: shown.lng };
    globe = NX.globe(cv, { lat: start.lat, lng: start.lng, trail: pts, spin: top ? 0 : 3, label: top ? 'Dotted globe turned to ' + top.place : 'Dotted globe, looking for a place' });
    if (top && shown.ts !== top.ts) { setTimeout(function () { if (globe) globe.focus(top.lat, top.lng); }, 260); }
    if (top) shown = { ts: top.ts, lat: top.lat, lng: top.lng };
  }
  function drawPage(sh) {
    var cur = document.getElementById('sl-page') || document.getElementById('sl-none'); if (!cur) return;
    var wrap = document.createElement('div'); wrap.innerHTML = pageHtml(sh); var next = wrap.firstChild;
    if (globe) { globe.destroy(); globe = null; }
    cur.replaceWith(next); NX.hydrateIcons(next); paintGlobe(sh);
  }

  /* quiet = true after the first look: the server records the opening of the page or card, not each refresh */
  function load(sh, quiet) {
    var k = key(sh); if (inflight[k]) return inflight[k];
    inflight[k] = A.get('/api/shared/' + encodeURIComponent(sh.ownerId) + '/location' + (quiet ? '?refresh=1' : ''), { quiet: true }).then(function (r) {
      delete inflight[k]; cache[k] = r.available ? { available: true, last: r.last, trail: r.trail, precise: !!r.precise } : { available: false, reason: r.reason }; return cache[k];
    }, function (e) {
      delete inflight[k];
      if (e && (e.status === 403 || e.status === 404)) { cache[k] = { available: false, denied: true }; return cache[k]; }
      cache[k] = { error: true }; return cache[k];
    });
    return inflight[k];
  }
  function stop() { if (globe) { globe.destroy(); globe = null; } if (timer) { clearInterval(timer); timer = 0; } if (tick) { clearInterval(tick); tick = 0; } }
  function every(sh, host, go) {
    var k = key(sh);
    timer = setInterval(function () { if (!document.hidden && cache[k] && !cache[k].error && !cache[k].denied) go(true); }, 45000);
    tick = setInterval(function () { var els = document.querySelectorAll(host + ' [data-rel]'); for (var i = 0; i < els.length; i++) els[i].textContent = NX.relTime(+els[i].getAttribute('data-rel')); }, 30000);
  }

  function mountCompact(root, sh) {
    stop();
    if (!allowed(sh) || !document.getElementById('sh-loc')) return;
    var k = key(sh), c = cache[k];
    function go(quiet) { return load(sh, quiet).then(function () { var el = document.getElementById('sh-loc'); if (cache[k] && cache[k].denied) { if (el) el.remove(); } else drawCompact(sh); }); }
    if (!c || c.loading) { cache[k] = { loading: true }; go(false); } else if (c.error) go(false);
    every(sh, '#sh-loc', go);
  }
  function mountPage(root, sh) {
    stop();
    if (!allowed(sh) || !document.getElementById('sl-page')) return;
    var k = key(sh), c = cache[k];
    function go(quiet) { return load(sh, quiet).then(function () { if (cache[k] && cache[k].denied) stop(); drawPage(sh); }); }
    paintGlobe(sh);
    if (!c || c.loading) { cache[k] = { loading: true }; go(false); } else if (c.error) { cache[k] = { loading: true }; drawPage(sh); go(false); }
    root.onclick = function (e) {
      var b = e.target.closest('[data-sl]'); if (!b) return;
      if (b.dataset.sl === 'retry') { cache[k] = { loading: true }; drawPage(sh); go(false); }
      else { b.disabled = true; go(true); }
    };
    every(sh, '#sl-page', go);
  }

  NX.sharedLoc = { compact: compact, mountCompact: mountCompact, pageHtml: pageHtml, mountPage: mountPage, unavailable: unavailable, stop: stop, allowed: allowed };
})();
