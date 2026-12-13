/* npm run ai:check
   Tries the real Groq API with the settings in your .env and tells you plainly what works. Run it on the computer (and the network) you will present from.
   It uses a throwaway data folder and made-up text only: nothing of yours is read or sent. Your key stays on this machine. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-aicheck-'));
const cfg = require('../server/config');
const ai = require('../server/ai');
const privacy = require('../server/privacy');

let bad = 0, warn = 0;
const ok = (m) => console.log('  ✓ ' + m);
const no = (m, hint) => { bad++; console.log('  ✗ ' + m); if (hint) console.log('      → ' + hint); };
const wn = (m, hint) => { warn++; console.log('  ! ' + m); if (hint) console.log('      → ' + hint); };
const head = (t) => console.log('\n' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const netHint = 'Cannot reach Groq. Check the internet connection. A college or office network may block api.groq.com: try a phone hotspot. NEXUS still works without it (built-in rules and the local assistant).';

async function groq(pathname, body) {
  const r = await fetch(cfg.GROQ_BASE_URL + pathname, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + cfg.GROQ_API_KEY, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, json, text, headers: r.headers };
}

async function main() {
  console.log('NEXUS AI check');
  console.log('  Answer model         ' + cfg.GROQ_ANSWER_MODEL);
  console.log('  Classification model ' + cfg.GROQ_CLASSIFICATION_MODEL);
  console.log('  Fallbacks            ' + (cfg.GROQ_FALLBACKS.join(', ') || '(none)'));
  console.log('  Reasoning effort     ' + cfg.GROQ_REASONING);
  head('1. Key');
  if (!cfg.GROQ_API_KEY) { no('GROQ_API_KEY is empty.', 'Create a free key at https://console.groq.com/keys, then add the line GROQ_API_KEY=your-key to the .env file next to package.json. Never paste it into a chat or into browser code.'); return; }
  ok('a key is set (' + cfg.GROQ_API_KEY.length + ' characters' + (/^gsk_/.test(cfg.GROQ_API_KEY) ? ', starts with gsk_' : ', but it does not start with gsk_, so check you copied the whole key') + ')');

  head('2. Connection and models');
  let listed = null;
  try {
    const r = await groq('/models');
    if (r.status === 401) { no('Groq refused the key (401).', 'Copy the key again from https://console.groq.com/keys, with no spaces or quotes.'); return; }
    if (r.status !== 200) { no('Groq answered HTTP ' + r.status + ': ' + r.text.slice(0, 120)); return; }
    listed = new Set((r.json && r.json.data || []).map((m) => m.id)); ok('connected to Groq, ' + listed.size + ' models listed');
  } catch (e) { no('Request failed: ' + (e.cause && e.cause.code || e.message), netHint); return; }
  Array.from(new Set([cfg.GROQ_ANSWER_MODEL, cfg.GROQ_CLASSIFICATION_MODEL].concat(cfg.GROQ_FALLBACKS))).forEach((m) => {
    if (listed.has(m)) ok(m + ' is available to this key');
    else no(m + ' is not in the list for this key.', 'Models change. Pick current ones at https://console.groq.com/docs/models and set GROQ_MODEL, GROQ_CLASSIFICATION_MODEL and GROQ_FALLBACK_MODELS in .env.');
  });

  head('3. Each model: JSON reply, reasoning setting, output room');
  for (const m of Array.from(new Set([cfg.GROQ_ANSWER_MODEL, cfg.GROQ_CLASSIFICATION_MODEL]))) {
    if (!listed.has(m)) continue;
    const body = { model: m, messages: [{ role: 'system', content: 'Reply with JSON only: {"ok": true, "word": "hello"}' }, { role: 'user', content: 'Say hello.' }], temperature: 0, max_completion_tokens: 700, response_format: { type: 'json_object' } };
    if (/^openai\/gpt-oss/.test(m)) body.reasoning_effort = cfg.GROQ_REASONING;
    const t0 = Date.now();
    try {
      const r = await groq('/chat/completions', body), ms = Date.now() - t0;
      if (r.status === 429) { wn(m + ': rate limited right now (429).', 'The free plan allows about 30 requests a minute. Wait a minute and run the check again.'); continue; }
      if (r.status !== 200) { no(m + ': HTTP ' + r.status + ' ' + r.text.slice(0, 160), r.status === 400 ? 'If this mentions reasoning_effort or response_format, tell me the message: it is a model-specific setting.' : ''); continue; }
      const ch = r.json.choices && r.json.choices[0], txt = ch && ch.message && ch.message.content, u = r.json.usage || {};
      let parsed = null; try { parsed = JSON.parse(txt); } catch (e) { /* checked below */ }
      if (!txt) no(m + ': the reply was empty (finish: ' + (ch && ch.finish_reason) + ').', 'The model used its output room thinking. Keep GROQ_REASONING_EFFORT=low.');
      else if (!parsed) wn(m + ': the reply was not clean JSON: ' + String(txt).slice(0, 80), 'NEXUS tolerates this (it extracts the JSON), but tell me if it happens a lot.');
      else ok(m + ': valid JSON in ' + ms + ' ms · ' + (u.prompt_tokens || '?') + ' tokens in, ' + (u.completion_tokens || '?') + ' out');
      const rem = r.headers.get('x-ratelimit-remaining-requests'), remT = r.headers.get('x-ratelimit-remaining-tokens'), lim = r.headers.get('x-ratelimit-limit-tokens');
      if (rem || remT) console.log('      limits left: ' + (rem || '?') + ' requests today, ' + (remT || '?') + ' tokens this minute (limit ' + (lim || '?') + ')');
    } catch (e) { no(m + ': ' + (e.cause && e.cause.code || e.message), netHint); }
    await sleep(500);
  }

  head('4. What the privacy filter hides before anything is sent (made-up text)');
  const sample = 'Name: Asha Verma\nPassport No: Z1234567   PAN ABCDE1234F\nPhone +91 98765 43210   asha@example.com\nDate of expiry: 2031-04-18\nPlace of issue: Pune';
  const red = privacy.redact(sample, { names: ['Asha Verma'] });
  console.log(red.text.split('\n').map((l) => '      ' + l).join('\n'));
  ok('hidden: ' + privacy.summary(red.counts));

  head('5. The real NEXUS code path');
  try {
    const c = await ai.classify({ filename: 'scan-0042.pdf', text: sample }, { names: ['Asha Verma'] });
    if (/passport/i.test(c.kind)) ok('sorting: "' + c.kind + '" with ' + c.model + ' in ' + c.ms + ' ms · expiry read as ' + (c.expires || 'none'));
    else wn('sorting: the model said "' + c.kind + '" for a passport page', 'The built-in rules also run, and you confirm every upload before it is saved.');
  } catch (e) { no('sorting failed: ' + e.message, e.code === 'busy' ? 'Free-plan limit for this minute. Run again in a minute.' : ''); }
  try {
    const facts = [{ id: 'd_passport', type: 'document', name: 'Passport', detail: 'Identity document', category: 'identity', expires: '2031-04-18' }];
    const a = await ai.answer('When does my passport expire?', facts, [], { names: ['Asha Verma'] });
    if (/2031|Apr/i.test(a.answer)) ok('answering: ' + a.answer.replace(/\*\*/g, '') + '  (' + a.model + ', ' + a.ms + ' ms)');
    else wn('answering gave: ' + a.answer);
  } catch (e) { no('answering failed: ' + e.message); }

  head('6. Summary');
  const s = ai.snapshot();
  console.log('  Requests ' + s.usage.calls + ' · tokens ' + (s.usage.promptTokens + s.usage.completionTokens) + ' · models used ' + JSON.stringify(s.usage.byModel));
}

main().then(() => {
  console.log('\n' + (bad ? '✗ ' + bad + ' problem' + (bad === 1 ? '' : 's') + ' found. NEXUS still works without Groq: the built-in rules and the local assistant take over.' : warn ? '✓ Works, with ' + warn + ' note' + (warn === 1 ? '' : 's') + ' above.' : '✓ Groq is ready.'));
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(bad ? 1 : 0);
}).catch((e) => { console.error('\nUnexpected error: ' + (e && e.stack || e)); process.exit(1); });
