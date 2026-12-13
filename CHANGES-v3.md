# nexus-v3, local-OCR edition (started from nexus-v2, 13 Dec 2026)

`nexus-v2` and the original `nexus` are untouched. **This edition has no Google Cloud Vision and no billing dependency of any kind** (see section 5): every file is read on the computer that runs NEXUS. v3 keeps the design, the multi-page structure, the database and the zero-dependency rule. No package was added.

## 1. The landing globe no longer blinks while it appears
`public/assets/js/landing.js`. On a slower or high-DPI screen the quality governor lowered the canvas resolution *after* drawing a frame; resizing a canvas clears it, so that frame was shown blank. The frame is now painted again at once after a resolution change, the decision is made earlier (while the globe is still faint), the ocean dots fade out instead of being cut, and a stalled first frame holds the opening back instead of jumping its clock.
Measured in headless Chromium (1.5x pixel ratio, CPU slowed 4x): 1 blank frame before, 0 after; the largest one-frame change in canvas coverage fell from 39 points to 3.8. Not measured: your own hardware.

## 2. Pages that stuck on "loading" until you refreshed: the actual causes
Reproduced first with `tools/sweep/stress.js` (28 checks, 21 passed, 7 failed), then fixed. Three real causes:
1. **Dead "Try again" / "Reload" buttons.** They used inline `onclick="location.reload()"`, which the app's own Content-Security-Policy (`script-src 'self'`) blocks. Fixed with `addEventListener` (`boot.js`).
2. **Requests with no time limit.** `fetch`/XHR could wait for ever, so buttons stayed disabled and promises pending. `public/assets/js/api.js` was rewritten: 20 s to read, 30 s to write, 240 s to upload, every call cancellable, "latest wins" for repeated reads, a timed-out write is never repeated by itself (and says it may have gone through).
3. **One live-updates connection per tab.** Browsers allow about six connections per site, so after a few tabs the rest could not load. `data.js` now keeps one `EventSource` per browser and account (Web Lock + `BroadcastChannel` leader election); hidden tabs let go after 8 s; reconnect with back-off.
Also: single-attempt start-up with a 20 s limit and "Try again"; a 12 s watchdog with "Try again" / "Keep waiting"; leaving a page cancels what it was waiting for; the viewer, upload ("Cancel this file", "Try again"), assistant (45 s) and Settings clipboard have their own guards. **New in this pass:** a shared `NX.loadError` gives Letters, the contact's Letters inbox, Users, the Audit log, Share links and the Admin accounts list a real "Try again" button instead of "reload the page".
Did **not** reproduce a stuck page (left alone): rapid navigation, back/forward, rapid dialogs, a random-click test, coming back online. Real bfcache restore cannot be engaged in headless Chromium; only a synthetic `pageshow` was tested.

## 3. Describe what happened (custom emergency scenarios, Groq optional)
Emergency Hub → Custom and Scenario drills → Custom have a "Describe what happened" box and an "Analyse with AI" button. Flow: Describe → Analyse → Review → Trace impact → Recovery checklist.
- `server/scenario.js` (new) + `POST /api/scenario/analyse` (owner only, rate-limited, audited). The Atlas graph is the ground truth. Groq gets a redacted description and a closed list of your own record ids; every id it returns is checked against your records and anything else is dropped. An ambiguous word makes the screen ask you to choose. Suggestions are pre-ticked and you can add or remove any. If Groq is off, slow or failing, the on-device matcher answers and the screen says "Matched without AI".
- The AI never declares an emergency, never notifies anyone and never widens anyone's access; a drill stays a drill. The real declaration is still your own click.
- Client: `scenario-ai.js` (new), `pages/emergency.js`, `pages/simulator.js`.

## 4. Groq in the rest of NEXUS (all on request, all with a plain on-device fallback)
`server/explain.js` (new) + `POST /api/ai/explain` + `ai-explain.js` (new): **Explain** for the Dashboard score, an Atlas record's impact, the Calendar's deadlines (what first), My Circle's permissions (read-only) and a Vault document (summary, fields, "does the category look right", with a re-file button that uses the existing re-file route). Facts are worked out on the server first; Groq only rewrites them and its reply is rejected if it adds a number, date or record that is not in those facts. Contacts are sent as P1, P2 with roles only (no names, emails, phones). Results are remembered for 10 minutes. The Assistant can now start scenario analysis and open pages ("open the calendar"). Scoring, permissions, access control and emergency actions are untouched and deterministic.

## 5. Reading files on this computer only (Google Cloud Vision removed)
The optional Google Cloud Vision integration was taken out completely because it needs a billing account. Google **sign-in** is a different feature and is untouched.
- **Removed:** `server/vision.js`, the Settings switch (*Use Google Cloud Vision OCR*), the `GOOGLE_VISION_*` and `GOOGLE_APPLICATION_CREDENTIALS` settings in `.env.example`, the Google lines in the start-up banner, the upload-screen wording and `Google Vision` read label, the `ocr.google` audit label, `tests/ocr-switch.test.js` and its docs. A database from the earlier v3 keeps working: on start-up the old stored `ocrGoogle` setting is removed from people's saved settings (nothing else is touched; old audit rows are not rewritten, so the audit chain still verifies, and an old `ocr.google` row simply shows as plain text).
- **Local reading** (`server/ocr.js`, rewritten): Tesseract for pictures and scans, `pdftotext` for PDFs with text, `pdftoppm` to draw scanned pages. Kept: the cache, cancelling, time limits, page references (`\f` per page), previews, manual correction.
- **Status on the upload screen:** *Extracting PDF text*, *Scanning document*, *Analysing document*, then *Ready for review* or *Manual review required* (warning colour). The server reports its stage at `GET /api/docs/progress/:id` (owner only, the upload sends a random id); the screen asks every 0.7 s.
- **Helpful failures:** Tesseract or Poppler missing, a PDF whose pages cannot be drawn, nothing readable, or a page that took too long each give a plain message on the review (and, once known, before reading), and the details are filled in by hand. the page's start-up data tells it which programs were found.
- **Accuracy and speed:** pages are drawn at 200 dpi in grey and read two at a time (each on one thread); a picture or page that yields fewer than 20 letters gets a second Tesseract pass (`--psm 6`); the same file read twice is read once (also for two tabs at once); at most two files are read at once (more wait, and a flood is told "busy" instead of hanging); scanned PDFs are read up to 5 pages (`OCR_MAX_PAGES`) with a note when there are more; a page is stopped after 60 s (`OCR_PAGE_TIMEOUT_MS`). A benchmark on made-up scans showed the drawing resolution barely matters on clean pages, so it was kept moderate for speed.
- **Windows:** `TESSERACT_PATH` / `POPPLER_PATH` (a folder or the program) name the programs when they are not on the PATH, and on Windows the usual folders (Program Files, `C:\`, the user folder, Downloads, Desktop) are searched for folders named *tesseract* or *poppler*. Simple install steps are in the README.
- **Groq** is unchanged: it receives only the text read here, after the same privacy filter, and only when the Cloud AI switch is on. Known limit of that filter (not changed): it hides ID numbers by pattern, so a number that OCR misreads (for example a passport letter read as a digit) may not be hidden. It is best-effort, as the README says.

## 6. Calendar-period questions in the assistant
`next week / next month / next year` used to mean a rolling window; they now mean the next calendar period (Monday to Sunday, the whole month, the whole year), also `this/last week/month/quarter/year`, `in January`, `in March 2027`, `in 2027`, `in Q1`, `by March 2027`, `by the end of the month`. The answer states where the period starts and ends. A period already over says so. Two months or two years in one question ("between March and June") and phrases it cannot read ("before my trip", "the weekend", "Diwali") are named in the answer, with the 90-day window that was used instead, instead of being silently turned into 90 days. A month that is part of a record's name ("Bank statement (Oct)"), "may" as a verb and "June's" are not read as dates.

## 7. Smaller things
- The test for the rental-agreement summary no longer hard-codes a date (the demo's dates move every day).
- Tests/sweeps that load server modules now point the data folder at a throwaway one, so nothing creates `data/` in the project.

## 8. Tests and checks run on this copy
All run on this copy (Chromium for the browser checks; Groq and Google sign-in are local stand-ins; Tesseract and Poppler are the real programs):
- `npm test`: **16 suites, 2,014 checks, 0 failed** (access 71, api 821, security 246, checkin 54, letters 50, engine 138, ai 67, reminders 18, assistant 91, assistant-accuracy 140, demo 39, **loading 34, scenario-ai 58, explain 47, ocr-local 73, calendar-period 67** (the last five are new; `ocr-local` replaces the Google Cloud Vision suite `ocr-switch`)).
- Browser end-to-end `tests/e2e.test.js`: **158 / 158**.
- `tools/sweep/stress.js` (stuck loading: rapid navigation, back/forward, hung and failing requests, 10 tabs, slow network and CPU, rapid dialogs, a random-click run, offline and back): **66 / 66** (before the fixes: 21 of 28).
- `tools/sweep/api-fail.js` (20 pages as owner, admin and contact, with each page's own data requests failing, then hanging for 24 s): **46 / 46**, including that "Try again" fills the page in once the server answers, with no reload.
- `tools/sweep/scenario-ui.js` (Describe what happened; 1366x768, 1920x1080, 390x844, light and dark; Groq on, off and failing; slow reply and Cancel; no internet and Try again; repeated clicks; two tabs): **202 / 0**.
- `tools/sweep/explain-ui.js` (Explain on five pages and the assistant's links, three sizes): **78 / 0**.
- `tools/sweep/ocr-ui.js` (Settings has no Google OCR switch; the upload steps for a picture, a text PDF, a scanned PDF and a blank page; manual entry; Tesseract and Poppler missing; a slow stand-in Tesseract for Cancel, the same file three times and two tabs; no internet and Try again; three sizes): **103 / 0**.
- `tools/sweep/final-pass.js` (landing, dashboard, Atlas, upload, assistant, emergency hub at 3 sizes in dark and light: overflow, errors, layout shift): no issues.

## 9. Not verified (please read)
- **Real Groq** (the build computer cannot reach `api.groq.com`): everything above was tested against a local stand-in that is not a model (this includes sorting an uploaded file after it is read here). Run `npm run ai:check` on your own network.
- **Windows:** Tesseract and Poppler were tested for real, but on Linux and with made-up documents. The Windows install steps come from the installers' own pages, and the Windows folder search was tested with a Linux copy of that folder layout, not on a real Windows computer.
- Real browser back/forward-cache restore, Safari and Firefox, real phones, your own hardware speed, the Docker files, a real mail server.
- Old audit rows keep the wording they were written with.
