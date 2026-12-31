# Connecting PlateTrack to HMRC (Making Tax Digital)

This note is for Tyler. It explains what has been built, what you still have to do yourself, and what is still missing before HMRC will let real drivers file through PlateTrack.

Nothing in this change is live. The worker is not deployed, GitHub Pages is not updated until this pull request is merged, and no production HMRC credentials are used.

## What PlateTrack can do now

The Making Tax Digital screen in v2 still works out eligibility, quarterly figures, HMRC expense categories and the CSV, as before.

On top of that, a signed-in driver can:

1. Connect their HMRC account (Government Gateway / HMRC sign-in).
2. Enter their National Insurance number.
3. Load the self-employment business and the quarterly obligations HMRC holds.
4. Submit a quarterly update. PlateTrack shows the exact year-to-date figures first, then sends them.
5. See HMRC’s response. HMRC does not give a receipt number for a quarterly update (a successful send is “204 No Content”), so PlateTrack keeps HMRC’s correlation reference, the time, and the figures that were sent.
6. Ask HMRC for an in-year tax estimate, prepare the year-end calculation, and send the tax return, with a confirmation step.

Until HMRC is connected, each finished quarter still has the old **Sent** tick, so the records screen keeps working offline.

HMRC tokens are stored encrypted on the server. They are never put in the browser or in localStorage. The HMRC client secret lives only as a worker secret.

This is built against HMRC’s **sandbox** (test accounts). HMRC has stopped taking production requests for new 2026–27 quarterly-update products, so the target is **2027–28 onwards**. Cumulative updates (the year so far, not just that quarter) are what HMRC expects from 2025–26.

## What you must do yourself

You need an HMRC Developer Hub account. Nobody else can create this for you, because it is tied to your email and later to the production application.

### 1. Register and create a sandbox application

1. Go to [https://developer.service.hmrc.gov.uk](https://developer.service.hmrc.gov.uk) and sign in or register.
2. Open **Applications** and add an application. Choose the **sandbox**.
3. Give it a name such as `PlateTrack`.
4. Subscribe the application to these APIs (use the versions below, which were current in December 2026):
   - Business Details (MTD) **2.0**
   - Obligations (MTD) **3.0**
   - Self Employment Business (MTD) **5.0**
   - Individual Calculations (MTD) **9.0**
   - Self Assessment Individual Details (MTD) **2.0**
   - Test Fraud Prevention Headers **1.0**
5. On the application, add this **redirect URI**, exactly:

   `https://platetrack-hmrc.tyburtonc.workers.dev/oauth/callback`

   If you later put the worker on a different address, the redirect URI on the HMRC application, in `workers/hmrc/wrangler.toml`, and in the deployed worker must all match.
6. Open **Manage credentials** (or the application’s sandbox credentials page) and copy the **Client ID** and **Client secret**. Do not paste the secret into chat, email, or the git repo.

### 2. Create sandbox test users

In the Developer Hub, create an **individual** test user. HMRC will show a user ID, password, and National Insurance number. Keep those for testing. Sandbox sign-in does not use 2-step verification.

Create more than one test user if you can, so you can try a successful sign-in and a refused sign-in (“Do not grant authority”).

### 3. Store the HMRC tokens in Supabase

In the Supabase project, open **SQL Editor**, paste the contents of `supabase/hmrc.sql`, and run it. It is safe to run again.

That creates three tables. Row Level Security is on, and the app’s public key cannot read them. Only the worker can.

### 4. Deploy the worker (when you are ready)

This pull request does **not** deploy anything. When you want a sandbox worker:

1. In Cloudflare, create a worker named `platetrack-hmrc`, or deploy from `workers/hmrc` with Wrangler.
2. Set these secrets on the worker (Dashboard → the worker → Settings → Variables and secrets, or `wrangler secret put`):
   - `HMRC_CLIENT_ID`
   - `HMRC_CLIENT_SECRET`
   - `SUPABASE_SERVICE_KEY` (the **service role** key, not the public anon key)
   - `TOKEN_KEY` — 64 hex characters. You can make one with `openssl rand -hex 32`. Keep a copy somewhere safe. If you change it later, existing HMRC connections cannot be decrypted and drivers will need to connect again.
3. Leave `HMRC_ENV` as `sandbox` until HMRC grants production access.
4. After the worker is up, open  
   `https://platetrack-hmrc.tyburtonc.workers.dev/health`  
   and check it replies that the service is `platetrack-hmrc`.

The v2 app already points at that worker address. If you use a different address, change the URL in `v2/mtd-hmrc.js` and rebuild.

### 5. Try the journey in the sandbox

1. Open PlateTrack v2, sign in, open **Making Tax Digital**.
2. Tap **Connect to HMRC** and sign in with the **sandbox test user**, not your real Government Gateway account.
3. Enter the test user’s National Insurance number.
4. Check that a self-employment business appears.
5. For a finished quarter, tap **Submit**, read the figures, then send.
6. Use **Prepare tax return** after the tax year has ended in the sandbox data. Sandbox calculations often need the `Gov-Test-Scenario` header; the worker only sends that in sandbox, and the screen does not currently expose a scenario picker. For a first sandbox pass, the default canned responses are enough to prove the wiring. Stateful sandbox data lasts 7 days.

If Connect says the HMRC server cannot be reached, the worker is not deployed yet.

## Fraud prevention headers

HMRC requires extra headers on every MTD Income Tax call. PlateTrack uses the connection method **WEB_APP_VIA_SERVER** (the browser talks to our worker, the worker talks to HMRC).

The browser collects the device ID, user agent, screen, window size and timezone. The worker adds the public IP, the time it saw the request, and the product name. You can ask the worker to run HMRC’s Test Fraud Prevention Headers API (`/fraud-headers/validate`) once the sandbox credentials are in place.

Some values cannot be collected honestly on this setup. HMRC says not to invent placeholders:

| Header | Why it may be missing |
|---|---|
| `Gov-Client-Public-Port` | Cloudflare Workers do not receive the browser’s TCP port. A made-up port would be worse than leaving it out. Before production, ask HMRC’s Software Developer Support Team (`SDSTeam@hmrc.gov.uk`) how they want this handled, or put a small server in front that can see the port. |
| `Gov-Client-Multi-Factor` | PlateTrack sign-in is email and password only. |
| `Gov-Vendor-License-IDs` | PlateTrack is not licence-key software. |
| `Gov-Vendor-Public-IP` / `Gov-Vendor-Forwarded` | Cloudflare does not give the worker one stable public IP. You can set `VENDOR_PUBLIC_IP` in `wrangler.toml` if you later have a fixed address. |

HMRC checks these headers before production approval. A clean validator result is necessary, but they also look at whether the values are realistic.

## Production approval (later)

Do not apply for production yet. As of December 2026 HMRC has paused **new** production-access applications while they review the rules. Existing applications continue. Check the Developer Hub and the monthly MTD software developer newsletter before you start.

When applications reopen, the usual path is:

1. Finish sandbox testing of every endpoint you need, with fraud headers on each call.
2. Create a **production** application on the Developer Hub and subscribe to the same APIs.
3. Email `SDSTeam@hmrc.gov.uk` with the sandbox application ID, so they can look at the test logs. Do this soon after testing: they use recent sandbox traffic.
4. Complete the **Production Approvals Checklist** they send back.
5. Meet the Developer Hub **terms of use**. They will ask for a privacy policy URL, terms and conditions URL, confirmation that fraud headers are sent, and other operational questions.
6. If HMRC is satisfied, they issue production credentials. Switch the worker `HMRC_ENV` to `production` and use the production client ID and secret.
7. Getting listed on HMRC’s Software Choices finder is a separate step after production access.

HMRC’s minimum standards for a full product also include things this first version does **not** yet do. Those are listed below.

## Still missing for approval

These are the main gaps between this sandbox wiring and a product HMRC would recognise:

- **No sandbox credentials were available while this was built**, so the live HMRC sandbox has not been called from this environment. Tests use stand-ins for HMRC and Supabase.
- **The worker is not deployed**, and `supabase/hmrc.sql` has not been run on the live project.
- **Fraud headers are incomplete** on Cloudflare (public port, MFA, vendor IP), as above.
- **Privacy policy and terms** are still on the PlateTrack backlog. Production credentials need both URLs.
- **End-of-year extras** HMRC lists for a full product: annual adjustments (Business Source Adjustable Summary), losses, tax liability adjustments, and the Supplementary Information API (needed for 2026–27 tax returns, in production from March 2027).
- **Other income** (bank interest, dividends, employment, and so on) is not collected. The tax-return screen warns that other income still has to be reported.
- **Property income** is out of scope. PlateTrack is for sole-trader drivers with self-employment income.
- **Multiple businesses** — the worker picks the first self-employment business.
- **Agent filing** is not supported.
- **Customer-facing wording** uses “tax return”, which is the term HMRC now asks software to use instead of “final declaration”.

## Where the code lives

| Place | What it is |
|---|---|
| `v2/mtd.js` | Existing records screen, now with Submit when HMRC is connected |
| `v2/mtd-hmrc.js` | Connect, confirm, submit, year-end screens |
| `workers/hmrc/` | OAuth, token storage, HMRC proxy, fraud headers |
| `supabase/hmrc.sql` | Tables for encrypted tokens, sign-in state, and submission receipts |
| `test/mtd-hmrc.test.js` | Browser tests with a stand-in worker |
| `workers/hmrc/test.js` | Worker tests with stand-in HMRC and Supabase |

## Useful HMRC pages

- End-to-end service guide: [https://developer.service.hmrc.gov.uk/guides/income-tax-mtd-end-to-end-service-guide/](https://developer.service.hmrc.gov.uk/guides/income-tax-mtd-end-to-end-service-guide/)
- Fraud prevention: [https://developer.service.hmrc.gov.uk/guides/fraud-prevention/](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/)
- Sandbox testing: [https://developer.service.hmrc.gov.uk/api-documentation/docs/testing/](https://developer.service.hmrc.gov.uk/api-documentation/docs/testing/)
- Terms of use: [https://developer.service.hmrc.gov.uk/api-documentation/docs/terms-of-use](https://developer.service.hmrc.gov.uk/api-documentation/docs/terms-of-use)
