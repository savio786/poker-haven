import type { Env } from './env.js';

/**
 * Email through Resend's HTTP API (free tier: 100 emails a day, 3,000 a month).
 * Without RESEND_API_KEY (local dev) emails are only logged to the outbox table.
 * A daily cap keeps the app inside the free tier: past it, emails are skipped and in-app notices still go out.
 */
export interface Email {
  to: string;
  userId?: string | null;
  subject: string;
  text: string;
  html: string;
}

export type SendResult = 'sent' | 'logged' | 'failed' | 'capped';

export async function sendEmail(env: Env, email: Email): Promise<SendResult> {
  const cap = Number(env.EMAIL_DAILY_CAP ?? 90);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const sentToday = await env.DB.prepare(`SELECT COUNT(*) AS n FROM outbox WHERE created_at >= ?1 AND status IN ('sent', 'logged')`)
    .bind(dayStart.getTime()).first<{ n: number }>();

  let status: SendResult;
  let error: string | null = null;
  if ((sentToday?.n ?? 0) >= cap) {
    status = 'capped';
    error = `daily cap of ${cap} reached`;
  } else if (!env.RESEND_API_KEY) {
    status = 'logged';
    console.log(`[email not sent: no RESEND_API_KEY] to=${email.to} subject=${email.subject}`);
  } else {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM ?? 'Poker Haven <onboarding@resend.dev>', to: [email.to], subject: email.subject, text: email.text, html: email.html }),
      });
      status = res.ok ? 'sent' : 'failed';
      if (!res.ok) error = `${res.status} ${(await res.text()).slice(0, 300)}`;
    } catch (e) {
      status = 'failed';
      error = String(e).slice(0, 300);
    }
  }
  await env.DB.prepare(`INSERT INTO outbox (id, user_id, to_email, subject, text_body, status, error, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(crypto.randomUUID(), email.userId ?? null, email.to, email.subject, email.text, status, error, Date.now()).run();
  return status;
}

/* ---------- templates ---------- */

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** A simple, email-client-safe layout in the Poker Haven colours. */
export function layout(opts: { heading: string; lines: string[]; button?: { label: string; url: string }; footer?: string }): { html: string; text: string } {
  const p = opts.lines.map((l) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#fbf1dc">${esc(l)}</p>`).join('');
  const btn = opts.button
    ? `<p style="margin:24px 0"><a href="${esc(opts.button.url)}" style="background:#efc35e;color:#3a1a02;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;display:inline-block">${esc(opts.button.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#14040a;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#14040a;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#3a0b18;border:1px solid #8f6418;border-radius:16px">
<tr><td style="padding:20px 28px;border-bottom:2px solid #d9a23a;font-size:22px;font-weight:bold;letter-spacing:2px"><span style="color:#efc35e">POKER</span> <span style="color:#fbf1dc">HAVEN</span></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 18px;font-size:24px;color:#f8dd94">${esc(opts.heading)}</h1>${p}${btn}
<p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#b9a2a8">${esc(opts.footer ?? 'Play chips only. Poker Haven never involves real money.')}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = [opts.heading, '', ...opts.lines, ...(opts.button ? ['', `${opts.button.label}: ${opts.button.url}`] : []), '', opts.footer ?? 'Play chips only. Poker Haven never involves real money.'].join('\n');
  return { html, text };
}
