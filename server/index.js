try { (await import('dotenv')).config(); } catch {} // load .env file, silently skip if not found
import { loadConfig } from './config.js';
import { createDb } from './db/index.js';
import { createApp } from './app.js';
import { ensureCeo, ensureAdmin } from './db/init.js';
import { runTick } from './services/reminders.js';

const cfg = loadConfig();
const db = await createDb({ url: cfg.databaseUrl, dataDir: cfg.dataDir });
await ensureCeo(db, cfg);
await ensureAdmin(db, cfg);
const { app, ctx } = createApp({ db, cfg });

if (cfg.googleClientId === '' && !cfg.devLogin) console.warn('[warn] GOOGLE_CLIENT_ID is not set. Nobody can sign in. Set it, or use DEV_LOGIN=true for local testing.');
const server = app.listen(cfg.port, () => console.log(`Insight tracker running on ${cfg.appUrl} (database: ${db.kind}, email: ${ctx.channels.emailConfigured}, whatsapp: ${ctx.channels.whatsappConfigured}, push: ${ctx.channels.pushConfigured})`));

// Optional built-in scheduler for hosts that never sleep (set BUILTIN_SCHEDULER=true). Free hosts sleep: use the external cron instead.
if (process.env.BUILTIN_SCHEDULER === 'true') setInterval(() => runTick(ctx).catch((e) => console.error('[tick]', e)), 5 * 60 * 1000);

const stop = async () => { server.close(); await db.close().catch(() => {}); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
