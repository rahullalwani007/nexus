# NEXUS

An intelligent digital continuity platform: one private place to keep the records your life depends on, see how they
connect, and let the right people act on them when you cannot.

- **Vault** with automatic filing, date and number detection, and encryption at rest. Every document opens in a **viewer**:
  real page images (PDFs, scans, photos, and drawn sample documents), zoom, page strip, search inside the text, print
- **Atlas**, a map that links documents to the people, assets, accounts and deadlines they belong to
- **Search or ask anything** (`Ctrl K` / `⌘K`, on every page): jump to a page, an action or a record, or ask a question and get the answer in place, built only from your own records, with sources
- **Continuity score** with a 90-day history chart that notes what moved it (on the Dashboard), a calendar and deadline reminders (in the app and by email)
- **Calendar**: a month grid of renewals and expiries, plus `.ics` files (all deadlines, or one) with reminders built in for Google, Apple and Outlook
- **Share links**: a time-limited, view-only link to chosen documents for someone with no account (a bank, a hospital desk). Optional passcode, open limit,
  QR code, printable emergency card, instant turn-off, and a log of every open
- **Check-in switch**: tap "I am OK" every so often. Miss it and NEXUS reminds you, then tells your family and emergency contacts, and (only if you opt in)
  opens emergency access
- **Trusted contacts** with roles. Each person's view is filtered on the server by fixed rules, never by the AI. Your circle at a glance, a **call order**, a private
  **note** on each person, an optional **end date** for their access, a **test alert** that proves they can be reached, and a per-person activity feed
- **Sealed letters**: words you leave for one trusted contact, encrypted and shut until a rule you chose is met (an emergency, a missed check-in, a date, or when you release it).
  They open with a small seal-breaking moment, and you see when they were opened
- **Emergency mode**: declare a crisis (or let a contact declare it), widen access for pre-approved people, follow a checklist live
- **Emergency approval**: a contact asks, proves it is them with a code sent to their email, and you approve or deny within a wait you choose. Say nothing and it opens
  when the wait ends. You can also require one or two other family contacts to agree. Off by default; on for the demo owner
- **Live updates**: requests, check-in changes, emergencies and notifications reach every open screen at once, with a Live indicator that says when it is reconnecting
- **Presenter mode** (demo accounts only, **hidden until you switch it on**): a guided story for each role, a clock skip (hours to 17 days) that moves the check-in and any open request, and a reset
- **Next best actions**: what is missing, ranked by the points each one adds, with a "+N" on every row and, on top, the score it would lead to. The score ring counts up from where it was
- **Scenario simulator** to rehearse a lost phone, a stolen laptop or a medical crisis without notifying anyone
- **Audit trail**: a hash-chained log you can verify in your browser. Pick any entry, edit it in the database (demo switch), and verification names that exact entry,
  with what it said before and after
- **Sign-in** by email and password, **Google**, two-step codes with recovery codes, email verification and password reset
- **Administrator** pages for accounts, defaults, health and evaluation, with no way to open anyone's records

## Run it

You need **Node.js 22.13 or newer**. There is nothing to install: no `npm install`, no build step.

If you received this as a `.zip`, unzip it, open a terminal inside the `nexus` folder, and run one command:

```bash
npm start
```

(`node server/index.js` does the same.) To run the automated checks instead: `npm test` (the 16 server-side suites, about five minutes). The browser suite is `npm run test:e2e` and needs Playwright; see Tests below.

Open <http://localhost:3000>. On first start NEXUS creates its database in `data/` and the demo accounts below.

| Account | Email | Role |
| --- | --- | --- |
| Owner with sample records | `ananya@nexus.demo` | account owner |
| Family contact | `karthik@nexus.demo` | trusted contact (of Ananya as family, and of Priya as emergency contact: the switcher shows) |
| Second owner | `priya@nexus.demo` | account owner (small vault; sign in with the password below, she has no button on the sign-in page) |
| Doctor | `dr.iyer@nexus.demo` | trusted contact |
| Administrator | `admin@nexus.demo` | administrator |

Password for all of them: `Demo@1234`. The login page also has one-click buttons. Demo accounts are shared, so changing the name,
the password or two-step codes, and deleting the account, are locked for them. Create your own account to try those. (The demo owner is shown as signed in
with Google and using two-step codes, so Settings has something to show; the shared password still opens it without asking for a code.)

Everything below is optional. Copy `.env.example` to `.env` and fill in only what you want.

## Turn on Google sign-in

1. Open the [Google Cloud Console](https://console.cloud.google.com/), create or choose a project.
2. **APIs & Services → OAuth consent screen**: choose External, give it a name and your email. While the app is in
   *Testing*, add the Google accounts that should be able to sign in under **Test users**.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
4. Under **Authorised JavaScript origins** add `http://localhost:3000` (and your real address when you deploy, for
   example `https://nexus.example.com`). You do not need a redirect URI.
5. Copy the client ID into `.env` as `GOOGLE_CLIENT_ID=...apps.googleusercontent.com` and restart.

The browser gets a signed ID token from Google and the server checks its signature, audience, issuer, expiry and
verified email before it signs anyone in. People who sign in with Google and later use the same email address on the
email form are the same account. The server never sees a Google password.

## Turn on Groq (AI answers, document sorting and the assistant)

1. Create a free key at <https://console.groq.com/keys>.
2. Put it in `.env` as `GROQ_API_KEY=...` (never in browser code, never in a chat) and restart.
3. Run `npm run ai:check`. It tries your key against the real Groq API from this computer and says what works. Run it on the network you will present from: some college networks block `api.groq.com`, and NEXUS then keeps working with its built-in rules and the local assistant.
4. In the app, open **Settings → Privacy and data**. Cloud AI is **off** for normal accounts until you turn it on, with two separate switches: *sort uploaded files* and *questions and the assistant*. The seeded demo accounts have both on (their data is made up).

Models (all in `.env`): `GROQ_ANSWER_MODEL=openai/gpt-oss-120b` for questions, `GROQ_CLASSIFICATION_MODEL=openai/gpt-oss-20b` for sorting, `GROQ_FALLBACK_MODELS=openai/gpt-oss-20b`. These models think before they answer, so requests ask for low reasoning effort and leave room for it (`GROQ_REASONING_EFFORT`). The old Llama models were retired by Groq and are no longer used.

What is sent: only a short excerpt of the file being sorted, or only the few records and passages a question needs, after a privacy filter hides ID, phone, email and account numbers, links, secrets and the names NEXUS knows. The filter is best-effort, not a guarantee. Sealed letters, passwords, sign-in tokens, recovery codes, contact notes and encryption keys are never sent. Dates, counts, scores and who may see what are always worked out on the server; the model only phrases answers, and a date in its answer must appear in the evidence or the answer is dropped.

Free-plan limits are respected: a per-minute token budget (`AI_TOKENS_PER_MINUTE`), a daily allowance per person (`AI_USER_DAILY_CALLS`), one time limit per request, Retry-After, a fallback model, and a circuit breaker that pauses the AI after repeated errors. After any of those the built-in rules answer instead, so nothing ever blocks on the AI.

**Where Groq is used.** Only when you press a button (nothing loads, scores or decides through it), only when your Cloud AI switch is on, and with the plain on-device answer always shown if Groq is off, slow or wrong:
- **Describe what happened** (Emergency Hub → Custom, Scenario drills → Custom, and the assistant): you write a sentence; NEXUS matches it to *your own* records. Groq may only pick from a closed list of your record ids (every id it returns is checked against your records and anything else is dropped); where a word fits several records it asks you to choose. You review, untick or add records, trace the impact and get a recovery checklist. It never declares an emergency, never notifies anyone and never opens anyone's access: the declaration is still your own click, and a drill stays a drill.
- **Explain** buttons: the Dashboard score, a record's impact in the Atlas, the Calendar's deadlines, My Circle's permissions (read-only) and a Vault document (summary, fields found, whether the category looks right). The facts are worked out here first; Groq only rewrites them, and its answer is rejected if it brings in a number, date or record that is not in those facts.
- **The assistant** can start that scenario analysis and open pages ("open the calendar"). It cannot change anything.

## The NEXUS assistant

Press `Ctrl K` / `⌘K` (or use the search box) and ask a question: the panel becomes a conversation, with the input at the bottom. Follow-ups work (*Which one expires first?* then *Show me that document* then *Who can access it?*). It keeps no history in the browser: the conversation lives in server memory, is dropped after 30 idle minutes, on sign-out, when the sign-in expires, when the account is deleted and when the demo is reset.

- **What it does on this device, with no AI:** what is due soon (counted in your own time zone), which policies are active, who is named as nominee, who can see what in daily use and in an emergency, what a lost phone or laptop touches, what depends on what, how to raise your score, and who your contacts are.
- **What it reads in your documents:** the page-aware text of your own files (decrypted in memory only, never written to disk). With cloud AI off it shows the best-matching passages as quotes. With it on, Groq writes the answer from those passages, has to quote them, and a reply whose quotes are not really there, or that carries a date or number the documents do not contain, is thrown away and the passages are shown instead. Every answer says which it was.
- **Dates, counts and status are exact:** "what expires in the next 7 / 15 / 30 / 60 / 90 days, weeks or months" respects the range before it picks any record, keeps expiries apart from renewals and from things already past, and says so plainly when nothing matches. "Which policies have no nominee?" counts only insurance policies and "which accounts…" only accounts; "which records…" covers everything that can name a nominee. An insurance policy is shown as **active** only when a valid-until or renewal date on file has not passed; a policy with no date is **Status unknown**, and one whose date has passed is **Expired** or **Renewal overdue**. "How many documents / policies / accounts / contacts", "is my X active?" and "when is my next renewal?" are answered from the records the same way.
- **Privacy of questions:** the audit log records that a question was asked and a topic (for example `topic: insurance`), never its words. Rows written by an earlier version keep their original text, because rewriting a row would break the tamper-evident chain; a demo reset rebuilds the demo log.
- **What it will not do:** change, delete, share or send anything, declare an emergency, release a letter, or show a password, code, key or sealed letter. It has no code path to any of those; it points you to the page where you do them yourself. It cannot compare an old policy with a renewed one (NEXUS keeps no version history) and says so.
- **Controls:** Stop (cancels the request, including the call to Groq), Try again, Copy, Clear, Expand, and *Preview as a role* (the one-shot role-filtered answer the Ask box always had).
- **Page references:** a chip such as *Policy schedule · p.1* opens the document at that page with the quoted words highlighted (`vault.html?open=ID&page=N&hl=…`).

## Email

Without SMTP settings, NEXUS stores every message in an outbox that administrators can read (Admin overview), and in
development it shows the link on screen, for example the confirmation link after sign-up and the invitation link after
adding a contact. That is enough to try every flow. To send real mail set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASS` and `MAIL_FROM`. Port 587 uses STARTTLS and 465 uses TLS. For Gmail use an
[app password](https://myaccount.google.com/apppasswords).

## Reading scans and PDFs (free, on this computer)

Every uploaded file is read **on the computer that runs NEXUS**. Nothing about reading a file needs the internet, an account or a paid service.

| File | Read with | Needs installing |
| --- | --- | --- |
| Text file | NEXUS itself | nothing |
| PDF that has text | `pdftotext` (Poppler) | Poppler |
| Scanned PDF | `pdftoppm` (Poppler) draws each page, then Tesseract reads it | Poppler and Tesseract |
| Photo or scan (PNG, JPG, WebP, GIF) | Tesseract | Tesseract |

NEXUS still starts and works without them: text files and PDFs that have text need only Poppler, and anything that cannot be read is filled in by hand on the review screen, with a message that says what is missing. The startup banner (the **Scan reading** line) and the Admin overview show what was found.

While a file is read, the upload screen shows **Extracting PDF text** or **Scanning document**, then **Analysing document**, and ends on **Ready for review** or, when nothing could be read, **Manual review required**. The review says how the file was read: **Native PDF text extraction**, **Local OCR – Tesseract**, **Plain text file** or **Manual review required**. Every field can be corrected by hand before you approve.

How it reads: PDF pages are drawn at 200 dpi in grey, two pages at a time; a picture or page that yields almost nothing gets a second pass that treats it as one block of text; the same file read twice (a retry, a second tab) is read once; Cancel stops the program that is running; a page that takes longer than a minute is stopped and the file goes to manual review; at most two files are read at once and extra ones wait. Scanned PDFs are read up to 5 pages, with a note on the review when there are more. Set `OCR_MAX_PAGES` (1 to 20) and `OCR_PAGE_TIMEOUT_MS` in `.env` to change that.

### Windows: install Tesseract, Poppler and Groq (about 10 minutes)

You need Node.js 22.13 or newer first (<https://nodejs.org>, the LTS installer is fine). Check with `node -v` in PowerShell.

**1. Tesseract** (reads photos and scans)
1. Open <https://github.com/UB-Mannheim/tesseract/wiki> and download the newest **64-bit** installer (`tesseract-ocr-w64-setup-…exe`).
2. Run it and keep the default folder, `C:\Program Files\Tesseract-OCR`. Keep **English** selected.
3. NEXUS looks in that folder by itself, so nothing else is needed. (If you changed the folder, put it in `.env`: `TESSERACT_PATH=D:\Tools\Tesseract-OCR`.)

**2. Poppler** (reads PDFs and draws scanned pages)
1. Open <https://github.com/oschwartz10612/poppler-windows/releases> and download the newest `Release-….zip` from *Assets*.
2. Right-click the zip and choose **Extract All**. Inside you will find a folder named like `poppler-25.12.0`: move that folder to `C:\` (so that `C:\poppler-25.12.0\Library\bin\pdftotext.exe` exists).
3. NEXUS finds it there by itself. If you put it somewhere else, set `POPPLER_PATH` in `.env` to that folder, for example `POPPLER_PATH=D:\Tools\poppler-25.12.0`.

**3. Groq** (optional: sorting documents and answering questions; the app works without it)
1. Create a free key at <https://console.groq.com/keys>.
2. In the NEXUS folder, copy `.env.example` to `.env` (in PowerShell: `copy .env.example .env`) and open `.env` in Notepad.
3. Paste the key after `GROQ_API_KEY=` (no quotes, no spaces) and save. The key stays on your computer, in this file only.

**4. Start it and check**
1. In PowerShell, inside the NEXUS folder, run `npm start` (close it with `Ctrl C` first if it was already running: programs are looked for at start-up).
2. Read the start-up banner. You want **Scan reading  on  Tesseract and Poppler found** and **Groq AI  on** followed by a model name. If it says *partly* or *off*, it names the missing program; re-check the folder from step 1 or 2, or set `TESSERACT_PATH` / `POPPLER_PATH`.
3. Optional: `npm run ai:check` tests your Groq key from this computer.
4. Sign in with a demo account, open **Vault → Upload**, and choose `tests/fixtures/scan.png`. You should see *Scanning document*, then *Ready for review*, with **Local OCR – Tesseract** and a Passport.

Linux and macOS: `sudo apt-get install poppler-utils tesseract-ocr` (Debian / Ubuntu) or `brew install poppler tesseract`; both go on the PATH and are found automatically.

## The upload moment and card interactions

**Upload moment, in the Vault.** An upload is a short review, not a one-step save: nothing reaches the Vault until you approve it. This is the three-step card from the v3 prototype (*Scan*, *Review & edit*, *Approve*; described under phase 6 below). **From the dashboard**, the *Add* button on a missing score item still uses the earlier one-step card, because it is about filling one named gap: while a file is read you see the paper being scanned and the steps tick off, and when it lands the card turns into a short result:

- **What it found**: "Looks like *Nominee details*", the category, the expiry date it read, and a badge saying who decided, in words and never as a percentage: *AI suggestion* (Groq, with whether it matches the rules), *Matched by file name* or *Matched from document text* (the built-in rules), *Not recognised*, or *Filed by you*.
- **Where it landed**: a small graph with the new document at the bottom and up to four things it was linked to (the person, a deadline it created, an account). New links draw themselves in and the new nodes pulse once.
- **Score before and after**: it counts up from the old score to the new one with a "+5" badge, or says the score stays and the document is filed and linked.
- **Not right? Change**: pick another type from a list grouped by category and press "File it here". The same document is re-filed in place (same id, same file, same expiry) and the document shows *Filed by you*. This is `POST /api/docs/:id/refile` with `{ "kind": "Health insurance policy" }`, owner only, only for documents you uploaded, and it is written to the audit log.
- **What NEXUS did**: the step list collapses after about a second so the card stays short; this button brings it back.

Without a `GROQ_API_KEY`, or with cloud AI off, the badge says how the rules matched and the step list says why the AI did not take part.  Nothing else changes. Text files and PDFs that cannot be drawn as a page picture are marked so the Vault shows its icon tile and never asks for a thumbnail that does not exist. "Policy period ends 14/03/2027" is now read as an expiry date, as are "valid until", "expires", "renewal date" and similar phrases.

**Dashboard.** Each score category (Identity, Financial, Medical, Legal, Contacts) opens to show which items are on file and which are missing, with an Add button on each missing one that opens the same upload dialog. One category is open at a time, and it stays open when live updates redraw the page. The four number tiles are links to the Vault, Graph, Contacts and Simulator. New activity rows slide in; the first draw never animates.

**Rules for all of it.** Only `transform` and `opacity` move (the one exception is the small open/close of a category and of the step list, which animate row height inside a card), there is no cursor effect, nothing animates on page load after the first page of a visit, and `prefers-reduced-motion` turns all of it off.

## What depends on this, what NEXUS noticed, and the family handbook

**Atlas: "what depends on this?"** (the panel and the ripple described here were replaced in Phase 7, below; the idea lives on in the card's *N things depend on it* and in *Simulate losing this*.) Click a record and a small panel floats beside the map. It says how many other records are tied to it, how many directly and how many through those, an impact level, and what kinds they are. On the canvas a ring spreads out from the record: the records one step away light up first, the ones two steps away follow, everything else dims, and only the nearest labels are drawn so they do not pile up. The person node is never counted as a stepping stone, because everything links to them. `?focus=<id>` opens the graph on a given record, which is what the dashboard cards use. The ring is drawn on the same canvas as before (no extra elements), the layout is settled before it is shown, and the animation loop stops as soon as nothing is moving.

**Dashboard: "What NEXUS noticed".** One to three plain observations, most useful first, each linking to the page where you can act on it. They come from `NX.engine.insights()` in `engine.js`, which is pure and tested:

- a record that runs out within 90 days and has other records tied to it (a warning inside 45 days);
- one account or device that ten or more records depend on;
- records that stay hidden from every trusted role in an emergency;
- three or more renewals within 45 days of each other;
- if none of those apply, one calm line instead.

Day counts use the same whole-day rule as the rest of the app, so the card never disagrees with the calendar.

**Emergency page: family handbook.** "Preview and print" opens a two-page sheet for the people you trust: who to call and in what order, the emergency card details (blood group, allergies, cover), where each kind of record is, which accounts and devices matter most and how many records depend on each, and what is due in the next four months. It lists **names and places only**: no passwords, no document numbers, no file contents, and phone numbers appear as masked on file. "Print or save as PDF" builds a clean copy in the page itself and hides everything else for printing, so the browser's own print dialog gives a tidy A4 PDF. Nothing is sent anywhere and nothing is logged.

**Simulator preview.** Choosing a scenario now shows what it would touch (counts by kind, and the first three things you would do) before anything is run. Looking at it records nothing; pressing *Run simulation* still plays the steps and saves one drill to your activity.

**Admin overview in demo mode.** A fresh demo database is given a day of sample traffic so the chart is not a flat line. It is sample data, only added when the past day is empty, never into the future, and real counts are added on top. The median answer time still shows a dash until questions have actually been asked.

## Share links, check-ins and the calendar

**Share links** (Trust → Share links). Pick documents, an expiry (1 hour to 30 days), an optional passcode and open limit, and whether the receiver may
download. The link is `/s/<long random token>`. NEXUS stores only a hash of it, never the passcode, and the receiver's reading session lasts 30 minutes.
Turning a link off cuts off someone who is reading right now. Receivers see pages as pictures, with the document number still masked. Every open, wrong
passcode and download is in the link's activity and in your audit log, with the visitor's address shortened.

**Check-in switch** (Dashboard). You choose how often (1 to 90 days) and how long to wait after that (1 to 14 days). Past the date you get a reminder; after
the wait, family and emergency contacts are notified (in the app, and by email when they have a real address) and see a banner on their page. Automatic
emergency access is **off** unless you turn it on, and then it waits two more days. Signing in can count as a check-in (your choice). A background job checks every 30 minutes;
the dashboard and contact pages work out the stage themselves, so they are never stale. Demo addresses (`@nexus.demo`) are never emailed.

**Calendar** (Readiness → Calendar). Deadlines come from the expiry dates found in your documents. `.ics` files carry a reminder 30, 7 and 1 days before each
date. They are a snapshot: if a date changes in NEXUS, download the file again. The check-in date is included as a one-off event.

PDF page images need Poppler (`pdftoppm`, `pdfinfo`). Without it a PDF opens in the browser's own viewer instead. Images and text files never need it.

## Emergency approval, live updates and presenter mode

**Emergency approval** (Readiness → Emergency mode → "Who can open an emergency"). When it is on, a family or emergency contact cannot declare an emergency
directly. They press "Request emergency access", say what happened and confirm they could not reach you. NEXUS then sends a six-digit code to their email
(valid 10 minutes, five tries, three sends; only a hash is stored). Once they enter it you are told at once: in the app, with a bar on every page, and by email.
You then have 1, 6, 12, 24, 48 or 72 hours to approve or deny. If you say nothing, it opens when the wait ends. You can also ask one or two other family or
emergency contacts to agree first; the emergency opens when the wait is over and enough of them have agreed. Every step is in your audit log, and the emergency
says who opened it and how ("approved by Ananya", "after the 24 hours wait"). A contact can withdraw a request. Contacts who do not use this still see the old
"declare" button: approval is **off** for existing and new accounts until the owner turns it on, and **on** for the demo owner.

The code goes only to the contact's email. The one exception is demo mode (`@nexus.demo` addresses, or a development server with no mail set up), where it is
shown on screen so a demo can run without email. With real email configured and a real address it is never shown or returned by the server.

**Live updates.** The server holds one event stream per signed-in person. New requests, decisions, check-in stage changes, emergencies and notifications reach
the owner, the requester and the approving contacts without a refresh. The "Live" pill in the top bar turns amber ("Reconnecting") if the connection drops,
and everything is refreshed when it returns. Screens refresh at most a few times a second, and the countdowns run from one timer that exists only while a countdown is on the page.

**Presenter mode** (demo accounts only). It is off on a normal run: no button, no panel. Switch it on by adding `?presenter=1` to any page address (for example `/app/dashboard.html?presenter=1`) or by pressing Ctrl+Shift+P; switch it off with `?presenter=0` or the same keys. The choice is remembered in that browser. When it is on, the button sits in the top bar, and its code is not even downloaded until you open it. It lists a short story for the role you
signed in as, with a button for each step. For the owner, "Skip ahead" (+6 hours to +17 days) moves the stored last check-in and any open request back by that much,
so you can show the reminder, the family alert and a request opening by silence in a minute. The real clock is never touched, every skip is written to the audit
log as "Presenter skipped ahead", and the server refuses these calls for any real account. "Reset the demo" restores the sample workspace.
To show both sides at once, open a private window and sign in as Karthik (family contact) next to Ananya (owner).

**Motion** (`public/assets/js/motion.js`, a few rules in `pages.css`). One short entrance when a page opens: the header, then the first cards in reading order, at most 18 blocks. Hover lift and
press feedback on cards and buttons (mouse only), number tiles that count up, a checklist that builds itself when an emergency is declared while you are looking, and a small burst when the
score ring crosses 70, 90 or 100. Rules it follows: only `transform` and `opacity` move; each block animates once per page load, so pages that redraw on live updates never replay it; the
score only animates from the value it last showed; nothing can stay hidden (every entrance has a timeout and clears its own class); and `prefers-reduced-motion` turns all of it off.

**Audit tamper test** (Audit log). Open any entry and choose "Edit this entry in the database": that one entry is changed directly in the database, the way an
attacker would. The page shows what it said and what it says now, and verification points at that exact entry and marks everything after it as unverifiable.
"Restore original" puts it back. This only works when `ALLOW_TAMPER_DEMO` is on (the default in development, off in production).

## Trusted contacts and sealed letters

**Trusted contacts** (Trust → Trusted contacts). The page opens on a picture of your circle and how ready it is, a ranked list, and a panel for the person you pick.
Per person: what they can see now and in an emergency (the exact filtered view, "See it as them"), a **private note** only you can read (where the spare key is, the best time
to call; at most 300 characters), the **call order** (the first is the first to try; the Emergency page lists people in this order), **how long they keep access**, a **test alert**,
and an **activity** feed drawn from your own audit log.

- *End date.* "No end date", 30 days, 90 days, 6 months, 1 year, or a day you pick (between an hour and five years from now). When the day passes the person's status becomes
  *expired*: every rule on the server already looks for *active*, so they see nothing, cannot open files, declare an emergency or ask for more, and are not sent alerts. They are
  not deleted. "Restore access" (or any later end date) brings them back exactly as before. The status changes the next time anyone reads the data, and a background job also does it every 30 seconds, so nothing depends on a timer having fired.
- *Test alert.* Sends a clearly labelled "this is only a test" message to the person's NEXUS account and, for real addresses, by email, and remembers when. At most three an hour
  per person. Demo addresses are never emailed.
- *Call order.* Must list every contact exactly once. Anything else is refused and nothing changes.

**Sealed letters** (Trust → Sealed letters). Write to one of your contacts, then choose when it opens:

| Rule | It opens |
| --- | --- |
| An emergency | when an emergency is opened for you, by anyone or by a rule (including the check-in) |
| A missed check-in | when you miss a check-in and your contacts are alerted |
| A date | on a day you pick, whether or not anyone is looking (a background job and every read check it) |
| My say | only when you press "Release now" |

A letter can be up to 5,000 characters; one person can hold eight; you can keep forty. While sealed it can be edited, re-addressed or deleted. **Once released it can never be
changed or sealed again**; you can still delete it until it is opened. Only the person it is addressed to can open it, and only while their access is *active* (a removed or expired
contact gets nothing). "See it as them" shows the seal and the paper to you alone: nothing is logged and the letter stays sealed. When they open it, you are told, live, and
the audit log records it. **Titles and words are never written to the audit log or to notifications.** Your data download includes your own letters, readable.

How it is protected, and where it stops: the words are encrypted with AES-256-GCM, with a fresh key for every letter derived from the server's secret and bound to the owner and the
letter. A copied database, a letter pasted onto another letter or moved to another account, or one changed byte, will not open. **The key lives on the server, so this is
encryption at rest, not end-to-end encryption**: someone who controls the running server and its `.env` secret could read letters. The *title* is stored as plain text so lists can be shown. If you
want letters nobody at the server can read, they would need to be encrypted in the browser with a passphrase that only you and the reader know. That is a larger change and is not done here.

If emergency approval is off, any family or emergency contact can open an emergency alone, and that would open your emergency letters. The writing screen warns about this
and points to the setting. The demo owner starts with four letters (two for an emergency, one for a missed check-in, one for a date); "Reset the demo" puts them back. Skip 17 days in presenter mode and the check-in letter opens.

**Moving between pages.** Pages used to show a blank frame or a wave of animation on every click. Now: the first request the page needs (`/api/bootstrap`) starts from the
tiny `theme-init.js` in the page head instead of waiting for the other scripts; the scripts the page needs are preloaded in the HTML; the loading skeleton only appears if
something takes longer than about 0.4 seconds; the entrance animation and count-up numbers play on the first app page of a visit only, so later pages just appear; and a tab
left in the background lets go of its live connection after 20 seconds and reconnects (and refreshes) when you return, so several tabs cannot use up the browser's six
connections per site. In headless Chromium with the CPU slowed 4 times and 30 ms of network delay, signed-in pages were ready about 0.2 to 0.35 seconds after the request.
How it feels in your own browser, on your own machine and network, is not measured.

## The shell: sidebar, tabs, top bar and theme

The look was redesigned in phases. This is phase 2, the frame every signed-in page sits in, brought to the v3 prototype's numbers and motion in phase 4 (last bullets). Phase 3 (below) restyled the pages inside it.

- **Seven sidebar entries** for an owner, in two groups: *Your records* (Dashboard, Vault, Atlas, Calendar) and *Be ready* (Emergency Hub, My Circle, Sealed letters), with Settings and the collapse button underneath. Three entries stand for a small family of pages, shown as **tabs** above the page: Emergency Hub (Emergency mode, Scenario simulator), My Circle (People, Sharing rules, Share links, and Shared with me when something has been shared with you) and Settings (Profile, Security, Notifications, Privacy and data, Appearance, and Audit log for owners, all in one row; the first five switch in place without loading a page). Atlas has no tab bar of its own; Ask NEXUS is reached from the search box (Ctrl K) and its address still works. Every page keeps its own address, so every old link and bookmark still works; the one page that was removed, Timeline, redirects to the Dashboard's score history (`dashboard.html?history=1`). The command palette (Ctrl K) still lists every page. Contacts and administrators keep their own short lists.
- **Collapsing the sidebar** (the small button beside the logo, wide screens only; it appears when the pointer is over the sidebar or it has keyboard focus, so at rest the sidebar is just the video's) shrinks it to a 76 px column of icons. The choice is remembered in this browser (`nx.side`) and applied by `theme-init.js` before the first paint, so a page never opens wide and then jumps narrow. The page area takes the new width in one step (nothing is animated), and the graph re-measures itself. Each icon shows its name on hover and is still read out by its name. On a phone the sidebar is the same slide-in menu as before.
- **Top bar**, slim: search (Ctrl K or `/`), a check-in pill (*Checked in · 14 days left*, amber when it is close, red when missed, grey when check-ins are off; it comes with the first data the page loads and updates when the switch changes), the bell, and the profile menu. The theme switch moved into the profile menu, with the role switcher and Sign out. The "Live" pill now only appears, as *Reconnecting*, while live updates are paused. The Presenter button (demo accounts, once switched on) sits in the top bar as before.
- **Theme.** Near-black is the new default; the light theme is kept and restyled (a warm off-white with the same ink). Someone who chose light before keeps it. The palette lives in `public/assets/css/base.css` (colours, one colour per kind of record, the sidebar widths).
- **Font.** Inter now ships with the app in `public/assets/fonts` (Latin subsets, WOFF, about 25 KB a file; licence in the same folder), so no page asks Google Fonts for anything and the content-security policy no longer allows those hosts. The two weights nearly every page uses are preloaded.
- **Page to page.** The sidebar, tabs and top bar of a page are saved in the tab (`sessionStorage`, `nx.shell`) by the page before it, and `shell-early.js` draws that copy as the first thing in the next page's body, so they are on screen at the first paint instead of after the scripts arrive. `shell.js` then replaces the copy with the real shell in one step. The copy is ignored if it was saved for another role, and dropped on public pages and on sign-out. Only the page area fades in (opacity, 160 ms; none with reduced motion).
- **Phase 4: the v3 shell, to the pixel and to the curve.** Sidebar 248 px, top bar 68 px, search pill 380 × 40, 36 px entries, 40 px round controls, the profile chip with name and role at the right, the ring-and-dot mark (white on dark, black on light; the favicon follows). Tokens and easing curves were taken from the prototype's own source (kept outside the project in `nexus-prototype-v3/`), including `smoothstep` as `cubic-bezier(1/3, 0, 2/3, 1)`. Four moving parts: **(1)** one highlight slides between sidebar entries over 0.4 s (`NXHL` in `shell-early.js`, started by the early copy and handed to the real sidebar on the same animation clock, so there is no jump); **(2)** the tabs of a family sit in the page heading as one pill that slides to the current tab over 0.45 s while the labels swap colour half way, and a tab switch inside a family keeps the heading still and only raises what is under it; **(3)** the check-in pill becomes a one-tap button when a check-in is due or within two days (*Check in · due in 2 days*), reads *Checking in…* for 0.55 s, then *Checked in · 7 days left* with a ring that spreads and fades over 1.1 s (`POST /api/checkin`, then `nx:checkin`); **(4)** the sidebar score counts to its new value over 0.9 s, and a chip such as *+6 Nominee added* rises for 3 s beside it (`NX.scoreWhy`, called by the upload flow). The top bar gets its hairline and blur only after the page has scrolled under it. Only `transform` and `opacity` move.
- **Checking the build against the video.** `tools/vdiff/` pulls the video frame for every page (`keyframes.json`), captures the real app at the same size in the same state (`node tools/vdiff/run.js`, throwaway data, never `data/nexus.db`) and scores them (`python3 tools/vdiff/diff.py`): block layout, edge agreement within 3 px, plain pixels, for the whole frame and for the sidebar, top bar and page area, with a side-by-side sheet and a heat map per page. `node tools/vdiff/motion.js` signs in, clicks through real pages, records the highlight and the pill on every animation frame and compares them with the prototype's curves. It needs Playwright with Chromium and `ffmpeg`, like the browser test; nothing in the app depends on it.

## Phase 3: the rebuilt pages

The frame above stayed as it was. Inside it, the pages were rebuilt to the layouts in the v3 prototype video, not only repainted. A first pass that only repainted the old layouts was rejected, so here is what changed in structure and what was removed.

- **Look.** One warm amber (`--warm`) says "this matters now" (a deadline that is soon, an emergency, a waiting invitation). Everything else is near-black, hairline borders and grey type. Primary buttons are a bone-coloured pill (`--btn-main`, softened from pure white; outlined "ghost" buttons are used for everything secondary). Status pills are small outlined chips, not filled colours. Red is kept only for things that are broken or destructive (a tampered audit row, an overdue bar, Remove). Notes and info banners are neutral boxes, not blue or green. Avatars are plain initials on a grey disc.
- **Dashboard.** Two columns. On the left: the continuity score with its 90-day history one tap away (*View history* opens the chart in the same card; this replaces the Timeline page), Nominee coverage, next best actions and the check-in switch when it applies. On the right: what is coming up, your circle, and recent activity. The loud blue sample-data banner is now one quiet line under the greeting (*Includes sample records. Remove*), shown only while sample records exist. **Removed:** the row of stat tiles, the "What NEXUS noticed" cards, the category list, the graph preview card and the vault-by-category block.
- **Nominee coverage** is its own card on the dashboard. It lists the records that can name a nominee: insurance papers, and accounts whose name or detail says bank, savings, deposit, fund, investment, pension, provident, demat or insurance (`E.canHaveNominee` in `engine.js`). Records with no nominee come first, three are shown and *Show all* opens the rest. *Add nominee* or *Change* opens a short list of your trusted contacts plus *No nominee*. **It records who you have named. It does not give that person any access, and it does not change the 0–100 score or its formula** (a test checks that). It is stored as a `nominee` link in your graph (no new table, no schema change) by `PUT /api/nodes/:id/nominee`, which only the owner can call, only on a record that can have a nominee, and only with one of that owner's own non-removed contacts. Each change goes in the audit log as *Nominee chosen: …* or *Nominee removed: …*. The demo already names Meera on the health policy, so the card opens at 1 of 5.
- **Vault.** Dark `#121212` cards in a three-column grid. Each card has a 2 px accent line and a dot in the colour of its kind, the title and one line of key facts, an expiry bar (grey, amber when soon, red only when overdue) and small initials for the contacts who can see it. The big document thumbnails and coloured header fills are gone. A list view is one switch away; the choice is remembered in this browser (`nx.vaultView`). Both open the same viewer.
- **Atlas** (the page was called *Knowledge graph*). Discs with a soft halo in the colour of their kind, the owner in the middle in amber, names only on the owner, the contacts and the busiest hubs, and only where they do not print over another record or name. Filter pills (All, Documents, Accounts, Assets, People, Deadlines) sit in the page header. The layout follows the canvas: it is stretched to the shape of the canvas the first time that shape is known, so a wide screen is filled sideways, and the fit leaves the legend and tools along the bottom clear. Nothing is selected on arrival; click a record and a small inspector floats beside the map. The physics (`public/assets/js/graph.js`): nodes repel each other, links are springs sized by how connected their ends are, a soft wall keeps nodes and names apart, the layout is worked out before the first paint and then the map stops (no CPU while you look), dragging has a little weight, physics runs on a fixed 60 Hz clock, and with **reduced motion** nothing eases. (`canvas.__graph` exposes the map to tests and the console.)
- **My Circle** (page title; address `contacts.html`). One table: *Person, Access, Last active, Ends, Private note* and one action per row (*Send test alert*, *Resend invite*, *Restore access*, or how long ago they were reached). Rows are in call order. Under the table, the person you picked: a tab bar (*Activity, Access, Letters, Manage*), with their activity and a test-alert box side by side by default. *Access* is the role, when-it-applies switch, what the role can see and the access window; *Manage* is the private note, the call order, resend and remove. **Removed:** the "Your circle" diagram, the Readiness box and its checklist (two people who can open an emergency, nobody tested lately, no doctor, and so on), the filter chips and the stat tiles. Their cues are now in the table itself: an amber *Ends in 14 days*, an amber *Invited 17 days ago*, a *Send test alert* button where nobody has been tested.
- **Sealed letters.** A list of letters on the left (icon, title, *For Karthik Rao · Opens when an emergency is opened*, a *Sealed*, *Waiting* or *Opened* pill) and the one you picked on the right: who it is for, the four "opens when" choices with the active one marked, the words, and the actions (*Edit letter*, *See it as Karthik*, *Release now*, *Delete*). Writing or editing still opens the compose dialog. **Removed:** the hero card with the envelope and red wax seal, the three steps and the stat chips. The seal that breaks when a letter is opened (in the preview and for the person it is for) is now a bone disc, not red wax.
- **Emergency Hub, Share links and Sharing rules** were restyled with the tones above and not re-composed (Calendar, Settings and the Audit log were re-composed in phase 5, below): the Sharing rules table shows Full, Summary and Hidden as monochrome chips instead of green and amber; the Emergency Hub's reds are amber. Their layouts are the pre-v3 ones.
- **Settings** was one row of tabs in this phase; phase 5 replaced it with two tabs (below).
- **Timeline** is gone as a page. The score history lives on the Dashboard; `/app/timeline.html` redirects to `dashboard.html?history=1`.

## Phase 5: Dashboard, Calendar, Settings and the Audit log

These four pages were re-composed from the v3 prototype's frames (scores from `tools/vdiff/`, below).

- **Dashboard.** Two columns: the score card (ring, one-line story, a drawn sparkline, *View history*), Nominee coverage and next best actions on the left; Coming up, My Circle and Recent activity on the right. *View history* opens the history inside the score card (the card grows, the line draws, dots and the three latest moments follow in stages; `?history=1` opens it). Nominee coverage shows two records and *Show all n*; *Add nominee* / *Change* opens a small menu of your trusted contacts at the button (arrow keys, Enter, Escape), and one tap saves. Naming a nominee still does not change the 0-100 score.
- **Calendar.** A month grid on the left (760 px) and *Coming up* on the right (306 px). Click or use the arrow keys, PageUp/PageDown and Home/End on the grid; the month slides when you change it. *Add to calendar* is one menu (Google, Apple, Outlook, All deadlines); every choice downloads the same `.ics` with its reminders, and the notice says what to do with it in that app. *Past activity* adds things already done to the grid.
- **Settings.** Two tabs under one heading: **General** (check-in switch with how often / wait after a reminder / open emergency access, sign-in, reminders, then the rest: profile, password and devices, notifications, privacy and data, appearance, each with its title and sentence on the left and its rows on the right) and **Security and audit** (the log). A link such as `settings.html#privacy` scrolls to that section. Contacts and administrators get no tab bar.
- **Audit log.** Seven columns on a desktop and short two-line entries on a phone; *Verify chain* runs the SHA-256 check in your browser while a band passes down the rows, each one gaining its mark, and ends in one line (*Chain intact* or *Verification stopped at entry n*, with what changed). Demo configuration only: *Edit one entry* changes a row directly in the database and *Restore original* undoes it.
- **A reusable menu**, `NX.menu(anchor, items)`, is new in `core.js`: opens at its button, flips if there is no room, closes on Escape or an outside click and returns focus.
- **Deliberately different from the video, for function:** a *Past activity* chip on Calendar; Settings keeps the sections the video does not show (profile, password and devices, notifications, privacy and data, appearance), an extra switch and a *Turn off check-ins* link under the check-in sentence; the Audit log has *Show older entries*, *Search* and *Export CSV* under the table; the score formula is unchanged by Nominee coverage; automatic deadline pop-ups at sign-in are not shown (the bell still lists them).

## Phase 6: the Vault, the document drawer and the upload review

These were re-composed from the v3 prototype's frames (Vault at 4.0 s to 12.3 s of the video and the upload at 1:55 to 2:15).

- **Vault.** Cards in a 3-column grid (a list view with a switch on the right; your choice is remembered): title, three key facts, a coloured kind accent and a thin expiry bar. Hover a card (or tab into it) for three round buttons: *Open*, *Share with a link*, *Show in Atlas*. They are not shown on touch screens. Category chips filter; there is no sort menu or search box on this page (⌘K / Ctrl K searches everything).
- **Document drawer.** Opening a record slides a 560 px drawer in from the right (80 px with the prototype's easing, 0.6 s; the page behind dims). Under the header: a toolbar (zoom out/in, *Page n of m*, *Search in text*, print, and a ⋯ menu with *Read as text* and Download), the real pages in a 410 px panel, and three facts (*Expires* or *Renews* with the days left, *Who can open it*, *Deadline*). *All details* holds the rest of the record and its actions. Keys: `+`, `-`, `0` zoom, `←`/`→` pages, `Home`/`End`; `Esc` first clears the search box, then closes. On a phone the drawer is full width.
- **Search inside a document.** Typing draws an amber box around every matching word on the page itself, steps in one zoom level to the first, and `Enter` / `Shift+Enter` go to the next / previous (*1 of 4*). Clearing the box returns to the earlier zoom. The server finds the word positions: from the sample pages, from the text layer of a PDF (`pdftotext -bbox`), or by reading an image (or a PDF with no text layer) with Tesseract, so it works on scans. Without those tools it falls back to searching the text view. `GET /api/docs/:id/find?q=` (and the same under a share link) returns `{ hits: [{ p, x, y, w, h }] }` as fractions of the page, or `{ boxes: false }`.
- **Upload review.** *Upload* opens a card with a drop area. Dropping or choosing a file starts **Scan**: the paper is read (text layer, OCR for scans and photos) and classified, and the card says the file is *held encrypted until you approve* (it is deleted if you cancel or leave it for an hour). It then grows to 1000 × 640 for **Review & edit**: the page on the left with a box around the reference number and the dates that were read (amber where NEXUS is unsure), and on the right a *Title*, *Category* (with how sure it is, or *Your choice*), *Reference* (shown masked), *Valid until* (a month picker with the dates found in the document as hints) and, if you have trusted people, a *Nominee*. **Approve** files it: the card says *Approved. Encrypted and saved to your vault.*, closes, the cards slide to make room, the new one carries a *New* mark, and a notice says what the score did (*Passport saved. Score 84 to 88.*). *Cancel* or `Esc` deletes the held copy at once (closing the tab leaves it to the one-hour clean-up). Several files are reviewed one after another (*File 1 of 3*). A file that is already in the Vault is refused in the card with a link to the existing record.
- **How the review is kept honest.** `POST /api/docs/analyse` reads the file and stores it **encrypted** like any other document, under an id starting `p_`, in the `docs` table plus a row in the new `pending` table (name, size, what was read and how, when it expires). It is not in your graph, score, calendar or search, no other role can see it, an owner can hold at most six (the oldest is dropped), and anything not approved within an hour is deleted by the server's housekeeping. `GET /api/docs/pending/:id/preview` and `/page/:n` draw it; `DELETE /api/docs/pending/:id` discards it; `POST /api/docs/pending/:id/approve` with `{ label, cat, expires, number, nominee? }` validates every field, files it (the classification becomes *Filed by you* if you changed the category), links it, writes the audit entries (`document.upload`, `document.classify`, `graph.link`, `score.recompute`, and `nominee.set` when you chose a nominee) and returns the same snapshot as a normal upload. `POST /api/docs` (a one-step upload) still works, for scripts and the dashboard's *Add*.
- **Reusable pieces.** `NX.viewer.open({...})` (the drawer; also used for shared links and documents shared with you), `NX.review.open({ files, onDone })` (the upload card), `NX.datePick(anchor, { value, hints, onPick })` (the date picker), and `NX.modalHost()` (menus and pickers must be added inside an open dialog, because a modal dialog sits above everything else on the page; `NX.menu` does this for you).
- **Deliberately different from the video, for function:** the toolbar has a ⋯ menu where the video shows a single icon, so *Read as text* and Download have a home; search and the OCR boxes are drawn around words, not around whole field blocks; the upload card has no corner X on a desktop, as in the video (`Esc`, a click outside, or *Cancel* in the review close it; a phone keeps the X because it has no outside to click); the *OCR* tag on Title appears only when AI classified the document, and the one on Category only when the category came from the text, not the file name; the page on the left of the review is the real uploaded page (a landscape photo stays landscape) rather than the prototype's tall designed page; the first search hit zooms one step; *Link* on a card goes to *Share links* without pre-selecting the document; *Samples included.* is not in the Vault heading; and the dashboard's *Add* for a missing score item still uses the one-step card.

## Phase 7: the Atlas card and camera, "Simulate losing this", and Search or ask anything

Re-composed from the v3 prototype's Atlas (2:31 to 3:05 of the video) and its Ctrl K layer.

- **Camera.** Choosing a record flies the view in on it and the records tied to it (about 0.95 s, the prototype's slow-quick-slow ease, zooming about the spot it is heading for so it never swoops across the map). The framed records sit in the part of the map the card does not cover. Everything else dims to 14%, the links to the chosen record turn the record's colour, and three small lights run out along each link. Nodes grow more slowly than the map does (zoom 1.9 gives a node about 1.5 times the size, not 1.9), names fade in as you zoom, and clicking empty space flies back out to the whole map. Wheel, drag and the zoom buttons take over from a flight at once. With reduced motion every move is a cut and the lights are still dots. Nodes drift a few pixels while the map is on screen (not when the tab is hidden, the map is off screen, or motion is reduced); one frame costs about 1 ms to draw.
- **The card.** 330 px, top right of the map: a coloured dot and what it is (*Insurance, document*; *Device, 5 things depend on it*), the name, and what is tied to it, one row each with the way it is tied in a few words (*Nominee*, *Login*, *Photos, files*, a date with how far off it is). People first for a document, what depends on it first for a device or account. Click a row to fly to it. Five rows show; the rest are behind *n more*. One main button (*Open in vault* for a document, *Simulate losing this* for anything else). A **Details** link opens the number, expiry and who can see it day to day; the ⋯ menu has *Ask NEXUS about this* and *Remove from Atlas*.
- **Simulate losing this.** Pick any record, device, account, person or date and press the button. `E.simulateLoss(ctx, ids)` in `engine.js` (pure, shared by the browser and the tests) walks the real graph two steps out, never through you (everything links to you), and writes: what is reached (counts by kind), risks (an account that can reset another, a renewal inside 60 days, a nominee, a person in your emergency circle), and a plan in the same four phases as the scenario drills (Secure, Replace, Notify, Update), each step with why, how long, and the records it touches, with the ones that cannot wait marked *Now*. On the map the lost record glows in the alert colour with a ring that keeps going out, what it touches directly lights up red and what those touch in turn amber, with the wave spreading over about 1.6 s and lights running along the links. Clicking a step picks out the records it touches. It reads the graph and writes nothing: no audit entry, no drill, no score change. It takes a list of ids, so Phase 8's custom scenario builder uses the same function.
- **Search or ask anything.** The top-bar search and `Ctrl K` / `⌘K` (or `/`) open one overlay (760 px, blurred backdrop). Nothing typed: your actions and pages, your last two questions and a few suggestions. A word that names a page or action puts it first; a question (a `?`, a question word, or four words or more) puts *Ask NEXUS* first. `Enter` on a question shows *Searching your records…* and then the answer set large, the records it came from as chips, *Built from n of your records. Every source is checked against your graph before it is shown.* (or *Written with AI from…* when the AI layer wrote it), and *Related records* with kind and date. The answer is the server's, filtered by role and written to the audit trail like any other. **As you** (bottom right of the answer) re-asks as Family, Doctor, Representative or Emergency only, to show what each would see. Choosing a record in an answer opens it on the Atlas without leaving the page. It loads in the background the first time a page is idle, so the first press does not wait.
- **Answers that say just what was asked.** *When does my health insurance renew, and who is the nominee?* now answers *Your health insurance policy renews on 5 Jan 2027, in 33 days. The nominee is Meera Rao.* citing the policy, its renewal date and the nominee, and nothing else. It does this for renewal and expiry dates and for nominees (`focused()` in `engine.js`); any other question still gets the description of the record it found.
- **Find anything retired.** The page is gone. `search.html` stays only as a redirect to `graph.html?ask=…`, which opens the overlay and asks; `?ask=` works on any app page.
- **Deliberately different from the video, for function:** the overlay grows and shrinks with what is in it (the prototype keeps one fixed height); its empty state is useful (actions, pages, earlier questions) where the prototype's is blank; sources read *Health insurance policy, document* because the app does not know which page a fact was on; the Atlas keeps its tools (find, show every name, zoom, fit, pause, add item) in a strip under the map with the legend, where the prototype has none; and the card has a close button and a ⋯ menu for the things the video does not show.

## Phase 8: the Emergency Hub (Declare, Scenario drills, Emergency card) and Locate

Re-composed from the v3 prototype's Emergency pages. *Emergency* is now one hub with four tabs: **Declare emergency**, **Scenario drills**, **Emergency card** and **Locate**.

- **Declare emergency.** Six ways to declare: the five scenarios (Lost phone, Stolen laptop, Missing documents, Travel emergency, Medical crisis) and **Custom emergency**. A custom one asks for a reason, which kinds of records may open (the twelve kinds in your sharing rules: identity, financial, medical, legal, insurance, purchases, travel documents, assets, accounts, contacts, deadlines, events), who is told, and whether sealed letters are released (off, with a tick to turn it on). It never unlocks more than each person's role already allows; `E.scopedPolicy` and `E.whatOpens` in `engine.js` work that out for the page and for the server. Declaring asks for one confirmation, then the banner, the live checklist (it builds itself once when the emergency opens and never replays on a redraw or reload), who can see more now and the offline packet appear. The approval card is flat: each request shows its code state, the time left (*You have 04:12 to answer. Silence opens it.*), who still has to agree, and Approve or Deny; a small section below says whether approval is on and who may ask.
- **Control while it is open.** *Resolve emergency* appears once every critical step is ticked; *Stand down* is always there. Either one takes back everything the emergency widened (contacts' wider view, a Crisis Link made during it) and writes one sealed audit entry. Family and emergency contacts are told in call order, **30 minutes per person** (`E.ESC_WAIT_MIN`, `E.callOrder`, `E.escalation`), and the page says who is next and when; in the demo a *Skip ahead 30 min* button moves it on. **Crisis Link** is one tap: a view-only link to the emergency card with a six-digit passcode, shown once beside the link, off for good when the emergency ends.
- **If you go quiet.** The check-in switch drawn as a timeline from your own settings and call order (`E.switchPlan`, the same rules the server follows). *Preview missed check-in* walks through it step by step on the page and sends nothing, writes nothing and changes nothing.
- **Locate (owner side), the fourth tab.** Off until you turn it on in the Locate tab or in Settings. NEXUS then saves a place only when you check in, declare an emergency or tap *Update location*; nothing runs in the background. The browser's own location is used, with a city picker (a bundled list of about 270 cities, `NX.places`) or typed coordinates when it will not say. A place is kept to about 1 km (two decimals) unless you switch on *Exact places* (four decimals). The last 10 are kept. The tab is a stage and its facts: the dotted globe (`NX.globe`) large on the left, turned to the last place (a slow spin while there is none), and on the right *Last located*, the place, how long ago and why it was saved, the coordinates, *Update location*, *Open in Maps* (which sends the coordinates to Google, and says so), the rolling trail of earlier places with how each was saved, and a privacy and precision block (on or off, About 1 km or Exact, who can see it, when a place is saved, how many are kept). On the Declare page, idle and active, the right column carries only a small status card, *Last located: Bengaluru, India · just now*, with an *Open Locate* button (*Set up Locate* while it is off). Turning it off or *Clear* in Settings removes the trail. Only family and emergency contacts may see the last place, only while your emergency is open; a doctor or representative never does, and in day mode nobody does. The server decides (`GET /api/shared/:ownerId/location`), and every panel open is audit-logged and lands in your Activity. The server now sends `Permissions-Policy: geolocation=(self)` (it was `()`), so only NEXUS's own pages can ask for a place.
- **Scenario drills.** A list of the five scenarios with the big numbers (*5 things depend on one phone*, critical gaps, steps, minutes), what depends on it as chips, findings with severity, and the steps in order, each with its why, how long it takes and the records it touches. Switches change the findings (for example *Disk not encrypted* adds a critical gap and the number turns amber). Ticking a step is yours alone: **only *Mark drill complete* writes a line to the audit trail**, and looking at a drill never does. *Run all five* walks every scenario and gives one total; *Record all five* writes one more line. **Custom scenario** lets you pick any records, devices or accounts and traces them with `E.simulateLoss`; **Save as drill** keeps it (up to 20, `/api/drills`), and the Atlas card's *Simulate losing this* has the same *Save as drill*. A saved drill is practice only: the server refuses to declare one.
- **Emergency card.** The wallet-size card (dark in both themes, a QR only while a Crisis Link is on), what it opens and how many opens are left, **Edit** (name, date of birth, blood group, allergies, medicines, phone, a note; kept in your profile preferences), **Download card** (PNG, `nexus-emergency-card.png`), **Save lock-screen image** (1170 × 2532 PNG) and **Print** (a clean copy in the page, black on white). The public page a QR opens (`s.html`) asks for the six-digit passcode, then shows the card with *Call first* buttons; the cover is named but no policy number is shown.
- **Reusable pieces.** `crisis-ui.js` (the Crisis Link dialog, shared by the Hub and the card), `hub-loc.js` (the Locate tab and the small status card), `locate.html` and `pages/locate.js` (the tab), `hub-switch.js` (the timeline and preview), `pages/card.js`, and the rewritten `pages/simulator.js`.
- **Deliberately different from the video, for function:** the video tells every contact within about two minutes, the app waits 30 minutes per contact in call order (other roles, such as a doctor or representative, are told at once, and the demo can skip ahead); *Stand down* is a recorded outcome of its own; no scenario is chosen until you pick one, so *Declare* stays off until then; a drill is *marked complete* by you rather than run as a pipeline; steps carry a *Critical* tag, a time and an expandable why, and a drill can show one more finding than the video's; the card has *Edit* and *Family handbook* rows besides the video's three; the approval card keeps *Deny* beside *Approve*; the Crisis Link lasts 24 hours and 5 opens by default (the video shows 2 of 2); downloads are PNG, not PDF; the card stays dark in the light theme. Names, counts and some wording (a relation, a score, days left) still follow the app's own data until Phase 12.

## Phase 9: My Circle (Access matrix, Share links, People) and Sealed letters

Re-composed from the v3 prototype. *My Circle* is one hub with three tabs, **People**, **Access matrix** and **Share links** (a fourth, *Shared with me*, appears only when something has been shared with you). *Sealed letters* has its own sidebar item.

- **Access matrix** (`policies.html`, `pages/policies.js`). One row per role, with the people who hold it, and seven kinds across (identity, financial, medical, legal, insurance, purchases, travel). Each circle is *hidden*, a *small dot* (summary only) or a *full dot* (everything); click one to change it, with *Day to day* and *In an emergency* switched in the legend row. Click a role's name, or *Preview as Dr. Iyer*, to see on the right exactly what its first holder would see (*2 shown, 5 hidden*), with a note when that role also sees something outside the seven. **More tools** keeps what the video leaves out and the app still needs: the other five kinds (accounts, contacts, deadlines, events, assets), *Test a rule* (who sees this record, and why), what an emergency changes compared with a normal day, and *Reset to defaults*.
- **Share links** (`links.html`, `pages/links.js`). Make a link on the left, see it on the right. Pick up to 12 records (search, scroll), choose *1 hour, 24 hours, 7 days*, an optional **passcode** (shown once, with *Copy*, and never again) and an **open limit** (default 3); *More options* adds 30 days, no expiry, a label, a note and whether the page may be downloaded. The result is the link with *Copy*, a QR, a *Live* pill with its plain facts (*Expires in 24 hours. No passcode. 3 opens allowed.*), *Print emergency card*, **Who opened it** (the latest four openings, each with its time and the browser it came from, and a notification the moment one happens) and a *Link is on* switch that turns it off. **All links** appears once there are two or more. The *Emergency card* row shares the card with your trusted contacts' names and numbers; a Crisis Link made in an emergency appears in the same list.
- **People** (`contacts.html`, `pages/contacts.js`). A table in call order: person, **Access** (a pill worked out from the access matrix: *Emergency only*, *N of 7 categories*), last active, end date and your private note. Pick a row for their activity (*Viewed Insurance policies*, each one in the audit log) and the **Test alert** (*Test alert sent. Reached in 4 s.* measures when it was delivered, not when the person read it; *Test all N* sends to everyone). **Manage Karthik** opens one drawer with *Access* (role and the same day-to-day and emergency view as the matrix), *Letters* (the letters written for that person, with *Write a letter*) and *Details* (call order, end date, note, *Resend invite*, remove). *Invite someone* is the one button on the page.
- **Sealed letters** (`letters.html`, `pages/letters.js`). The letters on the left with a status pill (*Sealed*, *Waiting*, *Opened*); the one you pick on the right with when it opens (*An emergency, A missed check-in, A date, When I release it*), its words (fetched only when you pick it, never in the list) and what you can do with it: **Edit letter**, **What Karthik sees**, **Release now**, **Delete** (not once it has been opened). **Write a letter** and **Edit** happen in the panel (a draft row appears in the list while you type; leaving a changed draft asks first). *What Karthik sees* plays the envelope inside the panel: the seal breaks, the flaps fold, the letter slides out. It logs nothing, tells nobody and leaves the letter sealed (*Play again* replays it; reduced motion shows the end state).
- **Everywhere:** relative times use words (*Active 5 hours ago*, *3 days ago*) in place of *5h*; every dialog and drawer now dims the page behind it without blurring it, which removed dropped frames while they open (the blur is kept only on *Search or ask anything*, as in the video).
- **Reusable pieces and files:** `pages/policies.js`, `pages/links.js`, `pages/contacts.js`, `pages/letters.js` are rewritten; `letters.js` (the shared module) still serves the dialog form used from a contact's drawer and the receiver's inbox; the Phase 9 styles are the *Access matrix*, *Share links*, *People* and *Sealed letters* blocks of `pages.css`.
- **Deliberately different from the video, for function:** access rows are roles with their holders, not one row per person; the matrix has a *More tools* fold for what the video leaves out; the *Emergency card* link row shares the trusted contacts and the passport is not pre-ticked (only the health records and the card); the passcode appears once; people's Access pill comes from your own rules, so until the demo data is aligned (Phase 12) Karthik shows *6 of 7 categories* where the video shows *Full access*; the test alert says *Reached* for delivery rather than for a person's confirmation; the Letters preview says *Preview only* where the video says *Opened by …*, because nobody opened anything; new letters are listed newest first within each state; primary buttons are bone, not pure white.

## Phase 10: the contact's Shared view, the Letters page, Locate for contacts, and the Admin overview

Re-composed from the v3 prototype. Four demo sign-ins now: **Owner**, **Family contact** (Karthik), **Doctor** (Dr. Iyer, who sees only the medical file) and **Admin**.

- **Shared view** (`shared.html`, `pages/shared.js`). Header *Shared with you* with *Ananya Rao shares these with your role. You see N of 7 categories.* In an emergency a one-line banner says what opened (*Emergency is active. Medical crisis. You can see the medical file until Ananya resolves it.*, with who declared it and how long ago on the right). Under it, what the role may open as sections with the date of each record (*Medical open*, *Insurance summary only*; fully open sections come first), then **Hidden by Ananya's rules**: the categories the role cannot see as a name and a bar, never a record. Click a record to open it in the document drawer (every opening is logged for the owner). The old tab for recovery progress is now a short block on the right (*0 of 7 steps done*), and *Request more access*, *Declare an emergency* and the approval flow sit under it.
- **The sealed letter on the page.** A letter released to you shows as an envelope on the right, with its title and why it opened. Press the seal: the page asks the server for the words (that is what records the opening), the seal splits, the flap folds back and the paper slides out; *Opened just now. Ananya can see when you opened it.* **Read the whole letter** opens it in full. It is the same envelope the owner previews in *Sealed letters*. A letter you already opened shows the paper out, with *Read it again*.
- **Letters page** (`inbox.html`, `pages/inbox.js`; *Letters from Ananya* in the sidebar). The letters released to you on the left (new ones first), the selected letter's envelope on the right. A letter released while the page is open appears at once.
- **Locate for family and emergency contacts** (`pages/shared-loc.js`). Only while an emergency is open, only if the owner turned location on, and only for the family and emergency roles (the server decides all three; a doctor or representative gets nothing). It shows the last place on the dotted globe with *Last located: Bengaluru, India, just now*, *Open in Maps*, *Refresh* and the earlier places. (Since the post-Phase 12 change below, this is its own page, *Locate* in the contact's sidebar, and *Shared with you* carries a one-line card.) Opening the panel is logged for the owner and tells them; refreshing (and the quiet refresh every 45 seconds) is not logged again. It goes the moment the emergency ends.
- **Admin overview** (`admin.html`, `pages/admin.js`). Four numbers (*accounts*, *signed in this week*, *emergencies open*, *document sorting by AI On/Off*), the **Accounts** table (name, role, last sign-in in words, *Records private*; never a record), **System health** (database, background jobs, with when they last ran, email, live updates) and the **Document AI** switch (*Off. New records are sorted by built-in rules.*). The usage tiles, requests chart, live activity, system layers, what admins can and cannot do, connections and the email outbox moved under **More detail**.
- **Sidebar for contacts and admins.** Contacts: *Shared view* and *Letters from Ananya* (plus *Locate* and *People who trust you* when they apply, see the post-Phase 12 section), with a *Doctor view* / *Family view* note (*You see only what Ananya shares with your role.*). Admins: *Administration* (Overview, Users, Access policies) and *Oversight* (Audit trail, Evaluation). Only owners see Settings.
- **Server changes.** `POST /api/auth/demo` accepts `doctor`; the shared view carries `kinds` (what the role sees now and on an ordinary day for every category); the admin overview returns `counts.accounts`, `counts.week` and `jobsRanAt`; the user list carries `lastLogin`; the letter inbox carries `rule` and `releasedBy`; the notification for a released letter now links to the Letters page.
- **Deliberately different from the video, for function:** the banner on the right also says who declared the emergency and how long ago; the right column has *Your access* and the declare / ask buttons under the letter; the admin table is capped at eight people with a note (the sidebar's Users has everyone); a doctor sees what the real default rules give a doctor, so until the demo data is aligned (Phase 12) the categories and record names differ from the video's (*3 of 7* with a few more records, where the video shows *2 of 7*); the demo admin is still named *Mr. Vijay Parmar*, not *Administrator*.

## Phase 11: the public site (landing page, sign-in, register and first-run setup)

Re-composed from the v3 prototype's landing and sign-in. The landing page is **always dark**, like the film; the theme choice starts at sign-in.

- **Landing** (`index.html`, `assets/css/landing.css`, `assets/js/landing.js`). One fixed canvas behind the page draws the dotted globe: the opening (about nine seconds: the globe turns up, arcs reach the family, the doctor and the lawyer, an amber beacon marks *you*, then the headline rises) and, at the foot of the page, the closing globe. Everything else is ordinary HTML that the script moves as you scroll: the one sentence lights up word by word, eight pinned scenes play their pictures (Vault, Atlas, Trusted contacts, Emergency, Check-in switch, Sealed letters, Find and score, Audit trail), four numbers count up, the index rows slide in, and the call to act closes the page. The pictures are built from the real demo content (Ananya Rao, Karthik Rao, Dr. Sunita Iyer, Adv. Ramesh Nair).
- **It says what will happen.** Signed out with the demo on: *Open the demo* (one click, no sign-up) and *Create your vault*. Signed in: *Open my workspace* and *You are signed in as …*. A server with the demo off: *Create your vault* and *Sign in*. The ⌘K hint reads *Ctrl+K* on Windows and Linux.
- **Smooth by design.** After the opening the page paints only when you scroll or resize (the footer globe runs at 30 frames a second while it is on screen). The globe's dots are drawn in colour batches, not one by one; if the opening cannot hold about 45 frames a second (a slow screen or graphics card) the canvas drops its resolution by half a step, so smoothness is kept and sharpness is traded. In the test browser (no graphics card) the opening runs at 60 fps at 1x and settles to 60 fps at 2x. Opened already scrolled down, or with *reduce motion* on, the page shows its finished state at once with no opening.
- **Other sizes.** The layout is the film's at 1440 × 900 and scales for other windows (`--u` for the hero, `--sk` for each scene's picture); below 980 px the scenes stack (words, then picture) and the globe sits in the upper half of the screen. The not-yet-visible navigation and hero buttons stay out of the tab order until the opening shows them.
- **Sign-in** (`login.html`, `assets/css/auth.css`). One centred column as in the film: the logo, *Welcome back*, pill fields, a bone *Sign in* button, *or try the demo* with the four demo people (Ananya Rao, Karthik Rao, Dr. Sunita Iyer, Administrator), and *New to NEXUS? Create your vault*. Register, forgot-password and first-run setup use the same column (setup a little wider, with a progress line). Dark gets the film's soft glow and grain; light is the same column on the light canvas.
- **Deliberately different from the video, for function:** *Forgot password?* sits inside the password field and the field has a show/hide eye; there is a theme switch at the top right of every sign-in page; the Google button is dimmed with a one-line reason when the server has no Google client id (the film shows it connected); the primary button is bone (the app's own primary), not pure white; the film's closing card (*Don't leave your family searching.*) is not a page of its own: the landing's headline and closing section carry that line; the old *Try it* tabs, feature grid and FAQ are gone from the landing (the FAQ moved to *About*); the phone layout of the landing is new, since the film has none.
- **Files.** `site.css` now holds only the About page and the 404; `site.js` is gone.

## Phase 12: the demo as the film shows it, then the phone, light, accessibility and speed sweep

**The demo owner (Ananya Rao).** The sample vault now holds **50 records** (Identity 9, Financial 10, Medical 5, Legal 6, Insurance 10, Purchases 7, Travel 3), linked into an Atlas of 82 items and 120 links. Around it:

- **Score 90**, up 6 points in the last 30 days. **Nominee coverage 4 of 6** (the motor policy and the provident fund have none). The **check-in switch** is on, every 7 days with a 48-hour wait, so the top bar reads *Checked in · 7 days left* after sign-in.
- **Sign-in:** Google shows *Connected*, two-step codes are on, and *View 8 codes* opens eight sample recovery codes (clearly labelled as samples, the same for everyone). The shared demo password still opens the demo without asking for a code, so nobody is locked out; the switch itself stays locked on the shared account.
- **Emergency card:** born 14 Mar 1992, B positive, penicillin. **Location** is on with three places (Bengaluru just now, Mysuru, Chennai).
- **Rules** are the owner's own, as in the film's Access matrix: family sees every category, the doctor sees the medical file open and knows the insurance exists (*2 of 7 categories*), the lawyer sees legal papers and knows the financial ones exist. The standard rules for everyone else are untouched; *Reset to defaults* under *More tools* in the Access matrix brings them back.
- **People:** relations read Family, Family, Doctor, Lawyer, Friend; Karthik has not been test-alerted yet (so *Send test alert* shows); Dr. Iyer's records are the lab report (9 Nov 2026), prescription (12 Oct 2026), discharge summary (3 Jun 2025) and cardiology notes (18 Apr 2026), plus the vaccination certificate. The drills now use the film's five-step lost-phone list. In a contact's Shared view a summary row says what kind of detail is held back (*Insurer and policy number*), never the detail.
- **Admin:** the administrator is *Administrator*; there are six demo accounts, each with a believable last sign-in (today, 2 days, 10 days). A contact's bell has no dot on a fresh demo; the owner's has two notices.
- **One-time refresh.** The demo data has a revision number (`demoRev` in the `settings` table). A database made by an earlier version is re-seeded once, on the next start, which resets the demo owner's workspace to this one. Nothing else is touched. Edit `seed.js` and raise `DEMO_REV` to do the same after you change the sample data.

**The sweep.** `node tools/sweep/sweep.js [out-dir] [owner,contact,contact2,doctor,admin,public]` opens every page as each role at desktop and phone width in dark and light and reports: sideways scroll, console and request errors, the h1 count, controls without a name, images without alt, text contrast (WCAG 4.5:1, or 3:1 for large text), tap targets under 28 px on a phone, and a visible focus ring for the first 24 stops of the Tab key. It found and fixed:

- the quietest text colour (`--dm`) was 4.0:1 in dark and 3.0:1 in light; it is now 5:1 or better on every surface (the prototype's dark value was .42 alpha, ours is .5: the one place this build is deliberately a touch brighter than the film);
- a rule meant for small notes in Settings also dimmed the small *buttons* there, so *Save changes* had pale text on a pale button; it now only touches notes;
- the amber in the light theme was 3.7:1 for text and 4.0:1 under white text; it is deeper, and the count chips are clearer;
- the Atlas canvas has a visible focus ring; headings no longer jump from h1 to h3 for a screen reader (an outline pass sets `aria-level` and leaves the look alone); every dialog is named by its title;
- phone tap areas for the checklist text, the matrix names, *See all* and the landing page's footer links are finger-sized without moving anything.

Measured in the test browser (software drawing, so pessimistic): every owner page holds 60 fps idle and while scrolling, in both themes, and the Atlas holds 60 fps while a node is dragged with 82 items on screen. The Vault skips painting cards that are far below the fold (`content-visibility`), which took its scroll from two slow frames to none or one. `node tools/sweep/perf.js [page,page]` repeats the measurement.

**What cannot match the film exactly, and why.**

- The film shows score 88 on most screens (80 on the first); the score formula is untouched and the sample vault scores 90.
- The film's People table gives Karthik *Full access* and Meera *Summary only*. Rules here belong to a role, and both are *Family*, so both read *Full access*.
- The film lists one insurance policy and four medical records for the doctor; with 50 records the doctor sees eight insurance summaries and five medical records.
- The film's Atlas has about 14 documents; this one has 50, so it is denser. It still holds 60 fps.
- The admin table has a sixth row (Priya) because there are six accounts; the film shows five rows over a count of six. (Priya is now the second demo *owner*, see the post-Phase 12 section; the owner/contact split in the admin counts moves by one.)
- *Remind me: 45, 30, 14, 7 and 1 days before* is kept as the honest description of the reminders. The lost-phone drill has one extra *High* risk row.

## Post-Phase 12: trusted by more than one person, and Locate in the contact's sidebar

Two additions to the Trusted Contact side. Owner, Contact and Admin stay three separate roles and accounts; a contact who is trusted by two people is **one contact login with two links**, not an owner account.

**1. People who trust you (multi-owner).** One contact login can look at the shared records, letters and emergencies of two or more owners, one owner at a time.

- **Data model.** Nothing new: a link is a row in `contacts` (`user_id` = the contact's login, `owner_id` = the owner). Two active rows for one `user_id` is multi-owner. Each link keeps its own role, relation, end date, call order and notes, and each owner has their own rules, emergency state, approval setting, location and audit chain.
- **Who is shown by default.** The first person who invited this contact (`invited_at`, then insertion order). A contact with one owner never needs to choose; Dr. Iyer's view is exactly what it was. The choice is held per browser tab in `sessionStorage` (`nx.sharedOwner`) and sent as `?owner=`. If the person you had chosen stops trusting you, the server quietly falls back to the first person and the page does the same.
- **Endpoints.** `GET /api/shared/owners` → `{ owners: [{ ownerId, name, role, relation, primary, emergencyActive, scenarioLabel, canLocate }], primary }`. `GET /api/shared?owner=<id>` returns that one owner's view plus the same list (`selected`, `count`). `GET /api/bootstrap?owner=<id>` and `GET /api/letters/inbox?owner=<id>` are scoped the same way. With no `owner`, every one of them answers for the first person, so existing clients and tests are unchanged. `/api/shared/:ownerId/…` (docs, preview, location, request, declare, access) already named the owner in the path.
- **Isolation is the server's job.** Every route checks that an active link exists between the signed-in contact and that exact `ownerId`, then applies *that owner's* rules for *that link's* role, and writes audit entries and notifications to *that owner's* chain only. A record id from one owner never opens under another. **Anything else is a `403`**, the same `403` and the same message whether the id is a real owner who has not shared with you or does not exist at all, so the error cannot be used to find out who is on NEXUS. Odd values (SQL, prototype names, path tricks, a 5,000-character string) are refused the same way.
- **The switcher.** A sidebar group *People who trust you* appears **only when two or more owners trust the contact**: one row per owner with an initials picture, first name and the role they gave (*Family*, *Emergency*, …). The chosen row is bold with a ring. A small **amber dot** marks anyone who has an emergency open (and says so to a screen reader). Choosing someone reloads the page for them: *Shared with you*, *Letters from <Owner>* and *Locate* all follow. On a phone it lives in the menu drawer. The dot and the *Locate* entry update live, in place, as emergencies open and end.
- **Reset.** *Reset demo* as Priya puts back her own small workspace, not a copy of Ananya's.

**2. Locate in the contact's sidebar.** *Shared with you* had become crowded, so Locate has its own entry.

- **The sidebar item** (*Locate*, map pin, `shared-locate.html`) sits right under *Letters from <Owner>*. It exists only for the **family and emergency** roles, **while the chosen owner has an emergency open and has location turned on** (the server's `canLocate`). A doctor or representative never sees it, and a doctor who types the address gets *Locate is not part of your role*. On a phone it joins the tab bar while it is allowed.
- **The page** is the owner's Locate layout: a large dotted globe on the left; on the right the last place, when and why it was saved, the coordinates, *Open in Maps* and *Refresh*, the earlier places, and the privacy facts (who shared it, your role, precision, who can see it, that the owner is told each time). When the emergency ends the page says why there is nothing to show instead of an empty globe.
- **On *Shared with you*** the big globe is gone. In its place is a one-line card: *Last located: Bengaluru, India* with how fresh it is under it, and an **Open Locate** button.
- **Logging stays honest.** Opening the card and opening the Locate page each record one `location.view` for the owner (and tell them, once an hour); refreshing is quiet. So a visit that goes Shared view → Locate leaves two lines in the owner's trail, because the contact did look twice.

**Demo data.** Karthik Rao is linked to a second owner, **Priya Nair** (`priya@nexus.demo`, Demo@1234; she was a spare contact account and is now an owner, so the demo still has six accounts). Ananya stays his first and default owner; her records, score and the film's frames are untouched. Priya has eight sample records (passport, Aadhaar, bank statement, health insurance, term life, lab report, rental agreement, phone invoice), her own rules (an emergency contact sees only summaries day to day, and the identity, medical and insurance records once an emergency opens), a saved place in Pune, a letter to Karthik (*For when you need it*) and a second contact. Karthik is her **emergency contact**, Ananya's **family**. Priya has no check-in switch (the demo's check-in clock belongs to Ananya).

**Tests.** `api` +52 checks (switching, per-owner rules, separate audit chains, 403s on every contact route, per-owner emergency and approval, letters, revoking one link, resetting Priya), `security` +31 (a real second link, no existence oracle, odd values, signed-out / admin / owner / wrong-header cases, two audit chains), `e2e` rewrites the contact Locate step for the new layout and adds the two-owner and phone steps. `node tools/sweep/sweep.js out contact2` sweeps a contact with two owners and both emergencies open.

**Existing assertions that changed (all because the rule is now stricter or the layout is what you asked for).**

- *Unlinked owner id is 403, not 404.* Six assertions that expected 404 now expect 403: the `someone-else` file probe, the `not-an-owner` preview, the revoked doctor's `d_passport/file`, and the three `fayOwnerId` checks (files, declare, request). They are the same refusals; only the status code is now uniform.
- *Six demo accounts.* The check now says Priya is an owner named Priya Nair.
- *letters.test.js* filters Karthik's links to Ananya's (he has two now).
- *e2e: Locate on a contact's page.* It used to look for the big globe inside `#sh-loc` on *Shared with you*; it now checks the one-line card, the sidebar item and the new page.

## Final clean-up

One last pass to remove what nothing uses any more. No page, route, setting or behaviour changed, and the check counts under Tests are the same as before it.

- **Removed (257 lines).** `public/assets/js/pages/search.js` (the old Find page's script; no page has loaded it since Phase 7). Eight helpers nothing called: `NX.stageImages`, `d.sampleGraph`, `d.askSample`, `E.nodeLabel`, and the local `cname` (Hub), `initials` (Access matrix), `tone` (Vault) and `hash` (globe). Two unused `require`s (`api_auth.js`, `ocr.js`). In the stylesheets, 78 classes that no page, script or test mentions, with their rules (about 150 lines, mostly from the retired Find page, the old audit table and the old Settings theme picker), and three animations no rule used.
- **How each one was proven.** The name was searched across the pages, every script, the server, the tests and the tools, and a class built from a string (`cat-<category>`) was kept. All 136 server routes were checked against the client and the tests: none is dead.
- **Left alone on purpose.** `search.html` (still the redirect to the overlay), `tools/vdiff/out/` (generated screenshots, 78 MB; left out of the submission zip), unused design tokens (`--r-xs`, `--r-xl`, `--ease-io`, `--ease-o4`, `--t-hl`, `--t-pill`, `--sur`), exports that are used only inside their own file, and the `console.log` lines in `server/` (the start-up summary, job notes and, outside production, the sign-in codes and mails that would otherwise be lost).
- **Sweep fix.** The sweep read a checkbox's name only from its label's text, so the Emergency Hub's checklist (names set on the label with `aria-label`) showed as unnamed while an emergency was open. The browser does give each box its name; the sweep now reads the label's `aria-label` too.

## Make someone an administrator

```bash
node server/cli.js make-admin you@example.com    # after they have signed up
node server/cli.js reset-link you@example.com    # a one-time password-reset link
node server/cli.js users
```

Or set `BOOTSTRAP_ADMIN_EMAIL` in `.env`. Administrators can then change roles, suspend accounts and invite people from
the **Users** page.

## Settings

Everything is optional. Set these in `.env` (copy `.env.example`) or in the environment.

| Name | What it does | Default |
| --- | --- | --- |
| `PORT`, `HOST` | Where the server listens. Use `HOST=0.0.0.0` to reach it from other machines | `3000`, `127.0.0.1` |
| `APP_URL` | Public address, used in email links and the Google check | `http://localhost:3000` |
| `NODE_ENV` | `production` turns off demo accounts and shows no on-screen links | development |
| `TRUST_PROXY` | `1` when behind a proxy, so rate limits see the real visitor address | off |
| `COOKIE_SECURE` | Force the secure flag on the session cookie | on in production |
| `DATA_DIR` | Where the database and encrypted files live | `./data` |
| `JWT_SECRET` | Signing and file-encryption secret. If unset, one is created in `data/.secret` | generated |
| `SESSION_DAYS` | How long a sign-in lasts | `14` |
| `MAX_UPLOAD_MB` | Largest file accepted | `15` |
| `REQUIRE_VERIFIED_EMAIL` | `1` to block sign-in until the email is confirmed | off |
| `ALLOW_DEMO` | Shared demo accounts on the sign-in page | on in development |
| `ALLOW_TAMPER_DEMO` | The "edit an audit entry" demonstration button | on in development |
| `BOOTSTRAP_ADMIN_EMAIL` | This address becomes an administrator when it signs up | none |
| `GOOGLE_CLIENT_ID` | Turns on Google sign-in and sign-up | none |
| `GROQ_API_KEY`, `GROQ_ANSWER_MODEL`, `GROQ_CLASSIFICATION_MODEL`, `GROQ_FALLBACK_MODELS`, `GROQ_REASONING_EFFORT`, `AI_TOKENS_PER_MINUTE`, `AI_USER_DAILY_CALLS` | Turns on the AI, picks models and keeps it inside the free plan | none |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` (`ssl`, `starttls` or `none`), `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Sends real email | none |

## Put it on the internet

- Run behind HTTPS (Caddy, nginx, a cloud load balancer) and set `NODE_ENV=production`, `APP_URL=https://your.address`
  and `TRUST_PROXY=1`.
- Production turns demo accounts off and cookies to secure-only.
- Back up the whole `data/` folder, **including `data/.secret`** (or set `JWT_SECRET`). Uploaded files are encrypted with a
  key derived from it, so losing it means losing the files.
- A `Dockerfile` and `docker-compose.yml` are included. They were written but **not built or run** while this project
  was made, so treat them as a starting point. The image runs in production mode, so there are no demo accounts and no
  on-screen links. Without SMTP, get a password-reset link with
  `docker compose exec nexus node server/cli.js reset-link you@example.com`. To try it over plain `http://` on another
  machine than your own, set `COOKIE_SECURE=0`.

## Pages that stop loading (found and fixed in v3)

Reproduced first in a real browser (`node tools/sweep/stress.js`, 28 checks: 21 passed, 7 failed), then fixed (66 checks, all passed in the final run). The causes were not one bug but three:

1. **The buttons on the "taking longer than usual" and error panels did nothing.** "Try again" and "Reload" used inline `onclick="location.reload()"`, which NEXUS's own Content-Security-Policy (`script-src 'self'`) blocks. The person was shown a panel whose only buttons were dead. They now use `addEventListener`.
2. **A request that never answered was waited for for ever.** `fetch` and the upload had no time limit, so a stalled connection left the button disabled and the page pending. Every request now has a limit (20 s to read, 30 s to write, 240 s to upload), can be cancelled, and a timed-out write is never sent a second time on its own (the message says it may have gone through).
3. **Every open tab held its own live-updates connection.** Browsers allow about six connections per site; after a few tabs the rest could not load at all. Now one tab per browser and account holds the connection (a Web Lock chooses it, the others hear it over a `BroadcastChannel`), and a hidden tab lets it go after 8 seconds.

Also: starting up is one attempt with a 20 s limit and a "Try again", the 12 s watchdog offers "Try again" or "Keep waiting", a late-arriving page from the browser's back/forward cache re-checks itself, and leaving a page cancels what it was waiting for. Rapid navigation, back and forward, repeated dialogs, a random-click test and coming back online did **not** reproduce a stuck page and were left alone.

## Tests

```bash
node tests/access.test.js    # 71 checks of emergency approval: codes, tries, waits, quorum, withdrawals, timeouts, the presenter clock skip (no server needed)
node tests/api.test.js       # 821 checks over HTTP: sign-in, Google, 2FA, sharing rules, uploads, previews, share links, check-in, history, calendar files, emergency (custom, stand down, Crisis Link), approval, contact notes / end dates / call order / test alerts, saved drills, the Locate rules, sealed letters, re-filing an upload, nominee coverage, presenter, audit, admin (also: one contact trusted by two owners: switching, each owner's rules, separate audit chains, 403 on every contact route for anyone who has not shared)
node tests/security.test.js  # 246 checks: no access to other people's records, forged sessions, share-link guessing and scoping, request and code abuse, markup injection, upload abuse, nominees staying inside one vault, one contact trusted by two owners (the same 403 for a stranger and for an id that does not exist, odd owner values, two audit chains)
node tests/checkin.test.js   # 54 checks of the check-in clock and stages, with a fake clock (no server needed)
node tests/letters.test.js   # 50 checks of letter encryption, every release rule, what the audit log may contain, and a contact's end date running out, with a fake clock (no server needed)
node tests/engine.test.js    # 138 checks of "What NEXUS noticed", nominee coverage, the family handbook (what goes on the sheet and what never does), the demo traffic seed, "Simulate losing this" on the real graph, custom drills and the escalation and switch timelines, the city list and distances, and answers that say just what was asked (no server needed)
node tests/ai.test.js        # 67 checks of the Groq layer against a local stand-in: request shape, strict date handling, privacy filter, 429/413/empty/400/401 handling, fallback model, timeouts, stop, budgets
node tests/reminders.test.js # 18 checks of reminders: one per date, links to the calendar, renewals, time zones, abandoned uploads
node tests/assistant.test.js # 91 checks of the assistant: on-device skills, follow-ups, refusals, document answers with page references, untrustworthy AI replies thrown away, Groq down, stop/retry, memory limits, time zones
node tests/assistant-accuracy.test.js # 140 checks over 125 realistic questions, compared with the demo data (date ranges, nominees, insurance status, counts, access, emergency, score, lost phone, document facts, follow-ups), and that no question text reaches the audit log or the data folder
node tests/demo.test.js      # 39 checks of the demo: a reset puts back records, people, letters, links, rules, settings and the check-in, and the demo accounts work with Groq unreachable
node tests/loading.test.js   # 34 checks that nothing waits for ever: every request has a time limit and can be cancelled, a timed-out write is never repeated on its own, the "Try again" and "Reload" buttons work under the page's security policy, and one tab (not every tab) holds the live-updates connection
node tests/scenario-ai.test.js # 58 checks of "Describe what happened": ids Groq invents are dropped, ambiguous words ask, a stand-in Groq that fails or is slow falls back to the on-device matcher, nothing is declared or sent, private text never leaves, the assistant's describe/open-page skills
node tests/explain.test.js   # 47 checks of the Explain buttons: facts first, a reply with a made-up number, date or record is rejected, contacts are sent as P1, P2 (no names, emails or phones), results are remembered for ten minutes, the plain version always works
node tests/ocr-local.test.js # 73 checks of reading files on this computer: pictures, text PDFs and scanned PDFs (labels, page references, expiry dates), the upload status steps, a missing Tesseract or Poppler, the Windows folder settings, page and time limits, cancel, the two-at-a-time limit, the cache, Groq sorting after local reading, an old database that still has the removed Google OCR switch, and that nothing about it is left. Real Tesseract and Poppler when installed (otherwise reported as skipped), plus a stand-in slow Tesseract
node tests/calendar-period.test.js # 67 checks of "next week / next month / in January / in March 2027 / this quarter" (whole calendar periods, month ends, leap years, New Year) and of saying so when a period cannot be understood
node tests/e2e.test.js       # 158 checks in a real browser: the landing page (headline, eight pinned scenes, numbers, closing globe, the buttons for signed-out and signed-in, the phone layout, reduced motion) and the sign-in column, the new shell (measured sizes, sliding highlight and pill, one-tap check-in pill, score count-up and chip, collapsing, theme, early first frame), the single Settings tab bar, Nominee coverage (also on a phone), the Vault cards and list, the document drawer with search boxes, the upload review (Scan, Review & edit, Approve; cancel; queue; duplicate; phone), the Atlas physics (settled on arrival, dragging, reduced motion), share links (make, passcode shown once, turn off, the open log), check-in, approval across two browsers, presenter, tamper test, ranked next actions, score and checklist motion, calm navigation, the People table and its Manage drawer, the access matrix at tablet and laptop width, sealed letters (write, edit, preview, release and open across two browsers, in place and on a phone, and the contact's Letters page with its envelope), the doctor's and the family's Shared view with Locate (logged on opening, not on refresh, gone when the emergency ends), the admin overview and its More detail on a phone, the two-column dashboard and its score history, the Atlas panel and ripple frame times, the handbook preview and print copy, Scenario drills (a drill is recorded only when marked complete, checked against the server's audit log), the demo owner's custom doctor rules, the demo's 2FA and recovery codes, the Emergency card and Crisis Link, a custom emergency, Locate and the missed check-in preview, the admin chart, calendar, slow fonts, tab sync, every page at desktop and phone width; a contact trusted by two people (the switcher, the amber dot, Locate in the sidebar and its one-line card, the phone menu and tab bar)
```

`npm test` runs every one except the browser test (16 suites). `npm run ai:check` is not a test: it tries your real Groq key from your own network. The browser test needs Playwright with Chromium installed (`npm i -D playwright`, then `npx playwright install chromium`; the project
itself has no dependencies). The server tests start their own server on a throwaway data folder. They use local stand-ins for Google's signing keys and for Groq,
so they never touch your data or the internet. The browser test also saves screenshots.

## How it is built

No framework and no npm packages on either side.

```
server/            Node http server: index.js (routing, static files, security headers), api_auth.js, api_app.js, api_admin.js,
                   api_links.js (share links), checkin.js (check-in switch), api_calendar.js + ics.js (calendar files),
                   preview.js + samples.js (page images, drawn sample documents), domain.js (workspaces, sharing),
                   access.js (emergency approval: codes, waits, quorum) + demo.js (presenter clock skip, demo only),
                   letters.js (sealed letters: encryption, release rules, inbox),
                   crisis link, drills and location routes live in api_app.js and api_links.js,
                   ai.js (Groq + fallback), scenario.js (describe-what-happened matcher), explain.js (Explain buttons), audit.js, auth.js, mailer.js, ocr.js (local reading: Tesseract and Poppler), jobs.js, db.js (node:sqlite)
public/            the pages (index = the landing, login, register, onboarding, about, app/*); styles: landing.css (landing), auth.css (sign-in, sign-up, setup), app.css + pages.css (the app), site.css (About and the 404)
public/assets/js/  engine.js is shared: the server and the browser run the same scoring, access-rule, insight and handbook code
tests/             access.test.js, api.test.js, security.test.js, checkin.test.js, letters.test.js, engine.test.js, assistant-accuracy.test.js, e2e.test.js
tools/             vdiff/ (frame-by-frame comparison with the video; its out/ folder is generated screenshots, left out of the submission zip, and is created again when it runs), sweep/ (every page: phone, light, accessibility; and frame times; plus stress.js, api-fail.js, scenario-ui.js, explain-ui.js and ocr-ui.js for the v3 checks),
                   video/ (rec.js records the tour with the page's clock slowed (WORLD=3) and plays it back at speed, so every 1/60 s tick has its own picture; tour.js is the script it follows; fill.py fills skipped frames; join.js joins the scenes; no captions unless CAPTIONS=1). All of these need Playwright; video/ also needs ffmpeg, Pillow and numpy
```

Security basics: scrypt password hashing, HttpOnly session cookie backed by a revocable session table, lock-out after
repeated wrong passwords, CSRF header on every change request, a strict Content-Security-Policy, rate limits on sign-in,
reset and upload, AES-256-GCM for uploaded files, and one-time hashed tokens for verification, reset and invitations.

## What is and is not verified

- **v3 (loading, Groq everywhere, local-only OCR, calendar periods):** tested with `npm test` (16 suites), the 158-check browser test, `tools/sweep/stress.js` (stuck-loading scenarios), `tools/sweep/api-fail.js` (every page with its own data requests failing, hanging or offline), and Playwright sweeps of the new screens at 1366x768, 1920x1080 and 390x844 (`scenario-ui.js`, `explain-ui.js`, `ocr-ui.js`). **Real Groq was never reached** (the build computer cannot): it was tested only against a local stand-in that is not the real service, so a real key and real answers are for you to try once (`npm run ai:check`). Tesseract and Poppler were tested for real, but only on Linux with made-up test documents: the Windows steps above were written from the installers' documentation and the folder search was tested with a Linux copy of that folder layout, so try one photo and one PDF on your own Windows computer. Real browser back/forward-cache restore could not be engaged in headless Chromium, so only a synthetic `pageshow` was tested. Not tried: Safari, Firefox, real phones, your own hardware, the Docker files.
- **Groq, this round:** the assistant, document answers, sorting and `npm run ai:check` were built against a local stand-in only, because the build computer cannot reach `api.groq.com`. The stand-in is not a model, so how well `openai/gpt-oss-120b` actually reads your policies is **not verified**: run `npm run ai:check` on your own network, then ask the assistant a few real questions. Check your Groq console for the current free-plan limits (one unconfirmed report says they drop on 14 December 2026).
- **Speed, this round:** measured in headless Chromium with the CPU slowed four times (about a college PC): every page loads with no layout shift above 0.015 (the sign-in page now holds its logo and demo block), no white frame between pages in dark mode, and the Atlas, Emergency, assistant and scrolling stay at 60 fps. The landing page opening holds about 30 fps at that slowdown and thins the faint ocean dots on a slow screen. Headless Chromium draws in software, so a real GPU should do better, but this was not measured on real Windows hardware.

- Verified by the automated tests: everything above against the stand-ins, including a full Google sign-in with a
  correctly signed and a forged token.
- **Not verified against the real services:** Google sign-in and Groq were built and tested only against local
  stand-ins, because the build environment could not reach either. Add your own `GOOGLE_CLIENT_ID` and `GROQ_API_KEY`
  and try them once. If either misbehaves, the Admin overview and the server log say why.
- QR codes (two-step setup and share links) come from a small generator in this project, checked against a real QR decoder (OpenCV) for sizes up to the limit
  of about 200 bytes. Scan a share link's code with your own phone once.
- Emergency approval was tested in three ways: with a fake clock (the waits, the quorum, the timeouts), over HTTP against a local SMTP stand-in (the code really arrives by
  email and is never returned to the page), and in Chromium with an owner and a contact open at the same time. **A real mail provider was not used**, so try one code
  with your own SMTP settings before you rely on it. Without SMTP the code only appears on screen in demo mode.
- Live updates and the presenter were checked in Chromium (desktop, a 390 px phone, light and dark). Other browsers were not tried.
- Motion was checked in Chromium by measuring frame times on all 17 pages (steady 16.7 ms, no long tasks, the same with motion switched off), by DOM checks that nothing stays hidden or
  half drawn, and by screenshots. It was not reviewed as video, and Safari and Firefox were not tried.
- The phase 3 pages were checked in Chromium only (desktop 1440 px and a 390 px phone, dark and light), by screenshots and by tests that measure the page rather than look at it: one tab row in Settings, the nominee card's choose and clear flow against the server and its audit entry, the Vault views, and the Atlas (no overlapping nodes after it settles, nothing animating once it has, a dragged node pulling its neighbours, steady 16.7 ms frames while dragging and settling, and the reduced-motion path). The map's layout is judged by numbers I chose (overlaps, crowding, link lengths) and by eye; there is no single right layout, so say if a particular vault looks cramped. The physics clock was reasoned about for 120 Hz screens, not run on one. **Safari, Firefox and your own machine were not tried.**
- Check-in stages were tested with a fake clock. Real email for check-in alerts was tested against a local SMTP stand-in, not a real mail server.
- Sample documents are drawn pages with a SAMPLE watermark and invented institutions. They are not scans of real documents.
- The share-link page and the viewer were checked in Chromium only, not Safari or Firefox.
- Sealed letters and contact end dates were tested in-process with a fake clock (every release rule, the encryption, expiry), over HTTP (who can read what, limits, the audit log never holding
  the words), and in Chromium with an owner and a contact open at once (writing, preview, release, opening, and live updates). **The encryption key is held by the server** (see above).
  A letter's release by email is not done: the person is told in the app. A real mail server was not used for test alerts.
- The navigation fix was measured in headless Chromium. Playwright turns off Chrome's "paint holding", so the brief blank frame a real Chrome can show between pages could not be
  reproduced or ruled out there; what changed is that nothing waits on late scripts or replays animation. If you still see a flash in your own browser, tell me which pages and which browser.
- The upload moment, the re-file flow and the dashboard categories were checked in Chromium (desktop, a 390 px phone, light and dark, frame times steady at 16.7 ms while a category opens). **The Groq path of the upload moment was run only against the local stand-in**; with a real key the card shows the model's own confidence, and if the real model answers differently from the stand-in the badge and the category will simply follow it.
- The graph ripple, the notice cards, the handbook and the simulator preview were checked in Chromium (desktop, a 390 px phone, light and dark; graph frame times steady while the ring plays). **The handbook's print copy was checked by switching the page to print media and by rendering the same markup to a PDF (two clean A4 pages), not by driving a real browser print dialog**, so look at the preview in your own browser once before you hand a copy out. The handbook's phone numbers in the demo are the masked placeholders from the sample data.
- Fonts: Inter is bundled (see "The shell"). Bricolage Grotesque, Figtree and JetBrains Mono, which the old pages used, are no longer loaded: headings use Inter Display, body text Inter, and code-like values (codes, hashes, the clock) the system's monospace font. The bundled files are subsets (Latin plus the rupee sign, arrows and a few symbols): text in other scripts falls back to the system font.
- The new shell (phase 2) was checked in Chromium only (desktop, a 390 px phone, dark and light, expanded and collapsed). Timing was measured in headless Chromium on this server, with 14 sidebar clicks per setting, old build against new. With the CPU 2× slower and 80 ms of network delay, the sidebar and top bar were on screen at a median of 160 ms (old build: 336 ms) and the page's own content at 314 ms (old build: 311 ms). With the CPU 4× slower and 30 ms of delay, 180 ms against 344 ms for the first paint, but the content arrived about 45 ms later (357 ms against 312 ms). On this machine with no throttling the content arrived about 13 ms (one frame) later (96 ms against 83 ms). The extra frame is the early copy of the sidebar being drawn while the scripts are still arriving; it hides inside the network wait on any real connection. **Safari, Firefox and your own machine were not tested**; Chrome's own "paint holding" between pages cannot be measured in headless Chromium either.
- **Accessibility and speed (phase 12)** were checked by script in Chromium: contrast is computed from the real colours of each piece of text on the real surface behind it (text over a picture or a gradient is skipped, so the globe and the landing page were judged by eye), focus rings are checked for the first 24 Tab stops of each page, and frame times come from a software-drawn browser. **No screen reader (NVDA, JAWS, VoiceOver) was used, and no real phone or tablet**: the phone layout is a 390 px window. The heading outline and dialog names follow the rules, but how they sound is untested.
- The Docker files have not been run.
