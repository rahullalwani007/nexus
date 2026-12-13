/* NEXUS server configuration: reads .env (if present) and the environment. No dependencies. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(path.join(ROOT, '.env'));

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const PROD = env.NODE_ENV === 'production';
const PORT = parseInt(env.PORT, 10) || 3000;
const DATA = path.resolve(ROOT, env.DATA_DIR || 'data');
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });

/* The signing secret: from the environment, otherwise generated once and kept in data/.secret */
function secret() {
  if (env.JWT_SECRET && env.JWT_SECRET.length >= 16) return env.JWT_SECRET;
  const f = path.join(DATA, '.secret');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { /* first run */ }
  const s = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

const cfg = {
  ROOT, DATA, PROD, PORT,
  PUBLIC: path.join(ROOT, 'public'),
  HOST: env.HOST || '127.0.0.1',
  APP_URL: (env.APP_URL || 'http://localhost:' + PORT).replace(/\/$/, ''),
  SECRET: secret(),
  COOKIE_SECURE: bool(env.COOKIE_SECURE, PROD),
  SESSION_DAYS: parseInt(env.SESSION_DAYS, 10) || 14,
  GOOGLE_CLIENT_ID: (env.GOOGLE_CLIENT_ID || '').trim(),
  GOOGLE_JWKS_URL: env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs',
  GROQ_API_KEY: (env.GROQ_API_KEY || '').trim(),
  GROQ_BASE_URL: (env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
  /* Groq (free plan). One model for questions and summaries, a smaller one for sorting uploads, and a fallback list. All are settings, not code. */
  GROQ_MODEL: (env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(),
  GROQ_ANSWER_MODEL: (env.GROQ_ANSWER_MODEL || env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(),
  GROQ_CLASSIFICATION_MODEL: (env.GROQ_CLASSIFICATION_MODEL || 'openai/gpt-oss-20b').trim(),
  GROQ_FALLBACKS: (env.GROQ_FALLBACK_MODELS || 'openai/gpt-oss-20b').split(',').map((x) => x.trim()).filter(Boolean),
  GROQ_REASONING: (env.GROQ_REASONING_EFFORT || 'low').trim().toLowerCase(),
  AI_USER_DAILY_CALLS: parseInt(env.AI_USER_DAILY_CALLS, 10) || 120,
  AI_TOKENS_PER_MINUTE: parseInt(env.AI_TOKENS_PER_MINUTE, 10) || 7000,
  GROQ_MODELS: Array.from(new Set([(env.GROQ_ANSWER_MODEL || env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(), (env.GROQ_CLASSIFICATION_MODEL || 'openai/gpt-oss-20b').trim()].concat((env.GROQ_FALLBACK_MODELS || 'openai/gpt-oss-20b').split(',').map((x) => x.trim()).filter(Boolean)))),
  SMTP: env.SMTP_HOST ? {
    host: env.SMTP_HOST, port: parseInt(env.SMTP_PORT, 10) || 587, user: env.SMTP_USER || '', pass: env.SMTP_PASS || '',
    secure: (env.SMTP_SECURE || (env.SMTP_PORT === '465' ? 'ssl' : 'starttls')).toLowerCase() // ssl | starttls | none
  } : null,
  MAIL_FROM: env.MAIL_FROM || 'NEXUS <no-reply@nexus.local>',
  ALLOW_DEMO: bool(env.ALLOW_DEMO, !PROD),
  ALLOW_TAMPER_DEMO: bool(env.ALLOW_TAMPER_DEMO, !PROD),
  REQUIRE_VERIFIED_EMAIL: bool(env.REQUIRE_VERIFIED_EMAIL, false),
  MAX_UPLOAD: (parseInt(env.MAX_UPLOAD_MB, 10) || 15) * 1024 * 1024,
  BOOTSTRAP_ADMIN_EMAIL: (env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase()
};
module.exports = cfg;
