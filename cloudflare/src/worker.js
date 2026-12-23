// Cloudflare Worker: sends every request to the Insight container, and runs the reminder scheduler (Cron Trigger).
import { Container, getContainer } from '@cloudflare/containers';

// Settings copied from the Worker into the container. Secrets come from `wrangler secret put`, the others from "vars".
const SETTINGS = [
  'NODE_ENV', 'APP_URL', 'APP_TZ', 'CLIENT_IP_HEADER', 'BUILTIN_SCHEDULER',
  'SMTP_HOST', 'SMTP_PORT', 'WHATSAPP_TEMPLATE', 'WHATSAPP_LANG', 'WHATSAPP_COUNTRY_CODE',
];
export const SECRETS = [
  'DATABASE_URL', 'SESSION_SECRET', 'CRON_SECRET', 'GOOGLE_CLIENT_ID', 'CEO_EMAIL',
  'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM',
  'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID',
  'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
];

export class InsightContainer extends Container {
  defaultPort = 3000;
  // Stop the container after 10 minutes without requests (it starts again on the next request, in a few seconds).
  sleepAfter = '10m';
  enableInternet = true; // Postgres, SMTP, WhatsApp, web push and Google sign-in are all outside

  constructor(ctx, env) {
    super(ctx, env);
    const vars = { PORT: '3000' };
    for (const k of [...SETTINGS, ...SECRETS]) if (env[k] !== undefined && env[k] !== '') vars[k] = String(env[k]);
    this.envVars = vars;
  }
}

// Always the same instance: the app is one server.
const app = (env) => getContainer(env.INSIGHT, 'insight');

export default {
  async fetch(request, env) {
    return app(env).fetch(request);
  },

  // Cron Trigger: call the reminder endpoint, as the old GitHub Actions job did. A failure shows in the Worker logs.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      if (!env.CRON_SECRET) throw new Error('CRON_SECRET is not set (npx wrangler secret put CRON_SECRET)');
      const res = await app(env).fetch(new Request(`${env.APP_URL || 'https://insight.internal'}/api/cron/tick`, {
        method: 'POST',
        headers: { 'x-cron-secret': env.CRON_SECRET },
      }));
      const body = await res.text();
      if (!res.ok) throw new Error(`Reminder tick failed: HTTP ${res.status} ${body.slice(0, 300)}`);
      console.log('[tick]', body.slice(0, 300));
    })());
  },
};
