# Launch plan (job-first version)

Review of the job-first app (`v2/`, served at `/Plate-Track/v2/`), 1 December 2026.
Everything below was checked by running the built app in a phone-sized browser (390×844) and
reading the code. "Tested" means seen happening in the app; "code" means found by reading
the code and not reproduced.

The launch is the job-first app only. Everything taken out for launch is listed under
**Parked for later updates** at the bottom, with where its code lives, so it can come back.

## What works (tested)
- All 93 automated tests pass (`npm test`).
- New job by hand → job page opens; Add pay / Add expense from the job page come back to it.
- Scanning: two route screenshots read as one job: legs in task order, carryover picked up
  (collected 2 Dec → delivered 3 Dec), miles added up (43 + 194 = 237), company, ref and start time
  filled. Receipt scan fills amount, date, receipt ref and description, and links to the job.
- Legs: add by hand, travel between legs and "getting there / getting home" buttons, abort.
- Job status (Complete, Abort with code and reason), swipe left to delete (expenses kept).
- Search by reg with or without a space; 171 jobs open in about 0.2 s and filter instantly.
- Insights totals, tax estimate, Self Assessment report, CSV export, JSON backup, restore
  (replaces everything after a confirm), and re-importing an exported CSV (spots the duplicates).
- Making Tax Digital page: thresholds, quarters, deadlines, CSV.
- Reopening the app with no signal (service worker).
- Supabase: Row Level Security is on for every table (checked in the live project).

## 1. Bugs to fix before launch

**Update 22 December 2026.** Fixed: 1, 3, 4 (daily limits), 7, 8, 10, 14, 15 and the sign-in box opening
over a form (17). Part fixed: 2 (payslip photos are now kept, but still only on that phone) and 9 (spaces
around a ref are trimmed; capitals must still match). Tests: `test/data-safety.test.js`.

### Data safety (fix first)
1. **Two phones on one account undo each other's work (tested).** Phone A edited a job to £95,
   deleted another job and added a leg. Phone B, left open since earlier, then logged a £10
   fuel expense, and the cloud went back to £80, the deleted job came back, and the leg was
   gone. Any phone signing in after that gets the old data. Cause: the app only downloads at
   start-up, and every save uploads the phone's whole copy (`supaPushAll`) plus all job
   details as one block (`supaJobMetaPush`). Fix: download and merge before each upload and
   when the app comes back on screen; upload only changed rows; merge job details per job.
2. **Payslip photos aren't saved (tested).** A normal 4.8 MB phone photo scans and shows, but the
   payslip is not stored (browser storage is about 5 MB and the photo is kept full size,
   `index.html` ~3687). Reopen the app and it's gone, with no message. Even when they do save,
   payslips live only on that phone (`pt_payslips`): not in the account, not on other phones, not
   in Download Backup. Keep only what was read from the photo (dates, lines, net pay), sync it
   with the job details, and upload the photo to cloud storage like receipts if it's wanted.
3. **Restore and "Remove import" don't stick when signed in (code).** Deleting locally without
   recording the cloud deletes means the next sync brings the entries back (`impRemove`,
   restore from backup).
4. **The AI worker has no per-user limit (code).** Anyone can sign up and use it without limit,
   with any prompt, on the most expensive model. The "5 free chats" limit is only stored in the
   browser. Add a per-user daily cap in the worker, fixed prompts for scans, and a cheaper
   model for receipt and job scanning.

### Wrong figures
5. **Reimbursed starts as "YES" until you set it up (tested).** Profile → Manage companies →
   a company's reimbursed settings work (tested: BCA Fuel set to Not Reimbursed gives Fuel (Not
   Reimbursed), from the job page and from the Expenses tab). But every company starts with every
   category on "Reimbursed", and an expense with no company is always "Reimbursed". A new user who
   never opens that screen has fuel, tolls etc. left out of their costs, so the tax estimate is
   too high. Start new companies on "Not reimbursed" (or ask once), and show the screen in setup.
6. **Overview lists one job twice (tested).** A job with delivery pay and waiting time shows as two
   cards under "Today's jobs", each with the job's full expense pill. The Jobs tab shows it
   correctly as one job.
7. **Add pay on an older job uses today's date (tested).** Waiting time added to a 1 Oct job was
   dated 25 Oct, so it counts in the wrong week/month (or tax year), and the job jumped to the
   top of the list showing 25 Oct. Use the job's date; the card should show the job's own date.
8. **Pay added soon after a job can become "the job" (tested: 6 of 12 times when added within
   about 1 second; not seen with a 10-second gap).** IDs are time + a random number up to 10 s
   (`newid`), and the lowest ID is treated as the job, so Edit Job / Copy job can open the waiting
   time instead. Use a counter or a creation timestamp for ordering.
9. **Job refs must match exactly (tested).** An expense linked to `j-1234-abcd ` doesn't join job
   `J-1234-ABCD`. Trim and upper-case refs.
10. **Negative amounts save (tested)**, e.g. −£50 income.

### Broken actions and messages
11. **Copy job then Cancel leaves a duplicate job (tested).** The copy is saved before the form opens.
12. **Company or income type with an apostrophe can't be picked (tested)**, e.g. "Dave's Cars":
    the button throws a JavaScript error.
13. **Saving before a scan finishes loses the scan (tested):** no ref, no legs, no message.
14. **A failed scan says "Scan complete — fill in fields manually" (tested)**, hiding the real
    reason (e.g. AI overloaded, or not signed in).
15. **Toasts show code (tested):** "&#x2705; 95.7 miles…" (miles calculator and bank feed).
16. **Slow signal blocks the whole app (tested):** the Plaid script in `<head>` loads first;
    with it taking 8 s, the app was unusable for 8 s. Remove it (bank feeds are parked).
17. **Sign-in box pops up 1.5 s after every app open while signed out (tested)**, even over a
    form you've already started (`index.html` ~6655). Show it once, or after the first job.
18. **Password reset link opens the old app** (`PASSWORD_RESET_URL` → `/Plate-Track/`) (code).
19. **Paywall says "In the live App Store version…"** (`handleSubscribe`/`handleRestore`) (code).
20. Removing a company that still has jobs is allowed; those jobs then show no selected company
    in their forms (tested). Warn, or offer to rename instead.

### Smaller
21. The app ignores the phone's dark mode and always starts light (tested; no `prefers-color-scheme`).
22. The sign-in box's password placeholder "••••••••" looks like a saved password (tested).
23. Round top icons float over the figures when scrolling (tested).
24. MTD "Sent" ticks and "No receipt" dismissals are kept only on the phone (code).
25. A photo the browser can't read is sent to the AI as if it were a JPEG (code).
26. Money has no thousands separator (£17762.50).
27. The bell only says "No new notifications".
28. The Insights tip "BCA reimburses fuel, travel, cleaning… Always log these as Reimbursed" is
    hard-coded advice about one real company.

## 2. Must add before launch
- **Privacy policy and terms**, linked from sign-up; **ICO data protection fee**. Processors:
  Supabase (London region), Cloudflare, Anthropic.
- **Delete my account** and **download my data** (UK GDPR). Neither exists.
- **Custom domain + email** (Resend SMTP in Supabase) so sign-up and reset emails arrive.
- **Supabase Pro** (daily backups, never pauses).
- **Leaked-password protection** (Supabase flags it as off) and an 8-character minimum.
- **Protect signed-out data**: Safari can clear a website's data after 7 days unused unless it's
  added to the home screen. Ask people to sign in or add to home screen after their first job.
- **One app, one name**: make the job-first layout the main app (move `v2/` into `index.html`),
  retire the old layout, drop "v2" from the title and home-screen name.
- **Error reporting** (e.g. Sentry free tier) to hear about crashes on people's phones.

## 3. Take off for launch (see Parked)
- Bank feeds (Plaid) and the Plaid script. Only in test mode, and the database tables it
  needs don't exist.
- AI chat assistant (keep AI scanning of jobs, receipts and payslips).
- Free-tier limit and paywall.
- Money allocation buckets, streaks, milestone pop-ups (they appear over forms), sounds.
- Bell icon, Diagnostics screen.
- Colour themes other than dark and light.
- Old layout (`/Plate-Track/`) once everyone is on the job-first layout.

Keep: jobs, legs, carryover, scanning, expenses with receipts, missing-receipt nudge, search,
Overview, Insights with tax estimate, Making Tax Digital, import, CSV export, backup, sync.

## 4. Design changes (decided)
- **Open on Jobs.** The driver's next action is "start/scan a job". Overview becomes "Money".
- **Just the + button.** + opens the chooser (Scan job, Use screenshots, Enter manually, and add
  **Add expense** for costs not tied to a job). Remove the "Start a job" box from the Jobs tab;
  with no jobs yet, the empty list shows one "Scan your first job" button.
- **Settings behind the profile icon**, one screen, removed from the bottom of Insights:
  Account (sign in/sync, delete account, download my data) · Your work (companies and their
  reimbursed settings, income types, name) · Data (backup, restore, import, CSV export) ·
  Appearance (dark/light) · About (privacy policy, version, Diagnostics). Insights keeps only
  figures and reports (tax estimate, MTD, Self Assessment report).
- **Top bar: two icons, solid background.** Left: your initial in a circle (Settings). Right:
  Notes with a notepad icon (not a pencil). Bell and AI go (parked); search stays on the Jobs tab
  only. Solid background so icons don't float over figures when scrolling.

## 5. Design changes still worth doing
- **Shorter job form.** Company, amount, date, ref first; times, miles, reg, postcodes and notes
  under "More details" (scans fill them anyway).
- **Job page has too much fixed chrome.** Header + Add pay/expense on top, and two rows of five
  buttons at the bottom (Abort, Complete, Note, Edit, Copy). Put Edit/Copy/Abort/Note in a "⋯"
  menu, keep one main button (Complete). Net is shown twice (tile and "Net Income" box).
- **Same words everywhere**: tab "Insights" vs page title "Summary"; "Tax pot" (tax + NI, this
  year) vs "Est. Income Tax" (tax only, all years).
- Hide number spinners on amount boxes, style the Carryover tick box, stop tile text being cut
  off ("£37.00 reim...").

## Parked for later updates
Each idea stays in the code or in `BACKLOG.md` until it's picked up again.

| Idea | Where it is now | What it needs first |
|---|---|---|
| Bank feeds (Plaid) | `platetrack-bank-worker/`, `bankSectionHTML` etc. in `index.html` | Plaid production approval, run `supabase-migration.sql`, UK open-banking provider |
| AI chat assistant + Smart Actions | `rAI`/`aiSend`/`openSmartActions` in `index.html` | Server-side per-user limits, cheaper model, "not tax advice" wording |
| Paid plan (Pro) | `PUBLIC_BUILD`, paywall in `index.html` | Stripe Checkout + webhook, Pro status stored in Supabase |
| Money allocation (Tax/Invest/Bills) | `ALLOC`, `openAllocModal` | Decide if drivers want it |
| Income goals, streaks, milestones, sounds | `goalWidgetHTML`, `getStreak`, `checkMilestones`, `playIncomeSound` | Optional polish |
| Gold / Purple / Blue themes | `setTheme` | None |
| Notifications | `openNotifications` (placeholder) | Real content: weekly summary, MTD deadlines, missing receipts |
| Send MTD updates to HMRC | `BACKLOG.md` §3 | HMRC Developer Hub, fraud headers, recognised-software listing |
| Weekly summary notification | `BACKLOG.md` | Push notifications |
| App Store / Play Store versions | `BACKLOG.md` §4 | Native wrapper; store fees on subscriptions |
| Accurate road miles | `calcMilesFromPostcodes` (straight line × 1.25) | A routing API |
| Split `index.html` into modules | `BACKLOG.md` | Gradual, behind the tests |
| Payslip cross-check | Insights | Fix photo storage (bug 2) first; keep if you use it |
| Old layout | `index.html` at `/Plate-Track/` | Retire after moving users to the job-first layout |
