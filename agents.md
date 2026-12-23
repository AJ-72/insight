# Insight for Innovation — Staff Task & Work Tracker

## Overview

A full-stack **Progressive Web App (PWA)** for managing staff tasks, daily reporting, leave, WFH, weekend work, meetings, field stories, and automated reminders for **Insight for Innovation**, an NGO with 8–15 users.

- **Purpose:** Track work across projects AND per employee using the same records.
- **Target:** CEO, designated managers (org-wide), managers, and employees.
- **Hosting:** Render (free) + Supabase (free) + GitHub Actions cron scheduler.
- **Stack:** Node.js 22, Express 5, PostgreSQL (Supabase or embedded PGlite).
- **Frontend:** Vanilla JS SPA (no build step), mobile-first, accessible (WCAG 2 A/AA).
- **Tests:** 101+ automated tests (node:test) + Playwright e2e + axe-core accessibility checks.

## Architecture

```
Phone / PC browser (installable PWA, no build step)
        │  HTTPS, JSON, cookie-session (JWT)
        ▼
Node.js 22 + Express 5 app  (Render free web service)
  ├─ /api/*            REST API, role checks on every route
  ├─ /public           single-page app (vanilla JS, mobile first)
  ├─ services/reminders   scheduler tick (idempotent)
  ├─ services/notify      in-app + email + WhatsApp + web-push
  └─ services/export      Excel (exceljs) and PDF (pdfkit)
        │
        ├─ PostgreSQL (Supabase free tier)   ← all data, files, audit log
        ├─ Google Identity Services          ← sign-in
        ├─ SMTP provider (Brevo/Gmail)       ← email
        ├─ Meta WhatsApp Cloud API           ← WhatsApp
        └─ GitHub Actions cron               ← calls /api/cron/tick every 15 min,
                                                runs nightly backup
```

## Project Structure

```
insight/
├── server/                     # Backend (Node.js 22 + Express 5)
│   ├── index.js                # Entry point: wires db, config, app
│   ├── config.js               # Environment variable loading & validation
│   ├── app.js                  # Express app wiring: middleware, routes, error handler
│   ├── db/
│   │   ├── schema.sql          # Full PostgreSQL schema (DDL)
│   │   ├── index.js            # DB layer: PostgreSQL or PGlite (embedded)
│   │   ├── init.js             # Baseline data + first CEO account creation
│   │   ├── seed.js             # Demo data (11 people, projects, tasks, etc.)
│   │   └── restore.js          # Backup restore logic
│   ├── lib/
│   │   ├── auth.js             # JWT sessions, RBAC (requireAuth, requireAdmin, requireApprover, scopeSql)
│   │   ├── access.js           # Visibility rules (taskVisible, meetingVisible, canAccessEntity)
│   │   ├── dates.js            # Date helpers (addDays, diffDays, working days, localParts, etc.)
│   │   ├── errors.js           # HTTP error constructors (bad, forbidden, conflict, notFound)
│   │   ├── settings.js         # App settings cache & helpers (calendar, working week, holidays)
│   │   ├── validate.js         # Zod-based request body/param parsers
│   │   └── audit.js            # Audit log helper
│   ├── routes/
│   │   ├── session.js          # Auth (Google OAuth, dev login), bootstrap, notifications, push, profile
│   │   ├── people.js           # Employees CRUD, departments, programmes, projects (with contributor progress)
│   │   ├── tasks.js            # Tasks CRUD, comments, dependencies, verification, deadline extensions
│   │   ├── daily.js            # Daily plan (morning) + daily report (evening), compliance
│   │   ├── leave.js            # Leave types/balances, leave requests, WFH, weekend work, approvals centre
│   │   ├── meetings.js         # Meetings, participants, action points → tasks, field stories
│   │   ├── files.js            # File upload/download for entities (tasks, stories, etc.)
│   │   └── admin.js            # Reports (12), dashboards, exports (xlsx/pdf), settings, holidays, backup, cron
│   └── services/
│       ├── tasks.js            # Task business logic: create, update, verify, recurring generation
│       ├── approvals.js        # Approval workflow: create, decide (approve/reject), cancel, recheck balance
│       ├── leaveRules.js       # Leave duration calc, overlap detection, balance checking
│       ├── reminders.js        # Scheduler tick: morning, evening, deadlines, overdue, missing reports, approvals
│       ├── notify.js           # Single entry-point for all alerts (in-app + email + WhatsApp + push)
│       ├── channels.js         # Delivery channels: SMTP (nodemailer), WhatsApp Cloud API, Web Push (VAPID)
│       ├── reports.js          # 12 reports + dashboards (all calculated from saved records)
│       └── export.js           # Excel (exceljs) and PDF (pdfkit) export
├── public/                     # Single-page app frontend
│   ├── index.html              # Entry point (PWA manifest, no build step)
│   ├── css/app.css             # All styles
│   ├── js/
│   │   ├── main.js             # App bootstrap, view router, navigation
│   │   ├── api.js              # HTTP client (fetch wrapper)
│   │   ├── ui.js               # UI components (alerts, modals, date pickers, tables, forms)
│   │   ├── alerts.js           # In-app notifications & ringtone for critical alerts
│   │   └── views/              # Screen views:
│   │       ├── dashboard.js    # Home/dashboard (role-based)
│   │       ├── tasks.js        # Task list, detail, create/edit
│   │       ├── daily.js        # Morning plan, evening report, compliance board
│   │       ├── leave.js        # Leave application, balances
│   │       ├── wfh.js          # WFH and weekend work requests
│   │       ├── approvals.js    # Approval centre (queue, history, my requests)
│   │       ├── meetings.js     # Meetings + stories
│   │       ├── stories.js      # Field stories
│   │       ├── people.js       # People management (CEO/admin)
│   │       ├── projects.js     # Project overview + contributor breakdown
│   │       ├── reports.js      # Reports (12 types) + export
│   │       ├── profile.js      # My profile, notification preferences
│   │       └── settings.js     # Admin settings (org, work week, holidays, reminders, delivery log)
│   ├── sw.js                   # Service Worker (PWA push notifications, offline cache)
│   └── manifest.webmanifest    # PWA manifest
├── test/                       # Backend tests (101+ tests, node:test)
│   ├── helpers.js              # Test harness: startApp with in-memory DB, fixed clock, API client
│   ├── access.test.js          # Authentication & RBAC tests
│   ├── work.test.js            # Tasks, dependencies, recurring, verification, daily, meetings, stories
│   ├── leave-approvals.test.js # Leave duration/overlap/balances, WFH, weekend, approval workflow
│   ├── reminders.test.js       # Scheduler tick: each reminder type, configurable hours/days
│   ├── reports.test.js         # Reports match independent SQL; Excel/PDF export roundtrip
│   └── system.test.js          # DB constraints, error handling, first-time setup
├── e2e/                        # End-to-end browser tests (Playwright + axe-core)
│   └── e2e.mjs
├── scripts/
│   ├── backup.js               # Manual backup CLI
│   ├── restore.js               # Manual restore CLI
│   └── vapid.js                # VAPID key generation for web push
├── .github/workflows/
│   ├── test.yml                # CI: run tests on push/PR
│   ├── reminders.yml           # Cron: /api/cron/tick every 15 min (idempotent)
│   └── backup.yml              # Cron: daily backup
├── render.yaml                 # Render Blueprint (free tier)
└── .env.example                # Environment variable reference
```

## Database (29 tables)

### People & org
- `employees` — name, email, role (ceo/manager/employee), org_wide flag, manager_id (reporting line), notification prefs
- `departments` — named groups
- `settings` — key/value JSON store for org info, work week, reminders config
- `holidays` — date + name (used by working-day calculations)

### Work tracking
- `programmes` → `projects` → `tasks` — hierarchy
- `task_assignees` — many-to-many (task ↔ employee)
- `task_dependencies` — task A depends on B, with responsible person (owner_id)
- `task_comments`, `attachments` (bytea, 5 MB limit), `deadline_changes` (history log)
- `daily_plans` + `daily_plan_items` (morning plan)
- `daily_reports` + `daily_report_tasks` (evening report with 6 questions)

### Time off & approvals
- `leave_types`, `leave_balances` (per employee/year), `leave_requests`
- `wfh_requests` (work from home), `weekend_work` (with comp-off tracking)
- `approvals` + `approval_history` — unified centre for leave/WFH/weekend/extension/other

### Meetings & stories
- `meetings`, `meeting_participants`, `meeting_actions` (→ tasks)
- `stories` (field stories with consent, photo attachments)

### Alerts
- `notifications` — in-app notification queue (with dedupe_key)
- `outbox` — delivery log for email/WhatsApp/push (queued → sent/failed)
- `push_subscriptions` — Web Push subscription store

### System
- `audit_log` — all state-changing actions

## Roles & Access Control

| Role | Visibility | Can Approve |
|---|---|---|
| Employee | Own records only | No |
| Manager | Self + direct/indirect reports (recursive) | No |
| Designated manager (`org_wide`) | Entire organisation | Yes |
| CEO | Entire organisation + settings + users | Yes |

Key helpers in `server/lib/auth.js`:
- `scopeSql(user, col)` — SQL fragment for record-level visibility
- `taskVisible(user)` / `meetingVisible(user)` — object-level visibility
- `canManage(user, empId)` — manager check (team only, not self)
- `requireAuth`, `requireAdmin`, `requireApprover`, `requireCeo` — middleware guards

## Key Business Rules (all tested)

1. **Leave days = working days only** (excludes Sundays and holidays); half-day = 0.5
2. **No overlap** between pending/approved leave; no WFH on leave days
3. **Leave balance ≥ 0** (except unpaid); comp-off from approved weekend work
4. **Weekend work** needs prior approval, must be on an off-day
5. **Task completion blocked** while dependencies open; late completion needs delay reason
6. **Manager verification** for employee-completed tasks; assignee cannot self-verify
7. **Deadline extension** → approval request → new deadline saved, old in history
8. **Recurring tasks** (daily/weekly/monthly) generated by scheduler on working days only
9. **Reminders** on working days only, configurable time windows, once per person per day (dedupe)
10. **Stories without consent** → name hidden in reports/exports

## API Endpoints

All under `/api`, require `X-Requested-With: insight` header for state-changing requests.
Cookie-based JWT auth (`sid` cookie, HS256, 12h TTL).

### Auth & Session
- `GET /auth/config` — Google client ID + dev login users
- `POST /auth/google` — Google OAuth credential
- `POST /auth/dev` — Dev login (only with DEV_LOGIN=true)
- `POST /auth/logout`
- `GET /bootstrap` — Initial app load data
- `GET /poll?since=N` — Lightweight poll (30s) for counts + critical alerts
- `GET /notifications`, `POST /notifications/read`
- `PATCH /me` — Update own contact/prefs
- `GET /push/key`, `POST /push/subscribe`

### People & Projects
- `GET/POST/PATCH /employees`, `GET /employees/:id/overview`
- `GET/POST /departments`, `DELETE /departments/:id`
- `GET/POST/PATCH /programmes`
- `GET/POST/PATCH /projects`, `GET /projects/:id` (with contributors & tasks)

### Tasks
- `GET/POST /tasks`, `GET/PATCH/DELETE /tasks/:id`
- `GET /tasks/series` (recurring templates)
- `POST /tasks/:id/comments`
- `POST /tasks/:id/verify` (verify or return)
- `POST /tasks/:id/extension` (deadline extension → approval)

### Daily
- `GET /daily/today` (plan + report + tasks + leave/WFH status)
- `PUT /daily/plan`, `PUT /daily/report`
- `GET /daily/compliance`

### Leave, WFH, Weekend
- `GET/POST/PATCH /leave/types`
- `GET/PUT /leave/balances`
- `GET /leave/calc` (preview duration)
- `POST /leave` (creates approval request)
- `GET/POST /wfh`, `PATCH /wfh/:id/actual`
- `GET/POST /weekend`, `PATCH /weekend/:id/actual`

### Approvals
- `GET /approvals` (queue/team/mine/history)
- `POST /approvals/:id/decide` (approve/reject)
- `POST /approvals/:id/cancel`
- `POST /approvals/:id/comment`

### Meetings & Stories
- `GET/POST /meetings`, `GET/PATCH /meetings/:id`
- `POST /meetings/:id/actions`, `POST /meetings/:id/actions/:aid/task`
- `GET/POST /stories`, `GET/PATCH /stories/:id`

### Files
- `POST /files/:entityType/:entityId` (upload, 5 MB limit, type allow-list)
- `GET /files/:id` (download)

### Admin
- `GET /reports`, `GET /reports/:key`, `GET /reports/:key/export?format=xlsx|pdf`
- `GET /dashboard`
- `GET/PUT /settings/*`, `POST /holidays`, `DELETE /holidays/:id`
- `GET /settings/delivery` (outbox log)
- `POST /settings/delivery/run` (force scheduler), `POST /settings/delivery/force` (force all)
- `GET /admin/backup`, `GET /admin/backup/download`
- `POST /admin/restore`

### Cron (protected by `x-cron-secret` header)
- `POST /cron/tick` — Run reminder scheduler
- `GET /cron/backup` — Download JSON backup
- `GET /health` — Health check

## Reminders (Scheduler)

The `runTick()` function in `server/services/reminders.js` is called every ~15 minutes by GitHub Actions cron. It is **idempotent** via dedupe keys.

### Reminder types:
1. **Morning plan** — nudge to plan the day (open tasks + due today + missed yesterday + pending WFH actuals)
2. **Evening update** — 6-question daily report
3. **Missing reports** — nudge + manager/CEO digest
4. **Upcoming deadlines** — configured days before (3, 1, 0)
5. **Overdue tasks** — employee alert + manager/CEO digest; critical after N days
6. **Pending approvals** — approver digest; critical after N days

### Channels (configurable per reminder type):
- **In-app** (bell icon + notification list)
- **Email** (SMTP via nodemailer)
- **WhatsApp** (Meta Cloud API, requires approved template `insight_alert`)
- **Web Push** (VAPID, critical alerts trigger phone ringtone/vibration)

## Reports (12 types)

All computed from saved records at request time. Exportable to Excel and PDF.

1. `period_summary` — Daily/weekly/monthly work summary per employee
2. `employee_tasks` — Employee-wise task completion stats
3. `project_progress` — Project-wise progress (programme → project)
4. `project_employee` — Project × employee contribution matrix
5. `pending_overdue` — Pending/overdue tasks list
6. `compliance` — Daily report compliance
7. `leave_attendance` — Leave and attendance records
8. `wfh_weekend` — WFH and weekend work records
9. `meeting_actions` — Meeting action points and status
10. `approvals` — Approval history
11. `stories` — Field stories (with consent-based name hiding)
12. `backup_restore` — Backup verification report

## Configuration (Environment Variables)

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | Production | `production` enables safety checks |
| `APP_URL` | Production | Public URL for email links |
| `DATABASE_URL` | Production | Supabase transaction pooler URL |
| `SESSION_SECRET` | Production | 32+ char JWT signing secret |
| `GOOGLE_CLIENT_ID` | Production | Google OAuth client ID |
| `CEO_EMAIL` | Production | Creates first CEO account |
| `CRON_SECRET` | Production | Shared secret for scheduler calls |
| `SMTP_*` | Optional | Email delivery (Brevo/Gmail etc.) |
| `WHATSAPP_*` | Optional | WhatsApp Cloud API |
| `VAPID_*` | Optional | Web Push (ringtone) |
| `DEV_LOGIN` | Dev only | Bypass Google auth for local testing |

## Running Locally

```bash
npm install
npm run seed          # Load demo data (11 people, 4 projects, tasks, etc.)
npm start             # or: DEV_LOGIN=true npm start
npm test              # 101+ tests
npm run e2e           # Playwright e2e + axe-core
```

- No cloud services required for dev: uses embedded PGlite in `./data/`
- Open http://localhost:3000, pick any sample person to sign in

## Tests

- **101+ automated tests** across 6 test files using node:test (built-in test runner)
- Tests use an in-memory PGlite database with a fixed clock (Thu 12 Nov 2026 09:30 IST)
- Real PostgreSQL tests: set `TEST_DATABASE_URL` env var
- E2E tests use Playwright + axe-core (WCAG accessibility scanning)

## Development Notes

- The `agents.md` file is read by the Pi AI coding agent to understand the project.
- No build step for frontend: vanilla JS, direct editing.
- All SQL is PostgreSQL-compatible and works with both Supabase Postgres and embedded PGlite.
- The app requires Node.js 22+ (uses top-level `await`, WebSocket-free pg driver, etc.)
- Key design principle: **project tracking and employee tracking use the same records** — `tasks.project_id` + `task_assignees.employee_id` connect everything.
- **Before marking any feature as complete:** run `npm start` and manually verify the feature works end-to-end in the browser. Check layout, alignment, spacing, responsive behaviour on narrow screens (~375px), and that error/empty/null states render correctly. Do not rely on code review alone.