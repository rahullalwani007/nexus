/* The family handbook: a preview you can read, and one press to print it or save it as a PDF.
   The words come from NX.engine.handbook (shared with the server tests). It names things and never carries secrets. */
(function () {
  var NX = window.NX, D = NX.data, I = NX.icon, esc = NX.esc;
  var ROLE = { family: 'Family', doctor: 'Doctor', representative: 'Representative', emergency: 'Emergency only' };

  function data() {
    var a = D.access && D.access();
    return NX.engine.handbook({ user: D.user(), nodes: D.nodes, edges: D.edges, contacts: D.contacts(), access: a && a.settings, now: Date.now() });
  }
  function empty(t) { return '<span class="hb-empty">' + t + '</span>'; }
  function sheet(h) {
    var date = NX.fmtDate(new Date(h.prepared));
    var calls = h.people.length ? '<ol class="hb-calls">' + h.people.map(function (c, i) {
      return '<li><b>' + esc(c.name) + '</b>' + (c.relation ? ' <span>' + esc(c.relation.toLowerCase()) + '</span>' : '') + (c.status !== 'active' ? ' <em>invitation pending</em>' : '') + '<div>' + (c.phone ? esc(c.phone) : empty('No phone number on file')) + '</div>' + (c.note ? '<p>' + esc(c.note) + '</p>' : '') + '</li>';
    }).join('') + '</ol>' : '<p>' + empty('No trusted contacts yet. Add one in NEXUS so this page has someone on it.') + '</p>';
    var H = h.health, hv = function (v, miss) { return v ? esc(v) : empty(miss); };
    var health = '<dl class="hb-kv"><dt>Blood group</dt><dd>' + hv(H.blood, 'Not filled in') + '</dd><dt>Allergies</dt><dd>' + hv(H.allergies, 'Not filled in') + '</dd>' +
      (H.meds ? '<dt>Regular medication</dt><dd>' + esc(H.meds) + '</dd>' : '') + '<dt>Health cover</dt><dd>' + hv(H.cover, 'No policy on file') + '</dd>' + (H.note ? '<dt>Good to know</dt><dd>' + esc(H.note) + '</dd>' : '') + '</dl>';
    var where = h.where.length ? '<ul class="hb-where">' + h.where.map(function (c) {
      return '<li><b>' + esc(c.label) + '</b><span>' + c.items.map(function (d) { return esc(d.label) + (d.expires ? ' <i>(to ' + NX.fmtDate(new Date(d.expires)) + ')</i>' : ''); }).join(', ') + '</span></li>';
    }).join('') + '</ul>' : '<p>' + empty('Nothing is in the vault yet.') + '</p>';
    var secure = h.secure.length ? '<ol class="hb-secure">' + h.secure.map(function (a, i) { return '<li><b>' + esc(a.label) + '</b>' + (a.tied > 1 ? ' <span>' + a.tied + ' records depend on it</span>' : '') + '</li>'; }).join('') + '</ol>' +
      '<p class="hb-note">Names only. NEXUS never holds passwords. Start at the top: the others usually recover through it.</p>' : '<p>' + empty('No accounts or devices recorded.') + '</p>';
    var soon = h.soon.length ? '<ul class="hb-soon">' + h.soon.map(function (x) { return '<li><b>' + esc(x.label) + '</b><span>' + NX.fmtDate(new Date(x.date)) + ' · ' + (x.days === 0 ? 'today' : x.days === 1 ? 'tomorrow' : 'in ' + x.days + ' days') + '</span></li>'; }).join('') + '</ul>' : '<p>' + empty('Nothing is due in the next four months.') + '</p>';
    var access = h.access.approval ? 'If you cannot reach ' + esc(h.name.split(' ')[0] || 'me') + ', ask for emergency access in NEXUS. You confirm a code sent to your email, then ' + esc(h.name.split(' ')[0] || 'they') + ' has ' + h.access.hours + (h.access.hours === 1 ? ' hour' : ' hours') + ' to answer. If there is no answer, access opens on its own.' :
      'If you cannot reach ' + esc(h.name.split(' ')[0] || 'me') + ', a trusted contact can open emergency access in NEXUS straight away.';
    return '<article class="hb-sheet-in"><header class="hb-head"><div class="hb-logo">' + NX.logo(26) + '<b>NEXUS</b></div><h1>' + esc(h.title) + '</h1><p>A short guide for the people I trust. Prepared ' + date + '. It lists names and places, never passwords.</p></header>' +
      '<section><h2>Who to call, in this order</h2>' + calls + '</section>' +
      '<section><h2>Health</h2>' + health + '</section>' +
      '<section><h2>Where my records are</h2>' + where + '<p class="hb-note">All of it is in the NEXUS Vault. ' + h.counts.documents + ' documents in total.</p></section>' +
      '<section><h2>Accounts and devices to secure first</h2>' + secure + '</section>' +
      '<section><h2>Coming up</h2>' + soon + '</section>' +
      '<section><h2>How to get in</h2><p>' + access + '</p></section>' +
      '<footer class="hb-foot">Keep this where the right person can find it. Prepared with NEXUS.</footer></article>';
  }

  /* print a clean copy that sits directly in the page, so the dialog's own scrolling and clipping never cut it off */
  function printIt(h) {
    var old = document.getElementById('hb-print'); if (old) old.remove();
    var root = document.createElement('div'); root.id = 'hb-print'; root.className = 'hb-sheet'; root.innerHTML = sheet(h); document.body.appendChild(root);
    var b = document.body; b.classList.add('print-handbook');
    var done = function () { b.classList.remove('print-handbook'); root.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500);
  }
  function open() {
    var h = data(), body = document.createElement('div'); body.className = 'hb-preview'; body.innerHTML = '<div class="hb-sheet">' + sheet(h) + '</div>';
    NX.dialog({ title: 'Family handbook', sub: 'A short guide for the people you trust. Check it, then print it or save it as a PDF.', body: body, size: 'lg',
      actions: [{ label: 'Close', kind: 'ghost' }, { label: 'Print or save as PDF', kind: 'primary', onClick: function () { printIt(h); return false; } }] });
  }
  NX.handbook = { open: open, data: data, html: function () { return sheet(data()); } };
})();
