-- Insight for Innovation: schema (PostgreSQL 15+ / PGlite compatible)

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS holidays (
  id serial PRIMARY KEY,
  date date NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS employees (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text,
  whatsapp text,
  emergency_contact text,
  address text,
  designation text,
  department_id int REFERENCES departments(id) ON DELETE SET NULL,
  joining_date date,
  role text NOT NULL DEFAULT 'employee' CHECK (role IN ('ceo','admin','manager','employee')),
  org_wide boolean NOT NULL DEFAULT false,
  manager_id int REFERENCES employees(id) ON DELETE SET NULL,
  daily_reports boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  notify_email boolean NOT NULL DEFAULT true,
  notify_whatsapp boolean NOT NULL DEFAULT true,
  notify_inapp boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login timestamptz
);

CREATE TABLE IF NOT EXISTS programmes (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  description text
);

CREATE TABLE IF NOT EXISTS projects (
  id serial PRIMARY KEY,
  programme_id int REFERENCES programmes(id) ON DELETE SET NULL,
  name text NOT NULL,
  location text,
  lead_id int REFERENCES employees(id) ON DELETE SET NULL,
  start_date date,
  end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','on_hold','completed')),
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS tasks (
  id serial PRIMARY KEY,
  code text GENERATED ALWAYS AS ('T-' || lpad(id::text, 4, '0')) STORED,
  title text NOT NULL,
  description text,
  project_id int NOT NULL REFERENCES projects(id),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  start_date date,
  deadline date,
  original_deadline date,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','completed','on_hold','blocked')),
  progress int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  completion_date date,
  delay_reason text,
  verification_status text NOT NULL DEFAULT 'not_required' CHECK (verification_status IN ('not_required','pending','verified','returned')),
  verified_by int REFERENCES employees(id) ON DELETE SET NULL,
  verified_at timestamptz,
  verification_comment text,
  recurrence text NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','daily','weekly','monthly')),
  recur_interval int NOT NULL DEFAULT 1 CHECK (recur_interval >= 1),
  recur_until date,
  is_template boolean NOT NULL DEFAULT false,
  recur_parent_id int REFERENCES tasks(id) ON DELETE SET NULL,
  meeting_action_id int,
  created_by int REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (deadline IS NULL OR start_date IS NULL OR deadline >= start_date)
);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks(status);
CREATE UNIQUE INDEX IF NOT EXISTS tasks_recur_unique ON tasks(recur_parent_id, start_date) WHERE recur_parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS task_assignees (
  task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, employee_id)
);
CREATE INDEX IF NOT EXISTS task_assignees_emp_idx ON task_assignees(employee_id);

-- Sub-tasks: one level deep under a parent task
CREATE TABLE IF NOT EXISTS subtasks (
  id serial PRIMARY KEY,
  task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text DEFAULT '',
  assignee_id int REFERENCES employees(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done')),
  completed_by int REFERENCES employees(id) ON DELETE SET NULL,
  completed_at timestamptz,
  created_by int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  due_date date
);
CREATE INDEX IF NOT EXISTS idx_subtasks_task_id ON subtasks(task_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_assignee ON subtasks(assignee_id);

CREATE TABLE IF NOT EXISTS subtask_comments (
  id serial PRIMARY KEY,
  subtask_id int NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subtask_comments_subtask_id ON subtask_comments(subtask_id);

CREATE TABLE IF NOT EXISTS task_comments (
  id serial PRIMARY KEY,
  task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id int REFERENCES employees(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deadline_changes (
  id serial PRIMARY KEY,
  task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  old_deadline date,
  new_deadline date NOT NULL,
  reason text,
  changed_by int REFERENCES employees(id) ON DELETE SET NULL,
  approval_id int,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attachments (
  id serial PRIMARY KEY,
  entity_type text NOT NULL CHECK (entity_type IN ('task','story','meeting','wfh','weekend','leave','subtask')),
  entity_id int NOT NULL,
  filename text NOT NULL,
  mime text NOT NULL,
  size int NOT NULL,
  data bytea NOT NULL,
  uploaded_by int REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attachments_entity_idx ON attachments(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS daily_plans (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  plan_date date NOT NULL,
  notes text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, plan_date)
);
CREATE TABLE IF NOT EXISTS daily_plan_items (
  id serial PRIMARY KEY,
  plan_id int NOT NULL REFERENCES daily_plans(id) ON DELETE CASCADE,
  task_id int REFERENCES tasks(id) ON DELETE SET NULL,
  subtask_id int REFERENCES subtasks(id) ON DELETE SET NULL,
  text text
);

CREATE TABLE IF NOT EXISTS attendance (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date date NOT NULL,
  check_in time,
  check_out time,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'absent', 'half_day')),
  note text,
  UNIQUE(employee_id, date)
);

CREATE TABLE IF NOT EXISTS daily_reports (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  report_date date NOT NULL,
  completed text,
  worked_on text,
  pending text,
  pending_reason text,
  carry_forward text,
  support_needed boolean NOT NULL DEFAULT false,
  support_details text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, report_date)
);
CREATE TABLE IF NOT EXISTS daily_report_tasks (
  id serial PRIMARY KEY,
  report_id int NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
  task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  progress_after int,
  note text
);

CREATE TABLE IF NOT EXISTS leave_types (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  annual_quota numeric(5,1) NOT NULL DEFAULT 0,
  paid boolean NOT NULL DEFAULT true,
  allow_half_day boolean NOT NULL DEFAULT true,
  check_balance boolean NOT NULL DEFAULT true,
  is_comp_off boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS leave_balances (
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type_id int NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
  year int NOT NULL,
  allotted numeric(5,1) NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, leave_type_id, year)
);
CREATE TABLE IF NOT EXISTS leave_requests (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type_id int NOT NULL REFERENCES leave_types(id),
  start_date date NOT NULL,
  end_date date NOT NULL,
  half_day text NOT NULL DEFAULT 'none' CHECK (half_day IN ('none','first','second')),
  days numeric(5,1) NOT NULL CHECK (days > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by int REFERENCES employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS leave_emp_idx ON leave_requests(employee_id, start_date);

CREATE TABLE IF NOT EXISTS wfh_requests (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  days numeric(5,1) NOT NULL,
  reason text NOT NULL,
  planned_activities text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by int REFERENCES employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  actual_work text,
  actual_submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS wfh_emp_idx ON wfh_requests(employee_id, start_date);

CREATE TABLE IF NOT EXISTS weekend_work (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  project_id int NOT NULL REFERENCES projects(id),
  planned_hours numeric(4,1) NOT NULL CHECK (planned_hours > 0 AND planned_hours <= 24),
  planned_work text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by int REFERENCES employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  actual_hours numeric(4,1),
  deliverables text,
  completed_at timestamptz,
  comp_off_granted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS weekend_emp_idx ON weekend_work(employee_id, work_date);

CREATE TABLE IF NOT EXISTS approvals (
  id serial PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('leave','wfh','weekend','extension','other')),
  ref_id int,
  requester_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title text NOT NULL,
  summary text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by int REFERENCES employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approvals_status_idx ON approvals(status, type);
CREATE TABLE IF NOT EXISTS approval_history (
  id serial PRIMARY KEY,
  approval_id int NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  actor_id int REFERENCES employees(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('submitted','approved','rejected','cancelled','commented','reminded')),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS meetings (
  id serial PRIMARY KEY,
  title text NOT NULL,
  meeting_date date NOT NULL,
  start_time text,
  location text,
  kind text NOT NULL DEFAULT 'internal' CHECK (kind IN ('internal','volunteer','parent','partner','donor','community','other')),
  project_id int REFERENCES projects(id) ON DELETE SET NULL,
  agenda text,
  minutes text,
  decisions text,
  external_participants text,
  created_by int REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meeting_participants (
  meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, employee_id)
);
CREATE TABLE IF NOT EXISTS meeting_actions (
  id serial PRIMARY KEY,
  meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  description text NOT NULL,
  responsible_id int REFERENCES employees(id) ON DELETE SET NULL,
  deadline date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done')),
  task_id int REFERENCES tasks(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stories (
  id serial PRIMARY KEY,
  story_date date NOT NULL,
  project_id int REFERENCES projects(id) ON DELETE SET NULL,
  meeting_id int REFERENCES meetings(id) ON DELETE SET NULL,
  recorded_by int NOT NULL REFERENCES employees(id),
  person_type text NOT NULL CHECK (person_type IN ('volunteer','parent','beneficiary','partner','community','donor','other')),
  person_name text,
  place text,
  title text NOT NULL,
  story text NOT NULL,
  quote text,
  outcome text,
  follow_up text,
  consent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  critical boolean NOT NULL DEFAULT false,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_emp_idx ON notifications(employee_id, read_at);

CREATE TABLE IF NOT EXISTS outbox (
  id serial PRIMARY KEY,
  employee_id int REFERENCES employees(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','push')),
  to_addr text,
  subject text,
  body text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','skipped')),
  error text,
  dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS outbox_dedupe ON outbox(dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY,
  entity text NOT NULL,
  entity_id int,
  action text NOT NULL,
  actor_id int,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log(entity, entity_id);

-- Migrations for existing databases (safe to re-run)
ALTER TABLE daily_plan_items ADD COLUMN IF NOT EXISTS subtask_id int REFERENCES subtasks(id) ON DELETE SET NULL;
