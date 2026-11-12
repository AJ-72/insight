import { loadConfig } from '../server/config.js';
import { createDb } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { seedDemo } from '../server/db/seed.js';

/** Start the real app on a random port with an in-memory database and a fixed clock. */
export async function startApp({ seed = true, at = '2026-11-12T04:00:00Z', overrides = {} } = {}) {
  const cfg = loadConfig({ test: true, devLogin: true, production: false, dataDir: ':memory:', databaseUrl: '', cronSecret: 'test-cron-secret-123456', ...overrides });
  // Set TEST_DATABASE_URL to run the same tests on a real PostgreSQL server (each app gets its own schema).
  let db;
  if (process.env.TEST_DATABASE_URL) {
    const pg = (await import('pg')).default; const schema = `t${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL }); await c.connect(); await c.query(`CREATE SCHEMA ${schema}`); await c.end();
    const u = new URL(process.env.TEST_DATABASE_URL); u.searchParams.set('options', `-c search_path=${schema}`);
    db = await createDb({ url: u.toString() }); db.schemaName = schema;
  } else db = await createDb({ dataDir: ':memory:' });
  const clock = { now: new Date(at) };
  const { app, ctx } = createApp({ db, cfg, now: () => clock.now, log: { error() {}, log() {}, warn() {} } });
  if (seed) await seedDemo(db, ctx.today());
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  /** A signed-in client for the person with this email. */
  async function as(email) {
    let cookie = '';
    const call = async (method, path, body, extra = {}) => {
      const headers = { 'X-Requested-With': 'insight', ...(extra.headers || {}) };
      if (cookie) headers.Cookie = cookie;
      let payload;
      if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
      const res = await fetch(base + path, { method, headers, body: payload, redirect: 'manual' });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
      return { status: res.status, data, headers: res.headers };
    };
    const c = { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), put: (p, b) => call('PUT', p, b ?? {}), patch: (p, b) => call('PATCH', p, b ?? {}), del: (p) => call('DELETE', p), call };
    if (email) { const r = await c.post('/api/auth/dev', { email }); if (r.status !== 200) throw new Error('login failed: ' + JSON.stringify(r.data)); }
    return c;
  }
  const emp = async (name) => (await db.one('SELECT * FROM employees WHERE name ILIKE $1', [`%${name}%`]));
  const close = async () => { await new Promise((r) => server.close(r)); await db.close(); };
  return { ctx, db, cfg, base, clock, as, emp, close, today: ctx.today() };
}
export const EMAIL = (first, last) => `${first}.${last}@example.org`;
export const USERS = { ceo: 'meera.nair@example.org', designated: 'rahul.menon@example.org', manager: 'anitha.kumar@example.org', manager2: 'vivek.pillai@example.org', suresh: 'suresh.babu@example.org', fathima: 'fathima.rasheed@example.org', divya: 'divya.nambiar@example.org', joseph: 'joseph.mathew@example.org', lakshmi: 'lakshmi.iyer@example.org', nikhil: 'nikhil.raj@example.org', arjun: 'arjun.das@example.org' };
