/* Document previews: turns a record into something you can actually look at.
     image  – the uploaded picture itself
     pages  – numbered page images: PDFs (rendered with Poppler when it is installed) and the sample documents (drawn on the fly)
     pdf    – a PDF the server cannot render (no Poppler): the browser's own PDF viewer is embedded instead
     text   – a plain-text file
     none   – a record with no file behind it
   Rendered PDF pages are cached next to the file, encrypted like the file itself. Access checks happen in the routes, not here. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const db = require('./db');
const U = require('./util');
const ocr = require('./ocr');
const samples = require('./samples');

const PDF_MAX_PAGES = 40;
const run = (cmd, args, timeout) => new Promise((res) => {
  execFile(cmd, args, { timeout: timeout || 40000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => res(err ? null : String(stdout || '') + String(stderr || '')));
});
const pageCountCache = new Map();

const rowOf = (ownerId, id) => db.get('SELECT * FROM docs WHERE owner_id=? AND id=?', ownerId, id);
const isSample = (node) => !!(node && node.sample && node.type === 'document');

async function pdfPages(d) {
  if (pageCountCache.has(d.sha256)) return pageCountCache.get(d.sha256);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxp-'));
  try {
    const f = path.join(tmp, 'in.pdf'); fs.writeFileSync(f, U.decBuf(fs.readFileSync(d.path)));
    const out = await run(ocr.bin('pdfinfo'), [f], 15000), m = out && /Pages:\s+(\d+)/.exec(out);
    const n = m ? Math.min(parseInt(m[1], 10), PDF_MAX_PAGES) : 1; pageCountCache.set(d.sha256, n); return n;
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
}

/* what is behind this record, and how can it be shown */
async function describe(ownerId, node, ownerName) {
  const d = node && node.type === 'document' ? rowOf(ownerId, node.id) : null;
  if (d && fs.existsSync(d.path)) {
    const base = { name: d.filename, mime: d.mime, size: d.size, original: true, sample: false };
    if (d.mime.startsWith('image/')) return Object.assign(base, { kind: 'image', pages: 1 });
    if (d.mime === 'text/plain') return Object.assign(base, { kind: 'text', pages: 1 });
    if (d.mime === 'application/pdf') {
      const av = await ocr.available();
      if (av.pdftoppm) return Object.assign(base, { kind: 'pages', pages: await pdfPages(d) });
      return Object.assign(base, { kind: 'pdf', pages: 1 });
    }
    return Object.assign(base, { kind: 'none', pages: 0 });
  }
  if (isSample(node)) return { kind: 'pages', pages: samples.pageCount(node), of: Math.max(node.pages || 1, samples.pageCount(node)), original: false, sample: true, name: node.label, mime: 'image/svg+xml', size: (node.kb || 0) * 1024, owner: ownerName };
  return { kind: 'none', pages: 0, original: false, sample: false };
}

/* the words in a record, for the Text tab */
function textOf(ownerId, node, ownerName) {
  const d = node && node.type === 'document' ? rowOf(ownerId, node.id) : null;
  if (d && d.text) return U.decText(d.text);
  if (d) return '';
  if (isSample(node)) return samples.textOf(node, ownerName);
  return '';
}

/* ---------- page images ---------- */
function cachePath(d, tag) { return path.join(path.dirname(d.path), d.id + '.' + tag + '.png'); }
async function renderPdfPage(d, n, thumb) {
  const tag = thumb ? 't' : 'p' + n, cp = cachePath(d, tag);
  try { return U.decBuf(fs.readFileSync(cp)); } catch (e) { /* not cached yet */ }
  return U.lock('pg:' + d.id + ':' + tag, async () => {
    try { return U.decBuf(fs.readFileSync(cp)); } catch (e) { /* still not cached */ }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxp-'));
    try {
      const f = path.join(tmp, 'in.pdf'); fs.writeFileSync(f, U.decBuf(fs.readFileSync(d.path)));
      const res = await run(ocr.bin('pdftoppm'), ['-png', '-r', thumb ? '42' : '105', '-f', String(thumb ? 1 : n), '-l', String(thumb ? 1 : n), '-singlefile', f, path.join(tmp, 'out')], 45000);
      const out = path.join(tmp, 'out.png');
      if (res === null || !fs.existsSync(out)) throw new U.HttpError(502, 'That page could not be drawn. Download the original instead.');
      const buf = fs.readFileSync(out); try { fs.writeFileSync(cp, U.encBuf(buf), { mode: 0o600 }); } catch (e) { /* the cache is optional */ }
      return buf;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  });
}
function dropCache(d) {
  try { fs.readdirSync(path.dirname(d.path)).forEach((f) => { if (f.startsWith(d.id + '.') && f.endsWith('.png')) { try { fs.unlinkSync(path.join(path.dirname(d.path), f)); } catch (e) { /* ignore */ } } }); } catch (e) { /* folder gone */ }
}

/* one page as { type, body, etag }; thumb asks for a small first page */
async function page(ownerId, node, ownerName, n, thumb) {
  const info = await describe(ownerId, node, ownerName);
  n = /^\d{1,3}$/.test(String(n)) ? parseInt(n, 10) : 0;
  if (info.kind === 'none') throw new U.HttpError(404, 'There is nothing to show for this record.');
  if (info.kind === 'text' || info.kind === 'pdf') throw new U.HttpError(404, 'This file is shown as text or in the PDF viewer, not as page images.');
  if (n < 1 || n > info.pages) throw new U.HttpError(404, 'That page does not exist.');
  if (info.sample) {
    const r = samples.render(node, ownerName, n), body = Buffer.from(r.svg, 'utf8');
    return { type: 'image/svg+xml; charset=utf-8', body, etag: '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 20) + '"' };
  }
  const d = rowOf(ownerId, node.id);
  if (info.kind === 'image') { const body = U.decBuf(fs.readFileSync(d.path)); return { type: d.mime, body, etag: '"' + d.sha256.slice(0, 20) + '"' }; }
  const body = await renderPdfPage(d, n, thumb);
  return { type: 'image/png', body, etag: '"' + d.sha256.slice(0, 16) + (thumb ? 't' : 'p' + n) + '"' };
}

/* ---------- search inside a document: boxes for the words that match, as fractions of the page ---------- */
const wordCache = new Map();
const clean = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
async function pdfWords(d) {
  const key = 'pdf:' + d.sha256; if (wordCache.has(key)) return wordCache.get(key);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxf-')); let pages = [];
  try {
    const f = path.join(tmp, 'in.pdf'); fs.writeFileSync(f, U.decBuf(fs.readFileSync(d.path)));
    const out = await run(ocr.bin('pdftotext'), ['-bbox', '-f', '1', '-l', '12', f, '-'], 30000) || '';
    const re = /<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g; let m, n = 0;
    while ((m = re.exec(out))) {
      n++; const W = +m[1], H = +m[2], ws = []; const wr = /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g; let w;
      while ((w = wr.exec(m[3]))) ws.push({ s: w[5].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), x: +w[1] / W, y: +w[2] / H, w: (+w[3] - +w[1]) / W, h: (+w[4] - +w[2]) / H });
      pages.push({ p: n, words: ws });
    }
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  wordCache.set(key, pages); if (wordCache.size > 30) wordCache.delete(wordCache.keys().next().value); return pages;
}
async function imageWords(d) {
  const key = 'img:' + d.sha256; if (wordCache.has(key)) return wordCache.get(key);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxf-')); let pages = [];
  try {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[d.mime] || 'png', f = path.join(tmp, 'in.' + ext); fs.writeFileSync(f, U.decBuf(fs.readFileSync(d.path)));
    const out = await run(ocr.bin('tesseract'), [f, 'stdout', '-l', 'eng', 'tsv'], 60000) || '', ws = []; let W = 0, H = 0;
    out.split('\n').forEach((ln) => { const c = ln.split('\t'); if (c.length < 12) return; if (c[0] === '1') { W = +c[8]; H = +c[9]; } else if (c[0] === '5' && c[11].trim() && W && H) ws.push({ s: c[11], x: +c[6] / W, y: +c[7] / H, w: +c[8] / W, h: +c[9] / H }); });
    pages = [{ p: 1, words: ws }];
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  wordCache.set(key, pages); if (wordCache.size > 30) wordCache.delete(wordCache.keys().next().value); return pages;
}
/* a scanned PDF has no text layer: read the first pages as pictures instead (what OCR reports is cached like the rest) */
async function scanWords(d) {
  const key = 'scan:' + d.sha256; if (wordCache.has(key)) return wordCache.get(key);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxf-')); const pages = [];
  try {
    const total = await pdfPages(d);
    for (let n = 1; n <= Math.min(total, 2); n++) {
      const png = await renderPdfPage(d, n, false), f = path.join(tmp, 'p' + n + '.png'); fs.writeFileSync(f, png);
      const out = await run(ocr.bin('tesseract'), [f, 'stdout', '-l', 'eng', 'tsv'], 60000) || '', ws = []; let W = 0, H = 0;
      out.split('\n').forEach((ln) => { const c = ln.split('\t'); if (c.length < 12) return; if (c[0] === '1') { W = +c[8]; H = +c[9]; } else if (c[0] === '5' && c[11].trim() && W && H) ws.push({ s: c[11], x: +c[6] / W, y: +c[7] / H, w: +c[8] / W, h: +c[9] / H }); });
      pages.push({ p: n, words: ws });
    }
  } catch (e) { /* no pictures, no boxes */ } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  wordCache.set(key, pages); if (wordCache.size > 30) wordCache.delete(wordCache.keys().next().value); return pages;
}
/* { boxes: false } means this kind of file has no word positions, so the viewer searches the text instead */
async function find(ownerId, node, ownerName, q) {
  q = String(q || '').trim().slice(0, 80);
  const terms = q.split(/\s+/).map(clean).filter(Boolean).slice(0, 6);
  if (!terms.length || terms.join('').length < 2) return { q, boxes: true, count: 0, hits: [] };
  const info = await describe(ownerId, node, ownerName); let pages = null;
  if (info.sample) pages = samples.words(node, ownerName);
  else {
    const d = rowOf(ownerId, node.id), av = await ocr.available();
    if (d && info.kind === 'pages' && av.pdftotext) {
      pages = await U.lock('find:' + d.sha256, () => pdfWords(d));
      if (!pages.some((p) => p.words.length) && av.tesseract) pages = await U.lock('find:' + d.sha256, () => scanWords(d));
    }
    else if (d && info.kind === 'image' && av.tesseract) pages = await U.lock('find:' + d.sha256, () => imageWords(d));
  }
  if (!pages || !pages.some((p) => p.words.length)) return { q, boxes: false, count: 0, hits: [] };
  const hits = [];
  pages.forEach((pg) => {
    const ws = pg.words, cw = ws.map((w) => clean(w.s));
    for (let i = 0; i < ws.length && hits.length < 200; i++) {
      let ok = true; for (let j = 0; j < terms.length; j++) if (!cw[i + j] || !cw[i + j].includes(terms[j])) { ok = false; break; }
      if (!ok) continue;
      const run1 = ws.slice(i, i + terms.length), x0 = Math.min(...run1.map((w) => w.x)), x1 = Math.max(...run1.map((w) => w.x + w.w)), y0 = Math.min(...run1.map((w) => w.y)), y1 = Math.max(...run1.map((w) => w.y + w.h));
      const r = (v) => Math.round(v * 10000) / 10000;
      hits.push({ p: pg.p, x: r(x0), y: r(y0), w: r(x1 - x0), h: r(y1 - y0) });
    }
  });
  return { q, boxes: true, count: hits.length, hits };
}

/* answer a request with one page image (ETag, so a revisit costs nothing) */
const IMG_CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'";
async function serve(c, ownerId, ownerName, node, pageNo, thumb) {
  const pg = await page(ownerId, node, ownerName, pageNo, thumb), h = { ETag: pg.etag, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' };
  c.handled = true;
  if (c.req.headers['if-none-match'] === pg.etag) { c.res.writeHead(304, h); c.res.end(); return; }
  c.res.writeHead(200, Object.assign(h, { 'Content-Type': pg.type, 'Content-Length': pg.body.length, 'Content-Disposition': 'inline', 'Content-Security-Policy': IMG_CSP }));
  c.res.end(pg.body);
}
/* the stored original, decrypted, shown in the browser or as a download */
function sendOriginal(c, ownerId, id, label, inline) {
  const d = rowOf(ownerId, id);
  if (!d || !fs.existsSync(d.path)) throw new U.HttpError(404, 'The original file is not stored for this record.');
  const data = U.decBuf(fs.readFileSync(d.path));
  c.res.writeHead(200, {
    'Content-Type': d.mime === 'text/plain' ? 'text/plain; charset=utf-8' : d.mime, 'Content-Length': data.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    'Content-Disposition': U.disposition(inline ? 'inline' : 'attachment', d.filename || label), 'Content-Security-Policy': d.mime === 'application/pdf' ? "frame-ancestors 'self'" : IMG_CSP
  });
  c.res.end(data); c.handled = true;
}

module.exports = { describe, textOf, page, find, serve, sendOriginal, dropCache, isSample, rowOf };
