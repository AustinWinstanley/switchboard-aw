import { Prisma, type Booking, type Member, type Resource, type Tenant } from '@prisma/client';
import { creditsForBooking, formatCredits, type BookingSource } from '@switchboard/shared';
import { AppError, conflict } from '../errors';
import { MINUTE_MS, formatLocal } from '../lib/time';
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
 * A transaction that touches several resources locks them all first with
 * lockResources. One that changes several members' credits, such as a transfer,
 * does so in ascending member id order.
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

/**
 * Creates a confirmed booking and charges the member for it. Returns the
 * member's balance after the charge.
 */
export async function insertBooking(
  tx: Tx,
  input: NewBooking,
): Promise<{ booking: Booking; balance: number }> {
  const { tenant, resource, member, start, end } = input;

  // With the resource locked, nobody else can take the slot between the check and the insert.
  await lockResources(tx, [resource.id]);
  const existing = await findConflictingBooking(tx, resource.id, start, end);
  if (existing) {
    throw conflictError(resource, tenant, existing);
  }

  const minutes = (end.getTime() - start.getTime()) / MINUTE_MS;
  const creditCost = creditsForBooking(resource.hourlyCreditCost, minutes);
  const booking = await tx.booking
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
        source: input.source,
        apiTimesUtc: input.source === 'api',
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
    throw conflict('BOOKING_ALREADY_CANCELLED', 'This booking has already been cancelled');
  }

  const booking = await tx.booking.findUniqueOrThrow({
    where: { id },
    include: { resource: true, member: true },
  });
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

function insufficientCreditsError(cost: number, balance: number): AppError {
  return new AppError(
    402,
    'INSUFFICIENT_CREDITS',
    `This booking costs ${formatCredits(cost)} but the balance is ${formatCredits(balance)}`,
    { required: cost, balance },
  );
}
