import type { Booking, Resource, Tenant } from '@prisma/client';
import {
  SLOT_MINUTES,
  hasRole,
  type AvailabilityResponse,
  type AvailabilitySlot,
  type CalendarBooking,
  type CalendarDay,
  type CalendarResponse,
} from '@switchboard/shared';
import { prisma } from '../db';
import { validationError } from '../errors';
import {
  HOUR_MS,
  MINUTE_MS,
  addDaysToLocalDate,
  endOfLocalDay,
  isLocalDate,
  localTimeToUtc,
  startOfLocalDay,
  startOfLocalWeek,
  toLocalDate,
} from '../lib/time';
import type { AuthContext } from '../plugins/auth';
import { toResourceDto } from '../serializers';
import { loadResource, loadTenant } from './lookups';

interface ResourceBooking extends Booking {
  memberName: string;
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
