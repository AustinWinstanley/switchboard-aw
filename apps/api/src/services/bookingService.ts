import type { Booking, Member, Prisma, Resource, Tenant } from '@prisma/client';
import {
  MIN_BOOKING_MINUTES,
  SLOT_MINUTES,
  creditsForBooking,
  formatCredits,
  hasRole,
  type BookingDto,
  type BookingListResponse,
  type BookingStatus,
  type CreateBookingInput,
  type UpdateBookingInput,
} from '@switchboard/shared';
import { prisma } from '../db';
import { AppError, conflict, forbidden, notFound, validationError } from '../errors';
import type { PageParams } from '../lib/pagination';
import { HOUR_MS, MINUTE_MS, formatLocal } from '../lib/time';
import type { ApiClient } from '../plugins/apiKey';
import type { AuthContext } from '../plugins/auth';
import { toBookingDto } from '../serializers';
import { notifyBookingCreated, sendCancellationNotice } from './bookingNotifications';
import { validateAttendeeCount, validateBookingWindow } from './bookingRules';
import { loadResource, loadTenant } from './lookups';

const API_MAX_BOOKING_HOURS = 12;

type BookingWithRelations = Booking & { resource: Resource; member: Member };

export interface PublicBookingInput {
  resourceId: string;
  memberEmail: string;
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
// Conflicts
// ---------------------------------------------------------------------------

async function findConflictingBooking(
  resourceId: string,
  start: Date,
  end: Date,
  ignoreBookingId?: string,
): Promise<Booking | null> {
  return prisma.booking.findFirst({
    where: {
      resourceId,
      status: 'confirmed',
      startTime: { lt: end },
      endTime: { gt: start },
      ...(ignoreBookingId ? { id: { not: ignoreBookingId } } : {}),
    },
    orderBy: { startTime: 'asc' },
  });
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

// ---------------------------------------------------------------------------
// Credits
// ---------------------------------------------------------------------------

function assertSufficientCredits(member: Member, cost: number): void {
  if (member.creditBalance < cost) {
    throw new AppError(
      402,
      'INSUFFICIENT_CREDITS',
      `This booking costs ${formatCredits(cost)} but the balance is ${formatCredits(member.creditBalance)}`,
      { required: cost, balance: member.creditBalance },
    );
  }
}

async function chargeForBooking(
  booking: Booking,
  resource: Resource,
  actorId: string | null,
): Promise<void> {
  if (booking.creditCost === 0) return;

  await prisma.creditLedger.create({
    data: {
      tenantId: booking.tenantId,
      memberId: booking.memberId,
      amount: -booking.creditCost,
      type: 'booking',
      bookingId: booking.id,
      note: `Booking: ${resource.name}`,
      createdById: actorId,
    },
  });
  await prisma.member.update({
    where: { id: booking.memberId },
    data: { creditBalance: { decrement: booking.creditCost } },
  });
}

async function refundBooking(
  booking: Booking,
  resource: Resource,
  amount: number,
  actorId: string | null,
): Promise<void> {
  if (amount <= 0) return;

  await prisma.creditLedger.create({
    data: {
      tenantId: booking.tenantId,
      memberId: booking.memberId,
      amount,
      type: 'refund',
      bookingId: booking.id,
      note: `Refund: ${resource.name}`,
      createdById: actorId,
    },
  });
  await prisma.member.update({
    where: { id: booking.memberId },
    data: { creditBalance: { increment: amount } },
  });
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export async function createBooking(
  actor: AuthContext,
  input: CreateBookingInput,
): Promise<BookingDto> {
  const resource = await loadResource(actor.tenantId, input.resourceId);
  if (!resource.isActive) {
    throw validationError(`${resource.name} is not available for booking`);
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
    throw validationError(`${member.name} is no longer an active member`);
  }

  const start = new Date(input.startTime);
  const end = new Date(input.endTime);
  const minutes = validateBookingWindow(start, end, tenant, resource, {
    allowPast: hasRole(actor.role, 'admin'),
  });

  const attendeeCount = input.attendeeCount ?? 1;
  validateAttendeeCount(attendeeCount);

  const existing = await findConflictingBooking(resource.id, start, end);
  if (existing) {
    throw conflictError(resource, tenant, existing);
  }

  const creditCost = creditsForBooking(resource.hourlyCreditCost, minutes);
  assertSufficientCredits(member, creditCost);

  const booking = await prisma.booking.create({
    data: {
      tenantId: tenant.id,
      resourceId: resource.id,
      memberId: member.id,
      startTime: start,
      endTime: end,
      attendeeCount,
      title: input.title?.trim() || null,
      notes: input.notes?.trim() || null,
      creditCost,
      status: 'confirmed',
      source: onBehalf ? 'admin' : 'web',
      createdById: actor.id,
    },
  });

  await chargeForBooking(booking, resource, actor.id);
  await notifyBookingCreated(booking, member, resource, tenant);

  return toBookingDto({ ...booking, resource, member });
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

  const start = new Date(input.startTime);
  const end = new Date(input.endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw validationError('startTime and endTime must be ISO 8601 date-times');
  }
  if (end.getTime() <= start.getTime()) {
    throw validationError('endTime must be after startTime');
  }

  const minutes = (end.getTime() - start.getTime()) / MINUTE_MS;
  if (minutes < MIN_BOOKING_MINUTES) {
    throw validationError(`Bookings must be at least ${MIN_BOOKING_MINUTES} minutes long`);
  }
  if (end.getTime() - start.getTime() > API_MAX_BOOKING_HOURS * HOUR_MS) {
    throw validationError(`Bookings cannot be longer than ${API_MAX_BOOKING_HOURS} hours`);
  }
  if (start.getMinutes() % SLOT_MINUTES !== 0 || end.getMinutes() % SLOT_MINUTES !== 0) {
    throw validationError('Bookings must start and end on the hour or half hour');
  }
  if (start.getTime() < Date.now()) {
    throw validationError('Bookings cannot start in the past');
  }

  const attendeeCount = input.attendeeCount ?? 1;
  validateAttendeeCount(attendeeCount);

  const existing = await findConflictingBooking(resource.id, start, end);
  if (existing) {
    throw conflictError(resource, tenant, existing);
  }

  const creditCost = creditsForBooking(resource.hourlyCreditCost, minutes);
  assertSufficientCredits(member, creditCost);

  const booking = await prisma.booking.create({
    data: {
      tenantId: tenant.id,
      resourceId: resource.id,
      memberId: member.id,
      startTime: start,
      endTime: end,
      attendeeCount,
      title: input.title?.trim() || null,
      notes: input.notes?.trim() || null,
      creditCost,
      status: 'confirmed',
      source: 'api',
    },
  });

  await chargeForBooking(booking, resource, null);
  await notifyBookingCreated(booking, member, resource, tenant);

  return toBookingDto({ ...booking, resource, member });
}

// ---------------------------------------------------------------------------
// Update and cancel
// ---------------------------------------------------------------------------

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
  if (booking.status !== 'confirmed') {
    throw validationError('Cancelled bookings cannot be edited');
  }
  if (booking.endTime.getTime() < Date.now() && !hasRole(actor.role, 'admin')) {
    throw validationError('Past bookings cannot be edited');
  }

  const data: Prisma.BookingUpdateInput = {};
  if (input.title !== undefined) data.title = input.title?.trim() || null;
  if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
  if (input.attendeeCount !== undefined) {
    validateAttendeeCount(input.attendeeCount);
    data.attendeeCount = input.attendeeCount;
  }

  const updated = await prisma.booking.update({
    where: { id: booking.id },
    data,
    include: { resource: true, member: true },
  });
  return toBookingDto(updated);
}

export async function cancelBookingAsAdmin(
  actor: AuthContext,
  bookingId: string,
  reason?: string | null,
): Promise<BookingDto> {
  if (!hasRole(actor.role, 'admin')) {
    throw forbidden();
  }

  const booking = await loadBookingForTenant(actor.tenantId, bookingId);
  if (booking.status === 'cancelled') {
    throw conflict('BOOKING_ALREADY_CANCELLED', 'This booking has already been cancelled');
  }

  const tenant = await loadTenant(actor.tenantId);
  const trimmedReason = reason?.trim() || null;

  const cancelled = await prisma.booking.update({
    where: { id: booking.id },
    data: {
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledById: actor.id,
      cancelReason: trimmedReason,
    },
    include: { resource: true, member: true },
  });

  // Cancellations made by the workspace always return the full cost.
  const refund = booking.creditCost;
  await refundBooking(cancelled, booking.resource, refund, actor.id);

  try {
    await sendCancellationNotice(
      cancelled,
      booking.member,
      booking.resource,
      tenant,
      refund,
      trimmedReason,
    );
  } catch (err) {
    console.error(`Failed to send cancellation notice for booking ${booking.id}`, err);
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
