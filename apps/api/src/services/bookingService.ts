import type { Booking, Prisma } from '@prisma/client';
import {
  hasRole,
  type BookingDto,
  type BookingListResponse,
  type CancelBookingResponse,
  type CancellationQuote,
  type BookingStatus,
  type CreateBookingInput,
  type UpdateBookingInput,
} from '@switchboard/shared';
import { prisma } from '../db';
import { forbidden, memberDeleted, notFound, validationError } from '../errors';
import { parseApiTime } from '../lib/apiTime';
import type { PageParams } from '../lib/pagination';
import { MINUTE_MS } from '../lib/time';
import type { ApiClient } from '../plugins/apiKey';
import type { AuthContext } from '../plugins/auth';
import { toBookingDto } from '../serializers';
import { notifyBookingCreated, sendCancellationNotice } from './bookingNotifications';
import { assertFitsCapacity, cancellationRefund, validateBookingWindow } from './bookingRules';
import {
  alreadyCancelledError,
  cancelBooking,
  fullRefund,
  inactiveMemberError,
  inactiveResourceError,
  insertBooking,
  lockMembers,
  lockResources,
  type BookingWithRelations,
  type NewBooking,
} from './bookingWrites';
import { loadResource, loadTenant } from './lookups';

export interface PublicBookingInput {
  resourceId: string;
  memberEmail: string;
  /** Workspace-local unless it carries an offset; see parseApiTime. */
  startTime: string;
  endTime: string;
  attendeeCount?: number;
  title?: string | null;
  notes?: string | null;
}

export interface BookingListFilters {
  when?: 'upcoming' | 'past' | 'all';
  status?: BookingStatus;
  from?: Date;
  to?: Date;
  resourceId?: string;
  memberId?: string;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadBookingForTenant(
  tenantId: string,
  bookingId: string,
): Promise<BookingWithRelations> {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, tenantId },
    include: { resource: true, member: true },
  });
  if (!booking) {
    throw notFound('BOOKING_NOT_FOUND', 'Booking not found');
  }
  return booking;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/** The part every way of booking shares, once its own checks have passed. */
async function bookAndNotify(input: NewBooking): Promise<BookingDto> {
  const { booking, balance } = await prisma.$transaction((tx) => insertBooking(tx, input));
  await notifyBookingCreated(booking, booking.member, booking.resource, input.tenant, balance);
  return toBookingDto(booking);
}

export async function createBooking(
  actor: AuthContext,
  input: CreateBookingInput,
): Promise<BookingDto> {
  const resource = await loadResource(actor.tenantId, input.resourceId);
  if (!resource.isActive) {
    throw inactiveResourceError(resource, 'web');
  }
  const tenant = await loadTenant(actor.tenantId);

  const onBehalf = Boolean(input.memberId && input.memberId !== actor.id);
  if (onBehalf && !hasRole(actor.role, 'admin')) {
    throw forbidden('Only admins can book on behalf of another member');
  }

  const memberId = onBehalf ? (input.memberId as string) : actor.id;
  const member = await prisma.member.findFirst({
    where: { id: memberId, tenantId: actor.tenantId },
  });
  if (!member) {
    throw notFound('MEMBER_NOT_FOUND', 'Member not found');
  }
  if (!member.isActive) {
    throw inactiveMemberError(member, 'web');
  }

  const start = new Date(input.startTime);
  const end = new Date(input.endTime);
  validateBookingWindow(start, end, tenant, resource, {
    allowPast: hasRole(actor.role, 'admin'),
  });

  return bookAndNotify({
    tenant,
    resource,
    member,
    start,
    end,
    attendeeCount: input.attendeeCount ?? 1,
    title: input.title,
    notes: input.notes,
    source: onBehalf ? 'admin' : 'web',
    createdById: actor.id,
  });
}

/**
 * Bookings made by partner integrations through the public API. The member is
 * identified by email and the request is authorised by the tenant's API key.
 */
export async function createBookingFromApi(
  client: ApiClient,
  input: PublicBookingInput,
): Promise<BookingDto> {
  const tenant = client.tenant;

  const resource = await prisma.resource.findFirst({
    where: { id: input.resourceId, tenantId: tenant.id, isActive: true },
  });
  if (!resource) {
    throw notFound('RESOURCE_NOT_FOUND', 'Resource not found');
  }

  const member = await prisma.member.findFirst({
    where: { email: input.memberEmail.trim().toLowerCase(), tenantId: tenant.id },
  });
  if (!member || !member.isActive) {
    throw notFound('MEMBER_NOT_FOUND', `No active member with email ${input.memberEmail}`);
  }

  const start = parseApiTime('startTime', input.startTime, tenant.timezone);
  const end = parseApiTime('endTime', input.endTime, tenant.timezone);
  validateBookingWindow(start, end, tenant, resource, { allowPast: false });

  return bookAndNotify({
    tenant,
    resource,
    member,
    start,
    end,
    attendeeCount: input.attendeeCount ?? 1,
    title: input.title,
    notes: input.notes,
    source: 'api',
    createdById: null,
  });
}

// ---------------------------------------------------------------------------
// Update and cancel
// ---------------------------------------------------------------------------

function assertEditable(booking: Booking): void {
  if (booking.status !== 'confirmed') {
    throw validationError('Cancelled bookings cannot be edited');
  }
}

export async function updateBooking(
  actor: AuthContext,
  bookingId: string,
  input: UpdateBookingInput,
): Promise<BookingDto> {
  const booking = await loadBookingForTenant(actor.tenantId, bookingId);

  const isOwner = booking.memberId === actor.id;
  if (!isOwner && !hasRole(actor.role, 'admin')) {
    throw forbidden('You can only edit your own bookings');
  }
  assertEditable(booking);
  if (booking.endTime.getTime() < Date.now() && !hasRole(actor.role, 'admin')) {
    throw validationError('Past bookings cannot be edited');
  }

  const data: Prisma.BookingUpdateInput = {};
  if (input.title !== undefined) data.title = input.title?.trim() || null;
  if (input.notes !== undefined) data.notes = input.notes?.trim() || null;

  const updated = await prisma.$transaction(async (tx) => {
    // Whatever changed before these locks were granted counts, so read the booking again.
    await lockResources(tx, [booking.resourceId]);
    await lockMembers(tx, [booking.memberId]);
    const current = await tx.booking.findUniqueOrThrow({
      where: { id: booking.id },
      include: { resource: true, member: true },
    });
    // Deleting a member clears the text on their bookings, and nobody may put any back.
    if (current.member.deletedAt) throw memberDeleted();
    assertEditable(current);
    // A booking that was already over capacity can still have its title or notes edited.
    if (input.attendeeCount !== undefined && input.attendeeCount !== current.attendeeCount) {
      assertFitsCapacity(current.resource, input.attendeeCount);
      data.attendeeCount = input.attendeeCount;
    }
    return tx.booking.update({
      where: { id: booking.id },
      data,
      include: { resource: true, member: true },
    });
  });
  return toBookingDto(updated);
}

async function loadCancellableBooking(
  actor: AuthContext,
  bookingId: string,
  now: Date,
): Promise<Booking> {
  const booking = await loadBookingForTenant(actor.tenantId, bookingId);
  if (booking.memberId !== actor.id) {
    throw forbidden('You can only cancel your own bookings');
  }
  if (booking.status !== 'confirmed') throw alreadyCancelledError();
  if (booking.startTime.getTime() <= now.getTime()) {
    throw validationError('This booking has already started, so it can no longer be cancelled');
  }
  return booking;
}

export async function quoteCancellation(
  actor: AuthContext,
  bookingId: string,
): Promise<CancellationQuote> {
  const now = new Date();
  const booking = await loadCancellableBooking(actor, bookingId, now);
  const tenant = await loadTenant(actor.tenantId);
  return {
    refundCredits: cancellationRefund(booking, tenant, now),
    creditCost: booking.creditCost,
    windowHours: tenant.cancellationWindowHours,
  };
}

/** Members cancel their own bookings; the workspace's policy decides the refund. */
export async function cancelOwnBooking(
  actor: AuthContext,
  bookingId: string,
): Promise<CancelBookingResponse> {
  // One moment decides everything, so waiting for a lock cannot lower the refund.
  const now = new Date();
  const existing = await loadCancellableBooking(actor, bookingId, now);
  const tenant = await loadTenant(actor.tenantId);

  const { booking, refunded } = await prisma.$transaction((tx) =>
    cancelBooking(tx, {
      booking: existing,
      cancelledById: actor.id,
      reason: null,
      refundPolicy: (cancelled) => cancellationRefund(cancelled, tenant, now),
    }),
  );
  return { booking: toBookingDto(booking), refundedCredits: refunded };
}

export async function cancelBookingAsAdmin(
  actor: AuthContext,
  bookingId: string,
  reason?: string | null,
): Promise<BookingDto> {
  if (!hasRole(actor.role, 'admin')) {
    throw forbidden();
  }

  const existing = await loadBookingForTenant(actor.tenantId, bookingId);
  const tenant = await loadTenant(actor.tenantId);
  const trimmedReason = reason?.trim() || null;

  // Cancellations made by the workspace always return the full cost.
  const { booking: cancelled, refunded } = await prisma.$transaction((tx) =>
    cancelBooking(tx, {
      booking: existing,
      cancelledById: actor.id,
      reason: trimmedReason,
      refundPolicy: fullRefund,
    }),
  );

  try {
    await sendCancellationNotice(
      cancelled,
      cancelled.member,
      cancelled.resource,
      tenant,
      refunded,
      trimmedReason,
    );
  } catch (err) {
    console.error(`Failed to send cancellation notice for booking ${cancelled.id}`, err);
  }

  return toBookingDto(cancelled);
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** Members can read their own bookings; admins and owners any booking in their workspace. */
export async function getBooking(actor: AuthContext, bookingId: string): Promise<BookingDto> {
  const booking = await loadBookingForTenant(actor.tenantId, bookingId);
  if (booking.memberId !== actor.id && !hasRole(actor.role, 'admin')) {
    throw forbidden('You can only view your own bookings');
  }
  return toBookingDto(booking);
}

function buildListWhere(tenantId: string, filters: BookingListFilters): Prisma.BookingWhereInput {
  const where: Prisma.BookingWhereInput = { tenantId };
  const now = new Date();

  if (filters.memberId) where.memberId = filters.memberId;
  if (filters.resourceId) where.resourceId = filters.resourceId;
  if (filters.status) where.status = filters.status;

  if (filters.when === 'upcoming') {
    where.endTime = { gte: now };
  } else if (filters.when === 'past') {
    where.endTime = { lt: now };
  }

  if (filters.from || filters.to) {
    where.startTime = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lt: filters.to } : {}),
    };
  }
  return where;
}

async function listBookings(
  where: Prisma.BookingWhereInput,
  page: PageParams,
  direction: 'asc' | 'desc',
): Promise<BookingListResponse> {
  const [items, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: { resource: true, member: true },
      orderBy: { startTime: direction },
      skip: page.skip,
      take: page.take,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    items: items.map(toBookingDto),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}

export async function listBookingsForMember(
  actor: AuthContext,
  filters: BookingListFilters,
  page: PageParams,
): Promise<BookingListResponse> {
  const where = buildListWhere(actor.tenantId, { ...filters, memberId: actor.id });
  return listBookings(where, page, filters.when === 'upcoming' ? 'asc' : 'desc');
}

export async function listBookingsForTenant(
  actor: AuthContext,
  filters: BookingListFilters,
  page: PageParams,
): Promise<BookingListResponse> {
  if (!hasRole(actor.role, 'admin')) {
    throw forbidden();
  }
  const where = buildListWhere(actor.tenantId, filters);
  return listBookings(where, page, 'desc');
}

function durationInMinutes(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / MINUTE_MS);
}

export function bookingDurationMinutes(booking: Pick<Booking, 'startTime' | 'endTime'>): number {
  return durationInMinutes(booking.startTime, booking.endTime);
}
