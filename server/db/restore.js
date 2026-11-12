// Restore a JSON backup (made by Settings > Backup or scripts/backup.js) into a database.
import { BACKUP_TABLES } from '../routes/admin.js';

/** Restore into an EMPTY database, or pass { wipe: true } to clear everything first. */
export async function restoreBackup(db, backup, { wipe = false } = {}) {
  if (!backup?.tables || backup.app !== 'insight-staff-tracker') throw new Error('This file is not an Insight backup.');
  const existing = await db.val('SELECT COUNT(*) FROM employees');
  if (existing > 0 && !wipe) throw new Error('The database is not empty. Restore into an empty database, or use the wipe option on purpose.');
  const counts = {};
  await db.tx(async (t) => {
    if (wipe) await t.query(`TRUNCATE ${[...BACKUP_TABLES, 'attachments', 'outbox'].join(', ')} RESTART IDENTITY CASCADE`);
    for (const table of [...BACKUP_TABLES, 'attachments']) {
      let rows = backup.tables[table];
      if (!rows || !rows.length) { counts[table] = 0; continue; }
      const cols = (await t.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position", [table])).map((c) => c.column_name);
      if (table === 'attachments') {
        for (const r of rows) await t.query(`INSERT INTO attachments(${cols.join(',')}) VALUES (${cols.map((c, i) => (c === 'data' ? `decode($${i + 1}, 'base64')` : `$${i + 1}`)).join(',')})`, cols.map((c) => r[c]));
      } else {
        const list = cols.join(', ');
        await t.query(`INSERT INTO ${table}(${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
      }
      counts[table] = rows.length;
      const hasId = cols.includes('id') && (await t.val("SELECT pg_get_serial_sequence($1, 'id')", [table]));
      if (hasId) await t.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), (SELECT MAX(id) FROM ${table}) IS NOT NULL)`);
    }
  });
  return counts;
}
