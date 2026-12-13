(function () {
  var NX = window.NX; NX.hydrateIcons(); NX.adaptCta();
  NX.$$('[data-av]').forEach(function (el) { el.outerHTML = NX.avatar(el.getAttribute('data-av'), 52); });
  var nav = NX.$('.s-nav'), links = NX.$('#s-links'), burger = NX.$('#s-burger'), th = NX.$('#s-theme');
  window.addEventListener('scroll', function () { nav.classList.toggle('scrolled', window.scrollY > 8); }, { passive: true });
  burger.addEventListener('click', function () { var o = links.classList.toggle('open'); burger.setAttribute('aria-expanded', o); });
  function ti() { th.innerHTML = NX.icon(NX.theme.get() === 'dark' ? 'sun' : 'moon', 20); th.setAttribute('aria-label', NX.theme.get() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'); }
  th.addEventListener('click', function () { NX.theme.toggle(); ti(); }); ti();
})();
