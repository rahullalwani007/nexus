/* NEXUS — core utilities: DOM helpers, theme, storage, session, toast, dialogs, SHA-256 */
(function () {
  var NX = (window.NX = window.NX || {});

  /* ---------- base path: the server serves everything from the root ---------- */
  NX.base = NX.base || '/';
  NX.go = NX.go || function (path) { location.href = '/' + String(path).replace(/^\//, ''); };

  /* ---------- DOM helpers ---------- */
  NX.$ = function (s, r) { return (r || document).querySelector(s); };
  NX.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  NX.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  NX.h = function (html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  NX.sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  NX.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  NX.debounce = function (fn, ms) {
    var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms || 150); };
  };
  /* true from the second app page a tab opens: pages then appear at once instead of replaying their entrance */
  NX.calm = !!window.__nxCalm;
  NX.reducedMotion = function () {
    return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  };
  NX.rng = function (seed) { // deterministic pseudo-random
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  /* ---------- storage (always guarded) ---------- */
  NX.ls = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var mem = null;
  NX.store = {
    key: 'nx.state.v1',
    all: function () { if (!mem) mem = NX.ls.get(this.key, {}) || {}; return mem; },
    get: function (k, d) { var s = this.all(); return k in s ? s[k] : d; },
    set: function (k, v) {
      var s = this.all(); s[k] = v; NX.ls.set(this.key, s);
      document.dispatchEvent(new CustomEvent('nx:state', { detail: { key: k, value: v } }));
    },
    reset: function () { mem = {}; NX.ls.del(this.key); }
  };
  window.addEventListener('storage', function (e) {
    if (e.key === NX.store.key) { mem = null; document.dispatchEvent(new CustomEvent('nx:state', { detail: { key: '*', external: true } })); }
  });

  /* ---------- theme ---------- */
  NX.theme = {
    get: function () { return document.documentElement.getAttribute('data-theme') || 'light'; },
    set: function (t) {
      document.documentElement.setAttribute('data-theme', t);
      try { localStorage.setItem('nx.theme', t); } catch (e) {}
      document.dispatchEvent(new CustomEvent('nx:theme', { detail: t }));
    },
    toggle: function () { this.set(this.get() === 'dark' ? 'light' : 'dark'); }
  };

  /* ---------- roles (the signed-in user itself comes from the server: see data.js) ---------- */
  NX.roles = {
    owner: { label: 'Owner', home: 'app/dashboard.html' },
    contact: { label: 'Trusted contact', home: 'app/shared.html' },
    admin: { label: 'Administrator', home: 'app/admin.html' }
  };
  NX.flash = {
    set: function (m) { try { sessionStorage.setItem('nx.flash', m); } catch (e) { /* ignore */ } },
    take: function () { try { var m = sessionStorage.getItem('nx.flash'); sessionStorage.removeItem('nx.flash'); return m; } catch (e) { return null; } }
  };

  /* ---------- formatting ---------- */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  NX.today = function () { var d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  NX.inDays = function (n) { var d = NX.today(); d.setDate(d.getDate() + n); return d; };
  NX.fmtDate = function (d) { d = new Date(d); return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); };
  NX.fmtShort = function (d) { d = new Date(d); return d.getDate() + ' ' + MON[d.getMonth()]; };
  NX.fmtTime = function (d) { d = new Date(d); var h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h < 12 ? 'AM' : 'PM'); };
  NX.daysUntil = function (d) { return Math.round((new Date(d).setHours(0, 0, 0, 0) - NX.today().getTime()) / 86400000); };
  NX.relTime = function (ts) {
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    var n;
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) { n = Math.round(s / 3600); return n + (n === 1 ? ' hour ago' : ' hours ago'); }
    if (s < 86400 * 30) { n = Math.round(s / 86400); return n + (n === 1 ? ' day ago' : ' days ago'); }
    return NX.fmtDate(ts);
  };
  NX.dueText = function (days) {
    if (days < 0) return 'Expired ' + Math.abs(days) + 'd ago';
    if (days === 0) return 'Due today';
    if (days < 60) return 'In ' + days + ' days';
    if (days < 365) return 'In ' + Math.round(days / 30) + ' months';
    return 'In ' + (days / 365).toFixed(1).replace('.0', '') + ' yrs';
  };
  NX.dueTone = function (days) { return days < 0 ? 'danger' : days <= 45 ? 'warn' : days <= 120 ? 'info' : 'ok'; };
  NX.initials = function (n) { return String(n).replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase(); };
  NX.hue = function (str) { var h = 0; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360; return h; };
  NX.avatar = function (name, size) {
    var hu = NX.hue(name), s = size || 36;
    return '<span class="avatar" style="width:' + s + 'px;height:' + s + 'px;font-size:' + Math.round(s * 0.38) + 'px;--h:' + hu + '">' + NX.esc(NX.initials(name)) + '</span>';
  };

  /* A small menu that opens at the button that asked for it. items: [{ label, lead (html), tick, sep, href, onClick }].
     Arrow keys move, Enter picks, Escape or a click elsewhere closes it and focus goes back to the button. One menu at a time. */
  /* a popover that opens from inside a modal dialog has to live inside it: the dialog sits on the browser's top layer, above anything added to the body */
  function modalHost() { var m = null; try { m = document.querySelector('dialog:modal'); } catch (e) { /* older browser */ } return m || document.body; }
  NX.modalHost = modalHost;
  var openMenu = null;
  NX.menu = function (anchor, items, opt) {
    opt = opt || {};
    if (openMenu) openMenu.close(true);
    var el = document.createElement('div'), prevFocus = document.activeElement, done = false;
    el.className = 'menu'; el.setAttribute('role', 'menu'); if (opt.label) el.setAttribute('aria-label', opt.label);
    var html = '', sepOpen = false;
    items.forEach(function (it, i) {
      if (it.sep && !sepOpen) { html += '<div class="menu-sep">'; sepOpen = true; }
      var tag = it.href ? 'a' : 'button', attrs = it.href ? ' href="' + NX.esc(it.href) + '"' + (it.download ? ' download' : '') + (/^https?:/.test(it.href) ? ' target="_blank" rel="noopener"' : '') : ' type="button"';
      html += '<' + tag + ' role="menuitem" tabindex="-1" data-i="' + i + '"' + attrs + '>' + (it.lead || '') + '<span class="grow">' + NX.esc(it.label) + '</span>' + (it.tick ? '<span class="tick">' + NX.icon('check', 15) + '</span>' : '') + '</' + tag + '>';
    });
    el.innerHTML = html + (sepOpen ? '</div>' : '');
    modalHost().appendChild(el);
    var r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    var left = opt.align === 'left' ? r.left : r.right - w + (opt.dx == null ? 4 : opt.dx);
    left = Math.max(12, Math.min(left, vw - w - 12));
    var top = r.top - 8 + (opt.dy || 0), up = false;
    if (top + h > vh - 12) { top = r.bottom + 8 - h + (opt.dy || 0); up = true; if (top < 12) top = Math.max(12, vh - h - 12); }
    el.style.left = left + 'px'; el.style.top = top + 'px'; if (up) el.classList.add('up');
    var btns = Array.prototype.slice.call(el.querySelectorAll('[role=menuitem]'));
    function close(quiet) {
      if (done) return; done = true; openMenu = null;
      document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', close); window.removeEventListener('scroll', onScroll, true);
      el.remove(); if (!quiet && prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
    }
    function onScroll(e) { if (el.contains(e.target)) return; var a = anchor.getBoundingClientRect(); if (!document.contains(anchor) || Math.abs(a.top - r.top) > 1 || Math.abs(a.left - r.left) > 1) close(true); } /* only when the button it hangs from has moved */
    function away(e) { if (!el.contains(e.target)) close(e.target === anchor || anchor.contains(e.target) ? false : true); }
    function key(e) {
      var k = e.key, at = btns.indexOf(document.activeElement);
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); btns[(at + (k === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length].focus(); }
      else if (k === 'Home' || k === 'End') { e.preventDefault(); btns[k === 'Home' ? 0 : btns.length - 1].focus(); }
      else if (k === 'Tab') close(true);
    }
    btns.forEach(function (b) {
      b.addEventListener('click', function (e) {
        var it = items[+b.dataset.i]; if (!b.getAttribute('href')) e.preventDefault();
        close(true); if (it.onClick) it.onClick(it);
      });
    });
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key, true); window.addEventListener('resize', close); window.addEventListener('scroll', onScroll, true);
    var first = btns.filter(function (b, i) { return items[i].tick; })[0] || btns[0]; if (first && opt.focus !== false) first.focus({ preventScroll: true });
    openMenu = { close: close, el: el };
    return openMenu;
  };

  /* ---------- count-up ---------- */
  NX.countUp = function (el, to, opt) {
    opt = opt || {};
    var dur = opt.dur || 900, dec = opt.decimals || 0, suf = opt.suffix || '', pre = opt.prefix || '';
    var from = opt.from || 0;
    if (NX.reducedMotion()) { el.textContent = pre + to.toFixed(dec) + suf; return; }
    var t0 = performance.now();
    (function step(t) {
      var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = pre + (from + (to - from) * e).toFixed(dec) + suf;
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  };

  /* ---------- typewriter ---------- */
  NX.type = function (el, text, speed) {
    return new Promise(function (resolve) {
      if (NX.reducedMotion()) { el.textContent = text; return resolve(); }
      var i = 0, sp = speed || 14;
      (function tick() {
        el.textContent = text.slice(0, ++i);
        if (i < text.length) setTimeout(tick, sp); else resolve();
      })();
    });
  };

  /* ---------- toast ---------- */
  NX.toast = function (msg, opt) {
    opt = opt || {};
    var box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    var icons = { ok: 'check-circle', warn: 'alert', err: 'alert-circle', info: 'info' };
    var t = NX.h('<div class="toast ' + (opt.type || 'ok') + '">' + NX.icon(opt.icon || icons[opt.type || 'ok'], 18) + '<span>' + msg + '</span></div>');
    box.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('in'); });
    setTimeout(function () { t.classList.remove('in'); setTimeout(function () { t.remove(); }, 250); }, opt.duration || 3200);
  };

  /* ---------- dialogs (native <dialog>: focus trap + ESC for free) ---------- */
  var dlgN = 0;
  NX.dialog = function (o) {
    var d = document.createElement('dialog'), tid = 'dlg-t' + (++dlgN);
    d.className = 'dlg ' + (o.drawer ? 'drawer ' : '') + (o.size || ''); d.setAttribute('aria-labelledby', tid);
    var acts = (o.actions || []).map(function (a, i) {
      return '<button type="button" class="btn ' + (a.kind || 'ghost') + '" data-act="' + i + '">' + a.label + '</button>';
    }).join('');
    d.innerHTML =
      '<div class="dlg-head"><div><h3 id="' + tid + '">' + (o.title || '') + '</h3>' + (o.sub ? '<p class="muted">' + o.sub + '</p>' : '') + '</div>' +
      '<button type="button" class="icon-btn" data-close aria-label="Close">' + NX.icon('x', 18) + '</button></div>' +
      '<div class="dlg-body"></div>' + (acts ? '<div class="dlg-foot">' + acts + '</div>' : '');
    var body = d.querySelector('.dlg-body');
    if (typeof o.body === 'string') body.innerHTML = o.body; else if (o.body) body.appendChild(o.body);
    document.body.appendChild(d);
    NX.hydrateIcons(d);
    var api = {
      el: d, body: body,
      close: function () { d.classList.add('out'); setTimeout(function () { try { d.close(); } catch (e) {} d.remove(); if (o.onClose) o.onClose(); }, 160); }
    };
    d.addEventListener('click', function (e) {
      if (e.target === d || e.target.closest('[data-close]')) return api.close();
      var b = e.target.closest('[data-act]');
      if (b) {
        var a = o.actions[+b.getAttribute('data-act')];
        var r = a.onClick ? a.onClick(api, b) : null;
        if (!a.keepOpen && r !== false) api.close();
      }
    });
    d.addEventListener('cancel', function (e) { e.preventDefault(); api.close(); });
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    if (o.onOpen) o.onOpen(api);
    return api;
  };
  NX.confirm = function (o) {
    return new Promise(function (resolve) {
      var done = false;
      NX.dialog({
        title: o.title, size: 'sm', body: '<p class="muted" style="font-size:15px">' + o.text + '</p>',
        onClose: function () { if (!done) resolve(false); },
        actions: [
          { label: 'Cancel', kind: 'ghost' },
          { label: o.confirmLabel || 'Confirm', kind: o.danger ? 'danger' : 'primary', onClick: function () { done = true; resolve(true); } }
        ]
      });
    });
  };

  /* ---------- public pages: the calls to action follow the server (signed in, demo on or off) ---------- */
  NX.adaptCta = function () {
    var $$ = NX.$$, $ = NX.$;
    var B = NX.boot || {}, u = B.user, demo = !!(B.config && B.config.demo), home = u ? '/' + NX.roles[u.role].home : '';
    $$('a[href*="demo="]').forEach(function (a) {
      if (!document.contains(a)) return;
      if (u || !demo) { var col = a.closest('div'); if (col && col.querySelector('h4') && /demo access/i.test(col.querySelector('h4').textContent)) { col.remove(); return; } }
      if (u) { a.href = home; if (a.classList.contains('primary')) a.textContent = 'Open my workspace'; else a.remove(); }
      else if (!demo) { if (a.classList.contains('primary')) { a.href = 'register.html'; a.textContent = 'Create an account'; } else a.remove(); }
    });
    if (u) $$('a[href="login.html"], a[href="register.html"]').forEach(function (a) { if (a.closest('footer')) return; if (a.classList.contains('primary')) { a.href = home; a.textContent = 'Open my workspace'; } else a.remove(); });
    /* the same button twice in one row is noise */
    $$('.hero-cta, .s-cta').forEach(function (row) { var seen = {}; $$('a.btn', row).forEach(function (a) { var k = a.textContent.trim(); if (seen[k]) a.remove(); seen[k] = 1; }); });
    var note = $('.hero-note'); if (note) note.lastChild.textContent = demo && !u ? 'The graph on this page is sample data. Create an account to use your own records.' : 'The graph on this page is sample data. Your own records stay private to your account.';
  };

  /* ---------- SHA-256 (synchronous, so the audit chain is genuinely recomputed in the browser) ---------- */
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  NX.sha256 = function (str) {
    var bytes = new TextEncoder().encode(str), l = bytes.length, bits = l * 8;
    var total = ((l + 9 + 63) >> 6) << 6, buf = new Uint8Array(total);
    buf.set(bytes); buf[l] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(bits / 4294967296)); dv.setUint32(total - 4, bits >>> 0);
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Uint32Array(64);
    for (var o = 0; o < total; o += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + hh) >>> 0;
    }
    return H.map(function (v) { return ('00000000' + v.toString(16)).slice(-8); }).join('');
  };

  /* ---------- init ---------- */
  function boot() { NX.hydrateIcons(); document.dispatchEvent(new CustomEvent('nx:ready')); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
