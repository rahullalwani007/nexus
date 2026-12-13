/* "Stuck loading" regression tests: the rules that keep a page from waiting for ever, run without a browser.
   - the page's security policy forbids inline event handlers, so none may exist (that is why Retry used to do nothing);
   - every API call ends: a read after 20 s, a write after 30 s, an upload after 4 minutes, with an error the person can read;
   - nothing is sent again on its own (a timed-out write may have gone through), and a newer read cancels an older one with the same key;
   - the loader's buttons are wired with real listeners, and the live-update stream is released on pagehide.
   The browser-level checks (rapid clicking, many tabs, throttled network) live in tools/sweep/stress.js.
   Run:  node tests/loading.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), JS = path.join(ROOT, 'public', 'assets', 'js');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x !== undefined ? '  → ' + JSON.stringify(x).slice(0, 300) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const walk = (d, out) => { out = out || []; fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f, out); else out.push(f); }); return out; };

/* ---------- 1 · no inline event handlers (the CSP has no 'unsafe-inline' for scripts) ---------- */
console.log('\nSecurity policy and inline handlers');
const csp = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
ok(/script-src 'self'/.test(csp) && !/script-src[^"]*unsafe-inline/.test(csp), 'script-src has no unsafe-inline (the policy is not weakened)');
const INLINE = /\son(click|change|submit|load|error|input|keydown|keyup|keypress|mouse[a-z]+|focus|blur|dblclick|toggle)\s*=\s*[\\"']/i;
const offenders = walk(path.join(ROOT, 'public')).filter((f) => /\.(html|js)$/.test(f)).filter((f) => INLINE.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
ok(offenders.length === 0, 'no page or script contains an inline on-event attribute', offenders);
const boot = fs.readFileSync(path.join(JS, 'boot.js'), 'utf8');
ok(/addEventListener\('click'/.test(boot), 'the loader wires its Retry / Reload / Keep waiting buttons with addEventListener');
ok(/AbortController/.test(boot) && /DATA_MS/.test(boot), 'the loader puts a time limit on the workspace request');
const thin = fs.readFileSync(path.join(JS, 'theme-init.js'), 'utf8');
ok(/__nxBootCtl/.test(thin), 'the early workspace request can be cancelled by the loader');

/* ---------- 2 · the API client, run against a fake browser ---------- */
function load() {
  const calls = { fetch: 0, replace: [], toasts: [], xhr: [] }; const pending = [];
  const sandbox = {
    console, setTimeout, clearTimeout, Promise, JSON, Date, Object, encodeURIComponent, Math, String, Number, AbortController, Error,
    navigator: { onLine: true }, sessionStorage: { setItem() {}, getItem() { return null; } }, localStorage: {},
    location: { pathname: '/app/vault.html', search: '', replace: (u) => calls.replace.push(u), reload() {} },
    fetch: (url, init) => new Promise((res, rej) => {
      calls.fetch++; const rec = { url, init, res, rej }; pending.push(rec);
      const abort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); }; /* a real fetch rejects at once when its signal is already aborted */
      if (init && init.signal) { if (init.signal.aborted) abort(); else init.signal.addEventListener('abort', abort); }
    }),
    XMLHttpRequest: function () {
      const x = this; calls.xhr.push(x); x.headers = {}; x.upload = {};
      x.open = () => {}; x.setRequestHeader = (k, v) => { x.headers[k] = v; }; x.send = () => {}; x.abort = () => { x.onabort && x.onabort(); };
    }
  };
  sandbox.window = sandbox; sandbox.document = { addEventListener() {} };
  vm.createContext(sandbox); vm.runInContext(fs.readFileSync(path.join(JS, 'api.js'), 'utf8'), sandbox);
  sandbox.NX.toast = (m) => calls.toasts.push(m); sandbox.NX.esc = (s) => s;
  const reply = (rec, status, obj) => rec.res({ ok: status < 400, status, headers: { get: () => 'application/json' }, text: () => Promise.resolve(JSON.stringify(obj)) });
  return { NX: sandbox.NX, calls, pending, sandbox, reply };
}
const settled = (p) => { const s = { state: 'pending' }; p.then((v) => { s.state = 'ok'; s.v = v; }, (e) => { s.state = 'err'; s.e = e; }); return s; };

(async () => {
  console.log('\nEvery request ends');
  let t = load(), s = settled(t.NX.api.get('/api/x', { timeout: 60 }));
  await sleep(150);
  ok(s.state === 'err' && s.e.code === 'timeout' && s.e.status === 0, 'a read that is never answered gives up with a timeout error', s.e && s.e.code);
  ok(/taking too long/i.test(s.e.message), 'the timeout message tells the person what happened and what to do', s.e.message);
  ok(t.pending[0].init.signal.aborted, 'the stalled request is really cancelled in the browser, not just forgotten');

  t = load(); s = settled(t.NX.api.post('/api/y', { a: 1 }, { timeout: 60 })); await sleep(150);
  ok(s.state === 'err' && s.e.code === 'timeout', 'a write that is never answered also ends');
  ok(t.calls.fetch === 1, 'a timed-out write is sent exactly once, never repeated on its own', t.calls.fetch);
  ok(/may have gone through/i.test(s.e.message), 'the write timeout says it may have gone through, so the person checks before repeating');

  t = load(); s = settled(t.NX.api.get('/api/z', { timeout: 60 })); await sleep(5); t.reply(t.pending[0], 200, { fine: true }); await sleep(20);
  ok(s.state === 'ok' && s.v.fine === true, 'a normal answer is returned as before');
  t = load(); s = settled(t.NX.api.post('/api/q', {})); await sleep(5); t.reply(t.pending[0], 500, { error: 'Nope.' }); await sleep(20);
  ok(s.state === 'err' && s.e.status === 500 && s.e.message === 'Nope.' && s.e.code === '', 'a server error keeps its status and message');
  t = load(); s = settled(t.NX.api.get('/api/q')); await sleep(5); t.reply(t.pending[0], 429, {}); await sleep(20);
  ok(s.state === 'err' && /Too many requests/.test(s.e.message), 'a 429 reads as "too many requests"');

  console.log('\nCancelling and replacing reads');
  t = load(); const a = settled(t.NX.api.get('/api/find?q=a', { key: 'find' })); const b = settled(t.NX.api.get('/api/find?q=ab', { key: 'find' })); await sleep(5);
  ok(a.state === 'err' && a.e.aborted === true && a.e.code === 'aborted', 'a newer read with the same key cancels the older one');
  t.reply(t.pending[1], 200, { q: 'ab' }); await sleep(20);
  ok(b.state === 'ok' && b.v.q === 'ab', 'only the newer answer arrives');
  t = load(); const ac = new AbortController(); s = settled(t.NX.api.get('/api/p', { signal: ac.signal })); await sleep(5); ac.abort(); await sleep(10);
  ok(s.state === 'err' && s.e.aborted === true, 'a read can be cancelled by its caller (for example when a viewer closes)');
  t = load(); const ac2 = new AbortController(); ac2.abort(); s = settled(t.NX.api.get('/api/p', { signal: ac2.signal })); await sleep(10);
  ok(s.state === 'err' && s.e.aborted === true, 'a read started with an already-cancelled signal ends at once');

  console.log('\nOffline, unreachable and signed out');
  t = load(); s = settled(t.NX.api.get('/api/n')); await sleep(5); t.pending[0].rej(new TypeError('Failed to fetch')); await sleep(10);
  ok(s.state === 'err' && s.e.code === 'network' && s.e.status === 0, 'a refused connection is reported as "cannot reach the server"');
  t = load(); t.sandbox.navigator.onLine = false; s = settled(t.NX.api.get('/api/n')); await sleep(5); t.pending[0].rej(new TypeError('Failed to fetch')); await sleep(10);
  ok(s.e && s.e.code === 'offline' && /offline/i.test(s.e.message), 'with the browser offline the message says so');
  t = load(); s = settled(t.NX.api.get('/api/n')); await sleep(5); t.reply(t.pending[0], 401, { error: 'Sign in.' }); await sleep(20);
  ok(t.calls.replace.length === 1 && /login\.html/.test(t.calls.replace[0]), 'a 401 sends the person to sign in once');
  t = load(); s = settled(t.NX.api.get('/api/n', { quiet: true })); await sleep(5); t.reply(t.pending[0], 401, {}); await sleep(20);
  ok(t.calls.replace.length === 0, 'a quiet read does not redirect on 401');

  console.log('\nButtons recover');
  t = load(); const btn = { disabled: false, innerHTML: 'Save', textContent: 'Save', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  let done = null; const w = settled(t.NX.busy(btn, 'Saving…', () => t.NX.api.post('/api/save', {}, { timeout: 60 }))); await sleep(10);
  ok(btn.disabled === true && btn.attrs['aria-busy'] === 'true', 'the button is disabled and busy while the call runs');
  await sleep(150);
  ok(w.state === 'err' && btn.disabled === false && !btn.attrs['aria-busy'] && btn.innerHTML === 'Save', 'when the call times out the button is enabled again and its label restored');
  ok(t.calls.toasts.length === 1, 'the person is told with a message', t.calls.toasts);
  t = load(); const btn2 = { disabled: false, innerHTML: 'Go', textContent: 'Go', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  const ac3 = new AbortController(); const w2 = settled(t.NX.busy(btn2, 'Working…', () => t.NX.api.get('/api/slow', { signal: ac3.signal }))); await sleep(5); ac3.abort(); await sleep(20);
  ok(w2.state === 'err' && btn2.disabled === false && t.calls.toasts.length === 0, 'a deliberate cancel frees the button and shows no error');

  console.log('\nUploads');
  t = load(); const up = t.NX.api.upload({ name: 'a.pdf', size: 3 }, null, { timeout: 5000 }); const us = settled(up); const x = t.calls.xhr[0];
  ok(x && x.timeout === 5000 && typeof up.cancel === 'function', 'an upload has a time limit and a cancel method');
  x.ontimeout(); await sleep(5);
  ok(us.state === 'err' && us.e.code === 'timeout' && /before trying again/i.test(us.e.message), 'an upload that takes too long ends with advice to check the Vault first');
  t = load(); const up2 = t.NX.api.upload({ name: 'b.pdf', size: 3 }); const us2 = settled(up2); up2.cancel(); await sleep(5);
  ok(us2.state === 'err' && us2.e.aborted === true, 'cancelling an upload rejects it as a deliberate cancel');
  t = load(); const up3 = t.NX.api.upload({ name: 'c.pdf', size: 3 }); const us3 = settled(up3); t.calls.xhr[0].onerror(); await sleep(5);
  ok(us3.e && us3.e.code === 'network', 'a failed upload connection is reported as a network problem');

  console.log('\nLive stream lifecycle');
  const data = fs.readFileSync(path.join(JS, 'data.js'), 'utf8');
  ok(/addEventListener\('pagehide'/.test(data) && /addEventListener\('pageshow'/.test(data), 'the live stream is released on pagehide and re-opened on pageshow');
  ok(/navigator\.locks/.test(data) && /BroadcastChannel\('nexus-live'\)/.test(data), 'one stream is shared by all tabs through a Web Lock and a BroadcastChannel');
  ok(/document\.hidden/.test(data) && /d\.idleMs/.test(data), 'a tab in the background holds no stream');
  ok(/key: 'bootstrap'/.test(data), 'a newer workspace refresh cancels the older one');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
