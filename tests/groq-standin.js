/* A local stand-in for the Groq API, used only by the tests and by "npm run ai:check" rehearsals. It answers the same two jobs NEXUS asks of Groq
   (sorting a document, answering from facts) with simple deterministic rules, and can misbehave on request: rate limits, outages, empty replies, slow replies.
   It is NOT a model: it proves NEXUS's handling of the API, not the quality of real Groq answers. */
'use strict';
const http = require('http');

function start(E) {
  const st = {
    requests: [],       // every request body received, in order
    script: [],         // one-shot behaviours consumed in order: { status, headers, body, delay, content, finish }
    mode: 'ok',         // 'ok' | 'fail' | 'slow' | 'ungrounded'
    delay: 0,
    aborted: 0,         // requests the caller hung up on before the reply
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']
  };
  const srv = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      if (req.method === 'GET' && /\/models$/.test(req.url)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: st.models.map((id) => ({ id })) })); }
      let body = {}; try { body = JSON.parse(raw); } catch (e) { /* leave empty */ }
      st.requests.push({ body, raw, auth: req.headers.authorization });
      res.on('close', () => { if (!res.writableFinished) st.aborted = (st.aborted || 0) + 1; }); /* the caller hung up before the reply */
      const step = st.script.shift() || {};
      setTimeout(() => {
        if (step.status && step.status !== 200) { res.writeHead(step.status, Object.assign({ 'content-type': 'application/json' }, step.headers || {})); return res.end(step.body || JSON.stringify({ error: { message: 'scripted ' + step.status } })); }
        if (st.mode === 'fail') { res.writeHead(500); return res.end('boom'); }
        const msgs = body.messages || [], sys = (msgs[0] && msgs[0].content) || '';
        let user = {}; try { user = JSON.parse((msgs[1] && msgs[1].content) || '{}'); } catch (e) { /* free text */ }
        let content;
        if (step.content !== undefined) content = step.content;
        else if (/file personal documents/.test(sys)) {
          const c = E.classify(user.filename, user.text_excerpt || '');
          content = JSON.stringify({ kind: c.kind, confidence: 90, title: c.kind, expires: E.extractExpiry(user.text_excerpt || '', Date.now()) ? String(E.extractExpiry(user.text_excerpt, Date.now())).slice(0, 10) : null, issued: null, number: 'Z1234567', issuer: null });
        } else if (/answering a question/.test(sys)) {
          const f = (user.FACTS || [])[0], when = f && (f.expires || f.date);
          const day = st.mode === 'ungrounded' ? '1 Jan 2041' : when ? new Date(when + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
          content = JSON.stringify({ answer: f ? 'Your **' + f.name + '** is on file' + (day ? ' and falls on **' + day + '**' : '') + '.' : 'Nothing found.', sources: f ? [f.id, 'not-a-real-id'] : [], found: !!f });
        } else if (/NEXUS assistant. Answer the question using ONLY the numbered PASSAGES/.test(sys)) {
          /* a rules-only "reader": it picks the passage that shares the most words with the question and quotes one sentence from it. Modes make it misbehave on purpose. */
          const ps = user.PASSAGES || [], qw = new Set(String(user.question || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));
          let best = null, bs = 0, quote = '';
          ps.forEach((p) => String(p.text).split(/(?<=[.!?;:])\s+|\n+/).forEach((sn) => { const w = sn.toLowerCase().split(/[^a-z0-9]+/); let sc = 0; w.forEach((x) => { if (qw.has(x)) sc++; }); if (sn.length > 14 && sc > bs) { bs = sc; best = p; quote = sn.trim(); } }));
          if (st.mode === 'notfound' || !best) content = JSON.stringify({ answer: 'The documents do not mention that.', found: false, cites: [] });
          else if (st.mode === 'badquote') content = JSON.stringify({ answer: 'It says **something else**.', found: true, cites: [{ p: best.p, quote: 'this sentence is not in the document at all' }] });
          else if (st.mode === 'nocite') content = JSON.stringify({ answer: 'It says **' + quote.slice(0, 40) + '**.', found: true, cites: [] });
          else if (st.mode === 'invented') content = JSON.stringify({ answer: 'The limit is **INR 9,99,999,999** per year.', found: true, cites: [{ p: best.p, quote: quote.slice(0, 80) }] });
          else content = JSON.stringify({ answer: 'According to your document: **' + quote.slice(0, 200) + '**', found: true, cites: [{ p: best.p, quote: quote.slice(0, 90) }] });
        } else if (/Rewrite the TEXT in simpler/.test(sys)) {
          const t = String(user.TEXT || ''); content = JSON.stringify({ answer: st.mode === 'invented' ? t + ' It costs 777777.' : t.split(/(?<=[.!?])\s+/)[0] });
        } else content = JSON.stringify({ ok: true });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: step.finish || 'stop' }], usage: step.usage || { prompt_tokens: 300, completion_tokens: 60, total_tokens: 360 } }));
      }, step.delay != null ? step.delay : st.delay);
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => { st.srv = srv; st.url = 'http://127.0.0.1:' + srv.address().port; st.close = () => new Promise((r) => srv.close(r)); resolve(st); }));
}
module.exports = { start };
