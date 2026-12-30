import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config';
import { prisma } from '../db';
import { redactEmails } from '../lib/logging';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;
  if (!config.mailEnabled) {
    transporter = nodemailer.createTransport({ jsonTransport: true });
  } else {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: false,
      ignoreTLS: true,
    });
  }
  return transporter;
}

/**
 * Why a message could not be sent, safe to log. The original error names the recipient in its
 * message and in several properties, so only the useful parts are copied.
 */
export class MailDeliveryError extends Error {
  readonly code?: string;
  readonly responseCode?: number;

  constructor(original: unknown) {
    super(redactEmails(original instanceof Error ? original.message : String(original)));
    this.name = 'MailDeliveryError';
    const { code, responseCode } = (original ?? {}) as { code?: string; responseCode?: number };
    this.code = code;
    this.responseCode = responseCode;
  }
}

async function recordDelivery(
  message: MailMessage,
  tenantId: string | null,
  status: 'sent' | 'failed',
  error: string | null,
): Promise<void> {
  try {
    await prisma.emailLog.create({
      data: { tenantId, toAddress: message.to, subject: message.subject, status, error },
    });
  } catch (err) {
    console.error('Failed to record email delivery', err);
  }
}

export async function sendMail(
  message: MailMessage,
  tenantId: string | null = null,
): Promise<void> {
  try {
    await getTransporter().sendMail({
      from: config.mailFrom,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  } catch (err) {
    await recordDelivery(
      message,
      tenantId,
      'failed',
      err instanceof Error ? err.message : String(err),
    );
    throw new MailDeliveryError(err);
  }
  await recordDelivery(message, tenantId, 'sent', null);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function wrapHtml(title: string, bodyHtml: string, footer: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f6f6;font-family:Helvetica,Arial,sans-serif;color:#1d3a3a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;">
      <tr>
        <td style="padding:24px 28px 8px 28px;">
          <h1 style="margin:0;font-size:20px;">${escapeHtml(title)}</h1>
        </td>
      </tr>
      <tr>
        <td style="padding:8px 28px 24px 28px;font-size:14px;line-height:1.5;">${bodyHtml}</td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #e3e9e9;font-size:12px;color:#5d7373;">${escapeHtml(footer)}</td>
      </tr>
    </table>
  </body>
</html>`;
}
