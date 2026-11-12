// Restore a backup file into the database in DATABASE_URL (or the local ./data database).
//   node scripts/restore.js backups/insight-backup-2026-11-12.json            (empty database only)
//   node scripts/restore.js backups/insight-backup-2026-11-12.json --wipe     (erases current data first!)
import fs from 'node:fs';
import { loadConfig } from '../server/config.js';
import { createDb } from '../server/db/index.js';
import { restoreBackup } from '../server/db/restore.js';

const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/restore.js <backup.json> [--wipe]'); process.exit(1); }
const cfg = loadConfig();
const db = await createDb({ url: cfg.databaseUrl, dataDir: cfg.dataDir });
try {
  const counts = await restoreBackup(db, JSON.parse(fs.readFileSync(file, 'utf8')), { wipe: process.argv.includes('--wipe') });
  console.log('Restored:', counts);
} catch (e) { console.error('Restore failed:', e.message); process.exitCode = 1; }
await db.close();
