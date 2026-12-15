// Copy the real, active staff from the local database (./data) to the database in DATABASE_URL (Supabase).
// Sample people (@example.org) and inactive people are skipped. Only people are copied.
//
//   Check first (writes nothing):  node scripts/copy-staff.js
//   Then copy:                     node scripts/copy-staff.js --apply
//
// Needs DATABASE_URL (the Supabase "Transaction pooler" string) and CEO_EMAIL (the same value as on Render).
// Optional: --from <folder> for a local database in another folder (default ./data).
// Stop the local app first: the local database can be open in one program only.
import fs from 'node:fs';
import path from 'node:path';
import { createDb } from '../server/db/index.js';
import { copyStaff } from '../server/db/copyStaff.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const fromIdx = args.indexOf('--from');
const from = fromIdx >= 0 ? args[fromIdx + 1] : './data';
const url = process.env.DATABASE_URL || '';
const ceoEmail = process.env.CEO_EMAIL || '';

function fail(msg) { console.error('Stopped: ' + msg); process.exit(1); }
if (!url) fail('DATABASE_URL is not set. Set it to the Supabase "Transaction pooler" string.');
if (!ceoEmail) fail('CEO_EMAIL is not set. Set it to the real CEO email (the same value as on Render).');
if (!fs.existsSync(path.resolve(from, 'pgdata'))) fail(`No local database in ${path.resolve(from)}. Run this in the app folder, or use --from <folder>.`);

const src = await createDb({ dataDir: from });
let dst;
try {
  dst = await createDb({ url });
  const { plan } = await copyStaff(src, dst, { ceoEmail, apply });
  if (!plan.length) console.log('No real active staff found in the local database (sample @example.org people are skipped).');
  else {
    console.table(plan.map((p) => ({ name: p.name, email: p.email, action: p.action, manager: p.managerNote })));
    const n = plan.filter((p) => p.action === 'new').length;
    console.log(apply
      ? `Done: ${n} added, ${plan.length - n} updated in the target database.`
      : `Check only, nothing was written: ${n} to add, ${plan.length - n} to update. Run again with --apply to copy.`);
  }
} catch (e) {
  console.error('Stopped: ' + e.message);
  process.exitCode = 1;
} finally {
  await src.close();
  if (dst) await dst.close();
}
