import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../server/db/index.js';
import { seedDemo } from '../server/db/seed.js';
import { copyStaff } from '../server/db/copyStaff.js';

async function localWithRealStaff() {
  const src = await createDb({ dataDir: ':memory:' });
  await seedDemo(src, '2026-11-12');
  const anitha = await src.val("SELECT id FROM employees WHERE email = 'anitha.kumar@example.org'");
  await src.query("INSERT INTO departments(name) VALUES ('Field Team') ON CONFLICT DO NOTHING");
  const dept = await src.val("SELECT id FROM departments WHERE name = 'Field Team'");
  const lead = await src.val("INSERT INTO employees(name, email, role, manager_id, department_id, whatsapp) VALUES ('Real Lead', 'Lead@Real.in', 'manager', $1, $2, '9800000001') RETURNING id", [anitha, dept]);
  await src.query("INSERT INTO employees(name, email, role, manager_id, designation) VALUES ('Real Staff', 'staff@real.in', 'employee', $1, 'Officer')", [lead]);
  await src.query("INSERT INTO employees(name, email, role, active) VALUES ('Old Staff', 'old@real.in', 'employee', false)");
  return src;
}

test('copy-staff: check only writes nothing and lists only real active staff', async () => {
  const src = await localWithRealStaff(); const dst = await createDb({ dataDir: ':memory:' });
  const { plan } = await copyStaff(src, dst, { ceoEmail: 'ceo@real.in' });
  assert.deepEqual(plan.map((p) => p.email), ['lead@real.in', 'staff@real.in']);
  assert.equal(await dst.val('SELECT COUNT(*) FROM employees'), 0);
  await src.close(); await dst.close();
});

test('copy-staff: copies real staff, keeps real reporting lines, links sample managers to the CEO', async () => {
  const src = await localWithRealStaff(); const dst = await createDb({ dataDir: ':memory:' });
  await copyStaff(src, dst, { ceoEmail: 'CEO@real.in', apply: true });
  const rows = await dst.query('SELECT e.email, e.role, e.whatsapp, e.designation, d.name AS dept, m.email AS mgr FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id ORDER BY e.email');
  assert.deepEqual(rows.map((r) => [r.email, r.role, r.mgr]), [
    ['ceo@real.in', 'ceo', null], ['lead@real.in', 'manager', 'ceo@real.in'], ['staff@real.in', 'employee', 'lead@real.in']]);
  assert.equal(rows[1].dept, 'Field Team'); assert.equal(rows[1].whatsapp, '9800000001'); assert.equal(rows[2].designation, 'Officer');
  assert.equal(await dst.val("SELECT COUNT(*) FROM employees WHERE email LIKE '%@example.org'"), 0);

  // Running it again updates, never duplicates.
  const again = await copyStaff(src, dst, { ceoEmail: 'ceo@real.in', apply: true });
  assert.deepEqual(again.plan.map((p) => p.action), ['update', 'update']);
  assert.equal(await dst.val('SELECT COUNT(*) FROM employees'), 3);
  await src.close(); await dst.close();
});

test('copy-staff: a local real CEO record updates the CEO account and keeps its CEO role', async () => {
  const src = await localWithRealStaff(); const dst = await createDb({ dataDir: ':memory:' });
  await dst.query("INSERT INTO employees(name, email, role) VALUES ('CEO', 'ceo@real.in', 'ceo')");
  await src.query("INSERT INTO employees(name, email, role) VALUES ('Real CEO Name', 'ceo@real.in', 'employee')");
  await copyStaff(src, dst, { ceoEmail: 'ceo@real.in', apply: true });
  const ceo = await dst.one("SELECT name, role, manager_id FROM employees WHERE email = 'ceo@real.in'");
  assert.deepEqual(ceo, { name: 'Real CEO Name', role: 'ceo', manager_id: null });
  await src.close(); await dst.close();
});

test('copy-staff: refuses when the target has people but not the CEO account', async () => {
  const src = await localWithRealStaff(); const dst = await createDb({ dataDir: ':memory:' });
  await dst.query("INSERT INTO employees(name, email, role) VALUES ('Someone', 'x@real.in', 'ceo')");
  await assert.rejects(copyStaff(src, dst, { ceoEmail: 'ceo@real.in', apply: true }), /none with the CEO email/);
  await src.close(); await dst.close();
});
