/* NEXUS — tiny SVG chart helpers (no libraries) */
(function () {
  var NX = (window.NX = window.NX || {});

  /* progress ring. value 0-100. Animates via CSS custom property. */
  NX.ring = function (el, value, o) {
    o = o || {};
    var size = o.size || 160, sw = o.stroke || 12, r = 50 - sw / 2, C = 2 * Math.PI * r;
    var from = Math.max(0, Math.min(100, o.from == null ? 0 : o.from));
    el.innerHTML =
      '<svg viewBox="0 0 100 100" width="' + size + '" height="' + size + '" role="img" aria-label="' + (o.label || 'Score') + ' ' + value + ' out of 100" style="--c:' + C.toFixed(2) + '">' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="var(--surface-3)" stroke-width="' + sw + '"/>' +
      '<circle class="ring-fg" cx="50" cy="50" r="' + r + '" fill="none" stroke="' + (o.color || 'var(--ink)') + '" stroke-width="' + sw + '" stroke-linecap="round" ' +
      'stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + (C * (1 - from / 100)).toFixed(2) + '" transform="rotate(-90 50 50)" style="transition:stroke-dashoffset 1.2s cubic-bezier(.2,.7,.2,1)"/>' +
      '</svg>';
    var fg = el.querySelector('.ring-fg');
    var set = function (v) { fg.style.strokeDashoffset = (C * (1 - NX.clamp(v, 0, 100) / 100)).toFixed(2); };
    if (!o.hold) requestAnimationFrame(function () { requestAnimationFrame(function () { set(value); }); });
    return { set: set };
  };

  /* sparkline → svg string */
  NX.spark = function (vals, o) {
    o = o || {};
    var w = o.w || 96, h = o.h || 32, min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), rng = max - min || 1;
    var pts = vals.map(function (v, i) { return [(i / (vals.length - 1)) * (w - 4) + 2, h - 3 - ((v - min) / rng) * (h - 8)]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    var col = o.color || 'var(--brand)';
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><path d="' + d + ' L' + (w - 2) + ' ' + h + ' L2 ' + h + ' Z" fill="' + col + '" opacity=".12"/><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="' + pts[pts.length - 1][0] + '" cy="' + pts[pts.length - 1][1] + '" r="2.6" fill="' + col + '"/></svg>';
  };

  /* multi-series line chart with hover readout */
  NX.line = function (el, o) {
    var H = o.height || 220, m = { l: 36, r: 12, t: 12, b: 26 };
    el.style.position = 'relative';
    var tip = document.createElement('div'); tip.className = 'chart-tip'; tip.hidden = true;
    function render() {
      var W = el.clientWidth || 600, iw = W - m.l - m.r, ih = H - m.t - m.b, n = o.labels.length;
      var min = o.min || 0, max = o.max || Math.ceil(Math.max.apply(null, [].concat.apply([], o.series.map(function (s) { return s.values; }))) * 1.15 / 10) * 10 || 10;
      var x = function (i) { return m.l + (i / (n - 1)) * iw; }, y = function (v) { return m.t + ih - ((v - min) / ((max - min) || 1)) * ih; };
      var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + (o.label || 'Line chart') + '">';
      for (var g = 0; g <= 4; g++) {
        var gy = m.t + (ih / 4) * g;
        svg += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + gy + '" y2="' + gy + '" stroke="var(--line)" stroke-width="1"/><text x="' + (m.l - 8) + '" y="' + (gy + 4) + '" text-anchor="end" font-size="11" fill="var(--ink-3)">' + Math.round(max - ((max - min) / 4) * g) + '</text>';
      }
      var step = Math.ceil(n / 6);
      o.labels.forEach(function (l, i) { if ((i % step === 0 && n - 1 - i >= step * 0.75) || i === n - 1) svg += '<text x="' + x(i) + '" y="' + (H - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle') + '" font-size="11" fill="var(--ink-3)">' + l + '</text>'; });
      o.series.forEach(function (s, si) {
        var d = s.values.map(function (v, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); }).join(' ');
        if (si === 0 && o.area !== false) svg += '<path d="' + d + ' L' + x(n - 1) + ' ' + (m.t + ih) + ' L' + x(0) + ' ' + (m.t + ih) + ' Z" fill="' + s.color + '" opacity=".1"/>';
        svg += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>';
      });
      svg += '<line class="xh" x1="0" x2="0" y1="' + m.t + '" y2="' + (m.t + ih) + '" stroke="var(--ink-3)" stroke-dasharray="3 3" opacity="0"/>';
      o.series.forEach(function (s, si) { svg += '<circle class="pt pt' + si + '" r="4" fill="' + s.color + '" stroke="var(--surface)" stroke-width="2" opacity="0"/>'; });
      svg += '</svg>';
      el.innerHTML = svg; el.appendChild(tip);
      var s = el.querySelector('svg'), xh = el.querySelector('.xh');
      s.addEventListener('pointermove', function (e) {
        var r = s.getBoundingClientRect(), px = e.clientX - r.left, i = NX.clamp(Math.round(((px - m.l) / iw) * (n - 1)), 0, n - 1);
        xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('opacity', 1);
        o.series.forEach(function (se, si) { var p = el.querySelector('.pt' + si); p.setAttribute('cx', x(i)); p.setAttribute('cy', y(se.values[i])); p.setAttribute('opacity', 1); });
        tip.hidden = false;
        tip.innerHTML = '<b>' + o.labels[i] + '</b>' + o.series.map(function (se) { return '<span><i style="background:' + se.color + '"></i>' + se.name + ' <b>' + se.values[i] + '</b></span>'; }).join('');
        tip.style.left = NX.clamp(x(i) + 12, 0, W - 150) + 'px'; tip.style.top = '8px';
      });
      s.addEventListener('pointerleave', function () { tip.hidden = true; xh.setAttribute('opacity', 0); o.series.forEach(function (_, si) { el.querySelector('.pt' + si).setAttribute('opacity', 0); }); });
    }
    render();
    var ro = new ResizeObserver(NX.debounce(render, 80)); ro.observe(el);
    return { render: render, destroy: function () { ro.disconnect(); } };
  };
})();
