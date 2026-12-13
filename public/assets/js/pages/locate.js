/* NEXUS — Emergency Hub, fourth tab: Locate.
   The page is a stage and its facts: the dotted globe large on the left, and on the right the last place NEXUS was told about, the rolling trail,
   Update location and Open in Maps, and the privacy and precision status. The drawing and the buttons live in hub-loc.js (shared with the small
   status card on the Declare page); this file only sets the page up and keeps it current. */
(function () {
  var NX = window.NX, root = NX.$('#lc-root');
  function render() {
    root.innerHTML = '<div class="page-head"><div><h1>Emergency Hub</h1><p>Where NEXUS last placed you. Shared only while an emergency is open.</p></div><div class="page-actions"></div></div>' + NX.hubLoc.pageHtml();
    NX.hydrateIcons(root); NX.hubLoc.mount(root);
  }
  document.addEventListener('nx:state', function (e) { var k = e.detail && e.detail.key; if (k === 'location') NX.hubLoc.refresh(root); });
  render();
})();
