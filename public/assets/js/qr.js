/* NEXUS — QR code generator. No libraries: byte mode, error correction M, versions 1–10 (up to 213 bytes), automatic mask choice.
   NX.qr.matrix(text) → array of rows of booleans.   NX.qr.svg(text, { size, margin, dark, light, label }) → an SVG string.
   Works in the browser and in Node (module.exports), so the tests can check it against a real QR reader. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { var NX = (root.NX = root.NX || {}); NX.qr = api; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /* version → [EC codewords per block, blocks of the shorter size, data codewords of a short block, blocks one codeword longer] (level M) */
  var VER = { 1: [10, 1, 16, 0], 2: [16, 1, 28, 0], 3: [26, 1, 44, 0], 4: [18, 2, 32, 0], 5: [24, 2, 43, 0], 6: [16, 4, 27, 0], 7: [18, 4, 31, 0], 8: [22, 2, 38, 2], 9: [22, 3, 36, 2], 10: [26, 4, 43, 1] };
  var ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

  function dataCodewords(v) { var t = VER[v]; return t[1] * t[2] + t[3] * (t[2] + 1); }
  function capacity(v) { return Math.floor((dataCodewords(v) * 8 - 4 - (v >= 10 ? 16 : 8)) / 8); }

  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return Array.prototype.slice.call(new TextEncoder().encode(s));
    return Array.prototype.slice.call(Buffer.from(s, 'utf8'));
  }
  /* GF(256), polynomial 0x11D */
  function mul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; }
  function divisor(deg) {
    var r = [], i, j, root = 1; for (i = 0; i < deg - 1; i++) r.push(0); r.push(1);
    for (i = 0; i < deg; i++) { for (j = 0; j < r.length; j++) { r[j] = mul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; } root = mul(root, 2); }
    return r;
  }
  function remainder(data, div) {
    var r = div.map(function () { return 0; });
    data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); div.forEach(function (c, i) { r[i] ^= mul(c, f); }); });
    return r;
  }
  var bit = function (x, i) { return ((x >>> i) & 1) !== 0; };

  function buildCodewords(bytes, v) {
    var bits = [], push = function (val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(4, 4); push(bytes.length, v >= 10 ? 16 : 8); bytes.forEach(function (b) { push(b, 8); });
    var cap = dataCodewords(v) * 8; push(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
    var data = []; for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; data.push(b); }
    for (var pad = 0xec; data.length < dataCodewords(v); pad ^= 0xec ^ 0x11) data.push(pad);
    var t = VER[v], ecLen = t[0], div = divisor(ecLen), blocks = [], pos = 0, nb = t[1] + t[3];
    for (var j = 0; j < nb; j++) { var len = t[2] + (j < t[1] ? 0 : 1), d = data.slice(pos, pos + len); pos += len; blocks.push({ d: d, e: remainder(d, div) }); }
    var out = [], maxD = t[2] + (t[3] ? 1 : 0), x, y;
    for (x = 0; x < maxD; x++) for (y = 0; y < nb; y++) if (x < blocks[y].d.length) out.push(blocks[y].d[x]);
    for (x = 0; x < ecLen; x++) for (y = 0; y < nb; y++) out.push(blocks[y].e[x]);
    return out;
  }

  function matrix(text) {
    var bytes = utf8(String(text)), v = 1; while (v <= 10 && bytes.length > capacity(v)) v++;
    if (v > 10) throw new Error('That is too long for a QR code (' + bytes.length + ' bytes, the limit is ' + capacity(10) + ').');
    var size = v * 4 + 17, mod = [], fn = [], i, j;
    for (i = 0; i < size; i++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    var set = function (x, y, dark) { if (x >= 0 && x < size && y >= 0 && y < size) { mod[y][x] = dark; fn[y][x] = true; } };
    // timing, finders (with separators), alignment
    for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (p) { for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) { var d = Math.max(Math.abs(dx), Math.abs(dy)); set(p[0] + dx, p[1] + dy, d !== 2 && d !== 4); } });
    var al = ALIGN[v], n = al.length;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) { if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue; for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++) set(al[i] + ax, al[j] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1); }
    // reserve the format areas now (real values are written per mask), then version info
    var drawFormat = function (mask) {
      var data = (0 << 3) | mask, rem = data; for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((data << 10) | rem) ^ 0x5412, q;
      for (q = 0; q <= 5; q++) set(8, q, bit(bits, q)); set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8));
      for (q = 9; q < 15; q++) set(14 - q, 8, bit(bits, q));
      for (q = 0; q < 8; q++) set(size - 1 - q, 8, bit(bits, q));
      for (q = 8; q < 15; q++) set(8, size - 15 + q, bit(bits, q));
      set(8, size - 8, true);
    };
    drawFormat(0);
    if (v >= 7) {
      var rem = v; for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var vb = (v << 12) | rem;
      for (i = 0; i < 18; i++) { var b = bit(vb, i), a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, b); set(c, a, b); }
    }
    // data bits in the zigzag
    var cw = buildCodewords(bytes, v), k2 = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!fn[y][x] && k2 < cw.length * 8) { mod[y][x] = bit(cw[k2 >>> 3], 7 - (k2 & 7)); k2++; }
      }
    }
    // pick the mask with the lowest penalty
    var MASK = [
      function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; }, function (x, y) { return x % 3 === 0; }, function (x, y) { return (x + y) % 3 === 0; },
      function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; }, function (x, y) { return ((x * y) % 2) + ((x * y) % 3) === 0; },
      function (x, y) { return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; }, function (x, y) { return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; }
    ];
    function applyMask(m) { for (var yy = 0; yy < size; yy++) for (var xx = 0; xx < size; xx++) if (!fn[yy][xx] && MASK[m](xx, yy)) mod[yy][xx] = !mod[yy][xx]; }
    function penalty() {
      var p = 0, y, x, run, line, dark = 0, s;
      for (y = 0; y < size; y++) { run = 1; for (x = 1; x < size; x++) { if (mod[y][x] === mod[y][x - 1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      for (x = 0; x < size; x++) { run = 1; for (y = 1; y < size; y++) { if (mod[y][x] === mod[y - 1][x]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { var c = mod[y][x]; if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3; }
      var A = '10111010000', B = '00001011101';
      for (y = 0; y < size; y++) { line = mod[y].map(function (b) { return b ? '1' : '0'; }).join(''); for (s = 0; s + 11 <= size; s++) { var w = line.substr(s, 11); if (w === A || w === B) p += 40; } }
      for (x = 0; x < size; x++) { line = ''; for (y = 0; y < size; y++) line += mod[y][x] ? '1' : '0'; for (s = 0; s + 11 <= size; s++) { var w2 = line.substr(s, 11); if (w2 === A || w2 === B) p += 40; } }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (mod[y][x]) dark++;
      p += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
      return p;
    }
    var best = 0, bestP = Infinity;
    for (var m = 0; m < 8; m++) { applyMask(m); drawFormat(m); var pp = penalty(); if (pp < bestP) { bestP = pp; best = m; } applyMask(m); }
    applyMask(best); drawFormat(best);
    return mod;
  }

  function svg(text, o) {
    o = o || {}; var m = matrix(text), n = m.length, q = o.margin == null ? 4 : o.margin, tot = n + q * 2, d = '';
    for (var y = 0; y < n; y++) { var x = 0; while (x < n) { if (!m[y][x]) { x++; continue; } var s = x; while (x < n && m[y][x]) x++; d += 'M' + (s + q) + ' ' + (y + q) + 'h' + (x - s) + 'v1h-' + (x - s) + 'z'; } }
    var sz = o.size ? ' width="' + o.size + '" height="' + o.size + '"' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + tot + ' ' + tot + '"' + sz + ' shape-rendering="crispEdges" role="img" aria-label="' + String(o.label || 'QR code').replace(/[&<>"]/g, '') + '"><rect width="' + tot + '" height="' + tot + '" fill="' + (o.light || '#fff') + '"/><path d="' + d + '" fill="' + (o.dark || '#0e1b30') + '"/></svg>';
  }
  return { matrix: matrix, svg: svg, capacity: function () { return capacity(10); } };
});
