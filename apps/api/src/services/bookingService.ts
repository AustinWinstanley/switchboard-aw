import type { Booking, Member, Prisma, Resource, Tenant } from '@prisma/client';
import {
  MIN_BOOKING_MINUTES,
  SLOT_MINUTES,
  creditsForBooking,
  formatCredits,
  hasRole,
  type AvailabilityResponse,
  type AvailabilitySlot,
  type BookingDto,
  type BookingListResponse,
  type BookingStatus,
  type CalendarBooking,
  type CalendarDay,
  type CalendarResponse,
  type CreateBookingInput,
  type UpdateBookingInput,
} from '@switchboard/shared';
import { addMinutes, differenceInMinutes, isBefore, subHours } from 'date-fns';
import { config } from '../config';
import { prisma } from '../db';
import { AppError, conflict, forbidden, notFound, validationError } from '../errors';
import { featureFlags } from '../featureFlags';
import type { PageParams } from '../lib/pagination';
import {
  HOUR_MS,
  MINUTE_MS,
  addDaysToLocalDate,
  endOfLocalDay,
  formatLocal,
  isLocalDate,
  localHourOfDay,
  localTimeToUtc,
  startOfLocalDay,
  startOfLocalWeek,
  toLocalDate,
} from '../lib/time';
import { escapeHtml, sendMail, wrapHtml } from '../mail/mailer';
import type { ApiClient } from '../plugins/apiKey';
import type { AuthContext } from '../plugins/auth';
import { toBookingDto, toResourceDto } from '../serializers';

const PAST_GRACE_MINUTES = 5;
const API_MAX_BOOKING_HOURS = 12;
const MAX_ATTENDEES = 500;

type BookingWithRelations = Booking & { resource: Resource; member: Member };

interface ResourceBooking extends Booking {
  memberName: string;
}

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

interface PendingReminder {
  bookingId: string;
  phone: string;
  sendAt: Date;
}

const pendingReminders: PendingReminder[] = [];

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadTenant(tenantId: string): Promise<Tenant> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) {
    throw notFound('TENANT_NOT_FOUND', 'Workspace not found');
  }
  return tenant;
}

async function loadResource(tenantId: string, resourceId: string): Promise<Resource> {
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, tenantId } });
  if (!resource) {
    throw notFound('RESOURCE_NOT_FOUND', 'Resource not found');
  }
  return resource;
}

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

/**
 * Every booking ever made on a resource, oldest first, with the member's
 * display name attached. Shared by the calendar and availability views.
 */
async function loadBookingsForResource(resourceId: string): Promise<ResourceBooking[]> {
  const bookings = await prisma.booking.findMany({
    where: { resourceId },
    orderBy: { startTime: 'asc' },
  });

  const result: ResourceBooking[] = [];
  for (const booking of bookings) {
    const member = await prisma.member.findUnique({
      where: { id: booking.memberId },
      select: { name: true },
    });
    result.push({ ...booking, memberName: member?.name ?? 'Former member' });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function durationInMinutes(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / MINUTE_MS);
}

function isOnSlotBoundary(instant: Date): boolean {
  return instant.getTime() % (SLOT_MINUTES * MINUTE_MS) === 0;
}

function describeHour(hour: number): string {
  if (hour === 0 || hour === 24) return 'midnight';
  if (hour === 12) return 'noon';
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}

function assertWithinOpenHours(resource: Resource, tenant: Tenant, start: Date, end: Date): void {
  if (resource.availableFrom === 0 && resource.availableUntil === 24) {
    return;
  }

  const startDate = toLocalDate(start, tenant.timezone);
  // An end time of exactly midnight belongs to the day the booking started on.
  const endDate = toLocalDate(new Date(end.getTime() - 1), tenant.timezone);
  if (startDate !== endDate) {
    throw validationError(`${resource.name} cannot be booked overnight`);
  }

  const startHour = localHourOfDay(start, tenant.timezone);
  let endHour = localHourOfDay(end, tenant.timezone);
  if (endHour === 0) endHour = 24;

  if (startHour < resource.availableFrom || endHour > resource.availableUntil) {
    throw validationError(
      `${resource.name} can only be booked between ${describeHour(resource.availableFrom)} and ${describeHour(
        resource.availableUntil,
      )}`,
    );
  }
}

function validateBookingWindow(
  start: Date,
  end: Date,
  tenant: Tenant,
  resource: Resource,
  options: { allowPast: boolean },
): number {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw validationError('Start and end time must be valid dates');
  }
  if (!isBefore(start, end)) {
    throw validationError('End time must be after start time');
  }

  const minutes = differenceInMinutes(end, start);
  if (minutes < MIN_BOOKING_MINUTES) {
    throw validationError(`Bookings must be at least ${MIN_BOOKING_MINUTES} minutes long`);
  }
  if (minutes > tenant.maxBookingHours * 60) {
    throw validationError(`Bookings cannot be longer than ${tenant.maxBookingHours} hours`);
  }
  if (!isOnSlotBoundary(start) || !isOnSlotBoundary(end)) {
    throw validationError('Bookings must start and end on the hour or half hour');
  }

  if (!options.allowPast) {
    const earliest = addMinutes(new Date(), -PAST_GRACE_MINUTES);
    if (isBefore(start, earliest)) {
      throw validationError('Bookings cannot start in the past');
    }
  }

  assertWithinOpenHours(resource, tenant, start, end);
  return minutes;
}

function validateAttendeeCount(attendeeCount: number): void {
  if (!Number.isInteger(attendeeCount) || attendeeCount < 1) {
    throw validationError('Attendee count must be at least 1');
  }
  if (attendeeCount > MAX_ATTENDEES) {
    throw validationError(`Attendee count cannot be more than ${MAX_ATTENDEES}`);
  }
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
// Email
// ---------------------------------------------------------------------------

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
): Promise<void> {
  const { day, time } = describeBookingTime(booking, tenant);
  const manageUrl = `${config.webBaseUrl}/bookings`;
  const cost = formatCredits(booking.creditCost);
  const remaining = formatCredits(member.creditBalance - booking.creditCost);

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

async function sendCancellationNotice(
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

async function notifyBookingCreated(
  booking: Booking,
  member: Member,
  resource: Resource,
  tenant: Tenant,
): Promise<void> {
  try {
    await sendBookingConfirmation(booking, member, resource, tenant);
  } catch (err) {
    console.error(`Failed to send confirmation for booking ${booking.id}`, err);
  }

  if (featureFlags.smsReminders && member.phone) {
    queueReminder(booking, member.phone);
  }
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

// ---------------------------------------------------------------------------
// Calendar and availability
// ---------------------------------------------------------------------------

export async function getResourceCalendar(
  actor: AuthContext,
  resourceId: string,
  weekStartParam?: string,
): Promise<CalendarResponse> {
  if (weekStartParam !== undefined && !isLocalDate(weekStartParam)) {
    throw validationError('weekStart must be a date formatted as YYYY-MM-DD');
  }

  const resource = await loadResource(actor.tenantId, resourceId);
  const tenant = await loadTenant(actor.tenantId);

  const today = toLocalDate(new Date(), tenant.timezone);
  const weekStart = startOfLocalWeek(weekStartParam ?? today);
  const weekEnd = addDaysToLocalDate(weekStart, 6);
  const rangeStart = startOfLocalDay(weekStart, tenant.timezone);
  const rangeEnd = endOfLocalDay(weekEnd, tenant.timezone);

  const all = await loadBookingsForResource(resource.id);
  const inRange = all.filter(
    (booking) =>
      booking.status === 'confirmed' &&
      booking.startTime < rangeEnd &&
      booking.endTime > rangeStart,
  );

  const days: CalendarDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    days.push({ date: addDaysToLocalDate(weekStart, offset), bookings: [] });
  }

  for (const booking of inRange) {
    const date = toLocalDate(booking.startTime, tenant.timezone);
    // Bookings that began before Monday but run into the week sit on the first day.
    const day =
      days.find((entry) => entry.date === date) ?? (date < weekStart ? days[0] : undefined);
    if (!day) continue;

    const entry: CalendarBooking = {
      id: booking.id,
      memberId: booking.memberId,
      memberName: booking.memberName,
      title: booking.title,
      startTime: booking.startTime.toISOString(),
      endTime: booking.endTime.toISOString(),
      attendeeCount: booking.attendeeCount,
      status: booking.status,
      isMine: booking.memberId === actor.id,
    };
    day.bookings.push(entry);
  }

  return {
    resource: toResourceDto(resource),
    timezone: tenant.timezone,
    weekStart,
    weekEnd,
    days,
  };
}

export async function getResourceAvailability(
  actor: AuthContext,
  resourceId: string,
  dateParam?: string,
): Promise<AvailabilityResponse> {
  if (dateParam !== undefined && !isLocalDate(dateParam)) {
    throw validationError('date must be formatted as YYYY-MM-DD');
  }

  const resource = await loadResource(actor.tenantId, resourceId);
  const tenant = await loadTenant(actor.tenantId);
  const date = dateParam ?? toLocalDate(new Date(), tenant.timezone);

  const opensAt = localTimeToUtc(date, resource.availableFrom, 0, tenant.timezone);
  const closesAt = localTimeToUtc(date, resource.availableUntil, 0, tenant.timezone);

  const all = await loadBookingsForResource(resource.id);
  const dayBookings = all.filter(
    (booking) =>
      booking.status === 'confirmed' && booking.startTime < closesAt && booking.endTime > opensAt,
  );

  const showNames = hasRole(actor.role, 'admin');
  const now = Date.now();
  const slotMs = SLOT_MINUTES * MINUTE_MS;

  const slots: AvailabilitySlot[] = [];
  let bookedMinutes = 0;
  for (let cursor = opensAt.getTime(); cursor < closesAt.getTime(); cursor += slotMs) {
    const slotStart = new Date(cursor);
    const slotEnd = new Date(cursor + slotMs);
    const taken = dayBookings.find(
      (booking) => booking.startTime < slotEnd && booking.endTime > slotStart,
    );

    if (taken) bookedMinutes += SLOT_MINUTES;
    slots.push({
      start: slotStart.toISOString(),
      end: slotEnd.toISOString(),
      available: !taken && slotStart.getTime() >= now,
      bookedBy: taken
        ? showNames || taken.memberId === actor.id
          ? taken.memberName
          : 'Booked'
        : null,
    });
  }

  return {
    resourceId: resource.id,
    date,
    timezone: tenant.timezone,
    slots,
    bookedMinutes,
    openMinutes: Math.round((closesAt.getTime() - opensAt.getTime()) / MINUTE_MS),
  };
}

// ---------------------------------------------------------------------------
// Resource stats used by the resource list
// ---------------------------------------------------------------------------

export interface ResourceUsage {
  upcomingBookings: number;
  nextBookingAt: Date | null;
  bookedHoursThisWeek: number;
}

export async function getResourceUsage(resource: Resource, tenant: Tenant): Promise<ResourceUsage> {
  const now = new Date();
  const weekStart = startOfLocalWeek(toLocalDate(now, tenant.timezone));
  const weekStartsAt = startOfLocalDay(weekStart, tenant.timezone);
  const weekEndsAt = startOfLocalDay(addDaysToLocalDate(weekStart, 7), tenant.timezone);

  const upcomingBookings = await prisma.booking.count({
    where: { resourceId: resource.id, status: 'confirmed', startTime: { gte: now } },
  });
  const next = await prisma.booking.findFirst({
    where: { resourceId: resource.id, status: 'confirmed', startTime: { gte: now } },
    orderBy: { startTime: 'asc' },
    select: { startTime: true },
  });
  const thisWeek = await prisma.booking.findMany({
    where: {
      resourceId: resource.id,
      status: 'confirmed',
      startTime: { lt: weekEndsAt },
      endTime: { gt: weekStartsAt },
    },
    select: { startTime: true, endTime: true },
  });

  let bookedMs = 0;
  for (const booking of thisWeek) {
    const from = Math.max(booking.startTime.getTime(), weekStartsAt.getTime());
    const until = Math.min(booking.endTime.getTime(), weekEndsAt.getTime());
    bookedMs += Math.max(0, until - from);
  }

  return {
    upcomingBookings,
    nextBookingAt: next?.startTime ?? null,
    bookedHoursThisWeek: Math.round((bookedMs / HOUR_MS) * 10) / 10,
  };
}

export function bookingDurationMinutes(booking: Pick<Booking, 'startTime' | 'endTime'>): number {
  return durationInMinutes(booking.startTime, booking.endTime);
}
