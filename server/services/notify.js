// One entry point for all alerts: in-app row + email + WhatsApp + web push, with de-duplication.
export function createNotifier(ctx) {
  const { db, channels } = ctx;

  /**
   * notify({ to, kind, title, body, link, critical, channels:{email,whatsapp,inapp}, dedupe })
   * `dedupe` makes the call idempotent per person (e.g. 'morning:2026-11-12').
   * Returns true if a new notification was created.
   */
  async function notify({ to, kind, title, body = '', link = '', critical = false, channels: want = { email: true, whatsapp: true, inapp: true }, dedupe = null }) {
    const emp = await db.one('SELECT id, name, email, whatsapp, phone, active, notify_email, notify_whatsapp, notify_inapp FROM employees WHERE id = $1', [to]);
    if (!emp || !emp.active) return false;
    const key = dedupe ? `${dedupe}:${emp.id}` : null;
    const ins = await db.run('INSERT INTO notifications(employee_id, kind, title, body, link, critical, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id', [emp.id, kind, title, body, link, critical, key]);
    if (!ins.rows.length) return false; // already sent

    const queue = async (channel, addr, fn) => {
      const k = key ? `${key}:${channel}` : null;
      const row = await db.run('INSERT INTO outbox(employee_id, channel, to_addr, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id', [emp.id, channel, addr, title, body, k]);
      if (!row.rows.length) return;
      let res;
      try { res = await fn(); } catch (e) { res = { status: 'failed', error: String(e.message) }; }
      await db.query('UPDATE outbox SET status=$2, error=$3, sent_at=CASE WHEN $2=\'sent\' THEN now() END WHERE id=$1', [row.rows[0].id, res.status, res.error || null]);
    };

    if (want.email && emp.notify_email) await queue('email', emp.email, () => channels.email({ to: emp.email, subject: title, body, link }));
    if (want.whatsapp && emp.notify_whatsapp) {
      const num = emp.whatsapp || emp.phone;
      await queue('whatsapp', num || '', () => channels.whatsapp({ to: num, subject: title, body }));
    }
    if (want.inapp && emp.notify_inapp && channels.pushConfigured) {
      const subs = await db.query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE employee_id = $1', [emp.id]);
      for (const s of subs) {
        const r = await channels.push({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, { title, body, link, critical });
        if (r.gone) await db.query('DELETE FROM push_subscriptions WHERE id = $1', [s.id]);
      }
    }
    return true;
  }

  /** Notify every approver (CEO + designated managers) except `exceptId`. */
  async function notifyApprovers(args, exceptId = null) {
    const rows = await db.query("SELECT id FROM employees WHERE active AND (role IN ('ceo','admin') OR org_wide) AND id <> COALESCE($1, -1)", [exceptId]);
    let n = 0; for (const r of rows) if (await notify({ ...args, to: r.id, dedupe: args.dedupe })) n++;
    return n;
  }

  /** Notify an employee's line managers (all managers above them). */
  async function notifyManagersOf(empId, args) {
    const rows = await db.query(`WITH RECURSIVE up(id) AS (
        SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL
        UNION SELECT e.manager_id FROM employees e JOIN up ON e.id = up.id WHERE e.manager_id IS NOT NULL)
      SELECT id FROM up`, [empId]);
    for (const r of rows) await notify({ ...args, to: r.id });
  }

  return { notify, notifyApprovers, notifyManagersOf };
}
