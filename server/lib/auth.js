import { SignJWT, jwtVerify } from 'jose';
import { forbidden, HttpError } from './errors.js';

const COOKIE = 'sid';
const TTL_SECONDS = 12 * 3600;

export async function issueSession(res, cfg, employeeId) {
  const key = new TextEncoder().encode(cfg.sessionSecret);
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(String(employeeId)).setIssuedAt().setExpirationTime(`${TTL_SECONDS}s`).sign(key);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: cfg.production, maxAge: TTL_SECONDS * 1000, path: '/' });
}
export const clearSession = (res) => res.clearCookie(COOKIE, { path: '/' });

/** Everyone in the reporting line below `userId` (direct and indirect). */
export async function teamIds(db, userId) {
  const rows = await db.query(`WITH RECURSIVE t(id) AS (
      SELECT id FROM employees WHERE manager_id = $1 AND active
      UNION SELECT e.id FROM employees e JOIN t ON e.manager_id = t.id WHERE e.active)
    SELECT id FROM t`, [userId]);
  return rows.map((r) => r.id);
}

export function authMiddleware(ctx) {
  return async (req, res, next) => {
    req.ctx = ctx;
    const token = req.cookies?.[COOKIE];
    if (!token) return next();
    try {
      const { payload } = await jwtVerify(token, new TextEncoder().encode(ctx.cfg.sessionSecret), { algorithms: ['HS256'] });
      const u = await ctx.db.one('SELECT id, name, email, role, org_wide, manager_id, designation, daily_reports, active FROM employees WHERE id = $1', [Number(payload.sub)]);
      if (!u || !u.active) return next();
      u.isApprover = u.role === 'ceo' || u.role === 'admin' || u.org_wide;
      u.isAll = u.isApprover; // organisation-wide view
      const team = u.isAll ? [] : await teamIds(ctx.db, u.id);
      u.teamIds = team;
      u.scopeIds = u.isAll ? null : [u.id, ...team]; // null = everyone
      req.user = u;
    } catch { /* invalid or expired token: treated as signed out */ }
    next();
  };
}

export const requireAuth = (req, _res, next) => (req.user ? next() : next(new HttpError(401, 'Please sign in.')));
export const requireAdmin = (req, _res, next) => (req.user?.role === 'ceo' || req.user?.role === 'admin' || req.user?.org_wide ? next() : next(forbidden('Only the CEO or a designated manager can do this.')));
export const requireCeo = (req, _res, next) => (req.user?.role === 'ceo' || req.user?.role === 'admin' ? next() : next(forbidden('Only the CEO or an administrator can do this.')));
export const requireApprover = (req, _res, next) => (req.user?.isApprover ? next() : next(forbidden('Only the CEO or a designated manager can approve.')));

// Scope helpers ------------------------------------------------------------
/** SQL fragment limiting `col` to employees the user may see. Ids are integers from the database. */
export const scopeSql = (user, col) => (user.scopeIds === null ? 'TRUE' : user.scopeIds.length ? `${col} IN (${user.scopeIds.map(Number).join(',')})` : 'FALSE');
export const canSee = (user, empId) => user.scopeIds === null || user.scopeIds.includes(Number(empId));
/** Can the user act as manager of this employee (assign, verify)? Self does not count. */
export const canManage = (user, empId) => user.isAll || (user.role === 'manager' && user.teamIds.includes(Number(empId)));
export const isManagerial = (user) => user.isAll || user.role === 'manager';
