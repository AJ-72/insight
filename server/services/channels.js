// Delivery channels. Each returns { status: 'sent'|'skipped'|'failed', error? }.
import nodemailer from 'nodemailer';
import * as webpush from 'web-push';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createChannels(cfg, log = console) {
  let transport = null;
  if (cfg.smtp.host) transport = nodemailer.createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.port === 465, auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined });
  const pushOn = !!(cfg.vapid.publicKey && cfg.vapid.privateKey);
  if (pushOn) webpush.setVapidDetails(cfg.vapid.subject, cfg.vapid.publicKey, cfg.vapid.privateKey);

  return {
    emailConfigured: !!transport,
    whatsappConfigured: !!(cfg.whatsapp.token && cfg.whatsapp.phoneId),
    pushConfigured: pushOn,

    async email({ to, subject, body, link }) {
      if (!transport) return { status: 'skipped', error: 'Email is not configured (SMTP_HOST missing).' };
      try {
        const url = link ? `${cfg.appUrl}/${link}` : cfg.appUrl;
        await transport.sendMail({
          from: cfg.smtp.from || cfg.smtp.user, to, subject: `[Insight] ${subject}`,
          text: `${body}\n\nOpen: ${url}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px"><h2 style="color:#0f4c5c;margin:0 0 8px">${esc(subject)}</h2><p style="white-space:pre-line;font-size:15px;color:#222">${esc(body)}</p><p><a href="${esc(url)}" style="background:#0f4c5c;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open Insight</a></p><p style="color:#888;font-size:12px">Insight for Innovation – staff tracker</p></div>`,
        });
        return { status: 'sent' };
      } catch (e) { return { status: 'failed', error: String(e.message || e).slice(0, 300) }; }
    },

    /** WhatsApp Cloud API template message with two body variables: {{1}} title, {{2}} message. */
    async whatsapp({ to, subject, body }) {
      if (!(cfg.whatsapp.token && cfg.whatsapp.phoneId)) return { status: 'skipped', error: 'WhatsApp is not configured.' };
      let num = String(to || '').replace(/[^\d]/g, '');
      if (!num) return { status: 'skipped', error: 'Employee has no WhatsApp number.' };
      if (num.length === 10) num = cfg.whatsapp.defaultCountry + num;
      const clean = (s) => String(s).replace(/[\n\t]+/g, ' ').replace(/ {2,}/g, ' ').slice(0, 900);
      try {
        const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.whatsapp.phoneId}/messages`, {
          method: 'POST', headers: { Authorization: `Bearer ${cfg.whatsapp.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: num, type: 'template', template: { name: cfg.whatsapp.template, language: { code: cfg.whatsapp.lang }, components: [{ type: 'body', parameters: [{ type: 'text', text: clean(subject) }, { type: 'text', text: clean(body) }] }] } }),
        });
        if (!r.ok) return { status: 'failed', error: `WhatsApp API ${r.status}: ${(await r.text()).slice(0, 250)}` };
        return { status: 'sent' };
      } catch (e) { return { status: 'failed', error: String(e.message || e).slice(0, 300) }; }
    },

    async push(subscription, { title, body, link, critical }) {
      if (!pushOn) return { status: 'skipped', error: 'Push is not configured (VAPID keys missing).' };
      try {
        await webpush.sendNotification(subscription, JSON.stringify({ title, body, link, critical }), { TTL: 3600, urgency: critical ? 'high' : 'normal' });
        return { status: 'sent' };
      } catch (e) { return { status: 'failed', error: String(e.statusCode || e.message), gone: e.statusCode === 404 || e.statusCode === 410 }; }
    },
  };
}
