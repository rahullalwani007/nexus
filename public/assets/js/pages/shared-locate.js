/* NEXUS — Locate, a trusted contact's page (sidebar, under Letters from …).
   The page is a stage and its facts: the dotted globe large on the left, and on the right the last place the person saved, the earlier places and the
   privacy facts. The drawing, the one request that is recorded for the owner and the quiet refresh live in shared-loc.js (shared with the one-line card
   on Shared with you); this file only sets the page up and keeps it current. It shows only the person chosen in the sidebar, and it only asks the
   server for a place while that person's emergency is open and this role may see it. */
(function () {
  var NX = window.NX, D = NX.data, root = NX.$('#sl-root'), SL = NX.sharedLoc, drawn = '';
  function first(n) { return String(n || '').replace(/^(Dr\.|Adv\.|Mr\.|Ms\.)\s*/i, '').split(' ')[0]; }
  function render() {
    var sh = D.shares()[0] || null, f = sh ? first(sh.ownerName) : '';
    var sig = sh ? sh.ownerId + ':' + (sh.emergency && sh.emergency.since) + ':' + SL.allowed(sh) : 'none';
    if (sig === drawn && root.firstChild) return; /* nothing about who, which emergency or whether it may open has changed: leave the page (and its globe) alone */
    drawn = sig;
    var head = '<div class="page-head"><div><h1>Locate</h1><p>' + (sh ? 'The last place ' + NX.esc(f) + ' saved. You can see it only while an emergency is open.' : 'Where someone last was, when they trust you with it.') + '</p></div></div>';
    if (!sh || !SL.allowed(sh)) { SL.stop(); root.innerHTML = head + SL.unavailable(sh); NX.hydrateIcons(root); return; }
    root.innerHTML = head + SL.pageHtml(sh); NX.hydrateIcons(root); SL.mountPage(root, sh);
  }
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'notifications') return; render(); });
  render();
})();
