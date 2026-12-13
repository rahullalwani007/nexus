/* Sample documents: the pictures behind the sample records. Every sample document in the demo workspace (and in "Fill with sample records")
   opens as real, readable pages: ID cards, a passport page, statements, policies, lab reports, agreements and so on.

   They are drawn as SVG from the record's own data (name, masked number, dates), nothing is stored, and the pages are served as images
   (an image never runs script). Every page carries a SAMPLE mark and uses invented institutions and numbers.
   The same drawing pass also collects the text on the page, so the "Text" tab shows exactly what is on the picture. */
'use strict';

const CARD = { w: 1000, h: 640 }, PAGE = { w: 794, h: 1123 };
const MAX_PAGES = 6;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function rng(seed) { let h = 1779033703 ^ String(seed).length; for (let i = 0; i < String(seed).length; i++) { h = Math.imul(h ^ String(seed).charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); } let a = h >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const fmtD = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? '' : String(x.getUTCDate()).padStart(2, '0') + '/' + String(x.getUTCMonth() + 1).padStart(2, '0') + '/' + x.getUTCFullYear(); };
const fmtLong = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? '' : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const money = (n) => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000);

/* the stored numbers are masked (P••••••38); the picture shows a full invented number that ends the same way */
function fill(masked, seed, kind) {
  const R = rng(seed + ':' + masked), s = String(masked || '');
  return s.replace(/•/g, () => (kind === 'alpha' ? 'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(R() * 23)] : String(Math.floor(R() * 10))));
}

/* where each word sits on a page, as fractions of the page, so the viewer can draw a box around a match.
   Widths come from Helvetica's own proportions (narrow letters narrow, capitals wide), close enough to put a box on the word. */
const NARROW = new Set("iljtfI.,:;'|!()[]/ ".split('')), WIDE = new Set('mwMW@%'.split('')), CAPS = /[A-Z0-9]/;
function glyphW(ch) { return NARROW.has(ch) ? (ch === ' ' ? 0.278 : 0.27) : WIDE.has(ch) ? 0.82 : CAPS.test(ch) ? 0.69 : 0.53; }
function textW(str, size, bold, ls) { let t = 0; for (const ch of str) t += glyphW(ch) * size * (bold ? 1.05 : 1) + ls; return t; }
function wordBoxes(c) {
  const out = [];
  c.boxes.forEach((b) => {
    const total = textW(b.s, b.size, b.bold, b.ls); let x = b.anchor === 'middle' ? b.x - total / 2 : b.anchor === 'end' ? b.x - total : b.x;
    b.s.split(/(\s+)/).forEach((part) => {
      const w = textW(part, b.size, b.bold, b.ls);
      if (part.trim()) out.push({ s: part, x: x / c.w, y: (b.y - b.size * 0.82) / c.h, w: w / c.w, h: (b.size * 1.12) / c.h });
      x += w;
    });
  });
  return out;
}

/* ---------- a tiny drawing kit that also remembers the words it draws ---------- */
function canvas(w, h) {
  const out = [], words = [], boxes = [];
  const c = {
    w, h, out, words, boxes,
    raw: (s) => out.push(s),
    rect: (x, y, ww, hh, o) => { o = o || {}; out.push('<rect x="' + x + '" y="' + y + '" width="' + ww + '" height="' + hh + '" rx="' + (o.r || 0) + '" fill="' + (o.fill || 'none') + '"' + (o.stroke ? ' stroke="' + o.stroke + '" stroke-width="' + (o.sw || 1) + '"' : '') + (o.op ? ' opacity="' + o.op + '"' : '') + '/>'); },
    line: (x1, y1, x2, y2, o) => { o = o || {}; out.push('<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + (o.stroke || '#cfd6df') + '" stroke-width="' + (o.sw || 1) + '"' + (o.dash ? ' stroke-dasharray="' + o.dash + '"' : '') + '/>'); },
    circle: (cx, cy, r, o) => { o = o || {}; out.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + (o.fill || 'none') + '"' + (o.stroke ? ' stroke="' + o.stroke + '" stroke-width="' + (o.sw || 1) + '"' : '') + (o.op ? ' opacity="' + o.op + '"' : '') + '/>'); },
    text: (x, y, s, o) => {
      o = o || {}; s = String(s == null ? '' : s); if (!s) return;
      out.push('<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 13) + '" font-weight="' + (o.bold ? 700 : o.weight || 400) + '" fill="' + (o.fill || '#1b2433') + '"' + (o.anchor ? ' text-anchor="' + o.anchor + '"' : '') + (o.ls ? ' letter-spacing="' + o.ls + '"' : '') + (o.mono ? ' font-family="ui-monospace,Menlo,Consolas,monospace"' : o.serif ? ' font-family="Georgia,\'Times New Roman\',serif"' : '') + (o.italic ? ' font-style="italic"' : '') + (o.op ? ' opacity="' + o.op + '"' : '') + '>' + esc(s) + '</text>');
      if (!o.nowords) words.push({ y: Math.round(y / 6), x, s });
      if (!o.nowords) boxes.push({ x, y, s, size: o.size || 13, anchor: o.anchor || 'start', bold: !!(o.bold || (o.weight || 0) >= 600), ls: o.ls || 0 });
    },
    /* wrap a paragraph to a width measured in characters */
    para: (x, y, s, o) => {
      o = o || {}; const size = o.size || 13, per = o.chars || Math.floor((o.width || 600) / (size * 0.52)), lh = o.lh || size * 1.55; const ws = String(s).split(/\s+/); let ln = '', yy = y;
      ws.forEach((w) => { if ((ln + ' ' + w).trim().length > per) { c.text(x, yy, ln, o); yy += lh; ln = w; } else ln = (ln + ' ' + w).trim(); });
      if (ln) { c.text(x, yy, ln, o); yy += lh; } return yy;
    },
    /* a table: columns = [{ label, x, w, anchor }], rows = arrays of strings */
    table: (x, y, cols, rows, o) => {
      o = o || {}; const rh = o.rh || 26, width = cols[cols.length - 1].x + cols[cols.length - 1].w - cols[0].x;
      c.rect(x, y, width, rh, { fill: o.head || '#eef2f6' });
      cols.forEach((col) => c.text(col.anchor === 'end' ? x + col.x + col.w - 8 : x + col.x + 8, y + rh * 0.66, col.label, { size: 11, bold: true, fill: '#445064', anchor: col.anchor }));
      rows.forEach((row, i) => {
        const yy = y + rh * (i + 1); if (i % 2) c.rect(x, yy, width, rh, { fill: '#f8fafc' }); c.line(x, yy + rh, x + width, yy + rh, { stroke: '#e6ebf1' });
        row.forEach((cell, j) => { const col = cols[j], fl = typeof cell === 'object' && cell ? cell : { s: cell }; c.text(col.anchor === 'end' ? x + col.x + col.w - 8 : x + col.x + 8, yy + rh * 0.66, fl.s, { size: o.size || 12, anchor: col.anchor, fill: fl.fill, bold: fl.bold, mono: col.mono }); });
      });
      return y + rh * (rows.length + 1);
    },
    /* a pseudo QR code: decorative, with the three corner finders */
    qr: (x, y, size, seed) => {
      const n = 25, u = size / n, R = rng('qr' + seed); c.rect(x - 6, y - 6, size + 12, size + 12, { fill: '#fff', stroke: '#d9dee5' });
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const finder = (i < 7 && j < 7) || (i < 7 && j >= n - 7) || (i >= n - 7 && j < 7); if (finder) continue; if (R() > 0.5) out.push('<rect x="' + (x + i * u).toFixed(1) + '" y="' + (y + j * u).toFixed(1) + '" width="' + u.toFixed(1) + '" height="' + u.toFixed(1) + '" fill="#111"/>'); }
      [[0, 0], [n - 7, 0], [0, n - 7]].forEach((p) => { const fx = x + p[0] * u, fy = y + p[1] * u; c.rect(fx, fy, 7 * u, 7 * u, { fill: '#111' }); c.rect(fx + u, fy + u, 5 * u, 5 * u, { fill: '#fff' }); c.rect(fx + 2 * u, fy + 2 * u, 3 * u, 3 * u, { fill: '#111' }); });
    },
    barcode: (x, y, ww, hh, seed) => { const R = rng('bc' + seed); let xx = x; while (xx < x + ww - 4) { const bw = 1 + Math.floor(R() * 3); if (R() > 0.35) out.push('<rect x="' + xx + '" y="' + y + '" width="' + bw + '" height="' + hh + '" fill="#111"/>'); xx += bw + 1 + Math.floor(R() * 2); } },
    /* a portrait placeholder: head and shoulders */
    photo: (x, y, ww, hh, tint) => { c.rect(x, y, ww, hh, { fill: tint || '#d7e3ee', r: 6 }); out.push('<circle cx="' + (x + ww / 2) + '" cy="' + (y + hh * 0.38) + '" r="' + ww * 0.19 + '" fill="#8aa0b4"/><path d="M' + (x + ww * 0.14) + ' ' + (y + hh) + ' Q' + (x + ww * 0.5) + ' ' + (y + hh * 0.5) + ' ' + (x + ww * 0.86) + ' ' + (y + hh) + ' Z" fill="#8aa0b4"/>'); },
    seal: (cx, cy, r, label, col) => { col = col || '#0a7c78'; c.circle(cx, cy, r, { stroke: col, sw: 2.5, op: 0.55 }); c.circle(cx, cy, r - 7, { stroke: col, sw: 1, op: 0.55 }); c.text(cx, cy + 4, label, { size: Math.max(9, r / 4.2), bold: true, fill: col, anchor: 'middle', op: 0.6, nowords: true }); },
    stamp: (x, y, label, col) => { col = col || '#b3261e'; out.push('<g transform="rotate(-8 ' + x + ' ' + y + ')" opacity="0.62"><rect x="' + (x - 70) + '" y="' + (y - 22) + '" width="140" height="44" rx="6" fill="none" stroke="' + col + '" stroke-width="3"/>'); out.push('<text x="' + x + '" y="' + (y + 7) + '" font-size="22" font-weight="800" fill="' + col + '" text-anchor="middle" letter-spacing="2">' + esc(label) + '</text></g>'); },
    signature: (x, y, name, seed) => { const R = rng('sig' + seed); let d = 'M' + x + ' ' + y; for (let i = 0; i < 7; i++) d += ' q' + (6 + R() * 10) + ' ' + (-18 + R() * 30) + ' ' + (12 + R() * 8) + ' ' + (-6 + R() * 12); out.push('<path d="' + d + '" fill="none" stroke="#1d3a6b" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>'); c.line(x - 6, y + 14, x + 150, y + 14, { stroke: '#8b95a3' }); c.text(x - 6, y + 30, name, { size: 11, fill: '#5b6676' }); },
    watermark: () => out.push('<g transform="rotate(-24 ' + w / 2 + ' ' + h / 2 + ')" opacity="0.07"><text x="' + w / 2 + '" y="' + (h / 2 + 40) + '" font-size="' + Math.round(w / 5) + '" font-weight="900" text-anchor="middle" fill="#0e1b30" letter-spacing="8">SAMPLE</text></g>'),
    svg: () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" font-family="Helvetica,Arial,sans-serif">' + out.join('') + '</svg>',
    lines: () => { const by = {}; words.forEach((q) => { (by[q.y] = by[q.y] || []).push(q); }); return Object.keys(by).map(Number).sort((a, b) => a - b).map((k) => by[k].sort((a, b) => a.x - b.x).map((q) => q.s).join('   ')).join('\n'); }
  };
  return c;
}

/* ---------- shared page furniture ---------- */
function paper(ctx, brand, color, title, ref) {
  const c = canvas(PAGE.w, PAGE.h); c.rect(0, 0, PAGE.w, PAGE.h, { fill: '#ffffff' });
  c.rect(0, 0, PAGE.w, 8, { fill: color });
  c.circle(64, 62, 21, { fill: color }); c.text(64, 69, brand.charAt(0), { size: 21, bold: true, fill: '#fff', anchor: 'middle', nowords: true });
  c.text(96, 60, brand, { size: 21, bold: true, fill: '#16202e' }); if (title) c.text(96, 79, title, { size: 11.5, fill: '#667386' });
  c.text(PAGE.w - 54, 60, ref || '', { size: 11, fill: '#667386', anchor: 'end', mono: true });
  c.line(54, 100, PAGE.w - 54, 100, { stroke: '#dfe5ec' });
  c.line(54, PAGE.h - 66, PAGE.w - 54, PAGE.h - 66, { stroke: '#dfe5ec' });
  c.text(54, PAGE.h - 44, brand + ' · ' + (ref || ''), { size: 10, fill: '#8a95a5' });
  c.text(PAGE.w - 54, PAGE.h - 44, 'Page ' + ctx.page + ' of ' + ctx.total, { size: 10, fill: '#8a95a5', anchor: 'end' });
  c.text(PAGE.w / 2, PAGE.h - 24, 'Sample document created by NEXUS for demonstration. Not a real record.', { size: 9, fill: '#a0a9b6', anchor: 'middle', nowords: true });
  return c;
}
function kvBlock(c, x, y, pairs, o) {
  o = o || {}; const col = o.col || 190, rh = o.rh || 24;
  pairs.forEach((p, i) => { c.text(x, y + i * rh, p[0], { size: 11, fill: '#6b7686' }); c.text(x + col, y + i * rh, p[1], { size: o.size || 12.5, bold: true, fill: '#1b2433', mono: p[2] }); });
  return y + pairs.length * rh;
}
const CLAUSES = [
  ['Definitions', 'In this document the words below carry the meaning given here unless the context requires otherwise. “Party” means each person named on the first page, and “Effective Date” means the date shown on the schedule.'],
  ['Term', 'This arrangement begins on the Effective Date and continues for the period stated on the schedule, unless it ends earlier under the terms below or is renewed in writing by both parties before it expires.'],
  ['Payments', 'All amounts are due on the dates stated in the schedule. A payment is treated as received when it reaches the account named in the schedule. Late payments may carry a reasonable charge as described in the schedule.'],
  ['Responsibilities', 'Each party agrees to act in good faith, to keep the other informed of anything that affects this arrangement, and to give reasonable notice before making a change that could affect the other party.'],
  ['Changes', 'A change to any term is valid only when it is recorded in writing and acknowledged by every party. A change takes effect on the date the last party acknowledges it.'],
  ['Notices', 'A notice is delivered when it is sent to the address or email shown on the first page. Each party should tell the other promptly if those details change.'],
  ['Records', 'Each party keeps a copy of this document and of the schedule. A copy kept in digital form is as valid as the signed original for every purpose connected with this arrangement.'],
  ['Ending early', 'Either party may end this arrangement early by giving the notice period stated in the schedule. Amounts already earned or paid up to that date stay with the party they belong to.'],
  ['Disputes', 'The parties first try to settle any disagreement by talking. If that does not work, they may use mediation before going to a court that has authority over the place named in the schedule.'],
  ['General', 'If any part of this document is found to be invalid, the rest continues to apply. Headings are for convenience only and do not change the meaning of any term.']
];
function clausePage(c, startY, from, count, numberStart) {
  let y = startY;
  for (let i = 0; i < count; i++) { const cl = CLAUSES[(from + i) % CLAUSES.length]; c.text(54, y, (numberStart + i) + '.  ' + cl[0], { size: 14, bold: true, fill: '#1b2433' }); y = c.para(54, y + 24, cl[1], { size: 12.5, width: PAGE.w - 108, fill: '#2d3748', lh: 20 }) + 18; }
  return y;
}

/* ---------- the document kinds ---------- */
function bgCard(ctx, base) { const c = canvas(CARD.w, CARD.h); c.rect(0, 0, CARD.w, CARD.h, { fill: '#e8ecf1' }); c.rect(36, 40, CARD.w - 72, CARD.h - 80, { fill: '#000', op: 0.07, r: 26 }); c.rect(30, 30, CARD.w - 60, CARD.h - 60, { fill: base, r: 24 }); return c; }

function passport(ctx) {
  const { owner, node } = ctx, no = fill(node.number, node.id, 'alpha'), c = bgCard(ctx, '#f6efe2');
  if (ctx.page === 1) {
    c.rect(30, 30, CARD.w - 60, 74, { fill: '#7a1f2b', r: 24 }); c.rect(30, 80, CARD.w - 60, 24, { fill: '#7a1f2b' });
    c.text(CARD.w / 2, 78, 'PASSPORT', { size: 34, bold: true, fill: '#f4e3c3', anchor: 'middle', ls: 8 }); c.text(70, 72, 'Republic of Sampleland', { size: 14, fill: '#f4e3c3' });
    c.photo(70, 134, 190, 240, '#cfdbe6');
    kvBlock(c, 300, 152, [['Type', 'P'], ['Country code', 'SPL'], ['Passport no.', no, true], ['Surname', owner.split(' ').slice(-1)[0].toUpperCase()], ['Given names', owner.split(' ').slice(0, -1).join(' ').toUpperCase()], ['Nationality', 'SAMPLELANDER'], ['Date of birth', '14/09/1996'], ['Sex / place of birth', 'F  ·  BENGALURU']], { col: 190, rh: 31, size: 15 });
    kvBlock(c, 300, 404, [['Date of issue', fmtD(node.issued)], ['Date of expiry', fmtD(node.expires)]], { col: 190, rh: 31, size: 15 });
    c.seal(850, 330, 66, 'ISSUED', '#7a1f2b'); c.signature(640, 460, owner, node.id);
    c.rect(54, 500, CARD.w - 108, 96, { fill: '#fffdf6', stroke: '#e1d6bd', r: 8 });
    const l1 = ('P<SPL' + owner.split(' ').slice(-1)[0].toUpperCase() + '<<' + owner.split(' ').slice(0, -1).join('<').toUpperCase()).padEnd(44, '<').slice(0, 44), l2 = (no + '<4SPL9609149F' + fmtD(node.expires).split('/').reverse().join('').slice(2) + '<<<<<<<<<<<<<<04').padEnd(44, '<').slice(0, 44);
    c.text(70, 538, l1, { size: 24, mono: true, ls: 2, fill: '#2b2b2b' }); c.text(70, 574, l2, { size: 24, mono: true, ls: 2, fill: '#2b2b2b' });
  } else {
    c.text(CARD.w / 2, 92, 'ADDRESS AND ENDORSEMENTS', { size: 20, bold: true, anchor: 'middle', fill: '#7a1f2b', ls: 3 });
    kvBlock(c, 80, 150, [['Name of father', 'SAMPLE FATHER'], ['Name of mother', 'SAMPLE MOTHER'], ['Address', '12, Lakeview Road, Indiranagar'], ['', 'Bengaluru 560038'], ['File number', 'BLR1' + fill('•••••••', node.id + 'f')]], { col: 200, rh: 38, size: 15 });
    c.rect(80, 380, CARD.w - 160, 150, { stroke: '#d9cfb6', fill: '#fffdf6', r: 8 }); c.text(100, 412, 'Observations', { size: 12, fill: '#8a7f66' }); c.text(100, 444, 'Valid for travel to all countries unless stated otherwise.', { size: 14, fill: '#4a4333' });
  }
  c.watermark(); return c;
}
function idCard(ctx, o) {
  const { owner, node } = ctx, c = bgCard(ctx, o.bg), no = fill(node.number, node.id);
  if (ctx.page === 1) {
    c.rect(30, 30, CARD.w - 60, 92, { fill: o.head, r: 24 }); c.rect(30, 90, CARD.w - 60, 32, { fill: o.head });
    c.text(66, 88, o.title, { size: 28, bold: true, fill: '#fff' }); c.text(CARD.w - 66, 88, o.sub, { size: 14, fill: '#fff', anchor: 'end', op: 0.9 });
    c.photo(66, 158, 200, 250, '#cdd9e5');
    kvBlock(c, 306, 190, o.fields(owner, no, node), { col: 190, rh: 40, size: 18 });
    c.text(CARD.w / 2, 560, no, { size: 40, mono: true, bold: true, anchor: 'middle', fill: '#1b2433', ls: 3 }); c.barcode(310, 578, 380, 26, node.id);
    c.qr(790, 410, 120, node.id);
  } else {
    c.rect(30, 30, CARD.w - 60, 70, { fill: o.head, r: 24 }); c.rect(30, 70, CARD.w - 60, 30, { fill: o.head }); c.text(66, 78, o.back || 'Details', { size: 22, bold: true, fill: '#fff' });
    kvBlock(c, 70, 160, o.backFields ? o.backFields(owner, no, node) : [['Address', '12, Lakeview Road, Indiranagar'], ['', 'Bengaluru 560038'], ['Valid till', fmtD(node.expires) || 'Life']], { col: 190, rh: 44, size: 17 });
    c.qr(780, 150, 150, node.id + 'b'); c.barcode(70, 520, 520, 40, node.id + 'b'); c.signature(640, 520, owner, node.id);
  }
  c.watermark(); return c;
}
const nationalId = (ctx) => idCard(ctx, { bg: '#fbfaf5', head: '#c25b17', title: 'NATIONAL IDENTITY CARD', sub: 'Republic of Sampleland', fields: (o, no, n) => [['Name', o], ['Date of birth', '14/09/1996'], ['Sex', 'Female'], ['Issued', fmtD(n.issued)]] });
const panCard = (ctx) => idCard(ctx, { bg: '#eef3fb', head: '#1f4e9d', title: 'PERMANENT ACCOUNT NUMBER CARD', sub: 'Income Tax Department', fields: (o, no, n) => [['Name', o.toUpperCase()], ['Father’s name', 'SAMPLE FATHER'], ['Date of birth', '14/09/1996'], ['Issued', fmtD(n.issued)]] });
const drivingLicence = (ctx) => idCard(ctx, { bg: '#f2f7ef', head: '#2a7a4a', title: 'DRIVING LICENCE', sub: 'State Transport Authority', back: 'Vehicle classes and endorsements', fields: (o, no, n) => [['Name', o], ['Date of birth', '14/09/1996'], ['Issued', fmtD(n.issued)], ['Valid till', fmtD(n.expires)]], backFields: (o, no, n) => [['Classes', 'MCWG, LMV'], ['Blood group', 'B+'], ['Address', '12, Lakeview Road, Indiranagar, Bengaluru'], ['Valid till', fmtD(n.expires)]] });
function vehicleRc(ctx) {
  const { owner, node } = ctx, c = bgCard(ctx, '#f5f1e6'), no = fill(node.number, node.id, 'alpha');
  c.rect(30, 30, CARD.w - 60, 80, { fill: '#6b4e16', r: 24 }); c.rect(30, 70, CARD.w - 60, 40, { fill: '#6b4e16' }); c.text(66, 82, 'CERTIFICATE OF VEHICLE REGISTRATION', { size: 25, bold: true, fill: '#fff' });
  if (ctx.page === 1) { c.text(CARD.w / 2, 190, no, { size: 56, mono: true, bold: true, anchor: 'middle', ls: 4 }); kvBlock(c, 80, 250, [['Owner', owner.toUpperCase()], ['Registered on', fmtD(node.issued)], ['Make and model', 'Hatchback 1.2 Petrol'], ['Colour', 'Pearl white'], ['Fuel', 'Petrol']], { col: 230, rh: 46, size: 19 }); c.qr(800, 250, 130, node.id); }
  else { kvBlock(c, 80, 170, [['Chassis no.', fill('•••••••••••••••••', node.id + 'ch', 'alpha')], ['Engine no.', fill('••••••••••', node.id + 'en', 'alpha')], ['Seating', '5'], ['Unladen weight', '905 kg'], ['Registering authority', 'Regional Transport Office']], { col: 230, rh: 46, size: 19 }); c.stamp(780, 470, 'VERIFIED', '#2a7a4a'); }
  c.watermark(); return c;
}

function degree(ctx) {
  const { owner, node } = ctx, c = canvas(PAGE.w, PAGE.h); c.rect(0, 0, PAGE.w, PAGE.h, { fill: '#fffdf7' });
  c.rect(26, 26, PAGE.w - 52, PAGE.h - 52, { stroke: '#8a6d1d', sw: 4 }); c.rect(40, 40, PAGE.w - 80, PAGE.h - 80, { stroke: '#8a6d1d', sw: 1 });
  if (ctx.page === 1) {
    c.circle(PAGE.w / 2, 168, 52, { stroke: '#8a6d1d', sw: 3 }); c.text(PAGE.w / 2, 178, 'SU', { size: 34, bold: true, fill: '#8a6d1d', anchor: 'middle', serif: true, nowords: true });
    c.text(PAGE.w / 2, 280, 'SAMPLE UNIVERSITY OF TECHNOLOGY', { size: 22, bold: true, anchor: 'middle', serif: true, fill: '#4a3a0c', ls: 2 });
    c.text(PAGE.w / 2, 360, 'This is to certify that', { size: 17, anchor: 'middle', serif: true, italic: true });
    c.text(PAGE.w / 2, 430, owner.toUpperCase(), { size: 38, bold: true, anchor: 'middle', serif: true, fill: '#1b2433', ls: 2 });
    c.text(PAGE.w / 2, 500, 'has satisfied all requirements and is hereby awarded the degree of', { size: 16, anchor: 'middle', serif: true, italic: true });
    c.text(PAGE.w / 2, 570, 'BACHELOR OF TECHNOLOGY', { size: 30, bold: true, anchor: 'middle', serif: true, fill: '#4a3a0c' }); c.text(PAGE.w / 2, 606, 'in Computer Science and Engineering', { size: 18, anchor: 'middle', serif: true });
    c.text(PAGE.w / 2, 676, 'with First Class with Distinction', { size: 16, anchor: 'middle', serif: true });
    c.text(PAGE.w / 2, 740, 'Awarded on ' + fmtLong(node.issued), { size: 15, anchor: 'middle', serif: true }); c.text(PAGE.w / 2, 770, 'Roll number ' + fill(node.number.replace('Roll ', ''), node.id), { size: 13, anchor: 'middle', mono: true, fill: '#5b6676' });
    c.signature(150, 900, 'Vice-Chancellor', node.id); c.signature(520, 900, 'Registrar', node.id + 'r'); c.seal(PAGE.w / 2, 930, 56, 'SEAL', '#8a6d1d');
  } else {
    c.text(PAGE.w / 2, 120, 'STATEMENT OF MARKS', { size: 24, bold: true, anchor: 'middle', serif: true, fill: '#4a3a0c', ls: 3 });
    const R = rng(node.id); const subj = ['Mathematics I', 'Physics', 'Programming in C', 'Data Structures', 'Digital Logic', 'Operating Systems', 'Databases', 'Computer Networks', 'Algorithms', 'Software Engineering', 'Machine Learning', 'Project'];
    c.table(80, 170, [{ label: 'Course', x: 0, w: 330 }, { label: 'Credits', x: 330, w: 90, anchor: 'end' }, { label: 'Marks', x: 420, w: 100, anchor: 'end' }, { label: 'Grade', x: 520, w: 94, anchor: 'end' }], subj.map((s) => { const m = 66 + Math.floor(R() * 30); return [s, '4', String(m), m > 89 ? 'A+' : m > 79 ? 'A' : 'B+']; }), { rh: 32, size: 13 });
    c.text(80, 640, 'Cumulative grade point average: 8.6 / 10', { size: 15, bold: true, serif: true }); c.stamp(600, 740, 'VERIFIED', '#8a6d1d');
  }
  c.watermark(); return c;
}

function bankStatement(ctx) {
  const { owner, node } = ctx, R = rng(node.id), c = paper(ctx, 'Northwind Bank', '#1f4e9d', 'Statement of account', 'A/C ' + fill(node.number.replace('A/C ', ''), node.id));
  const month = new Date(node.issued || Date.now()); const per = month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (ctx.page === 1) {
    kvBlock(c, 54, 150, [['Account holder', owner], ['Account number', fill(node.number.replace('A/C ', ''), node.id), true], ['Account type', 'Savings account'], ['Branch', 'Indiranagar, Bengaluru'], ['Statement period', '1 – ' + (month.getUTCDate()) + ' ' + per]], { col: 150 });
    const op = 84215.4, items = [['Opening balance', op], ['Total credits', 112000], ['Total debits', 67382.65], ['Closing balance', op + 112000 - 67382.65]];
    items.forEach((it, i) => { const x = 54 + i * 172; c.rect(x, 292, 160, 74, { fill: i === 3 ? '#e8f0fb' : '#f6f8fb', r: 10 }); c.text(x + 14, 318, it[0], { size: 11, fill: '#667386' }); c.text(x + 14, 348, money(it[1]), { size: 17, bold: true, fill: '#16202e' }); });
  }
  const merch = [['UPI / Fresh Basket', -1840.5], ['Salary credit – Sampleworks Ltd', 98000], ['Electricity bill – CityPower', -2310], ['UPI / Metro rides', -640], ['Rent – transfer to landlord', -32000], ['Interest credit', 482.3], ['UPI / Cafe Aroma', -420], ['Insurance premium – SecureLife', -4120], ['ATM withdrawal', -5000], ['Refund – TechMart', 2999], ['Mobile recharge', -599], ['UPI / Pharmacy', -870], ['Dividend credit', 1210], ['Streaming subscription', -649], ['UPI / Fuel', -2400], ['Transfer from savings pot', 9308.7], ['Broadband bill', -1180], ['UPI / Groceries', -2290], ['Interest credit', 0.0], ['Salary arrears', 0]].filter((m) => m[1] !== 0);
  const per1 = ctx.page === 1 ? 21 : 30, startY = ctx.page === 1 ? 410 : 140, off = ctx.page === 1 ? 0 : 21 + (ctx.page - 2) * 30;
  let bal = 84215.4; const rows = [];
  for (let i = 0; i < off + per1; i++) { const m = merch[(i * 7 + 3) % merch.length], amt = m[1] * (0.9 + R() * 0.2); bal += amt; if (i >= off) { const d = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1 + Math.min(27, Math.floor(i * 1.1)))); rows.push([fmtD(d), m[0], 'TXN' + String(100000 + Math.floor(R() * 899999)), amt < 0 ? money(-amt) : '', amt > 0 ? money(amt) : '', money(bal)]); } }
  c.table(54, startY, [{ label: 'Date', x: 0, w: 80 }, { label: 'Description', x: 80, w: 236 }, { label: 'Reference', x: 316, w: 90, mono: true }, { label: 'Debit', x: 406, w: 90, anchor: 'end' }, { label: 'Credit', x: 496, w: 90, anchor: 'end' }, { label: 'Balance', x: 586, w: 100, anchor: 'end' }], rows, { rh: 28, size: 11.5 });
  c.watermark(); return c;
}
function incomeTax(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'Income Tax Department', '#1f6f5f', 'Return acknowledgement', node.number);
  if (ctx.page === 1) { c.text(54, 150, 'ITR-1 acknowledgement', { size: 24, bold: true }); kvBlock(c, 54, 195, [['Name', owner], ['Permanent account number', 'ABCDE' + fill('••••', node.id) + 'F', true], ['Assessment year', '2026-27'], ['Filed on', fmtLong(node.issued)], ['Acknowledgement no.', '8' + fill('••••••••••••', node.id + 'a'), true], ['Filing mode', 'Electronically, with verification']], { col: 230 }); c.stamp(600, 440, 'FILED', '#1f6f5f'); c.qr(600, 500, 120, node.id); }
  else if (ctx.page === 2) { c.text(54, 150, 'Income details', { size: 20, bold: true }); c.table(54, 180, [{ label: 'Head of income', x: 0, w: 430 }, { label: 'Amount (INR)', x: 430, w: 256, anchor: 'end' }], [['Salary', '14,40,000.00'], ['Less: standard deduction', '(50,000.00)'], ['Income from house property', '(0.00)'], ['Income from other sources', '18,320.00'], [{ s: 'Gross total income', bold: true }, { s: '14,08,320.00', bold: true }]], { rh: 34, size: 13 }); }
  else if (ctx.page === 3) { c.text(54, 150, 'Deductions', { size: 20, bold: true }); c.table(54, 180, [{ label: 'Section', x: 0, w: 130 }, { label: 'Description', x: 130, w: 300 }, { label: 'Amount (INR)', x: 430, w: 256, anchor: 'end' }], [['80C', 'Provident fund and savings', '1,50,000.00'], ['80D', 'Health insurance premium', '24,500.00'], ['80TTA', 'Interest on savings', '10,000.00'], [{ s: 'Total', bold: true }, '', { s: '1,84,500.00', bold: true }]], { rh: 34, size: 13 }); }
  else { c.text(54, 150, 'Tax computation', { size: 20, bold: true }); c.table(54, 180, [{ label: 'Item', x: 0, w: 430 }, { label: 'Amount (INR)', x: 430, w: 256, anchor: 'end' }], [['Taxable income', '12,23,820.00'], ['Tax on taxable income', '1,02,400.00'], ['Health and education cess', '4,096.00'], ['Tax already paid (TDS)', '1,14,560.00'], [{ s: 'Refund due', bold: true }, { s: '8,064.00', bold: true }]], { rh: 34, size: 13 }); c.signature(54, 520, owner, node.id); }
  c.watermark(); return c;
}
function policy(ctx, o) {
  const { owner, node } = ctx, no = fill(node.number, node.id), c = paper(ctx, 'SecureLife Insurance', o.color, o.title, no);
  if (ctx.page === 1) {
    c.text(54, 150, 'Policy schedule', { size: 24, bold: true }); kvBlock(c, 54, 196, [['Policyholder', owner], ['Policy number', no, true], ['Plan', o.plan], ['Policy start', fmtLong(node.issued)], ['Policy end', node.expires ? fmtLong(node.expires) : 'As per trip dates'], ['Sum insured', o.sum], ['Annual premium', o.premium]], { col: 190 });
    c.stamp(630, 205, 'IN FORCE', '#2a7a4a'); c.text(54, 410, 'Cover at a glance', { size: 16, bold: true }); c.table(54, 428, [{ label: 'Benefit', x: 0, w: 430 }, { label: 'Limit', x: 430, w: 256, anchor: 'end' }], o.benefits, { rh: 32, size: 12.5 }); c.signature(54, 760, 'Authorised signatory', node.id); c.seal(640, 780, 52, 'SECURELIFE', o.color);
  } else { c.text(54, 150, 'Terms and conditions', { size: 20, bold: true }); clausePage(c, 192, ctx.page * 3, 4, (ctx.page - 2) * 4 + 1); }
  c.watermark(); return c;
}
const healthPolicy = (ctx) => policy(ctx, { color: '#0f766e', title: 'Health insurance policy', plan: 'Family Floater Plus', sum: 'INR 10,00,000', premium: 'INR 24,500', benefits: [['Hospitalisation (room rent, treatment)', 'Up to sum insured'], ['Pre and post hospitalisation', '60 and 90 days'], ['Day-care procedures', 'Covered'], ['Annual health check-up', 'INR 3,000'], ['Ambulance cover', 'INR 2,500 per claim'], ['Waiting period (pre-existing)', '24 months']] });
const carPolicy = (ctx) => policy(ctx, { color: '#b45309', title: 'Motor insurance policy', plan: 'Comprehensive', sum: 'INR 4,25,000 (insured value)', premium: 'INR 11,900', benefits: [['Own damage', 'Up to insured value'], ['Third-party liability', 'As per law'], ['Personal accident (owner)', 'INR 15,00,000'], ['Roadside assistance', 'Included'], ['No-claim bonus', '35%']] });
const travelPolicy = (ctx) => policy(ctx, { color: '#be185d', title: 'Travel insurance', plan: 'International Trip Cover', sum: 'USD 100,000', premium: 'INR 1,850', benefits: [['Emergency medical expenses', 'USD 100,000'], ['Trip cancellation', 'INR 1,50,000'], ['Baggage loss or delay', 'INR 40,000'], ['Passport loss', 'INR 15,000'], ['Flight delay (6 hours or more)', 'INR 5,000']] });
function labReport(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'City Labs', '#0f766e', 'Pathology report', node.number.replace(/•/g, '4'));
  if (ctx.page === 1) {
    kvBlock(c, 54, 146, [['Patient', owner], ['Age / sex', '30 years / Female'], ['Referred by', 'Dr. Sunita Iyer'], ['Collected', fmtLong(addDays(node.issued, -1))], ['Reported', fmtLong(node.issued)]], { col: 120, rh: 22 }); c.barcode(560, 138, 180, 54, node.id);
    c.text(54, 296, 'Complete blood count', { size: 16, bold: true });
    c.table(54, 312, [{ label: 'Test', x: 0, w: 280 }, { label: 'Result', x: 280, w: 110, anchor: 'end' }, { label: 'Unit', x: 390, w: 90 }, { label: 'Reference range', x: 480, w: 160 }, { label: 'Flag', x: 640, w: 46 }], [['Haemoglobin', '13.2', 'g/dL', '12.0 – 15.5', { s: 'N', fill: '#2a7a4a' }], ['Total leucocyte count', '6,800', '/µL', '4,000 – 11,000', { s: 'N', fill: '#2a7a4a' }], ['Platelet count', '2.4', 'lakh/µL', '1.5 – 4.1', { s: 'N', fill: '#2a7a4a' }], ['Red blood cell count', '4.6', 'mill/µL', '3.9 – 5.0', { s: 'N', fill: '#2a7a4a' }], ['Haematocrit', '40.1', '%', '36 – 46', { s: 'N', fill: '#2a7a4a' }], ['Vitamin D (25-OH)', '24', 'ng/mL', '30 – 100', { s: 'L', fill: '#b3261e' }]], { rh: 32, size: 12.5 });
  } else if (ctx.page === 2) {
    c.text(54, 146, 'Lipid profile and glucose', { size: 16, bold: true });
    c.table(54, 162, [{ label: 'Test', x: 0, w: 280 }, { label: 'Result', x: 280, w: 110, anchor: 'end' }, { label: 'Unit', x: 390, w: 90 }, { label: 'Reference range', x: 480, w: 160 }, { label: 'Flag', x: 640, w: 46 }], [['Fasting glucose', '92', 'mg/dL', '70 – 99', { s: 'N', fill: '#2a7a4a' }], ['Total cholesterol', '188', 'mg/dL', '< 200', { s: 'N', fill: '#2a7a4a' }], ['LDL cholesterol', '104', 'mg/dL', '< 100', { s: 'H', fill: '#b45309' }], ['HDL cholesterol', '58', 'mg/dL', '> 50', { s: 'N', fill: '#2a7a4a' }], ['Triglycerides', '118', 'mg/dL', '< 150', { s: 'N', fill: '#2a7a4a' }], ['HbA1c', '5.3', '%', '< 5.7', { s: 'N', fill: '#2a7a4a' }]], { rh: 32, size: 12.5 });
  } else { c.text(54, 146, 'Interpretation', { size: 16, bold: true }); c.para(54, 176, 'Vitamin D is below the reference range. LDL cholesterol is borderline. All other values are within range. Results should be read together with the clinical picture; please discuss them with your doctor.', { size: 13, width: 640, lh: 21 }); c.signature(54, 360, 'Dr. M. Rao, MD (Pathology)', node.id); c.seal(600, 370, 50, 'CITY LABS', '#0f766e'); }
  c.watermark(); return c;
}
function vaccination(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'Health Ministry', '#1d4ed8', 'Vaccination certificate', node.number.replace(/•/g, '5'));
  c.text(54, 150, 'Certificate of vaccination', { size: 24, bold: true }); kvBlock(c, 54, 196, [['Beneficiary', owner], ['Date of birth', '14/09/1996'], ['Certificate no.', fill(node.number.replace('Cert ', ''), node.id), true], ['Issued', fmtLong(node.issued)]], { col: 170 }); c.qr(560, 176, 150, node.id);
  c.table(54, 400, [{ label: 'Dose', x: 0, w: 90 }, { label: 'Vaccine', x: 90, w: 250 }, { label: 'Date', x: 340, w: 130 }, { label: 'Batch', x: 470, w: 130, mono: true }, { label: 'Site', x: 600, w: 86 }], [['1', 'Influenza (quadrivalent)', fmtD(addDays(node.issued, -365)), 'FL-48210', 'City clinic'], ['2', 'Tetanus booster', fmtD(addDays(node.issued, -120)), 'TT-90311', 'City clinic'], ['3', 'Influenza (quadrivalent)', fmtD(node.issued), 'FL-51877', 'City clinic']], { rh: 34, size: 12.5 });
  c.stamp(600, 640, 'VERIFIED', '#1d4ed8'); c.watermark(); return c;
}
function agreement(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'Sample Legal Services', '#4338ca', 'Rental agreement', node.number.replace(/•/g, '7'));
  if (ctx.page === 1) {
    c.text(PAGE.w / 2, 150, 'RESIDENTIAL RENTAL AGREEMENT', { size: 22, bold: true, anchor: 'middle', ls: 1 });
    c.para(54, 196, 'This agreement is made on ' + fmtLong(node.issued) + ' between Mr. R. Menon (the “Landlord”) and ' + owner + ' (the “Tenant”) for the residential premises at 12, Lakeview Road, Indiranagar, Bengaluru 560038.', { size: 13.5, width: 680, lh: 22 });
    kvBlock(c, 54, 310, [['Monthly rent', 'INR 32,000'], ['Security deposit', 'INR 1,92,000'], ['Term', fmtLong(node.issued) + ' to ' + fmtLong(node.expires)], ['Notice period', 'Two months']], { col: 170 });
    clausePage(c, 450, 0, 3, 1);
  } else if (ctx.page === ctx.total) { c.text(54, 150, 'Signatures', { size: 20, bold: true }); c.para(54, 184, 'The parties have signed this agreement on the date written above, in the presence of the witnesses named below.', { size: 13, width: 680, lh: 21 }); c.signature(70, 330, 'Landlord: Mr. R. Menon', node.id); c.signature(430, 330, 'Tenant: ' + owner, node.id + 't'); c.signature(70, 480, 'Witness 1', node.id + 'w1'); c.signature(430, 480, 'Witness 2', node.id + 'w2'); c.stamp(600, 640, 'REGISTERED', '#4338ca'); }
  else clausePage(c, 150, ctx.page * 2, 4, (ctx.page - 1) * 4 - 1);
  c.watermark(); return c;
}
function invoice(ctx, o) {
  const { owner, node } = ctx, no = fill(node.number, node.id), c = paper(ctx, 'TechMart', '#0e7490', 'Tax invoice', no);
  c.text(54, 150, 'TAX INVOICE', { size: 24, bold: true }); kvBlock(c, 54, 190, [['Invoice no.', no, true], ['Date', fmtLong(node.issued)], ['Payment', 'Card ending 4417']], { col: 130 }); kvBlock(c, 430, 190, [['Billed to', owner], ['Address', '12, Lakeview Road, Bengaluru']], { col: 90 });
  c.table(54, 330, [{ label: 'Item', x: 0, w: 380 }, { label: 'Qty', x: 380, w: 60, anchor: 'end' }, { label: 'Rate (INR)', x: 440, w: 120, anchor: 'end' }, { label: 'Amount (INR)', x: 560, w: 126, anchor: 'end' }], [[o.item, '1', money(o.price), money(o.price)], ['Extended warranty (24 months)', '1', money(o.warranty), money(o.warranty)]], { rh: 36, size: 13 });
  const sub = o.price + o.warranty, gst = Math.round(sub * 0.18 * 100) / 100; kvBlock(c, 430, 500, [['Subtotal', money(sub)], ['GST (18%)', money(gst)], ['Total', money(sub + gst)]], { col: 150, rh: 28 });
  c.text(54, 640, 'Serial number: ' + fill('••••••••••', node.id + 's', 'alpha'), { size: 12, mono: true, fill: '#445064' }); c.stamp(160, 760, 'PAID', '#2a7a4a'); c.watermark(); return c;
}
function warranty(ctx, o) {
  const { owner, node } = ctx, no = fill(node.number, node.id), c = paper(ctx, 'TechMart Care', '#0e7490', 'Warranty certificate', no);
  if (ctx.page === 1) { c.text(54, 150, 'Warranty certificate', { size: 24, bold: true }); kvBlock(c, 54, 196, [['Product', o.item], ['Owner', owner], ['Warranty number', no, true], ['Purchased', fmtLong(node.issued)], ['Covered until', fmtLong(node.expires)], ['Coverage', 'Manufacturing defects, parts and labour']], { col: 190 }); c.seal(620, 300, 62, 'WARRANTY', '#0e7490'); }
  else { c.text(54, 150, 'What is covered', { size: 20, bold: true }); clausePage(c, 192, 4, 3, 1); }
  c.watermark(); return c;
}
function itinerary(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'Skyline Airways', '#7c3aed', 'E-ticket and itinerary', node.number.replace(/•/g, 'X'));
  if (ctx.page === 1) {
    c.text(54, 150, 'Booking confirmed', { size: 24, bold: true }); kvBlock(c, 54, 192, [['Passenger', owner.toUpperCase()], ['Booking reference (PNR)', fill(node.number.replace('PNR ', ''), node.id, 'alpha'), true], ['Issued', fmtLong(node.issued)]], { col: 210 });
    c.table(54, 300, [{ label: 'Flight', x: 0, w: 90 }, { label: 'From', x: 90, w: 190 }, { label: 'To', x: 280, w: 190 }, { label: 'Departs', x: 470, w: 130 }, { label: 'Seat', x: 600, w: 86 }], [['SK 402', 'Bengaluru (BLR)', 'Singapore (SIN)', fmtD(addDays(node.issued, 40)) + ' 09:40', '14A'], ['SK 405', 'Singapore (SIN)', 'Bengaluru (BLR)', fmtD(addDays(node.issued, 46)) + ' 22:15', '14A']], { rh: 40, size: 12.5 });
    c.rect(54, 470, 686, 150, { fill: '#f5f3ff', r: 14, stroke: '#ddd6fe' }); c.text(78, 506, 'BOARDING PASS', { size: 12, bold: true, fill: '#6d28d9', ls: 2 }); c.text(78, 548, owner.toUpperCase(), { size: 20, bold: true }); c.text(78, 580, 'BLR → SIN   SK 402   Gate 22   Seat 14A', { size: 14 }); c.barcode(470, 500, 240, 90, node.id);
  } else if (ctx.page === 2) { c.text(54, 150, 'Fare details', { size: 20, bold: true }); c.table(54, 180, [{ label: 'Item', x: 0, w: 430 }, { label: 'Amount (INR)', x: 430, w: 256, anchor: 'end' }], [['Base fare', '41,200.00'], ['Fuel surcharge', '6,400.00'], ['Airport taxes and fees', '5,918.00'], [{ s: 'Total paid', bold: true }, { s: '53,518.00', bold: true }]], { rh: 34, size: 13 }); }
  else { c.text(54, 150, 'Baggage and conditions', { size: 20, bold: true }); clausePage(c, 192, 6, 3, 1); }
  c.watermark(); return c;
}
function generic(ctx) {
  const { owner, node } = ctx, c = paper(ctx, 'NEXUS Sample', '#0a7c78', node.sub || 'Document', node.number || node.id);
  c.text(54, 150, node.label, { size: 24, bold: true }); kvBlock(c, 54, 196, [['Holder', owner], ['Reference', node.number || '—', true], ['Issued', fmtLong(node.issued) || '—'], ['Expires', node.expires ? fmtLong(node.expires) : 'Does not expire']], { col: 150 });
  clausePage(c, 340, ctx.page, 3, 1); c.watermark(); return c;
}

const KINDS = {
  d_passport: [passport, 2], d_aadhaar: [nationalId, 2], d_pan: [panCard, 1], d_dl: [drivingLicence, 2], d_car_rc: [vehicleRc, 2], d_degree: [degree, 2],
  d_bank_stmt: [bankStatement, 3], d_itr: [incomeTax, 4], d_health: [healthPolicy, 6], d_car_ins: [carPolicy, 5], d_travel_ins: [travelPolicy, 4], d_vacc: [vaccination, 1], d_lab: [labReport, 3],
  d_rent: [agreement, 6], d_lap_inv: [(c) => invoice(c, { item: 'Ultrabook 14" 16 GB / 512 GB', price: 78990, warranty: 4990 }), 1], d_phone_inv: [(c) => invoice(c, { item: 'Smartphone 256 GB', price: 54990, warranty: 2990 }), 1],
  d_lap_war: [(c) => warranty(c, { item: 'Ultrabook 14" 16 GB / 512 GB' }), 2], d_phone_war: [(c) => warranty(c, { item: 'Smartphone 256 GB' }), 2], d_ticket: [itinerary, 3],
  /* the rest of the demo vault: the ones with their own look; anything not listed here is drawn by generic() from its own data */
  d_sav_stmt: [bankStatement, 3], d_sched: [healthPolicy, 4], d_old_pp: [passport, 2],
  d_term: [(c) => policy(c, { color: '#1d4ed8', title: 'Term life policy', plan: 'Term Protect to age 60', sum: 'INR 1,00,00,000', premium: 'INR 14,200', benefits: [['Death benefit', 'Sum assured, paid to the nominee'], ['Accidental death rider', 'Additional INR 25,00,000'], ['Terminal illness', 'Advance of 50% of the sum assured'], ['Waiver of premium', 'On disability']] }), 5],
  d_home_ins: [(c) => policy(c, { color: '#a16207', title: 'Home insurance', plan: 'Home Contents Cover', sum: 'INR 12,00,000 (contents)', premium: 'INR 3,650', benefits: [['Fire and allied perils', 'Up to sum insured'], ['Theft and burglary', 'Up to INR 6,00,000'], ['Electronic equipment', 'Up to INR 2,00,000'], ['Alternate accommodation', 'INR 1,20,000']] }), 4],
  d_pa: [(c) => policy(c, { color: '#be123c', title: 'Personal accident cover', plan: 'Individual Accident Plan', sum: 'INR 25,00,000', premium: 'INR 2,300', benefits: [['Accidental death', 'Sum insured'], ['Permanent total disability', 'Sum insured'], ['Temporary total disability', 'INR 5,000 a week'], ['Hospital cash', 'INR 1,500 a day']] }), 2],
  d_fridge_inv: [(c) => invoice(c, { item: 'Refrigerator, double door 260 L', price: 28990, warranty: 1990 }), 1],
  d_fridge_war: [(c) => warranty(c, { item: 'Refrigerator, double door 260 L' }), 2], d_ac_war: [(c) => warranty(c, { item: 'Split air conditioner 1.5 ton' }), 2]
};

/* the second demo owner's records are drawn like the first one's */
Object.assign(KINDS, { pd_passport: KINDS.d_passport, pd_aadhaar: KINDS.d_aadhaar, pd_bank: KINDS.d_bank_stmt, pd_health: KINDS.d_health, pd_term: KINDS.d_term, pd_lab: KINDS.d_lab, pd_rent: KINDS.d_rent, pd_phone: KINDS.d_phone_inv });
function pageCount(node) { const k = KINDS[node.id]; return Math.min(k ? k[1] : 1, Math.max(1, Math.min(node.pages || 1, MAX_PAGES))) || 1; }
/* the one entry point: draw page n of a sample record */
function render(node, ownerName, n) {
  const total = pageCount(node), page = Math.min(Math.max(1, n | 0), total), k = KINDS[node.id], fn = k ? k[0] : generic;
  const c = fn({ owner: ownerName || 'Sample Owner', node, page, total });
  return { svg: c.svg(), text: c.lines(), page, total };
}
/* every word of every page with its box, for the viewer's search */
function words(node, ownerName) {
  const total = pageCount(node), k = KINDS[node.id], fn = k ? k[0] : generic, pages = [];
  for (let n = 1; n <= total; n++) { const c = fn({ owner: ownerName || 'Sample Owner', node, page: n, total }); pages.push({ p: n, words: wordBoxes(c) }); }
  return pages;
}
function textOf(node, ownerName) { const t = pageCount(node), parts = []; for (let i = 1; i <= t; i++) parts.push('— Page ' + i + ' of ' + t + ' —\n' + render(node, ownerName, i).text); return parts.join('\n\n'); }

module.exports = { render, pageCount, textOf, words, MAX_PAGES };
