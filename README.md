# Insight for Innovation — Staff Task & Work Tracker

A working web application (phone and computer) for the CEO, managers and staff of Insight for Innovation:
tasks, daily plans and reports, leave, work-from-home, weekend work, approvals, meetings, field stories,
automatic reminders (email, WhatsApp, in-app with a ringtone for critical items), reports with Excel and PDF export.

* Built for 8–15 users. Free-tier hosting is enough.
* Every number on every screen and report is calculated from saved records. Nothing is hard-coded.
* **Project tracking and employee tracking use the same records.** A task belongs to a project and to one or more
  people, so for “Kozhikode Learning Centres” you see the project’s overall progress *and* each person’s share of it —
  and from a person’s profile you see their work across all projects.

Documents: [Architecture & database](docs/ARCHITECTURE.md) · [Requirement checklist with proof](docs/REQUIREMENTS.md) · [Staff guide](docs/STAFF_GUIDE.md)

---

## 1. Try it on your computer (2 minutes, no accounts needed)

Needs Node.js 22 or newer and Git.

```bash
git clone https://github.com/AJ-72/insight.git
```
```bash
cd insight
```
```bash
npm install
```
```bash
npm run seed
```

Start the app. On Mac or Linux:

```bash
DEV_LOGIN=true npm start
```

On Windows PowerShell:

```powershell
$env:DEV_LOGIN="true"; npm start
```

On Windows Command Prompt (cmd):

```bat
set DEV_LOGIN=true && npm start
```

To run the tests: `npm test`.

Open http://localhost:3000. Choose a sample person on the sign-in page (CEO, designated manager, manager, employees).
The sample data is fictional and dated relative to today. Data is stored in `./data` (an embedded PostgreSQL).

To try reminders: sign in as the CEO → Settings → Delivery log → **Run scheduler now** (or **Force all reminders now**).
Email and WhatsApp are only *recorded* there until you connect them (section 3).

## 2. Go live (free tier) — about 45 minutes

| # | Do this | Result |
|---|---|---|
| 1 | Create a **private** GitHub repository with this code | Code + free scheduler + free backups |
| 2 | Create a **Supabase** project (region: Mumbai/Singapore). Settings → Database → *Connection string* → **Transaction pooler**. Copy it | `DATABASE_URL` |
| 3 | Create a **Google Cloud** OAuth client (section 3.2). Copy the client ID | `GOOGLE_CLIENT_ID` |
| 4 | On **Render**: New → Blueprint → choose the repo (`render.yaml`). Fill the variables marked “sync: false” (see `.env.example`). Set `CEO_EMAIL` to the CEO’s Google email | The app is live at `https://…onrender.com` |
| 5 | Put that address in `APP_URL` on Render, and add `APP_URL`, `CRON_SECRET` (copy the value Render generated), `BACKUP_PASSPHRASE` as **GitHub → Settings → Secrets → Actions** | Scheduler + nightly backup start |
| 6 | Open the app, sign in as the CEO, add people under **People**, holidays under **Settings** | Ready for the team |
| 7 | Connect email, WhatsApp and phone alerts (section 3.3–3.5) | Real reminders |

### 2a. Copy your real staff from a local test database (optional)

If you already entered real staff in a local copy of the app (`./data`), you can copy them to Supabase instead of typing them again.
Only **active** people are copied, and the sample people from `npm run seed` (emails ending in `@example.org`) are skipped.
Only the people are copied (name, email, role, designation, department, contacts, reporting line), not tasks or other records.
Anyone whose manager is not copied reports to the `CEO_EMAIL` account; change it later under **People**.

Do this after the app has started once on Render. Stop the local app first. In the app folder, set `DATABASE_URL` (the Supabase string)
and `CEO_EMAIL` (the same value as on Render), then:

```bash
npm run copy-staff
```
This only shows the list and writes nothing. If the list is right, copy:
```bash
npm run copy-staff -- --apply
```
Running it again updates the same people; it never makes duplicates.

### 2b. Optional: Cloudflare Containers (paid) instead of Render

Use this only if you want Cloudflare hosting and accept the cost: Cloudflare Containers need the **Workers Paid** plan
(at least 5 USD per month plus usage; check Cloudflare's current prices). The free path is Render (above).
The same server runs in a **Cloudflare Container**; a small **Cloudflare Worker** sends every request to it and calls
the reminder scheduler every 15 minutes (a Cron Trigger). The database stays on Supabase.
Files: `Dockerfile` (the container image) and the `cloudflare/` folder (Worker and `wrangler.jsonc`).

You need Docker running on the computer that deploys (wrangler builds the image with it), and Node.js 22.

1. Do steps 1–3 of the table above (GitHub, Supabase, Google).
2. `cd cloudflare`, then `npm ci`, then `npx wrangler login`.
3. Set the secrets, one command each: `npx wrangler secret put NAME`.
   Required: `DATABASE_URL`, `SESSION_SECRET`, `CRON_SECRET`, `GOOGLE_CLIENT_ID`, `CEO_EMAIL`
   (make the two secrets with `openssl rand -hex 32`).
   Optional, for the services you connect: `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`,
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
4. `npx wrangler deploy`. The first deploy builds and uploads the image (a few minutes).
   The app is then at `https://insight-tracker.<your-subdomain>.workers.dev`.
5. Put that address (or your own domain) in `APP_URL` under `"vars"` in `cloudflare/wrangler.jsonc`, deploy again,
   and add the address to the Google *Authorised JavaScript origins*.
6. In GitHub, set the `APP_URL`, `CRON_SECRET` (same value as in step 3) and `BACKUP_PASSPHRASE` secrets for the nightly backup.
   **Disable the GitHub “Reminders” workflow** (Actions → Reminders → ⋯ → Disable workflow): the Cron Trigger replaces it.
   (If both run, nothing is sent twice, but it is wasted work.)

Good to know:
* Settings that are not secret (`APP_URL`, `APP_TZ`, `SMTP_HOST`, `SMTP_PORT`, WhatsApp template and language) are under `"vars"`.
  The Worker copies them and the secrets into the container when it starts (the list is in `cloudflare/src/worker.js`).
  After you change a secret, run `npx wrangler deploy` again so the container restarts with it.
* One container only (`max_instances: 1`). After 10 minutes without requests it stops; the next request starts it again in a few seconds
  (`sleepAfter` in `cloudflare/src/worker.js`).
* The container has no permanent disk. That is fine: all records and attached files are in the database.
* Rate limits use the visitor's address from Cloudflare (`CLIENT_IP_HEADER=cf-connecting-ip`, set in `wrangler.jsonc`). Do not set it on Render.
* Logs: `npx wrangler tail` (in `cloudflare/`), or the Cloudflare dashboard → Workers → `insight-tracker` → Logs.

## 3. External services you must connect

The app runs without any of these 5 connections, but then data is not persistent (local file), nobody can sign in with
Google, and no email/WhatsApp leaves the system. **Settings → Reminders** shows which services are connected.

### 3.1 Persistent storage — Supabase (PostgreSQL)
* Why: all records and attached files live in one PostgreSQL database. Without `DATABASE_URL` the app uses a local
  embedded database, which a free host erases at every restart.
* Free-tier facts: 500 MB (enough for years for 15 people; files are limited to 5 MB each), the project **pauses after 7 days
  without activity** (the 15-minute scheduler keeps it active), and there are **no automatic backups** (the nightly backup job covers this).

### 3.2 Sign-in — Google
1. Google Cloud Console → new project → *APIs & Services* → *OAuth consent screen* (External, add the app name and your email).
2. *Credentials* → *Create credentials* → *OAuth client ID* → type **Web application**.
3. *Authorised JavaScript origins*: your `APP_URL` (and `http://localhost:3000` for local tests). No redirect URI is needed.
4. Copy the **Client ID** into `GOOGLE_CLIENT_ID`.
Only emails that the CEO added under **People** can enter. A person who leaves is deactivated and loses access at once.

### 3.3 Email — any SMTP service
Brevo (free, 300 emails/day), Gmail with an app password, or your domain’s email. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASS`, `EMAIL_FROM`. For good delivery, verify your sending domain in the provider (SPF/DKIM).

### 3.4 WhatsApp — Meta WhatsApp Cloud API
1. developers.facebook.com → create an app (type *Business*) → add **WhatsApp**. Create/verify a Meta Business account.
2. Add a phone number dedicated to the NGO (it cannot be in use on the normal WhatsApp app). Copy the **Phone number ID** → `WHATSAPP_PHONE_ID`.
3. Business Settings → System users → create one → give it the WhatsApp app → generate a **permanent token** → `WHATSAPP_TOKEN`.
4. WhatsApp Manager → *Message templates* → create a **Utility** template named `insight_alert`, language English, with this body (exactly 2 variables):
   `Insight for Innovation: {{1}} — {{2}}`
   Wait for approval (usually minutes to a day). Reminders sent to staff are *business-initiated*, so Meta charges a small
   fee per conversation (a few rupees per 100 messages at current rates; check Meta’s current price list).
5. Staff add their WhatsApp number in **My profile** (or the CEO enters it under **People**). Ten-digit Indian numbers get `91` added automatically.
Every attempt, success or error (for example “template not approved”) is recorded in **Settings → Delivery log**.

### 3.5 Phone alerts with ringtone — Web Push (optional but recommended)
* Run `npm run vapid` and put the three `VAPID_*` values on Render.
* Each person opens the app on their phone, installs it (Android: menu → *Install app*; iPhone 16.4+: Share → *Add to Home Screen*),
  then **My profile → Turn on phone alerts**.
* **Critical alerts** (very late tasks, a critical-priority task that is late, requests waiting more than 2 days, staff asking for support)
  ring a phone-style ringtone and vibrate **while the app is open**, and show a sticky notification with vibration **when it is closed**.
  A web page cannot choose a custom ringtone while closed; the phone plays its own notification sound, so ask staff to allow sound for the app.

### 3.6 Scheduled reminders and backups — GitHub Actions
* `.github/workflows/reminders.yml` calls `POST /api/cron/tick` every 15 minutes with `x-cron-secret`. The app then sends only what is due:
  working days only (Mon–Sat by default, minus holidays), at the configured times, once per person per day, never to people on approved leave.
  GitHub may delay a run by several minutes; reminders still go out within a configurable window (default 4 hours after the set time).
* `.github/workflows/backup.yml` downloads a full backup every night, encrypts it with `BACKUP_PASSPHRASE` and keeps it 30 days.
* Alternative to GitHub: any web cron (for example cron-job.org) can call the same URL with the same header. On Cloudflare (section 2b) a Cron Trigger does it.

## 4. Who can see and do what

| | Employee | Manager | Designated manager | CEO |
|---|---|---|---|---|
| Own tasks, reports, leave, stories | ✔ | ✔ | ✔ | ✔ |
| Team’s tasks, reports, leave, compliance | – | ✔ (everyone below them) | ✔ all | ✔ all |
| Assign tasks | to self | to self and team | anyone | anyone |
| Verify completed tasks | – | team | all | all |
| Approve leave / WFH / weekend / extensions / other | – | – | ✔ | ✔ |
| Add people, change settings, holidays | – | – | ✔ | ✔ |
| Make someone CEO or designated manager, download backups | – | – | – | ✔ |

Nobody can approve their own request: the CEO’s request is approved by a designated manager and the other way round.
If the CEO is the only approver, a second approver must be named before the CEO can ask for leave.

## 5. The nine modules

1. **Employees** — profile, designation, department, joining date, contacts, reporting line, access level, notification choices.
2. **Tasks** — ID (`T-0001`), description, project, priority, dates, status, progress %, comments, attachments, several assignees, recurring series,
   dependencies **with an owner responsible for clearing each one**, completion date, delay reason, manager verification, and deadline extension through approval (original deadline is kept, history shown).
3. **Daily reporting** — morning plan linked to tasks (plus new tasks), evening report with the six questions, carry-forward shown next morning, compliance board (who submitted, who did not).
4. **Leave** — types and yearly balances, half days, correct working-day count, overlap and balance checks, approval/rejection with comments, history, team calendar, comp-off.
5. **WFH & weekend work** — WFH needs approval and then a record of the work actually done; weekend work needs prior approval, project, hours, deliverables; approvers can grant comp-off.
6. **Approval centre** — one place for leave, WFH, weekend work, extensions and other requests: status, approver, date, comments, full history.
7. **Meetings & stories** — register with agenda, participants, minutes, decisions, action points that convert into tasks; **stories** from volunteers, parents, children and partners with consent flag and photos.
8. **Reminders** — morning plan, evening update, upcoming deadlines, overdue, missing reports (with a digest to managers), pending approvals, request updates. Times, channels and thresholds are editable in Settings.
9. **Reports & dashboards** — CEO, manager and employee dashboards; 12 reports with filters (employee, project, date, status) and **Excel + PDF** export.

## 6. Security, errors and backup

* Sign-in with Google only; emails must be registered. Sessions are HTTP-only, SameSite cookies (12 h). Deactivated users are blocked immediately.
* Every API route checks the role on the server; the screens only hide buttons. Input is validated; SQL is parameterised; stored text is escaped on screen.
* State-changing requests need a custom header (cross-site request protection); security headers and a strict Content-Security-Policy are on; attachments are type- and size-checked and served in a sandbox.
* The scheduler and backup URLs need a secret. Production refuses to start with demo sign-in on or without a strong `SESSION_SECRET`.
* The database rejects impossible values (bad statuses, deadline before start, negative hours) even if the API had a bug. Every important change is in the **audit log**.
* Clear messages for every error; nothing technical is shown to staff.
* **Backup:** Settings → Backup (CEO) gives JSON (optionally with files) or Excel; the nightly job stores encrypted copies.
  **Restore:** `node scripts/restore.js backup.json` into an empty database (`--wipe` only on purpose). A restore into an empty database is part of the automated tests.

## 7. Tests

```bash
npm test
```
runs 100+ automated checks on a real PostgreSQL engine with a fixed clock: access control for every role, leave maths and overlaps, approvals, tasks and
dependencies, daily reporting, meetings, the reminder scheduler (including WhatsApp/email payloads with mocked services), every report against independent
SQL counts, Excel/PDF exports re-opened and compared, backup and restore, database constraints, and production safety.

```bash
npm run e2e
```
drives a real Chromium browser (phone and desktop sizes): sideways scrolling, touch targets, filling the evening report, applying and approving leave,
the critical-alert ringtone, hostile text, creating a task with dependency, and an accessibility scan (axe-core). Needs Playwright’s Chromium installed.

## 8. What is not covered (be aware)

* **Not tested against the live services** (no accounts were available): real Google sign-in, real SMTP delivery, real WhatsApp delivery and real push on a phone.
  The code paths are tested with mocks and the exact request format follows the providers’ documents. Do the “first live test” below after deploying.
* “Attendance” is derived (working days − approved leave); there is no punch-in device or location check.
* The free tier sleeps: the first page open after a quiet period can take about a minute. The 15-minute scheduler keeps it awake during the day only if you let it run all day; you can limit the cron hours in `reminders.yml`.
* Dates and times use Indian time (`APP_TZ`). Public holidays must be entered once a year by the CEO.
* Leave balances are not pro-rated for part-year joiners; use **Leave → Team → Adjust balances**. Unused leave is not carried over automatically.

### First live test (15 minutes)
1. Sign in with Google as the CEO. 2. Add yourself as an employee with your WhatsApp number. 3. Settings → Delivery log → **Send me a test alert** and **Test critical alert**.
4. Settings → Delivery log → **Force all reminders now** and check the email, the WhatsApp message and the Delivery log. 5. Turn on phone alerts on your phone and repeat step 3 with the app closed.
