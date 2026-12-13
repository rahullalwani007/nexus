/* The owner's workspace: documents, graph, rules, search, contacts, emergency, audit, notifications; and the trusted-contact view. */
'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const U = require('./util');
const audit = require('./audit');
const mailer = require('./mailer');
const ocr = require('./ocr');
const preview = require('./preview');
const ai = require('./ai');
const auth = require('./auth');
const D = require('./domain');
const access = require('./access');
const E = require('../public/assets/js/engine.js');
const { acceptInvite } = require('./api_auth');
const { route } = require('./router');

const ROLE_KEYS = ['family', 'doctor', 'representative', 'emergency'];
const ROLE_LABEL = { family: 'Family', doctor: 'Doctor', representative: 'Representative', emergency: 'Emergency only' };
const uniq = (a) => { const s = {}; return a.filter((x) => (s[x] ? false : (s[x] = 1))); };
const isoDay = (d, what) => U.dayToIso(d, what); /* a real calendar day or a 400: 2027-02-29 used to become 1 March and 2027-13-01 a server error */

/* graph snapshot the browser can swap in after any change */
function snap(owner) {
  const ctx = D.ctxOf(owner);
  return { graph: { nodes: ctx.g.nodes, edges: ctx.g.edges }, have: ctx.ws.have, score: E.score(ctx.g, ctx.contacts, ctx.have), contacts: ctx.contacts };
}
/* decrypted text of every document: one bounded in-memory cache per owner (server/docindex.js), never written to disk */
const docindex = require('./docindex');
const textsOf = (ownerId, extra) => docindex.textsOf(ownerId, extra);
const catKeys = Object.keys(E.CATS);
function neighborDeadline(ws, id) {
  for (const e of ws.edges) { const o = e.a === id ? e.b : e.b === id ? e.a : null; const n = o && ws.nodes.find((x) => x.id === o); if (n && n.type === 'deadline') return n; }
  return null;
}
function setExpiry(ws, node, iso) {
  const dl = neighborDeadline(ws, node.id);
  if (!iso) { if (dl && dl.derived) { ws.nodes = ws.nodes.filter((n) => n !== dl); ws.edges = ws.edges.filter((e) => e.a !== dl.id && e.b !== dl.id); } else if (dl) dl.date = null; node.expires = null; return; }
  node.expires = iso;
  if (dl) dl.date = iso;
  else { const id = 'dl_' + node.id; ws.nodes.push({ id, type: 'deadline', label: node.label + ' expires', sub: 'Added from your document', date: iso, derived: true, from: node.id }); ws.edges.push({ a: node.id, b: id, rel: 'expires' }); }
}
const needOwnerWs = (c) => D.ensureWs(c.user);
/* a score item that is filled by a document (not by a graph node or a contact) */
function gapItem(id) {
  for (const k of E.SCORE_CATS) for (const i of k.items) if (i.id === id && !i.node && !i.contact) return { item: i, cat: k.id };
  return null;
}

module.exports = function register() {
  route('GET', '/api/bootstrap', 'any', async (c) => {
    const b = D.bootstrap(c.user, ai.snapshot(), c.q.owner ? String(c.q.owner) : null);
    if (c.user.role === 'owner' && b.sharedCount) { const { link } = D.shareLink(c.user.id, null), pick = D.sharesFor(c.user.id).find((l) => l.owner_id === c.q.owner) || link; b.shares = [D.shareView(pick)].filter(Boolean); b.owners = D.ownersFor(c.user.id); }
    if (c.user.role === 'owner') b.checkin = require('./checkin').stateFor(c.user); // the check-in pill in the top bar needs no request of its own
    return b;
  });

  /* ---------- score history ---------- */
  route('GET', '/api/score/history', ['owner'], async (c) => {
    D.snapshotScore(c.user);
    const rows = db.all('SELECT day, score, docs, note FROM score_history WHERE owner_id=? ORDER BY day DESC LIMIT 120', c.user.id).reverse();
    return { history: rows };
  });

  /* ---------- sample records ---------- */
  route('POST', '/api/workspace/sample', ['owner'], async (c) => {
    const ws = needOwnerWs(c), sample = E.sample(c.user.name), have = {}; ws.nodes.forEach((n) => { have[n.id] = 1; });
    let added = 0; sample.nodes.forEach((n) => { if (!have[n.id]) { ws.nodes.push(n); added++; } });
    const seen = {}; ws.edges.forEach((e) => { seen[e.a + '|' + e.b + '|' + e.rel] = 1; });
    sample.edges.forEach((e) => { if (!seen[e.a + '|' + e.b + '|' + e.rel]) ws.edges.push(e); });
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'workspace.sample', added + ' records'); D.snapshotScore(c.user, 'Added sample records');
    return snap(c.user);
  });
  route('DELETE', '/api/workspace/sample', ['owner'], async (c) => {
    const ws = needOwnerWs(c), gone = {}; ws.nodes.forEach((n) => { if (n.sample) gone[n.id] = 1; });
    ws.nodes = ws.nodes.filter((n) => !gone[n.id]); ws.edges = ws.edges.filter((e) => !gone[e.a] && !gone[e.b]);
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'workspace.sample', 'removed ' + Object.keys(gone).length + ' records'); D.snapshotScore(c.user, 'Removed sample records');
    return snap(c.user);
  });

  /* a display name only (the file on disk is named by the server): drop any folder part and keep the extension when a long name is cut */
  function fileName(raw) {
    const base = U.clean(raw, 1000).split(/[\\/]/).pop().trim() || 'upload', m = /(\.[A-Za-z0-9]{1,8})$/.exec(base), ext = m ? m[1] : '';
    return base.slice(0, base.length - ext.length).slice(0, 160 - ext.length) + ext;
  }
  /* ---------- documents ---------- */
  /* What a file is going through, for the upload screen to ask about while it waits: the upload sends an id (X-Upload-Id) and this remembers the stage under it for a few minutes. */
  const stages = new Map();
  const upId = (c) => { const v = String(c.req.headers['x-upload-id'] || ''); return /^[A-Za-z0-9]{8,40}$/.test(v) ? v : ''; };
  function setStage(userId, uid, st) {
    if (!uid) return; const now = Date.now();
    if (!st) stages.delete(userId + '|' + uid); else stages.set(userId + '|' + uid, { st, at: now });
    for (const [k, v] of stages) { if (now - v.at > 300000 || stages.size > 300) stages.delete(k); else break; }
  }
  route('GET', '/api/docs/progress/:id', ['owner'], async (c) => { const e = stages.get(c.user.id + '|' + String(c.params.id || '')); return { stage: e && Date.now() - e.at < 300000 ? e.st : '' }; });
  /* Reading a file: its text (PDF text layer, OCR or plain), what kind of record it is (built-in rules, then the AI model when it is on), and the facts
     NEXUS can lift from it. Used by the one-step upload and by the review flow, so both file things the same way. */
  async function readFile(c, buf, name, mime, now) {
    /* Reading happens on this computer. Closing the page or pressing Cancel stops it. `stage` (when the upload sent an id) is what the upload screen shows while it waits. */
    const uid = upId(c), ac = new AbortController(), onClose = () => { if (!c.res.writableFinished) ac.abort(); }; c.res.on('close', onClose);
    const say = (s) => setStage(c.user.id, uid, s);
    let x; try { x = await ocr.extract(buf, mime, { userId: c.user.id, signal: ac.signal, onStage: say }); } catch (e) { setStage(c.user.id, uid, ''); if (e && e.code === 'aborted') throw new U.HttpError(499, 'Stopped.'); throw e; } finally { c.res.off('close', onClose); }
    say('analyse');
    let info = E.classify(name, x.text), via = info.via === 'none' ? 'file name' : info.via === 'text' ? 'document text' : 'file name', used = 'rules', aiError = null, model = null;
    let expires = null, issued = null, number = null, hidden = '';
    if (ai.available() && D.aiOn(c.user, 'classify')) {
      try {
        const r = await ai.classify({ filename: name, text: x.text }, { names: D.aiNames(c.user), userId: c.user.id }), rule = E.ruleForKind(r.kind);
        if (!rule && info.via !== 'none') aiError = 'The AI model could not place it, so the built-in rules decided'; // the rules recognised it: keep their answer
        else {
          const hadRule = info.via !== 'none', agrees = hadRule && !!rule && rule.kind === info.kind;
          info = Object.assign({}, info, rule || { cat: 'other', kind: 'Unsorted document', slot: null, fills: null }, { how: !hadRule ? 'ai' : agrees ? 'ai-agrees' : 'ai-differs' }); used = 'AI'; model = r.model; hidden = r.hiddenKinds || '';
          if (r.title) info.label = U.clean(r.title, 80);
        }
        /* the model may say a date; only a real calendar day is kept, and the number is always read locally from the original text */
        try { if (r.expires) expires = isoDay(r.expires); if (r.issued) issued = isoDay(r.issued); } catch (e) { /* not a real day: ignore it */ }
      } catch (e) { aiError = e.code === 'budget' ? 'Your daily AI allowance is used up, so the built-in rules decided' : e.code === 'busy' ? 'The AI is busy for a moment (free-plan limit), so the built-in rules decided' : e.message; }
    } else aiError = !D.aiOn(c.user, 'classify') ? 'Cloud AI is off for uploads (Settings, Privacy and data)' : !ai.configured() ? 'No Groq key set' : ai.outage() ? 'AI is switched off' : 'AI is paused';
    /* the person said which gap this file is for ("Add nominee details"): count it toward that item */
    const gap = gapItem(String(c.req.headers['x-fills'] || ''));
    if (gap) { info = Object.assign({}, info, { fills: gap.item.id }); if (info.cat === 'other' && E.CATS[gap.cat]) { info.cat = gap.cat; info.kind = gap.item.label; info.how = 'you'; } }
    expires = expires || E.extractExpiry(x.text, now); issued = issued || E.extractIssued(x.text, now); number = number || E.extractNumber(x.text, info.slot);
    const pages = x.text ? Math.max(1, x.text.split('\f').length - 1) : 1;
    return { x, info, via, used, aiError, model, hidden, expires, issued, number, pages };
  }
  /* the upload itself: the name, the bytes, the type, and the checks every upload gets */
  async function takeUpload(c) {
    if (!U.allow('upload:' + c.user.id, 40, 3600000)) throw new U.HttpError(429, 'That is a lot of uploads in an hour. Try again shortly.');
    let name = 'upload'; try { name = fileName(decodeURIComponent(c.req.headers['x-filename'] || 'upload')); } catch (e) { /* keep default */ }
    const buf = await U.readBody(c.req, cfg.MAX_UPLOAD);
    if (!buf.length) throw U.bad('That file is empty.');
    const mime = ocr.sniff(buf, name);
    if (!mime) throw new U.HttpError(415, 'That file type is not supported. Use a PDF, PNG, JPG, WebP or text file.');
    return { name, buf, mime };
  }
  const vaultCount = (ownerId) => db.get('SELECT COUNT(*) AS n FROM docs WHERE owner_id=? AND id NOT IN (SELECT id FROM pending WHERE owner_id=?)', ownerId, ownerId).n;
  function writeFile(ownerId, id, buf) {
    const dir = path.join(cfg.DATA, 'files', ownerId); fs.mkdirSync(dir, { recursive: true });
    const fpath = path.join(dir, id + '.bin'); fs.writeFileSync(fpath, U.encBuf(buf), { mode: 0o600 }); return fpath;
  }
  /* "after" is read once the graph is saved: the same four audit lines whichever way the file arrived */
  function logUpload(c, node, info, used, links, before, after) {
    D.log(c.user.id, c.user.name, 'document.upload', node.label);
    D.log(c.user.id, 'system', 'document.classify', node.label + ' → ' + E.catLabel(info.cat) + ' (' + (used === 'AI' ? 'AI' : used === 'you' ? 'you' : 'rules') + ')');
    D.log(c.user.id, 'system', 'graph.link', node.label + ' → ' + links + ' links');
    if (after !== before) D.log(c.user.id, 'system', 'score.recompute', before + ' → ' + after);
    U.metrics.counts.uploads++;
  }

  /* who a document belongs to, as the review sent it: nothing for the account owner, a trusted contact by node id, or a typed name. Checked before anything is written.
     Ownership says nothing about who may open the document: that stays with the access settings. */
  function holderFrom(b, ctx) {
    const h = b && b.holder; if (!h || typeof h !== 'object' || !h.type || h.type === 'me') return { type: 'me' };
    if (h.type === 'contact') {
      const ct = ctx.contacts.find((x) => x.status !== 'revoked' && x.status !== 'expired' && E.contactNodeId(x) === String(h.id));
      if (!ct) throw U.bad('Choose one of your trusted contacts.'); return { type: 'contact', id: E.contactNodeId(ct), name: ct.name };
    }
    if (h.type === 'other') { const name = U.clean(h.name, 60); if (!/[A-Za-z]{2}/.test(name)) throw U.bad('Enter the name of the person this belongs to.'); return { type: 'other', name }; }
    throw U.bad('Choose who this belongs to.');
  }
  const kindWord = (info) => info.kind || 'document';
  /* the held file becomes the record's file. The new file gets its own name and the database change is one step, so the old encrypted file is only removed
     once the new one is saved: if anything fails the old record, its file and its links are exactly as they were. */
  function commitHeld(c, p, nodeId, ws, now, oldRow, unshare) {
    let off = [];
    preview.dropCache(p.doc);
    const dir = path.dirname(p.doc.path), fpath = path.join(dir, nodeId + (oldRow ? '.' + now.toString(36) : '') + '.bin');
    fs.renameSync(p.doc.path, fpath);
    try {
      db.tx(() => {
        db.run('DELETE FROM docs WHERE owner_id=? AND id=?', c.user.id, nodeId);
        db.run('UPDATE docs SET id=?, path=?, created=? WHERE owner_id=? AND id=?', nodeId, fpath, now, c.user.id, p.row.id);
        db.run('DELETE FROM pending WHERE id=?', p.row.id);
        if (unshare) off = D.unshareDocs(c.user.id, [nodeId]); /* in the same step: if anything fails, no link is touched */
        D.saveWs(c.user.id, ws);
      });
    } catch (e) { try { fs.renameSync(fpath, p.doc.path); } catch (x) { /* the held copy stays where it is */ } throw e; }
    if (oldRow && oldRow.path && oldRow.path !== fpath) { try { fs.unlinkSync(oldRow.path); } catch (e) { /* already gone */ } preview.dropCache(oldRow); }
    return off;
  }

  route('POST', '/api/docs', ['owner'], async (c) => {
    const { name, buf, mime } = await takeUpload(c);
    /* from here the handler reads the graph, waits on OCR and the AI, then writes it back, so uploads for one owner run one at a time */
    return U.lock('ws:' + c.user.id, async () => {
    if (vaultCount(c.user.id) >= 300) throw new U.HttpError(409, 'Your Vault is full (300 files). Delete some to add more.');
    const sha = U.sha256(buf), dup = db.get('SELECT id FROM docs WHERE owner_id=? AND sha256=? AND id NOT IN (SELECT id FROM pending WHERE owner_id=?)', c.user.id, sha, c.user.id);
    if (dup) throw new U.HttpError(409, 'This file is already in your Vault.', { id: dup.id });

    const ws = needOwnerWs(c), ctx0 = D.ctxOf(c.user), before = E.score(ctx0.g, ctx0.contacts, ws.have).score, now = Date.now();
    const rf = await readFile(c, buf, name, mime, now), info = rf.info, x = rf.x, used = rf.used;
    /* No review screen here, so nothing is decided for the person: a document in someone else's name, or one that would double up a current PAN / National ID /
       Passport / Driving licence, is not filed. The upload review asks who it belongs to and whether to replace or keep both. A sample record is only a placeholder, so it is filled. */
    const guess = E.suggestHolder(x.text, info.slot, c.user.name, ctx0.contacts); /* 'unknown' (no readable name) is filed as the owner's here, and flagged: this path has no review screen */
    if (guess.type !== 'me' && guess.type !== 'unknown') throw new U.HttpError(409, 'This looks like ' + (guess.name || guess.docName) + '’s ' + (info.kind || 'document') + ', not yours. Use Upload to choose who it belongs to.', { code: 'owner' });
    const same = E.findSame(ctx0.g.nodes, { slot: info.slot, holder: null, number: rf.number });
    if (same && !same.sample) throw new U.HttpError(409, 'You already have a ' + kindWord(info) + ' in your Vault. Use Upload to replace it or keep both.', { code: 'duplicate', id: same.node.id });
    const detail = { expires: rf.expires, issued: rf.issued, number: rf.number, pages: rf.pages, kb: Math.max(1, Math.round(buf.length / 1024)), via: used };
    const res = same ? E.fillDocument(ws, same.node.id, Object.assign({}, info, detail), now, ctx0.g.nodes) : E.addDocument(ws, Object.assign({}, info, detail), now, ctx0.g.nodes);
    if (same) setExpiry(ws, res.node, rf.expires || null);
    res.node.hasFile = true;
    // the encrypted file and its extracted text live outside the graph
    const fpath = writeFile(c.user.id, res.node.id, buf);
    let unshared = [];
    db.tx(() => {
      db.run('DELETE FROM docs WHERE owner_id=? AND id=?', c.user.id, res.node.id);
      db.run('INSERT INTO docs(id,owner_id,filename,mime,size,path,sha256,text,ocr,created) VALUES(?,?,?,?,?,?,?,?,?,?)', res.node.id, c.user.id, name, mime, buf.length, fpath, sha, x.text ? U.encText(x.text) : null, x.method, now);
      if (same) unshared = D.unshareDocs(c.user.id, [res.node.id]); /* a link that showed the sample record does not show the real file */
      D.saveWs(c.user.id, ws);
    });
    unshared.forEach((u) => D.log(c.user.id, c.user.name, 'link.docs.removed', u.label + (u.revoked ? ' (turned off: nothing left to show)' : '') + ': “' + res.node.label + '” was filled with a real file'));
    /* text files and PDFs without a renderer have no page picture: say so, so the Vault does not ask for one */
    try { const pv = await preview.describe(c.user.id, res.node, c.user.name); if (pv.kind !== 'pages' && pv.kind !== 'image') { res.node.noThumb = true; D.saveWs(c.user.id, ws); } } catch (e) { res.node.noThumb = true; D.saveWs(c.user.id, ws); }
    D.snapshotScore(c.user, 'Uploaded ' + res.node.label); docindex.invalidate(c.user.id);
    const ctx1 = D.ctxOf(c.user), after = E.score(ctx1.g, ctx1.contacts, ws.have).score;
    logUpload(c, res.node, info, used, res.links, before, after);
    return Object.assign(snap(c.user), { unshared, ownerAssumed: guess.type === 'unknown', doc: res.node, added: res.added, links: res.links, before, after, ingest: { read: x.method, readLabel: x.label, readNote: x.note, classifier: used, model: rf.model, aiError: rf.aiError, via: rf.via, kind: info.kind, how: info.how, expires: !!rf.expires, textChars: x.text.length } });
    });
  });

  /* ---------- review before saving: read the file, show what was found, file it only when the owner approves ----------
     A file that was read but not approved is held, encrypted, under a "p_" id and nowhere in the graph. It is removed when it is cancelled, approved
     (it then takes its record's id) or an hour old. */
  const pendingOf = (c) => {
    const id = String(c.params.id || ''), row = /^p_[a-z0-9]{4,24}$/i.test(id) ? db.get('SELECT * FROM pending WHERE id=? AND owner_id=?', id, c.user.id) : null;
    if (!row) throw new U.HttpError(404, 'That upload was not found. It may have been cancelled or timed out. Choose the file again.');
    let meta; try { meta = JSON.parse(row.json); } catch (e) { meta = null; } if (!meta) throw new U.HttpError(404, 'That upload could not be read. Choose the file again.');
    const doc = preview.rowOf(c.user.id, id); if (!doc) throw new U.HttpError(404, 'That upload was not found. Choose the file again.');
    return { row, doc, meta, node: { id, type: 'document', hasFile: true, label: meta.name } };
  };
  route('POST', '/api/docs/analyse', ['owner'], async (c) => {
    const { name, buf, mime } = await takeUpload(c);
    return U.lock('ws:' + c.user.id, async () => {
      D.sweepPending(c.user.id);
      if (vaultCount(c.user.id) >= 300) throw new U.HttpError(409, 'Your Vault is full (300 files). Delete some to add more.');
      const sha = U.sha256(buf), dup = db.get('SELECT id FROM docs WHERE owner_id=? AND sha256=? AND id NOT IN (SELECT id FROM pending WHERE owner_id=?)', c.user.id, sha, c.user.id);
      if (dup) throw new U.HttpError(409, 'This file is already in your Vault.', { id: dup.id });
      /* the same file read twice replaces the first reading; at most six waiting at once (the oldest goes) */
      db.all('SELECT p.id FROM pending p JOIN docs d ON d.owner_id=p.owner_id AND d.id=p.id WHERE p.owner_id=? AND d.sha256=?', c.user.id, sha).forEach((r) => { D.removeDocFile(c.user.id, r.id); db.run('DELETE FROM pending WHERE id=?', r.id); });
      db.all('SELECT id FROM pending WHERE owner_id=? ORDER BY created DESC', c.user.id).slice(5).forEach((r) => { D.removeDocFile(c.user.id, r.id); db.run('DELETE FROM pending WHERE id=?', r.id); });

      const now = Date.now(), rf = await readFile(c, buf, name, mime, now), info = rf.info, x = rf.x, id = 'p_' + U.uid('', 10).toLowerCase().replace(/[^a-z0-9]/g, 'x');
      const fpath = writeFile(c.user.id, id, buf), kb = Math.max(1, Math.round(buf.length / 1024));
      db.run('DELETE FROM docs WHERE owner_id=? AND id=?', c.user.id, id);
      db.run('INSERT INTO docs(id,owner_id,filename,mime,size,path,sha256,text,ocr,created) VALUES(?,?,?,?,?,?,?,?,?,?)', id, c.user.id, name, mime, buf.length, fpath, sha, x.text ? U.encText(x.text) : null, x.method, now);
      const dates = E.findDates(x.text, now), meta = { name, kb, pages: rf.pages, info, used: rf.used, model: rf.model, aiError: rf.aiError, hidden: rf.hidden, via: rf.via, expires: rf.expires, issued: rf.issued, number: rf.number, read: x.method, readLabel: x.label, readNote: x.note, textChars: x.text.length };
      db.run('INSERT INTO pending(id,owner_id,json,created) VALUES(?,?,?,?)', id, c.user.id, JSON.stringify(meta), now);
      const node = { id, type: 'document', hasFile: true, label: name }, pv = await preview.describe(c.user.id, node, c.user.name);
      /* where each fact sits on page 1, as fractions of the page, so the review can draw a box around it. Needs word positions (Poppler for PDFs, Tesseract for pictures). */
      const boxes = [], wanted = [];
      const rawNumber = E.extractNumber(x.text, info.slot, true); if (rawNumber && rf.number) wanted.push({ field: 'number', raw: rawNumber, state: 'read' });
      const chosen = rf.expires ? String(rf.expires).slice(0, 10) : null;
      dates.slice(0, 5).forEach((d) => wanted.push({ field: 'expires', raw: d.raw, iso: String(d.iso).slice(0, 10), state: dates.length > 1 ? 'unsure' : 'read', chosen: String(d.iso).slice(0, 10) === chosen }));
      let located = true;
      if (pv.kind === 'pages' || pv.kind === 'image') {
        for (const w of wanted) {
          const r = await preview.find(c.user.id, node, c.user.name, w.raw);
          if (r.boxes === false) { located = false; break; }
          r.hits.filter((h) => h.p === 1).slice(0, 2).forEach((h) => boxes.push({ field: w.field, iso: w.iso || null, state: w.state, chosen: !!w.chosen, x: h.x, y: h.y, w: h.w, h: h.h }));
        }
      } else located = false;
      const canNominee = E.canHaveNominee({ type: 'document', cat: info.cat });
      /* a suggestion read from the document's own text on this computer (never sent to the AI): the person can change it in the review */
      const holder = E.suggestHolder(x.text, info.slot, c.user.name, D.ctxOf(c.user).contacts);
      return {
        id, name, mime, kb, pages: rf.pages, preview: { kind: pv.kind, pages: pv.pages }, read: x.method, readLabel: x.label, readNote: x.note, via: rf.via, textChars: x.text.length, classifier: rf.used, model: rf.model, aiError: rf.aiError,
        label: info.label, cat: info.cat, kind: info.kind, how: info.how, hidden: rf.hidden, number: rf.number || '', expires: rf.expires ? String(rf.expires).slice(0, 10) : null,
        dates: dates.map((d) => ({ iso: String(d.iso).slice(0, 10), raw: d.raw })), boxes: located ? boxes : null, canNominee, holder
      };
    });
  });
  route('GET', '/api/docs/pending/:id/preview', ['owner'], async (c) => describeDoc(c, c.user.id, c.user.name, pendingOf(c).node));
  route('GET', '/api/docs/pending/:id/page/:n', ['owner'], async (c) => { await sendPage(c, c.user.id, c.user.name, pendingOf(c).node, c.params.n, false); });
  route('DELETE', '/api/docs/pending/:id', ['owner'], async (c) => {
    const p = pendingOf(c); D.removeDocFile(c.user.id, p.row.id); db.run('DELETE FROM pending WHERE id=?', p.row.id); return { ok: true };
  });
  route('POST', '/api/docs/pending/:id/approve', ['owner'], async (c) => {
    const b = await c.json();
    return U.lock('ws:' + c.user.id, async () => {
      const p = pendingOf(c), meta = p.meta, ws = needOwnerWs(c), ctx0 = D.ctxOf(c.user), before = E.score(ctx0.g, ctx0.contacts, ws.have).score, now = Date.now();
      if (vaultCount(c.user.id) >= 300) throw new U.HttpError(409, 'Your Vault is full (300 files). Delete some to add more.');
      const label = b.label != null ? U.clean(b.label, 80) : meta.info.label; if (label.length < 1) throw U.bad('Give the document a name.');
      const cat = b.cat != null ? String(b.cat) : meta.info.cat; if (!catKeys.includes(cat)) throw U.bad('Choose a category from the list.');
      let expires = meta.expires || null;
      if (b.expires !== undefined) expires = b.expires === null || b.expires === '' ? null : isoDay(b.expires, 'That expiry date');
      let number = meta.number || '';
      if (b.number != null) { const n = U.clean(b.number, 40); number = n.includes('•') ? n : E.mask(n); }
      const moved = cat !== meta.info.cat, info = Object.assign({}, meta.info, { label, cat, expires, issued: meta.issued, number, pages: meta.pages, kb: meta.kb });
      if (moved) Object.assign(info, { kind: E.catLabel(cat), slot: null, how: 'you' }); /* the owner picked a category the reading did not: it is theirs now, and no preset links apply */
      const via = moved ? 'you' : meta.used;
      /* a nominee is one of the owner's trusted contacts, checked before anything is written */
      let nominee = null;
      if (b.nominee) { const ct = ctx0.contacts.find((x) => x.status !== 'revoked' && E.contactNodeId(x) === b.nominee); if (!ct) throw U.bad('Choose one of your trusted contacts.'); nominee = b.nominee; }
      /* who it belongs to, and whether this person already has a current document of the same kind (PAN, National ID, Passport, Driving licence) */
      const holder = holderFrom(b, ctx0), same = E.findSame(ctx0.g.nodes, { slot: info.slot, holder, number });
      let mode = 'new';
      if (same) {
        if (b.mode === 'keep') mode = 'keep';
        else if (same.sample) mode = 'fill'; /* a sample record is only a placeholder: the file fills it and its links stay */
        else if (b.mode === 'replace') mode = 'replace';
        else throw new U.HttpError(409, 'You already have a ' + kindWord(info) + ' in your Vault. Choose Replace existing or Keep both.', { code: 'choose', id: same.node.id });
      }
      let res, oldRow = null;
      if (mode === 'fill' || mode === 'replace') {
        const nid = same.node.id; if (mode === 'replace') oldRow = db.get('SELECT * FROM docs WHERE owner_id=? AND id=?', c.user.id, nid) || null;
        res = E.fillDocument(ws, nid, Object.assign({}, info, { via }), now, ctx0.g.nodes); setExpiry(ws, res.node, expires || null);
        if (nominee) ws.edges = ws.edges.filter((e) => !(e.rel === 'nominee' && e.a === nid));
      } else res = E.addDocument(ws, Object.assign({}, info, { via, holder }), now, ctx0.g.nodes);
      res.node.hasFile = true;
      if (nominee && E.canHaveNominee(res.node)) ws.edges.push({ a: res.node.id, b: nominee, rel: 'nominee' });
      const unshared = commitHeld(c, p, res.node.id, ws, now, oldRow, mode === 'fill' || mode === 'replace');
      unshared.forEach((u) => D.log(c.user.id, c.user.name, 'link.docs.removed', u.label + (u.revoked ? ' (turned off: nothing left to show)' : '') + ': “' + res.node.label + '” was replaced'));
      try { const pv = await preview.describe(c.user.id, res.node, c.user.name); if (pv.kind !== 'pages' && pv.kind !== 'image') { res.node.noThumb = true; D.saveWs(c.user.id, ws); } } catch (e) { res.node.noThumb = true; D.saveWs(c.user.id, ws); }
      D.snapshotScore(c.user, (mode === 'replace' ? 'Replaced ' : 'Uploaded ') + res.node.label); docindex.invalidate(c.user.id);
      const ctx1 = D.ctxOf(c.user), after = E.score(ctx1.g, ctx1.contacts, ws.have).score;
      logUpload(c, res.node, info, via, res.links, before, after);
      if (mode === 'replace') D.log(c.user.id, c.user.name, 'document.replace', res.node.label);
      if (nominee) D.log(c.user.id, c.user.name, 'nominee.set', res.node.label);
      if (expires) require('./jobs').reminders(c.user.id).catch(() => {});
      return Object.assign(snap(c.user), { unshared, doc: res.node, added: res.added, links: res.links, before, after, ingest: { read: meta.read, readLabel: meta.readLabel, readNote: meta.readNote, classifier: via, model: meta.model, aiError: meta.aiError, via: meta.via, kind: info.kind, how: info.how, expires: !!expires, textChars: meta.textChars }, outcome: { mode, id: res.node.id } });
    });
  });

  route('PATCH', '/api/docs/:id', ['owner'], async (c) => {
    const b = await c.json(), ws = needOwnerWs(c), n = ws.nodes.find((x) => x.id === c.params.id && x.type === 'document');
    if (!n) throw new U.HttpError(404, 'That document was not found.');
    const changes = [];
    if (b.label != null) { const l = U.clean(b.label, 80); if (l.length < 1) throw U.bad('Give the document a name.'); if (l !== n.label) { n.label = l; changes.push('name'); } }
    if (b.cat != null) { if (!catKeys.includes(b.cat)) throw U.bad('Choose a category from the list.'); if (b.cat !== n.cat) { n.cat = b.cat; n.sub = E.catLabel(b.cat).split(' ')[0]; changes.push('category'); } }
    if (b.expires !== undefined) {
      setExpiry(ws, n, b.expires === null || b.expires === '' ? null : isoDay(b.expires, 'That expiry date')); changes.push('expiry');
    }
    if (!changes.length) return snap(c.user);
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'document.edit', n.label + ' (' + changes.join(', ') + ')');
    if (changes.includes('expiry')) require('./jobs').reminders(c.user.id).catch(() => {}); /* a moved date: old reminders go, new ones start now */
    return snap(c.user);
  });

  /* "that is not what it is": file the document again under the kind the owner picks, and rewire it */
  route('POST', '/api/docs/:id/refile', ['owner'], async (c) => {
    const b = await c.json(), ws = needOwnerWs(c), n = ws.nodes.find((x) => x.id === c.params.id && x.type === 'document');
    if (!n) throw new U.HttpError(404, 'That document was not found.');
    if (!n.uploaded) throw U.bad('Only documents you uploaded can be filed again.');
    const kind = typeof b.kind === 'string' ? b.kind : ''; if (!E.KINDS_FOR_AI.includes(kind)) throw U.bad('Choose a type from the list.');
    const rule = kind === 'Unsorted document' ? { cat: 'other', kind, slot: null, fills: null } : E.ruleForKind(kind);
    const ctx0 = D.ctxOf(c.user), before = E.score(ctx0.g, ctx0.contacts, ws.have).score, oldKind = n.kind;
    const res = E.refileDocument(ws, n.id, rule, Date.now());
    D.saveWs(c.user.id, ws); D.snapshotScore(c.user, 'Filed ' + res.node.label + ' as ' + kind);
    const ctx1 = D.ctxOf(c.user), after = E.score(ctx1.g, ctx1.contacts, ws.have).score;
    D.log(c.user.id, c.user.name, 'document.refile', res.node.label + ': ' + oldKind + ' → ' + kind);
    if (after !== before) D.log(c.user.id, 'system', 'score.recompute', before + ' → ' + after);
    return Object.assign(snap(c.user), { doc: res.node, added: res.added, links: res.links, before, after });
  });

  /* the share links that currently show a document: the upload screen warns about them before a replacement */
  route('GET', '/api/docs/:id/shares', ['owner'], async (c) => ({ links: D.linksShowing(c.user.id, String(c.params.id || '')) }));
  route('DELETE', '/api/docs/:id', ['owner'], async (c) => {
    const ws = needOwnerWs(c), n = ws.nodes.find((x) => x.id === c.params.id && x.type === 'document');
    if (!n) throw new U.HttpError(404, 'That document was not found.');
    E.removeDocument(ws, n.id); D.saveWs(c.user.id, ws); D.removeDocFile(c.user.id, n.id); D.snapshotScore(c.user, 'Deleted ' + n.label);
    D.unshareDocs(c.user.id, [n.id]).forEach((u) => D.log(c.user.id, c.user.name, 'link.docs.removed', u.label + (u.revoked ? ' (turned off: nothing left to show)' : '') + ': “' + n.label + '” was deleted')); /* its id can be used again by the next card of that kind */
    D.log(c.user.id, c.user.name, 'document.delete', n.label); return snap(c.user);
  });

  const sendFile = (c, ownerId, id, label) => preview.sendOriginal(c, ownerId, id, label, !c.q.download);
  route('GET', '/api/docs/:id/file', ['owner'], async (c) => { sendFile(c, c.user.id, c.params.id); });

  /* ---------- previews: what the viewer shows (page images, text, details) ---------- */
  async function describeDoc(c, ownerId, ownerName, n) {
    const info = await preview.describe(ownerId, n, ownerName);
    if (c.q.text === '1') info.text = preview.textOf(ownerId, n, ownerName).slice(0, 40000);
    return info;
  }
  const sendPage = (c, ownerId, ownerName, n, pageNo, thumb) => preview.serve(c, ownerId, ownerName, n, pageNo, thumb);
  const ownDoc = (c) => { const ws = needOwnerWs(c), n = ws.nodes.find((x) => x.id === c.params.id && x.type === 'document'); if (!n) throw new U.HttpError(404, 'That document was not found.'); return n; };
  route('GET', '/api/docs/:id/preview', ['owner'], async (c) => describeDoc(c, c.user.id, c.user.name, ownDoc(c)));
  route('GET', '/api/docs/:id/page/:n', ['owner'], async (c) => { await sendPage(c, c.user.id, c.user.name, ownDoc(c), c.params.n, false); });
  route('GET', '/api/docs/:id/thumb', ['owner'], async (c) => { await sendPage(c, c.user.id, c.user.name, ownDoc(c), 1, true); });
  route('GET', '/api/docs/:id/find', ['owner'], async (c) => preview.find(c.user.id, ownDoc(c), c.user.name, c.q.q));

  /* ---------- graph items added by hand ---------- */
  route('POST', '/api/nodes', ['owner'], async (c) => {
    const b = await c.json(), ws = needOwnerWs(c);
    if (!['asset', 'account', 'event', 'deadline'].includes(b.type)) throw U.bad('Choose asset, account, event or deadline.');
    const label = U.clean(b.label, 80); if (label.length < 2) throw U.bad('Give it a name.');
    /* a record a document already implied ("Savings account" from a bank statement) is taken over rather than duplicated */
    const adopted = E.adoptDerived(ws, b.type, label, U.clean(b.sub, 80));
    if (adopted) { D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'graph.add', label + ' (took over the record a document had implied)'); return Object.assign(snap(c.user), { node: adopted, adopted: true }); }
    const node = { id: 'x_' + U.uid('', 6), type: b.type, label, sub: U.clean(b.sub, 80), manual: true };
    if (b.type === 'event' || b.type === 'deadline') { if (!b.date) throw U.bad('Pick a date.'); node.date = isoDay(b.date, 'That date'); }
    if (ws.nodes.length > 800) throw new U.HttpError(409, 'Your graph is full.');
    ws.nodes.push(node);
    if (b.type === 'asset' || b.type === 'account') ws.edges.push({ a: 'me', b: node.id, rel: b.type === 'asset' ? 'owns' : 'holds' });
    (Array.isArray(b.links) ? b.links : []).slice(0, 6).forEach((id) => { if (ws.nodes.some((n) => n.id === id)) ws.edges.push({ a: node.id, b: id, rel: 'related to' }); });
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'graph.add', label);
    return Object.assign(snap(c.user), { node });
  });
  route('DELETE', '/api/nodes/:id', ['owner'], async (c) => {
    const ws = needOwnerWs(c), n = ws.nodes.find((x) => x.id === c.params.id);
    if (!n || n.id === 'me') throw new U.HttpError(404, 'That item was not found.');
    if (n.type === 'document') throw U.bad('Delete documents from the Vault.');
    ws.nodes = ws.nodes.filter((x) => x.id !== n.id); ws.edges = ws.edges.filter((e) => e.a !== n.id && e.b !== n.id);
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'graph.remove', n.label); return snap(c.user);
  });

  /* a policy or an account can name one of your trusted contacts as its nominee (or none). Read back as "Nominee coverage" on the dashboard. */
  route('PUT', '/api/nodes/:id/nominee', ['owner'], async (c) => {
    const b = await c.json(), ctx = D.ctxOf(c.user), ws = ctx.ws;
    const n = ctx.g.nodes.find((x) => x.id === c.params.id);
    if (!n || !E.canHaveNominee(n)) throw new U.HttpError(404, 'That record cannot name a nominee.');
    let to = null;
    if (b.to != null && b.to !== '') {
      const ct = ctx.contacts.find((x) => x.status !== 'revoked' && E.contactNodeId(x) === b.to);
      to = ct ? ctx.g.nodes.find((x) => x.id === b.to) : null;
      if (!to) throw U.bad('Choose one of your trusted contacts.');
    }
    ws.edges = (ws.edges || []).filter((e) => !(e.rel === 'nominee' && e.a === n.id));
    if (to) ws.edges.push({ a: n.id, b: to.id, rel: 'nominee' });
    D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, to ? 'nominee.set' : 'nominee.clear', n.label + (to ? ' → ' + to.label : ''));
    return snap(c.user);
  });

  /* ---------- who can see what ---------- */
  route('GET', '/api/policy', ['owner', 'admin'], async (c) => {
    if (c.user.role === 'admin') return { policy: D.template() || E.defaultPolicy(), custom: !!D.template(), scope: 'template' };
    const ws = needOwnerWs(c); return { policy: D.basePolicy(ws), custom: !!ws.policy, scope: 'workspace' };
  });
  function describeChange(a, b) {
    const out = [];
    ['day', 'emergency'].forEach((m) => ROLE_KEYS.forEach((r) => E.POLICY_KEYS.forEach((k) => { if (a[m][r][k.key] !== b[m][r][k.key]) out.push(r + ' / ' + k.label.toLowerCase() + (m === 'emergency' ? ' (emergency)' : '') + ' → ' + b[m][r][k.key]); })));
    return out;
  }
  route('PUT', '/api/policy', ['owner', 'admin'], async (c) => {
    const b = await c.json(); if (!E.validPolicy(b.policy)) throw U.bad('That rule set is not valid.');
    const next = E.cleanPolicy(b.policy);
    if (c.user.role === 'admin') {
      const prev = D.template() || E.defaultPolicy(), ch = describeChange(prev, next); db.setSetting('policyTemplate', next);
      if (ch.length) audit.append('system', c.user.name, 'policy.update', 'template: ' + ch[0] + (ch.length > 1 ? ' +' + (ch.length - 1) + ' more' : ''));
      return { policy: next, custom: true, scope: 'template' };
    }
    const ws = needOwnerWs(c), prev = D.basePolicy(ws), ch = describeChange(prev, next);
    ws.policy = next; D.saveWs(c.user.id, ws);
    if (ch.length) D.log(c.user.id, c.user.name, 'policy.update', ch[0] + (ch.length > 1 ? ' +' + (ch.length - 1) + ' more' : ''));
    return { policy: next, custom: true, scope: 'workspace' };
  });
  route('POST', '/api/policy/reset', ['owner', 'admin'], async (c) => {
    if (c.user.role === 'admin') { db.run("DELETE FROM settings WHERE key='policyTemplate'"); audit.append('system', c.user.name, 'policy.reset', 'template'); return { policy: E.defaultPolicy(), custom: false, scope: 'template' }; }
    const ws = needOwnerWs(c); ws.policy = null; D.saveWs(c.user.id, ws); D.log(c.user.id, c.user.name, 'policy.reset', ''); return { policy: D.basePolicy(ws), custom: false, scope: 'workspace' };
  });

  /* ---------- find anything ---------- */
  route('POST', '/api/ask', ['owner'], async (c) => {
    if (!U.allow('ask:' + c.user.id, 40, 60000)) throw new U.HttpError(429, 'Slow down a little and ask again in a moment.');
    const t0 = Date.now(), b = await c.json(), q = U.clean(b.q, 300); if (q.length < 2) throw U.bad('Ask a question first.');
    const role = ['owner'].concat(ROLE_KEYS).includes(b.role) ? b.role : 'owner';
    const ctx = D.ctxOf(c.user), mode = ctx.ws.emergency.active ? 'emergency' : 'day', texts = textsOf(c.user.id, docindex.extraOf(ctx));
    ctx.texts = texts;
    let res = E.disclose(E.askLocal(ctx, q), ctx.g, ctx.policy, role, mode);
    res.ai = { used: false, reason: !D.aiOn(c.user, 'ask') ? 'Cloud AI is off for questions (turn it on in Settings, Privacy and data)' : !ai.configured() ? 'No Groq key is set on the server' : ai.outage() ? 'AI is switched off by an administrator' : 'AI is paused' };
    if (res.found && !res.blocked && ai.available() && D.aiOn(c.user, 'ask')) {
      const facts = E.facts(res, ctx.g, uniq(res.sources)), snippets = [];
      res.sources.forEach((id) => { if (snippets.length < 3 && res.perms[id] === 'view' && texts[id]) snippets.push({ id, text: texts[id].replace(/\s+/g, ' ').slice(0, 500) }); });
      try {
        const a = await ai.answer(q, facts, snippets, { names: D.aiNames(c.user), userId: c.user.id });
        res.answer = a.answer; res.ai = { used: true, model: a.model, ms: a.ms, hidden: a.hiddenKinds || '' };
        const cited = a.sources.filter((id) => res.perms[id]);
        if (cited.length) { res.sources = uniq(cited.concat(res.sources)).slice(0, 8); }
      } catch (e) { res.ai = { used: false, reason: e.code === 'budget' ? 'Your daily AI allowance is used up. Showing the on-device answer.' : e.code === 'busy' ? 'The AI is busy for a moment (free-plan limit). Showing the on-device answer.' : 'The AI service did not respond (' + String(e.message).slice(0, 60) + '). Showing the on-device answer.', failed: true }; }
    }
    D.log(c.user.id, c.user.name, 'search.query', 'topic: ' + (res.found ? 'records' : 'nothing found')); /* the topic only: the words of a question are never written to the audit log */
    D.log(c.user.id, 'system', 'disclosure.filter', role + ': ' + (res.sources ? res.sources.length : 0) + ' shown, ' + (res.withheld || 0) + ' hidden');
    res.mode = mode; U.metrics.askMs.push(Date.now() - t0); if (U.metrics.askMs.length > 200) U.metrics.askMs.shift(); return res;
  });

  /* ---------- emergency ---------- */
  route('POST', '/api/emergency/declare', ['owner'], async (c) => {
    const b = await c.json(); return { emergency: await D.declareEmergency(c.user, String(b.scenario), b.ctx, { name: c.user.name, role: 'owner' }) };
  });
  route('PATCH', '/api/emergency', ['owner'], async (c) => ({ emergency: D.updateEmergency(c.user, await c.json()) }));
  route('POST', '/api/emergency/end', ['owner'], async (c) => { const b = await c.json(); return { emergency: D.endEmergency(c.user, b.outcome) }; });
  /* demo only: a walkthrough cannot wait half an hour for the next person to be told */
  route('POST', '/api/emergency/skip', ['owner'], async (c) => {
    if (!cfg.ALLOW_DEMO) throw new U.HttpError(403, 'Skipping ahead is only available in demo mode.');
    return D.skipEscalation(c.user);
  });

  /* ---------- saved custom drills (practice only: nothing here can be declared) ---------- */
  route('GET', '/api/drills', ['owner'], async (c) => ({ drills: D.drillsOf(D.ensureWs(c.user)), cap: E.DRILL_CAP }));
  route('POST', '/api/drills', ['owner'], async (c) => {
    const b = await c.json(), d = D.saveDrill(c.user, b.label, b.ids); return { drill: d, drills: D.drillsOf(D.ensureWs(c.user)), cap: E.DRILL_CAP };
  });
  route('DELETE', '/api/drills/:id', ['owner'], async (c) => { D.deleteDrill(c.user, c.params.id); return { drills: D.drillsOf(D.ensureWs(c.user)), cap: E.DRILL_CAP }; });

  /* ---------- location: the owner's side ---------- */
  route('GET', '/api/location', ['owner'], async (c) => ({ location: D.locOf(D.ensureWs(c.user)) }));
  route('PATCH', '/api/location/settings', ['owner'], async (c) => ({ location: D.locationSettings(c.user, await c.json()) }));
  route('POST', '/api/location', ['owner'], async (c) => {
    if (!U.allow('loc-set:' + c.user.id, 30, 3600000)) throw new U.HttpError(429, 'That is a lot of location updates. Try again in a bit.');
    return { location: D.recordLocation(c.user, await c.json()) };
  });
  route('DELETE', '/api/location', ['owner'], async (c) => ({ location: D.clearLocation(c.user) }));

  /* ---------- trusted contacts ---------- */
  route('GET', '/api/contacts', ['owner'], async (c) => ({ contacts: D.ownerContacts(c.user.id) }));
  /* an end date for someone's access: nothing (always), or a moment between an hour and five years from now */
  function parseUntil(v) {
    if (v == null || v === '') return null;
    const t = Number(v), now = Date.now();
    if (!Number.isFinite(t) || t < now + 3600000) throw U.bad('Pick an end date at least an hour from now.');
    if (t > now + 5 * 365 * 86400000) throw U.bad('Pick an end date within the next five years.');
    return Math.round(t);
  }
  function inviteContact(owner, row) {
    db.run("DELETE FROM tokens WHERE kind='invite' AND user_id=? AND payload LIKE ?", owner.id, '%"contactId":"' + row.id + '"%');
    const t = auth.issueToken('invite', owner.id, { contactId: row.id }, 14 * 86400000), m = mailer.templates.invite(owner, row, t);
    db.run('UPDATE contacts SET invited_at=? WHERE id=?', Date.now(), row.id);
    return mailer.send(m).then((r) => ({ mode: r.mode, delivered: r.delivered, devLink: !cfg.PROD && r.mode === 'outbox' ? m.button.url : undefined }));
  }
  route('POST', '/api/contacts', ['owner'], async (c) => {
    const b = await c.json(), name = U.clean(b.name, 80), email = U.normEmail(b.email), role = b.role;
    if (name.length < 2) throw U.bad('Enter their name.');
    if (!U.EMAIL_RE.test(email)) throw U.bad('Enter a valid email address.');
    if (!ROLE_KEYS.includes(role)) throw U.bad('Choose what they can see.');
    if (email === c.user.email) throw U.bad('That is your own address.');
    const until = parseUntil(b.until);
    if (D.ownerContacts(c.user.id).length >= 25) throw new U.HttpError(409, 'You have reached 25 contacts.');
    if (db.get("SELECT 1 AS x FROM contacts WHERE owner_id=? AND status<>'revoked' AND email=?", c.user.id, email)) throw new U.HttpError(409, 'You already added this person.');
    const id = 'c_' + U.uid('', 6);
    const next = (db.get('SELECT COALESCE(MAX(priority),0)+1 AS n FROM contacts WHERE owner_id=?', c.user.id) || { n: 1 }).n;
    db.run('INSERT INTO contacts(id,owner_id,node_id,name,relation,role,status,email,phone,invited_at,note,priority,until) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, c.user.id, id, name, U.clean(b.relation, 40) || 'Contact', role, 'invited', email, U.clean(b.phone, 30), Date.now(), U.clean(b.note, 300) || null, next, until || null);
    const row = db.get('SELECT * FROM contacts WHERE id=?', id), mail = await inviteContact(c.user, row);
    D.log(c.user.id, c.user.name, 'contact.invite', name);
    return Object.assign(snap(c.user), { contact: D.shapeContact(row), mail });
  });
  route('POST', '/api/contacts/:id/resend', ['owner'], async (c) => {
    if (!U.allow('resend:' + c.user.id, 12, 3600000)) throw new U.HttpError(429, 'You resent a lot of invitations. Try again later.');
    const row = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status='invited'", c.params.id, c.user.id);
    if (!row) throw new U.HttpError(404, 'That invitation was not found or was already accepted.');
    return { mail: await inviteContact(c.user, row) };
  });
  /* the order to call people in: the first is the first to try. It must list every contact exactly once. */
  route('PATCH', '/api/contacts/order', ['owner'], async (c) => {
    const b = await c.json(), ids = Array.isArray(b.ids) ? b.ids.map(String) : [], mine = db.all("SELECT id FROM contacts WHERE owner_id=? AND status<>'revoked'", c.user.id).map((r) => r.id);
    if (ids.length !== mine.length || new Set(ids).size !== ids.length || ids.some((id) => !mine.includes(id))) throw U.bad('Send every contact exactly once.');
    db.tx(() => ids.forEach((id, i) => db.run('UPDATE contacts SET priority=? WHERE id=? AND owner_id=?', i + 1, id, c.user.id)));
    D.log(c.user.id, c.user.name, 'contact.order', 'call order changed');
    return snap(c.user);
  });
  /* "can they actually be reached?" Sends a clearly labelled test to the person's account and email, and remembers when. */
  route('POST', '/api/contacts/:id/test', ['owner'], async (c) => {
    if (!U.allow('ctest:' + c.params.id, 3, 3600000)) throw new U.HttpError(429, 'You already sent a few test alerts to this person. Try again in a while.');
    const row = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status IN ('active','invited')", c.params.id, c.user.id);
    if (!row) throw new U.HttpError(404, 'That contact was not found, or their access has ended.');
    let mail = { mode: 'none', delivered: false };
    if (row.user_id) { D.notify(row.user_id, { kind: 'test', tone: 'info', icon: 'bell', title: c.user.name + ' sent you a test alert', text: 'This is only a test. Nothing is wrong and you do not need to do anything.', href: 'shared.html' }); D.push(row.user_id, 'contact', { id: row.id }); }
    if (!/@nexus\.demo$/i.test(row.email)) { const r = await mailer.send(mailer.templates.testAlert(c.user, row)); mail = { mode: r.mode, delivered: !!r.delivered }; }
    db.run('UPDATE contacts SET tested=? WHERE id=?', Date.now(), row.id);
    D.log(c.user.id, c.user.name, 'contact.test', row.name);
    return Object.assign(snap(c.user), { mail, inApp: !!row.user_id });
  });
  /* what this one person has done, and what has been done about them, from the owner's own audit trail */
  route('GET', '/api/contacts/:id/activity', ['owner'], async (c) => {
    const row = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status<>'revoked'", c.params.id, c.user.id);
    if (!row) throw new U.HttpError(404, 'That contact was not found.');
    const nm = row.name.toLowerCase();
    const list = audit.recent(c.user.id, 800).filter((e) => e.actor.toLowerCase() === nm || e.target.toLowerCase().includes(nm)).reverse().slice(0, 40);
    return { activity: list.map((e) => ({ id: e.id, ts: e.ts, actor: e.actor, action: e.action, target: e.target })) };
  });
  route('PATCH', '/api/contacts/:id', ['owner'], async (c) => {
    const b = await c.json(), row = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status<>'revoked'", c.params.id, c.user.id);
    if (!row) throw new U.HttpError(404, 'That contact was not found.');
    const role = b.role != null ? b.role : row.role; if (!ROLE_KEYS.includes(role)) throw U.bad('Choose what they can see.');
    const until = b.until !== undefined ? parseUntil(b.until) : row.until, untilChanged = b.until !== undefined && until !== row.until;
    /* extending (or removing) the end date brings back someone whose access had run out */
    const status = row.status === 'expired' && b.until !== undefined && (until === null || until > Date.now()) ? (row.user_id ? 'active' : 'invited') : row.status;
    db.run('UPDATE contacts SET role=?, relation=?, name=?, phone=?, note=?, until=?, status=? WHERE id=?', role, b.relation != null ? U.clean(b.relation, 40) : row.relation, b.name != null ? (U.clean(b.name, 80) || row.name) : row.name, b.phone != null ? U.clean(b.phone, 30) : row.phone,
      b.note != null ? (U.clean(b.note, 300) || null) : row.note, until, status, row.id);
    if (untilChanged) D.log(c.user.id, c.user.name, status !== row.status ? 'contact.extend' : 'contact.until', row.name + (until ? ': until ' + new Date(until).toISOString().slice(0, 10) : ': no end date'));
    if (status !== row.status && row.user_id) D.push(row.user_id, 'emergency', { ownerId: c.user.id, active: !!D.ensureWs(c.user).emergency.active, refresh: true });
    if (role !== row.role) access.contactChanged(c.user.id, row.id, role);
    if (role !== row.role) { D.log(c.user.id, c.user.name, 'policy.update', row.name + ': ' + ROLE_LABEL[row.role].toLowerCase() + ' → ' + ROLE_LABEL[role].toLowerCase()); if (row.user_id) D.push(row.user_id, 'emergency', { ownerId: c.user.id, active: !!D.ensureWs(c.user).emergency.active, refresh: true }); }
    return snap(c.user);
  });
  route('DELETE', '/api/contacts/:id', ['owner'], async (c) => {
    const row = db.get("SELECT * FROM contacts WHERE id=? AND owner_id=? AND status<>'revoked'", c.params.id, c.user.id);
    if (!row) throw new U.HttpError(404, 'That contact was not found.');
    db.run("UPDATE contacts SET status='revoked', user_id=NULL WHERE id=?", row.id);
    access.contactChanged(c.user.id, row.id, 'revoked');
    db.run("DELETE FROM tokens WHERE kind='invite' AND user_id=? AND payload LIKE ?", c.user.id, '%"contactId":"' + row.id + '"%');
    D.log(c.user.id, c.user.name, 'contact.revoke', row.name);
    if (row.user_id) D.push(row.user_id, 'emergency', { ownerId: c.user.id, active: false, refresh: true });
    return snap(c.user);
  });
  route('POST', '/api/invites/accept', 'any', async (c) => { const b = await c.json(); const r = acceptInvite(c.user, b.token); if (r.error) throw U.bad(r.error); return r; });

  /* ---------- what a trusted contact sees (filtered here, on the server) ---------- */
  /* The one gate for everything a contact does about a particular owner. A person who is not linked to that owner gets the same 403 whether the owner exists or not,
     so the answer says nothing about who has an account. The link also carries the role, so that owner's rules (and no other's) decide what is shown. */
  const linkFor = (c, ownerId) => {
    D.expireContacts();
    const l = db.get("SELECT * FROM contacts WHERE user_id=? AND owner_id=? AND status='active'", c.user.id, String(ownerId || ''));
    if (!l) throw new U.HttpError(403, 'That person has not shared anything with you.'); /* never linked, no longer linked, or no such owner: the same answer, so it says nothing about who has an account */
    return l;
  };
  /* one person's vault at a time: the one named in ?owner=, else the first to invite this contact. Naming someone who is not theirs is a 403. */
  route('GET', '/api/shared', 'any', async (c) => {
    const { links, link } = D.shareLink(c.user.id, c.q.owner ? String(c.q.owner) : null);
    if (c.q.owner && !link) throw new U.HttpError(403, 'That person has not shared anything with you.');
    if (link && c.q.view === '1') D.logView(link, c.user);
    return { shares: link ? [D.shareView(link)].filter(Boolean) : [], owners: D.ownersFor(c.user.id), selected: link ? link.owner_id : null, count: links.length };
  });
  /* who trusts this person: the switcher's list, light enough to ask for often */
  route('GET', '/api/shared/owners', 'any', async (c) => { const owners = D.ownersFor(c.user.id); return { owners, primary: owners[0] ? owners[0].ownerId : null }; });
  /* where the owner was last: family and emergency contacts only, only while an emergency is open, and every look is recorded */
  route('GET', '/api/shared/:ownerId/location', 'any', async (c) => {
    const l = linkFor(c, c.params.ownerId);
    if (!U.allow('loc:' + c.user.id, 90, 60000)) throw new U.HttpError(429, 'Slow down a little and try again in a moment.');
    const r = D.locationFor(l);
    if (!r || r.denied) throw new U.HttpError(403, 'Location is only shared with family and emergency contacts while an emergency is open.');
    if (!r.available) return { available: false, reason: r.reason, ownerName: r.owner.name };
    if (c.q.refresh !== '1') { /* opening the panel is recorded once; the panel refreshing itself is not */
      D.log(l.owner_id, c.user.name, 'location.view', r.trail[0].place);
      D.notify(l.owner_id, { kind: 'access', tone: 'warn', icon: 'map-pin', title: c.user.name + ' viewed your location', text: r.trail[0].place + '. Logged in your audit trail.', href: 'audit.html', dedupe: 'loc:' + l.id + ':' + Math.floor(Date.now() / 3600000) });
      D.push(l.owner_id, 'contact', { id: l.id });
    }
    return { available: true, ownerName: r.owner.name, precise: r.precise, last: r.trail[0], trail: r.trail };
  });
  route('POST', '/api/shared/:ownerId/request', 'any', async (c) => {
    const l = linkFor(c, c.params.ownerId), b = await c.json(), item = U.clean(b.item, 240) || 'more records';
    if (!U.allow('req:' + c.user.id, 6, 3600000)) throw new U.HttpError(429, 'You already asked a few times. Give them a moment.');
    D.log(l.owner_id, c.user.name, 'contact.request', item);
    D.notify(l.owner_id, { kind: 'access', tone: 'warn', icon: 'key', title: c.user.name + ' asked for more access', text: item, href: 'contacts.html' }); D.push(l.owner_id, 'contact', { id: l.id });
    return { ok: true };
  });
  route('POST', '/api/shared/:ownerId/declare', 'any', async (c) => {
    const l = linkFor(c, c.params.ownerId), b = await c.json();
    if (l.role !== 'family' && l.role !== 'emergency') throw new U.HttpError(403, 'Only family and emergency contacts can declare an emergency.');
    if (access.approvalOn(l.owner_id)) throw new U.HttpError(409, 'This account asks for approval first. Use "Request emergency access".', { code: 'approval_required' });
    const owner = db.get('SELECT * FROM users WHERE id=?', l.owner_id);
    const em = await D.declareEmergency(owner, String(b.scenario || 'medical-crisis'), { note: b.note }, { name: c.user.name, role: l.role });
    return { emergency: em };
  });
  /* the one place that decides whether a trusted contact may open a file: the link must be active and the rule for this role must say "view" */
  function sharedDoc(c) {
    const l = linkFor(c, c.params.ownerId), owner = db.get('SELECT * FROM users WHERE id=?', l.owner_id), ctx = D.ctxOf(owner);
    const n = ctx.g.nodes.find((x) => x.id === c.params.id && x.type === 'document');
    const mode = ctx.ws.emergency.active ? 'emergency' : 'day';
    if (!n || E.perm(ctx.policy, l.role, E.keyOf(n), mode) !== 'view') throw new U.HttpError(403, 'You do not have access to that file.');
    return { owner, n };
  }
  const seen = new Map(); /* one audit line per person and file per minute, however many pages they scroll through */
  function logOpen(owner, viewer, n) {
    const k = owner.id + '|' + viewer.id + '|' + n.id, t = Date.now();
    if (seen.get(k) > t - 60000) return; seen.set(k, t); if (seen.size > 2000) seen.clear();
    D.log(owner.id, viewer.name, 'contact.view', n.label);
  }
  route('GET', '/api/shared/:ownerId/docs/:id/file', 'any', async (c) => {
    const { owner, n } = sharedDoc(c);
    D.log(owner.id, c.user.name, 'contact.view', n.label);
    sendFile(c, owner.id, n.id, n.label);
  });
  route('GET', '/api/shared/:ownerId/docs/:id/preview', 'any', async (c) => { const { owner, n } = sharedDoc(c); logOpen(owner, c.user, n); return describeDoc(c, owner.id, owner.name, n); });
  route('GET', '/api/shared/:ownerId/docs/:id/page/:n', 'any', async (c) => { const { owner, n } = sharedDoc(c); logOpen(owner, c.user, n); await sendPage(c, owner.id, owner.name, n, c.params.n, false); });
  route('GET', '/api/shared/:ownerId/docs/:id/thumb', 'any', async (c) => { const { owner, n } = sharedDoc(c); await sendPage(c, owner.id, owner.name, n, 1, true); });
  route('GET', '/api/shared/:ownerId/docs/:id/find', 'any', async (c) => { const { owner, n } = sharedDoc(c); return preview.find(owner.id, n, owner.name, c.q.q); });

  /* ---------- audit ---------- */
  const chainOf = (c) => (c.user.role === 'admin' ? 'system' : c.user.id);
  route('GET', '/api/audit', ['owner', 'admin'], async (c) => { const ch = chainOf(c), t = audit.tamperInfo(ch); return { entries: audit.all(ch), tampered: !!t, tamper: t, tamperDemo: cfg.ALLOW_TAMPER_DEMO }; });
  route('GET', '/api/audit/verify', ['owner', 'admin'], async (c) => {
    const ch = chainOf(c), r = audit.verify(ch);
    if (c.q.log === '1') { const e = audit.append(ch, c.user.name, 'audit.verify', r.ok ? 'chain ok' : 'broken at #' + r.at); r.logged = e; }
    return r;
  });
  route('POST', '/api/audit/tamper', ['owner', 'admin'], async (c) => {
    if (!cfg.ALLOW_TAMPER_DEMO) throw new U.HttpError(403, 'The tamper demo is switched off on this server.');
    const b = await c.json(), want = b.seq == null ? null : parseInt(b.seq, 10);
    if (b.seq != null && !(want > 0 && db.get('SELECT 1 AS x FROM audit WHERE chain=? AND seq=?', chainOf(c), want))) throw new U.HttpError(404, 'That entry does not exist.');
    const at = audit.tamper(chainOf(c), want); if (!at) throw new U.HttpError(409, 'An entry was already edited. Restore it first.'); return { ok: true, seq: at };
  });
  route('POST', '/api/audit/repair', ['owner', 'admin'], async (c) => { audit.repair(chainOf(c)); return { ok: true }; });
  route('POST', '/api/audit/event', ['owner'], async (c) => {
    const b = await c.json(); if (b.action !== 'simulation.run') throw U.bad('That event cannot be recorded from the browser.');
    return { entry: D.log(c.user.id, c.user.name, 'simulation.run', U.clean(b.target, 60)) };
  });

  /* ---------- notifications and live events ---------- */
  route('GET', '/api/notifications', 'any', async (c) => ({ notifications: D.notifications(c.user.id, 60) }));
  route('POST', '/api/notifications/read', 'any', async (c) => {
    const b = await c.json();
    if (b.all) db.run('UPDATE notifications SET read=1 WHERE user_id=?', c.user.id);
    else (Array.isArray(b.ids) ? b.ids : []).slice(0, 100).forEach((id) => db.run('UPDATE notifications SET read=1 WHERE user_id=? AND id=?', c.user.id, String(id)));
    return { ok: true };
  });
  route('GET', '/api/events', 'any', async (c) => {
    c.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    c.res.write('retry: 4000\n\n'); D.subscribe(c.user.id, c.res); c.handled = true;
  });
};
