import { Prisma, type Booking, type Member, type Resource, type Tenant } from '@prisma/client';
import { creditsForBooking, formatCredits, type BookingSource } from '@switchboard/shared';
import { AppError, conflict, memberDeleted, notFound, validationError } from '../errors';
import { MINUTE_MS, formatLocal } from '../lib/time';
import { assertFitsCapacity } from './bookingRules';
import { InsufficientCreditsError, applyCredits } from './creditLedger';

/*
 * The building blocks for changing bookings. Each one takes a transaction client,
 * so a larger operation can combine several and commit them together. They do not
 * check permissions or booking rules, and they do not send email: do that before
 * the transaction starts and after it commits.
 *
 * Lock order. Every transaction takes row locks in this order, so that two of them
 * can never wait on each other:
 *
 *   1. the tenant, with lockWorkspaceOwnership (only for changes that could remove an owner)
 *   2. resources, in ascending id order
 *   3. bookings
 *   4. members, in ascending id order
 *
 * A transaction that touches several resources or members locks them all first,
 * with one call to lockResources and then one to lockMembers.
 *
 * Creating a booking locks the member before it inserts the booking. That is safe:
 * the new row is nobody else's to wait for, and the resource lock keeps out
 * everyone who works on the resource's other bookings.
 */

type Tx = Prisma.TransactionClient;

/**
 * Makes other bookings and cancellations on these resources wait until this
 * transaction ends. Locking the same resource again is harmless.
 */
export async function lockResources(tx: Tx, resourceIds: string[]): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM resources WHERE id = ANY(${resourceIds}) ORDER BY id FOR NO KEY UPDATE`;
}

/** Makes other changes to these members, such as deactivating them, wait in the same way. */
export async function lockMembers(tx: Tx, memberIds: string[]): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM members WHERE id = ANY(${memberIds}) ORDER BY id FOR NO KEY UPDATE`;
}

export interface NewBooking {
  tenant: Tenant;
  resource: Resource;
  member: Member;
  start: Date;
  end: Date;
  attendeeCount: number;
  title?: string | null;
  notes?: string | null;
  source: BookingSource;
  createdById: string | null;
}

export type BookingWithRelations = Booking & { resource: Resource; member: Member };

/**
 * Creates a confirmed booking and charges the member for it. Returns the
 * member's balance after the charge.
 */
export async function insertBooking(
  tx: Tx,
  input: NewBooking,
): Promise<{ booking: BookingWithRelations; balance: number }> {
  const { tenant, start, end, source } = input;

  // With both locked, neither can change and nobody else can take the slot until this commits.
  // The caller read them before the locks, so read them again.
  await lockResources(tx, [input.resource.id]);
  await lockMembers(tx, [input.member.id]);
  const resource = await tx.resource.findUniqueOrThrow({ where: { id: input.resource.id } });
  const member = await tx.member.findUniqueOrThrow({ where: { id: input.member.id } });
  if (!resource.isActive) throw inactiveResourceError(resource, source);
  if (!member.isActive) throw inactiveMemberError(input.member, source);
  assertFitsCapacity(resource, input.attendeeCount);

  const existing = await findConflictingBooking(tx, resource.id, start, end);
  if (existing) {
    throw conflictError(resource, tenant, existing);
  }

  const minutes = (end.getTime() - start.getTime()) / MINUTE_MS;
  const creditCost = creditsForBooking(resource.hourlyCreditCost, minutes);
  const created = await tx.booking
    .create({
      data: {
        tenantId: tenant.id,
        resourceId: resource.id,
        memberId: member.id,
        startTime: start,
        endTime: end,
        attendeeCount: input.attendeeCount,
        title: input.title?.trim() || null,
        notes: input.notes?.trim() || null,
        creditCost,
        status: 'confirmed',
        source,
        apiTimesUtc: source === 'api',
        createdById: input.createdById,
      },
    })
    .catch((err: unknown) => {
      throw isOverlapViolation(err)
        ? conflict(
            'BOOKING_CONFLICT',
            `${resource.name} is already booked for some or all of that time`,
          )
        : err;
    });

  const booking = { ...created, resource, member };

  if (creditCost === 0) {
    return { booking, balance: member.creditBalance };
  }
  const charged = await applyCredits(tx, {
    tenantId: tenant.id,
    memberId: member.id,
    amount: -creditCost,
    type: 'booking',
    bookingId: booking.id,
    note: `Booking: ${resource.name}`,
    createdById: input.createdById,
  }).catch((err: unknown) => {
    throw err instanceof InsufficientCreditsError
      ? insufficientCreditsError(creditCost, err.balance)
      : err;
  });
  return { booking, balance: charged.member.creditBalance };
}

export interface Cancellation {
  booking: Pick<Booking, 'id' | 'resourceId'>;
  cancelledById: string;
  reason: string | null;
  /** How many credits to give back for this booking. */
  refundPolicy: (booking: Booking) => number;
}

export const fullRefund = (booking: Booking): number => booking.creditCost;

/**
 * Cancels a confirmed booking and refunds the member. Only the request that
 * actually changes the status gets this far, so a booking is refunded once.
 */
export async function cancelBooking(tx: Tx, input: Cancellation) {
  const { id, resourceId } = input.booking;

  // Cancelling frees the slot, so take the resource first, like a new booking does.
  await lockResources(tx, [resourceId]);
  const { count } = await tx.booking.updateMany({
    where: { id, status: 'confirmed' },
    data: {
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledById: input.cancelledById,
      cancelReason: input.reason,
    },
  });
  if (count === 0) {
    throw alreadyCancelledError();
  }

  const booking = await tx.booking.findUniqueOrThrow({
    where: { id },
    include: { resource: true, member: true },
  });
  if (booking.member.deletedAt) throw memberDeleted();
  const refunded = input.refundPolicy(booking);
  if (refunded > 0) {
    await applyCredits(tx, {
      tenantId: booking.tenantId,
      memberId: booking.memberId,
      amount: refunded,
      type: 'refund',
      bookingId: booking.id,
      note: `Refund: ${booking.resource.name}`,
      createdById: input.cancelledById,
    });
  }
  return { booking, refunded };
}

async function findConflictingBooking(
  tx: Tx,
  resourceId: string,
  start: Date,
  end: Date,
): Promise<Booking | null> {
  return tx.booking.findFirst({
    where: {
      resourceId,
      status: 'confirmed',
      startTime: { lt: end },
      endTime: { gt: start },
    },
    orderBy: { startTime: 'asc' },
  });
}

/**
 * The database also refuses overlapping bookings (constraint
 * bookings_no_confirmed_overlap), for writers that do not lock the resource.
 * Prisma has no error code for this, only the Postgres one in the message.
 */
function isOverlapViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientUnknownRequestError && err.message.includes('23P01');
}

function conflictError(resource: Resource, tenant: Tenant, existing: Booking): AppError {
  const from = formatLocal(existing.startTime, tenant.timezone, 'h:mm a');
  const until = formatLocal(existing.endTime, tenant.timezone, 'h:mm a');
  return conflict(
    'BOOKING_CONFLICT',
    `${resource.name} is already booked from ${from} to ${until}`,
    {
      conflictStart: existing.startTime.toISOString(),
      conflictEnd: existing.endTime.toISOString(),
    },
  );
}

export function alreadyCancelledError(): AppError {
  return conflict('BOOKING_ALREADY_CANCELLED', 'This booking has already been cancelled');
}

/** The public API treats inactive resources and members as if they did not exist. */
export function inactiveResourceError(resource: Resource, source: BookingSource): AppError {
  return source === 'api'
    ? notFound('RESOURCE_NOT_FOUND', 'Resource not found')
    : validationError(`${resource.name} is not available for booking`);
}

export function inactiveMemberError(member: Member, source: BookingSource): AppError {
  return source === 'api'
    ? notFound('MEMBER_NOT_FOUND', `No active member with email ${member.email}`)
    : validationError(`${member.name} is no longer an active member`);
}

function insufficientCreditsError(cost: number, balance: number): AppError {
  return new AppError(
    402,
    'INSUFFICIENT_CREDITS',
    `This booking costs ${formatCredits(cost)} but the balance is ${formatCredits(balance)}`,
    { required: cost, balance },
  );
}
