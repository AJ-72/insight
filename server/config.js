// All configuration comes from environment variables. See .env.example.
const env = process.env;
const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

export function loadConfig(overrides = {}) {
  const c = {
    production: env.NODE_ENV === 'production',
    port: Number(env.PORT || 3000),
    appUrl: (env.APP_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL || '',
    dataDir: env.DATA_DIR || './data',
    sessionSecret: env.SESSION_SECRET || '',
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    devLogin: bool(env.DEV_LOGIN, false),
    adminEmail: (env.ADMIN_EMAIL || '').toLowerCase(),
    ceoEmail: (env.CEO_EMAIL || '').toLowerCase(),
    cronSecret: env.CRON_SECRET || '',
    timezone: env.APP_TZ || 'Asia/Kolkata',
    clientIpHeader: (env.CLIENT_IP_HEADER || '').toLowerCase(),
    smtp: { host: env.SMTP_HOST || '', port: Number(env.SMTP_PORT || 587), user: env.SMTP_USER || '', pass: env.SMTP_PASS || '', from: env.EMAIL_FROM || '' },
    whatsapp: { token: env.WHATSAPP_TOKEN || '', phoneId: env.WHATSAPP_PHONE_ID || '', template: env.WHATSAPP_TEMPLATE || 'insight_alert', lang: env.WHATSAPP_LANG || 'en', defaultCountry: env.WHATSAPP_COUNTRY_CODE || '91' },
    vapid: { publicKey: env.VAPID_PUBLIC_KEY || '', privateKey: env.VAPID_PRIVATE_KEY || '', subject: env.VAPID_SUBJECT || 'mailto:admin@example.org' },
    maxUploadBytes: 5 * 1024 * 1024,
    ...overrides,
  };
  if (c.production) {
    if (c.devLogin) throw new Error('DEV_LOGIN must not be enabled in production');
    if (c.sessionSecret.length < 32) throw new Error('SESSION_SECRET (32+ characters) is required in production');
    if (!c.databaseUrl) throw new Error('DATABASE_URL is required in production');
  } else if (!c.sessionSecret) {
    c.sessionSecret = 'dev-only-secret-dev-only-secret-dev-only';
  }
  return c;
}
