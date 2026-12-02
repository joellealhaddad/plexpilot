# How the build responds to the proposal reviews

Five reviews (59, 54, 68 ×2 weight, 58, 70 / 80). This maps each recurring comment to what changed in the product, so you can point to it in the demo, report and oral defense.

| Reviewer concern | Raised by | What the app does about it | Where |
|---|---|---|---|
| **One wrong calculation or date window destroys trust / legal liability** | 4 of 5 | Rules in one file, tested against the government's own worked examples and the TAL's June 30 → Jan 1–Mar 31 rule. Every result shows its rules version. Future rates are labelled **provisional**. Room windows are rounded to the safe side. | `public/js/rules-qc.js`, `test/rules.test.js` |
| **Terms of service need disclaimers** | Reviewer 4 | Terms page: not legal advice, not TAL-affiliated, landlord is responsible. Terms must be accepted at sign-up (stored with a timestamp). Print is locked until the landlord confirms they checked the figures. | `public/terms.html`, `src/auth.js`, `views/notice.html` |
| **Tenant privacy with no privacy-law plan** | Reviewers 2, 5 | Data minimization (tenant name only, optional, no contact/SIN/banking). Named person in charge, export-my-data, delete-my-account (password re-check, also kills all sessions). Honest note about the cross-border transfer assessment before commercial launch. | `public/privacy.html`, `src/api.js` (`/account/*`) |
| **Render storage issue, host not chosen** | Reviewers 2, 5 | Decided: Render + persistent disk via `DATA_DIR`. Atomic, serialized writes so a crash can't corrupt a file. The server refuses to start on a corrupt file instead of silently wiping it. | `render.yaml`, `src/db.js` |
| **Can't grow beyond Quebec** (scored 1/5 by weighted reviewer) | Reviewers 2, 3, 4, 5 | Province logic isolated behind a 3-function interface; README explains the Ontario path. Worth one paragraph in the report. | `rules-qc.js`, README "future work" |
| **Moat = only switching costs** | Reviewers 1, 2, 4 | Renewal history accumulates year over year per lease (rent, outcome, notice dates): the record a landlord would lose by leaving. Data export stays available because trust matters more than lock-in. | `POST /api/leases/:id/renew` |
| **Landlords may not renew yearly** | Reviewer 5 | Dashboard leads with "$ per year at stake in open windows", the value shown at the moment of use. | `GET /api/dashboard` (`kpi.atRiskPerYear`) |
| **Rules go out of date** (one wrong rate destroys trust) | Reviewers 1, 4 | The yearly TAL rates, the major-work rate and the alert threshold are defaults, not constants. Each landlord updates them in Settings (validated in the browser AND on the server, with overlap checks) and can reset to the defaults. | `/settings`, `validateSettings()` in `rules-qc.js`, `/api/settings` |
| **Notice-window logic is hard to test in a term** | Reviewer 2 | 11 date tests incl. month-end clamping, leap years, indeterminate leases and rooms. | `test/rules.test.js` |

Not addressable in code (for the report): landlord interviews / evidence of demand, CORPIQ partnership, legal review budget.

## Security measures you can demo live

1. **Per-user isolation:** log in as two users and paste one user's lease URL into the other's browser → "Lease not found" (404).
2. **XSS:** name a building `<img src=x onerror=alert(1)>`. It displays as text (`textContent` everywhere + Content-Security-Policy).
3. **Server-side validation:** `curl` a negative rent → 400 with a field error. The client can't bypass it.
4. **Brute force:** 5 wrong passwords → 429 for 15 minutes.
5. **Session fixation / stale session:** session ID regenerated at login. A deleted account's cookie stops working immediately (this was a real bug found while testing; it makes a good AI-log entry).
6. **CSRF:** a form-encoded or cross-origin POST to the API → 415 / 403.
7. **bcrypt's 72-byte limit:** longer passwords are rejected, not silently truncated.
