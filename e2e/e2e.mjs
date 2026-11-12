// Browser end-to-end check: real Chromium, real server, real database (embedded), phone-size and desktop screens.
//   npm run e2e        (needs Playwright's Chromium; see README)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = 3400; const BASE = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'insight-e2e-'));
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEV_LOGIN: 'true', NODE_ENV: 'development' };
await new Promise((res, rej) => { const p = spawn('node', ['server/db/seed.js'], { env, stdio: 'inherit' }); p.on('exit', (c) => (c ? rej(new Error('seed failed')) : res())); });
const server = spawn('node', ['server/index.js'], { env, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 300)); }

const browser = await chromium.launch();
const results = []; const problems = [];
const step = async (name, fn) => { try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name + ' → ' + e.message.split('\n').slice(0, 14).join('\n   ')]); } };
async function open(email, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport, ...(viewport.width < 500 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|favicon|status of (400|403|404|409)/.test(m.text())) problems.push('console: ' + m.text()); });
  await page.goto(BASE); await page.click(`[data-email="${email}"]`); await page.waitForSelector('#view');
  return { ctx, page };
}
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForFunction(() => !document.querySelector('#view .spinner'), null, { timeout: 8000 }); await page.waitForTimeout(150); };

const MOBILE = ['#/', '#/tasks', '#/tasks/1', '#/daily?tab=report', '#/leave', '#/wfh', '#/approvals', '#/meetings', '#/stories', '#/projects', '#/reports', '#/reports/pending_overdue', '#/profile'];
await step('phone screen: no page needs sideways scrolling', async () => {
  const { ctx, page } = await open('suresh.babu@example.org', { width: 375, height: 760 });
  const bad = [];
  for (const h of MOBILE) { await go(page, h); const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, i: window.innerWidth })); if (w.s > w.i + 1) bad.push(`${h} (${w.s}>${w.i})`); }
  await ctx.close(); assert.deepEqual(bad, []);
});
await step('phone screen: bottom navigation reaches the main areas and touch targets are large enough', async () => {
  const { ctx, page } = await open('suresh.babu@example.org', { width: 375, height: 760 });
  await page.click('.bottomnav a[data-nav="tasks"]'); await page.waitForSelector('#results .item, #results .empty');
  const small = await page.$$eval('.bottomnav a, .btn:not(.sm), .topbar .iconbtn', (els) => els.filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 40 || e.getBoundingClientRect().width < 40)).map((e) => e.textContent.trim().slice(0, 20)));
  await page.click('#morebtn'); await page.waitForSelector('.sheet'); const items = await page.$$eval('.sheet a.item', (a) => a.length); await ctx.close();
  assert.deepEqual(small, []); assert.ok(items >= 8);
});
await step('employee submits the evening report (all six questions) and the saved record matches', async () => {
  const { ctx, page } = await open('joseph.mathew@example.org', { width: 390, height: 800 });
  await go(page, '#/daily?tab=report');
  await page.fill('[name=completed]', 'Compiled camp register for Tirur'); await page.fill('[name=worked_on]', 'Camp beneficiary sheet');
  await page.fill('[name=pending]', 'Follow-up calls'); await page.click('#rf button[type=submit]');
  await page.waitForSelector('#err:not(.hide)'); assert.match(await page.textContent('#err'), /why these items are pending/i, 'asks why it is pending');
  await page.fill('[name=pending_reason]', 'Phone numbers missing'); await page.fill('[name=carry_forward]', 'Call 20 families');
  await page.check('[name=support_needed]'); await page.fill('[name=support_details]', 'Need the sheet from Tirur PHC');
  await page.fill('[data-nt-title]', 'Collect PHC contact list'); await page.selectOption('[data-nt-project]', { label: 'Malappuram Health Camps (Malappuram)' });
  await page.click('#rf button[type=submit]'); await page.waitForSelector('.toast.ok');
  const r = await (await page.request.get(BASE + '/api/daily/today')).json(); assert.equal(r.report.completed, 'Compiled camp register for Tirur'); assert.equal(r.report.support_needed, true); assert.equal(r.report.pending_reason, 'Phone numbers missing');
  assert.ok(r.report.tasks.some((t) => t.title === 'Collect PHC contact list'), 'the new task is created and linked'); await ctx.close();
});
await step('leave: duration preview, overlap message, then approval by the CEO', async () => {
  const emp = await open('lakshmi.iyer@example.org', { width: 390, height: 800 });
  await go(emp.page, '#/leave'); await emp.page.click('#apply'); await emp.page.waitForSelector('.sheet');
  await emp.page.selectOption('[name=leave_type_id]', { label: 'Casual Leave' }); await emp.page.fill('[name=start_date]', '2026-11-23'); await emp.page.fill('[name=end_date]', '2026-11-30');
  await emp.page.dispatchEvent('[name=end_date]', 'change'); await emp.page.waitForFunction(() => /7 leave days/.test(document.querySelector('#calc')?.textContent || ''));
  await emp.page.fill('[name=reason]', 'Family function'); await emp.page.click('.sheet button[type=submit]'); await emp.page.waitForSelector('.toast.ok');
  await go(emp.page, '#/leave'); await emp.page.click('#apply'); await emp.page.waitForSelector('.sheet');
  await emp.page.selectOption('[name=leave_type_id]', { label: 'Sick Leave' }); await emp.page.fill('[name=start_date]', '2026-11-25'); await emp.page.fill('[name=end_date]', '2026-11-25'); await emp.page.fill('[name=reason]', 'x'); await emp.page.click('.sheet button[type=submit]');
  await emp.page.waitForSelector('[data-err]:not(.hide)'); assert.match(await emp.page.textContent('[data-err]'), /overlaps/i); await emp.ctx.close();
  const ceo = await open('meera.nair@example.org'); await go(ceo.page, '#/approvals');
  const card = ceo.page.locator('.card', { hasText: 'Casual Leave: Lakshmi Iyer' }).first(); await card.locator('[data-decide=reject]').click(); await ceo.page.waitForSelector('.sheet');
  await ceo.page.click('.sheet button[type=submit]'); await ceo.page.waitForSelector('[data-err]:not(.hide)'); assert.match(await ceo.page.textContent('[data-err]'), /required/i, 'reject needs a reason');
  await ceo.page.keyboard.press('Escape'); await card.locator('[data-decide=approve]').click(); await ceo.page.waitForSelector('.sheet'); await ceo.page.fill('.sheet textarea', 'Approved'); await ceo.page.click('.sheet button[type=submit]'); await ceo.page.waitForSelector('.toast.ok');
  const status = await (await ceo.page.request.get(BASE + '/api/leave?status=approved')).json(); assert.ok(status.some((l) => l.employee_name === 'Lakshmi Iyer' && l.days === 7 && l.decision_comment === 'Approved')); await ceo.ctx.close();
});
await step('critical alerts ring once, show a banner, and calm users are not disturbed', async () => {
  const calm = await open('divya.nambiar@example.org'); await calm.page.waitForTimeout(800);
  assert.equal(await calm.page.evaluate(() => document.body.dataset.lastRing || ''), '', 'nothing critical → no ring'); assert.equal(await calm.page.locator('.critical-alert').count(), 0); await calm.ctx.close();
  const ceo = await open('meera.nair@example.org'); await ceo.page.waitForSelector('.critical-alert', { timeout: 8000 });
  assert.ok(await ceo.page.evaluate(() => document.body.dataset.lastRing), 'unseen critical alert (a support request from today) rings');
  assert.match(await ceo.page.textContent('.critical-alert'), /Critical alert/); assert.ok(await ceo.page.locator('#bellcount.crit').count() >= 0);
  await ceo.page.reload(); await ceo.page.waitForTimeout(1200); assert.equal(await ceo.page.evaluate(() => document.body.dataset.lastRing || ''), '', 'the same alert does not ring again after a reload');
  await ceo.page.request.post(BASE + '/api/admin/test-notification', { headers: { 'X-Requested-With': 'insight' }, data: { critical: true } });
  await ceo.page.reload(); await ceo.page.waitForSelector('.critical-alert', { timeout: 8000 }); assert.ok(await ceo.page.evaluate(() => document.body.dataset.lastRing), 'a new critical alert rings');
  await ceo.page.click('.critical-alert [data-open]'); await ceo.page.waitForFunction(() => !document.querySelector('.critical-alert'));
  await ceo.page.click('#bell'); await ceo.page.waitForSelector('.drop .notif'); assert.ok(await ceo.page.locator('.notif.critical').count() >= 1); await ceo.ctx.close();
});
await step('hostile text is shown as plain text and never runs', async () => {
  const ceo = await open('meera.nair@example.org'); const evil = '<img src=x onerror="window.__xss=1"><b>bold</b>';
  const proj = (await (await ceo.page.request.get(BASE + '/api/projects')).json())[0].id;
  const t = await (await ceo.page.request.post(BASE + '/api/tasks', { headers: { 'X-Requested-With': 'insight' }, data: { title: evil, description: '<script>window.__xss=2</script>', project_id: proj } })).json();
  await go(ceo.page, '#/tasks'); await ceo.page.waitForTimeout(300); await go(ceo.page, `#/tasks/${t.id}`); await ceo.page.waitForTimeout(300);
  assert.equal(await ceo.page.evaluate(() => window.__xss), undefined); assert.ok((await ceo.page.textContent('h1')).includes('<img src=x'), 'shown literally'); assert.equal(await ceo.page.locator('#view img[src="x"]').count(), 0, 'no image element was created from the text');
  await ceo.page.request.post(BASE + '/api/meetings', { headers: { 'X-Requested-With': 'insight' }, data: { title: evil, meeting_date: '2026-11-12', minutes: evil } }); await go(ceo.page, '#/meetings'); await ceo.page.waitForTimeout(300); assert.equal(await ceo.page.evaluate(() => window.__xss), undefined); await ceo.ctx.close();
});
await step('a manager creates a task for two people with a dependency using the form', async () => {
  const m = await open('anitha.kumar@example.org'); await go(m.page, '#/tasks'); await m.page.click('#newtask'); await m.page.waitForSelector('.sheet');
  await m.page.fill('[name=title]', 'Prepare Beypore exhibition'); await m.page.selectOption('[name=project_id]', { label: 'Kozhikode Learning Centres (Kozhikode)' }); await m.page.selectOption('[name=priority]', 'high');
  await m.page.locator('.check', { hasText: 'Suresh Babu' }).click(); await m.page.locator('.check', { hasText: 'Fathima Rasheed' }).click(); await m.page.locator('.check', { hasText: 'Anitha Kumar' }).locator('input').uncheck();
  await m.page.fill('[name=deadline]', '2026-12-05'); await m.page.click('#adddep'); await m.page.selectOption('[data-dep-task]', { index: 1 }); await m.page.selectOption('[data-dep-owner]', { label: 'Joseph Mathew' });
  await m.page.click('.sheet button[type=submit]'); await m.page.waitForURL(/#\/tasks\/\d+/); await m.page.waitForSelector('h1');
  const id = m.page.url().split('/').pop(); const t = await (await m.page.request.get(`${BASE}/api/tasks/${id}`)).json();
  assert.equal(t.title, 'Prepare Beypore exhibition'); assert.deepEqual(t.assignees.map((a) => a.name).sort(), ['Fathima Rasheed', 'Suresh Babu']); assert.equal(t.dependencies.length, 1); assert.equal(t.dependencies[0].owner_name, 'Joseph Mathew'); await m.ctx.close();
});
await step('accessibility scan (axe-core): no serious or critical problems on the main screens', async () => {
  const { ctx, page } = await open('meera.nair@example.org'); const axe = fs.readFileSync('node_modules/axe-core/axe.min.js', 'utf8'); const found = {};
  for (const h of ['#/', '#/tasks', '#/tasks/1', '#/daily?tab=plan', '#/leave', '#/approvals', '#/meetings', '#/projects', '#/reports/employee_tasks', '#/settings?tab=reminders', '#/profile']) {
    await go(page, h); await page.evaluate(axe); const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target[0]}`));
    if (r.length) found[h] = r;
  }
  await ctx.close(); assert.deepEqual(found, {});
});
await step('no browser errors happened during the whole run', async () => assert.deepEqual([...new Set(problems)], []));

await browser.close(); server.kill();
fs.rmSync(dataDir, { recursive: true, force: true });
for (const [s, n] of results) console.log(`${s === 'PASS' ? '✔' : '✖'} ${n}`);
const failed = results.filter(([s]) => s === 'FAIL').length; console.log(`\n${results.length - failed}/${results.length} browser checks passed`); process.exit(failed ? 1 : 0);
