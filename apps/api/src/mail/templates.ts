import { formatCredits } from '@switchboard/shared';
import { config } from '../config';
import { escapeHtml, wrapHtml, type MailMessage } from './mailer';

interface Recipient {
  name: string;
  email: string;
}

export function welcomeEmail(
  member: Recipient,
  tenantName: string,
  temporaryPassword: string,
): MailMessage {
  const loginUrl = `${config.webBaseUrl}/login`;
  const text = [
    `Hi ${member.name},`,
    '',
    `You have been added to ${tenantName} on Switchboard.`,
    `Sign in at ${loginUrl} with this email address and the temporary password below, then change it under Settings.`,
    '',
    `Temporary password: ${temporaryPassword}`,
  ].join('\n');
  const html = wrapHtml(
    `Welcome to ${tenantName}`,
    `<p>Hi ${escapeHtml(member.name)},</p>
     <p>You have been added to <strong>${escapeHtml(tenantName)}</strong> on Switchboard.</p>
     <p><a href="${loginUrl}">Sign in</a> with this email address and the temporary password below, then change it under Settings.</p>
     <p style="font-family:monospace;font-size:15px;">${escapeHtml(temporaryPassword)}</p>`,
    `${tenantName} · powered by Switchboard`,
  );
  return { to: member.email, subject: `Welcome to ${tenantName}`, text, html };
}

export function creditsAddedEmail(
  member: Recipient,
  tenantName: string,
  amount: number,
  newBalance: number,
  note?: string | null,
): MailMessage {
  const verb = amount >= 0 ? 'added to' : 'removed from';
  const text = [
    `Hi ${member.name},`,
    '',
    `${formatCredits(Math.abs(amount))} ${Math.abs(amount) === 1 ? 'was' : 'were'} ${verb} your account at ${tenantName}.`,
    note ? `Note: ${note}` : null,
    `Your balance is now ${formatCredits(newBalance)}.`,
  ]
    .filter((line) => line !== null)
    .join('\n');
  const html = wrapHtml(
    'Your credit balance changed',
    `<p>Hi ${escapeHtml(member.name)},</p>
     <p>${formatCredits(Math.abs(amount))} ${Math.abs(amount) === 1 ? 'was' : 'were'} ${verb} your account at ${escapeHtml(tenantName)}.</p>
     ${note ? `<p>Note: ${escapeHtml(note)}</p>` : ''}
     <p>Your balance is now <strong>${formatCredits(newBalance)}</strong>.</p>`,
    `${tenantName} · powered by Switchboard`,
  );
  return { to: member.email, subject: `Credits updated at ${tenantName}`, text, html };
}

export function invoiceIssuedEmail(
  contactEmail: string,
  tenantName: string,
  invoiceNumber: string,
  formattedTotal: string,
  invoiceId: string,
): MailMessage {
  const url = `${config.webBaseUrl}/invoices/${invoiceId}`;
  const text = [
    `Invoice ${invoiceNumber} for ${tenantName} is ready.`,
    `Total due: ${formattedTotal}`,
    '',
    `View it at ${url}`,
  ].join('\n');
  const html = wrapHtml(
    `Invoice ${invoiceNumber}`,
    `<p>Invoice <strong>${escapeHtml(invoiceNumber)}</strong> for ${escapeHtml(tenantName)} is ready.</p>
     <p>Total due: <strong>${escapeHtml(formattedTotal)}</strong></p>
     <p><a href="${url}">View invoice</a></p>`,
    'Switchboard billing',
  );
  return { to: contactEmail, subject: `Invoice ${invoiceNumber} is ready`, text, html };
}
