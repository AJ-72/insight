import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');

const PARSERS = { 1082: (v) => v, 1700: (v) => parseFloat(v), 20: (v) => parseInt(v, 10) };

function wrap(raw) {
  // raw.run(sql, params) -> { rows, count }
  const api = {
    run: (sql, params = []) => raw.run(sql, params),
    async query(sql, params = []) { return (await raw.run(sql, params)).rows; },
    async one(sql, params = []) { return (await raw.run(sql, params)).rows[0] || null; },
    async val(sql, params = []) { const r = (await raw.run(sql, params)).rows[0]; return r ? Object.values(r)[0] : null; },
  };
  return api;
}

/** Create a database. With a URL: PostgreSQL (production). Without: embedded PGlite (local/dev/test). */
export async function createDb({ url, dataDir } = {}) {
  let db;
  if (url) {
    const pg = (await import('pg')).default;
    for (const [oid, fn] of Object.entries(PARSERS)) pg.types.setTypeParser(Number(oid), fn);
    const needSsl = !/localhost|127\.0\.0\.1/.test(url);
    const pool = new pg.Pool({ connectionString: url, max: 8, ssl: needSsl ? { rejectUnauthorized: false } : undefined });
    const base = { run: async (sql, params) => { const r = await pool.query(sql, params); return { rows: r.rows, count: r.rowCount }; } };
    db = wrap(base);
    db.kind = 'postgres';
    db.exec = (sql) => pool.query(sql);
    db.tx = async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const t = wrap({ run: async (sql, params) => { const r = await client.query(sql, params); return { rows: r.rows, count: r.rowCount }; } });
        const out = await fn(t);
        await client.query('COMMIT');
        return out;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
      finally { client.release(); }
    };
    db.close = () => pool.end();
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    let lite;
    if (dataDir === ':memory:') lite = new PGlite({ parsers: PARSERS });
    else { fs.mkdirSync(dataDir || './data', { recursive: true }); lite = new PGlite(path.resolve(dataDir || './data', 'pgdata'), { parsers: PARSERS }); }
    await lite.waitReady;
    const mk = (c) => ({ run: async (sql, params) => { const r = await c.query(sql, params); return { rows: r.rows, count: r.affectedRows ?? r.rows.length }; } });
    db = wrap(mk(lite));
    db.kind = 'pglite';
    db.exec = (sql) => lite.exec(sql);
    // PGlite is single-connection; serialise transactions with a simple queue.
    // Errors are logged but NOT swallowed — they propagate to the caller.
    let chain = Promise.resolve();
    db.tx = (fn) => {
      const p = chain.then(() => lite.transaction(async (t) => fn(wrap(mk(t)))));
      chain = p.catch((e) => { console.error('[pglite-tx]', e?.stack || e); return undefined; });
      return p;
    };
    db.close = () => lite.close();
  }
  await db.exec(SCHEMA);
  return db;
}
