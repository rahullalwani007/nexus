/* NEXUS — early shell.
   Runs as soon as the page body starts, before any other script is fetched. The page before this one saved what the sidebar and top bar looked like
   (shell.js, sessionStorage "nx.shell"); this puts that copy on screen straight away, so moving between pages never shows an empty window while the
   scripts load. shell.js replaces it with the real thing in a single step, in the same place.
   It only draws. Nothing here reads or sends data, and it does nothing when no copy exists (the first page of a visit). */

/* The highlight behind the current sidebar entry slides from where the last page left it to the entry of this page (400 ms, the prototype's smoothstep).
   The early copy starts the slide; shell.js carries it on from the same instant when it swaps the real sidebar in, so the move never restarts. */
window.NXHL = (function () {
  var SS = 'cubic-bezier(.3333, 0, .6667, 1)', DUR = 400;
  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function geo(side) { var c = side.querySelector('.nav-item[aria-current="page"]'); return c ? { y: c.offsetTop, h: c.offsetHeight, l: c.offsetLeft, w: c.offsetWidth } : null; }
  function prev() { try { var p = JSON.parse(sessionStorage.getItem('nx.hl')); return p && typeof p.y === 'number' ? p : null; } catch (e) { return null; } }
  function save(g) { try { sessionStorage.setItem('nx.hl', JSON.stringify(g)); } catch (e) { /* the next page just will not slide */ } }
  function kf(a, b) { return [{ transform: 'translateY(' + a + 'px)' }, { transform: 'translateY(' + b + 'px)' }]; }
  /* mode: 'early' starts the slide from the last place, 'real' carries on one the early copy started, 'still' just puts it there */
  function place(side, mode) {
    try {
      var hl = side && side.querySelector('.nav-hl'), g = side && geo(side);
      if (!hl || !g) { if (side) side.classList.remove('hl-on'); return null; }
      hl.style.left = g.l + 'px'; hl.style.width = g.w + 'px'; hl.style.height = g.h + 'px'; hl.style.transform = 'translateY(' + g.y + 'px)';
      side.classList.add('hl-on');
      if (!hl.animate || reduced()) return g;
      if (mode === 'early') {
        var p = prev();
        if (p && Math.abs(p.y - g.y) > 1) { var an0 = hl.animate(kf(p.y, g.y), { duration: DUR, easing: SS, fill: 'both' }); window.__nxHlA = { t0: performance.now(), from: p.y, to: g.y, an: an0 }; }
      } else if (mode === 'real') {
        var A = window.__nxHlA, el = A ? performance.now() - A.t0 : DUR;
        if (A && el < DUR && Math.abs(A.to - g.y) < 1) { /* the real highlight picks the slide up on the early copy's own clock, so it carries on without a jump even if the first frame came late */
          var an = hl.animate(kf(A.from, g.y), { duration: DUR, easing: SS, fill: 'both' }), st = A.an && A.an.startTime;
          if (st != null) an.startTime = st; /* else the early copy has not painted a frame yet, so this one starts at the same next frame */
        }
      }
      return g;
    } catch (e) { return null; }
  };
  return { place: place, save: save, geo: geo };
})();

(function () {
  try {
    var b = document.body, raw = sessionStorage.getItem('nx.shell');
    if (!raw || !b.classList.contains('app')) return;
    var c = JSON.parse(raw), pid = b.getAttribute('data-page'), pg = c && c.pages && c.pages[pid];
    var roles = (b.getAttribute('data-roles') || 'owner').split(' ');
    if (!pg || !c.side || !c.top || roles.indexOf(c.role) < 0) return;

    var wrap = document.createElement('div');
    wrap.className = 'shell early'; wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = c.side + '<div class="shell-main">' + c.top + '<div class="early-page"></div></div>' + (c.bottom || '');
    var mark = function (sel) {
      var a = wrap.querySelectorAll(sel + ' [aria-current]'); for (var i = 0; i < a.length; i++) a[i].removeAttribute('aria-current');
      var t = wrap.querySelectorAll(sel + ' [data-nav="' + pg.nav + '"]'); for (var j = 0; j < t.length; j++) t[j].setAttribute('aria-current', 'page');
    };
    mark('.sidebar'); mark('.bottomnav');
    var skip = b.querySelector('a.skip'); b.insertBefore(wrap, skip ? skip.nextSibling : b.firstChild);
    b.classList.add('has-early');
    NXHL.place(wrap.querySelector('.sidebar'), 'early');
  } catch (e) { /* no storage or a damaged copy: the page draws its shell the normal way */ }
})();
