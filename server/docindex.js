/* Document text and search, in memory only.
   Documents are stored encrypted (AES-256-GCM). To answer a question about what is inside them, NEXUS decrypts a person's document text once, keeps it in
   this cache, and builds a small BM25 keyword index over it, split into passages that remember the page they came from.
   - Nothing here is ever written to disk: no plaintext copy, no search table. Restarting the server forgets it all.
   - Bounded: a few owners at a time (least recently used goes first), a size cap per owner, and an idle timeout.
   - Always rebuilt after a change: uploads, approvals, deletions and demo resets call invalidate(); a cheap signature check catches anything else.
   - Permissions are NOT decided here. The index covers one owner's own documents; the caller filters every result by who is asking, every time. */
'use strict';
const db = require('./db');
const U = require('./util');

const MAX_OWNERS = 6, IDLE_MS = 20 * 60000, MAX_CHARS_PER_OWNER = 4000000, MAX_PASSAGES = 6000, PASSAGE_MIN = 180, PASSAGE_MAX = 700;
const cache = new Map(); // ownerId → { sig, at, texts, passages, df, N, avg, bytes }

const STOP = new Set('a an and are as at be by for from has have how i if in is it its me my of on or that the their this to was were what when where which who why will with you your do does did can could should would about any all there them they these those than then so we our us not no but also into out over under per via'.split(' '));
/* light stemming: plurals and -ing/-ed endings, enough for "exclusions" to meet "excluded" */
function stem(w) {
  if (w.length > 5 && /ing$/.test(w)) w = w.slice(0, -3); else if (w.length > 4 && /ed$/.test(w)) w = w.slice(0, -2);
  if (w.length > 4 && /ies$/.test(w)) w = w.slice(0, -3) + 'y'; else if (w.length > 4 && /(sses|ches|shes|xes)$/.test(w)) w = w.slice(0, -2); else if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && /(ion|ment|ness)$/.test(w)) w = w.replace(/(ion|ment|ness)$/, '');
  if (w.length > 4 && /e$/.test(w)) w = w.slice(0, -1);
  return w;
}
function tokens(s) { return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t)).map(stem); }
/* words a person uses and the words policies use */
const SYN = { exclusion: ['exclude', 'not covered', 'does not cover', 'limitation'], excluded: ['exclusion'], premium: ['payable', 'instalment'], nominee: ['beneficiary', 'nomination'], claim: ['reimburse', 'settlement'], cover: ['coverage', 'insured', 'sum insured'], expiry: ['expire', 'valid until', 'valid till', 'renewal'], renew: ['renewal', 'expiry'], deductible: ['excess', 'copay', 'co-payment'], waiting: ['waiting period'], address: ['residence', 'resident'] };
function expand(q) {
  const base = tokens(q), out = new Set(base);
  String(q || '').toLowerCase().split(/[^a-z]+/).forEach((w) => { const s = SYN[w] || SYN[stem(w)]; if (s) s.forEach((x) => tokens(x).forEach((t) => out.add(t))); });
  return { base, all: Array.from(out) };
}

/* passages: a paragraph, or a few short lines together, never across a page break */
function passagesOf(docId, title, text) {
  const out = [], pages = String(text || '').split('\f');
  pages.forEach((pg, pi) => {
    if (!pg.trim()) return;
    const paras = pg.split(/\n\s*\n+/).map((p) => p.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
    let cur = '';
    const flush = () => { if (cur.trim().length > 12) out.push({ doc: docId, title, page: pi + 1, n: out.length, text: cur.trim() }); cur = ''; };
    paras.forEach((para) => {
      /* OCR and plain text often use single newlines: join lines until a passage is a useful size */
      const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
      lines.forEach((line) => {
        if (line.length > PASSAGE_MAX) { flush(); for (let i = 0; i < line.length; i += PASSAGE_MAX) { cur = line.slice(i, i + PASSAGE_MAX); flush(); } return; }
        if (cur && cur.length + line.length + 1 > PASSAGE_MAX) flush();
        cur += (cur ? '\n' : '') + line;
        if (cur.length >= PASSAGE_MIN && /[.:;]$/.test(line) && cur.length > PASSAGE_MIN * 1.6) flush();
      });
      flush();
    });
  });
  return out;
}

/* extra: { sig, load() → [{ id, title, text }] } adds records that have no stored file (the sample records of a demo account). Their text is built on demand, never stored. */
function sigOf(ownerId, extra) {
  const r = db.get("SELECT COUNT(*) AS n, COALESCE(MAX(created),0) AS m, COALESCE(SUM(size),0) AS s FROM docs WHERE owner_id=? AND id NOT LIKE 'p\\_%' ESCAPE '\\'", ownerId);
  return r.n + ':' + r.m + ':' + r.s + (extra ? '|' + extra.sig : '');
}
function build(ownerId, extra) {
  const rows = db.all("SELECT id, filename, text FROM docs WHERE owner_id=? AND text IS NOT NULL AND id NOT LIKE 'p\\_%' ESCAPE '\\'", ownerId);
  const texts = {}, passages = []; let bytes = 0;
  for (const r of rows) {
    let t = ''; try { t = U.decText(r.text) || ''; } catch (e) { continue; }
    if (bytes + t.length > MAX_CHARS_PER_OWNER) t = t.slice(0, Math.max(0, MAX_CHARS_PER_OWNER - bytes));
    if (!t) continue; bytes += t.length; texts[r.id] = t;
    for (const p of passagesOf(r.id, r.filename, t)) { if (passages.length < MAX_PASSAGES) passages.push(p); }
  }
  if (extra) {
    let more = []; try { more = extra.load() || []; } catch (e) { more = []; }
    for (const r of more) {
      if (texts[r.id] || !r.text || bytes + r.text.length > MAX_CHARS_PER_OWNER) continue;
      bytes += r.text.length; texts[r.id] = r.text;
      for (const p of passagesOf(r.id, r.title, r.text)) { if (passages.length < MAX_PASSAGES) passages.push(p); }
    }
  }
  const df = new Map(); let total = 0;
  passages.forEach((p, i) => {
    p.i = i; p.tf = new Map(); const tk = tokens(p.title + ' ' + p.text); p.len = tk.length || 1; total += p.len;
    tk.forEach((t) => p.tf.set(t, (p.tf.get(t) || 0) + 1));
    p.tf.forEach((c, t) => df.set(t, (df.get(t) || 0) + 1));
  });
  return { sig: sigOf(ownerId, extra), at: Date.now(), used: Date.now(), texts, passages, df, N: passages.length, avg: passages.length ? total / passages.length : 1, bytes };
}
function get(ownerId, extra) {
  let e = cache.get(ownerId);
  if (e && e.sig !== sigOf(ownerId, extra)) { cache.delete(ownerId); e = null; } /* something changed that nobody announced */
  if (!e) {
    e = build(ownerId, extra); cache.set(ownerId, e);
    while (cache.size > MAX_OWNERS) { let oldest = null; cache.forEach((v, k) => { if (!oldest || v.used < cache.get(oldest).used) oldest = k; }); cache.delete(oldest); }
  }
  e.used = Date.now(); return e;
}

/* decrypted text by document id (the older cache's job, now bounded) */
const textsOf = (ownerId, extra) => get(ownerId, extra).texts;
const invalidate = (ownerId) => { if (ownerId) cache.delete(ownerId); else cache.clear(); };

/* BM25 over passages. opts: { docs: Set of document ids that may be searched (null = all), k, min } */
function search(ownerId, query, opts) {
  opts = opts || {};
  const ix = get(ownerId, opts.extra), q = expand(query); if (!ix.N || !q.all.length) return [];
  const k1 = 1.4, b = 0.75, hits = [];
  for (const p of ix.passages) {
    if (opts.docs && !opts.docs.has(p.doc)) continue;
    let s = 0;
    for (const t of q.all) {
      const f = p.tf.get(t); if (!f) continue;
      const d = ix.df.get(t) || 0, idf = Math.log(1 + (ix.N - d + 0.5) / (d + 0.5)), w = q.base.includes(t) ? 1 : 0.6;
      s += w * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * p.len / ix.avg));
    }
    if (s > (opts.min || 0)) hits.push({ doc: p.doc, title: p.title, page: p.page, n: p.n, text: p.text, score: Math.round(s * 1000) / 1000 });
  }
  hits.sort((a, c) => c.score - a.score);
  /* at most two passages per document, so one long policy does not crowd out the rest */
  const per = {}, out = [];
  for (const h of hits) { per[h.doc] = (per[h.doc] || 0) + 1; if (per[h.doc] <= (opts.perDoc || 2)) out.push(h); if (out.length >= (opts.k || 6)) break; }
  return out;
}
/* every passage of one document, in order (for summaries); only if the caller already knows the person may read it */
function passagesFor(ownerId, docId, max, extra) { return get(ownerId, extra).passages.filter((p) => p.doc === docId).slice(0, max || 60).map((p) => ({ doc: p.doc, title: p.title, page: p.page, n: p.n, text: p.text })); }

/* a demo account's sample records have no stored file; their text comes from the sample renderer, page by page */
function extraOf(ctx) {
  const nodes = ctx.g.nodes.filter((n) => n.type === 'document' && n.sample);
  if (!nodes.length) return null;
  return {
    sig: nodes.map((n) => n.id + '.' + (n.pages || 1)).join(',') + ':' + ctx.owner.name,
    load: () => { const samples = require('./samples'); return nodes.map((n) => ({ id: n.id, title: n.label, text: samples.textOf(n, ctx.owner.name).replace(/— Page \d+ of \d+ —\n?/g, '\f').replace(/^\f/, '') })); }
  };
}
const stats = () => { let passages = 0, bytes = 0; cache.forEach((e) => { passages += e.N; bytes += e.bytes; }); return { owners: cache.size, passages, chars: bytes, maxOwners: MAX_OWNERS }; };
const sweep = () => { const cut = Date.now() - IDLE_MS; cache.forEach((e, k) => { if (e.used < cut) cache.delete(k); }); };
setInterval(sweep, 60000).unref();

module.exports = { extraOf, textsOf, search, passagesFor, invalidate, stats, sweep, tokens, expand, passagesOf, MAX_OWNERS, IDLE_MS };
