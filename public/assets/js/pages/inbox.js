/* Letters left for this person. A list on the left, the selected letter's envelope on the right: pressing the seal opens it in place.
   Nothing here can be read before the rule the sender chose is met — the server only lists letters that have been released to this person. */
(function () {
  var NX = window.NX, L = NX.letters, I = NX.icon, $ = NX.$, esc = NX.esc, sel = null;
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function sorted() { return L.inboxAll().sort(function (a, b) { return (a.openedAt ? 1 : 0) - (b.openedAt ? 1 : 0) || b.releasedAt - a.releasedAt; }); }
  function pick(list) { return list.filter(function (l) { return l.id === sel; })[0] || list[0]; }
  function names(list) { var n = []; list.forEach(function (l) { var f = first(l.ownerName); if (n.indexOf(f) < 0) n.push(f); }); return n; }

  function head(list) {
    var n = names(list), one = n.length === 1;
    return '<div class="page-head"><div><h1>' + (one ? 'Letters from ' + esc(n[0]) : 'Letters for you') + '</h1><p>' + (one ? esc(n[0]) + ' left these for you. A letter opens only when the time ' + esc(n[0]) + ' chose has come, and ' + esc(n[0]) + ' can see when you open it.' : 'Words people left for you. A letter opens only when the time its sender chose has come, and they can see when you open it.') + '</p></div></div>';
  }
  function item(l, on, many) {
    return '<button type="button" class="lt-item ' + (l.openedAt ? 'opened' : 'released') + (on ? ' on' : '') + '" data-id="' + esc(l.id) + '" aria-pressed="' + on + '"><span class="lt-ico" aria-hidden="true">' + I(l.openedAt ? 'check-circle' : 'mail', 17) + '</span><span class="grow"><b>' + esc(l.title) + '</b><small>' + (many ? esc(first(l.ownerName)) + ' · ' : '') + 'Released ' + NX.relTime(l.releasedAt) + ' · ' + l.words + ' words</small></span>' + (l.openedAt ? '' : '<span class="st w">New</span>') + '</button>';
  }
  function drawList() {
    var list = sorted(), cur = pick(list), host = $('#ib-list'); if (!host || !cur) return;
    sel = cur.id; var many = names(list).length > 1;
    host.innerHTML = list.map(function (l) { return item(l, l.id === sel, many); }).join(''); NX.hydrateIcons(host);
  }
  function drawPanel() {
    var list = sorted(), cur = pick(list), host = $('#ib-panel'); if (!host || !cur) return;
    sel = cur.id; host.innerHTML = L.envStage(cur); NX.hydrateIcons(host);
    L.wireEnv(host, function () { L.loadInbox().catch(function () {}); });
  }
  function render() {
    var root = $('#ib-root'), list = sorted();
    if (!L.inboxLoaded()) { root.innerHTML = '<div class="page-head"><div><h1>Letters</h1><p>Words people left for you.</p></div></div><div class="ib-cols"><div><div class="skel" style="height:76px;margin-top:6px"></div><div class="skel" style="height:76px;margin-top:2px"></div></div><div class="skel" style="height:253px;margin-top:84px;border-radius:14px;max-width:380px"></div></div>'; return; }
    if (!list.length) { root.innerHTML = '<div class="page-head"><div><h1>Letters</h1><p>Words people left for you.</p></div></div><div class="ib-empty"><b>No letters for you yet</b>If someone leaves you a letter, it shows up here once its time has come. Until then it stays sealed and nobody can read it.</div>'; return; }
    root.innerHTML = head(list) + '<div class="ib-cols"><div class="lt-list ib-list" id="ib-list" role="list" aria-label="Letters for you"></div><div id="ib-panel" class="sx-side" style="min-width:0"></div></div>';
    drawList(); drawPanel();
    $('#ib-list').addEventListener('click', function (e) { var b = e.target.closest('.lt-item'); if (!b || b.dataset.id === sel) return; sel = b.dataset.id; drawList(); drawPanel(); });
  }
  document.addEventListener('nx:inbox', function () {
    if (!$('#ib-list') || !sorted().length) { render(); return; }
    drawList(); if (!document.querySelector('#ib-panel .lt-ev.go')) drawPanel();
  });
  document.addEventListener('nx:letter', function () { L.loadInbox().catch(function () {}); });
  function start() { return L.loadInbox().then(function () { /* nx:inbox draws it */ }, function () { var r = $('#ib-root'); if (r && !L.inboxLoaded()) { r.innerHTML = NX.loadError.html({ cls: 'ib-empty', title: 'The letters could not be loaded' }); NX.loadError.wire(r, start); } }); }
  render(); start();
})();
