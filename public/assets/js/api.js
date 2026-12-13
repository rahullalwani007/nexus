/* NEXUS — API client. One place that talks to the server: JSON in and out, friendly errors, upload progress. */
(function () {
  var NX = (window.NX = window.NX || {});

  /* code: 'timeout' (no answer in time), 'aborted' (the page cancelled it on purpose), 'offline', 'network' (could not connect) or '' (the server answered with an error) */
  function ApiError(status, message, data, code) { this.name = 'ApiError'; this.status = status; this.message = message; this.data = data || {}; this.code = code || ''; this.aborted = code === 'aborted'; }
  ApiError.prototype = Object.create(Error.prototype);
  NX.ApiError = ApiError;

  var loginUrl = function () { return '/login.html?next=' + encodeURIComponent(location.pathname + location.search); };
  /* a session that ends while the page is open sends the person back to sign in (not for the sign-in calls themselves) */
  function expired(path) {
    if (/^\/api\/(auth\/(login|register|google|2fa|demo|forgot|reset|verify)|public\/)/.test(path) || /^\/(login|register|forgot-password)/.test(location.pathname)) return;
    if (NX.api._leaving) return; NX.api._leaving = true; forgetAsk();
    try { sessionStorage.setItem('nx.flash', 'Your session ended. Sign in again to continue.'); } catch (e) { /* ignore */ }
    location.replace(loginUrl());
  }

  /* Sign in or out in one tab and the other tabs notice at once, instead of carrying on as the old account. */
  var chan = null; try { chan = new BroadcastChannel('nexus-auth'); } catch (e) { /* older browser: the page still checks who you are whenever it refreshes */ }
  function leave() { if (NX.api._leaving) return; NX.api._leaving = true; location.reload(); }
  if (chan) chan.onmessage = leave;
  var AUTH_CHANGE = /^\/api\/auth\/(login|register|google|2fa|demo|logout|reset)/;

  function forgetAsk() {
    try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('nx.queries.') === 0) localStorage.removeItem(k); }); } catch (e) { /* ignore */ }
    try { Object.keys(sessionStorage).forEach(function (k) { if (k.indexOf('nx.asst.') === 0) sessionStorage.removeItem(k); }); } catch (e) { /* ignore */ }
  }
  NX.forgetAsk = forgetAsk;

  /* Every call ends: with the answer, or with an ApiError after a time limit. A request that never gets an answer used to leave its spinner or disabled button
     for ever, until the page was reloaded. Reads give up after 20 s and writes after 30 s (opt.timeout changes it). Nothing is ever sent again on its own: a write
     that timed out may have gone through, so the person decides what to do next.
     A read can carry opt.key. A newer call with the same key cancels the older one still in flight, so an old answer can never replace a newer one.
     opt.signal lets the caller cancel too. A cancelled call rejects with ApiError.aborted = true; callers treat that as "not an error". */
  var READ_MS = 20000, WRITE_MS = 30000, latest = {};
  function request(method, path, body, opt) {
    opt = opt || {};
    var read = method === 'GET', ms = opt.timeout || (read ? READ_MS : WRITE_MS), ac = typeof AbortController === 'function' ? new AbortController() : null, timedOut = false, timer = 0;
    var init = { method: method, credentials: 'same-origin', headers: { 'X-Requested-With': 'nexus', 'X-TZ-Offset': String(new Date().getTimezoneOffset()) } };
    if (body !== undefined && body !== null) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    if (method === 'POST' && /^\/api\/auth\/logout/.test(path)) forgetAsk(); /* what you asked is not kept after you sign out */
    if (ac) {
      init.signal = ac.signal;
      timer = setTimeout(function () { timedOut = true; ac.abort(); }, ms);
      if (opt.signal) { if (opt.signal.aborted) ac.abort(); else opt.signal.addEventListener('abort', function () { ac.abort(); }, { once: true }); }
      if (read && opt.key) { if (latest[opt.key]) latest[opt.key].abort(); latest[opt.key] = ac; }
    }
    function settle() { clearTimeout(timer); if (opt.key && latest[opt.key] === ac) delete latest[opt.key]; }
    return fetch(path, init).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      return r.text().then(function (t) { /* still under the same time limit: a body that stalls half way is cut off as well */
        var data; if (ct.indexOf('json') > -1) { try { data = t ? JSON.parse(t) : {}; } catch (e) { data = {}; } } else data = { text: t };
        settle();
        if (r.ok) { if (method === 'POST' && chan && AUTH_CHANGE.test(path)) { try { chan.postMessage(Date.now()); } catch (e) { /* ignore */ } } return data; }
        if (r.status === 401 && !opt.quiet) expired(path);
        throw new ApiError(r.status, (data && data.error) || (r.status === 429 ? 'Too many requests. Wait a moment and try again.' : r.status === 502 || r.status === 503 || r.status === 504 ? 'The NEXUS server is starting up or restarting. Wait a few seconds, then try again.' : 'Something went wrong. Try again.'), data);
      });
    }).catch(function (e) {
      settle();
      if (e instanceof ApiError) throw e;
      if (timedOut) throw new ApiError(0, read ? 'The NEXUS server is taking too long to answer. If it has been idle it may still be waking up: wait a few seconds, then try again.' : 'The NEXUS server did not answer in time. Check before you repeat this, because it may have gone through.', {}, 'timeout');
      if (ac && ac.signal.aborted) throw new ApiError(0, 'Cancelled.', {}, 'aborted');
      if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError(0, 'You are offline. Reconnect, then try again.', {}, 'offline');
      throw new ApiError(0, 'Cannot reach the NEXUS server. It may be starting up, or your connection may be down. Wait a moment, then try again.', {}, 'network');
    });
  }

  NX.api = {
    reload: leave,
    get: function (p, o) { return request('GET', p, null, o); },
    post: function (p, b, o) { return request('POST', p, b === undefined ? {} : b, o); },
    put: function (p, b, o) { return request('PUT', p, b, o); },
    patch: function (p, b, o) { return request('PATCH', p, b, o); },
    del: function (p, b, o) { return request('DELETE', p, b === undefined ? {} : b, o); },
    /* upload one file with progress (0..1). Resolves with the server's snapshot, rejects with ApiError.
       The server reads the file (OCR included) before it answers, so the limit is generous (opts.timeout, 4 minutes by default). opts.signal cancels it; the returned promise also has .cancel().
       An upload is never repeated on its own: after a timeout the file may already be saved. */
    upload: function (file, onProgress, opts) {
      opts = opts || {}; var url = opts.url || '/api/docs', xhr = null;
      var p = new Promise(function (resolve, reject) {
        var x = xhr = new XMLHttpRequest();
        x.open('POST', url); x.withCredentials = true; x.timeout = opts.timeout || 240000;
        x.setRequestHeader('X-Requested-With', 'nexus'); x.setRequestHeader('X-Filename', encodeURIComponent(file.name)); x.setRequestHeader('Content-Type', 'application/octet-stream');
        if (opts.fills) x.setRequestHeader('X-Fills', opts.fills);
        if (opts.uid) x.setRequestHeader('X-Upload-Id', opts.uid); /* lets the upload screen ask the server what step the file is on */
        if (x.upload && onProgress) x.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.onload = function () {
          var data = {}; try { data = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
          if (x.status >= 200 && x.status < 300) return resolve(data);
          if (x.status === 401) expired(url);
          reject(new ApiError(x.status, data.error || 'The upload failed. Try again.', data));
        };
        x.onerror = function () { reject(new ApiError(0, navigator.onLine === false ? 'You are offline. Reconnect, then try again.' : 'Cannot reach the NEXUS server. Check your connection and try again.', {}, navigator.onLine === false ? 'offline' : 'network')); };
        x.ontimeout = function () { reject(new ApiError(0, 'The upload took too long. Check your Vault before trying again, in case it was saved.', {}, 'timeout')); };
        x.onabort = function () { reject(new ApiError(0, 'Cancelled.', {}, 'aborted')); };
        if (opts.signal) { if (opts.signal.aborted) return x.abort(); opts.signal.addEventListener('abort', function () { x.abort(); }, { once: true }); }
        x.send(file);
      });
      p.cancel = function () { if (xhr) xhr.abort(); };
      return p;
    },
    /* cancel the read that was started with this key, if it is still waiting */
    cancel: function (key) { if (latest[key]) latest[key].abort(); }
  };

  /* wraps a button while an async action runs: disables it, shows the label, restores it, and reports errors as a toast */
  NX.busy = function (btn, label, fn) {
    var html = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); if (label) btn.textContent = label;
    return Promise.resolve().then(fn).then(function (v) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = html; return v; }, function (e) {
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = html;
      if (NX.toast && !(e && e.aborted)) NX.toast(NX.esc(e && e.message || 'Something went wrong'), { type: 'err' });
      throw e;
    });
  };

  /* a page whose own data did not load shows what happened and a "Try again" that asks again here, without reloading the whole page.
     NX.loadError.html({ title, text, cls, icon }) is the markup; NX.loadError.wire(host, retry) makes its button call retry() (which should draw into the same host). */
  NX.loadError = {
    html: function (o) { return '<div class="empty ' + (o.cls || '') + '" role="alert">' + (NX.icon ? NX.icon(o.icon || 'alert', 28) : '') + '<h4>' + NX.esc(o.title) + '</h4><p>' + NX.esc(o.text || 'Check your connection and try again.') + '</p><button type="button" class="btn ghost sm" data-retry>Try again</button></div>'; },
    wire: function (host, retry) {
      if (NX.hydrateIcons) NX.hydrateIcons(host);
      var b = host && host.querySelector('[data-retry]'); if (!b) return;
      b.addEventListener('click', function () { if (b.disabled) return; b.disabled = true; b.textContent = 'Trying…'; Promise.resolve().then(retry).then(null, function () {}).then(function () { if (b.isConnected) { b.disabled = false; b.textContent = 'Try again'; } }); });
    }
  };
})();
