/* Tamper-evident audit trail: one SHA-256 hash chain per workspace, plus one for system events.
   Each entry commits to the one before it, using the same bytes the browser recomputes. */
'use strict';
const crypto = require('crypto');
const db = require('./db');
const E = require('../public/assets/js/engine.js');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function append(chain, actor, action, target, ts) {
  return db.tx(() => {
    const last = db.get('SELECT seq, hash FROM audit WHERE chain=? ORDER BY seq DESC LIMIT 1', chain);
    const seq = last ? last.seq + 1 : 1, prev = last ? last.hash : E.GENESIS;
    ts = ts || Date.now(); target = String(target == null ? '' : target).slice(0, 240); actor = String(actor || 'system').slice(0, 120);
    const hash = sha(prev + E.auditBody({ action, actor, target, ts }));
    db.run('INSERT INTO audit(chain,seq,ts,actor,action,target,prev,hash) VALUES(?,?,?,?,?,?,?,?)', chain, seq, ts, actor, action, target, prev, hash);
    return { id: seq, ts, actor, action, target, prev, hash };
  });
}
const shape = (r) => ({ id: r.seq, ts: r.ts, actor: r.actor, action: r.action, target: r.target, prev: r.prev, hash: r.hash });
function all(chain) { return db.all('SELECT * FROM audit WHERE chain=? ORDER BY seq ASC', chain).map(shape); }
function recent(chain, n) { return db.all('SELECT * FROM audit WHERE chain=? ORDER BY seq DESC LIMIT ?', chain, n || 60).reverse().map(shape); }
function count(chain) { return db.get('SELECT COUNT(*) AS n FROM audit WHERE chain=?', chain).n; }
function verify(chain) {
  const rows = all(chain), tampered = db.get('SELECT 1 AS x FROM audit_tamper WHERE chain=?', chain);
  const r = E.verifyChain(rows, sha);
  return Object.assign({ chain: tampered ? 'tampered' : 'intact', entries: rows.length, checkedAt: Date.now() }, r);
}
/* demo only: edit a stored row without fixing its hash, the way an attacker with database access would */
function tamper(chain, want) {
  /* the entry the person picked, or (when none was picked) a fixed early one */
  const row = (want && db.get('SELECT seq, action FROM audit WHERE chain=? AND seq=?', chain, want)) || db.get('SELECT seq, action FROM audit WHERE chain=? ORDER BY seq ASC LIMIT 1 OFFSET ?', chain, Math.max(0, Math.min(17, count(chain) - 1)));
  if (!row || db.get('SELECT 1 AS x FROM audit_tamper WHERE chain=?', chain)) return null;
  db.run('INSERT INTO audit_tamper(chain,seq,original) VALUES(?,?,?)', chain, row.seq, row.action);
  db.run('UPDATE audit SET action=? WHERE chain=? AND seq=?', row.action === 'document.delete' ? 'document.upload' : 'document.delete', chain, row.seq);
  return row.seq;
}
function repair(chain) {
  const t = db.get('SELECT seq, original FROM audit_tamper WHERE chain=?', chain);
  if (!t) return false;
  db.run('UPDATE audit SET action=? WHERE chain=? AND seq=?', t.original, chain, t.seq);
  db.run('DELETE FROM audit_tamper WHERE chain=?', chain);
  return true;
}
function lastOf(chain, action) { const r = db.get('SELECT MAX(ts) AS t FROM audit WHERE chain=? AND action=?', chain, action); return r && r.t ? r.t : null; }
const isTampered = (chain) => !!db.get('SELECT 1 AS x FROM audit_tamper WHERE chain=?', chain);
/* which entry the demo edited and what it said before, so the page can show the change */
const tamperInfo = (chain) => { const t = db.get('SELECT seq, original FROM audit_tamper WHERE chain=?', chain); return t ? { seq: t.seq, original: t.original } : null; };
module.exports = { append, all, recent, count, verify, tamper, tamperInfo, repair, isTampered, lastOf, sha };
