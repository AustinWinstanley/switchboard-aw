import type { Booking, Member, Resource, Tenant } from '@prisma/client';
import { formatCredits } from '@switchboard/shared';
import { subHours } from 'date-fns';
import { config } from '../config';
import { featureFlags } from '../featureFlags';
import { formatLocal } from '../lib/time';
import { escapeHtml, sendMail, wrapHtml } from '../mail/mailer';

interface PendingReminder {
  bookingId: string;
  phone: string;
  sendAt: Date;
}

const pendingReminders: PendingReminder[] = [];

function describeBookingTime(booking: Booking, tenant: Tenant): { day: string; time: string } {
  const day = formatLocal(booking.startTime, tenant.timezone, 'EEEE d MMMM yyyy');
  const from = formatLocal(booking.startTime, tenant.timezone, 'h:mm a');
  const until = formatLocal(booking.endTime, tenant.timezone, 'h:mm a');
  const zone = formatLocal(booking.startTime, tenant.timezone, 'zzz');
  return { day, time: `${from} – ${until} (${zone})` };
}

async function sendBookingConfirmation(
  booking: Booking,
  member: Member,
  resource: Resource,
  tenant: Tenant,
  balance: number,
): Promise<void> {
  const { day, time } = describeBookingTime(booking, tenant);
  const manageUrl = `${config.webBaseUrl}/bookings`;
  const cost = formatCredits(booking.creditCost);
  const remaining = formatCredits(balance);

  const lines = [
    `Hi ${member.name},`,
    '',
    `Your booking at ${tenant.name} is confirmed.`,
    '',
    `Resource: ${resource.name}`,
    `Date: ${day}`,
    `Time: ${time}`,
    `Attendees: ${booking.attendeeCount}`,
  ];
  if (booking.title) lines.push(`Title: ${booking.title}`);
  lines.push(`Cost: ${cost} (${remaining} remaining)`, '', `Manage your bookings: ${manageUrl}`);

  const rows: Array<[string, string]> = [
    ['Resource', resource.name],
    ['Date', day],
    ['Time', time],
    ['Attendees', String(booking.attendeeCount)],
  ];
  if (booking.title) rows.push(['Title', booking.title]);
  rows.push(['Cost', `${cost} (${remaining} remaining)`]);

  const tableRows = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#5d7373;">${label}</td><td style="padding:4px 0;"><strong>${escapeHtml(
          value,
        )}</strong></td></tr>`,
    )
    .join('');

  const html = wrapHtml(
    'Booking confirmed',
    `<p>Hi ${escapeHtml(member.name)},</p>
     <p>Your booking at ${escapeHtml(tenant.name)} is confirmed.</p>
     <table role="presentation" cellpadding="0" cellspacing="0">${tableRows}</table>
     <p><a href="${manageUrl}">Manage your bookings</a></p>`,
    `${tenant.name} · powered by Switchboard`,
  );

  await sendMail(
    {
      to: member.email,
      subject: `Booking confirmed: ${resource.name}, ${formatLocal(booking.startTime, tenant.timezone, 'EEE d MMM')}`,
      text: lines.join('\n'),
      html,
    },
    tenant.id,
  );
}

export async function sendCancellationNotice(
  booking: Booking,
  member: Member,
  resource: Resource,
  tenant: Tenant,
  refunded: number,
  reason: string | null,
): Promise<void> {
  const { day, time } = describeBookingTime(booking, tenant);
  const lines = [
    `Hi ${member.name},`,
    '',
    `Your booking of ${resource.name} on ${day}, ${time} was cancelled by ${tenant.name}.`,
  ];
  if (reason) lines.push(`Reason: ${reason}`);
  if (refunded > 0)
    lines.push(
      `${formatCredits(refunded)} ${refunded === 1 ? 'has' : 'have'} been returned to your balance.`,
    );
  lines.push('', `Questions? Contact ${tenant.contactEmail}.`);

  const html = wrapHtml(
    'Booking cancelled',
    `<p>Hi ${escapeHtml(member.name)},</p>
     <p>Your booking of <strong>${escapeHtml(resource.name)}</strong> on ${escapeHtml(day)}, ${escapeHtml(
       time,
     )} was cancelled by ${escapeHtml(tenant.name)}.</p>
     ${reason ? `<p>Reason: ${escapeHtml(reason)}</p>` : ''}
     ${
       refunded > 0
         ? `<p>${formatCredits(refunded)} ${refunded === 1 ? 'has' : 'have'} been returned to your balance.</p>`
         : ''
     }
     <p>Questions? Contact <a href="mailto:${tenant.contactEmail}">${escapeHtml(tenant.contactEmail)}</a>.</p>`,
    `${tenant.name} · powered by Switchboard`,
  );

  await sendMail(
    {
      to: member.email,
      subject: `Booking cancelled: ${resource.name}, ${formatLocal(booking.startTime, tenant.timezone, 'EEE d MMM')}`,
      text: lines.join('\n'),
      html,
    },
    tenant.id,
  );
}

function queueReminder(booking: Booking, phone: string): void {
  pendingReminders.push({
    bookingId: booking.id,
    phone,
    sendAt: subHours(booking.startTime, 1),
  });
}

export async function notifyBookingCreated(
  booking: Booking,
  member: Member,
  resource: Resource,
  tenant: Tenant,
  balance: number,
): Promise<void> {
  try {
    await sendBookingConfirmation(booking, member, resource, tenant, balance);
  } catch (err) {
    console.error(`Failed to send confirmation for booking ${booking.id}`, err);
  }

  if (featureFlags.smsReminders && member.phone) {
    queueReminder(booking, member.phone);
  }
}
