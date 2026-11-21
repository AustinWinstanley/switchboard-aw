import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !LOCAL_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value);
}

/** The calendar date an instant falls on in the given timezone. */
export function toLocalDate(instant: Date, timezone: string): string {
  return formatInTimeZone(instant, timezone, 'yyyy-MM-dd');
}

export function addDaysToLocalDate(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Midnight at the start of a tenant-local calendar date, as a UTC instant. */
export function startOfLocalDay(date: string, timezone: string): Date {
  return fromZonedTime(`${date}T00:00:00`, timezone);
}

export function endOfLocalDay(date: string, timezone: string): Date {
  return startOfLocalDay(addDaysToLocalDate(date, 1), timezone);
}

/** A wall-clock time on a tenant-local date, as a UTC instant. */
export function localTimeToUtc(date: string, hour: number, minute: number, timezone: string): Date {
  if (hour === 24) {
    return startOfLocalDay(addDaysToLocalDate(date, 1), timezone);
  }
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return fromZonedTime(`${date}T${hh}:${mm}:00`, timezone);
}

/** Monday of the week containing the given tenant-local date. */
export function startOfLocalWeek(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  return addDaysToLocalDate(date, offset);
}

/** Hour of day (with fractional minutes) of an instant in the given timezone. */
export function localHourOfDay(instant: Date, timezone: string): number {
  const zoned = toZonedTime(instant, timezone);
  return zoned.getHours() + zoned.getMinutes() / 60;
}

export function formatLocal(instant: Date, timezone: string, pattern: string): string {
  return formatInTimeZone(instant, timezone, pattern);
}

export interface MonthRange {
  firstDay: string;
  lastDay: string;
  start: Date;
  end: Date;
}

/** UTC bounds of a billing month (`YYYY-MM`) in the tenant's timezone. */
export function monthRange(month: string, timezone: string): MonthRange {
  const [year, monthNumber] = month.split('-').map(Number);
  const firstDay = `${month}-01`;
  const next = new Date(Date.UTC(year, monthNumber, 1));
  const nextFirstDay = next.toISOString().slice(0, 10);
  const lastDay = addDaysToLocalDate(nextFirstDay, -1);
  return {
    firstDay,
    lastDay,
    start: startOfLocalDay(firstDay, timezone),
    end: startOfLocalDay(nextFirstDay, timezone),
  };
}

export function previousMonth(reference: Date, timezone: string): string {
  const current = formatInTimeZone(reference, timezone, 'yyyy-MM');
  const [year, month] = current.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return previous.toISOString().slice(0, 7);
}

export function dateOnlyToString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
