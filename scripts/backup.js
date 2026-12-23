// Nightly / manual backup.
//  A) Over HTTP (used by GitHub Actions):  APP_URL=https://... CRON_SECRET=... node scripts/backup.js
//  B) Directly from the database:          DATABASE_URL=postgres://... node scripts/backup.js
// Writes backups/insight-backup-YYYY-MM-DD.json (with attached files).
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.BACKUP_DIR || 'backups';
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const file = path.join(dir, `insight-backup-${stamp}.json`);

if (process.env.APP_URL && process.env.CRON_SECRET) {
  const res = await fetch(`${process.env.APP_URL.replace(/\/$/, '')}/api/cron/backup?files=1`, { headers: { 'x-cron-secret': process.env.CRON_SECRET } });
  if (!res.ok) { console.error(`Backup failed: HTTP ${res.status} ${await res.text()}`); process.exit(1); }
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
} else if (process.env.DATABASE_URL) {
  const { createDb } = await import('../server/db/index.js');
  const { buildBackup } = await import('../server/routes/admin.js');
  const db = await createDb({ url: process.env.DATABASE_URL });
  fs.writeFileSync(file, JSON.stringify(await buildBackup(db, { files: true })));
  await db.close();
} else {
  // Local PGlite mode: use the data directory (DEV_LOGIN, no cloud services)
  const { loadConfig } = await import('../server/config.js');
  const { createDb } = await import('../server/db/index.js');
  const { buildBackup } = await import('../server/routes/admin.js');
  const cfg = loadConfig();
  const db = await createDb({ dataDir: cfg.dataDir });
  fs.writeFileSync(file, JSON.stringify(await buildBackup(db, { files: true })));
  await db.close();
}

const body = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = Object.values(body.tables).reduce((s, t) => s + t.length, 0);
console.log(`Backup saved: ${file} (${Math.round(fs.statSync(file).size / 1024)} KB, ${rows} records)`);
