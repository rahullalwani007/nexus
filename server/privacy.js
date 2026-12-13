/* Privacy filter for anything that may be sent to a cloud AI (Groq).
   It hides ID and account numbers, phone numbers, email addresses, links, secrets and the names NEXUS already knows (the owner's and
   the trusted contacts'), and swaps each for a placeholder such as [PERSON_1]. The server keeps the placeholder list in memory for one
   request, so a reply that mentions [PERSON_1] can be shown with the real name again.
   This is a best-effort filter, not anonymisation: free text can still say something personal in words the patterns do not know.
   That is why the cloud switches in Settings are separate and the filter is only the second line of defence.
   Never sent at all (they are not passed to this module by any caller): sealed letters, passwords, sign-in tokens, recovery codes,
   private contact notes and encryption keys. Anything that still looks like a secret is removed here as well. */
'use strict';
const E = require('../public/assets/js/engine.js');

/* order matters: the most specific patterns first, so a card number is not read as a phone number */
const PATTERNS = [
  ['SECRET', /\b(?:gsk_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|[A-Fa-f0-9]{40,}|[A-Za-z0-9_-]{48,})\b/g],
  ['EMAIL', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ['LINK', /\bhttps?:\/\/[^\s<>"')]+/gi],
  ['CARD', /\b(?:\d[ -]?){13,19}\b/g],
  ['AADHAAR', /\b\d{4}[ -]\d{4}[ -]\d{4}\b|\b[2-9]\d{11}\b/g],
  ['PAN', /\b[A-Z]{5}\d{4}[A-Z]\b/g],
  ['IFSC', /\b[A-Z]{4}0[A-Z0-9]{6}\b/g],
  ['PASSPORT', /\b[A-Z]\d{7}\b/g],
  ['PHONE', /\b0\d{2,4}[ -]\d{3,4}[ -]\d{3,4}\b|(?:\+\d{1,3}[ -]?)?(?:\(?0?\d{2,5}\)?[ -]?)?\b[6-9]\d{4}[ -]?\d{5}\b|\+\d{1,3}[ -]?\d[\d -]{7,13}\d/g],
  ['ACCOUNT', /\b\d{9,18}\b/g]
];
/* a labelled number: "Policy No: HDF-2231-889" keeps the label and hides the value */
const LABELLED = /\b(policy|licen[cs]e|account|a\/c|reference|ref|card|pnr|certificate|member|customer|registration|vehicle|chassis|engine|dl|uhid)\s*(?:no\.?|number|id|#)?\s*[:#-]?\s*((?=[A-Z0-9\/-]*\d)[A-Z0-9][A-Z0-9\/-]{4,})/gi;
/* whole lines that talk about secrets are dropped */
const SECRET_LINE = /^[^\n]*\b(password|passcode|passphrase|otp|cvv|cvc|pin\b|recovery code|backup code|secret key|private key|api key|token)\b[^\n]*$/gim;
const DOB = /\b(?:date of birth|d\.?o\.?b\.?|born on|birth date)\b[\s:.-]{0,4}(?:\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/gi;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* names worth hiding: every name given, plus each part of it that is long enough not to hit ordinary words (a name read from the same text may be shorter) */
function nameTerms(names, minPart) {
  const out = [], min = minPart || 4;
  (names || []).forEach((n) => {
    const full = String(n || '').trim().replace(/\s+/g, ' '); if (full.length < 3) return;
    out.push({ term: full, group: full });
    full.split(' ').forEach((p) => { const w = p.replace(/[^A-Za-z]/g, ''); if (w.length >= min && !/^(mrs?|miss|smt|shri|sri|dr|late|kumari)$/i.test(w)) out.push({ term: w, group: full }); });
  });
  return out.sort((a, b) => b.term.length - a.term.length);
}
/* the names a text shows next to labels like "Name" or "Father's Name": found here, by rules, before anything leaves the server. Nothing is asked of a model. */
function namesIn(text) {
  try { return E.peopleIn(String(text || '')).map((p) => p.name); } catch (e) { return []; }
}

function redact(text, opts) {
  opts = opts || {};
  let s = String(text == null ? '' : text);
  if (opts.max) s = s.slice(0, opts.max);
  const counts = {}, map = {}, byValue = {};
  let total = 0;
  const ph = (kind, value) => {
    const key = kind + '|' + String(value).toLowerCase();
    if (!byValue[key]) { counts[kind] = (counts[kind] || 0) + 1; byValue[key] = '[' + kind + '_' + counts[kind] + ']'; map[byValue[key]] = value; }
    total++; return byValue[key];
  };
  s = s.replace(SECRET_LINE, () => { total++; counts.SECRET = (counts.SECRET || 0) + 1; return '[REMOVED]'; });
  PATTERNS.slice(0, 3).forEach((p) => { s = s.replace(p[1], (m) => ph(p[0], m)); }); /* secrets, emails and links first: the later patterns could cut into them */
  s = s.replace(DOB, () => ph('DOB', 'date of birth'));
  s = s.replace(LABELLED, (m, label, value) => label + ' ' + ph('NUMBER', value));
  PATTERNS.slice(3).forEach((p) => { s = s.replace(p[1], (m) => ph(p[0], m)); });
  /* the names NEXUS knows (the owner, trusted contacts, people documents belong to) and the names this very text shows next to a label (a holder, a father, a spouse) */
  const own = String(text == null ? '' : text).slice(0, 20000), fromText = opts.people === false ? [] : namesIn(own);
  const seenT = {};
  nameTerms(opts.names).concat(nameTerms(fromText, 3)).sort((a, b) => b.term.length - a.term.length).filter((n) => { const k = n.term.toLowerCase(); if (seenT[k]) return false; seenT[k] = 1; return true; }).forEach((n) => {
    const re = new RegExp('(?<![A-Za-z])' + esc(n.term).replace(/\s+/g, '\\s+') + '(?![A-Za-z])', 'gi');
    s = s.replace(re, (m) => ph('PERSON', n.group));
  });
  return { text: s, counts, total, map };
}

/* put real values back into a reply that used placeholders (the person reading it owns them) */
function restore(text, map) {
  let s = String(text == null ? '' : text);
  Object.keys(map || {}).forEach((k) => { if (!/^\[(?:SECRET|LINK|CARD|AADHAAR|PAN|IFSC|PASSPORT|PHONE|ACCOUNT|DOB|NUMBER)_/.test(k)) s = s.split(k).join(map[k]); });
  /* identifiers are never put back into a reply: leave the placeholder as a neutral word */
  return s.replace(/\[(SECRET|LINK|CARD|AADHAAR|PAN|IFSC|PASSPORT|PHONE|ACCOUNT|DOB|NUMBER|EMAIL)_\d+\]/g, (m, k) => '[' + k.toLowerCase() + ' hidden]').replace(/\[REMOVED\]/g, '');
}

/* the same filter over a list of small fact objects: only text fields are filtered; dates and ids stay as they are */
function redactFacts(facts, opts) {
  const shared = { map: {}, counts: {}, total: 0 }, seen = {};
  const one = (v) => {
    if (typeof v !== 'string' || !v) return v;
    const r = redact(v, opts);
    Object.keys(r.map).forEach((k) => { shared.map[k] = r.map[k]; });
    Object.keys(r.counts).forEach((k) => { shared.counts[k] = (shared.counts[k] || 0) + r.counts[k]; }); shared.total += r.total; return r.text;
  };
  const out = (facts || []).map((f) => {
    const o = {}; Object.keys(f).forEach((k) => {
      const v = f[k];
      if (k === 'id' || k === 'type' || k === 'category' || k === 'issued' || k === 'expires' || k === 'date') o[k] = v;
      else if (Array.isArray(v)) o[k] = v.map(one);
      else o[k] = one(v);
    }); return o;
  });
  void seen; return { facts: out, map: shared.map, counts: shared.counts, total: shared.total };
}

/* a short sentence for the screen: what was hidden before anything left the server */
function summary(counts) {
  const label = { SECRET: 'secret', EMAIL: 'email address', LINK: 'link', CARD: 'card number', AADHAAR: 'ID number', PAN: 'tax ID', IFSC: 'bank code', PASSPORT: 'passport number', PHONE: 'phone number', ACCOUNT: 'account number', NUMBER: 'reference number', DOB: 'date of birth', PERSON: 'name' };
  const parts = Object.keys(counts || {}).map((k) => counts[k] + ' ' + (label[k] || k.toLowerCase()) + (counts[k] === 1 ? '' : 's'));
  return parts.length ? parts.join(', ') : '';
}

module.exports = { redact, restore, redactFacts, summary, nameTerms, namesIn };
