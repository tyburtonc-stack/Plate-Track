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
   `index.html` ~3687). Reopen the app and it's gone, with no message. Smaller photos do save,
   but then fill the storage your job records need. Shrink the photo (or don't keep it) like
   job screenshots, and warn when storage is full.
3. **Restore and "Remove import" don't stick when signed in (code).** Deleting locally without
   recording the cloud deletes means the next sync brings the entries back (`impRemove`,
   restore from backup).
4. **The AI worker has no per-user limit (code).** Anyone can sign up and use it without limit,
   with any prompt, on the most expensive model. The "5 free chats" limit is only stored in the
   browser. Add a per-user daily cap in the worker, fixed prompts for scans, and a cheaper
   model for receipt and job scanning.

### Wrong figures
5. **Expenses default to "Reimbursed: YES" (tested).** The built-in companies have no expense
   settings, so fuel, tolls, parking and so on are saved as reimbursed unless you flip the switch
   each time, including scanned receipts. Reimbursed expenses don't count against profit, so
   the tax estimate comes out too high. Ask once per company (or default to "My cost").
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

## 4. Design changes worth doing before launch
- **Open on Jobs, not the money dashboard.** The driver's next action is "start/scan a job".
  Overview becomes "Money" (or "Earnings").
- **One way to start a job.** The + button, the "Start a job" box on Jobs, and the chooser all do
  the same thing. Keep +.
- **Shorter job form.** Company, amount, date, ref first; times, miles, reg, postcodes and notes
  under "More details" (scans fill them anyway). Today it's a long scroll.
- **Job page has too much fixed chrome.** Header + Add pay/expense on top, and two rows of five
  buttons at the bottom (Abort, Complete, Note, Edit, Copy), leave a small window for legs and
  entries. Put Edit/Copy/Abort/Note in a "⋯" menu, keep one main button (Complete).
  Net is shown twice (tile and "Net Income" box).
- **Settings live in a sensible place.** Account, Companies, Income types, Name and Diagnostics
  sit at the bottom of Insights under "Export & Reports" and again in the profile panel. Make
  the profile panel the one Settings screen.
- **Label the top icons** (profile, AI, search, notes, bell) or cut them to two.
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
