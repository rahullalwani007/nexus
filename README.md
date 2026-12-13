# NEXUS

**An intelligent digital continuity platform.** One private place to keep the records your life depends on, see how they connect, and let the right people act on them when you cannot.

Plain Node.js (built-in SQLite, **no npm packages**) and plain HTML, CSS and JavaScript (no framework, no build step). Documents are read on your own computer with free tools, and an optional free Groq key adds AI help.

## Features

- **Vault**: upload a PDF, scan or photo. NEXUS reads it locally, files it by type, finds the expiry date and reference number, and stores it encrypted (AES-256-GCM). Every upload is reviewed and approved by you, and every field can be corrected by hand. The review also asks whose document it is (you, a trusted contact or someone else, suggested from the name on the card), warns before a second PAN, National ID, Passport or Driving licence for the same person is added (Replace existing or Keep both), and shows what the document will link to in Atlas.
- **Atlas**: a map linking each document to the people, accounts, devices and deadlines it depends on, with a "simulate losing this" recovery plan.
- **Continuity score**, calendar with `.ics` reminders, and nominee coverage.
- **Trusted contacts** with roles: each person sees only what your rules allow, enforced by the server, never by the AI.
- **Check-in switch, emergency mode and approval**: miss a check-in and your contacts are alerted; a contact can ask for emergency access, and you approve, deny or let the wait run out.
- **Sealed letters** that stay shut until a rule you chose is met, and **share links** with expiry, passcode and an open log.
- **Search or ask anything** (`Ctrl K`): answers built from your own records, with page references. Works without AI.
- **Optional Groq AI**: better document sorting, answers, *Describe what happened* scenarios and *Explain* buttons. It only phrases things; it never decides permissions, emergencies, sharing or sign-in.
- **Hash-chained audit log** you can verify in the browser.

## Quick start

Requires **Node.js 22.13+** ([nodejs.org](https://nodejs.org)). Nothing to install.

```bash
npm start
```

Open <http://localhost:3000>. The sign-in page has one-click demo buttons (password for all demo accounts: `Demo@1234`):

| Demo account | Role |
| --- | --- |
| `ananya@nexus.demo` | owner, with 26 sample records |
| `karthik@nexus.demo`, `meera@nexus.demo` | family contacts |
| `dr.iyer@nexus.demo` | doctor (sees only the medical file) |
| `priya@nexus.demo` | second owner |
| `admin@nexus.demo` | administrator |

Sample documents are drawn pages with a SAMPLE watermark. Copy `.env.example` to `.env` to change any setting, then restart.

## Reading scans and PDFs (free, local)

| File | Read with | Needs |
| --- | --- | --- |
| Text file | NEXUS | nothing |
| PDF with text | `pdftotext` | Poppler |
| Scanned PDF | `pdftoppm` + Tesseract | Poppler and Tesseract |
| Photo or scan | Tesseract | Tesseract |

NEXUS works without them: anything it cannot read is filled in by hand, with a message saying what is missing.

**Windows**
1. Install the 64-bit installer from the [UB Mannheim Tesseract page](https://github.com/UB-Mannheim/tesseract/wiki) into the default folder (`C:\Program Files\Tesseract-OCR`).
2. Download the latest zip from [poppler-windows releases](https://github.com/oschwartz10612/poppler-windows/releases), extract it, and move the inner `poppler-xx` folder to `C:\`.
3. Restart NEXUS. The banner should say `Scan reading on Tesseract and Poppler found`. Both are found automatically; if you used other folders, set `TESSERACT_PATH` and `POPPLER_PATH` in `.env`.

**Linux / macOS:** `sudo apt-get install poppler-utils tesseract-ocr` or `brew install poppler tesseract`.

Pages are read at 200 dpi, two at a time, with a time limit per page (`OCR_PAGE_TIMEOUT_MS`) and up to 5 pages per scanned PDF (`OCR_MAX_PAGES`). The upload screen shows *Extracting PDF text* or *Scanning document*, then *Analysing document*, then *Ready for review* or *Manual review required*.

## Optional: Groq AI

1. Create a free key at [console.groq.com/keys](https://console.groq.com/keys).
2. Put it in `.env` as `GROQ_API_KEY=...` (never in browser code) and restart. The banner shows `Groq AI on`. `npm run ai:check` tests the key from your network.
3. In **Settings → Privacy and data**, switch on Cloud AI (off by default for normal accounts).

Only a short excerpt is sent, after a pattern-based privacy filter hides ID, phone, email and account numbers, links, secrets and known names. The filter is best-effort, not a guarantee. Sealed letters, passwords, tokens, recovery codes, contact notes and encryption keys are never sent. If Groq is off, slow or wrong, the built-in rules answer instead, and AI replies that contain facts not in your records are discarded.

## Settings

Everything is optional; see `.env.example`. The main ones:

| Name | Purpose | Default |
| --- | --- | --- |
| `PORT`, `HOST` | where the server listens | `3000`, `127.0.0.1` |
| `APP_URL` | public address (email links, Google check) | `http://localhost:3000` |
| `NODE_ENV` | `production`: secure cookies, demo accounts off | development |
| `ALLOW_DEMO` | shared demo accounts | on in development |
| `DATA_DIR` | database and encrypted files | `./data` |
| `JWT_SECRET` | encryption and signing secret (else created in `data/.secret`) | generated |
| `GROQ_API_KEY` | turns on the AI | none |
| `GOOGLE_CLIENT_ID` | turns on Google sign-in | none |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | real email (otherwise an admin-readable outbox) | none |
| `TESSERACT_PATH`, `POPPLER_PATH`, `OCR_MAX_PAGES`, `OCR_PAGE_TIMEOUT_MS` | local reading | automatic, `5`, `60000` |

Administrators: `node server/cli.js make-admin you@example.com` (also `reset-link`, `users`).

## Deploying

NEXUS needs a long-running process and a **persistent disk** (the database and encrypted files live in `DATA_DIR`), so serverless hosts do not fit. Use HTTPS and set `NODE_ENV=production`, `APP_URL=https://your.address` and `TRUST_PROXY=1`. Back up the whole `data/` folder **including `data/.secret`**: files and letters are encrypted with a key derived from it.

A `Dockerfile` (installs Tesseract and Poppler) and `docker-compose.yml` (keeps data in a volume) are included: `docker compose up --build`. Free hosts that sleep or wipe their disk, such as Render's free plan, are fine only for a throwaway demo; set `ALLOW_DEMO=1` there to get the demo accounts back, since production turns them off.

## Security and privacy

- scrypt password hashing, HttpOnly revocable sessions, lock-out after repeated wrong passwords, a CSRF header on every change, a strict Content-Security-Policy, rate limits, and one-time hashed tokens.
- Files and sealed letters use AES-256-GCM. **The key lives on the server**, so this is encryption at rest, not end-to-end encryption: someone who controls the running server and its secret could read them.
- Uploaded document text is treated as untrusted and cannot instruct the AI.

## Tests

```bash
npm test          # 18 suites, 2,246 checks, about 5 minutes; no internet needed
```

The suites start their own server on a throwaway data folder and use local stand-ins for Groq and Google. Reading tests use the real Tesseract and Poppler when installed (otherwise they are reported as skipped). The 158-check browser test (`npm run test:e2e`) and the screen sweeps in `tools/sweep/` need Playwright with Chromium (`npm install --no-save playwright`).

## Project layout

```
server/    Node server: index.js, config.js, db.js (node:sqlite), api_*.js, ocr.js, ai.js, privacy.js, letters.js, audit.js, ...
public/    the pages and assets; assets/js/engine.js (scoring and access rules) runs on both server and browser
tests/     the test suites, a stand-in Groq, small fixtures
tools/     ai-check.js and browser sweeps
```

## Limitations

- Groq, Google sign-in and real email were tested only against local stand-ins, not the real services. Try each once with your own keys.
- Tesseract and Poppler were tested on Linux with made-up documents; the Windows steps and the Docker files were not run by the author.
- Tested in Chromium only (not Safari, Firefox, real phones or screen readers).
- Reading accuracy depends on scan quality, and the privacy filter can miss an ID number that OCR misreads.
