import type { Prisma, Resource, Tenant } from '@prisma/client';
import {
  HIDDEN_MEMBER_NAME,
  SLOT_MINUTES,
  hasRole,
  type AvailabilityResponse,
  type AvailabilitySlot,
  type CalendarDay,
  type CalendarResponse,
  type WeekAvailabilityResponse,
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

/** Confirmed bookings on a resource that match `times`, oldest first, with the member's name. */
function findConfirmedBookings(
  resourceId: string,
  times: Pick<Prisma.BookingWhereInput, 'startTime' | 'endTime'>,
) {
  return prisma.booking.findMany({
    where: { resourceId, status: 'confirmed', ...times },
    orderBy: { startTime: 'asc' },
    include: { member: { select: { name: true } } },
  });
}

/** Members see who made a booking, and what for, only when it is their own. */
function maySeeWhoBooked(actor: AuthContext, booking: { memberId: string }): boolean {
  return booking.memberId === actor.id || hasRole(actor.role, 'admin');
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

  // A booking that runs past midnight belongs to the day, and so the week, it starts on.
  const startingThisWeek = await findConfirmedBookings(resource.id, {
    startTime: { gte: rangeStart, lt: rangeEnd },
  });

  const days: CalendarDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    days.push({ date: addDaysToLocalDate(weekStart, offset), bookings: [] });
  }

  for (const booking of startingThisWeek) {
    const date = toLocalDate(booking.startTime, tenant.timezone);
    const day = days.find((entry) => entry.date === date);
    if (!day) continue;

    const entry = {
      id: booking.id,
      startTime: booking.startTime.toISOString(),
      endTime: booking.endTime.toISOString(),
      status: booking.status,
      isMine: booking.memberId === actor.id,
    };
    day.bookings.push(
      maySeeWhoBooked(actor, booking)
        ? {
            ...entry,
            memberId: booking.memberId,
            memberName: booking.member.name,
            title: booking.title,
            attendeeCount: booking.attendeeCount,
          }
        : {
            ...entry,
            memberId: null,
            memberName: HIDDEN_MEMBER_NAME,
            title: null,
            attendeeCount: null,
          },
    );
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

  const [day] = await availabilityOn([date], resource, tenant, actor);
  return day;
}

export async function getResourceWeekAvailability(
  actor: AuthContext,
  resourceId: string,
  weekStartParam?: string,
): Promise<WeekAvailabilityResponse> {
  if (weekStartParam !== undefined && !isLocalDate(weekStartParam)) {
    throw validationError('weekStart must be a date formatted as YYYY-MM-DD');
  }

  const resource = await loadResource(actor.tenantId, resourceId);
  const tenant = await loadTenant(actor.tenantId);
  const weekStart = startOfLocalWeek(weekStartParam ?? toLocalDate(new Date(), tenant.timezone));

  const dates = Array.from({ length: 7 }, (_, offset) => addDaysToLocalDate(weekStart, offset));
  return { weekStart, days: await availabilityOn(dates, resource, tenant, actor) };
}

/** Availability on each of `dates`, which must be in order. Reads the bookings once for them all. */
async function availabilityOn(
  dates: string[],
  resource: Resource,
  tenant: Tenant,
  actor: AuthContext,
): Promise<AvailabilityResponse[]> {
  const openings = dates.map((date) => ({
    date,
    opensAt: localTimeToUtc(date, resource.availableFrom, 0, tenant.timezone),
    closesAt: localTimeToUtc(date, resource.availableUntil, 0, tenant.timezone),
  }));

  // Unlike the calendar, this includes bookings that began before the first day.
  const bookings = await findConfirmedBookings(resource.id, {
    startTime: { lt: openings[openings.length - 1].closesAt },
    endTime: { gt: openings[0].opensAt },
  });

  const now = Date.now();
  const slotMs = SLOT_MINUTES * MINUTE_MS;

  return openings.map(({ date, opensAt, closesAt }) => {
    const slots: AvailabilitySlot[] = [];
    let bookedMinutes = 0;
    for (let cursor = opensAt.getTime(); cursor < closesAt.getTime(); cursor += slotMs) {
      const slotStart = new Date(cursor);
      const slotEnd = new Date(cursor + slotMs);
      const taken = bookings.find(
        (booking) => booking.startTime < slotEnd && booking.endTime > slotStart,
      );

      if (taken) bookedMinutes += SLOT_MINUTES;
      slots.push({
        start: slotStart.toISOString(),
        end: slotEnd.toISOString(),
        available: !taken && slotStart.getTime() >= now,
        bookedBy: taken
          ? maySeeWhoBooked(actor, taken)
            ? taken.member.name
            : HIDDEN_MEMBER_NAME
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
  });
}

export interface ResourceUsage {
  upcomingBookings: number;
  nextBookingAt: Date | null;
  bookedHoursThisWeek: number;
}

/** Usage of several resources at once, by resource id. */
export async function getResourceUsage(
  resourceIds: string[],
  tenant: Tenant,
): Promise<Map<string, ResourceUsage>> {
  const now = new Date();
  const weekStart = startOfLocalWeek(toLocalDate(now, tenant.timezone));
  const weekStartsAt = startOfLocalDay(weekStart, tenant.timezone);
  const weekEndsAt = startOfLocalDay(addDaysToLocalDate(weekStart, 7), tenant.timezone);
  const confirmed = { resourceId: { in: resourceIds }, status: 'confirmed' } as const;

  const [upcoming, thisWeek] = await Promise.all([
    prisma.booking.groupBy({
      by: ['resourceId'],
      where: { ...confirmed, startTime: { gte: now } },
      _count: true,
      _min: { startTime: true },
    }),
    prisma.booking.findMany({
      where: { ...confirmed, startTime: { lt: weekEndsAt }, endTime: { gt: weekStartsAt } },
      select: { resourceId: true, startTime: true, endTime: true },
    }),
  ]);

  const upcomingById = new Map(upcoming.map((row) => [row.resourceId, row]));
  const bookedMs = new Map<string, number>();
  for (const { resourceId, startTime, endTime } of thisWeek) {
    const from = Math.max(startTime.getTime(), weekStartsAt.getTime());
    const until = Math.min(endTime.getTime(), weekEndsAt.getTime());
    bookedMs.set(resourceId, (bookedMs.get(resourceId) ?? 0) + until - from);
  }

  return new Map(
    resourceIds.map((id) => [
      id,
      {
        upcomingBookings: upcomingById.get(id)?._count ?? 0,
        nextBookingAt: upcomingById.get(id)?._min.startTime ?? null,
        bookedHoursThisWeek: Math.round(((bookedMs.get(id) ?? 0) / HOUR_MS) * 10) / 10,
      },
    ]),
  );
}
