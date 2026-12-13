# Correction pass (12 Dec 2026)

Scope: the issues found by testing the running backend with the seeded Ananya demo account. No new features, no architecture or design change.

## What was fixed

| # | Finding | Fix | Where |
|---|---|---|---|
| 1 | "Which documents expire in the next 7 days?" answered with the passport (41 days away) | The requested range is applied before any record is picked. Days, weeks, months, "this week/month/year", word numbers ("two weeks") all work. Expired items, coming deadlines, expiries and renewals are separate lists; an empty range says "Nothing expires in the next 7 days (to 19 Dec 2026)" and names the next one. | `server/assistant.js` (`parseRange`, `SK.expiring`, `datedItems`) |
| 2 | "Which accounts have no nominee?" → "did not find that" | Every nominee question goes to the nominee skill: who has one, who is missing, where to add one, for policies, accounts, documents or all records. | `SK.nominees`, `route2` |
| 3 | "Which policies have no nominee?" also listed Provident fund (EPF) | Policy questions return insurance policies only, account questions accounts only; "records" covers everything that can name a nominee. Records that cannot take a nominee (home, critical illness, personal accident) are named, not counted as missing. | `SK.nominees` |
| 4 | Policies with no end date counted as active | A policy is **active** only when a valid-until or renewal date on file has not passed. Otherwise: Expired, Renewal overdue, or **Status unknown**. | `SK.policies`, `SK.status`, `statusOf` |
| 5 | The audit log stored the first 60 characters of each question | Audit rows now say only `topic: insurance`, `topic: dates` and so on. Clear history and sign-out drop chat memory (tested). Rows written by earlier versions are left as stored, because rewriting would break the tamper-evident chain. | `server/assistant.js`, `server/api_app.js`, `server/seed.js`, `public/assets/js/actions.js` |

Found while testing 125 questions and fixed: counts ("how many documents/policies/accounts/contacts"), "is my X active?", "when is my next renewal?", expiry vs renewal of the same document, Aadhaar → National ID, "who can see my will", "who can open my insurance papers if something happens to me", "what would Meera be able to see", "show me my passport" (opens the record), summaries of form-like documents (real key facts instead of header lines), "12 months" no longer matching "Class 12 marksheet", a term the document never uses ("lock-in period") is "not found" instead of a loosely related sentence, a suggested question that always came back "not found" was replaced, and suggestions no longer repeat the question just asked.

## Test results (all run on the final code, in this build environment)

- `npm test`: 11 suites, 0 failed, 1,735 checks (access 71, api 821, security 246, check-in 54, letters 50, engine 138, ai 67, reminders 18, assistant 91, **assistant-accuracy 140 (new)**, demo 39).
- Browser e2e: 158 / 158.
- Final browser sweep (`node tools/sweep/final-pass.js`): landing, dashboard, Atlas, upload button, assistant and emergency hub at 1366×768, 1920×1080 and 390×844, light and dark: 60 views, no sideways scroll, no spilled elements, no console or request errors, layout shift ≤ 0.02, and the assistant gave the right answers at every size.

## Not verified

- Real Groq behaviour: this environment cannot reach `api.groq.com`. The cloud AI path is tested only against a local stand-in. The on-device answers above do not depend on it.
- Speed on real hardware; the numbers in the README come from headless Chromium with throttled CPU.
- Audit rows already stored by an older database keep their original question text (see finding 5). A demo reset rebuilds the demo log.
