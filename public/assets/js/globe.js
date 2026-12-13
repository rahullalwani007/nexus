/* NEXUS — the dotted globe.
   One small canvas renderer used wherever NEXUS shows "where": the Locate card in the Emergency Hub, the Locate panel a trusted contact sees
   during an emergency, and (later) the public landing page. No libraries: the continents are dots (globe-dots.js), the sphere is drawn once
   into an offscreen layer, and each frame only rotates and paints the dots.

   var g = NX.globe(canvas, { lat: 12.97, lng: 77.59, trail: [{ lat, lng }, …], label: 'Map of the world, centred on Bengaluru' });
   g.focus(lat, lng)     turn smoothly to a place and put the beacon there   (g.focus(lat, lng, { instant: true }) jumps)
   g.setTrail(points)    newest first; the first is the beacon, the rest are a fading trail joined by arcs
   g.destroy()           stop painting and let go of every listener

   Motion rules: about 30 frames a second while only the beacon pulses, 60 while turning; nothing at all when the canvas is off screen or the
   tab is hidden; with "reduce motion" on, one still picture and no pulse. */
(function () {
  var NX = (window.NX = window.NX || {}), RAD = Math.PI / 180, TAU = Math.PI * 2;
  var raw = NX.globeDots || { land: [], ocean: [] };
  function pack(flat) {
    var n = flat.length >> 1, o = { n: n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n) };
    for (var i = 0; i < n; i++) {
      var lo = flat[2 * i] / 10 * RAD, la = flat[2 * i + 1] / 10 * RAD, c = Math.cos(la);
      o.x[i] = c * Math.cos(lo); o.y[i] = c * Math.sin(lo); o.z[i] = Math.sin(la);
    }
    return o;
  }
  var LAND = pack(raw.land), OCEAN = pack(raw.ocean);
  var LV = (function () { var v = [0.6, -0.52, 0.6], n = Math.hypot(v[0], v[1], v[2]); return [v[0] / n, v[1] / n, v[2] / n]; })();
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function eio(v) { return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; }
  function vec(lng, lat) { var a = lng * RAD, b = lat * RAD, c = Math.cos(b); return [c * Math.cos(a), c * Math.sin(a), Math.sin(b)]; }
  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }
  function reduced() { return NX.reducedMotion ? NX.reducedMotion() : (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }

  NX.globe = function (canvas, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d'), dpr = 1, W = 0, H = 0, R = 0, cx = 0, cy = 0, base = null, baseKey = '';
    var l0 = opts.lng != null ? opts.lng : 78, p0 = opts.lat != null ? opts.lat : 18; /* the point facing us, in degrees */
    var anim = null, trail = [], raf = 0, last = 0, alive = true, visible = true, spin = opts.spin || 0, amber = '#ffb02e', t0 = performance.now(), pulseAt = t0;
    if (opts.label) { canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', opts.label); }
    function readAmber() { try { var v = getComputedStyle(document.documentElement).getPropertyValue('--warm').trim(); if (v) amber = v; } catch (e) { /* keep the default */ } }

    /* the sphere itself — glow, body, rim — never changes while the size and theme stay, so it is painted once */
    function paintBase() {
      var light = isLight(), key = W + 'x' + H + (light ? 'l' : 'd');
      if (base && baseKey === key) return; baseKey = key;
      base = document.createElement('canvas'); base.width = W; base.height = H;
      var x = base.getContext('2d'), g;
      x.scale(dpr, dpr); var w = W / dpr, h = H / dpr;
      g = x.createRadialGradient(w / 2, h / 2, R * 0.92, w / 2, h / 2, R * 1.38);
      g.addColorStop(0, light ? 'rgba(0,0,0,.10)' : 'rgba(255,255,255,.14)'); g.addColorStop(0.2, light ? 'rgba(0,0,0,.03)' : 'rgba(255,255,255,.045)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.beginPath(); x.arc(w / 2, h / 2, R * 1.38, 0, TAU); x.fill();
      g = x.createRadialGradient(w / 2 - R * 0.42, h / 2 - R * 0.46, R * 0.05, w / 2 - R * 0.1, h / 2 - R * 0.1, R * 1.08);
      if (light) { g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(240,240,242,1)'); g.addColorStop(1, 'rgba(214,214,218,1)'); }
      else { g.addColorStop(0, 'rgba(78,78,82,.62)'); g.addColorStop(0.35, 'rgba(24,24,26,.86)'); g.addColorStop(0.75, 'rgba(5,5,6,.97)'); g.addColorStop(1, 'rgba(0,0,0,1)'); }
      x.fillStyle = g; x.beginPath(); x.arc(w / 2, h / 2, R, 0, TAU); x.fill();
      g = x.createLinearGradient(w / 2 - R, h / 2 - R, w / 2 + R, h / 2 + R);
      g.addColorStop(0, light ? 'rgba(0,0,0,.45)' : 'rgba(255,255,255,.9)'); g.addColorStop(0.45, light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.2)'); g.addColorStop(1, light ? 'rgba(0,0,0,.06)' : 'rgba(255,255,255,.05)');
      x.strokeStyle = g; x.lineWidth = 1.5; x.beginPath(); x.arc(w / 2, h / 2, R, 0, TAU); x.stroke();
    }
    function size() {
      var r = canvas.getBoundingClientRect(), w = Math.max(60, Math.round(r.width)), h = Math.max(60, Math.round(r.height || r.width));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); W = canvas.width; H = canvas.height;
      cx = w / 2; cy = h / 2; R = Math.min(w, h) / 2 * 0.8; baseKey = ''; paintBase(); draw(performance.now());
    }

    /* a point on the sphere as a screen position, or null when it is on the far side */
    function project(v, lift) {
      var c1 = Math.cos(l0 * RAD), s1 = Math.sin(l0 * RAD), cp = Math.cos(p0 * RAD), sp = Math.sin(p0 * RAD);
      var X = v[0] * c1 + v[1] * s1, Y = -v[0] * s1 + v[1] * c1, Z = v[2], a = X * cp + Z * sp, b = Y, c = -X * sp + Z * cp, k = 1 + (lift || 0);
      var sx = b * k, sy = c * k; if (a < 0 && Math.hypot(sx, sy) < 1) return null;
      return [cx + R * sx, cy - R * sy];
    }
    function dots(set, isLand) {
      var c1 = Math.cos(l0 * RAD), s1 = Math.sin(l0 * RAD), cp = Math.cos(p0 * RAD), sp = Math.sin(p0 * RAD), rb = R / 300 * 1.05, light = isLight();
      var buckets = [[], [], [], [], [], []], faint = [];
      for (var i = 0; i < set.n; i++) {
        var x = set.x[i], y = set.y[i], z = set.z[i], X = x * c1 + y * s1, Y = -x * s1 + y * c1, vis = X * cp + z * sp;
        var sx = cx + R * Y, sy = cy - R * (-X * sp + z * cp);
        if (vis < 0) { if (isLand && vis > -0.35) faint.push(sx, sy); continue; }
        var lam = Math.max(0, vis * LV[0] + Y * LV[1] + (-X * sp + z * cp) * LV[2]), f = Math.pow(vis, 0.6), a = isLand ? 0.2 + 0.8 * (0.32 * f + 0.68 * lam) : 0.012 + 0.06 * lam;
        var bi = Math.min(5, Math.floor(a / (isLand ? 1 : 0.075) * 6)); buckets[bi].push(sx, sy, rb * (isLand ? 0.6 + 0.6 * vis : 0.45 + 0.3 * vis));
      }
      var col = light ? '20,20,24' : '236,236,240';
      for (var b = 0; b < 6; b++) {
        var arr = buckets[b]; if (!arr.length) continue;
        var alpha = isLand ? (b + 0.5) / 6 : (b + 0.5) / 6 * 0.075;
        ctx.fillStyle = 'rgba(' + col + ',' + alpha.toFixed(3) + ')'; ctx.beginPath();
        for (var j = 0; j < arr.length; j += 3) { ctx.moveTo(arr[j] + arr[j + 2], arr[j + 1]); ctx.arc(arr[j], arr[j + 1], arr[j + 2], 0, TAU); }
        ctx.fill();
      }
      if (faint.length) { ctx.fillStyle = 'rgba(' + col + ',.045)'; ctx.beginPath(); for (var k = 0; k < faint.length; k += 2) { ctx.moveTo(faint[k] + rb * 0.8, faint[k + 1]); ctx.arc(faint[k], faint[k + 1], rb * 0.8, 0, TAU); } ctx.fill(); }
    }
    function graticule() {
      var light = isLight(); ctx.lineWidth = 1; ctx.strokeStyle = light ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.06)';
      function line(pts) { ctx.beginPath(); var on = false; for (var i = 0; i < pts.length; i++) { var p = project(pts[i]); if (p) { on ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); on = true; } else on = false; } ctx.stroke(); }
      var la, lo, pts, i;
      for (la = -60; la <= 60; la += 30) { pts = []; for (lo = -180; lo <= 180; lo += 5) pts.push(vec(lo, la)); line(pts); }
      for (lo = -180; lo < 180; lo += 30) { pts = []; for (i = -90; i <= 90; i += 5) pts.push(vec(lo, i)); line(pts); }
    }
    /* the places, newest first: arcs between them (lifted off the surface a little, like the landing page's), a ring for each, the beacon on the newest */
    function marks(now) {
      if (!trail.length) return;
      var i, p, v, A, B, w, s, N, rr, q, pts, ph = reduced() ? 0.35 : ((now - pulseAt) % 2200) / 2200;
      for (i = trail.length - 1; i >= 1; i--) {
        A = trail[i].v; B = trail[i - 1].v; w = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1)); if (w < 0.002) continue;
        N = Math.max(8, Math.ceil(w / 0.06)); pts = []; var h = 0.04 + 0.16 * (w / Math.PI);
        for (s = 0; s <= N; s++) { var u = s / N, a = Math.sin((1 - u) * w) / Math.sin(w), b = Math.sin(u * w) / Math.sin(w); v = [a * A[0] + b * B[0], a * A[1] + b * B[1], a * A[2] + b * B[2]]; pts.push(project(v, h * Math.sin(Math.PI * u))); }
        ctx.strokeStyle = amber; ctx.globalAlpha = Math.max(0.12, 0.5 - (i - 1) * 0.06); ctx.lineWidth = 1.2; ctx.beginPath(); var on = false;
        for (s = 0; s < pts.length; s++) { q = pts[s]; if (q) { on ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); on = true; } else on = false; } ctx.stroke(); ctx.globalAlpha = 1;
      }
      for (i = trail.length - 1; i >= 1; i--) { p = project(trail[i].v); if (!p) continue; ctx.globalAlpha = Math.max(0.25, 0.8 - i * 0.07); ctx.strokeStyle = amber; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
      p = project(trail[0].v); if (!p) return;
      var rg = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 26); rg.addColorStop(0, amber); rg.addColorStop(1, 'rgba(255,176,46,0)');
      ctx.globalAlpha = 0.28; ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(p[0], p[1], 26, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1 - ph; ctx.strokeStyle = amber; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(p[0], p[1], 5 + ph * 24, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = amber; ctx.beginPath(); ctx.arc(p[0], p[1], 4.2, 0, TAU); ctx.fill();
      ctx.strokeStyle = isLight() ? 'rgba(255,255,255,.9)' : 'rgba(0,0,0,.7)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(p[0], p[1], 4.2, 0, TAU); ctx.stroke();
    }
    function draw(now) {
      if (!W) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W / dpr, H / dpr); paintBase();
      ctx.drawImage(base, 0, 0, W / dpr, H / dpr);
      graticule(); dots(OCEAN, false); dots(LAND, true); marks(now);
    }

    /* turning to a place: the short way round, eased, a little longer for a longer trip */
    function focus(lat, lng, o) {
      o = o || {}; lat = clamp(+lat, -85, 85); lng = +lng;
      var dl = ((lng - l0 + 540) % 360) - 180, to = { l: l0 + dl, p: lat }, dist = Math.hypot(dl, lat - p0);
      if (o.instant || reduced() || dist < 0.05) { l0 = to.l; p0 = to.p; anim = null; draw(performance.now()); return; }
      anim = { from: { l: l0, p: p0 }, to: to, t: performance.now(), dur: clamp(900 + dist * 11, 900, 2400) }; wake();
    }
    function setTrail(list) {
      trail = (list || []).filter(function (x) { return x && isFinite(x.lat) && isFinite(x.lng); }).map(function (x) { return { lat: +x.lat, lng: +x.lng, v: vec(+x.lng, +x.lat) }; });
      if (!alive) return; draw(performance.now()); wake();
    }
    function wake() { if (!alive || raf || !visible || document.hidden || (reduced() && !anim)) return; last = 0; raf = requestAnimationFrame(frame); }
    function frame(now) {
      raf = 0; if (!alive || !visible || document.hidden) return;
      var moving = !!anim || spin;
      if (!moving && now - last < 33) { raf = requestAnimationFrame(frame); return; }
      var dt = last ? Math.min(64, now - last) : 16; last = now;
      if (anim) { var u = clamp((now - anim.t) / anim.dur, 0, 1), e = eio(u); l0 = anim.from.l + (anim.to.l - anim.from.l) * e; p0 = anim.from.p + (anim.to.p - anim.from.p) * e; if (u >= 1) anim = null; }
      else if (spin) l0 += spin * dt / 1000;
      draw(now);
      if (reduced() && !anim) return; /* a still picture: nothing more to paint until something changes */
      raf = requestAnimationFrame(frame);
    }

    var ro = window.ResizeObserver ? new ResizeObserver(function () { size(); }) : null; if (ro) ro.observe(canvas); else window.addEventListener('resize', size);
    var io = window.IntersectionObserver ? new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) wake(); }, { rootMargin: '80px' }) : null; if (io) io.observe(canvas);
    var mo = new MutationObserver(function () { readAmber(); baseKey = ''; draw(performance.now()); }); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    function vis() { if (!document.hidden) wake(); } document.addEventListener('visibilitychange', vis);
    readAmber(); if (opts.trail) trail = opts.trail.map(function (x) { return { lat: +x.lat, lng: +x.lng, v: vec(+x.lng, +x.lat) }; });
    size(); wake();
    return {
      focus: focus, setTrail: setTrail, render: function () { draw(performance.now()); },
      get busy() { return !!anim; },
      destroy: function () { alive = false; if (raf) cancelAnimationFrame(raf); raf = 0; if (ro) ro.disconnect(); else window.removeEventListener('resize', size); if (io) io.disconnect(); mo.disconnect(); document.removeEventListener('visibilitychange', vis); }
    };
  };
})();
