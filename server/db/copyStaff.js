// Copy the real, active staff from one database (usually the local test database) to another (usually Supabase).
// Sample people (emails ending in @example.org) and inactive people are skipped.
// Only the people are copied: no tasks, reports, leave or other records.
import { ensureCeo } from './init.js';
import { audit } from '../lib/audit.js';

export const SAMPLE_DOMAIN = '@example.org';

const PROFILE = ['name', 'phone', 'whatsapp', 'emergency_contact', 'address', 'designation', 'joining_date',
  'daily_reports', 'notify_email', 'notify_whatsapp', 'notify_inapp'];

/**
 * @param src source database (read only)
 * @param dst target database
 * @param opts.ceoEmail the CEO_EMAIL account in the target; staff whose manager is not copied report to it
 * @param opts.apply false = only make the plan (nothing is written)
 * @returns { plan: [{ name, email, action, manager, managerNote }], ceoEmail }
 */
export async function copyStaff(src, dst, { ceoEmail, apply = false }) {
  ceoEmail = (ceoEmail || '').trim().toLowerCase();
  if (!ceoEmail) throw new Error('Set CEO_EMAIL to the real CEO email (the same value as on Render).');

  const staff = await src.query(
    `SELECT e.*, d.name AS department_name, m.email AS manager_email
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN employees m ON m.id = e.manager_id
      WHERE e.active AND lower(e.email) NOT LIKE $1
      ORDER BY e.id`, ['%' + SAMPLE_DOMAIN]);
  for (const s of staff) { s.email = s.email.toLowerCase(); if (s.manager_email) s.manager_email = s.manager_email.toLowerCase(); }
  const copied = new Set(staff.map((s) => s.email));

  const existing = new Map((await dst.query('SELECT id, email, role FROM employees')).map((e) => [e.email.toLowerCase(), e]));
  if (!existing.has(ceoEmail) && existing.size > 0 && !copied.has(ceoEmail)) {
    throw new Error(`The target database has people, but none with the CEO email ${ceoEmail}. Check CEO_EMAIL.`);
  }

  const plan = staff.map((s) => {
    let manager = null; let managerNote = 'none';
    if (s.email === ceoEmail) managerNote = 'none (CEO account)';
    else if (s.manager_email && copied.has(s.manager_email)) { manager = s.manager_email; managerNote = 'same as local'; }
    else if (s.manager_email || s.role !== 'ceo') { manager = ceoEmail; managerNote = s.manager_email ? 'CEO (local manager is not copied)' : 'CEO (no manager locally)'; }
    return { name: s.name, email: s.email, action: existing.has(s.email) ? 'update' : 'new', manager, managerNote };
  });
  if (!apply) return { plan, ceoEmail };

  await dst.tx(async (t) => {
    // The CEO account must exist before others can report to it (the app makes it at first start; do it here too).
    if (!existing.size && !copied.has(ceoEmail)) await ensureCeo(t, { ceoEmail });
    const ids = new Map();
    for (const s of staff) {
      let deptId = null;
      if (s.department_name) {
        await t.query('INSERT INTO departments(name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [s.department_name]);
        deptId = await t.val('SELECT id FROM departments WHERE name = $1', [s.department_name]);
      }
      const values = PROFILE.map((k) => s[k]);
      const isCeoAccount = s.email === ceoEmail;
      const role = isCeoAccount ? 'ceo' : s.role; // never take the CEO role away from the CEO_EMAIL account
      const old = existing.get(s.email);
      let id;
      if (old) {
        id = old.id;
        await t.query(`UPDATE employees SET ${PROFILE.map((k, i) => `${k}=$${i + 2}`).join(', ')},
            department_id=$${PROFILE.length + 2}, role=$${PROFILE.length + 3}, org_wide=$${PROFILE.length + 4}, active=true WHERE id=$1`,
          [id, ...values, deptId, role, s.org_wide]);
        await audit(t, 'employee', id, 'updated', null, { source: 'copy-staff' });
      } else {
        id = await t.val(`INSERT INTO employees(email, ${PROFILE.join(', ')}, department_id, role, org_wide, active)
            VALUES ($1, ${PROFILE.map((_, i) => '$' + (i + 2)).join(', ')}, $${PROFILE.length + 2}, $${PROFILE.length + 3}, $${PROFILE.length + 4}, true) RETURNING id`,
          [s.email, ...values, deptId, role, s.org_wide]);
        await audit(t, 'employee', id, 'created', null, { source: 'copy-staff' });
      }
      ids.set(s.email, id);
    }
    const ceoId = ids.get(ceoEmail) ?? await t.val('SELECT id FROM employees WHERE lower(email) = $1', [ceoEmail]);
    for (const p of plan) {
      const managerId = p.manager === null ? null : p.manager === ceoEmail ? ceoId : ids.get(p.manager);
      await t.query('UPDATE employees SET manager_id = $2 WHERE id = $1', [ids.get(p.email), managerId === ids.get(p.email) ? null : managerId]);
    }
  });
  return { plan, ceoEmail };
}
