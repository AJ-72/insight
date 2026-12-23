// Baseline data every installation needs, and the first CEO account.
// Run automatically at start-up (safe to repeat) or with `npm run init`.
import { fileURLToPath } from 'node:url';

export const DEFAULT_LEAVE_TYPES = [
  { name: 'Casual Leave', annual_quota: 12, paid: true, allow_half_day: true, check_balance: true, is_comp_off: false },
  { name: 'Sick Leave', annual_quota: 12, paid: true, allow_half_day: true, check_balance: true, is_comp_off: false },
  { name: 'Earned Leave', annual_quota: 15, paid: true, allow_half_day: true, check_balance: true, is_comp_off: false },
  { name: 'Comp-off', annual_quota: 0, paid: true, allow_half_day: true, check_balance: true, is_comp_off: true },
  { name: 'Unpaid Leave', annual_quota: 0, paid: false, allow_half_day: true, check_balance: false, is_comp_off: false },
];

const MIGRATIONS = [
  `ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS due_date date`,
  `ALTER TABLE daily_plan_items ADD COLUMN IF NOT EXISTS subtask_id int REFERENCES subtasks(id) ON DELETE SET NULL`,
];

export async function ensureBaseline(db) {
  for (const sql of MIGRATIONS) {
    try { await db.query(sql); } catch (e) { if (!e.message?.includes('already exists')) throw e; }
  }
  // Older databases only allow three roles: widen the check so the 'admin' role can be stored (safe to repeat).
  await db.query("ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_role_check");
  await db.query("ALTER TABLE employees ADD CONSTRAINT employees_role_check CHECK (role IN ('ceo','admin','manager','employee'))");
  if (!(await db.val('SELECT COUNT(*) FROM leave_types'))) {
    for (const t of DEFAULT_LEAVE_TYPES) await db.query('INSERT INTO leave_types(name, annual_quota, paid, allow_half_day, check_balance, is_comp_off) VALUES ($1,$2,$3,$4,$5,$6)', [t.name, t.annual_quota, t.paid, t.allow_half_day, t.check_balance, t.is_comp_off]);
  }
  if (!(await db.one("SELECT 1 AS ok FROM projects WHERE name = 'General / Administration'"))) {
    await db.query("INSERT INTO projects(name, status, description) VALUES ('General / Administration', 'active', 'Office, admin and other work that does not belong to a programme project.')");
  }
}

/** Makes sure the configured admin email has an active admin account (creates or upgrades it). Safe to repeat. */
export async function ensureAdmin(db, cfg) {
  const email = (cfg.adminEmail || '').toLowerCase();
  if (!email) return false;
  const ex = await db.one('SELECT id, role, active FROM employees WHERE lower(email) = $1', [email]);
  if (!ex) {
    await db.query("INSERT INTO employees(name, email, designation, role, daily_reports, joining_date) VALUES ('Administrator',$1,'Administrator','admin', false, CURRENT_DATE)", [email]);
    console.log(`[init] Created the admin account for ${email}.`); return true;
  }
  if (ex.role !== 'ceo' && (ex.role !== 'admin' || !ex.active)) { await db.query("UPDATE employees SET role = 'admin', active = true WHERE id = $1", [ex.id]); return true; }
  return false;
}

export async function ensureCeo(db, cfg) {
  await ensureBaseline(db);
  if (await db.val('SELECT COUNT(*) FROM employees')) return false;
  if (!cfg.ceoEmail) { console.warn('[warn] No employees exist and CEO_EMAIL is not set. Set CEO_EMAIL to create the first account (or run `npm run seed` for demo data).'); return false; }
  await db.query("INSERT INTO employees(name, email, designation, role, daily_reports, joining_date) VALUES ($1,$2,'Chief Executive Officer','ceo', false, CURRENT_DATE)", ['CEO', cfg.ceoEmail]);
  console.log(`[init] Created the CEO account for ${cfg.ceoEmail}. Sign in with Google, then add the team under People.`);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadConfig } = await import('../config.js');
  const { createDb } = await import('./index.js');
  const cfg = loadConfig(); const db = await createDb({ url: cfg.databaseUrl, dataDir: cfg.dataDir });
  await ensureCeo(db, cfg); await db.close();
}
