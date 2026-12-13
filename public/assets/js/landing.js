/* NEXUS — the landing page.
   One canvas behind the page draws the dotted globe (hero) and the globe at the foot of the page. Everything else is ordinary HTML that this file
   moves as you scroll: the one sentence lights up word by word, each of the eight scenes is pinned while its picture plays, the numbers count up.

   Motion rules: the opening plays once (about nine seconds, and not at all when the page is opened already scrolled down or with "reduce motion");
   after that the page only paints when you scroll, resize, or while the footer globe is on screen (30 frames a second). The canvas resolution drops
   by itself if a frame takes too long.

   The page is laid out for 1440 × 900. --u scales the hero and --sk scales each scene's picture for other windows; narrow windows get a stacked layout. */
(function () {
  'use strict';
  var NX = window.NX || {}, DOTS = NX.globeDots || { land: [], ocean: [] };
  var rad = Math.PI / 180;
  var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var cfg = (NX.boot && NX.boot.config) || {}, me = NX.boot && NX.boot.user;
  var HOMES = { owner: '/app/dashboard.html', contact: '/app/shared.html', admin: '/app/admin.html' };

  var cl = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var ss = function (a, b, v) { v = cl((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  var eio = function (v) { return v < .5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; };
  var eo3 = function (v) { return 1 - Math.pow(1 - v, 3); }, eo4 = function (v) { return 1 - Math.pow(1 - v, 4); }, eo5 = function (v) { return 1 - Math.pow(1 - v, 5); };
  var lerp = function (a, b, v) { return a + (b - a) * v; };
  var $ = function (id) { return document.getElementById(id); };
  var hh = function (html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  var add = function (p, html, st) { var e = hh(html); if (st) e.style.cssText += st; p.appendChild(e); return e; };
  var T = function (e, o, tx, ty, s) { e.style.opacity = o; e.style.transform = 'translate(' + (tx || 0) + 'px,' + (ty || 0) + 'px)' + (s != null ? ' scale(' + s + ')' : ''); };
  var ty = function (s, u) { return s.slice(0, Math.floor(s.length * cl(u, 0, 1))); };

  /* ---------- who is looking: the buttons say what will really happen ---------- */
  (function adapt() {
    var demo = !!cfg.demo, home = me ? (HOMES[me.role] || '/app/dashboard.html') : '';
    var nMain = $('n-main'), nIn = $('n-in'), hMain = $('h-main'), cMain = $('c-main'), cReg = $('c-reg'), fIn = $('f-in'), note = $('f-note'), cp = $('ctap');
    function setA(a, label, href) { a.textContent = label; a.setAttribute('href', href); }
    if (me) {
      setA(nMain, 'Open my workspace', home); nIn.remove(); setA(hMain, 'Open my workspace', home); setA(cMain, 'Open my workspace', home); cReg.remove(); fIn.remove();
      cp.textContent = 'You are signed in as ' + me.name + '.'; note.textContent = demo ? 'Demo with sample data. Nothing here is real.' : 'Your records are encrypted and private to your account.';
    } else if (!demo) {
      setA(nMain, 'Create your vault', '/register.html'); setA(hMain, 'Create your vault', '/register.html'); setA(cMain, 'Create your vault', '/register.html'); setA(cReg, 'Sign in', '/login.html');
      cp.textContent = 'It takes about two minutes. Your records are encrypted and private to you.'; note.textContent = 'Your records are encrypted and private to your account.';
    }
    var ask = $('ask-p'); if (ask && !/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')) ask.textContent = ask.textContent.replace('⌘K', 'Ctrl+K');
  })();

  /* ---------- the canvas ---------- */
  var q = new URLSearchParams(location.search);
  var c = $('c'), x = c.getContext('2d');
  var DPR = Math.min(+q.get('dpr') || window.devicePixelRatio || 1, 2), W = 0, H = 0, SH = 0, U = 1, narrow = false, dust = [];
  var hash = function (a, b) { var h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return h - Math.floor(h); };
  var vec = function (lo, la) { var a = lo * rad, b = la * rad; return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]; };
  function pack(flat, isOcean) { var out = []; for (var i = 0; i + 1 < flat.length; i += 2) { var lo = flat[i] / 10, la = flat[i + 1] / 10; out.push({ v: vec(lo, la), lat: la, j: isOcean ? hash(la, lo) : hash(lo, la) }); } return out; }
  var land = pack(DOTS.land, false), ocean = pack(DOTS.ocean, true);
  var HOME = [78.4, 17.4], home = vec(HOME[0], HOME[1]);
  var ARCS = [{ to: [-0.1, 51.5], at: 2.5, d: 1.7, name: 'Karthik Rao' }, { to: [103.8, 1.35], at: 2.8, d: 1.5, name: 'Meera Rao' }, { to: [55.3, 25.2], at: 3.1, d: 1.2, name: 'Dr. Sunita Iyer' }, { to: [-74, 40.7], at: 3.35, d: 2.0, name: 'Adv. Ramesh Nair' }, { to: [139.7, 35.7], at: 3.0, d: 1.7 }, { to: [-46.6, -23.5], at: 3.5, d: 1.9 }, { to: [36.8, -1.3], at: 3.2, d: 1.4 }, { to: [151.2, -33.9], at: 3.6, d: 1.7 }, { to: [8.7, 50.1], at: 3.4, d: 1.5 }, { to: [-122.4, 37.8], at: 3.7, d: 2.1 }];
  var tagsEl = $('tags');
  ARCS.forEach(function (a) {
    if (a.name) { var e = document.createElement('div'); e.className = 'tag'; e.innerHTML = '<i></i>' + a.name; tagsEl.appendChild(e); a.el = e; }
    a.v = vec(a.to[0], a.to[1]); var dot = home[0] * a.v[0] + home[1] * a.v[1] + home[2] * a.v[2], w = Math.acos(cl(dot, -1, 1)); a.w = w; a.h = .05 + .2 * (w / Math.PI);
  });
  function rot(v, l0, p0) { var c1 = Math.cos(l0 * rad), s1 = Math.sin(l0 * rad); var X = v[0] * c1 + v[1] * s1, Y = -v[0] * s1 + v[1] * c1, Z = v[2]; var cp = Math.cos(p0 * rad), sp = Math.sin(p0 * rad); return [X * cp + Z * sp, Y, -X * sp + Z * cp]; }
  function slerp(A, B, w, s) { var a = Math.sin((1 - s) * w) / Math.sin(w), b = Math.sin(s * w) / Math.sin(w); return [a * A[0] + b * B[0], a * A[1] + b * B[1], a * A[2] + b * B[2]]; }
  var LV0 = [.6, -.52, .6], LN = Math.hypot(LV0[0], LV0[1], LV0[2]), LV = LV0.map(function (v) { return v / LN; });

  /* dots are drawn in batches: one small filled square per dot (the same area as the disc it stands for), grouped by colour so the
     paint state changes a few dozen times a frame, not thousands. Kind 0 ocean, 1 the far side, 2 land, 3 dust. */
  var BK = [], BU = [], thin = 0, thinK = 0; /* thin: on a slow screen every second faint ocean dot fades out (they only hint at the sphere); thinK is how far that fade has gone, 0 to 1, so nothing pops */
  function put(key, X, Y, s) { var a = BK[key]; if (!a) a = BK[key] = []; if (!a.length) BU.push(key); a.push(X - s * .5, Y - s * .5, s); }
  function flush() {
    for (var i = 0; i < BU.length; i++) {
      var key = BU[i], kind = key >> 12, vi = (key >> 6) & 63, ai = key & 63, a = BK[key], v;
      if (kind === 2) { v = 170 + vi * 28 | 0; x.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + ai * .05 + ')'; }
      else if (kind === 3) x.fillStyle = 'rgba(255,255,255,' + ai * .02 + ')';
      else x.fillStyle = 'rgba(255,255,255,' + ai * .005 + ')';
      for (var j = 0; j < a.length; j += 3) x.fillRect(a[j], a[j + 1], a[j + 2], a[j + 2]);
      a.length = 0;
    }
    BU.length = 0;
  }
  var SQ = Math.sqrt(Math.PI); /* side of the square that covers the same area as a disc of radius 1 */

  /* black glass sphere, continents in white dots */
  function globe(cx, cy, R, l0, p0, rev, o) {
    o = o || {}; var g;
    g = x.createRadialGradient(cx, cy, R * .92, cx, cy, R * 1.42); g.addColorStop(0, 'rgba(255,255,255,' + .17 * rev + ')'); g.addColorStop(.18, 'rgba(255,255,255,' + .05 * rev + ')'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, R * 1.42, 0, 7); x.fill();
    g = x.createRadialGradient(cx - R * .42, cy - R * .46, R * .05, cx - R * .1, cy - R * .1, R * 1.08); g.addColorStop(0, 'rgba(78,78,82,' + .62 * rev + ')'); g.addColorStop(.35, 'rgba(24,24,26,' + .86 * rev + ')'); g.addColorStop(.75, 'rgba(5,5,6,' + .97 * rev + ')'); g.addColorStop(1, 'rgba(0,0,0,' + rev + ')'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fill();
    g = x.createLinearGradient(cx - R, cy - R, cx + R, cy + R); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.45, 'rgba(255,255,255,.2)'); g.addColorStop(1, 'rgba(255,255,255,.05)');
    x.save(); x.strokeStyle = g; x.beginPath(); x.arc(cx, cy, R, -Math.PI * .9, -Math.PI * .9 + Math.PI * 2 * (o.rim == null ? 1 : o.rim)); x.globalAlpha *= .035; x.lineWidth = 30; x.stroke(); x.globalAlpha *= 1.4; x.lineWidth = 14; x.stroke(); x.restore();
    x.save(); x.strokeStyle = g; x.lineWidth = 1.7; x.beginPath(); x.arc(cx, cy, R, -Math.PI * .9, -Math.PI * .9 + Math.PI * 2 * (o.rim == null ? 1 : o.rim)); x.stroke(); x.restore();
    x.lineWidth = 1; x.strokeStyle = 'rgba(255,255,255,' + .06 * rev + ')';
    var la, lo, on, p, X, Y;
    x.beginPath();
    for (la = -60; la <= 60; la += 30) { on = false; for (lo = -180; lo <= 180; lo += 4) { p = rot(vec(lo, la), l0, p0); if (p[0] > 0) { X = cx + R * p[1]; Y = cy - R * p[2]; on ? x.lineTo(X, Y) : x.moveTo(X, Y); on = true; } else on = false; } }
    for (lo = -180; lo < 180; lo += 30) { on = false; for (la = -90; la <= 90; la += 4) { p = rot(vec(lo, la), l0, p0); if (p[0] > 0) { X = cx + R * p[1]; Y = cy - R * p[2]; on ? x.lineTo(X, Y) : x.moveTo(X, Y); on = true; } else on = false; } }
    x.stroke();
    var rb = R / 300 * 1.05, lx = -12, hx = W + 12, ly = -12, hy = H + 12;
    /* the turn of the globe is worked out once per frame, not once per dot (thousands of dots, four sines and cosines each, and a new list each) */
    var rc = Math.cos(l0 * rad), rs = Math.sin(l0 * rad), rcp = Math.cos(p0 * rad), rsp = Math.sin(p0 * rad);
    function set(arr, isLand) {
      for (var i = 0; i < arr.length; i++) {
        var fade = (!isLand && thinK && (i & 1)) ? 1 - thinK : 1; if (fade < .02) continue;
        var d = arr[i], dv = d.v, tx = dv[0] * rc + dv[1] * rs, ty = -dv[0] * rs + dv[1] * rc, vis = tx * rcp + dv[2] * rsp, ry = ty, rz = -tx * rsp + dv[2] * rcp, px = cx + R * ry, py = cy - R * rz;
        if (px < lx || px > hx || py < ly || py > hy) continue; /* off the page: nothing to draw */
        var sw = cl((rev * 1.55 - (1 - (d.lat + 90) / 180) * 1.0 - d.j * .18) / .3, 0, 1); if (sw <= 0) continue;
        if (vis < 0) { if (isLand) { var a0 = .06 * sw * (1 + vis); if (a0 > .01) put(4096 + Math.round(a0 / .005), px, py, rb * .8 * SQ); } continue; }
        var f = Math.pow(vis, .6), lam = Math.max(0, vis * LV[0] + ry * LV[1] + rz * LV[2]);
        if (isLand) { var a = (.2 + .8 * (.32 * f + .68 * lam)) * sw; put(8192 + Math.min(3, Math.round((lam) * 3)) * 64 + Math.round(a / .05), px, py, rb * (.6 + .6 * vis) * SQ); }
        else put(Math.round((.012 + .06 * lam) * sw * fade / .005), px, py, rb * (.45 + .3 * vis) * SQ);
      }
    }
    set(ocean, false); set(land, true); flush();
  }

  /* ---------- the words and the pictures ---------- */
  var lns = [].slice.call(document.querySelectorAll('#hero .ln span'));
  var mp = $('mp'), MANI = mp.textContent.trim().split(/\s+/); mp.textContent = '';
  MANI.forEach(function (w) { var s = document.createElement('span'); s.textContent = w + ' '; mp.appendChild(s); });
  var mw = [].slice.call(mp.children);

  var SC = [];
  function scene(id, build, upd) { var sec = $('sc-' + id), st = sec.querySelector('.stage'), tx = sec.querySelector('.tx'), ax = sec.querySelector('.aux'); var o = build(st, ax) || {}; SC.push({ sec: sec, st: st, tx: tx, o: o, upd: upd, last: -1 }); }

  /* 1 vault */
  scene('vault', function (st, ax) {
    var o = {}; o.doc = add(st, '<div class="doc" style="left:0;top:36px"><div class="dh"><b>PASSPORT</b><span>Type P</span></div><div class="ph"></div></div>');
    o.bars = []; [[104, 76, 150], [104, 98, 120], [104, 120, 138], [104, 142, 90], [26, 206, 248], [26, 228, 200], [26, 250, 226], [26, 272, 170], [26, 310, 248], [26, 332, 140], [26, 354, 210]].forEach(function (b) { var e = add(o.doc, '<div class="bar" style="left:' + b[0] + 'px;top:' + b[1] + 'px;width:' + b[2] + 'px"></div>'); e._y = b[1] + 36; o.bars.push(e); });
    o.scan = add(o.doc, '<div class="scan"></div>');
    var F = [['Type', 'Passport'], ['Holder', 'Ananya Rao'], ['Expires', '12 Jan 2027']]; o.fl = []; o.cn = [];
    F.forEach(function (f, i) { o.cn.push(add(st, '<div class="cn" style="left:300px;top:' + (98 + i * 78) + 'px"></div>')); o.fl.push(add(st, '<div class="fld" style="left:352px;top:' + (70 + i * 78) + 'px"><small>' + f[0] + '</small><b>' + f[1] + '</b></div>')); });
    o.cats = add(st, '<div class="cats" style="left:0;top:492px"></div>'); o.cp = ['Identity', 'Financial', 'Medical', 'Legal', 'Insurance', 'Travel'].map(function (n) { return add(o.cats, '<span class="chip">' + n + '</span>'); });
    o.filed = add(st, '<div class="filed" style="left:0;top:548px"><i></i>Filed under Identity</div>');
    o.lk = add(st, '<div class="lk" style="left:336px;top:322px"><i class="av">AR</i><div><b>Linked to Ananya Rao</b><span>Expires 12 Jan 2027 · <em>41 days left</em></span></div></div>');
    o.vl = add(st, '<div style="left:352px;top:236px;width:1px;height:86px;background:rgba(255,255,255,.4);transform-origin:top"></div>');
    o.steps = [].slice.call(ax.querySelectorAll('li'));
    return o;
  }, function (o, p) {
    var u1 = ss(.0, .1, p); T(o.doc, u1, 0, (1 - u1) * 28);
    var sc = cl((p - .18) / .22, 0, 1), sy = sc * 398; o.scan.style.top = sy + 'px'; o.scan.style.opacity = (sc > 0 && sc < 1) ? 1 : 0; o.bars.forEach(function (b) { b.style.background = (b._y < sy + 36 && sc > 0) ? '#1c1c1c' : '#cfcfcf'; });
    var ci = ss(.42, .5, p); o.cp.forEach(function (e, i) { e.classList.toggle('on', i === 0 && p > .5); e.style.opacity = .45 + .55 * ci; if (i > 0 && p > .5) e.style.opacity = .3; });
    o.filed.style.opacity = ss(.54, .6, p);
    o.fl.forEach(function (e, i) { var u = ss(.6 + i * .045, .66 + i * .045, p); T(e, u, (1 - u) * -14, 0); o.cn[i].style.opacity = u; o.cn[i].style.transform = 'scaleX(' + u + ')'; });
    var lu = ss(.8, .88, p); T(o.lk, lu, 0, (1 - lu) * 14); o.vl.style.opacity = lu; o.vl.style.transform = 'scaleY(' + ss(.78, .86, p) + ')';
    var idx = p < .18 ? 0 : p < .4 ? 1 : p < .6 ? 2 : p < .78 ? 3 : 4; o.steps.forEach(function (e, i) { e.classList.toggle('on', i <= idx); });
  });

  /* 2 atlas */
  var AN = [['You', 320, 300, 'you'], ['Passport', 150, 130], ['Health policy', 470, 105], ['Property deed', 580, 235], ['Bank account', 60, 285], ['UPI', 120, 430], ['Cloud backup', 270, 515], ['Phone', 460, 420, 'ph'], ['Laptop', 585, 505], ['Karthik Rao', 310, 50], ['Dr. Iyer', 590, 350], ['SIM', 385, 490], ['Passport expiry', 40, 170], ['Policy renewal', 400, 205], ['Authenticator', 210, 360]];
  var AE = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 7], [0, 9], [0, 10], [1, 12], [2, 13], [0, 13], [2, 3], [4, 5], [0, 14], [7, 8], [7, 4], [7, 5], [7, 6], [7, 11], [7, 14], [3, 10]];
  var DEP = [4, 5, 6, 11, 14];
  scene('atlas', function (st) {
    var o = {}, NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('id', 'atl'); svg.setAttribute('viewBox', '0 0 640 640'); st.appendChild(svg);
    o.es = AE.map(function (e) { var a = AN[e[0]], b = AN[e[1]]; var l = document.createElementNS(NS, 'line'); l.setAttribute('x1', a[1]); l.setAttribute('y1', a[2]); l.setAttribute('x2', b[1]); l.setAttribute('y2', b[2]); l.setAttribute('stroke', '#fff'); l.setAttribute('stroke-width', '1'); var len = Math.hypot(a[1] - b[1], a[2] - b[2]); l.setAttribute('stroke-dasharray', len); l._len = len; l._e = e; svg.appendChild(l); return l; });
    o.ns = AN.map(function (n) { var g = document.createElementNS(NS, 'g'); g.innerHTML = (n[3] === 'you' ? '<circle cx="' + n[1] + '" cy="' + n[2] + '" r="17" fill="none" stroke="#ffb02e" stroke-width="1.5" opacity=".6"/><circle cx="' + n[1] + '" cy="' + n[2] + '" r="8" fill="#ffb02e"/>' : '<circle cx="' + n[1] + '" cy="' + n[2] + '" r="' + (n[3] === 'ph' ? 8 : 5.5) + '" fill="#fff"/>') + '<text x="' + n[1] + '" y="' + (n[2] + (n[3] === 'you' ? 36 : 24)) + '">' + n[0] + '</text>'; svg.appendChild(g); return g; });
    o.cnt = add(st, '<div class="cnt"><b>0</b><span>links in the sample vault</span></div>');
    o.chip = add(st, '<div class="chip on" style="left:420px;top:352px">Lost phone</div>');
    o.res = add(st, '<div class="focus" style="left:0;top:586px;width:100%"><b>5 things depend on this one phone</b><span style="color:var(--mut)">Bank account, UPI, cloud backup, SIM and authenticator. Each one lands on the checklist.</span></div>');
    return o;
  }, function (o, p) {
    var bp = cl((p - .02) / .5, 0, 1), nE = o.es.length;
    o.es.forEach(function (l, i) { var s = cl(bp * (nE + 4) - i, 0, 1), u = eo3(s); var dep = l._e.indexOf(7) >= 0 && l._e.some(function (k) { return DEP.indexOf(k) >= 0 || k === 0; }); var fa = ss(.6, .72, p); l.setAttribute('stroke-dashoffset', l._len * (1 - u)); l.setAttribute('stroke-opacity', (.28 * (1 - fa) + (dep ? 1 : .07) * fa) * (s > 0 ? 1 : 0)); l.setAttribute('stroke-width', dep && fa > .5 ? 2 : 1); });
    o.ns.forEach(function (g, i) { var u = cl(bp * (AN.length + 2) - i * .9, 0, 1), fa = ss(.6, .72, p), hot = i === 7 || DEP.indexOf(i) >= 0 || i === 0; g.setAttribute('opacity', (u * (hot ? 1 : 1 - .78 * fa)).toFixed(3)); });
    o.cnt.firstChild.textContent = Math.round(81 * eo3(cl((p - .02) / .5, 0, 1))); o.cnt.style.opacity = 1;
    var cu = ss(.55, .62, p); T(o.chip, cu, 0, (1 - cu) * 8); o.res.style.opacity = ss(.74, .82, p); o.res.style.transform = 'translateY(' + (1 - ss(.74, .82, p)) * 12 + 'px)';
  });

  /* 3 people */
  var PPL = [['KR', 'Karthik Rao', 'Family, full access', [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]], ['MR', 'Meera Rao', 'Family, summary only', [.5, 0, .5, 0, .5], [1, 0, 1, 0, 1]], ['SI', 'Dr. Sunita Iyer', 'Doctor, medical only', [0, 0, 1, 0, 0], [.5, 0, 1, 0, 1]], ['RN', 'Adv. Ramesh Nair', 'Lawyer, legal only', [0, 0, 0, 1, 0], [.5, .5, 0, 1, 0]]];
  scene('people', function (st) {
    var o = {}; o.seg = add(st, '<div class="seg" style="left:0;top:0"><i></i><span>A normal day</span><span>Emergency</span></div>'); o.knob = o.seg.querySelector('i');
    o.mx = add(st, '<div class="mx"></div>'); o.mx.appendChild(hh('<div class="mh"><span></span><span>Identity</span><span>Financial</span><span>Medical</span><span>Legal</span><span>Insurance</span></div>'));
    o.cells = []; o.rows = PPL.map(function (r) { var row = add(o.mx, '<div class="mr"><div class="who"><i class="av">' + r[0] + '</i><div><b>' + r[1] + '</b><span>' + r[2] + '</span></div></div></div>'); var cs = []; for (var k = 0; k < 5; k++) { var cell = add(row, '<div class="cell"><svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="11" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1.5"/><circle class="f" cx="17" cy="17" r="0" fill="#fff"/></svg></div>'); cs.push(cell.querySelector('.f')); } o.cells.push(cs); return row; });
    o.note = add(st, '<div style="left:0;top:560px;font-size:15px;display:flex;align-items:center;gap:12px"><span class="pd"></span><span><b>Emergency declared by Karthik Rao.</b> <span style="color:var(--mut)">Three people now see more.</span></span></div>');
    return o;
  }, function (o, p) {
    var m = ss(.46, .56, p); o.knob.style.transform = 'translateX(' + (m * 112) + 'px)'; o.knob.style.width = (112 + m * 14) + 'px';
    o.seg.children[1].style.color = m < .5 ? '#000' : 'rgba(255,255,255,.62)'; o.seg.children[2].style.color = m >= .5 ? '#000' : 'rgba(255,255,255,.62)';
    o.mx.style.opacity = ss(.04, .2, p);
    PPL.forEach(function (r, ri2) { r[3].forEach(function (v0, k) { var v1 = r[4][k]; var st2 = ss(.5 + ri2 * .04 + k * .015, .58 + ri2 * .04 + k * .015, p); var v = lerp(v0, v1, st2); var base = ss(.06 + ri2 * .04 + k * .012, .14 + ri2 * .04 + k * .012, p); o.cells[ri2][k].setAttribute('r', (v * 11 * base).toFixed(2)); o.cells[ri2][k].setAttribute('fill-opacity', (v >= 1 ? 1 : .85).toString()); }); });
    o.note.style.opacity = ss(.6, .68, p);
  });

  /* 4 emergency */
  var SCN = ['Lost phone', 'Stolen laptop', 'Missing documents', 'Travel emergency', 'Medical crisis'];
  var CKL = ['Tell the family circle', 'Share the medical file with Dr. Iyer', 'Find the health insurance policy', 'Pull the ID documents for admission', 'Locate the power of attorney'];
  scene('emergency', function (st) {
    var o = {}; o.w = add(st, '<div class="win emw"></div>');
    o.h1 = add(o.w, '<div style="left:28px;top:26px;font:600 20px \'Inter Display\';letter-spacing:-.02em">Declare an emergency</div>');
    o.h2 = add(o.w, '<div style="left:28px;top:26px;font:600 20px \'Inter Display\';letter-spacing:-.02em;display:flex;align-items:center;gap:12px;opacity:0"><span class="pd" id="pdE"></span>Emergency is active <span style="font:500 13px Inter;color:var(--mut);letter-spacing:0">Medical crisis</span></div>');
    o.ch = add(o.w, '<div style="left:28px;top:76px;width:560px;display:flex;flex-wrap:wrap;gap:8px"></div>'); o.chips = SCN.map(function (n) { return add(o.ch, '<span class="chip">' + n + '</span>'); });
    o.note = add(o.w, '<div style="left:28px;top:168px;width:560px;height:50px;border-radius:14px;box-shadow:0 0 0 1px var(--line) inset;padding:0 18px;display:flex;align-items:center;font-size:15px"><span id="nt"></span><i style="display:inline-block;width:1.5px;height:18px;background:#fff;margin-left:2px"></i></div>'); o.nt = o.note.querySelector('#nt');
    o.btn = add(o.w, '<span class="mock-btn" style="left:28px;top:236px">Declare emergency</span>');
    o.pg = add(o.w, '<div style="left:28px;top:246px;width:560px;font-size:13px;color:var(--mut);display:flex;justify-content:space-between"><span id="pgl">0 of 5 done</span><span>Live for everyone in the circle</span></div>');
    o.bar = add(o.w, '<div style="left:28px;top:274px;width:560px;height:3px;border-radius:2px;background:rgba(255,255,255,.12)"><i style="display:block;height:100%;width:0;background:#fff;border-radius:2px"></i></div>'); o.barf = o.bar.firstChild; o.pgl = o.pg.querySelector('#pgl');
    o.cks = CKL.map(function (t, i) { return add(o.w, '<div class="ck" style="left:28px;top:' + (300 + i * 46) + 'px;width:560px"><span class="bx"></span><span>' + t + '</span></div>'); });
    o.ap = add(o.w, '<div style="left:28px;top:528px;width:560px;height:48px;display:flex;align-items:center;gap:14px;font-size:14px"><i class="av" style="width:34px;height:34px">KR</i><span><b>Karthik Rao asks to open the medical file</b><br><span style="color:var(--mut);font-size:12.5px">Verified with a code sent to his email. <span id="cd">12:00</span> to answer.</span></span></div>'); o.cd = o.ap.querySelector('#cd');
    o.ab = add(o.ap, '<span class="mock-btn" style="margin-left:auto;height:36px;padding:0 16px;font-size:13px;position:static">Approve</span>'); o.pdE = o.h2.querySelector('#pdE');
    return o;
  }, function (o, p) {
    var u = ss(0, .1, p); T(o.w, u, 0, (1 - u) * 26);
    var si = p < .12 ? -1 : Math.min(4, Math.floor((p - .12) / .045)); o.chips.forEach(function (e, i) { e.classList.toggle('on', i === (si < 0 ? -1 : (p > .3 ? 4 : si))); });
    var full = 'Admitted to hospital tonight. Please open my medical file.'; o.nt.textContent = ty(full, (p - .3) / .12);
    var dc = ss(.44, .48, p); o.btn.style.transform = 'scale(' + (1 - .06 * (dc * (1 - ss(.48, .52, p)))) + ')';
    var act = ss(.48, .54, p); o.h1.style.opacity = 1 - act; o.h2.style.opacity = act;
    o.btn.style.opacity = 1 - act; o.pg.style.opacity = act; o.bar.style.opacity = act;
    o.chips.forEach(function (e, i) { e.style.opacity = i === 4 ? 1 : 1 - .6 * act; }); o.note.style.opacity = 1 - .55 * act; o.btn.style.display = act > .99 ? 'none' : 'inline-flex';
    var done = 0; o.cks.forEach(function (e, i) { var s = ss(.52 + i * .07, .57 + i * .07, p); T(e, act * (.35 + .65 * s), 0, 0); e.firstChild.classList.toggle('on', s > .6); if (s > .6) done++; });
    o.pgl.textContent = done + ' of 5 done'; o.barf.style.width = (done / 5 * 100) + '%';
    var au = ss(.82, .9, p); T(o.ap, au, 0, (1 - au) * 14); var sec = Math.round(720 - 720 * ss(.86, 1, p) * .06); o.cd.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    o.pdE.style.opacity = .6 + .4 * Math.sin(p * 60);
  });

  /* 5 check-in */
  scene('checkin', function (st) {
    var o = {}; o.ring = add(st, '<svg style="left:170px;top:0" width="300" height="300" viewBox="0 0 300 300" fill="none"><circle cx="150" cy="150" r="138" stroke="rgba(255,255,255,.12)" stroke-width="6"/><circle id="rp" cx="150" cy="150" r="138" stroke="#fff" stroke-width="6" stroke-linecap="round" transform="rotate(-90 150 150)"/></svg>'); o.rp = o.ring.querySelector('#rp'); o.C = 2 * Math.PI * 138; o.rp.setAttribute('stroke-dasharray', o.C);
    o.btn = add(st, '<div class="big" style="left:222px;top:52px;width:196px;height:196px">I am OK</div>');
    o.lab = add(st, '<div style="left:0;width:100%;top:318px;text-align:center;font:600 22px \'Inter Display\';letter-spacing:-.02em">Next check-in in 7 days</div>'); o.cl = o.lab;
    o.rows = [['Reminder to you', 'A nudge in the app and by email'], ['Your family and emergency contacts are told', 'They hear before anyone has to guess'], ['Emergency access opens', 'Only if you chose this']].map(function (r, i) { return add(st, '<div class="tl" style="left:70px;top:' + (398 + i * 70) + 'px;width:520px"><i></i><div><b>' + r[0] + '</b><span>' + r[1] + '</span></div></div>'); });
    return o;
  }, function (o, p) {
    var ref = ss(.06, .16, p), dep = ss(.22, .62, p), fill = lerp(.55, 1, ref) * (1 - dep * .97);
    o.rp.setAttribute('stroke-dashoffset', o.C * (1 - fill));
    var press = ss(.06, .09, p) * (1 - ss(.09, .13, p)); o.btn.style.transform = 'scale(' + (1 - .06 * press) + ')';
    var dl = Math.ceil(7 * (1 - dep)); o.cl.textContent = p < .2 ? 'Next check-in in 7 days' : (dep >= .99 ? 'Check-in overdue' : 'Next check-in in ' + Math.max(1, dl) + (dl === 1 ? ' day' : ' days'));
    var th = [.5, .64, .78]; o.rows.forEach(function (r, i) { var s = ss(th[i], th[i] + .06, p); r.style.opacity = .32 + .68 * s; var d = r.querySelector('i'); d.style.background = s > .5 ? '#fff' : 'transparent'; d.style.borderColor = s > .5 ? '#fff' : 'rgba(255,255,255,.4)'; });
    o.btn.style.opacity = 1 - .5 * dep;
  });

  /* 6 letters */
  scene('letters', function (st) {
    var o = {};
    o.flapB = add(st, '<div style="left:110px;top:160px;width:420px;height:150px;background:#161616;clip-path:polygon(0 0,100% 0,50% 100%);transform-origin:top;z-index:0"></div>');
    o.paper = add(st, '<div class="paper" style="left:140px;top:190px;width:360px;height:196px;z-index:1"><b>Karthik,</b>If you are reading this, I could not tell you myself. Everything you need is in the vault. Start with the folder called Home.</div>');
    o.body = add(st, '<div style="left:110px;top:160px;width:420px;height:240px;background:#0b0b0b;border-radius:14px;box-shadow:0 0 0 1px var(--line) inset,0 40px 70px -30px #000;z-index:2"></div>');
    o.lbl = add(o.body, '<div style="left:22px;bottom:20px;font-size:13px;color:var(--mut);position:absolute">For Karthik Rao · sealed and encrypted</div>');
    o.flapF = add(st, '<div style="left:110px;top:160px;width:420px;height:150px;background:#151515;clip-path:polygon(0 0,100% 0,50% 100%);transform-origin:top;z-index:3"></div>');
    o.flapLine = add(st, '<div style="left:110px;top:160px;width:420px;height:150px;z-index:3;pointer-events:none"><svg width="420" height="150" viewBox="0 0 420 150" fill="none"><path d="M1 1 L210 150 L419 1" stroke="rgba(255,255,255,.14)"/></svg></div>');
    o.sl = add(st, '<div style="left:291px;top:161px;width:58px;height:58px;border-radius:50%;background:#fff;z-index:4;clip-path:inset(0 50% 0 0)"></div>');
    o.sr = add(st, '<div style="left:291px;top:161px;width:58px;height:58px;border-radius:50%;background:#fff;z-index:4;clip-path:inset(0 0 0 50%)"></div>');
    [o.sl, o.sr].forEach(function (s) { s.innerHTML = '<div style="position:absolute;inset:17px;border-radius:50%;border:2.5px solid #000"></div>'; });
    o.lab2 = add(st, '<div style="left:0;top:446px;font-size:14px;color:var(--mut)">Opens when</div>');
    o.rule = add(st, '<div class="rule" style="left:0;top:478px;width:100%"></div>'); o.rc = ['An emergency', 'A missed check-in', 'A date', 'I release it'].map(function (n) { return add(o.rule, '<span class="chip">' + n + '</span>'); });
    o.met = add(st, '<div style="left:0;top:540px;font-size:15px;display:flex;align-items:center;gap:12px"><span class="pd" style="background:#ffb02e"></span><span><b>Rule met: check-in missed.</b> <span style="color:var(--mut)">Opened by Karthik Rao just now. You can see it in your log.</span></span></div>');
    return o;
  }, function (o, p) {
    var u = ss(0, .1, p); o.body.style.opacity = u;
    var ci = ss(.26, .34, p); o.rc.forEach(function (e, i) { e.classList.toggle('on', i === 1 && ci > .5); e.style.opacity = i === 1 ? 1 : .5 + .5 * (1 - ci); });
    var met = ss(.44, .52, p); o.met.style.opacity = met; o.met.style.transform = 'translateY(' + (1 - met) * 10 + 'px)';
    var sp = ss(.5, .6, p); o.sl.style.opacity = 1 - ss(.62, .68, p); o.sl.style.transform = 'translate(' + (-sp * 16) + 'px,' + (sp * 8) + 'px) rotate(' + (-sp * 9) + 'deg)'; o.sr.style.transform = 'translate(' + (sp * 16) + 'px,' + (sp * 8) + 'px) rotate(' + (sp * 9) + 'deg)'; o.sr.style.opacity = 1 - ss(.62, .68, p);
    var fl = ss(.58, .7, p), sy = 1 - 2 * fl; o.flapF.style.transform = 'scaleY(' + sy + ')'; o.flapLine.style.opacity = 1 - fl; o.flapF.style.zIndex = fl > .5 ? 0 : 3; o.flapB.style.opacity = 0;
    o.flapF.style.background = fl > .5 ? '#101010' : '#151515';
    var pa = ss(.66, .84, p); o.paper.style.transform = 'translateY(' + (-pa * 190) + 'px)'; o.paper.style.opacity = 1;
  });

  /* 7 score and find */
  scene('score', function (st) {
    var o = {}; o.sb = add(st, '<div class="sb" style="left:0;top:10px"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#fff" stroke-width="1.8"><circle cx="9" cy="9" r="6"/><path d="M14 14l4 4"/></svg><span id="qt"></span></div>'); o.qt = o.sb.querySelector('#qt');
    o.ans = add(st, '<div class="ans" style="left:0;top:100px">Your passport expires on 12 Jan 2027, in 41 days.</div>');
    o.src = add(st, '<div style="left:0;top:182px;display:flex;gap:8px"><span class="chip">Passport scan, page 2</span><span class="chip">Renewal reminder</span></div>');
    o.ring = add(st, '<svg style="left:0;top:290px" width="190" height="190" viewBox="0 0 190 190" fill="none"><circle cx="95" cy="95" r="82" stroke="rgba(255,255,255,.12)" stroke-width="6"/><circle id="sr" cx="95" cy="95" r="82" stroke="#fff" stroke-width="6" stroke-linecap="round" transform="rotate(-90 95 95)"/></svg>'); o.sr = o.ring.querySelector('#sr'); o.SC = 2 * Math.PI * 82; o.sr.setAttribute('stroke-dasharray', o.SC);
    o.num = add(st, '<div style="left:0;top:350px;width:190px;text-align:center;font:700 62px/1 \'Inter Display\';letter-spacing:-.05em">62</div>');
    o.nl = add(st, '<div style="left:0;top:418px;width:190px;text-align:center;font-size:13px;color:var(--mut)">Continuity score</div>');
    o.acth = add(st, '<div style="left:240px;top:290px;font-size:13px;color:var(--mut);width:400px">Next best actions · these lead to a score of 93</div>');
    o.acts = [['+6', 'Add a nominee to the health policy'], ['+4', 'Upload your will'], ['+3', 'Send a test alert to Dr. Iyer']].map(function (a, i) { return add(st, '<div class="act" style="left:240px;top:' + (320 + i * 62) + 'px;width:400px"><b>' + a[0] + '</b><span>' + a[1] + '</span></div>'); });
    return o;
  }, function (o, p) {
    var u = ss(0, .06, p); o.sb.style.opacity = u; o.qt.textContent = ty('When does my passport expire?', (p - .06) / .2);
    var a = ss(.28, .38, p); T(o.ans, a, 0, (1 - a) * 12); o.src.style.opacity = ss(.36, .44, p);
    var r = ss(.46, .58, p), n = Math.round(lerp(62, 80, eo3(cl((p - .46) / .22, 0, 1)))); o.num.textContent = n; o.sr.setAttribute('stroke-dashoffset', o.SC * (1 - n / 100)); o.ring.style.opacity = r; o.num.style.opacity = r; o.nl.style.opacity = r;
    o.acth.style.opacity = ss(.62, .7, p); o.acts.forEach(function (e, i) { var s = ss(.64 + i * .07, .72 + i * .07, p); T(e, s, (1 - s) * 18, 0); });
  });

  /* 8 audit */
  var AU = [['Vault created', '2 Dec, 09:12', '3c1f…a90e'], ['Passport uploaded', '2 Dec, 09:14', 'b72d…41c8'], ['Karthik Rao added as family', '2 Dec, 09:20', '91ae…05fb'], ['Dr. Sunita Iyer opened the medical file', '2 Dec, 09:31', '5d08…e3a2'], ['Check-in confirmed', '2 Dec, 10:02', 'f4c6…7b19'], ['Share link turned off', '2 Dec, 10:15', '0a77…d2e4']];
  scene('audit', function (st) {
    var o = {}; o.rows = AU.map(function (r, i) { return add(st, '<div class="ad" style="left:0;top:' + (10 + i * 76) + 'px"><i class="ds"></i><div><b>' + r[0] + '</b><span>' + r[1] + '</span></div><code>' + r[2] + '</code></div>'); });
    o.res = add(st, '<div style="left:0;top:494px;width:100%;padding:18px 22px;border-radius:16px;box-shadow:0 0 0 1px rgba(255,176,46,.5) inset;background:rgba(255,176,46,.05)"><div style="display:flex;align-items:center;gap:12px;font-size:16px;font-weight:600"><span class="pd" style="background:#ffb02e"></span>Verification stopped at entry 4</div><div style="margin-top:10px;font-size:14px;line-height:1.7;color:var(--mut)">Before: Dr. Sunita Iyer opened the medical file<br>After: Dr. Sunita Iyer opened the calendar</div></div>');
    return o;
  }, function (o, p) {
    o.rows.forEach(function (e, i) {
      var s = ss(.04 + i * .07, .12 + i * .07, p), ed = ss(.56, .62, p), op = s, tx = (1 - s) * -14; if (i >= 3 && ed > 0) op = s * (1 - ed * (i === 3 ? 0 : .55)); T(e, op, tx, 0);
      var code = e.querySelector('code'), ds = e.querySelector('.ds'), b = e.querySelector('b');
      if (i === 3) { b.textContent = ed > .5 ? 'Dr. Sunita Iyer opened the calendar' : AU[3][0]; code.textContent = ed > .5 ? 'e8b2…07dd' : AU[3][2]; code.style.color = ed > .5 ? '#ffb02e' : ''; ds.style.background = ed > .5 ? '#ffb02e' : '#fff'; }
      if (i > 3) { ds.style.background = ed > .5 ? 'transparent' : '#fff'; ds.style.boxShadow = ed > .5 ? '0 0 0 1.5px rgba(255,255,255,.4) inset' : 'none'; }
    });
    var rs = ss(.72, .82, p); T(o.res, rs, 0, (1 - rs) * 14);
  });

  /* the numbers and the index */
  var NUMS = [7, 5, 1, 0], nmEls = [].slice.call(document.querySelectorAll('#nums .nm'));
  var irEls = [].slice.call(document.querySelectorAll('#irows .ir'));
  var nav = $('nav'), navbg = $('navbg'), hl = $('hl'), subEl = $('sub'), cta1 = $('cta1'), wordEl = $('word'), coordEl = $('coord'), metaEl = $('meta'), scrollhEl = $('scrollh'), youEl = $('you');
  var shEl = $('sh'), ihEl = $('ih'), ctap = $('ctap'), ctar = $('ctar'), ctaLns = [].slice.call(document.querySelectorAll('#ctain .ln span'));

  /* ---------- layout and geometry ---------- */
  var G = {}, abs = function (el) { return el.getBoundingClientRect().top + window.scrollY; };
  function geo() {
    SH = $('mani').querySelector('.stick').offsetHeight || H;
    G.mani = abs($('mani')); G.maniH = $('mani').offsetHeight;
    G.sc = SC.map(function (s) { return { t: abs(s.sec), h: s.sec.offsetHeight }; });
    G.stats = abs($('stats')); G.idx = abs($('idx')); G.cta = abs($('cta'));
    var irOff = abs($('irows')) - G.idx; /* the rows are revealed a little later than their true position, as in the film */
    G.ir = irEls.map(function (e) { return abs(e) + irOff; }); G.sh = abs(shEl); G.ih = abs(ihEl);
  }
  function size() {
    W = document.documentElement.clientWidth; H = window.innerHeight; narrow = W <= 980;
    c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); c.style.width = W + 'px'; c.style.height = H + 'px';
    U = narrow ? 1 : cl(Math.min(W / 1440, H / 900), .6, 1.35); document.documentElement.style.setProperty('--u', U.toFixed(3));
    dust = []; for (var i = 0; i < 150; i++) dust.push([hash(i, 1) * W, hash(i, 2) * H, .4 + hash(i, 3) * 1.1, .06 + hash(i, 4) * .2]);
    var sk = 1, pad = cl(W * .066667, 28, 96);
    if (!narrow) sk = cl((W - 2 * pad - 40 - 380) / 652, .55, 1);
    else { var th = 0; SC.forEach(function (s) { th = Math.max(th, s.tx.offsetHeight); }); sk = cl(Math.min((W - 44) / 652, (H - 92 - th - 30) / 640), .4, 1); }
    document.documentElement.style.setProperty('--sk', sk.toFixed(3));
    geo(); dirty = true;
  }

  /* ---------- paint ---------- */
  var dirty = true; /* dirty: something was painted since the canvas was last cleared */
  function render(t, sy) {
    var hp = cl(sy / (H * .85), 0, 1), eh = eio(hp);
    // nav
    var nop = ss(5.3, 6.0, t); nav.style.opacity = nop; nav.classList.toggle('on', nop > .5); nav.style.visibility = nop > .01 ? '' : 'hidden'; nav.style.transform = 'translateY(' + (-14 * (1 - eo4(cl((t - 5.3) / .8, 0, 1)))) + 'px)'; navbg.style.opacity = ss(60, 300, sy);
    // hero globe
    var galpha = 1 - ss(.5, 1, hp), drew = false;
    if (dirty) { x.setTransform(DPR, 0, 0, DPR, 0, 0); x.clearRect(0, 0, W, H); dirty = false; }
    var drift = 8 * (1 - Math.exp(-Math.max(0, t - 7) / 10));
    var l0 = lerp(-118, HOME[0] - 6, eo4(cl(t / 7, 0, 1))) + drift + hp * 28, p0 = lerp(24, 13, eio(cl((t - 1) / 6, 0, 1))) + hp * 10;
    var camU = eio(cl((t - 2.9) / 3.9, 0, 1)), R0, cx0, cy0;
    if (!narrow) { R0 = (lerp(262, 452, camU) + ss(0, 2.4, t) * 6) * U; cx0 = lerp(W / 2, W * .7764, camU); cy0 = lerp(H * .48, H * .6222, camU); }
    else { var Rn = Math.min(W * .74, H * .34); R0 = lerp(Rn * .66, Rn, camU) + ss(0, 2.4, t) * 4; cx0 = W / 2; cy0 = lerp(H * .4, H * .31, camU); }
    var R = R0 * (1 + eh * .72), cx = lerp(cx0, W * .62, eh), cy = lerp(cy0, H * .8, eh), rev = eo4(cl(t / 2, 0, 1));
    if (galpha > .004) {
      drew = dirty = true; x.save(); x.globalAlpha = galpha;
      var par = camU * -46; dust.forEach(function (d) { put(12288 + Math.round(d[3] * 1.1 / .02), d[0] + par * d[2] * .5, d[1], d[2] * SQ); }); x.globalAlpha = galpha * ss(.2, 1.6, t); flush(); x.globalAlpha = galpha;
      var RR = R * 1.38, RY = R * .3, RA = -.34, ringA = ss(.5, 2.4, t);
      var rp = function (a) { var px = RR * Math.cos(a), py = RY * Math.sin(a); return [cx + px * Math.cos(RA) - py * Math.sin(RA), cy + px * Math.sin(RA) + py * Math.cos(RA)]; };
      var sring = function (a0, a1, al) { x.beginPath(); for (var a = a0; a <= a1 + .001; a += .04) { var p = rp(a); a === a0 ? x.moveTo(p[0], p[1]) : x.lineTo(p[0], p[1]); } x.strokeStyle = 'rgba(255,255,255,' + al + ')'; x.lineWidth = 1; x.stroke(); };
      x.save(); x.beginPath(); x.rect(0, 0, W, H); x.arc(cx, cy, R, 0, 7, true); x.clip('evenodd'); sring(Math.PI, Math.PI * 2, .13 * ringA); x.restore();
      globe(cx, cy, R, l0, p0, rev, { rim: ss(0, 1.5, t) });
      sring(0, Math.PI, .22 * ringA); var sa = lerp(Math.PI * .2, Math.PI * .72, eio(cl((t - 2.6) / 4.4, 0, 1))), sp2 = rp(sa); x.save(); x.shadowColor = '#fff'; x.shadowBlur = 12; x.fillStyle = '#fff'; x.globalAlpha = galpha * ringA; x.beginPath(); x.arc(sp2[0], sp2[1], 3, 0, 7); x.fill(); x.restore();
      var hp3 = rot(home, l0, p0), tagA = 1 - ss(0, .3, hp);
      ARCS.forEach(function (a) {
        var u = eio(cl((t - a.at) / a.d, 0, 1)); if (u <= 0) return; var N = 70, n = Math.max(2, Math.floor(N * u)), pts = [], i;
        for (i = 0; i <= n; i++) { var s = i / N, v = slerp(home, a.v, a.w, s), rr = 1 + a.h * Math.sin(Math.PI * s), p = rot(v, l0, p0); var X = p[1] * rr, Y = p[2] * rr; var ok = p[0] >= 0 || Math.hypot(X, Y) >= 1; pts.push(ok ? [cx + R * X, cy - R * Y] : null); }
        x.save(); x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 1.3; x.beginPath(); var on = false; pts.forEach(function (p) { if (p) { on ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); on = true; } else on = false; }); x.stroke();
        var k0 = Math.max(0, pts.length - 14); x.shadowColor = 'rgba(255,255,255,.95)'; x.shadowBlur = 10; x.strokeStyle = 'rgba(255,255,255,' + (u < 1 ? 1 : 0) + ')'; x.lineWidth = 2.2; x.beginPath(); on = false; for (i = k0; i < pts.length; i++) { var q2 = pts[i]; if (q2) { on ? x.lineTo(q2[0], q2[1]) : x.moveTo(q2[0], q2[1]); on = true; } else on = false; } x.stroke(); x.restore();
        if (u >= 1) {
          var ev = rot(a.v, l0, p0);
          if (ev[0] > 0) { var X2 = cx + R * ev[1], Y2 = cy - R * ev[2]; x.save(); x.shadowColor = '#fff'; x.shadowBlur = 12; x.fillStyle = '#fff'; x.beginPath(); x.arc(X2, Y2, 3.4, 0, 7); x.fill(); x.restore(); x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 1; x.beginPath(); x.arc(X2, Y2, 8, 0, 7); x.stroke(); if (a.el) { a.el.style.left = X2 + 'px'; a.el.style.top = Y2 + 'px'; a.el.style.opacity = ss(0, .6, t - (a.at + a.d)) * ss(5.6, 6.4, t) * tagA; } }
          else if (a.el) a.el.style.opacity = 0;
        } else if (a.el) a.el.style.opacity = 0;
      });
      if (hp3[0] > 0) {
        var X3 = cx + R * hp3[1], Y3 = cy - R * hp3[2], hs = ss(1.4, 2.2, t);
        [2.0, 5.7, 7.4].forEach(function (tt) { var u = cl((t - tt) / 1.8, 0, 1); if (u > 0 && u < 1) { x.strokeStyle = 'rgba(255,176,46,' + (.9 * (1 - u)) + ')'; x.lineWidth = 2; x.beginPath(); x.arc(X3, Y3, 10 + eo4(u) * 52 * (R / 452), 0, 7); x.stroke(); } });
        var gb = x.createRadialGradient(X3, Y3, 0, X3, Y3, 90); gb.addColorStop(0, 'rgba(255,170,50,' + .3 * hs + ')'); gb.addColorStop(1, 'rgba(255,170,50,0)'); x.fillStyle = gb; x.beginPath(); x.arc(X3, Y3, 90, 0, 7); x.fill();
        x.save(); x.shadowColor = 'rgba(255,176,46,1)'; x.shadowBlur = 22 * hs; x.fillStyle = '#ffb02e'; x.beginPath(); x.arc(X3, Y3, 6.2 * hs, 0, 7); x.fill(); x.restore(); x.strokeStyle = 'rgba(255,255,255,' + hs + ')'; x.lineWidth = 1.8; x.beginPath(); x.arc(X3, Y3, 11 * hs, 0, 7); x.stroke();
        youEl.style.left = X3 + 'px'; youEl.style.top = Y3 + 'px'; youEl.style.opacity = ss(5.5, 6.2, t) * tagA;
      }
      x.restore();
    } else { ARCS.forEach(function (a) { if (a.el) a.el.style.opacity = 0; }); youEl.style.opacity = 0; }
    // hero words
    lns.forEach(function (e, i) { var u = eo5(cl((t - (4.85 + i * .13)) / 1.0, 0, 1)); e.style.transform = 'translateY(' + (112 * (1 - u)) + '%)'; });
    var su = eo4(cl((t - 5.7) / .9, 0, 1)), cu = eo4(cl((t - 6.0) / .9, 0, 1));
    subEl.style.opacity = su; subEl.style.transform = 'translateY(' + (18 * (1 - su)) + 'px)'; cta1.style.opacity = cu; cta1.style.visibility = cu > .01 ? '' : 'hidden'; cta1.style.transform = 'translateY(' + (18 * (1 - cu)) + 'px)';
    hl.style.transform = 'translateY(' + (-eh * 150) + 'px)'; hl.style.opacity = 1 - ss(.04, .5, hp); hl.style.visibility = hp > .55 ? 'hidden' : '';
    wordEl.style.opacity = ss(.5, 1.3, t) * (1 - ss(2.7, 3.5, t)); wordEl.style.transform = 'translateY(' + (10 * (1 - ss(.5, 1.3, t))) + 'px)';
    coordEl.textContent = 'LAT ' + p0.toFixed(1) + '° N  LON ' + Math.abs(l0).toFixed(1) + '° ' + (l0 >= 0 ? 'E' : 'W'); coordEl.style.opacity = ss(.4, 1, t) * (1 - ss(0, .2, hp));
    metaEl.style.opacity = ss(6.6, 7.4, t) * (1 - ss(0, .2, hp)); scrollhEl.style.opacity = ss(7, 7.8, t) * (1 - ss(0, .12, hp));
    // the one sentence
    var mp2 = cl((sy - G.mani) / (G.maniH - SH), 0, 1);
    if (mp2 !== render.mp) { render.mp = mp2; var mN = mw.length; mw.forEach(function (e, i) { var s = ss(i / mN * .82, i / mN * .82 + .16, mp2); e.style.opacity = (.14 + .86 * s).toFixed(3); }); }
    // scenes
    SC.forEach(function (s, i) {
      var g = G.sc[i], p = cl((sy - g.t) / (g.h - SH), 0, 1), e = ss(.0, .07, p);
      s.tx.style.opacity = Math.max(e, ss(g.t - H * .9, g.t - H * .3, sy));
      if (p !== s.last) { s.last = p; s.upd(s.o, p); }
    });
    // numbers
    NUMS.forEach(function (n, i) { var u = cl((sy + H * .88 - G.stats - 260) / (H * .55) - i * .12, 0, 1), e = nmEls[i]; e.firstChild.textContent = Math.round(n * eo4(u)); e.style.opacity = ss(0, .15, u); });
    var a1 = ss(0, .5, cl((sy + H * .9 - G.sh) / (H * .4), 0, 1)); shEl.style.opacity = a1; shEl.style.transform = 'translateY(' + (1 - a1) * 30 + 'px)';
    var a2 = ss(0, .5, cl((sy + H * .9 - G.ih) / (H * .4), 0, 1)); ihEl.style.opacity = a2; ihEl.style.transform = 'translateY(' + (1 - a2) * 30 + 'px)';
    irEls.forEach(function (e, i) { var mid = G.ir[i] + 64 - sy, near = 1 - cl(Math.abs(mid - H * .52) / (H * .36), 0, 1), rv = ss(0, 1, cl((H * .96 - (G.ir[i] - sy)) / (H * .22), 0, 1)); e.style.opacity = (rv * (.3 + .7 * near)).toFixed(3); e.children[0].style.transform = 'translateX(' + (1 - rv) * -40 + 'px)'; e.children[2].style.transform = 'scaleX(' + near + ')'; e.children[2].style.opacity = near; });
    // the call to act, and the globe at the foot of the page
    var ce = cl((sy + H - G.cta) / H, 0, 1); footer = ce > 0;
    if (ce > 0) { var fa = ss(.15, .8, ce), Rf = narrow ? Math.max(W * 1.25, 480) : 900 * U, fcx = W / 2, fcy = H + Rf * .7 - eo3(ce) * 50; x.save(); x.globalAlpha = fa; globe(fcx, fcy, Rf, 70 + t * 1.2, 20, 1, { rim: 1 }); x.restore(); drew = dirty = true; }
    var ct = cl((sy + H - G.cta - 120) / (H * .6), 0, 1); ctaLns.forEach(function (e, i) { var u = eo5(cl(ct * 1.6 - i * .25, 0, 1)); e.style.transform = 'translateY(' + (112 * (1 - u)) + '%)'; });
    ctap.style.opacity = ss(.5, .85, ct); ctar.style.opacity = ss(.6, .95, ct); ctar.style.transform = 'translateY(' + (1 - ss(.6, .95, ct)) * 16 + 'px)';
  }

  /* ---------- the clock: one opening, then paint only when something moves ---------- */
  var footer = false, raf = 0, last = 0, start = performance.now(), gapSum = 0, gapN = 0, lastTs = 0, warm = 0;
  var tBase = (reduce || window.scrollY > innerHeight * .4) ? 12 : 0; /* arriving halfway down, or asking for no motion: skip the opening */
  function now() { return tBase + (performance.now() - start) / 1000; }
  var prevTs = 0;
  function frame(ts) {
    raf = 0;
    /* the opening starts at its first drawn frame (the first one is slow: it builds the dot batches), and a frame that stalls (a busy tab, a slow card)
       holds the opening back by the lost time instead of throwing it forward, which is what looked like a flash */
    if (!prevTs) { start = performance.now(); }
    else if (!reduce && now() < 9.6) { var dt = ts - prevTs; if (dt > 50 && dt < 2000) start += dt - 50; }
    prevTs = ts;
    var t = reduce ? 12 : now();
    if (!reduce && !(t < 9.6) && footer && ts - last < 30) { raf = requestAnimationFrame(frame); return; }
    last = ts; render(t, window.scrollY);
    /* quality: if the opening cannot hold about 45 fps, give up resolution first and then the faint ocean dots, not smoothness (a slow screen or graphics card).
       It decides early, while the globe is still faint. Changing the resolution clears the canvas, so the frame is painted again at once: a blank canvas is never shown. */
    if (!reduce && t < 9.6 && (DPR > 1 || !thin) && lastTs && ts - lastTs < 200 && ++warm > 8) { gapSum += ts - lastTs; if (++gapN === 24) { if (gapSum / gapN > 24) { if (DPR > 1) { DPR = Math.max(1, DPR - .5); size(); render(t, window.scrollY); } else thin = 1; } gapSum = 0; gapN = 0; } }
    if (thin && thinK < 1 && lastTs) thinK = Math.min(1, thinK + (ts - lastTs) / 700);
    lastTs = ts;
    if (!reduce && (t < 9.6 || footer)) raf = requestAnimationFrame(frame);
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  window.addEventListener('scroll', wake, { passive: true });
  var rt = 0; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { size(); wake(); }, 80); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { start = performance.now() - (now() - tBase) * 1000; wake(); } });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { geo(); wake(); });

  /* links inside the page glide to the start of a scene */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('[data-go]') : null; if (!a) return; var el = $(a.getAttribute('data-go')); if (!el) return; e.preventDefault();
    var y = abs(el); if (el.classList.contains('scene')) y += .05 * (el.offsetHeight - SH);
    window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
  });

  /* a browser that restores the scroll position after this ran: do not play the opening behind the person's back */
  window.addEventListener('load', function () { if (!reduce && tBase === 0 && window.scrollY > innerHeight * .4) { tBase = 12; start = performance.now(); wake(); } });

  size(); render(tBase, window.scrollY); wake();
})();
