/* Text extraction for uploads. Everything is read on this computer: Poppler (pdftotext, pdftoppm, pdfinfo) and Tesseract, when they are installed.
   Without them plain-text files still work, and everything else says what is missing and is filled in by hand.
   A PDF that has a text layer is read with pdftotext. A scanned PDF is drawn page by page with pdftoppm and read with Tesseract. A picture goes straight to Tesseract.
   Same file twice = one reading; at most two files are read at a time; a reading can be cancelled and has a time limit. Nothing here talks to the internet. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const U = require('./util');

/* what the person is shown for each way a file was read */
const LABELS = { 'OCR (Tesseract)': 'Local OCR – Tesseract', 'PDF text': 'Native PDF text extraction', 'plain text': 'Plain text file', none: 'Manual review required' };
const label = (m) => LABELS[m] || LABELS.none;
const abortErr = () => { const e = new Error('stopped'); e.code = 'aborted'; return e; };
const num = (v, d, lo, hi) => { const n = parseInt(v, 10); return Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : d)); };
const SCAN_PAGES = () => num(process.env.OCR_MAX_PAGES, 5, 1, 20); /* the most pages of one scanned PDF that are read */
const SCAN_DPI = 200;                                                 /* the size scanned pages are drawn at before Tesseract reads them */
const PAGE_MS = () => num(process.env.OCR_PAGE_TIMEOUT_MS, 60000, 1000, 300000); /* the time one page or picture may take */

/* ---- finding the programs. They are normally on the PATH; on Windows the installers often do not add them, so the usual folders are looked in too.
   TESSERACT_PATH and POPPLER_PATH (a folder, or the program itself) can name them explicitly. ---- */
const WIN = process.platform === 'win32', EXE = WIN ? '.exe' : '';
const cmdOf = {}; /* program name → the command that worked */
function findDir(root, exe, depth) { /* the folder under root (a few levels deep) that holds exe */
  try {
    if (fs.existsSync(path.join(root, exe))) return root;
    if (depth <= 0) return null;
    for (const e of fs.readdirSync(root, { withFileTypes: true }).slice(0, 80)) { if (e.isDirectory()) { const r = findDir(path.join(root, e.name), exe, depth - 1); if (r) return r; } }
  } catch (e) { /* unreadable folder: skip it */ }
  return null;
}
function candidates(name) {
  const list = [], isTess = name === 'tesseract', given = isTess ? process.env.TESSERACT_PATH : process.env.POPPLER_PATH;
  if (given) { try { if (fs.statSync(given).isFile()) list.push(given); else { const d = findDir(given, name + EXE, 3); if (d) list.push(path.join(d, name + EXE)); } } catch (e) { /* not there */ } }
  if (WIN) {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), 'C:\\', process.env.USERPROFILE, process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'Downloads'), process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'Desktop'), path.resolve(__dirname, '..')].filter(Boolean);
    const want = isTess ? /tesseract/i : /poppler/i;
    for (const r of roots) { try { for (const e of fs.readdirSync(r, { withFileTypes: true })) { if (e.isDirectory() && want.test(e.name)) { const d = findDir(path.join(r, e.name), name + '.exe', 4); if (d) list.push(path.join(d, name + '.exe')); } } } catch (e) { /* skip */ } }
  }
  return list;
}
const bin = (name) => { /* pdfinfo, like pdftoppm and pdftotext, lives next to them */
  if (cmdOf[name]) return cmdOf[name];
  const sib = cmdOf.pdftoppm || cmdOf.pdftotext; return sib && /^pdf/.test(name) ? path.join(path.dirname(sib), name + EXE) : name;
};

/* state (optional) is told when the program was stopped for taking too long, as opposed to failing or being cancelled */
const run = (cmd, args, timeout, signal, env, state) => new Promise((res) => {
  const o = { timeout: timeout || 30000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }; if (signal) o.signal = signal; if (env) o.env = Object.assign({}, process.env, env);
  execFile(cmd, args, o, (err, stdout) => { if (err && state && err.killed && !(signal && signal.aborted)) state.slow = true; res(err ? null : String(stdout || '')); });
});
const tools = {};
async function has(name, arg) {
  if (!(name in tools)) {
    const works = async (cmd) => (await run(cmd, [arg || '-v'], 8000)) !== null || (await run(cmd, ['--version'], 8000)) !== null;
    let ok = await works(name);
    if (!ok) for (const c of candidates(name)) { if (await works(c)) { cmdOf[name] = c; ok = true; break; } }
    tools[name] = ok;
  }
  return tools[name];
}
async function available() { return { pdftotext: await has('pdftotext', '-v'), tesseract: await has('tesseract', '--version'), pdftoppm: await has('pdftoppm', '-v') }; }

/* identify the real type from the first bytes, never from the file name */
function sniff(buf, name) {
  const h = buf.subarray(0, 12), s = h.toString('latin1');
  if (s.startsWith('%PDF')) return 'application/pdf';
  if (h[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'image/png';
  if (h[0] === 0xff && h[1] === 0xd8) return 'image/jpeg';
  if (s.startsWith('GIF8')) return 'image/gif';
  if (s.slice(0, 4) === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (/\.(txt|md|csv|json)$/i.test(name || '') && !buf.subarray(0, 2000).includes(0)) return 'text/plain';
  return null;
}

/* ---- at most two readings at a time, a short queue behind them (local OCR is heavy; a stuck queue is worse than a polite "try again") ---- */
const gate = (() => {
  let n = 0; const q = [];
  const next = () => { const w = q.shift(); if (w) { n++; w.res(); } };
  return {
    async acquire(signal) {
      if (signal && signal.aborted) throw abortErr();
      if (n < 2) { n++; return; }
      if (q.length >= 12) throw new U.HttpError(503, 'Reading files is busy for a moment. Try again shortly.');
      await new Promise((res, rej) => { const w = { res, rej }; q.push(w); if (signal) signal.addEventListener('abort', () => { const i = q.indexOf(w); if (i > -1) { q.splice(i, 1); rej(abortErr()); } }, { once: true }); });
    },
    release() { n--; next(); }
  };
})();

/* the same file read twice gives the same text: remembered for a short while so a retry or a second tab does not read it again */
const done = new Map(), flying = new Map(); const KEEP_MS = 30 * 60000, KEEP_MAX = 16;
const remember = (k, v) => { done.set(k, { at: Date.now(), v }); while (done.size > KEEP_MAX) done.delete(done.keys().next().value); };
const recall = (k) => { const e = done.get(k); if (!e) return null; if (Date.now() - e.at > KEEP_MS) { done.delete(k); return null; } return e.v; };
const copy = (r) => JSON.parse(JSON.stringify(r));

/* o: { userId, signal, onStage } → { text, method, label, note }.
   onStage('text') while a PDF's own text is taken out, onStage('scan') while pages or a picture are read by Tesseract. */
async function extract(buf, mime, o) {
  o = o || {};
  if (mime === 'text/plain') return { text: buf.toString('utf8').slice(0, 60000), method: 'plain text', label: label('plain text'), note: '' };
  const key = (o.userId || '') + '|' + U.sha256(buf), hit = recall(key); if (hit) return Object.assign(copy(hit), { cached: true });
  let f = flying.get(key);
  if (!f) {
    /* one reading, shared by everyone who asked for this same file; it stops when the last of them has cancelled, or after its own time limit */
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 150000); t.unref && t.unref();
    f = { ctl, waiters: 0, p: null, stage: '', listeners: new Set() };
    const say = (s) => { f.stage = s; f.listeners.forEach((fn) => { try { fn(s); } catch (e) { /* a listener must not stop the reading */ } }); };
    f.p = (async () => { await gate.acquire(ctl.signal); try { return await doExtract(buf, mime, { signal: ctl.signal, stage: say }); } finally { gate.release(); clearTimeout(t); } })();
    flying.set(key, f); f.p.then((r) => { flying.delete(key); if (r.method !== 'none') remember(key, r); }, () => flying.delete(key));
    f.p.catch(() => {});
  }
  f.waiters++; if (o.onStage) { f.listeners.add(o.onStage); if (f.stage) o.onStage(f.stage); }
  const r = await new Promise((res, rej) => {
    if (o.signal && o.signal.aborted) { f.waiters--; if (!f.waiters) f.ctl.abort(); return rej(abortErr()); }
    let over = false; const left = () => { if (over) return; over = true; if (o.onStage) f.listeners.delete(o.onStage); if (o.signal) o.signal.removeEventListener('abort', onAbort); };
    const onAbort = () => { if (over) return; left(); f.waiters--; if (f.waiters <= 0) f.ctl.abort(); rej(abortErr()); };
    if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });
    f.p.then((v) => { if (over) return; left(); f.waiters--; res(v); }, (e) => { if (over) return; left(); f.waiters--; rej(e); });
  });
  return copy(r);
}

/* what to say when a file cannot be read because a program is missing: what is missing, what that means, and what to do */
const MISSING = {
  tesseract: (kind) => 'Tesseract is not installed on this server, so ' + kind + ' could not be read. Fill in the details by hand, or install Tesseract (see the README) and restart NEXUS.',
  poppler: () => 'Poppler is not installed on this server, so this PDF could not be read. Fill in the details by hand, or install Poppler (see the README) and restart NEXUS.'
};
const NOTHING = 'No text could be read from this file, so please check every field yourself.';
const SLOW = 'Reading this file took too long, so it was stopped and needs a manual check. A smaller or clearer file reads faster.';

async function doExtract(buf, mime, o) {
  const out = { text: '', method: 'none', label: label('none'), note: '' }, sig = o.signal, say = o.stage || (() => {});
  const stopped = () => { if (sig && sig.aborted) throw abortErr(); };
  const finish = (text, method, note) => { out.text = text.slice(0, 60000); out.method = method; out.label = label(method); if (note) out.note = note; return out; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-'));
  try {
    const ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[mime] || 'bin';
    const f = path.join(dir, 'in.' + ext); fs.writeFileSync(f, buf);
    const tess = await has('tesseract', '--version'), pdfText = await has('pdftotext', '-v'), pdfPpm = await has('pdftoppm', '-v');

    /* one page or picture: Tesseract's default reading first; when that finds almost nothing (a small card, a receipt, a single line) a second pass that treats it as one block of text */
    const slow = { slow: false };
    const ocrOne = async (p, threads) => {
      stopped(); const env = threads ? { OMP_THREAD_LIMIT: String(threads) } : null, long = PAGE_MS(), words = (x) => (x || '').replace(/\W/g, '').length;
      let t = await run(bin('tesseract'), [p, 'stdout', '-l', 'eng', '--oem', '1', '--psm', '3'], long, sig, env, slow); stopped();
      if (words(t) < 20 && !slow.slow) { const t2 = await run(bin('tesseract'), [p, 'stdout', '-l', 'eng', '--oem', '1', '--psm', '6'], long, sig, env, slow); stopped(); if (words(t2) > words(t)) t = t2; }
      return (t || '').replace(/\f/g, '').replace(/\s+$/, '');
    };
    /* the pages, two at a time (each on one thread, which is faster overall than one page on many threads), in order, one \f after each so "page 2" means page 2 whichever way a file was read */
    const ocrPages = async (files) => {
      const texts = new Array(files.length); let i = 0;
      const worker = async () => { while (i < files.length) { const k = i++; texts[k] = await ocrOne(files[k], files.length > 1 ? 1 : 0); } };
      await Promise.all([worker(), worker()].slice(0, Math.min(2, files.length)));
      const t = texts.map((x) => x + '\n\f').join(''); return /\w/.test(t) ? t : '';
    };

    if (mime === 'application/pdf') {
      if (pdfText) {
        say('text');
        const t = await run(bin('pdftotext'), ['-layout', '-f', '1', '-l', '12', f, '-'], 30000, sig); stopped();
        if (t && t.replace(/\s/g, '').length > 40) return finish(t, 'PDF text'); /* it has a text layer of its own */
      }
      /* no text layer: it is a scan */
      if (!pdfPpm) { out.note = pdfText ? 'This PDF is a scan (it has no text of its own) and Poppler\'s page renderer (pdftoppm) is not installed, so it could not be read. Fill in the details by hand, or install Poppler (see the README) and restart NEXUS.' : MISSING.poppler(); return out; }
      if (!tess) { out.note = MISSING.tesseract('this scanned PDF'); return out; }
      say('scan');
      const want = SCAN_PAGES(), info = await run(bin('pdfinfo'), [f], 15000, sig), total = info && /Pages:\s+(\d+)/.exec(info) ? parseInt(/Pages:\s+(\d+)/.exec(info)[1], 10) : 0; stopped();
      await run(bin('pdftoppm'), ['-r', String(SCAN_DPI), '-gray', '-png', '-f', '1', '-l', String(want), f, path.join(dir, 'pg')], 90000, sig); stopped();
      const pages = fs.readdirSync(dir).filter((x) => /^pg.*\.png$/.test(x)).sort();
      if (!pages.length) { out.note = 'The pages of this PDF could not be drawn, so it needs a manual check. If the file opens normally on your computer, try saving it again as a PDF.'; return out; }
      const t = await ocrPages(pages.map((x) => path.join(dir, x)));
      if (!t) { out.note = slow.slow ? SLOW : NOTHING; return out; }
      const cut = total ? total > pages.length : pages.length === want; /* there are more pages than were read (when pdfinfo cannot say, a full set of pages is taken to mean there may be) */
      return finish(t, 'OCR (Tesseract)', [cut ? 'Only the first ' + pages.length + (total ? ' of ' + total : '') + ' pages were scanned. Check the details against the rest of the document.' : '', slow.slow ? 'Some pages took too long to read and were left out.' : ''].filter(Boolean).join(' '));
    }
    /* a picture */
    if (!tess) { out.note = MISSING.tesseract('this picture'); return out; }
    say('scan'); const t = await ocrOne(f, 0);
    if (!t.trim()) { out.note = slow.slow ? SLOW : NOTHING; return out; }
    return finish(t + '\n\f', 'OCR (Tesseract)');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
}

/* what this server can do, from what was already found (it never runs a program): used by the bootstrap payload */
const statusSync = () => { const t = (k) => (k in tools ? !!tools[k] : null); return { local: { pdftotext: t('pdftotext'), pdftoppm: t('pdftoppm'), tesseract: t('tesseract') } }; }; /* null: not looked for yet */
const forget = () => { done.clear(); };
module.exports = { extract, sniff, available, label, statusSync, forget, bin, LABELS };
