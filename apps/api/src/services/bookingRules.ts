import type { Booking, Resource, Tenant } from '@prisma/client';
import { MIN_BOOKING_MINUTES, SLOT_MINUTES } from '@switchboard/shared';
import { differenceInMinutes, isBefore } from 'date-fns';
import { validationError } from '../errors';
import { HOUR_MS, MINUTE_MS, localHourOfDay, toLocalDate } from '../lib/time';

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

/** The rules every booking follows, whether made in the web app or through the public API. */
export function validateBookingWindow(
  start: Date,
  end: Date,
  tenant: Tenant,
  resource: Resource,
  options: { allowPast: boolean },
): void {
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

  if (!options.allowPast && start.getTime() <= Date.now()) {
    throw validationError('Bookings must start in the future');
  }

  assertWithinOpenHours(resource, tenant, start, end);
}

/** Check this under the resource lock, so that the capacity cannot change before the booking is saved. */
export function assertFitsCapacity(resource: Resource, attendeeCount: number): void {
  if (attendeeCount > resource.capacity) {
    throw validationError(
      `${resource.name} is too small for ${attendeeCount} attendees. Its capacity is ${resource.capacity}.`,
    );
  }
}

/**
 * Credits returned when a member cancels their own booking: everything up to the workspace's
 * cancellation window, then only a percentage, rounded down to a whole credit.
 */
export function cancellationRefund(booking: Booking, tenant: Tenant, now: Date): number {
  const notice = booking.startTime.getTime() - now.getTime();
  if (notice >= tenant.cancellationWindowHours * HOUR_MS) return booking.creditCost;
  return Math.floor((booking.creditCost * tenant.lateCancelRefundPercent) / 100);
}
