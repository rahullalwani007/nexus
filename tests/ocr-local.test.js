/* Reading uploaded files on this computer: Tesseract for pictures and scans, pdftotext for PDFs that have text, pdftoppm for scanned PDFs.
   Tested with the real programs when they are installed (cases that need them are reported as skipped, never passed, when they are not) and with a
   stand-in "slow Tesseract" script for the cases real Tesseract is too quick to show: cancelling, the time limit, the limit of two readings at once.
   Also checks the upload status steps, the helpful messages when a program is missing, the Windows folder finder, page limits, the cache,
   Groq classification after local reading (against tests/groq-standin.js, not the real Groq), and that nothing about Google Cloud OCR is left.
   Run:  node tests/ocr-local.test.js   (Node 22.13+; no packages) */
'use strict';
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-req-')); process.env.DATA_DIR = scratch; /* before any server module is loaded */
const ROOT = path.resolve(__dirname, '..'), FIX = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));
const cleanups = [() => fs.rmSync(scratch, { recursive: true, force: true })]; process.on('exit', () => cleanups.forEach((f) => { try { f(); } catch (e) { /* gone */ } }));
let pass = 0, fail = 0, skip = 0; const failures = [];
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra !== undefined ? '\n      got: ' + JSON.stringify(extra) : '')); } };
const skipped = (name, why) => { skip++; console.log('  - skipped: ' + name + ' (' + why + ')'); };
const section = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 20;
class Client {
  constructor(base) { this.base = base; this.jar = {}; this.ip = '10.6.0.' + ipN++; }
  headers(extra) { const h = Object.assign({ 'X-Requested-With': 'nexus', 'X-Forwarded-For': this.ip }, extra || {}); if (Object.keys(this.jar).length) h.cookie = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; '); return h; }
  async fin(r) {
    (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => { const kv = c.split(';')[0], i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || !v) delete this.jar[k]; else this.jar[k] = v; });
    const ct = r.headers.get('content-type') || ''; return { status: r.status, data: ct.includes('json') ? await r.json().catch(() => null) : await r.text() };
  }
  async req(method, p, body) { const h = this.headers(body !== undefined ? { 'Content-Type': 'application/json' } : {}); return this.fin(await fetch(this.base + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined })); }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b === undefined ? {} : b); } patch(p, b) { return this.req('PATCH', p, b); }
  async upload(name, buf, o) { o = o || {}; return this.fin(await fetch(this.base + '/api/docs/analyse', { method: 'POST', headers: this.headers(Object.assign({ 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, o.headers || {})), body: buf, signal: o.signal })); }
}
/* a copy of a picture that is a different file (so nothing remembered applies) but reads the same */
const fresh = (n, name) => Buffer.concat([FIX(name || 'scan.png'), Buffer.from('#' + n)]);

async function boot(extra, keep) {
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) { /* a port another program has taken is tried again on a new port */
    const dataDir = (keep && keep.dir) || fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ocr-')), port = 3800 + Math.floor(Math.random() * 150), base = 'http://127.0.0.1:' + port;
    const env = Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', APP_URL: base, DATA_DIR: dataDir, NODE_ENV: 'development', TRUST_PROXY: '1', ALLOW_DEMO: '1' }, extra);
    ['GROQ_API_KEY', 'GROQ_BASE_URL', 'TESSERACT_PATH', 'POPPLER_PATH', 'OCR_MAX_PAGES', 'OCR_PAGE_TIMEOUT_MS'].forEach((k) => { if (!(k in extra)) delete env[k]; });
    const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, cwd: ROOT }); let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
    for (let i = 0; i < 150 && !/NEXUS is running/.test(log); i++) await sleep(100);
    if (/NEXUS is running/.test(log)) return { base, dataDir, log: () => log, stop: async () => { srv.kill('SIGINT'); await sleep(400); if (!(keep && keep.dir)) fs.rmSync(dataDir, { recursive: true, force: true }); } };
    last = log; srv.kill('SIGKILL'); await sleep(200); if (!(keep && keep.dir)) fs.rmSync(dataDir, { recursive: true, force: true });
  }
  throw new Error('server did not start (3 tries):\n' + last);
}
const owner = async (base) => { const c = new Client(base); await c.post('/api/auth/demo', { role: 'owner' }); return c; };
const which = (n) => { try { return execFileSync('sh', ['-c', 'command -v ' + n], { encoding: 'utf8' }).trim() || null; } catch (e) { return null; } };

async function main() {
  /* count every Tesseract start, to prove that one file read at once by several people is read once */
  const cp = require('child_process'), realExec = cp.execFile; let tessRuns = 0;
  cp.execFile = function (cmd) { if (/tesseract(\.exe)?$/.test(String(cmd))) tessRuns++; return realExec.apply(this, arguments); };
  const ocr = require('../server/ocr'), have = await ocr.available(), local = have.tesseract && have.pdftoppm && have.pdftotext;
  const servers = [];
  try {
    section('Reading files here (real Tesseract and Poppler)');
    if (!local) skipped('reading with the real programs', 'Tesseract and Poppler are not installed on this computer');
    else {
      const read = (name, mime, o) => ocr.extract(FIX(name), mime, Object.assign({ userId: 'u1' }, o || {}));
      let r = await read('scan.png', 'image/png');
      ok(r.method === 'OCR (Tesseract)' && r.label === 'Local OCR – Tesseract' && /PASSPORT/.test(r.text) && /12 JAN 2031/.test(r.text), 'a picture is read with Tesseract and labelled "Local OCR – Tesseract"', { m: r.method, t: r.text.slice(0, 60) });
      ok(r.text.split('\f').length - 1 === 1, 'a picture is one page');
      r = await read('text.pdf', 'application/pdf');
      ok(r.method === 'PDF text' && r.label === 'Native PDF text extraction' && /Policy period ends 30 June 2027/.test(r.text), 'a PDF with text is read with pdftotext, not scanned', { m: r.method });
      r = await read('scan3.pdf', 'application/pdf');
      const pgs = r.text.split('\f').slice(0, -1);
      ok(r.method === 'OCR (Tesseract)' && pgs.length === 3, 'a scanned PDF is drawn with pdftoppm and read page by page (3 pages)', { m: r.method, n: pgs.length });
      ok(/PASSPORT/.test(pgs[0]) && /HEALTH INSURANCE/.test(pgs[1]) && /RENTAL AGREEMENT/.test(pgs[2]), 'page references stay in order: page 1, 2 and 3 are each their own page, however the pages were read in parallel', pgs.map((p) => p.slice(0, 20)));
      r = await read('blank.png', 'image/png');
      ok(r.method === 'none' && r.label === 'Manual review required' && /check every field yourself/.test(r.note) && r.text === '', 'a picture with no text is "Manual review required" with a note', { m: r.method, n: r.note });
      r = await ocr.extract(Buffer.from('Policy ends 30 June 2027'), 'text/plain', {}); ok(r.method === 'plain text' && r.text === 'Policy ends 30 June 2027', 'a plain text file is used as it is');

      section('Cache, shared readings and the upload status steps');
      ocr.forget(); const stages = {};
      for (const [n, m] of [['text.pdf', 'application/pdf'], ['scan3.pdf', 'application/pdf'], ['scan.png', 'image/png']]) { stages[n] = []; await read(n, m, { onStage: (s) => stages[n].push(s) }); ocr.forget(); }
      ok(JSON.stringify(stages['text.pdf']) === '["text"]', 'a PDF with text reports only "Extracting PDF text"', stages['text.pdf']);
      ok(JSON.stringify(stages['scan3.pdf']) === '["text","scan"]', 'a scanned PDF reports "Extracting PDF text" and then "Scanning document"', stages['scan3.pdf']);
      ok(JSON.stringify(stages['scan.png']) === '["scan"]', 'a picture reports "Scanning document"', stages['scan.png']);
      tessRuns = 0; r = await read('scan.png', 'image/png'); const first = tessRuns; r = await read('scan.png', 'image/png');
      ok(r.cached === true && tessRuns === first, 'the same file again is not read a second time (remembered for a short while)', { cached: r.cached, runs: tessRuns - first });
      ok((await ocr.extract(FIX('scan.png'), 'image/png', { userId: 'u2' })).cached !== true, 'what one person read is never given to another person');
      ocr.forget(); tessRuns = 0; const same = fresh('co'); const three = await Promise.all([1, 2, 3].map(() => ocr.extract(same, 'image/png', { userId: 'u1' })));
      ok(three.every((x) => x.method === 'OCR (Tesseract)') && tessRuns === 1, 'three people asking for the same file at once share one reading', { runs: tessRuns });
      ocr.forget(); r = await read('blank.png', 'image/png'); const again = await read('blank.png', 'image/png');
      ok(again.cached !== true, 'a failed reading is not remembered, so trying again really tries again');

      section('Cancelling (the real programs)');
      const before = fs.readdirSync(os.tmpdir()).filter((f) => /^nx-/.test(f)).length; ocr.forget();
      const ctl = new AbortController(); const p = ocr.extract(FIX('scan3.pdf'), 'application/pdf', { userId: 'u9', signal: ctl.signal }).then(() => 'done', (e) => e.code); await sleep(250); ctl.abort();
      ok((await p) === 'aborted', 'cancelling a reading in progress stops it'); await sleep(1500);
      ok(fs.readdirSync(os.tmpdir()).filter((f) => /^nx-/.test(f)).length <= before, 'no working files are left behind after a cancel');
      r = await read('scan.png', 'image/png'); ok(r.method === 'OCR (Tesseract)', 'the next reading works at once after a cancel');
    }

    /* ---------- over HTTP ---------- */
    section('Uploading through the server (real programs)');
    let A;
    if (!local) skipped('upload cases', 'Tesseract and Poppler are not installed on this computer');
    else {
      const std = require('./groq-standin'), E = require('../public/assets/js/engine.js'), groq = await std.start(E); cleanups.push(() => groq.srv.close());
      A = await boot({ GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url, AI_HELP_PER_MINUTE: '60' }); servers.push(A);
      const a = await owner(A.base); const b = (await a.get('/api/bootstrap')).data;
      ok(b.ocr && b.ocr.local && b.ocr.local.tesseract === true && b.ocr.local.pdftoppm === true && b.ocr.local.pdftotext === true, 'the page is told the local programs are found', b.ocr);
      ok(!/google/i.test(JSON.stringify(b.ocr)) && !('ocrGoogle' in (b.user.prefs || {})), 'nothing about Google OCR is in what the page is told or in the saved settings', b.ocr);
      ok(/Scan reading\s+on\s+Tesseract and Poppler found/.test(A.log()), 'the server banner says reading happens on this computer');
      let r = await a.upload('scan.png', FIX('scan.png')), d = r.data;
      ok(r.status === 200 && d.read === 'OCR (Tesseract)' && d.readLabel === 'Local OCR – Tesseract' && d.pages === 1 && d.expires === '2031-01-12', 'a picture: Tesseract, one page, and the expiry date is found', { s: r.status, read: d.read, pages: d.pages, exp: d.expires });
      ok(d.classifier === 'AI' && /passport/i.test(d.kind), 'then Groq (here the stand-in) sorts it: Passport', { c: d.classifier, k: d.kind, e: d.aiError });
      const sent = groq.requests.map((q) => q.raw).join('\n');
      ok(/PASSPORT/.test(sent) && /12 JAN 2031/.test(sent) && !/test-key|nexus-ocr-/.test(sent), 'Groq got the text that was read here (and no key or file path)');
      ok((await a.get('/api/docs/pending/' + d.id + '/preview')).status === 200, 'the review still has its preview');
      r = await a.upload('text.pdf', FIX('text.pdf')); d = r.data;
      ok(d.read === 'PDF text' && d.readLabel === 'Native PDF text extraction' && d.expires === '2027-06-30' && /health/i.test(d.kind), 'a PDF with text: read directly, expiry found, sorted as health insurance', { read: d.read, exp: d.expires, kind: d.kind });
      r = await a.upload('scan3.pdf', FIX('scan3.pdf')); d = r.data;
      ok(d.read === 'OCR (Tesseract)' && d.pages === 3 && d.preview.pages === 3, 'a scanned PDF: Tesseract, 3 pages, a 3-page preview', { read: d.read, pages: d.pages, pv: d.preview });
      r = await a.upload('blank.png', FIX('blank.png')); d = r.data;
      ok(r.status === 200 && d.read === 'none' && d.readLabel === 'Manual review required' && /check every field/.test(d.readNote), 'a picture with no text: "Manual review required", the file is still held for review', { s: r.status, read: d.read });
      r = await a.post('/api/docs/pending/' + d.id + '/approve', { label: 'Hand typed card', cat: 'identity', expires: '2030-05-05', number: 'AB 12 34 56' });
      ok(r.status === 200 && r.data.doc && r.data.doc.label === 'Hand typed card', 'it can be filled in by hand and saved', { s: r.status, e: r.data && r.data.error });
      r = await a.upload('fix.txt', Buffer.from('Policy period ends 30 June 2027\nHealth insurance policy')); ok(r.status === 200 && r.data.read === 'plain text', 'a plain text file needs no program');
      ok((await a.upload('x.exe', Buffer.from('MZ\u0090\u0000\u0003\u0000\u0000\u0000'))).status === 415, 'a file that is not a picture, PDF or text is refused');
      ok(!/gsk_|test-key/.test(JSON.stringify(r.data)), 'no key appears in a response');

      section('Status steps while a file is read');
      const fam = new Client(A.base); await fam.post('/api/auth/demo', { role: 'contact' });
      r = await a.get('/api/docs/progress/zzzzzzzz12'); ok(r.status === 200 && r.data.stage === '', 'an upload that is not running has no stage', r.data);
      r = await fam.get('/api/docs/progress/zzzzzzzz12'); ok(r.status === 403, 'only the owner can ask');
      const id1 = 'abcd1234wxyz'; const pending = a.upload('scan3.pdf', Buffer.concat([FIX('scan3.pdf'), Buffer.from('\n%x')]), { headers: { 'X-Upload-Id': id1 } }); const seen = [];
      for (let i = 0; i < 60; i++) { const s = (await a.get('/api/docs/progress/' + id1)).data.stage; if (s && seen[seen.length - 1] !== s) seen.push(s); if (s === 'analyse') break; await sleep(60); }
      await pending;
      ok(seen.length >= 2 && seen.every((s) => ['text', 'scan', 'analyse'].includes(s)) && seen.indexOf('analyse') === seen.length - 1 && seen[0] !== 'analyse', 'while a scanned PDF is read the stage moves on in order, ending at "analyse"', seen);
      ok((await a.get('/api/docs/progress/' + id1)).data.stage === 'analyse', 'and it stays at "analyse" until the page has the answer');
      r = await a.upload('scan.png', fresh('bad'), { headers: { 'X-Upload-Id': '../../etc/passwd' } }); ok(r.status === 200, 'a made-up upload id is ignored, not an error');
    }

    /* ---------- the stand-in slow Tesseract ---------- */
    const sleepBin = ['/bin/sleep', '/usr/bin/sleep'].find((p) => fs.existsSync(p)), bash = fs.existsSync('/bin/sh');
    section('Slow or stuck reading (a stand-in Tesseract that takes its time)');
    if (!local || process.platform === 'win32' || !sleepBin || !bash) skipped('slow-reading cases', 'needs Linux or macOS with the real Poppler');
    else {
      const bins = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-fakebin-')), log = path.join(bins, 'calls.log'); cleanups.push(() => fs.rmSync(bins, { recursive: true, force: true }));
      ['pdftotext', 'pdftoppm', 'pdfinfo'].forEach((n) => { const p = which(n); if (p) fs.symlinkSync(p, path.join(bins, n)); });
      fs.writeFileSync(path.join(bins, 'tesseract'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "tesseract 5.fake"; exit 0; fi\n' +
        'echo "start" >> "' + log + '"\n' + sleepBin + ' ${FAKE_SLEEP:-0}\necho "end" >> "' + log + '"\n' +
        'echo "STAND IN READER SAYS THIS LINE HAS ENOUGH LETTERS TO COUNT AS A READING"\n', { mode: 0o755 });
      const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
      const maxOverlap = () => { let n = 0, m = 0; calls().forEach((l) => { n += l === 'start' ? 1 : -1; m = Math.max(m, n); }); return m; };

      const S = await boot({ PATH: bins, FAKE_SLEEP: '1', OCR_PAGE_TIMEOUT_MS: '1500' }); servers.push(S); const s = await owner(S.base);
      let r = await s.upload('a.png', fresh('s1')); ok(r.status === 200 && r.data.read === 'OCR (Tesseract)' && !r.data.readNote, 'the stand-in works like Tesseract (a reading that finishes in time has no warning)', { s: r.status, read: r.data.read, note: r.data.readNote });
      fs.writeFileSync(log, ''); const many = await Promise.all([1, 2, 3, 4, 5].map((i) => s.upload('m' + i + '.png', fresh('m' + i))));
      ok(many.every((x) => x.status === 200) && calls().filter((l) => l === 'start').length === 5, 'five pictures at once are all read', many.map((x) => x.status));
      ok(maxOverlap() <= 2, 'never more than two readings run at the same time (the computer is not swamped)', { max: maxOverlap() });
      /* one person's uploads are read one after another; the limit matters when many people upload together, so that is tried with many people (separate ids) */
      fs.writeFileSync(log, '');
      const script = 'const ocr=require(process.argv[1]+"/server/ocr");const fs=require("fs");const png=fs.readFileSync(process.argv[1]+"/tests/fixtures/scan.png");' +
        '(async()=>{const rs=await Promise.all(Array.from({length:18},(_,i)=>ocr.extract(Buffer.concat([png,Buffer.from("#"+i)]),"image/png",{userId:"u"+i}).then(()=>200,(e)=>e.status||String(e.message))));console.log(JSON.stringify(rs));process.exit(0)})()';
      const out = execFileSync(process.execPath, ['-e', script, ROOT], { env: Object.assign({}, process.env, { PATH: bins, FAKE_SLEEP: '1', DATA_DIR: scratch }), encoding: 'utf8', timeout: 60000 });
      const codes = JSON.parse(out.trim().split('\n').pop()), busy = codes.filter((x) => x === 503).length, done = codes.filter((x) => x === 200).length;
      ok(done === 14 && busy === 4, 'many people at once: two are read, twelve wait their turn, and the rest are told "busy, try again" (not left hanging)', { done, busy, codes });
      ok(maxOverlap() === 2, 'and never more than two readings run at the same time', { max: maxOverlap() });
      await sleep(300);
      /* the time limit: the stand-in takes 1 second; the limit is 1.5 s per page, so make it slower */
      const T = await boot({ PATH: bins, FAKE_SLEEP: '4', OCR_PAGE_TIMEOUT_MS: '1500' }); servers.push(T); const t = await owner(T.base);
      fs.writeFileSync(log, ''); const t0 = Date.now(); r = await t.upload('slow.png', fresh('t1')); const took = Date.now() - t0;
      ok(r.status === 200 && r.data.read === 'none' && r.data.readLabel === 'Manual review required' && /took too long/.test(r.data.readNote), 'a picture that takes too long is stopped and handed to manual review with a clear note', { s: r.status, read: r.data.read, note: r.data.readNote });
      ok(took < 3500, 'it gave up at the time limit instead of waiting for the slow program', { ms: took });
      ok(calls().filter((l) => l === 'end').length === 0, 'the slow program was really stopped');
      r = await t.upload('slow3.pdf', Buffer.concat([FIX('scan3.pdf'), Buffer.from('\n%t')])); ok(r.status === 200 && r.data.read === 'none' && /took too long/.test(r.data.readNote), 'a scanned PDF whose pages all take too long also ends in manual review');
      /* cancel */
      fs.writeFileSync(log, ''); const ctl = new AbortController(); const up = t.upload('c.png', fresh('c1'), { signal: ctl.signal }).then(() => 'done', (e) => e.name);
      await sleep(700); ctl.abort(); ok((await up) === 'AbortError', 'cancelling the upload ends the request'); await sleep(4500);
      ok(calls().filter((l) => l === 'end').length === 0, 'cancelling stops the Tesseract that was running (it never finishes)', calls());
      r = await t.upload('after.png', fresh('c2')); ok(r.status === 200, 'the next upload is accepted right away (nothing is stuck)', r.status);
      ok(!S.log().split('\n').concat(T.log().split('\n')).some((l) => /\[error\]|\[unhandled\]/.test(l)), 'the server logged no errors');
    }

    /* ---------- tools missing ---------- */
    section('Tesseract and Poppler not installed');
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-nopath-')); cleanups.push(() => fs.rmSync(empty, { recursive: true, force: true }));
    const N = await boot({ PATH: empty }); servers.push(N); const n = await owner(N.base); const nb = (await n.get('/api/bootstrap')).data;
    ok(/Scan reading\s+off\s+missing Tesseract and Poppler/.test(N.log()), 'the server banner says what is missing and that text files still work', (N.log().match(/Scan reading.*/) || [''])[0]);
    let r = await n.upload('scan.png', FIX('scan.png'));
    ok(r.status === 200 && r.data.read === 'none' && r.data.readLabel === 'Manual review required' && /Tesseract is not installed/.test(r.data.readNote) && /README/.test(r.data.readNote), 'a picture without Tesseract: a helpful message and manual entry', { s: r.status, note: r.data.readNote });
    r = await n.upload('text.pdf', FIX('text.pdf')); ok(r.status === 200 && r.data.read === 'none' && /Poppler is not installed/.test(r.data.readNote), 'a PDF without Poppler: a helpful message and manual entry', r.data.readNote);
    ok(nb.ocr.local.tesseract === null || nb.ocr.local.tesseract === false, 'the page is told (or not yet told) that Tesseract is missing, never that it is present', nb.ocr);
    nb.ocr = (await n.get('/api/bootstrap')).data.ocr; ok(nb.ocr.local.tesseract === false && nb.ocr.local.pdftoppm === false, 'after a try, the page knows both are missing', nb.ocr);
    r = await n.upload('typed.txt', Buffer.from('Insurance policy valid until 30 June 2027')); ok(r.status === 200 && r.data.read === 'plain text' && r.data.expires === '2027-06-30', 'a plain text file still works with nothing installed');
    const hold = r.data.id; r = await n.post('/api/docs/pending/' + hold + '/approve', { label: 'Typed policy', cat: 'insurance' }); ok(r.status === 200, 'and saving works as normal');
    r = await n.upload('scan2.png', fresh('np')); const h2 = r.data.id; r = await n.post('/api/docs/pending/' + h2 + '/approve', { label: 'Filled in by hand', cat: 'identity', expires: '2031-01-12' });
    ok(r.status === 200 && r.data.doc.label === 'Filled in by hand', 'a picture that could not be read can be filled in by hand and saved');
    ok(!N.log().split('\n').some((l) => /\[error\]|\[unhandled\]/.test(l)), 'the server logged no errors');

    section('Windows folders: TESSERACT_PATH and POPPLER_PATH');
    if (!local) skipped('the folder finder', 'needs the real programs to point at');
    else {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-win-')); cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
      const tdir = path.join(root, 'Tesseract-OCR'), pdir = path.join(root, 'poppler-24.08.0', 'Library', 'bin'); fs.mkdirSync(tdir, { recursive: true }); fs.mkdirSync(pdir, { recursive: true });
      fs.symlinkSync(which('tesseract'), path.join(tdir, 'tesseract')); ['pdftotext', 'pdftoppm', 'pdfinfo'].forEach((x) => fs.symlinkSync(which(x), path.join(pdir, x)));
      const F = await boot({ PATH: empty, TESSERACT_PATH: tdir, POPPLER_PATH: path.join(root, 'poppler-24.08.0'), OCR_MAX_PAGES: '2' }); servers.push(F); const f = await owner(F.base);
      ok(/Scan reading\s+on\s+Tesseract and Poppler found/.test(F.log()), 'programs that are not on the PATH are found from the two settings (a folder, even a few levels up)', (F.log().match(/Scan reading.*/) || [''])[0]);
      r = await f.upload('scan.png', FIX('scan.png')); ok(r.data.read === 'OCR (Tesseract)', 'a picture is read with the program found that way', r.data.read);
      r = await f.upload('text.pdf', FIX('text.pdf')); ok(r.data.read === 'PDF text', 'pdftotext is found that way too', r.data.read);
      r = await f.upload('scan3.pdf', FIX('scan3.pdf')); const d = r.data;
      ok(d.read === 'OCR (Tesseract)' && d.pages === 2 && /Only the first 2 of 3 pages were scanned/.test(d.readNote), 'OCR_MAX_PAGES=2 reads two pages of three and says so (pdfinfo is found next to pdftoppm)', { read: d.read, pages: d.pages, note: d.readNote });
      const G = await boot({ PATH: empty, TESSERACT_PATH: path.join(root, 'nowhere'), POPPLER_PATH: path.join(root, 'nothing-here') }); servers.push(G);
      ok(/Scan reading\s+off/.test(G.log()), 'a wrong folder in the settings is not an error: the server starts and says what is missing');
    }

    /* ---------- Groq ---------- */
    section('Groq after local reading');
    if (!local) skipped('Groq cases', 'Tesseract and Poppler are not installed on this computer');
    else {
      const std = require('./groq-standin'), E = require('../public/assets/js/engine.js'), groq = await std.start(E); cleanups.push(() => groq.srv.close());
      const O = await boot({}); servers.push(O); const o = await owner(O.base);
      let r = await o.upload('scan.png', FIX('scan.png'));
      ok(r.status === 200 && r.data.read === 'OCR (Tesseract)' && r.data.classifier === 'rules' && /passport/i.test(r.data.kind) && /No Groq key/.test(r.data.aiError), 'with no Groq key, the local reading and the built-in rules still sort the document', { c: r.data.classifier, kind: r.data.kind, err: r.data.aiError });
      const W = await boot({ GROQ_API_KEY: 'test-key', GROQ_BASE_URL: groq.url, AI_HELP_PER_MINUTE: '60' }); servers.push(W); const w = await owner(W.base);
      await w.patch('/api/me', { prefs: { aiClassify: false } }); groq.requests.length = 0; r = await w.upload('scan.png', fresh('off'));
      ok(r.data.read === 'OCR (Tesseract)' && r.data.classifier === 'rules' && groq.requests.length === 0 && /Cloud AI is off/.test(r.data.aiError), 'with Cloud AI switched off for uploads, the file is read and sorted here and nothing goes to Groq', { c: r.data.classifier, n: groq.requests.length, e: r.data.aiError });
      await w.patch('/api/me', { prefs: { aiClassify: null } });
      groq.mode = 'fail'; groq.requests.length = 0; r = await w.upload('scan.png', fresh('fail'));
      ok(r.status === 200 && r.data.read === 'OCR (Tesseract)' && r.data.classifier === 'rules' && /passport/i.test(r.data.kind) && r.data.expires === '2031-01-12', 'when Groq fails, the local reading still gives the right answer (and the screen says why)', { s: r.status, c: r.data.classifier, kind: r.data.kind, err: r.data.aiError });
    }

    /* ---------- old databases ---------- */
    section('Existing data stays compatible');
    const keep = { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-keep-')) }; cleanups.push(() => fs.rmSync(keep.dir, { recursive: true, force: true }));
    const K1 = await boot({}, keep), k1 = await owner(K1.base); await k1.patch('/api/me', { prefs: { ocrGoogle: true, theme: 'dark' } });
    ok((await k1.get('/api/bootstrap')).data.user.prefs.ocrGoogle === true, 'a database from the earlier version has the old Google OCR switch stored'); await K1.stop();
    const K2 = await boot({}, keep), k2 = await owner(K2.base), pr = (await k2.get('/api/bootstrap')).data.user.prefs;
    ok(!('ocrGoogle' in pr) && pr.theme === 'dark', 'the next start removes only that old switch; the other settings are kept', pr);
    ok((await k2.get('/api/bootstrap')).status === 200 && !/\[error\]/.test(K2.log()), 'the old database opens and works without errors'); await K2.stop();

    /* ---------- nothing about the paid service is left ---------- */
    section('Nothing about Google Cloud OCR is left');
    const V = ['vis', 'ion'].join(''), pat = new RegExp(['Google ?(Cloud )?' + V, 'GOOGLE_' + V.toUpperCase(), 'GOOGLE_APPLICATION_CREDENTIALS', V + '\\.googleapis', 'x-goog-api-key', 'ocrGoogle'].join('|'), 'i');
    ok(!fs.existsSync(path.join(ROOT, 'server', V + '.js')), 'the Cloud OCR module is gone');
    const hits = []; (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(node_modules|\.git|data|out)$/.test(e.name)) walk(p); } else if (/\.(js|html|css|json|md|txt|example)$/.test(e.name) || e.name === '.env.example') { if (path.relative(ROOT, p) !== path.join('tests', 'ocr-local.test.js') && pat.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p)); } }); })(ROOT);
    ok(hits.every((h) => /^(server[\\/]db\.js|CHANGES.*\.md)$/.test(h)), 'the only mentions are the one-line clean-up of the old setting and the change history', hits);
    ok(!/google.*ocr|ocr.*google/i.test(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')), '.env.example has no Google OCR settings');
    ok(/GOOGLE_CLIENT_ID/.test(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')) && /google/i.test(fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8')), 'Google sign-in is untouched');
  } finally {
    cp.execFile = realExec;
    for (const s of servers) { const bad = s.log().split('\n').filter((l) => /\[error\]|\[unhandled\]/.test(l)); if (bad.length) { fail++; failures.push('server logged errors'); console.log('\nServer logged errors:\n' + bad.slice(0, 6).join('\n')); } await s.stop(); }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (skip ? ', ' + skip + ' skipped' : '')); if (fail) console.log('Failed:\n - ' + failures.join('\n - '));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
