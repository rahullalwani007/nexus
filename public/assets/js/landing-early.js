/* The landing page is laid out for 1440 x 900 and scaled with --u (the same sum landing.js uses). It is set here, before the first paint, so the headline
   is drawn where it will stay instead of moving when the main script arrives. */
(function () { var d = document.documentElement, W = d.clientWidth, H = window.innerHeight; if (!W || !H) return; var u = W <= 980 ? 1 : Math.max(.6, Math.min(1.35, Math.min(W / 1440, H / 900))); d.style.setProperty('--u', u.toFixed(3)); })();
