/* "Find anything" moved into the search box on every page (Ctrl K). Old links and bookmarks land on the Atlas with the question already asked. */
(function () {
  var q = new URLSearchParams(location.search).get('q');
  location.replace('graph.html' + (q ? '?ask=' + encodeURIComponent(q) : ''));
})();
