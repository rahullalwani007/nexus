/* NEXUS — lightweight force-directed graph (canvas, no dependencies).
   - Physics: repulsion, degree-aware springs, a weak pull to the middle (stretched to the shape of the canvas), and a soft collision
     radius that leaves room for labels. Alpha cools on a fixed 60 Hz clock, so the motion is the same on a 60 and a 120 Hz screen.
   - The layout is settled before the first paint, then stops animating when calm (no idle CPU). A dragged node follows the pointer
     with a little weight and the rest of the map reacts, then settles again on its own.
   - With reduced motion nothing eases: a drag moves just that node, and the map relaxes in one step when you let go.
   - Ambient mode drifts gently and pauses when off-screen or when the tab is hidden.
   - Look: every record is a small disc with two soft halos, coloured by what it is (the category colours for documents, white for people,
     grey for devices and accounts, amber for dates that are close) and the owner is the one amber glow in the middle. Lines stay faint until a node is chosen.
   - Camera (Atlas): choosing a node flies the view in on it and the records tied to it, the rest of the map dims, and small lights run along its links.
     "Simulate losing this" lays a spreading wave over the same map: the lost record, what it touches directly, and what that touches in turn. */
(function () {
  var NX = (window.NX = window.NX || {});
  var TWO_PI = Math.PI * 2;
  var TICK = 1000 / 60, ALPHA_MIN = 0.002, DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 280), KEEP = 0.58; /* KEEP: share of its speed a node keeps each tick */
  var ORDER = ['document', 'asset', 'account', 'contact', 'deadline', 'event'];

  function Graph(canvas, o) {
    var self = this;
    this.c = canvas; this.ctx = canvas.getContext('2d');
    canvas.__graph = this; /* a handle for tests and the console */
    this.o = Object.assign({ interactive: true, zoom: true, ambient: false, labels: 'auto', minZoom: 0.35, maxZoom: 3.2, padding: 36, nodeScale: 1, link: 68, edgeLabels: true, drift: 2.4, hubDeg: 6, camera: false, flow: false }, o || {});
    this.k = 1; this.k0 = 1; this.tx = 0; this.ty = 0; this.w = 0; this.h = 0; this.dpr = 1; this.cam = null; this.zoomed = false; this.sim = null;
    this.sel = null; this.rings = null; this.selT0 = 0; this.selAnim = false; this.hover = null; this.hl = null; this.path = null; this.pathT0 = 0; this.visible = null; this.q = '';
    this.alpha = 1; this.raf = 0; this.onScreen = true; this.drag = null; this.pan = null; this.moved = false; this.t = 0; this.dirty = true;
    this.load(this.o.nodes, this.o.edges);
    this.readColors();
    this.ro = new ResizeObserver(function () { self.resize(); });
    this.ro.observe(canvas.parentElement || canvas);
    this.themeFn = function () { self.readColors(); self.draw(); };
    document.addEventListener('nx:theme', this.themeFn);
    this.visFn = function () { self.kick(); };
    document.addEventListener('visibilitychange', this.visFn);
    if ('IntersectionObserver' in window) {
      this.io = new IntersectionObserver(function (en) { self.onScreen = en[0].isIntersecting; if (self.onScreen) self.kick(); });
      this.io.observe(canvas);
    }
    if (this.o.interactive) this.bind();
    this.resize(true);
  }
  var P = Graph.prototype;

  P.readColors = function () {
    var cs = getComputedStyle(document.documentElement), g = function (n, d) { return (cs.getPropertyValue(n) || d).trim() || d; };
    this.col = { bg: g('--canvas', '#fff'), ink: g('--ink', '#0e1b30'), ink2: g('--ink-2', '#4a5870'), line: g('--line-strong', '#c9d3e2'), brand: g('--brand', '#0e9f9a'), signal: g('--signal', '#f0573f'), warm: g('--warm', '#f2a93b'), other: g('--c-other', '#a8a29e'), dim: g('--dm', '#8a8a90'), cat: {} };
    var self = this; ['identity', 'financial', 'medical', 'legal', 'insurance', 'purchases', 'travel'].forEach(function (k) { self.col.cat[k] = g('--c-' + k, '#a8a29e'); });
    if (this.nodes) this.nodes.forEach(function (n) { n.color = self.colorOf(n); });
  };
  /* what colour a record is drawn in: its category if it is a document, white for a person, amber for the owner and for dates, grey for devices and accounts */
  P.colorOf = function (n) {
    var c = this.col;
    if (n.type === 'person') return c.warm;
    if (n.type === 'deadline' || n.type === 'event') return this.o.dueSoon && !this.o.dueSoon(n) ? c.dim : c.warm;
    if (n.type === 'document') return c.cat[n.cat] || c.other;
    if (n.type === 'contact') return c.ink;
    return c.ink2;
  };

  /* ---------- data ---------- */
  P.load = function (nodes, edges) {
    var self = this, T = NX.data.TYPES;
    this.map = {}; this.adj = {};
    this.nodes = nodes.map(function (n, i) {
      var t = T[n.type] || T.document;
      var o = { id: n.id, type: n.type, label: n.label, cat: n.cat, date: n.date, x: 0, y: 0, vx: 0, vy: 0, deg: 0, color: t.color, shape: t.shape, ph: i * 1.7 };
      self.map[n.id] = o; self.adj[n.id] = []; return o;
    });
    this.edges = [];
    edges.forEach(function (e) {
      var a = self.map[e.a], b = self.map[e.b]; if (!a || !b) return;
      a.deg++; b.deg++; self.adj[a.id].push(b.id); self.adj[b.id].push(a.id);
      self.edges.push({ a: a, b: b, rel: e.rel });
    });
    var scale = this.o.nodeScale, L = this.o.link, R = Math.max(110, L * Math.sqrt(this.nodes.length) * 0.62), rnd = NX.rng(7), ar = this.ratio();
    this.R = R; this.laid = ar;
    this.nodes.forEach(function (n) {
      n.r = (n.type === 'person' ? 11 : 4.6 + Math.min(4.6, n.deg * 0.5)) * scale;
      n.wd = n.type === 'person' ? 3 : Math.max(1, n.deg);                 /* how much a node counts as a hub when springs are sized */
      n.cr = n.r + (n.type !== 'person' && n.deg >= 5 ? 15 : 9);          /* collision radius: room for the halo, and more for hubs that wear a label */
      n.q = 0.7 + n.r / 9;                                                /* bigger nodes push harder */
      if (n.type === 'person') return;
      var ti = Math.max(0, ORDER.indexOf(n.type)), ang = ((ti + 0.5) / ORDER.length) * TWO_PI - Math.PI / 2; /* start each kind of record on its own side, so the layout begins untangled */
      var j = ang + (rnd() - 0.5) * 1.3, rad = R * (0.45 + rnd() * 0.6);
      n.x = Math.cos(j) * rad * ar; n.y = Math.sin(j) * rad / ar;
    });
    if (this.col) this.nodes.forEach(function (n) { n.color = self.colorOf(n); });
    this.alpha = 1; this.alphaTarget = 0; this.acc = 0; this.last = 0; this.fitNext = true;
    this.settle(300, 130);
  };
  /* run the physics now, without drawing: up to maxTicks, or until the clock (ms) runs out, whichever comes first.
     Anything left over is finished on screen, so a very large vault never blocks the page. */
  P.settle = function (maxTicks, ms) {
    var t0 = typeof performance !== 'undefined' ? performance.now() : 0, i;
    for (i = 0; i < maxTicks && this.alpha > ALPHA_MIN; i++) {
      this.tick();
      if (ms && (i & 7) === 7 && performance.now() - t0 > ms) break;
    }
    if (this.alpha <= ALPHA_MIN) this.alpha = 0;
  };
  P.aspect = function () {
    var w = this.w, h = this.h;
    if (!w && this.c) { var p = this.c.parentElement || this.c, r = p.getBoundingClientRect(); w = r.width; h = r.height; }
    return w && h ? NX.clamp(w / h, 0.55, 1.9) : 1;
  };
  /* how much wider than tall the map should be: it follows the canvas, so a wide screen is filled sideways instead of leaving the sides empty */
  P.ratio = function () { return Math.pow(this.aspect(), 1.05); };
  /* warm the physics up again: on screen it eases, with reduced motion it relaxes at once */
  P.reheat = function (a) {
    this.alpha = Math.max(this.alpha, a);
    if (NX.reducedMotion()) { this.settle(420, 100); this.alpha = 0; this.draw(); } else this.kick();
  };

  /* ---------- simulation ---------- */
  P.tick = function () {
    this.alpha += ((this.alphaTarget || 0) - this.alpha) * DECAY;
    var d = this.drag; if (d && d.n.fixed) { d.n.x += (d.tx - d.n.x) * 0.32; d.n.y += (d.ty - d.n.y) * 0.32; }
    this.step();
  };
  P.step = function () {
    var ns = this.nodes, es = this.edges, a = this.alpha, vis = this.visible, L = this.o.link, i, j, n, m, dx, dy, d2, d, f, min;
    var CH = 3400 * (L / 68) * (L / 68), ar = this.ratio(), gx = 0.05 / ar, gy = 0.05 * ar;
    for (i = 0; i < ns.length; i++) {
      n = ns[i]; if (vis && !vis[n.type]) continue;
      for (j = i + 1; j < ns.length; j++) {
        m = ns[j]; if (vis && !vis[m.type]) continue;
        dx = m.x - n.x; dy = m.y - n.y; d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = ((i + j) & 1 ? 1 : -1) * 0.1; dy = ((i * 7 + j) & 2 ? 1 : -1) * 0.1; d2 = dx * dx + dy * dy; }
        d = Math.sqrt(d2); f = 0; min = n.cr + m.cr;
        if (d < 340) f = (CH * a * n.q * m.q) / (d2 + 500);
        if (d < min) f += (min - d) * 0.22;                     /* a soft wall: not scaled by alpha, so an overlap is always pushed apart */
        if (!f) continue;
        dx = (dx / d) * f; dy = (dy / d) * f;
        n.vx -= dx; n.vy -= dy; m.vx += dx; m.vy += dy;
      }
    }
    for (i = 0; i < es.length; i++) {
      var e = es[i]; n = e.a; m = e.b;
      if (vis && (!vis[n.type] || !vis[m.type])) continue;
      dx = (m.x + m.vx) - (n.x + n.vx); dy = (m.y + m.vy) - (n.y + n.vy); d = Math.sqrt(dx * dx + dy * dy) || 1;
      var hubby = Math.max(n.wd, m.wd), rest = L * Math.min(2.3, 0.62 + 0.17 * Math.sqrt(hubby)), str = 0.9 / Math.min(n.wd, m.wd);
      f = ((d - rest) / d) * a * str;
      var wn = n.wd / (n.wd + m.wd);
      m.vx -= dx * f * wn; m.vy -= dy * f * wn; n.vx += dx * f * (1 - wn); n.vy += dy * f * (1 - wn);
    }
    for (i = 0; i < ns.length; i++) {
      n = ns[i];
      if (vis && !vis[n.type]) { n.vx = n.vy = 0; continue; }
      var gm = n.type === 'person' ? 5 : 1;
      n.vx -= n.x * gx * a * gm; n.vy -= n.y * gy * a * gm;
      n.vx *= KEEP; n.vy *= KEEP;
      if (n.fixed) { n.vx = n.vy = 0; continue; }
      n.x += n.vx; n.y += n.vy;
    }
  };

  /* ---------- view ---------- */
  P.resize = function (first) {
    var p = this.c.parentElement || this.c, r = p.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = r.width; this.h = r.height;
    this.c.width = Math.round(r.width * this.dpr); this.c.height = Math.round(r.height * this.dpr);
    this.c.style.width = r.width + 'px'; this.c.style.height = r.height + 'px';
    /* the map was laid out for a guessed shape; once the real one is known, stretch it to match and let it settle (only when the shape really differs) */
    var rt = this.ratio();
    if (this.laid && this.nodes && this.nodes.length && Math.abs(rt - this.laid) / this.laid > 0.1) {
      var s = rt / this.laid; this.nodes.forEach(function (n) { n.x *= s; n.y /= s; });
      this.laid = rt; this.alpha = Math.max(this.alpha, 0.55); this.fitNext = true; this.settle(260, 90);
    }
    if (this.fitNext || first) { this.fit(true); this.fitNext = false; }
    this.kick();
  };
  P.bounds = function () {
    var vis = this.visible, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    this.nodes.forEach(function (n) { if (vis && !vis[n.type]) return; x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r); x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r); });
    return x1 < x0 ? { x0: -50, y0: -50, x1: 50, y1: 50 } : { x0: x0, y0: y0, x1: x1, y1: y1 };
  };
  P.fit = function (instant) {
    var b = this.bounds(), pad = this.o.padding, padX = this.o.labels === 'none' ? pad : Math.max(pad, 64), bw = b.x1 - b.x0 || 1, bh = b.y1 - b.y0 || 1; /* names sit beside the nodes, so leave room at the sides */
    var ins = this.o.inset || {}, it = ins.t || 0, ib = ins.b || 0; /* strips the map keeps clear, such as the legend and the tools along the bottom */
    var fi = (this.o.fitInset && this.o.fitInset(this)) || {}, ir = fi.r || 0; /* the map rests a little left of centre when a card is going to open on the right */
    var k = NX.clamp(Math.min((this.w - ir - padX * 2) / bw, (this.h - it - ib - pad * 2) / bh), this.o.minZoom, this.o.fitMax || 1.6);
    this.k0 = k; this.zoomed = false;
    var to = { k: k, wx: (b.x0 + b.x1) / 2, wy: (b.y0 + b.y1) / 2, sx: (this.w - ir) / 2, sy: it + (this.h - it - ib) / 2 };
    if (instant === true || !this.o.camera) { this.cam = null; this.k = k; this.tx = to.sx - to.wx * k; this.ty = to.sy - to.wy * k; this.draw(); } else this.flyTo(to);
  };
  P.zoomBy = function (f, cx, cy) {
    cx = cx == null ? this.w / 2 : cx; cy = cy == null ? this.h / 2 : cy; this.cam = null;
    var nk = NX.clamp(this.k * f, this.o.minZoom, this.o.maxZoom), r = nk / this.k;
    this.tx = cx - (cx - this.tx) * r; this.ty = cy - (cy - this.ty) * r; this.k = nk; this.draw();
  };
  /* ---- the camera: a zoom level, the spot on the map to look at, and where on the screen that spot should sit ---- */
  P.flyTo = function (to, dur) {
    to.k = NX.clamp(to.k, this.o.minZoom, this.o.maxZoom);
    if (NX.reducedMotion() || dur === 0 || !this.w) { this.cam = null; this.k = to.k; this.tx = to.sx - to.wx * to.k; this.ty = to.sy - to.wy * to.k; this.draw(); return; }
    var w0 = this.toWorld(to.sx, to.sy); /* zoom about the spot the camera is heading for, so it never swoops across the map */
    this.cam = { k0: this.k, wx0: w0.x, wy0: w0.y, to: to, t0: performance.now(), dur: dur || 900 };
    this.kick();
  };
  P.stepCam = function () {
    var c = this.cam; if (!c) return;
    var u = NX.clamp((performance.now() - c.t0) / c.dur, 0, 1), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2, t = c.to; /* the prototype's ease: slow, quick, slow */
    var k = c.k0 + (t.k - c.k0) * e, wx = c.wx0 + (t.wx - c.wx0) * e, wy = c.wy0 + (t.wy - c.wy0) * e;
    this.k = k; this.tx = t.sx - wx * k; this.ty = t.sy - wy * k;
    if (u >= 1) this.cam = null;
  };
  /* where the camera should stand to show these records together, in the part of the map no panel covers */
  P.frameIds = function (ids, o) {
    o = o || {}; var self = this, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, vis = this.visible;
    ids.forEach(function (id) { var n = self.map[id]; if (!n || (vis && !vis[n.type])) return; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); });
    if (x1 < x0) return null;
    var fr = (this.o.frame ? this.o.frame() : null) || {}, ins = this.o.inset || {}, l = fr.l || 0, r = fr.r || 0, t = Math.max(ins.t || 0, fr.t || 0), b = Math.max(ins.b || 0, fr.b || 0);
    var aw = Math.max(120, this.w - l - r), ah = Math.max(120, this.h - t - b), px = o.padX == null ? 78 : o.padX, py = o.padY == null ? 56 : o.padY;
    var bw = Math.max(x1 - x0, 1), bh = Math.max(y1 - y0, 1), k0 = this.k0 || 1;
    var k = NX.clamp(Math.min((aw - px * 2) / bw, (ah - py * 2) / bh), k0 * (o.minRel == null ? 0.7 : o.minRel), k0 * (o.maxRel == null ? 1.9 : o.maxRel));
    return { k: k, wx: (x0 + x1) / 2, wy: (y0 + y1) / 2, sx: l + aw / 2, sy: t + ah / 2 };
  };
  /* what size a record is drawn at: it grows more slowly than the map does, so zooming in gives room instead of bigger blobs */
  P.nodeMul = function () { return this.o.camera ? NX.clamp(Math.pow(this.k / (this.k0 || 1), -0.38), 0.6, 1.3) : 1; };
  P.toWorld = function (px, py) { return { x: (px - this.tx) / this.k, y: (py - this.ty) / this.k }; };

  /* ---------- state setters ---------- */
  P.setVisibleTypes = function (set) { this.visible = set; this.reheat(0.5); };
  P.setHighlight = function (ids) { this.hl = ids && ids.length ? ids.reduce(function (m, i) { m[i] = 1; return m; }, {}) : null; this.dirty = true; this.kick(); };
  P.setQuery = function (q) {
    this.q = (q || '').toLowerCase().trim();
    var self = this;
    if (!this.q) { this.hl = null; } else {
      this.hl = {};
      this.nodes.forEach(function (n) { if (n.label.toLowerCase().indexOf(self.q) > -1) self.hl[n.id] = 1; });
      if (!Object.keys(this.hl).length) this.hl = { __none: 1 };
    }
    this.kick();
  };
  P.setPath = function (ids, animate) {
    if (!ids || ids.length < 2) { this.path = null; this.kick(); return; }
    var self = this, walk = [ids[0]];
    for (var i = 1; i < ids.length; i++) {
      var seg = this.shortest(ids[i - 1], ids[i]);
      for (var j = 1; j < seg.length; j++) walk.push(seg[j]);
    }
    this.path = { ids: ids, walk: walk.map(function (id) { return self.map[id]; }).filter(Boolean) };
    var len = 0, lens = [0];
    for (var k = 1; k < this.path.walk.length; k++) { var a = this.path.walk[k - 1], b = this.path.walk[k]; len += Math.hypot(b.x - a.x, b.y - a.y); lens.push(len); }
    this.path.len = len; this.path.lens = lens; this.pathT0 = performance.now(); this.path.animate = animate !== false && !NX.reducedMotion();
    this.hl = ids.reduce(function (m, i) { m[i] = 1; return m; }, {});
    this.kick();
  };
  P.shortest = function (a, b) { // BFS, path of node ids
    if (a === b) return [a];
    var prev = {}, q = [a], seen = {}; seen[a] = 1;
    while (q.length) {
      var x = q.shift();
      if (x === b) break;
      var nb = this.adj[x] || [];
      for (var i = 0; i < nb.length; i++) if (!seen[nb[i]]) { seen[nb[i]] = 1; prev[nb[i]] = x; q.push(nb[i]); }
    }
    if (!seen[b]) return [a, b];
    var out = [b]; while (out[0] !== a) out.unshift(prev[out[0]]); return out;
  };
  /* what is tied to a node within two steps. The person is left out as a stepping stone, because everything links to them. */
  P.reach = function (id) {
    var n = this.map[id]; if (!n || n.type === 'person') return null;
    var person = null, d = {}, q = [id], r1 = [], r2 = [], self = this, far = 0;
    this.nodes.forEach(function (x) { if (x.type === 'person') person = x.id; });
    d[id] = 0;
    while (q.length) {
      var x = q.shift(); if (d[x] >= 2) continue;
      (this.adj[x] || []).forEach(function (y) {
        if (y === person || d[y] !== undefined) return;
        d[y] = d[x] + 1; (d[y] === 1 ? r1 : r2).push(y); q.push(y);
        far = Math.max(far, Math.hypot(self.map[y].x - n.x, self.map[y].y - n.y));
      });
    }
    return { d: d, r1: r1, r2: r2, far: far };
  };
  /* quiet = true selects without the fade-in or a camera move (used when the page selects for you) */
  P.select = function (id, center, quiet) {
    var prev = this.sel;
    this.sel = id && this.map[id] ? id : null;
    this.rings = this.sel ? this.reach(this.sel) : null;
    this.selT0 = performance.now(); this.selAnim = !!this.sel && !quiet && !NX.reducedMotion();
    if (this.o.camera) {
      if (!quiet) {
        if (this.sel) { var to = this.frameIds([this.sel].concat(this.adj[this.sel] || []), { maxRel: 1.9, minRel: 0.7 }); if (to) { this.zoomed = true; this.flyTo(to, 950); } }
        else if (prev && this.zoomed && !this.sim) this.fit();
      }
    } else if (center && this.sel) { var n = this.map[this.sel]; this.tx = this.w / 2 - n.x * this.k; this.ty = this.h / 2 - n.y * this.k; }
    if (this.o.onSelect) this.o.onSelect(this.sel);
    this.kick();
  };
  /* the "what if I lost this" picture: sim = { roots: [ids], d: { id: steps out } }. null puts the map back. */
  /* inside a simulation: stress one step of the plan, so the records it touches stand out */
  P.setSimFocus = function (ids) { this.simFocus = ids && ids.length ? ids.reduce(function (m, i) { m[i] = 1; return m; }, {}) : null; this.kick(); };
  P.setSim = function (sim, quiet) {
    if (!sim) { this.sim = null; this.kick(); return; }
    var r = {}; sim.roots.forEach(function (i) { r[i] = 1; });
    this.sim = { roots: r, d: sim.d, t0: performance.now(), quiet: !!quiet };
    var ids = Object.keys(sim.d).filter(function (i) { return sim.d[i] !== undefined; });
    if (this.o.camera && !quiet) { var to = this.frameIds(ids, { maxRel: 1.5, minRel: 0.6, padX: 70, padY: 52 }); if (to) { this.zoomed = true; this.flyTo(to, 1000); } }
    this.kick();
  };
  P.setPaused = function (p) { this.paused = p; if (!p) this.kick(); };

  /* ---------- interaction ---------- */
  P.hit = function (px, py) {
    var w = this.toWorld(px, py), vis = this.visible, nm = this.nodeMul();
    for (var i = this.nodes.length - 1; i >= 0; i--) {
      var n = this.nodes[i]; if (vis && !vis[n.type]) continue;
      var r = Math.max(n.r * nm + 3, 9 / this.k);
      if ((w.x - n.x) * (w.x - n.x) + (w.y - n.y) * (w.y - n.y) <= r * r) return n;
    }
    return null;
  };
  P.bind = function () {
    var self = this, c = this.c;
    function pos(e) { var r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    c.addEventListener('pointerdown', function (e) {
      var p = pos(e), n = self.hit(p.x, p.y); self.moved = false; self.cam = null;
      c.setPointerCapture(e.pointerId);
      if (n) { self.drag = { n: n, tx: n.x, ty: n.y, warm: false }; n.fixed = true; } else self.pan = { x: p.x, y: p.y, tx: self.tx, ty: self.ty };
    });
    c.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (self.drag) {
        var w = self.toWorld(p.x, p.y), dg = self.drag; dg.tx = w.x; dg.ty = w.y; self.moved = true;
        if (NX.reducedMotion()) { dg.n.x = w.x; dg.n.y = w.y; self.draw(); }  /* nothing eases: just this node follows */
        else { if (!dg.warm) { dg.warm = true; self.alphaTarget = 0.3; } self.alpha = Math.max(self.alpha, 0.3); self.kick(); }
      } else if (self.pan) {
        if (Math.abs(p.x - self.pan.x) + Math.abs(p.y - self.pan.y) > 3) self.moved = true;
        self.tx = self.pan.tx + (p.x - self.pan.x); self.ty = self.pan.ty + (p.y - self.pan.y); self.draw();
      } else if (e.pointerType !== 'touch') {
        var h = self.hit(p.x, p.y), id = h ? h.id : null;
        if (id !== self.hover) { self.hover = id; c.style.cursor = id ? 'pointer' : (self.o.zoom ? 'grab' : 'default'); if (self.o.onHover) self.o.onHover(id, h, p); self.draw(); }
      }
    });
    function up(e) {
      var p = pos(e);
      if (self.drag) {
        var n = self.drag.n; n.fixed = false; self.alphaTarget = 0; self.drag = null;
        if (!self.moved) self.select(n.id); else self.reheat(0.3); /* let go: the map settles around where the node was dropped */
      }
      else if (self.pan) { if (!self.moved) self.select(null); self.pan = null; }
      try { c.releasePointerCapture(e.pointerId); } catch (x) {}
    }
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', function () { if (self.hover) { self.hover = null; if (self.o.onHover) self.o.onHover(null); self.draw(); } });
    if (this.o.zoom) {
      c.style.cursor = 'grab';
      c.addEventListener('wheel', function (e) { e.preventDefault(); var p = pos(e); self.cam = null; self.zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, p.x, p.y); }, { passive: false });
      c.addEventListener('dblclick', function () { self.fit(); });
    }
    c.addEventListener('keydown', function (e) { if (e.key === '+' || e.key === '=') self.zoomBy(1.2); if (e.key === '-') self.zoomBy(1 / 1.2); if (e.key === '0') self.fit(); if (e.key === 'Escape' && self.sel) self.select(null); });
  };

  /* ---------- loop ---------- */
  P.kick = function () {
    if (this.raf) return;
    var self = this;
    this.raf = requestAnimationFrame(function loop(ts) {
      self.raf = 0;
      var live = self.onScreen && !document.hidden;
      var simming = live && (self.alpha > ALPHA_MIN || self.alphaTarget > 0) && !self.paused;
      if (simming) {
        /* a fixed 60 Hz physics clock, so a 120 Hz screen does not run the map twice as fast */
        self.acc += self.last ? Math.min(ts - self.last, 50) : TICK; self.last = ts;
        var n = 0; while (self.acc >= TICK && n < 3) { self.tick(); self.acc -= TICK; n++; }
        if (n === 3) self.acc = 0;
        if (self.alpha <= ALPHA_MIN && !self.alphaTarget) self.alpha = 0;
      } else { self.last = 0; self.acc = 0; }
      if (live) self.stepCam();
      var now = performance.now(), red = NX.reducedMotion();
      var pathLive = self.path && self.path.animate && (now - self.pathT0) < 2600;
      var ambient = self.o.ambient && !red;
      var fading = self.selAnim && (now - self.selT0) < 600;
      var flowing = self.o.flow && !red && (self.sim || self.sel);
      var simLive = self.sim && !red;
      if (live) self.draw(ts);
      if (live && (simming || pathLive || ambient || fading || self.cam || flowing || simLive)) self.kick();
    });
  };

  /* ---------- drawing ---------- */
  function ez(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return 1 - Math.pow(1 - x, 3); }
  function ss(a, b, x) { x = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return x * x * (3 - 2 * x); }
  function lerp(a, b, u) { return a + (b - a) * u; }
  /* a lighter shade of a colour, for the lights that run along a link */
  function tint(c, f) {
    var m = /^#([0-9a-f]{6})$/i.exec(c || ''); if (!m) return c;
    var v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
    return 'rgb(' + Math.round(r + (255 - r) * f) + ',' + Math.round(g + (255 - g) * f) + ',' + Math.round(b + (255 - b) * f) + ')';
  }
  P.draw = function (ts) {
    var ctx = this.ctx, k = this.k, col = this.col, vis = this.visible, hl = this.hl, sel = this.sel, hov = this.hover, sim = this.sim, i, n;
    if (!this.w) return;
    this.t = ts || this.t;
    var now = performance.now(), red = NX.reducedMotion(), amb = this.o.ambient && !red, T = this.t, nm = this.nodeMul(), rel = k / (this.k0 || 1);
    var drift = this.o.drift / Math.max(this.o.camera ? rel : 1, 1);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.save(); ctx.translate(this.tx, this.ty); ctx.scale(k, k);
    var focus = sim ? null : (sel || hov), nb = {};
    if (focus) { nb[focus] = 1; (this.adj[focus] || []).forEach(function (x) { nb[x] = 1; }); }
    var sf = sel && !sim ? (this.selAnim ? ez((now - this.selT0) / 550) : 1) : 0;      /* how far the choice has faded in */
    var sp = sim ? (red || sim.quiet ? 1 : NX.clamp((now - sim.t0) / 1600, 0, 1)) : 0;   /* how far the wave has spread */
    var simD = sim ? sim.d : null, sfoc = sim ? this.simFocus : null;
    function ox(n) { return amb && n.type !== 'person' ? Math.sin(T * 0.0007 + n.ph) * drift : 0; }
    function oy(n) { return amb && n.type !== 'person' ? Math.cos(T * 0.0006 + n.ph * 1.3) * drift : 0; }
    function alphaOf(n) {
      if (sim) {
        var d = simD[n.id], dim = ez(sp * 3.5);
        if (n.type === 'person') return lerp(1, 0.6, dim);
        if (d === undefined) return lerp(1, 0.12, dim);
        if (sfoc && !sfoc[n.id] && d > 0) return lerp(1, 0.3, dim);
        return d === 0 ? 1 : d === 1 ? 1 : lerp(1, 0.8, dim);
      }
      if (hl) return hl[n.id] ? 1 : 0.2;
      if (focus) return nb[n.id] ? 1 : lerp(1, sel ? 0.14 : 0.2, sel ? sf : 1);
      return 1;
    }
    // edges
    ctx.lineCap = 'round';
    var flows = [], fn = focus ? this.map[focus] : null, fcol = fn ? fn.color : col.brand;
    for (i = 0; i < this.edges.length; i++) {
      var e = this.edges[i];
      if (vis && (!vis[e.a.type] || !vis[e.b.type])) continue;
      var al = 0.17, lw = 1, c = col.ink;
      if (sim) {
        var da = simD[e.a.id], db = simD[e.b.id];
        if (da !== undefined && db !== undefined && Math.abs(da - db) <= 1) {
          var dd = Math.max(da, db), wv = dd <= 1 ? ez((sp - 0.05) / 0.4) : ez((sp - 0.42) / 0.5);
          al = lerp(0.17, 0.9, wv); lw = 1 + 0.9 * wv; c = dd <= 1 ? col.signal : col.warm;
          if (wv > 0.02 && !(da === db && dd > 1)) flows.push({ e: e, from: da <= db ? e.a : e.b, to: da <= db ? e.b : e.a, col: c, act: wv });
        } else al = lerp(0.17, 0.04, ez(sp * 3.5));
      } else if (hl) {
        var on1 = focus && (e.a.id === focus || e.b.id === focus), dim1 = !(hl[e.a.id] && hl[e.b.id]);
        al = dim1 ? 0.05 : on1 ? 0.95 : 0.2; if (on1) { c = fcol; lw = 1.6; }
      } else if (focus) {
        var on = e.a.id === focus || e.b.id === focus, f = sel ? sf : 1;
        al = on ? lerp(0.17, sel ? 0.95 : 0.85, f) : lerp(0.17, sel ? 0.045 : 0.06, f);
        if (on) { c = fcol; lw = 1 + (sel ? 0.9 : 0.6) * f; if (sel && this.o.flow) flows.push({ e: e, from: fn, to: e.a === fn ? e.b : e.a, col: tint(fcol, 0.4), act: sf }); }
      }
      ctx.globalAlpha = al; ctx.strokeStyle = c; ctx.lineWidth = lw / k;
      ctx.beginPath(); ctx.moveTo(e.a.x + ox(e.a), e.a.y + oy(e.a)); ctx.lineTo(e.b.x + ox(e.b), e.b.y + oy(e.b)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // lights running along the links: three to a link, out from the chosen record
    if (flows.length && this.o.flow) {
      for (i = 0; i < flows.length; i++) {
        var fl = flows[i], ax = fl.from.x + ox(fl.from), ay = fl.from.y + oy(fl.from), bx = fl.to.x + ox(fl.to), by = fl.to.y + oy(fl.to);
        ctx.fillStyle = fl.col;
        for (var j = 0; j < 3; j++) {
          var ph = red ? (j + 0.5) / 3 : ((((now / 1000) * 0.5 + j / 3 + i * 0.21) % 1) + 1) % 1, pa = fl.act * Math.sin(Math.PI * ph), px = ax + (bx - ax) * ph, py = ay + (by - ay) * ph;
          ctx.globalAlpha = pa * 0.3; ctx.beginPath(); ctx.arc(px, py, 6 / k, 0, TWO_PI); ctx.fill();
          ctx.globalAlpha = pa; ctx.beginPath(); ctx.arc(px, py, 2.4 / k, 0, TWO_PI); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
    // traced path
    if (this.path && this.path.walk.length > 1) {
      var w = this.path.walk, prog = 1, el = now - this.pathT0;
      if (this.path.animate) prog = NX.clamp(el / 1800, 0, 1);
      var tl = this.path.len * (1 - Math.pow(1 - prog, 2.2));
      ctx.strokeStyle = col.brand; ctx.lineWidth = 3 / Math.max(k, 0.8); ctx.shadowColor = col.brand; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.moveTo(w[0].x + ox(w[0]), w[0].y + oy(w[0]));
      var px2 = w[0].x, py2 = w[0].y;
      for (i = 1; i < w.length; i++) {
        var L0 = this.path.lens[i - 1], L1 = this.path.lens[i];
        if (tl >= L1) { px2 = w[i].x + ox(w[i]); py2 = w[i].y + oy(w[i]); ctx.lineTo(px2, py2); }
        else { var f2 = (tl - L0) / ((L1 - L0) || 1); px2 = w[i - 1].x + (w[i].x - w[i - 1].x) * f2; py2 = w[i - 1].y + (w[i].y - w[i - 1].y) * f2; ctx.lineTo(px2, py2); break; }
      }
      ctx.stroke(); ctx.shadowBlur = 0;
      if (prog < 1) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px2, py2, 4.5 / Math.max(k, 0.8), 0, TWO_PI); ctx.fill(); }
    }
    // nodes: two soft halos, the disc, and a ring on the chosen one
    var order = this.nodes.slice().sort(function (a, b) { return (b.id === focus) - (a.id === focus) || a.r - b.r; }).reverse();
    var pathIds = this.path ? this.path.ids.reduce(function (m, x) { m[x] = 1; return m; }, {}) : null, na = {};
    for (i = 0; i < order.length; i++) {
      n = order[i];
      if (vis && !vis[n.type]) continue;
      var al2 = alphaOf(n); na[n.id] = al2;
      var x = n.x + ox(n), y = n.y + oy(n), r = n.r * nm, hv = n.id === hov && !sim ? 1.7 : 1, lit = (pathIds && pathIds[n.id]) || (hl && hl[n.id] && this.q) ? 1.6 : 1;
      ctx.fillStyle = n.color;
      ctx.globalAlpha = al2 * 0.07 * hv * lit; ctx.beginPath(); ctx.arc(x, y, r * 3.4, 0, TWO_PI); ctx.fill();
      ctx.globalAlpha = al2 * 0.14 * hv * lit; ctx.beginPath(); ctx.arc(x, y, r * 2.1, 0, TWO_PI); ctx.fill();
      if (sim && sim.roots[n.id]) { /* the lost record glows in the alert colour, and a ring keeps going out from it */
        ctx.fillStyle = col.signal; ctx.globalAlpha = 0.16 * ez(sp * 3); ctx.beginPath(); ctx.arc(x, y, r * 4.2, 0, TWO_PI); ctx.fill(); ctx.fillStyle = n.color;
      }
      ctx.globalAlpha = al2; ctx.beginPath(); ctx.arc(x, y, r, 0, TWO_PI); ctx.fill();
      if (n.id === sel && !sim) { ctx.globalAlpha = 0.85 * sf; ctx.lineWidth = 1.5 / k; ctx.strokeStyle = col.ink; ctx.beginPath(); ctx.arc(x, y, r + 7, 0, TWO_PI); ctx.stroke(); }
      if (sim) {
        var d0 = simD[n.id];
        if (d0 === 0) {
          ctx.strokeStyle = col.signal; ctx.lineWidth = 1.8 / k; ctx.globalAlpha = 0.95; ctx.beginPath(); ctx.arc(x, y, r + 7, 0, TWO_PI); ctx.stroke();
          if (!red) { var pu = ((now / 1700) % 1); ctx.globalAlpha = 0.5 * (1 - pu); ctx.lineWidth = 1.4 / k; ctx.beginPath(); ctx.arc(x, y, r + 7 + 26 * pu, 0, TWO_PI); ctx.stroke(); }
        } else if (d0 === 1) { ctx.strokeStyle = col.signal; ctx.lineWidth = 1.4 / k; ctx.globalAlpha = 0.75 * ez((sp - 0.12) / 0.4); ctx.beginPath(); ctx.arc(x, y, r + 5, 0, TWO_PI); ctx.stroke(); }
        else if (d0 === 2) { ctx.strokeStyle = col.warm; ctx.lineWidth = 1.2 / k; ctx.globalAlpha = 0.6 * ez((sp - 0.45) / 0.5); ctx.beginPath(); ctx.arc(x, y, r + 4, 0, TWO_PI); ctx.stroke(); }
        if (sfoc && sfoc[n.id] && d0 !== undefined) { ctx.strokeStyle = col.ink; ctx.lineWidth = 1.5 / k; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(x, y, r + (d0 === 0 ? 12 : 9), 0, TWO_PI); ctx.stroke(); }
      }
    }
    ctx.globalAlpha = 1;
    // labels
    var mode = this.o.labels;
    if (mode !== 'none') {
      ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      var zoomShow = this.o.camera ? ss(1.35, 1.85, rel) : (k > 2.2 ? 1 : 0), hubDeg = this.o.hubDeg, fade = sel && !sim ? sf : 1;
      // most important first, so a crowded neighbourhood keeps the labels that matter and skips the ones that would sit on top of another
      var lorder = order.slice().sort(function (a, b) { return ((b.id === focus) - (a.id === focus)) || ((b.type === 'person') - (a.type === 'person')) || (b.r - a.r); }), taken = [];
      var discs = order.filter(function (m) { return !vis || vis[m.type]; }).map(function (m) { var rr = m.r * nm; return { id: m.id, x0: m.x + ox(m) - rr - 3, x1: m.x + ox(m) + rr + 3, y0: m.y + oy(m) - rr - 3, y1: m.y + oy(m) + rr + 3 }; });
      var onDisc = function (r, me) { for (var q = 0; q < discs.length; q++) { var t = discs[q]; if (t.id !== me.id && r.x0 < t.x1 && r.x1 > t.x0 && r.y0 < t.y1 && r.y1 > t.y0) return true; } return false; };
      var clear = function (r) { for (var q = 0; q < taken.length; q++) { var t = taken[q]; if (r.x0 < t.x1 && r.x1 > t.x0 && r.y0 < t.y1 && r.y1 > t.y0) return false; } return true; };
      var lo = (6 - this.tx) / k, hi = (this.w - 6 - this.tx) / k; /* the visible strip, in map units: a name never runs off the canvas */
      for (i = 0; i < lorder.length; i++) {
        n = lorder[i]; if (vis && !vis[n.type]) continue;
        var la = 0, isNb = focus && nb[n.id];
        if (sim) { var ds = simD[n.id]; la = ds === undefined ? 0 : ds <= 1 ? ez((sp - 0.05) / 0.35) : ez((sp - 0.5) / 0.4) * 0.9; if (n.type === 'person') la = 1; if (mode === 'always') la = Math.max(la, 1); }
        else if (n.type === 'person' || n.id === focus || mode === 'always' || (pathIds && pathIds[n.id]) || (hl && hl[n.id] && this.q)) la = 1;
        else {
          if (mode === 'auto') la = Math.max(((n.deg >= hubDeg || n.type === 'contact') && !hl) ? 1 : 0, zoomShow);
          if (isNb) la = Math.max(la, fade);
        }
        if (la < 0.02 || (hl && !hl[n.id] && n.id !== focus)) continue;
        var fs = Math.round(NX.clamp(11.5 / Math.max(k, 0.75), 3, 15) * 10) / 10; /* about 11.5px on screen at any zoom */
        ctx.font = (n.type === 'person' ? '600 ' : '500 ') + fs + 'px Inter, system-ui, sans-serif';
        var nx = n.x + ox(n), ny = n.y + oy(n), rr2 = n.r * nm, tw = ctx.measureText(n.label).width, tx, ty, rect, placed = false, tries = isNb && n.type !== 'person' ? [0, 1] : [0];
        for (var tt = 0; tt < tries.length && !placed; tt++) {
          if (tries[tt] === 0) { /* under the record, as in the prototype */
            tx = NX.clamp(nx, lo + tw / 2 + 2, Math.max(lo + tw / 2 + 2, hi - tw / 2 - 2)); ty = ny + rr2 + 6 + fs / 2; ctx.textAlign = 'center';
            rect = { x0: tx - tw / 2 - 3, x1: tx + tw / 2 + 3, y0: ty - fs / 2 - 3, y1: ty + fs / 2 + 3 };
          } else { /* a crowded neighbourhood puts the name to the side, away from the chosen record */
            var side = fn && nx >= fn.x ? 1 : -1;
            if (side > 0 ? nx + rr2 + 5 + tw + 2 > hi : nx - rr2 - 5 - tw - 2 < lo) side = -side;
            tx = nx + side * (rr2 + 5); ty = ny; ctx.textAlign = side > 0 ? 'left' : 'right';
            rect = { x0: side > 0 ? tx - 2 : tx - tw - 2, x1: side > 0 ? tx + tw + 2 : tx + 2, y0: ty - fs / 2 - 3, y1: ty + fs / 2 + 3 };
          }
          placed = mode === 'always' || n.id === focus || n.type === 'person' || (clear(rect) && (n.type === 'contact' || !onDisc(rect, n)));
        }
        if (!placed) continue; /* a name never prints over another record or another name */
        taken.push(rect);
        var la2 = la * (na[n.id] === undefined ? 1 : na[n.id]);
        ctx.globalAlpha = la2; ctx.lineWidth = 3.5 / Math.max(k, 0.75); ctx.strokeStyle = col.bg; ctx.strokeText(n.label, tx, ty);
        ctx.fillStyle = col.ink; ctx.fillText(n.label, tx, ty);
      }
      ctx.globalAlpha = 1;
      // relation labels on the focused node: on the far side of each link, longest links first, and never on top of a name or another relation
      if (focus && fn && this.o.edgeLabels && k > 0.8) {
        var fe = 10.5 / Math.max(k, 0.9); ctx.font = '500 ' + Math.round(fe) + 'px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
        var rels = [];
        for (i = 0; i < this.edges.length; i++) {
          var ed = this.edges[i]; if (ed.a.id !== focus && ed.b.id !== focus) continue;
          if (vis && (!vis[ed.a.type] || !vis[ed.b.type])) continue;
          var o2 = ed.a.id === focus ? ed.b : ed.a; rels.push({ rel: ed.rel, o: o2, len: Math.hypot(o2.x - fn.x, o2.y - fn.y) });
        }
        rels.sort(function (a, b) { return b.len - a.len; });
        for (i = 0; i < rels.length; i++) {
          var rr = rels[i]; if (rr.len * k < 56) continue;
          var mx = fn.x + (rr.o.x - fn.x) * 0.58, my = fn.y + (rr.o.y - fn.y) * 0.58, rw = ctx.measureText(rr.rel).width, rrect = { x0: mx - rw / 2 - 2, x1: mx + rw / 2 + 2, y0: my - fe / 2 - 1, y1: my + fe / 2 + 1 };
          if (!clear(rrect)) continue;
          taken.push(rrect);
          ctx.strokeStyle = col.bg; ctx.lineWidth = 4 / k; ctx.strokeText(rr.rel, mx, my);
          ctx.fillStyle = col.ink2; ctx.fillText(rr.rel, mx, my);
        }
      }
    }
    ctx.restore();
  };

  P.destroy = function () {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); if (this.io) this.io.disconnect();
    document.removeEventListener('nx:theme', this.themeFn); document.removeEventListener('visibilitychange', this.visFn);
  };

  NX.Graph = Graph;
})();
