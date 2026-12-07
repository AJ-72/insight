# Insight for Innovation — Staff Task & Work Tracking System

## 1. Architecture

```
 Phone / PC browser (installable PWA, no build step)
        │  HTTPS, JSON, cookie session
        ▼
 Cloudflare Worker (cloudflare/src/worker.js)   ← Cron Trigger every 15 min → /api/cron/tick
        │  forwards every request
        ▼
 Node.js 22 + Express 5 app  (Cloudflare Container, one instance, image from Dockerfile)
   ├─ /api/*            REST API, role checks on every route
   ├─ /public           single-page app (vanilla JS, mobile first)
   ├─ services/reminders   scheduler "tick" (idempotent)
   ├─ services/notify      in-app + email + WhatsApp + web-push
   └─ services/export      Excel (exceljs) and PDF (pdfkit)
        │
        ├─ PostgreSQL (Supabase free tier)   ← all data, files, audit log
        ├─ Google Identity Services          ← sign-in
        ├─ SMTP provider (Brevo/Gmail)       ← email
        ├─ Meta WhatsApp Cloud API           ← WhatsApp
        └─ GitHub Actions                    ← nightly encrypted backup
```

Local development needs no cloud: with no `DATABASE_URL` the app uses PGlite
(real PostgreSQL compiled to WebAssembly) stored in `./data`. The SQL is the same.

### Why these choices
| Need | Choice | Reason |
|---|---|---|
| 8–15 users | Cloudflare Container (Workers Paid) + Supabase free | The existing Node server runs unchanged; one instance; stops when idle |
| Persistent storage | PostgreSQL | Constraints protect data; reports are SQL |
| Scheduled reminders | Cloudflare Cron Trigger → `/api/cron/tick` | The call also starts a stopped container. The tick is idempotent (dedupe keys), so late or double calls are safe |
| Sign-in | Google Identity Services | Chosen by client. Only emails added by CEO can enter |
| Critical ringtone | In-app alert + PWA push | Browser cannot ring when closed; push shows a sticky notification |
| Files | PostgreSQL `bytea`, 5 MB limit | One less service for a small team |

## 2. Roles and visibility
| Role | Sees | Can approve |
|---|---|---|
| Employee | Own tasks, plans, reports, leave, WFH, stories; meetings they attend | No |
| Manager | Self + direct and indirect reports (team) | No |
| Designated manager (`org_wide`) | Whole organisation | Yes |
| CEO | Whole organisation, settings, users | Yes |

Everyone's own requests are visible to themselves. Nobody approves their own request.

## 3. Database (PostgreSQL)

**People:** `employees`, `departments`
**Work:** `programmes` → `projects` → `tasks` ⟷ `task_assignees`, `task_dependencies`,
`task_comments`, `deadline_changes`, `attachments`
**Daily:** `daily_plans`+`daily_plan_items`, `daily_reports`+`daily_report_tasks`
**Time off:** `leave_types`, `leave_balances`, `leave_requests`, `wfh_requests`, `weekend_work`
**Approvals:** `approvals` + `approval_history` (one row per request of any type)
**Meetings & field stories:** `meetings`, `meeting_participants`, `meeting_actions` (→ task), `stories`
**Alerts:** `notifications`, `outbox` (email/WhatsApp/push log), `push_subscriptions`
**System:** `settings` (JSON), `holidays`, `audit_log`

Links that keep project and employee tracking joined:
`tasks.project_id` + `task_assignees.employee_id`. One query answers both
"what is Priya doing across projects?" and "who is doing what in Kozhikode?".
Meetings, stories, weekend work and daily-report task links also carry `project_id`
(directly or through the task).

### Code map
```
server/
  app.js            wiring, security headers, CSRF header check, query-filter checks, error handler
  config.js         environment variables; refuses unsafe production settings
  db/               schema.sql, index.js (PostgreSQL or embedded), init.js (baseline + first CEO), seed.js (demo), restore.js
  lib/              auth + scope (who sees whom), access (task/meeting visibility), dates, settings (working week, holidays), validate, audit
  services/         tasks (rules, recurring), leaveRules, approvals (decide/cancel), notify + channels (email, WhatsApp, push),
                    reminders (scheduler tick), reports (12 reports + dashboards), export (Excel, PDF)
  routes/           session, people, tasks, daily, leave (leave, WFH, weekend, approvals), meetings (+stories), files, admin (reports, settings, cron, backup)
public/             index.html, css/app.css, js/ (main, api, ui, alerts, views/*), sw.js, manifest, icons   — no build step
scripts/            backup.js, restore.js, vapid.js
test/               101 tests (node:test) · e2e/  browser checks (Playwright + axe-core)
```
Run the same tests on a real PostgreSQL server with `TEST_DATABASE_URL=postgresql://user@host/db npm test`.

## 4. Key rules (all covered by tests)
- Leave days = working days only (excludes weekly-off days and holidays); half-day = 0.5.
- No overlap between pending/approved leave; no WFH on leave days; no overlapping WFH.
- Leave balance cannot go below zero (except unpaid). Comp-off is earned from approved weekend work.
- Weekend work needs prior approval and must fall on an off day.
- A task cannot be completed while a dependency is open; late completion needs a delay reason;
  completion by an employee goes to manager verification.
- Deadline change = approval request; approved → new deadline saved, old one kept in history.
- Reminders: working days only, skip staff on approved leave, once per person per day.

## 5. Implementation plan
1. Schema, DB layer, config, auth, RBAC helpers
2. Employees, projects, programmes, settings
3. Tasks (multi-assignee, dependencies, recurring, comments, files, verification)
4. Daily plan / report + compliance
5. Leave, WFH, weekend work → Approval centre
6. Meetings, actions → tasks, stories
7. Notifications + reminder scheduler + email/WhatsApp/push
8. Reports, dashboards, Excel/PDF export
9. Frontend (PWA)
10. Sample data, tests, security hardening, backup, deployment docs

## 6. External services to connect (see README for steps)
1. **Supabase** → `DATABASE_URL` (persistent storage)
2. **Google Cloud OAuth client** → `GOOGLE_CLIENT_ID` (sign-in)
3. **SMTP (Brevo free 300/day, or Gmail app password)** → `SMTP_*` (email)
4. **Meta WhatsApp Cloud API** → `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` + one approved template (WhatsApp)
5. **GitHub Actions secrets** `APP_URL`, `CRON_SECRET`, `BACKUP_PASSPHRASE` (nightly backup)
6. **Cloudflare** (Workers Paid) → hosting and the reminder scheduler (`cloudflare/`, secrets with `wrangler secret put`); **VAPID keys** (generated by `npm run vapid`) for push/ringtone
