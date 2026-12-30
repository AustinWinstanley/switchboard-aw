import type { CreditLedger, Member } from '@prisma/client';
import type {
  CreditSummary,
  GrantCreditsInput,
  LedgerEntryDto,
  MemberDto,
} from '@switchboard/shared';
import { prisma } from '../db';
import { memberDeleted } from '../errors';
import { httpErrors } from '../lib/httpErrors';
import { sendMail } from '../mail/mailer';
import { creditsAddedEmail } from '../mail/templates';
import type { AuthContext } from '../plugins/auth';
import { toLedgerEntryDto, toMemberDto } from '../serializers';
import { InsufficientCreditsError, applyCredits } from './creditLedger';

const LEDGER_PAGE_SIZE = 100;

/** Looks up the people an entry refers to, so that a renamed or deleted member shows correctly. */
async function attachNames(entries: CreditLedger[]): Promise<LedgerEntryDto[]> {
  const ids = new Set(
    entries
      .flatMap((entry) => [entry.createdById, entry.counterpartyId])
      .filter((id) => id !== null),
  );
  const members = ids.size
    ? await prisma.member.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, name: true },
      })
    : [];
  const names = new Map(members.map((member) => [member.id, member.name]));
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return entries.map((entry) =>
    toLedgerEntryDto(entry, nameOf(entry.createdById), nameOf(entry.counterpartyId)),
  );
}

export async function getLedgerForMember(
  memberId: string,
  limit = LEDGER_PAGE_SIZE,
): Promise<LedgerEntryDto[]> {
  const entries = await prisma.creditLedger.findMany({
    where: { memberId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return attachNames(entries);
}

export async function getCreditSummary(actor: AuthContext): Promise<CreditSummary> {
  const member = await prisma.member.findUnique({ where: { id: actor.id } });
  if (!member) throw httpErrors.notFound('Member not found');

  const totals = await prisma.creditLedger.groupBy({
    by: ['type'],
    where: { memberId: actor.id },
    _sum: { amount: true },
  });
  const sumFor = (type: string) => totals.find((row) => row.type === type)?._sum.amount ?? 0;

  return {
    balance: member.creditBalance,
    purchased: sumFor('purchase'),
    spent: Math.abs(sumFor('booking')),
    refunded: sumFor('refund'),
    entries: await getLedgerForMember(actor.id),
  };
}

export interface GrantResult {
  member: MemberDto;
  entry: LedgerEntryDto;
}

/**
 * Adds (or, with a negative amount, removes) credits on a member's account.
 * The ledger row and the cached balance are written together.
 */
export async function grantCredits(
  actor: AuthContext,
  memberId: string,
  input: GrantCreditsInput,
): Promise<GrantResult> {
  const member = await prisma.member.findFirst({
    where: { id: memberId, tenantId: actor.tenantId },
  });
  if (!member) throw httpErrors.notFound('Member not found');
  if (member.deletedAt) throw memberDeleted();

  if (input.type === 'purchase' && input.amount < 0) {
    throw httpErrors.badRequest(
      'Purchases must be a positive amount; use an adjustment to remove credits',
    );
  }

  const { member: updated, entry } = await prisma
    .$transaction((tx) =>
      applyCredits(tx, {
        tenantId: actor.tenantId,
        memberId: member.id,
        amount: input.amount,
        type: input.type,
        note: input.note?.trim() || null,
        createdById: actor.id,
      }),
    )
    .catch((err: unknown) => {
      if (err instanceof InsufficientCreditsError) {
        throw httpErrors.badRequest(
          `Cannot remove ${Math.abs(input.amount)} credits; ${member.name} only has ${err.balance}`,
        );
      }
      throw err;
    });

  await notifyBalanceChange(updated, actor.tenantId, input.amount, input.note ?? null);

  return {
    member: toMemberDto(updated),
    entry: toLedgerEntryDto(entry, actor.name),
  };
}

async function notifyBalanceChange(
  member: Member,
  tenantId: string,
  amount: number,
  note: string | null,
): Promise<void> {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    });
    await sendMail(
      creditsAddedEmail(
        member,
        tenant?.name ?? 'your workspace',
        amount,
        member.creditBalance,
        note,
      ),
      tenantId,
    );
  } catch (err) {
    console.error(`Failed to send balance email to member ${member.id}`, err);
  }
}
