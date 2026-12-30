import type { CreditLedger, Member } from '@prisma/client';
import {
  formatCredits,
  type TransferCreditsInput,
  type TransferCreditsResponse,
} from '@switchboard/shared';
import { prisma } from '../db';
import { AppError, notFound, unauthorized, validationError } from '../errors';
import { sendMail } from '../mail/mailer';
import { creditsReceivedEmail } from '../mail/templates';
import type { AuthContext } from '../plugins/auth';
import { toLedgerEntryDto } from '../serializers';
import { InsufficientCreditsError, applyCredits } from './creditLedger';

// The same answer whether the address is unknown, deactivated or in another workspace,
// so that nobody can find out who has an account elsewhere.
const recipientNotFound = () =>
  notFound('RECIPIENT_NOT_FOUND', 'No active member of this workspace has that email address');

const sessionExpired = () => unauthorized('Session expired, please sign in again');

/** Nobody should learn from a failed transfer that an account was deleted. */
const ifDeleted = (replacement: () => AppError) => (err: unknown) => {
  throw err instanceof AppError && err.code === 'MEMBER_DELETED' ? replacement() : err;
};

const insufficientCredits = (balance: number) =>
  new AppError(402, 'INSUFFICIENT_CREDITS', `You only have ${formatCredits(balance)}`);

export async function transferCredits(
  actor: AuthContext,
  input: TransferCreditsInput,
): Promise<TransferCreditsResponse> {
  if (input.email === actor.email.toLowerCase()) {
    throw validationError('You cannot transfer credits to yourself');
  }

  const recipient = await prisma.member.findFirst({
    where: { tenantId: actor.tenantId, email: input.email, isActive: true },
  });
  if (!recipient) throw recipientNotFound();

  // applyCredits decides for certain. This also catches amounts too large for the column.
  const { creditBalance } = await prisma.member.findUniqueOrThrow({ where: { id: actor.id } });
  if (input.amount > creditBalance) throw insufficientCredits(creditBalance);

  const { sent, received } = await moveCredits(actor, recipient.id, input).catch((err: unknown) => {
    if (err instanceof InsufficientCreditsError) throw insufficientCredits(err.balance);
    throw err;
  });

  await notifyRecipient(received.member, actor, input);

  return {
    balance: sent.member.creditBalance,
    entry: toLedgerEntryDto(sent.entry, actor.name, received.member.name),
  };
}

interface Side {
  member: Member;
  entry: CreditLedger;
}

/** Takes the credits from the actor and gives them to the recipient, or does neither. */
function moveCredits(
  actor: AuthContext,
  recipientId: string,
  { amount, note }: TransferCreditsInput,
): Promise<{ sent: Side; received: Side }> {
  const change = (memberId: string, signedAmount: number) => ({
    tenantId: actor.tenantId,
    memberId,
    amount: signedAmount,
    type: 'transfer' as const,
    note: note || null,
    createdById: actor.id,
  });

  return prisma.$transaction(async (tx) => {
    const send = () => applyCredits(tx, change(actor.id, -amount)).catch(ifDeleted(sessionExpired));
    const receive = () =>
      applyCredits(tx, change(recipientId, amount)).catch(ifDeleted(recipientNotFound));

    // Members are always changed in ascending id order (see the lock order in bookingWrites.ts),
    // so two people sending to each other at once cannot deadlock.
    let sent: Side;
    let received: Side;
    if (actor.id < recipientId) {
      sent = await send();
      received = await receive();
    } else {
      received = await receive();
      sent = await send();
    }

    // Both rows are now locked. Either member may have been deactivated since the first check.
    if (!received.member.isActive) throw recipientNotFound();
    if (!sent.member.isActive) throw sessionExpired();

    await tx.creditLedger.update({
      where: { id: sent.entry.id },
      data: { counterpartyId: recipientId },
    });
    await tx.creditLedger.update({
      where: { id: received.entry.id },
      data: { counterpartyId: actor.id },
    });
    return { sent, received };
  });
}

/** The transfer is already committed, so a mail failure is only logged. */
async function notifyRecipient(
  recipient: Member,
  sender: AuthContext,
  { amount, note }: TransferCreditsInput,
): Promise<void> {
  try {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: sender.tenantId },
      select: { name: true },
    });
    await sendMail(
      creditsReceivedEmail(recipient, {
        senderName: sender.name,
        tenantName: tenant.name,
        amount,
        newBalance: recipient.creditBalance,
        note,
      }),
      sender.tenantId,
    );
  } catch (err) {
    console.error(`Failed to send transfer email to member ${recipient.id}`, err);
  }
}
