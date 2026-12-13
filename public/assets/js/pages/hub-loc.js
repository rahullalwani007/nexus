/* NEXUS — Locate, the owner's side. Two views of one thing:
   · the Locate tab in the Emergency Hub (pageHtml): a large dotted globe on the left; the last place, the rolling trail of the last ten places,
     the Update location and Open in Maps buttons, and the privacy and precision status on the right;
   · a compact status card (compact) on the Declare page, idle and active: "Last located: Bengaluru, India · just now" and a button to the tab.
   Location is off until the owner turns it on, and a place is only ever saved from a tap (check-in, Declare, Update location). Contacts see none of
   this in day mode: the server decides.

   NX.hubLoc.compact()          the small card, as a string
   NX.hubLoc.pageHtml()         the Locate tab body, as a string
   NX.hubLoc.mount(rootEl)      wire whichever view is inside rootEl (the globe, the buttons); call again after it is redrawn
   NX.hubLoc.refresh(rootEl)    redraw that view in place after the data changed (the globe is kept and turns to a new place)
   NX.hubLoc.unmount()          stop the globe */
(function () {
  var NX = window.NX, I = NX.icon, esc = NX.esc, $ = NX.$, D = NX.data, Loc = NX.location;
  var globe = null, shown = { ts: null, lat: 14, lng: -32 }, ticker = 0;
  var WHY = { checkin: 'saved when you checked in', emergency: 'saved when you declared', manual: 'saved when you updated it', demo: 'demo place' };
  var TAG = { checkin: 'Check-in', emergency: 'Declared', manual: 'Updated', demo: 'Demo' };

  function num(v) { return String(+Math.abs(v).toFixed(4)); }
  function coords(r) { return num(r.lat) + '°' + (r.lat >= 0 ? 'N' : 'S') + ', ' + num(r.lng) + '°' + (r.lng >= 0 ? 'E' : 'W'); }
  function mapsUrl(r) { return 'https://maps.google.com/?q=' + r.lat + ',' + r.lng; }

  function prec(L) { return L.precise ? 'Exact places' : 'About 1 km'; }
  function rel(ts) { return '<span data-rel="' + ts + '">' + NX.relTime(ts) + '</span>'; }

  /* the small card on the Declare page: what NEXUS last knows, and the way to the tab */
  function compact() {
    var L = Loc.get(), top = L.trail[0], head, sub;
    if (!L.on) { head = '<b>Location is off</b>'; sub = 'Turn it on in Locate so family and emergency contacts can see your last place during an emergency.'; }
    else if (!top) { head = '<b>No place saved yet</b>'; sub = 'A place is saved when you check in, declare, or tap Update location.'; }
    else { head = '<b>Last located: ' + esc(top.place) + '</b><span> · ' + rel(top.ts) + '</span>'; sub = coords(top) + ' · ' + (WHY[top.why] || 'saved'); }
    return '<section class="eh-loc eh-lcc" id="eh-loc" data-mode="compact"><div class="eh-hd"><h3 class="eh-h">Locate</h3>' + (L.on ? '<span class="st">' + prec(L) + '</span>' : '<span class="st a">Off</span>') + '</div>' +
      '<div class="eh-lcrow"><span class="ico">' + I('map-pin', 17) + '</span><div class="grow"><div class="eh-last">' + head + '</div><div class="eh-sub">' + sub + '</div></div></div>' +
      '<div class="eh-btns"><a class="btn sm ghost" id="loc-open" href="locate.html">' + I('globe', 15) + (L.on ? 'Open Locate' : 'Set up Locate') + '</a></div></section>';
  }

  /* the Locate tab: the globe is the stage, the facts sit beside it */
  function pageHtml() {
    var L = Loc.get(), t = L.trail, top = t[0], more = t.slice(1), on = L.on;
    var stage = '<section class="lc-stage" aria-label="Dotted globe"><div class="lc-globe"><canvas id="eh-globe"></canvas></div>' +
      '<span class="st lc-chip' + (on ? '' : ' a') + '">' + (on ? prec(L) : 'Location is off') + '</span>' +
      (top ? '<div class="lc-cap"><b>' + esc(top.place) + '</b><span>' + coords(top) + '</span></div>' : '') + '</section>';
    var head, buttons;
    if (!on) {
      head = '<h3 class="eh-h">Location is off</h3><p class="eh-p">Turn it on and NEXUS notes where you are when you check in, declare an emergency or tap Update location. Family and emergency contacts see the last place only while an emergency is open. Nothing runs in the background, and you can clear it any time.</p>';
      buttons = '<div class="eh-btns"><button class="btn sm primary" type="button" id="loc-on">' + I('map-pin', 15) + 'Turn on location</button></div>';
    } else if (!top) {
      head = '<h3 class="eh-h">No place saved yet</h3><p class="eh-p">Tap Update location to save where you are. Check-ins and declarations add a place too.</p>';
      buttons = '<div class="eh-btns"><button class="btn sm primary" type="button" id="loc-up">' + I('locate', 15) + 'Update location</button></div>';
    } else {
      head = '<h3 class="eh-h">Last located</h3><div class="lc-place">' + esc(top.place) + '</div><div class="lc-when">' + rel(top.ts) + ' · ' + (WHY[top.why] || 'saved') + '</div><div class="lc-co">' + coords(top) + '</div>';
      buttons = '<div class="eh-btns"><button class="btn sm primary" type="button" id="loc-up">' + I('locate', 15) + 'Update location</button><a class="btn sm ghost" id="loc-map" href="' + mapsUrl(top) + '" target="_blank" rel="noopener noreferrer">' + I('external', 14) + 'Open in Maps</a></div>' +
        '<p class="eh-fine">Open in Maps sends these coordinates to Google.</p>';
    }
    var trail = on ? '<h3 class="eh-h lc-h2">Earlier places</h3>' + (more.length
      ? '<ol class="lc-trail" aria-label="Earlier places">' + more.map(function (r) { return '<li><i></i><span class="p">' + esc(r.place) + '</span><em>' + (TAG[r.why] || 'Saved') + '</em><small>' + rel(r.ts) + '</small></li>'; }).join('') + '</ol>'
      : '<p class="eh-fine">Nothing earlier yet. NEXUS keeps the last ' + Loc.keep + ' places.</p>') : '';
    var kv = [
      ['Location', on ? '<span class="st ok"><i></i>On</span>' : '<span class="st a">Off</span>'],
      ['Precision', on ? prec(L) + (L.precise ? '' : ', two decimals') : 'About 1 km when on'],
      ['Who can see it', 'Family and emergency contacts, only while an emergency is open'],
      ['Saved when', 'You check in, declare, or tap Update location'],
      ['Kept', 'The last ' + Loc.keep + ' places, until you clear them']
    ];
    var priv = '<h3 class="eh-h lc-h2">Privacy and precision</h3><dl class="lc-kv">' + kv.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>' +
      '<p class="eh-fine"><a href="settings.html#location">Change precision, turn off or clear the trail in Settings</a>.</p>';
    return '<div class="lc-grid" id="eh-loc" data-mode="page">' + stage + '<aside class="lc-side">' + head + buttons + trail + priv + '</aside></div>';
  }

  /* the globe turns once, to the newest place: from where it last was on this page, or from the far side the first time */
  function paintGlobe(host) {
    var cv = $('#eh-globe', host); if (!cv) return;
    var t = Loc.get().trail, top = t[0], pts = t.map(function (r) { return { lat: r.lat, lng: r.lng }; });
    if (globe) { globe.destroy(); globe = null; }
    var start = top && shown.ts === top.ts ? { lat: top.lat, lng: top.lng } : { lat: shown.lat, lng: shown.lng };
    globe = NX.globe(cv, { lat: start.lat, lng: start.lng, trail: pts, spin: top ? 0 : 3, label: top ? 'Dotted globe turned to ' + top.place : 'Dotted globe, no place saved yet' });
    if (top && shown.ts !== top.ts) { setTimeout(function () { if (globe) globe.focus(top.lat, top.lng); }, 260); }
    if (top) shown = { ts: top.ts, lat: top.lat, lng: top.lng };
  }

  function askBrowser(btn) {
    var html0 = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Finding you…';
    function done() { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = html0; }
    Loc.ask().then(function (p) { return Loc.record({ lat: p.lat, lng: p.lng, why: 'manual', src: 'browser' }); }).then(function () { done(); NX.toast('Location saved.'); }, function (e) {
      done();
      if (e && e.code) manual(e.message); else NX.toast(esc((e && e.message) || 'The place could not be saved.'), { type: 'err' });
    });
  }

  /* when the browser will not say where this device is: pick a city from the built-in list, or type coordinates and a name */
  function manual(reason) {
    var body = '<p class="muted" style="font-size:14px;margin-bottom:14px">' + (reason ? esc(reason) + ' ' : '') + 'Pick the nearest city, or enter where you are yourself. NEXUS keeps it as ' + (Loc.get().precise ? 'an exact place' : 'about 1 km') + '.</p>' +
      '<div class="field"><label for="pl-q">Search a city</label><input class="input" id="pl-q" autocomplete="off" placeholder="Bengaluru, Mysuru, London…"></div>' +
      '<div class="pl-res" id="pl-res" role="listbox" aria-label="Cities"></div>' +
      '<details class="pl-own"><summary>Or enter coordinates yourself</summary><div class="grid g2" style="gap:12px;margin-top:12px"><div class="field"><label for="pl-lat">Latitude</label><input class="input" id="pl-lat" inputmode="decimal" placeholder="12.97"></div><div class="field"><label for="pl-lng">Longitude</label><input class="input" id="pl-lng" inputmode="decimal" placeholder="77.59"></div></div>' +
      '<div class="field" style="margin-top:12px"><label for="pl-name">Name <span class="faint" style="font-weight:500">Optional</span></label><input class="input" id="pl-name" maxlength="60" placeholder="Home, hospital, hotel"></div></details>' +
      '<p class="eh-err" id="pl-err" role="alert" hidden></p>';
    var chosen = null;
    NX.dialog({
      title: 'Where are you?', size: 'sm', body: body,
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save place', kind: 'primary', onClick: function (api, btn) {
        var el = api.el, err = $('#pl-err', el), lat, lng, label = '';
        function bad(m) { err.textContent = m; err.hidden = false; return false; }
        var la = $('#pl-lat', el).value.trim(), ln = $('#pl-lng', el).value.trim(), nm = $('#pl-name', el).value.trim();
        if (la || ln) { lat = parseFloat(la); lng = parseFloat(ln); if (!NX.places.valid(lat, lng)) return bad('Latitude is between -90 and 90, and longitude between -180 and 180.'); label = nm; }
        else if (chosen) { lat = chosen.lat; lng = chosen.lng; label = nm || (chosen.name + ', ' + chosen.country); }
        else return bad('Pick a city from the list, or enter coordinates.');
        err.hidden = true;
        NX.busy(btn, 'Saving…', function () { return Loc.record({ lat: lat, lng: lng, label: label, why: 'manual', src: 'typed' }); }).then(function () { api.close(); NX.toast('Location saved.'); }, function () {});
        return false;
      } }],
      onOpen: function (api) {
        var q = $('#pl-q', api.el), res = $('#pl-res', api.el);
        function list() {
          var found = NX.places.find(q.value, 6);
          res.innerHTML = found.map(function (c, i) { return '<button type="button" class="pl-row' + (chosen && chosen.name === c.name && chosen.country === c.country ? ' on' : '') + '" role="option" data-i="' + i + '">' + I('map-pin', 15) + '<span><b>' + esc(c.name) + '</b> ' + esc(c.country) + '</span></button>'; }).join('') || (q.value.trim() ? '<p class="faint" style="font-size:13px;padding:6px 2px">No city by that name in the built-in list. Use coordinates instead.</p>' : '');
          NX.hydrateIcons(res);
          res.querySelectorAll('.pl-row').forEach(function (b) { b.addEventListener('click', function () { chosen = found[+b.dataset.i]; $('#pl-lat', api.el).value = ''; $('#pl-lng', api.el).value = ''; list(); }); });
        }
        q.addEventListener('input', function () { chosen = null; list(); }); setTimeout(function () { q.focus(); }, 60);
      }
    });
  }

  function turnOn(btn) {
    NX.busy(btn, 'Turning on…', function () { return Loc.set({ on: true }); }).then(function () {
      NX.toast('Location is on. NEXUS saves a place only when you tap check-in, Declare or Update location.', { duration: 4800 });
    }, function () {});
  }

  function wire(host) {
    var on = $('#loc-on', host), up = $('#loc-up', host);
    if (on) on.addEventListener('click', function () { turnOn(on); });
    if (up) up.addEventListener('click', function () { askBrowser(up); });
    paintGlobe(host);
    if (!ticker) ticker = setInterval(function () { /* "just now" becomes "5 min ago" without redrawing the globe */
      var els = document.querySelectorAll('#eh-loc [data-rel]'); if (!els.length) { clearInterval(ticker); ticker = 0; return; }
      for (var i = 0; i < els.length; i++) els[i].textContent = NX.relTime(+els[i].getAttribute('data-rel'));
    }, 30000);
  }
  /* the view redraws in place, so the page around it keeps its scroll, focus and typing */
  function refresh(scope) {
    var cur = $('#eh-loc', scope || document); if (!cur) return;
    var wrap = document.createElement('div'); wrap.innerHTML = cur.getAttribute('data-mode') === 'page' ? pageHtml() : compact(); var next = wrap.firstChild;
    if (globe) { globe.destroy(); globe = null; }
    cur.replaceWith(next); NX.hydrateIcons(next); wire(next);
  }
  function mount(scope) { var el = $('#eh-loc', scope || document); if (el) { NX.hydrateIcons(el); wire(el); } }
  function unmount() { if (globe) { globe.destroy(); globe = null; } }

  NX.hubLoc = { compact: compact, pageHtml: pageHtml, mount: mount, refresh: refresh, unmount: unmount, manual: manual };
})();
