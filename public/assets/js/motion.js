/* NEXUS — motion.
   Every page opens with one entrance: the whole page rises 12 px and fades in over half a second on a smoothstep curve (app.css, "Page entrance").
   The sidebar and top bar never move with it. This file only says when the page is ready to start it, and keeps a few moments that answer
   something the person did (a number counting up, the burst when the score crosses a milestone). Nothing loops.
   Only transform and opacity move, so it stays on the graphics card and never causes layout work. Reduced-motion users get none of it. */
(function () {
  var NX = window.NX, M = (NX.motion = {});
  var seen = (typeof WeakSet === 'function') ? new WeakSet() : { add: function () {}, has: function () { return false; } };

  function shown(el) { return !el.hidden && el.offsetParent !== null && !el.closest('[hidden], dialog'); }

  /* the big numbers on tiles count up on the first page of a visit. Tiles a page animates itself (data-n) are left alone. */
  M.counts = function (root) {
    try {
      root = root || document.getElementById('view'); if (!root || NX.reducedMotion()) return;
      root.querySelectorAll('.stat .v.tnum').forEach(function (el) {
        if (seen.has(el)) return; var t = el.textContent.trim();
        if (el.hasAttribute('data-n')) { seen.add(el); return; }
        if (/^\d{1,6}$/.test(t) && +t > 0 && shown(el)) { seen.add(el); count(el, +t, 900); }
      });
    } catch (e) { /* decoration only */ }
  };

  /* A count-up that gives way: if anything else writes to the number while it runs (a live update, another animation),
     it stops at once and leaves that value alone, so it can never finish on an old figure. */
  function count(el, to, dur) {
    var last = '0', t0 = performance.now();
    el.textContent = last;
    (function step(t) {
      if (!el.isConnected || el.textContent !== last) return;
      var p = Math.min(1, (t - t0) / dur);
      last = String(Math.round(to * (1 - Math.pow(1 - p, 3))));
      el.textContent = last;
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }

  /* a small burst around something that just got better (the score ring crossing a milestone) */
  M.celebrate = function (host) {
    try {
      if (!host || NX.reducedMotion()) return;
      var old = host.querySelector('.mo-burst'); if (old) old.remove();
      var b = document.createElement('span'), C = ['var(--brand)', 'var(--ai)', 'var(--ok)', 'var(--signal)'];
      b.className = 'mo-burst'; b.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < 14; i++) {
        var s = document.createElement('i');
        s.style.setProperty('--a', (i * 360 / 14 + (i % 2 ? 7 : -7)).toFixed(1) + 'deg'); s.style.setProperty('--r', (98 + (i % 3) * 15) + 'px'); s.style.setProperty('--c', C[i % 4]);
        b.appendChild(s);
      }
      host.appendChild(b); setTimeout(function () { if (b.parentNode) b.remove(); }, 1300);
    } catch (e) { /* decoration only */ }
  };

  /* signed-in pages start at opacity 0 until every script has run; this fires in the same task that shows them, so the first paint is the first frame of the entrance */
  var started = false;
  function start() {
    if (started) return; started = true;
    document.body.classList.add('pg-ready');
    if (!NX.calm) M.counts();
  }
  if (NX.ready) start(); else document.addEventListener('nx:booted', start, { once: true });
  setTimeout(start, 1800); /* whatever happens, nothing stays hidden */
})();
