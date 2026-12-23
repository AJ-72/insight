import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authMiddleware, requireAuth } from './lib/auth.js';
import { rateLimitKey } from './lib/clientIp.js';
import { HttpError } from './lib/errors.js';
import { todayIn, isDate } from './lib/dates.js';
import { createChannels } from './services/channels.js';
import { createNotifier } from './services/notify.js';
import sessionRoutes from './routes/session.js';
import peopleRoutes from './routes/people.js';
import taskRoutes from './routes/tasks.js';
import dailyRoutes from './routes/daily.js';
import leaveRoutes from './routes/leave.js';
import meetingRoutes from './routes/meetings.js';
import fileRoutes from './routes/files.js';
import adminRoutes from './routes/admin.js';
import attendanceRoutes from './routes/attendance.js';
import subtaskRoutes from './routes/subtasks.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Paths that work without a session (sign-in, scheduler with its own secret, health check).
const PUBLIC = /^\/(auth\/|cron\/|health$)/;

export function createApp({ db, cfg, now = () => new Date(), log = console }) {
  const ctx = { db, cfg, now, log };
  ctx.today = () => todayIn(cfg.timezone, ctx.now());
  ctx.channels = createChannels(cfg, log);
  ctx.notifier = createNotifier(ctx);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://accounts.google.com'], styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com'], imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'], connectSrc: ["'self'", 'https://accounts.google.com'], frameSrc: ['https://accounts.google.com'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] } },
    crossOriginEmbedderPolicy: false,
    // Google sign-in opens a popup that must post the result back to this page; 'same-origin' leaves that popup blank.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  if (!cfg.test) app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: rateLimitKey(cfg) }));
  app.use('/api', authMiddleware(ctx));

  // CSRF defence: state-changing requests must carry a custom header (cross-site forms cannot send it) and the cookie is SameSite=Lax.
  app.use('/api', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/cron/')) return next();
    if (req.get('x-requested-with') !== 'insight') return next(new HttpError(403, 'Request blocked (missing security header).'));
    next();
  });
  // Filters in the URL must be whole numbers / real dates, otherwise a clear 400 (never a database error).
  const ID_KEYS = ['employee', 'assignee', 'project', 'programme', 'year', 'limit'];
  const DATE_KEYS = ['from', 'to', 'date', 'start', 'end'];
  app.use('/api', (req, _res, next) => {
    for (const [k, v] of Object.entries(req.query)) {
      if (ID_KEYS.includes(k) && !(typeof v === 'string' && /^\d{1,9}$/.test(v)) && v !== '') return next(new HttpError(400, `The filter "${k}" must be a number.`));
      if (DATE_KEYS.includes(k) && v !== '' && !(typeof v === 'string' && isDate(v))) return next(new HttpError(400, `The filter "${k}" must be a date (YYYY-MM-DD).`));
    }
    next();
  });
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); return PUBLIC.test(req.path) ? next() : requireAuth(req, res, next); });

  for (const make of [sessionRoutes, peopleRoutes, taskRoutes, subtaskRoutes, dailyRoutes, leaveRoutes, meetingRoutes, fileRoutes, adminRoutes, attendanceRoutes]) app.use('/api', make(ctx));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));

  app.use(express.static(path.join(here, '..', 'public'), { maxAge: cfg.production ? '365d' : 0, setHeaders: (res, p) => {
    if (p.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
    else if (cfg.production && (/\.[mc]?js$/.test(p) || /\.css$/.test(p))) res.set('Cache-Control', 'public, max-age=31536000');
  } }));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(here, '..', 'public', 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err?.code === '23505') return res.status(409).json({ error: 'This record already exists.' });
    if (err?.code === '23503') return res.status(409).json({ error: 'This record is linked to other records and cannot be changed this way.' });
    if (err?.code === '23514') return res.status(400).json({ error: 'One of the values is not allowed.' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request could not be read.' });
    if (err?.name === 'MulterError') return res.status(400).json({ error: err.message });
    // Log the full error to both stderr and the configured logger
    const errMsg = `[error] ${req.method} ${req.originalUrl} ${err?.stack || err?.message || err}`;
    process.stderr.write(errMsg + '\n');
    log.error(errMsg);
    res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });
  return { app, ctx };
}
