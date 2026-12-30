import type { Booking, Resource } from '@prisma/client';
import type { UtilizationReport, WeekUtilization } from '@switchboard/shared';
import { prisma } from '../db';
import { validationError } from '../errors';
import {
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
import { loadTenant } from './lookups';

const DEFAULT_WEEKS = 8;
const MAX_WEEKS = 26;

interface Period {
  start: Date;
  end: Date;
}

/**
 * How much of each resource's opening hours was booked, for each week from Monday to Sunday in
 * the workspace's timezone.
 *
 * Every week is measured against today's opening hours, because earlier ones are not kept.
 */
export async function getUtilization(
  actor: AuthContext,
  query: { from?: unknown; to?: unknown },
): Promise<UtilizationReport> {
  const { timezone } = await loadTenant(actor.tenantId);
  const weekStarts = parseWeeks(query, timezone);
  const from = weekStarts[0];
  const to = addDaysToLocalDate(weekStarts[weekStarts.length - 1], 6);

  const [resources, bookings] = await Promise.all([
    prisma.resource.findMany({ where: { tenantId: actor.tenantId }, orderBy: { name: 'asc' } }),
    prisma.booking.findMany({
      where: {
        tenantId: actor.tenantId,
        status: 'confirmed',
        startTime: { lt: endOfLocalDay(to, timezone) },
        endTime: { gt: startOfLocalDay(from, timezone) },
      },
      select: { resourceId: true, startTime: true, endTime: true },
      orderBy: { startTime: 'asc' },
    }),
  ]);

  const bookingsByResource = new Map<string, typeof bookings>();
  for (const booking of bookings) {
    const sameResource = bookingsByResource.get(booking.resourceId);
    if (sameResource) sameResource.push(booking);
    else bookingsByResource.set(booking.resourceId, [booking]);
  }

  return {
    timezone,
    from,
    to,
    weekStarts,
    resources: resources
      .map((resource) => {
        const booked = mergeOverlaps(bookingsByResource.get(resource.id) ?? []);
        return {
          id: resource.id,
          name: resource.name,
          isActive: resource.isActive,
          weeks: weekStarts.map((weekStart) =>
            weekUtilization(openingHours(resource, weekStart, timezone), booked),
          ),
        };
      })
      .filter(({ isActive, weeks }) => isActive || weeks.some((week) => week.bookedMinutes > 0)),
  };
}

/** The Monday of each week to report on. A range that is not whole weeks is extended to them. */
function parseWeeks({ from, to }: { from?: unknown; to?: unknown }, timezone: string): string[] {
  if (from === undefined && to === undefined) {
    const thisWeek = startOfLocalWeek(toLocalDate(new Date(), timezone));
    return weeksFrom(addDaysToLocalDate(thisWeek, -7 * DEFAULT_WEEKS), DEFAULT_WEEKS);
  }

  if (!isLocalDate(from)) throw validationError('from must be a date formatted as YYYY-MM-DD');
  // The week after has to be valid as well, because the report ends where it begins.
  if (!isLocalDate(to) || !isLocalDate(addDaysToLocalDate(to, 7))) {
    throw validationError('to must be a date formatted as YYYY-MM-DD');
  }
  if (from > to) throw validationError('from must be on or before to');

  const weekStarts = weeksFrom(startOfLocalWeek(from), MAX_WEEKS + 1).filter((week) => week <= to);
  if (weekStarts.length > MAX_WEEKS) {
    throw validationError(`The report can cover at most ${MAX_WEEKS} weeks`);
  }
  return weekStarts;
}

function weeksFrom(monday: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDaysToLocalDate(monday, 7 * index));
}

/** When the resource is open on each day of the week. Days can be longer or shorter than usual. */
function openingHours(resource: Resource, weekStart: string, timezone: string): Period[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addDaysToLocalDate(weekStart, offset);
    return {
      start: localTimeToUtc(date, resource.availableFrom, 0, timezone),
      end: localTimeToUtc(date, resource.availableUntil, 0, timezone),
    };
  });
}

/**
 * The booked periods, sorted by start, with overlaps joined so that no time counts twice. The
 * database refuses new overlaps, but older ones are still stored.
 */
function mergeOverlaps(bookings: Pick<Booking, 'startTime' | 'endTime'>[]): Period[] {
  const merged: Period[] = [];
  for (const { startTime, endTime } of bookings) {
    const last = merged[merged.length - 1];
    if (!last || startTime > last.end) merged.push({ start: startTime, end: endTime });
    else if (endTime > last.end) last.end = endTime;
  }
  return merged;
}

function weekUtilization(open: Period[], booked: Period[]): WeekUtilization {
  let openMs = 0;
  let bookedMs = 0;
  for (const { start, end } of open) {
    openMs += end.getTime() - start.getTime();
    for (const period of booked) {
      const from = Math.max(start.getTime(), period.start.getTime());
      const until = Math.min(end.getTime(), period.end.getTime());
      bookedMs += Math.max(0, until - from);
    }
  }
  return {
    openMinutes: openMs / MINUTE_MS,
    bookedMinutes: bookedMs / MINUTE_MS,
    percent: openMs > 0 ? Math.round((bookedMs / openMs) * 1000) / 10 : 0,
  };
}
