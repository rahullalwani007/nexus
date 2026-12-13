try { var t = localStorage.getItem('nx.theme'); document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark'); } catch (e) { /* no storage: keep the default */ }

/* The sidebar can be collapsed to icons (wide screens). The choice is applied now, so the page never opens wide and then jumps narrow. */
try { if (localStorage.getItem('nx.side') === 'rail') document.documentElement.setAttribute('data-side', 'rail'); } catch (e) { /* the sidebar just opens wide */ }

/* Inter ships with the app (assets/fonts). The two weights almost every page uses are asked for now, while the page is still parsing, so text
   is drawn in its real font on the first paint. The files are named in the stylesheet without a version, so the preload uses the same address. */
try {
  ['400', '600'].forEach(function (w) {
    var l = document.createElement('link'); l.rel = 'preload'; l.as = 'font'; l.type = 'font/woff'; l.crossOrigin = 'anonymous'; l.href = '/assets/fonts/inter-' + w + '.woff'; document.head.appendChild(l);
  });
} catch (e) { /* the stylesheet loads the fonts anyway */ }

/* Moving between app pages should feel instant. Two things happen here, before the page's own styles and scripts are even fetched:
   1. the request for the person's workspace data starts straight away, so it travels while the page is still parsing (boot.js picks it up);
   2. it is noted whether this is the first app page opened in this tab. Entrance animations and count-ups play on that first view only;
      after that the pages simply appear, so clicking around never feels like loading again. */
try {
  if (location.pathname.indexOf('/app/') === 0) {
    var seen = sessionStorage.getItem('nx.seen'); sessionStorage.setItem('nx.seen', '1');
    if (seen) { window.__nxCalm = true; document.documentElement.className += ' calm'; }
    if (window.fetch) {
      /* a trusted contact who trusts-by-more-than-one-person sees the one they last chose; the server falls back to the first when this is stale */
      var who = ''; try { who = sessionStorage.getItem('nx.sharedOwner') || ''; } catch (e2) { /* none */ }
      /* boot.js owns this request from here: it can give up on it after a time limit, and start it again from the Try again button */
      window.__nxBootCtl = window.AbortController ? new AbortController() : null;
      window.__nxBoot = fetch('/api/bootstrap' + (who ? '?owner=' + encodeURIComponent(who) : ''), { credentials: 'same-origin', headers: { 'X-Requested-With': 'nexus' }, signal: window.__nxBootCtl ? window.__nxBootCtl.signal : undefined }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, data: j }; });
      });
      window.__nxBoot.catch(function () { /* boot.js shows the "cannot reach the server" panel */ });
    }
  } else if (location.pathname.indexOf('/api/') !== 0) { sessionStorage.removeItem('nx.seen'); sessionStorage.removeItem('nx.shell'); }
} catch (e) { /* no storage or fetch: the page loads the normal way */ }

/* The sign-in page: if the demo accounts were offered last time, their space is held from the first paint (the page then does not jump when the server confirms it). */
try { if (/\/login\.html$/.test(location.pathname) && localStorage.getItem('nx.demo') === '1') document.documentElement.className += ' demo-hint'; } catch (e) { /* no storage: the block appears when the settings arrive */ }
