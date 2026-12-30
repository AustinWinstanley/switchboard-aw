import type { Member, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { httpErrors } from '../lib/httpErrors';
import type { AuthContext } from '../plugins/auth';
import { cancelBooking, fullRefund, lockResources } from './bookingWrites';
import { OPENING_BALANCE_NOTE } from './creditLedger';
import { findMember } from './memberService';
import { assertAnotherActiveOwner, lockWorkspaceOwnership } from './ownerGuard';

type Tx = Prisma.TransactionClient;

const DELETED_NAME = 'Deleted member';
/** Not a bcrypt hash, so no password can match it. */
const UNUSABLE_PASSWORD_HASH = '!';
/** Future bookings are cancelled one by one, which can take longer than the default in db.ts. */
const TRANSACTION_TIMEOUT_MS = 30_000;

/** Unique, and on a domain that is reserved so that it can never receive mail (RFC 2606). */
const placeholderEmail = (memberId: string) => `deleted-${memberId}@deleted.invalid`;

/**
 * Erases a member's personal data for good. The row stays, without anything that identifies the
 * person, because bookings and credit history refer to it and must keep adding up. Repeating the
 * call for the same member does nothing.
 *
 * The steps follow the lock order in bookingWrites.ts. No email is sent about the cancelled
 * bookings: it would put the member's address back in the email log.
 */
export async function deleteMember(actor: AuthContext, memberId: string): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await lockWorkspaceOwnership(tx, actor.tenantId);
      const member = await findMember(actor.tenantId, memberId, tx);
      if (member.deletedAt) return;
      await assertMayDelete(tx, actor, member);

      await lockAllResources(tx, actor.tenantId);
      await clearBookingText(tx, member);
      await cancelFutureBookings(tx, actor, member);

      // Refunds are done, so the balance can be frozen. From here on nobody else can change the
      // member, their credits or their bookings.
      await anonymise(tx, member);
      await clearLedgerNotes(tx, member);
      await clearEmailLog(tx, member);
      await assertNoFutureBookings(tx, member);
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}

async function assertMayDelete(tx: Tx, actor: AuthContext, member: Member): Promise<void> {
  if (member.id === actor.id) {
    throw httpErrors.badRequest('You cannot delete your own account');
  }
  if (member.role === 'owner') {
    if (actor.role !== 'owner') throw httpErrors.forbidden('Only owners can delete an owner');
    await assertAnotherActiveOwner(tx, member);
  }

  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: member.tenantId } });
  if (tenant.contactEmail.toLowerCase() === member.email.toLowerCase()) {
    throw httpErrors.conflict(
      "This member's address is the workspace's contact email. Change it in Settings first",
    );
  }
}

/** Stops new bookings in the workspace until the deletion is complete. */
async function lockAllResources(tx: Tx, tenantId: string): Promise<void> {
  const resources = await tx.resource.findMany({ where: { tenantId }, select: { id: true } });
  await lockResources(
    tx,
    resources.map(({ id }) => id),
  );
}

async function clearBookingText(tx: Tx, member: Member): Promise<void> {
  await tx.booking.updateMany({
    where: { memberId: member.id },
    data: { title: null, notes: null, cancelReason: null },
  });
}

const futureBookings = (member: Member) =>
  ({
    memberId: member.id,
    status: 'confirmed',
    startTime: { gt: new Date() },
  }) satisfies Prisma.BookingWhereInput;

async function cancelFutureBookings(tx: Tx, actor: AuthContext, member: Member): Promise<void> {
  const bookings = await tx.booking.findMany({
    where: futureBookings(member),
    orderBy: { startTime: 'asc' },
  });
  for (const booking of bookings) {
    await cancelBooking(tx, {
      booking,
      cancelledById: actor.id,
      reason: 'Member deleted',
      refundPolicy: fullRefund,
    });
  }
}

async function anonymise(tx: Tx, member: Member): Promise<void> {
  await tx.member.update({
    where: { id: member.id },
    data: {
      name: DELETED_NAME,
      email: placeholderEmail(member.id),
      passwordHash: UNUSABLE_PASSWORD_HASH,
      phone: null,
      company: null,
      role: 'member',
      isActive: false,
      lastLoginAt: null,
      deletedAt: new Date(),
    },
  });
}

/**
 * Keeps only the notes the system writes itself: on bookings and refunds, and on the opening
 * balance. Anything else was typed by a person and may name the member. Listing what to keep means
 * a new kind of entry is cleared unless someone decides otherwise.
 *
 * A transfer stores its note in both members' histories, so the other member's copy goes too.
 */
async function clearLedgerNotes(tx: Tx, member: Member): Promise<void> {
  await tx.creditLedger.updateMany({
    where: {
      OR: [
        {
          memberId: member.id,
          type: { notIn: ['booking', 'refund'] },
          note: { not: OPENING_BALANCE_NOTE },
        },
        { counterpartyId: member.id },
      ],
    },
    data: { note: null },
  });
}

/** Delivery errors often repeat the address, so they go too. */
async function clearEmailLog(tx: Tx, member: Member): Promise<void> {
  // Raw SQL because Prisma's case-insensitive match treats "_" in an address as a wildcard.
  await tx.$executeRaw`
    UPDATE email_log SET to_address = ${placeholderEmail(member.id)}, error = NULL
    WHERE lower(to_address) = lower(${member.email})
      AND (tenant_id = ${member.tenantId} OR tenant_id IS NULL)`;
}

/**
 * Only possible if a resource was created and booked after the resources were locked. Everything
 * rolls back, and trying again works.
 */
async function assertNoFutureBookings(tx: Tx, member: Member): Promise<void> {
  if ((await tx.booking.count({ where: futureBookings(member) })) > 0) {
    throw httpErrors.conflict('This member was booked in at the same moment. Please try again');
  }
}
