import type { CreditLedger, LedgerType, Member, Prisma } from '@prisma/client';
import { MAX_CREDITS } from '@switchboard/shared';
import { memberDeleted, validationError } from '../errors';

export const OPENING_BALANCE_NOTE = 'Starting balance';

export interface CreditChange {
  tenantId: string;
  memberId: string;
  /** Positive to add credits, negative to spend them. */
  amount: number;
  type: LedgerType;
  bookingId?: string;
  note?: string | null;
  createdById: string | null;
}

/** A deduction was larger than the member's balance. Callers turn this into their own response. */
export class InsufficientCreditsError extends Error {
  constructor(readonly balance: number) {
    super(`Only ${balance} credits available`);
    this.name = 'InsufficientCreditsError';
  }
}

/**
 * Changes a member's balance and writes the matching ledger row. Every credit
 * movement should go through here, so that the two cannot drift apart.
 *
 * The balance check is part of the UPDATE, so simultaneous deductions cannot
 * take a balance below zero. If the deduction does not fit, this throws and the
 * caller's transaction must roll back. The same goes for a deleted member, whose
 * balance is frozen.
 *
 * The UPDATE locks the member row until the transaction ends. A transaction that
 * changes several members must do so in ascending id order to avoid deadlocks.
 */
export async function applyCredits(
  tx: Prisma.TransactionClient,
  change: CreditChange,
): Promise<{ member: Member; entry: CreditLedger }> {
  const { memberId, tenantId, amount } = change;

  const [member] = await tx.member.updateManyAndReturn({
    where: {
      id: memberId,
      tenantId,
      deletedAt: null,
      creditBalance: amount < 0 ? { gte: -amount } : { lte: MAX_CREDITS - amount },
    },
    data: { creditBalance: { increment: amount } },
  });
  if (!member) {
    const current = await tx.member.findFirstOrThrow({ where: { id: memberId, tenantId } });
    if (current.deletedAt) throw memberDeleted();
    if (amount > 0) {
      const most = MAX_CREDITS.toLocaleString('en-US');
      throw validationError(`A balance cannot be more than ${most} credits`);
    }
    throw new InsufficientCreditsError(current.creditBalance);
  }

  const entry = await tx.creditLedger.create({ data: change });
  return { member, entry };
}
