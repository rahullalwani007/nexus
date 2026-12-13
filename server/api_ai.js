/* Optional AI help beyond the assistant: the scenario analysis (describe what happened, get the records it touches) and the short plain-language
   explanations on the Dashboard, Atlas, Calendar and Trusted Contacts pages. Everything here runs only when the person asks (a button press), is
   read-only, never changes a permission, a score, an emergency or a letter, and works without Groq: the local answer is used when the cloud is off,
   unreachable or slow. Each request has its own short rate limit. */
'use strict';
const D = require('./domain');
const U = require('./util');
const { route } = require('./router');
const scenario = require('./scenario');
const explain = require('./explain');

const RATE = Number(process.env.AI_HELP_PER_MINUTE) || 12; /* AI help requests per minute per person (the local answer needs no AI, but the limit also keeps a stuck script from hammering the server) */

module.exports = function register() {
  /* describe a scenario in words; get back suggested records (only ever the owner's own), questions where a word fits several, and what is not in the Vault */
  route('POST', '/api/scenario/analyse', ['owner'], async (c) => {
    if (!U.allow('scn:' + c.user.id, RATE, 60000)) throw new U.HttpError(429, 'Slow down a little and try again in a moment.');
    const b = await c.json(), text = U.clean(b.text, scenario.CAP.text);
    if (text.length < 4) throw U.bad('Describe what happened in a sentence or two.');
    const ac = new AbortController(); c.res.on('close', () => { if (!c.res.writableFinished) ac.abort(); });
    let r;
    try { r = await scenario.analyse(c.user, text, { signal: ac.signal }); } catch (e) { if (e && e.code === 'aborted') return { cancelled: true }; throw e; }
    /* the log says that a scenario was described and how it was read, never what was written */
    D.log(c.user.id, c.user.name, 'scenario.analyse', (r.ai.used ? 'with AI' : 'without AI') + ': ' + (r.direct.length + r.maybe.length) + ' suggested');
    return r;
  });

  /* a plain-language explanation of the score, one record's impact, the deadlines, what the contacts can see, or one document (read-only; the local text is used when AI is off or fails) */
  route('POST', '/api/ai/explain', ['owner'], async (c) => {
    if (!U.allow('exp:' + c.user.id, RATE * 2, 60000)) throw new U.HttpError(429, 'Slow down a little and try again in a moment.');
    const b = await c.json(), kind = String(b.kind || ''), id = b.id == null ? '' : U.clean(String(b.id), 80);
    if (!explain.KINDS.includes(kind)) throw U.bad('Choose what to explain.');
    const ac = new AbortController(); c.res.on('close', () => { if (!c.res.writableFinished) ac.abort(); });
    let r;
    try { r = await explain.explain(c.user, kind, { id }, { signal: ac.signal }); } catch (e) { if (e && e.code === 'aborted') return { cancelled: true }; throw e; }
    D.log(c.user.id, c.user.name, 'ai.explain', kind + ' (' + (r.ai.used ? 'with AI' : 'without AI') + ')'); /* the log says what was explained, never the explanation */
    return r;
  });
};
