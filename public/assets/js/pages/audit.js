/* Settings, Security and audit: the log, chained so that editing one entry shows. A sweep checks each row in your browser and a banner says what it found. */
(function () {
  var NX = window.NX, I = NX.icon, $ = NX.$, admin = NX.sess.role === 'admin', DAY = 86400000;
  var shown = 10, result = null, q = '', actor = 'all', cur = { list: [], v: { ok: true } }, loaded = false, entered = false, busy = false;
  if (admin) { $('#au-title').textContent = 'Audit trail'; $('#au-sub').textContent = 'Every sensitive action is stored as a hash-chained entry. Edit one and the chain stops matching, so tampering shows.'; }

  function compute() { var list = NX.audit.entries(); return { list: list, v: NX.audit.verify(list) }; }
  function tampered() { return !!(NX.state.audit && NX.state.audit.tampered); }
  var short = function (h) { return h.slice(0, 4) + '…' + h.slice(-4); };
  function when(ts) {
    var d = new Date(ts), t0 = new Date(); t0.setHours(0, 0, 0, 0); var n = Math.floor((t0 - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
    return n <= 0 ? 'Today ' + NX.fmtTime(ts) : n === 1 ? 'Yesterday' : n < 14 ? n + ' days ago' : NX.fmtShort(ts);
  }
  function list() {
    var ql = q.toLowerCase();
    return cur.list.slice().reverse().filter(function (e) { return (actor === 'all' || e.actor === actor) && (!ql || (e.actor + ' ' + e.action + ' ' + e.target + ' ' + NX.humanAudit(e)[0]).toLowerCase().indexOf(ql) > -1); });
  }
  /* the mark at the end of a row, from what the check found: older than the first bad entry is intact, the bad one is marked, newer ones cannot be trusted */
  function mark(e) {
    if (!result) return ''; if (result.ok) return I('check', 15);
    return e.id < result.at ? I('check', 15) : e.id === result.at ? I('x', 15) : '<span aria-label="Cannot be trusted">—</span>';
  }
  function rowHtml(e, i) {
    var cls = result && !result.ok ? (e.id === result.at ? ' bad' : e.id > result.at ? ' dim' : '') : '';
    return '<button type="button" class="r' + cls + '" data-id="' + e.id + '" style="--i:' + i + '"><span class="mt">' + e.id + '</span><span class="mt">' + NX.esc(when(e.ts)) + '</span><span><b>' + NX.esc(e.actor) + '</b></span><span class="mt">' + NX.esc(e.action) + '</span><span>' + NX.esc(e.target || NX.humanAudit(e)[0]) + '</span><span><code>' + short(e.hash) + '</code></span><span class="ck' + (result && !result.ok && e.id === result.at ? ' x' : '') + '">' + mark(e) + '</span></button>';
  }
  function render() {
    var rows = list(), more = rows.length > shown; rows = rows.slice(0, shown);
    var box = $('#adt'); if (!entered && loaded) { box.classList.add('enter'); setTimeout(function () { box.classList.remove('enter'); }, 1800); entered = true; }
    box.innerHTML = '<div class="r h" aria-hidden="true"><span>#</span><span>When</span><span>Who</span><span>Action</span><span>Detail</span><span>Hash</span><span></span></div>' + (rows.map(rowHtml).join('') || '<div class="empty" style="padding:30px 8px">' + I('search', 26) + '<h4>No entries match</h4></div>') + '<div class="sweep" id="sweep" aria-hidden="true"></div>';
    NX.hydrateIcons(box); $('#au-more').hidden = !more;
    var t = $('#au-tamper'), on = NX.audit.tamperDemo();
    t.hidden = !on; if (on) { t.innerHTML = tampered() ? I('refresh', 16) + 'Restore original' : I('edit', 16) + 'Edit one entry (demo)'; NX.hydrateIcons(t); }
    banner();
  }
  function refill() {
    var actors = Array.from(new Set(cur.list.map(function (e) { return e.actor; }))), keep = actor;
    $('#au-actor').innerHTML = '<option value="all">Everyone</option>' + actors.map(function (a) { return '<option' + (a === keep ? ' selected' : '') + '>' + NX.esc(a) + '</option>'; }).join('');
    if (keep !== 'all' && actors.indexOf(keep) < 0) actor = 'all';
  }

  /* what the check found, in one line under the table */
  function diff() {
    var t = NX.state.audit && NX.state.audit.tamper; if (!t || !tampered()) return '';
    var e = cur.list.filter(function (x) { return x.id === t.seq; })[0]; if (!e) return '';
    var bare = function (x) { return String(x).replace(/[.\s]+$/, ''); }, before = bare(NX.humanAudit(Object.assign({}, e, { action: t.original }))[0]), after = bare(NX.humanAudit(e)[0]);
    return 'Before: <del>' + NX.esc(before) + '</del>. After: <ins>' + NX.esc(after) + '</ins>. ';
  }
  function banner() {
    var el = $('#au-ver'), v = result; if (!v && !cur.v.ok) v = cur.v; /* a log that is already broken says so on arrival */
    if (!v) { el.classList.remove('show'); return; }
    var n = cur.list.length;
    el.classList.toggle('bad', !v.ok);
    el.innerHTML = '<span class="vi">' + I(v.ok ? 'check' : 'x', 18) + '</span><div><b>' + (v.ok ? 'Chain intact' : 'Verification stopped at entry ' + v.at) + '</b><div class="sm">' + (v.ok ? n + (n === 1 ? ' entry' : ' entries') + ' verified in your browser.' : diff() + 'Entries ' + (v.at - 1) + ' and earlier are still intact.') + '</div></div>';
    NX.hydrateIcons(el); void el.offsetWidth; el.classList.add('show');
  }

  /* the sweep: a band runs down the rows and each one gets its mark as it passes */
  async function verify() {
    if (!loaded || busy) return; busy = true;
    var btn = $('#au-verify'), lbl = btn.querySelector('span'); btn.disabled = true; lbl.textContent = 'Verifying…';
    $('#au-ver').classList.remove('show');
    var rows = NX.$$('#adt .r:not(.h)'), n = rows.length, band = $('#sweep'), dur = NX.reducedMotion() ? 0 : Math.min(3600, 2200 + Math.max(0, n - 10) * 30);
    NX.$$('#adt .ck').forEach(function (c) { c.innerHTML = ''; });
    if (dur) await new Promise(function (done) {
      var t0 = performance.now(), top = 32 - 48, span = n * 48;
      (function step(now) {
        var p = Math.min(1, (now - t0) / dur);
        band.style.opacity = p < 1 ? 1 : 0; band.style.transform = 'translateY(' + (top + p * span) + 'px)';
        for (var i = 0; i < n; i++) if (p * n > i + .6 && !rows[i]._ok) { rows[i]._ok = true; rows[i].querySelector('.ck').innerHTML = I('check', 15); }
        if (p < 1) requestAnimationFrame(step); else done();
      })(t0);
    });
    /* the browser did the check itself; now the server records that a check happened, and we read the log again so the new entry is part of it */
    try { await NX.api.get('/api/audit/verify?log=1'); await NX.audit.load(); } catch (e) { NX.toast(NX.esc(e.message), { type: 'err' }); }
    cur = compute(); result = NX.audit.verify(cur.list); refill(); render();
    btn.disabled = false; lbl.textContent = 'Verify chain'; busy = false;
  }
  $('#au-verify').addEventListener('click', verify);

  /* edit one entry the way someone with the database could, then check again at once */
  async function tamper() {
    var t = $('#au-tamper'), fixing = tampered(); t.disabled = true;
    try { await (fixing ? NX.audit.repair() : NX.audit.tamper()); } catch (e) { t.disabled = false; return; }
    cur = compute(); result = NX.audit.verify(cur.list); refill(); render(); t.disabled = false;
    NX.toast(fixing ? 'Original entry restored.' : 'An entry was edited directly in the database. The check caught it.', { type: fixing ? 'ok' : 'warn' });
  }
  $('#au-tamper').addEventListener('click', tamper);

  $('#au-filter').addEventListener('click', function () { var f = $('#au-find'), open = f.hidden; f.hidden = !open; this.setAttribute('aria-expanded', open); if (open) $('#au-q').focus(); else { q = ''; actor = 'all'; $('#au-q').value = ''; refill(); render(); } });
  $('#au-actor').addEventListener('change', function (e) { actor = e.target.value; render(); });
  $('#au-q').addEventListener('input', NX.debounce(function (e) { q = e.target.value; render(); }, 120));
  $('#au-more').addEventListener('click', function () { shown += 20; render(); });
  $('#au-export').addEventListener('click', function () {
    var csv = 'id,timestamp,actor,action,target,prev_hash,entry_hash\n' + cur.list.map(function (e) { return [e.id, new Date(e.ts).toISOString(), e.actor, e.action, '"' + String(e.target).replace(/"/g, '""') + '"', e.prev, e.hash].join(','); }).join('\n');
    NX.download('nexus-audit-log.csv', csv, 'text/csv'); NX.toast('Exported ' + cur.list.length + ' entries.', { icon: 'download' });
  });
  $('#adt').addEventListener('click', function (e) { var r = e.target.closest('.r[data-id]'); if (r) detail(+r.dataset.id); });

  function detail(id) {
    var e = cur.list.filter(function (x) { return x.id === id; })[0]; if (!e) return;
    var re = NX.sha256(e.prev + NX.audit.body(e)), ok = re === e.hash, canTamper = NX.audit.tamperDemo() && !tampered();
    NX.dialog({ title: 'Entry #' + e.id, sub: NX.esc(NX.humanAudit(e)[0]), size: 'lg', body:
      '<dl class="kv" style="grid-template-columns:140px 1fr"><dt>Who</dt><dd>' + NX.esc(e.actor) + '</dd><dt>Action</dt><dd class="mono">' + NX.esc(e.action) + '</dd><dt>Detail</dt><dd>' + NX.esc(e.target || 'None') + '</dd><dt>Time</dt><dd>' + NX.fmtDate(e.ts) + ', ' + NX.fmtTime(e.ts) + '</dd></dl>' +
      '<div class="hash-box"><div><span class="faint">Previous hash</span><code>' + e.prev + '</code></div><div><span class="faint">Stored entry hash</span><code>' + e.hash + '</code></div><div><span class="faint">Recomputed now: SHA-256(previous hash + entry body)</span><code class="' + (ok ? 'okc' : 'badc') + '">' + re + '</code></div></div>' +
      '<div class="ing-result ' + (ok ? 'win' : '') + '" style="' + (ok ? '' : 'background:var(--signal-soft)') + '">' + I(ok ? 'check-circle' : 'alert', 18) + '<span>' + (ok ? 'The recomputed hash matches the stored one.' : '<b>Mismatch.</b> This entry was changed after it was sealed.') + '</span></div>' +
      (canTamper ? '<p class="faint" style="font-size:13px;margin-top:14px">Demo: this edits the stored entry without fixing its hash, the way someone with access to the database could. Verify the chain afterwards to see it caught.</p>' : ''),
      actions: [{ label: 'Close', kind: canTamper ? 'ghost' : 'primary' }].concat(canTamper ? [{ label: I('edit', 16) + 'Edit this entry in the database', kind: 'danger', onClick: function (api, btn) {
        NX.busy(btn, 'Editing…', function () { return NX.audit.tamper(e.id); }).then(function () { api.close(); cur = compute(); result = NX.audit.verify(cur.list); refill(); render(); NX.toast('Entry #' + e.id + ' was edited directly in the database. The check caught it.', { type: 'warn' }); }, function () {});
        return false;
      } }] : []) });
  }

  $('#adt').innerHTML = '<div class="r h" aria-hidden="true"><span>#</span><span>When</span><span>Who</span><span>Action</span><span>Detail</span><span>Hash</span><span></span></div><div class="skel" style="height:44px;margin:6px 0"></div><div class="skel" style="height:44px;margin:6px 0"></div><div class="skel" style="height:44px;margin:6px 0"></div>';
  function start() {
    return NX.audit.load().then(function () {
      loaded = true; cur = compute(); refill(); render();
      if (new URLSearchParams(location.search).get('verify')) setTimeout(verify, 400);
    }, function (e) { $('#adt').innerHTML = NX.loadError.html({ icon: 'alert-circle', title: 'The audit log did not load', text: e.message }); NX.loadError.wire($('#adt'), start); });
  }
  start();
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'refresh' && loaded && !busy) NX.audit.load().then(function () { cur = compute(); if (result) result = NX.audit.verify(cur.list); refill(); render(); }, function () {}); });
})();
