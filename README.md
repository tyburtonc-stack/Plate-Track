# PlateTrack

> Income & expense tracker for UK self-employed trade plate drivers

PlateTrack is a Progressive Web App (PWA) that helps gig economy trade plate drivers manage their finances — tracking earnings across multiple companies, logging business expenses, monitoring mileage, reconciling payslips, and getting AI-powered financial insights.

---

## Where everything lives

| Folder / file | What it is |
|---|---|
| `index.html` | The app's source: the whole app in one file (stays at the top so the live links keep working) |
| `v2/` | The job-first layout and Making Tax Digital screen, added on top of `index.html` at build time |
| `site/` | The website: home, download and tutorials |
| `docs/` | **Built output only**, made by `npm run build`: GitHub Pages serves the app, v2 and the website from here. Don't edit by hand |
| `workers/ai/` | Cloudflare Worker `platetrack-ai`: receipt, job and payslip scanning and the AI assistant (deployed by GitHub Actions) |
| `workers/bank/` | Cloudflare Worker for Plaid bank feeds (sandbox only, not deployed) |
| `workers/hmrc/` | Cloudflare Worker for HMRC Making Tax Digital (sandbox; not deployed). Setup steps: `plans/hmrc-mtd.md` |
| `supabase/` | SQL to run in the Supabase SQL editor (Row Level Security, job details column) |
| `plans/` | Planning: `BACKLOG.md` (priorities), `LAUNCH_PLAN.md` (launch review of the job-first app), `COMPETITOR-REVIEW.md` (feature plan), `hmrc-mtd.md` (HMRC sandbox setup) |
| `test/` | Browser tests (`npm test`) |
| `.github/workflows/` | Tests on every pull request; AI worker deploy on `main` |
| `assets/`, `manifest.json`, `sw.js`, `apple-touch-icon.png` | Icons, home-screen manifest and offline service worker |

Live links: [app](https://tyburtonc-stack.github.io/Plate-Track/) · [v2 (job-first)](https://tyburtonc-stack.github.io/Plate-Track/v2/) · [website](https://tyburtonc-stack.github.io/Plate-Track/site/)

---

## Features

### Income Tracking
- Record earnings per job with company, income type, start/end times, miles, and vehicle registration
- Customisable income types (Delivery, Waiting Time, Charging Time, Bonus, and user-defined)
- Postcode-to-postcode mileage calculation via Postcode.io

### Expense Management
- 15 expense categories covering fuel, travel, EV charging, tolls, cleaning, parking, hotel, and more
- Reimbursed vs. non-reimbursed tracking per category
- Link expenses to specific job references
- Receipt photo capture with automatic OCR (Claude Vision API)

### Jobs Overview
- Per-job profit summary (income minus deductible expenses)
- Long-press drag-and-drop card reordering
- Company colour-coded cards

### Payslip Cross-Check
- Upload payslip images for OCR parsing via Claude Vision
- Match extracted line items against logged income/expenses
- Reconcile discrepancies across a custom date range
- A job logged without its real ref (none, or a stand-in v2 gave it: the reg, or an older `PT-XXXXX`) matches a payslip line when it's the only job with that company and amount; ticking off paid jobs then gives it the payslip's ref
- `test/payslip.test.js` covers the matching

### Analytics & Insights
- Monthly/weekly profit charts (SVG donut and bar charts)
- Category expense breakdowns
- UK tax estimate (income tax + National Insurance)
- Allocation dashboard — split earnings into Tax, Invest, Bills, and Spendable buckets

### AI Assistant
- Chat interface powered by Claude API (via Cloudflare Workers proxy)
- Contextual financial advice, spending summaries, and tax planning
- Smart Actions: quick prompts for spending review, receipts, and tax tips

### Cloud Sync & Authentication
- Optional Supabase account for cross-device sync
- Offline-first: all data persisted in localStorage, synced when online
- Receipt images stored in Supabase Storage (with local base64 fallback)

### Import
- Add income and expenses from Excel (`.xlsx`), CSV, cells pasted from a spreadsheet, or notes
- Finds the heading row, matches columns to PlateTrack fields (changeable), and reads UK dates, £ amounts and Excel date/time cells
- Review screen before anything is saved: rows already in PlateTrack are unticked, rows missing a date or amount are flagged
- Expense categories worked out from the text (e.g. "Shell diesel" → Fuel); reimbursed from the text, a Reimbursed column or company settings
- "Sort out with AI" turns messy notes into rows via the AI worker (signed-in users)
- Recent imports can be removed again from the Import screen; this deletes only the entries that import added, on the device and in the cloud (the list syncs via `users.job_meta`)
- `.xlsx` is read in the browser (unzipped with `DecompressionStream`), with no library and no network needed

### Other
- CSV export of income and expenses (imports back in unchanged)
- Dark / Light / Gold / Purple / Blue themes
- Installable PWA (iOS & Android home screen)
- Free tier: 10 income + 10 expense entries; Pro unlocks unlimited

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML5 / CSS3 / JavaScript (no framework, no build step) |
| Database | Supabase (PostgreSQL) |
| Auth | Supabase Auth (JWT, email/password) |
| File Storage | Supabase Storage |
| AI / OCR | Claude API via Cloudflare Workers (`platetrack-ai.tyburtonc.workers.dev`) |
| Geocoding | Postcode.io REST API |
| Deployment | Single `index.html` — host anywhere |

---

## Architecture

```
Browser (PWA)
├── index.html          ← Entire application (~4,700 lines)
│   ├── CSS             ← Theming, responsive layout, animations
│   └── JavaScript      ← Business logic, UI rendering, API calls
│
├── localStorage        ← Primary offline store (income, expenses, settings)
├── sessionStorage      ← Temporary backup fallback
│
├── Supabase            ← Cloud sync (when logged in)
│   ├── PostgreSQL      ← users, income, expenses tables
│   └── Storage         ← Receipt JPEG images
│
└── Cloudflare Worker   ← Serverless AI proxy
    └── Claude API      ← Receipt OCR, payslip parsing, chat assistant
```

**Offline-first design:** All reads and writes go to localStorage first. When the user is authenticated, data is pushed to / pulled from Supabase on login and periodically thereafter.

---

## Database Schema

### Table: `users`
| Column | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `email` | TEXT | |
| `name` | TEXT | Display name |
| `companies` | JSONB | Array of company config objects |
| `income_types` | JSONB | Array of custom income type strings |
| `job_meta` | JSONB | `{jobs, notes}`: job statuses/notes and quick notes. Add with `supabase/job-meta.sql` |
| `created_at` | TIMESTAMP | |

### Table: `income`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT | Client-generated |
| `user_id` | UUID | Foreign key |
| `date` | DATE | |
| `company` | TEXT | |
| `income_type` | TEXT | |
| `amount` | NUMERIC | GBP |
| `job_ref` | TEXT | Optional |
| `start_time` | TEXT | HH:MM |
| `end_time` | TEXT | HH:MM |
| `miles` | NUMERIC | Optional |
| `registration` | TEXT | Vehicle plate |
| `start_postcode` | TEXT | |
| `end_postcode` | TEXT | |
| `description` | TEXT | |
| `created_at` | TIMESTAMP | |

### Table: `expenses`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT | Client-generated |
| `user_id` | UUID | Foreign key |
| `date` | DATE | |
| `category` | TEXT | See categories below |
| `amount` | NUMERIC | GBP |
| `company` | TEXT | Optional |
| `job_ref` | TEXT | Optional |
| `receipt` | TEXT | Receipt reference number |
| `description` | TEXT | |
| `receipt_image` | TEXT | Supabase storage path or empty |
| `created_at` | TIMESTAMP | |

### Storage Bucket: `Receipts`
```
Receipts/{userId}/{expenseId}.jpg
```
Images are compressed client-side (max 1200px, JPEG 0.82 quality) before upload. A photo is deleted from the bucket when its expense is deleted or the photo is removed; a delete made offline is retried on the next sync (`pt_pending_receipt_deletes`).

---

## Key Data Models

### Income Entry
```javascript
{
  id, date, company, incomeType, amount,
  jobRef, startTime, endTime, miles,
  registration, startPostcode, endPostcode, description
}
```

### Expense Entry
```javascript
{
  id, date, category, amount, company,
  jobRef, receipt, description, receiptImage
}
```

### Company
```javascript
{
  name: "BCA",
  paletteIdx: 0,          // index into 7-colour palette
  expenseDefaults: {
    travel: true, fuel: true, ev: false,
    tolls: true, cleaning: false, parking: true, hotel: false
  }
}
```

### Allocation
```javascript
{ invest: 20, bills: 10 }   // percentages; remainder = spendable
```

### Goal
```javascript
{ active: true, type: "weekly" | "monthly", amount: 500 }
```

### Payslip
```javascript
{
  image: "<base64>",
  manualTotal: "450.00",
  status: "done" | "scanning" | "error" | "",
  periodFrom: "YYYY-MM-DD",
  periodTo: "YYYY-MM-DD",
  items: [{ ref, description, company, amount }]
}
```

---

## Navigation

| Tab | Name | Function | Description |
|---|---|---|---|
| 0 | Dashboard | `rDash()` | Today/week/month income, job cards, allocations, goals |
| 1 | Jobs | `rJobsOverview()` | Per-job profit with drag-and-drop reordering |
| 2 | Expenses | `rExpenses()` | Expense list, category filter, receipt viewer |
| 3 | Insights | `rSummary()` | Annual P&L, tax estimate, payslip cross-check |
| 4 | AI | `rAI()` | Claude chat assistant |

---

## Expense Categories

```
Travel (Reimbursed)      Travel (Not Reimbursed)
Fuel (Reimbursed)        Fuel (Not Reimbursed)
EV Charging (Reimbursed) EV Charging (Not Reimbursed)
Tolls (Reimbursed)       Tolls (Not Reimbursed)
Cleaning (Reimbursed)    Cleaning (Not Reimbursed)
Parking (Reimbursed)     Parking (Not Reimbursed)
Hotel (Reimbursed)       Hotel (Not Reimbursed)
Other
```

Travel sub-types: Train, Bus, Uber, Taxi, TFL, Tube, Ferry, Other

---

## Authentication

PlateTrack uses Supabase JWT authentication (email + password).

**Flow:**
1. User signs up → Supabase creates auth user and row in `users` table
2. User signs in → receives `access_token` + `refresh_token`
3. Session persisted in `localStorage` (`pt_sess`)
4. All cloud API calls carry `Authorization: Bearer {access_token}`
5. Tokens auto-refresh on 401 responses
6. Sign out clears the in-memory session

Authentication is **optional** — the app runs fully offline without an account.

---

## Configuration

### Feature Flags (in `index.html`)
```javascript
PUBLIC_BUILD = false         // true = public prototype mode
FREE_INCOME_LIMIT = 10       // max free tier income entries
FREE_EXPENSE_LIMIT = 10      // max free tier expense entries
```

### LocalStorage Keys
| Key | Contents |
|---|---|
| `pt9` | Serialised `DB` object (income, expenses, jobOrder, jobs, notes) |
| `pt_last_backup` | Timestamp of the last JSON backup (drives the backup reminder) |
| `pt_exp_render` / `pt_exp_safe` | Expenses tab crash breadcrumb / safe-mode flag |

Receipts saved while signed out are stored in IndexedDB (`platetrack` → `receipts`) and referenced from the expense as `idb:<key>`.
| `pt_companies` | Array of company config objects |
| `pt_income_types` | Array of income type strings |
| `pt_name` | User display name |
| `pt_payslip` | Payslip state (image, dates, items) |
| `pt_alloc` | Allocation percentages |
| `pt_goal` | Goal settings |
| `pt_ai_msgs` | AI chat history |
| `pt_pro` | `"true"` if Pro unlocked |
| `pt_sess` | Supabase session token |
| `pt_theme` | `"dark"` or `"light"` |
| `pt_color_theme` | `"purple"`, `"gold"`, or `"blue"` |

---

## Getting Started

PlateTrack requires no installation or build step.

1. Open `index.html` in any modern mobile or desktop browser
2. (Optional) Install as a PWA — tap **Add to Home Screen** on iOS/Android
3. Start logging income and expenses
4. Create a free account to enable cloud sync across devices

---

## Development

`index.html` is the source; `docs/` is the minified build that GitHub Pages serves.

```
npm install
npm run build   # minify index.html into docs/ and stamp the service worker cache version
npm test        # build, then run the browser tests in test/ (headless Chromium via Playwright)
```

Always commit the rebuilt `docs/` alongside changes to `index.html`.

### v2: job-first layout (in progress)
`npm run build` also builds a second version of the app into `docs/v2/`, served at `/Plate-Track/v2/`. It is `index.html` plus `v2/jobfirst.js` and `v2/jobfirst.css`, which change only the layout: Overview (the old Home dashboard) is the first tab and Jobs the second, **+** starts a new job (scan the job sheet or type it in), saving a job opens its job page, and the job page has **+ Add pay** and **+ Add expense** at the top (the expense form's own camera button reads receipts).

- The current app at `/Plate-Track/` is built exactly as before; v2 never changes `index.html`.
- Both versions use the same records (`pt9` and the Supabase account), so either can be used on the same data.
- To drop v2, delete `v2/` and the `v2Html` step in `build.js`. To make v2 the main app, move its changes into `index.html`.
- **Legs:** a job or route can have several legs (one per car), each with registration, collection, delivery, times and miles. Pick screenshots when scanning a new job or under **+ Add leg** (route cards or Engineius Route Details pages; all sent in one AI request, up to 6 per request), or type them in. The job page shows getting there, travel between legs, carryovers and getting home, each with an Add travel / Add hotel button. A single leg can be aborted (code and reason optional) while the rest of the job carries on: it's struck through, left out of miles and travel, and offers Add abort fee; Reinstate undoes it. A job without the company's ref uses its registration as the ref (marked `tempRef` in `DB.jobs`; the job date is added if another job already uses that reg, e.g. `LC21PDZ-0411`); saving the company's ref moves the job's income, expenses and legs to it. Older `PT-XXXXX` refs switch to the reg when v2 starts. The Jobs tab has a search box (reg with or without a space, leg regs, refs, postcodes, places). Legs are stored in `DB.jobs[ref].legs` (synced via `users.job_meta`); the current app ignores them.
- **Jobs list:** each job shows orange expense and green reimbursed pills; swipe a job left to delete it (its pay entries, legs and status go; its expenses stay). A banner lists this tax year's expenses of £10 or more with no receipt photo (Add photo, or No receipt to dismiss on that device).
- **Job page:** Pay / Expenses / Net / Miles at the top, and **Copy job** (same company, pay, route and legs; today's date, no ref, no expenses). Pay and expenses are listed one entry per row (expenses as −£, total matching Net, reimbursed noted separately); tap a row to edit that entry, and saving, cancelling or deleting comes back to the job page. **Edit Job** and **Copy job** always use the job's own entry (the first logged for it), not pay added later such as waiting time or an inspection. A new ref typed into Edit Job moves the job's other pay, expenses and legs with it; a new ref on an extra pay entry moves only that entry.
- v2 reads job screenshots but doesn't store them in the job record (they were never uploaded and filled up the phone's storage).
- **Making Tax Digital** (`v2/mtd.js`, `v2/mtd-hmrc.js`, Insights card, and on Overview once MTD starts within a year): when MTD applies from logged income (2024/25 over £50k → 6 Apr 2026, 2025/26 over £30k → 6 Apr 2027, 2026/27 over £20k → 6 Apr 2028); each quarter's figures and the cumulative year-to-date totals an update sends (standard or calendar quarters); expenses in HMRC categories (car, van and travel / other; reimbursed left out); deadlines with a countdown; CSV for an accountant. When HMRC is connected through `workers/hmrc`, Submit sends the year-to-date figures after a confirmation step and the Sent tick is replaced by HMRC's status. Until then the Sent tick stays. Setup for Tyler: `plans/hmrc-mtd.md`. `test/mtd.test.js` and `test/mtd-hmrc.test.js` cover it.
- `test/v2.test.js` covers the v2 flow.

### Website
`site/` is the PlateTrack website, served at `/Plate-Track/site/`: a home page, a **Download** page and **Tutorials**. It's plain HTML/CSS/JS with no build of its own; `npm run build` copies it into `docs/site/`.

- **Download** opens the v2 app (`/Plate-Track/v2/`) and shows how to add it to the home screen on iPhone, Android or a computer, opening the steps for the visitor's device. There's no app store version; the QR code (`site/img/qr-app.svg`) opens `https://tyburtonc-stack.github.io/Plate-Track/v2/`.
- **Tutorials** has eight step-by-step guides for v2, each step with a real screenshot. The screenshots in `site/img/*.jpg` come from the built app with made-up data: after changing a screen, run `npm run build` and then `npm run site:screenshots`, and check the tutorial text still matches.
- The service worker leaves `/Plate-Track/site/` to the network, so a website page is never cached in place of the app page used offline.
- `test/site.test.js` checks every link, image and tutorial anchor, the device detection, the Download button and the phone layout.

### Supabase security
`supabase/rls.sql` turns on Row Level Security so each signed-in user can only read and change their own `users`, `income` and `expenses` rows and their own files in the `Receipts` bucket. Run it once in the Supabase SQL editor; it is safe to re-run.

### HMRC worker
`workers/hmrc/` is the Cloudflare Worker for Making Tax Digital. It handles HMRC sign-in, keeps each user's HMRC tokens encrypted in Supabase (`supabase/hmrc.sql`), and sends quarterly updates, calculations and the tax return. It is aimed at the HMRC sandbox and is not deployed by this repo yet. `cd workers/hmrc && npm test` runs its tests. What Tyler still needs to do is in `plans/hmrc-mtd.md`.

### AI worker
`workers/ai/` is the Cloudflare Worker behind receipt/payslip scanning and the AI assistant. It only serves signed-in users calling from the app's own site, fixes the model (Claude Opus 5.5, effort `medium`, server-side refusal fallback) and output limit server-side, returns only the answer text (Opus 5.5 replies start with thinking blocks), and keeps the Anthropic key as a worker secret. The **Deploy AI worker** GitHub Action deploys it on every change to that folder on `main` (repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `ANTHROPIC_API_KEY`). `cd workers/ai && npm test` runs its tests.

Ideas for later live in `plans/BACKLOG.md`; the launch review is `plans/LAUNCH_PLAN.md`.

### UK Tax Calculations
Estimates use each tax year's own HMRC rates for England, Wales & NI (`TAX_RATES` and `ukTax()` in `index.html`, 2021/22 onwards; later years use the latest rates). Tax years run 6 April–5 April and are worked out from the date text, so time zones can't shift an entry. `test/figures.test.js` checks every figure against hand-worked HMRC answers. For 2026/27:
- Personal Allowance: £12,570, reduced by £1 for every £2 of profit over £100,000
- Basic Rate (20%): first £37,700 of taxable income
- Higher Rate (40%): up to £125,140
- Additional Rate (45%): above £125,140
- Class 4 National Insurance: 6% on profits between £12,570 and £50,270, 2% above
