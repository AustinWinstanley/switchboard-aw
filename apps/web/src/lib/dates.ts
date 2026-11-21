import { SLOT_MINUTES } from '@switchboard/shared';
import { format } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

// Calendar dates ("2025-03-14") are tenant-local and carry no zone. All the
// arithmetic on them is done in UTC so the browser's own zone never leaks in.

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function toUtcMidnight(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function isLocalDate(value: string | null | undefined): value is string {
  if (!value || !LOCAL_DATE_PATTERN.test(value)) return false;
  const parsed = toUtcMidnight(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function shiftDate(date: string, days: number): string {
  const shifted = toUtcMidnight(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function mondayOf(date: string): string {
  const daysSinceMonday = (toUtcMidnight(date).getUTCDay() + 6) % 7;
  return shiftDate(date, -daysSinceMonday);
}

export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => shiftDate(weekStart, index));
}

export function todayIn(timezone: string): string {
  return formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd');
}

export function previousMonthIn(timezone: string): string {
  const [year, month] = todayIn(timezone).split('-').map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`;
}

export function minutesOfDay(iso: string, timezone: string): number {
  const [hours, minutes] = formatInTimeZone(iso, timezone, 'H:m').split(':').map(Number);
  return hours * 60 + minutes;
}

export function localDateOf(iso: string, timezone: string): string {
  return formatInTimeZone(iso, timezone, 'yyyy-MM-dd');
}

export function clockTime(iso: string, timezone: string): string {
  return formatInTimeZone(iso, timezone, 'HH:mm');
}

export function zonedToUtc(date: string, time: string, timezone: string): Date {
  return fromZonedTime(`${date}T${time}:00`, timezone);
}

export function formatLocalDate(date: string, pattern = 'EEE, MMM d'): string {
  const [year, month, day] = date.split('-').map(Number);
  return format(new Date(year, month - 1, day), pattern);
}

export function formatDateRange(start: string, end: string): string {
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${formatLocalDate(start, 'MMM d')} – ${formatLocalDate(end, 'd, yyyy')}`;
  }
  if (start.slice(0, 4) === end.slice(0, 4)) {
    return `${formatLocalDate(start, 'MMM d')} – ${formatLocalDate(end, 'MMM d, yyyy')}`;
  }
  return `${formatLocalDate(start, 'MMM d, yyyy')} – ${formatLocalDate(end, 'MMM d, yyyy')}`;
}

export function formatDateTime(iso: string, timezone: string): string {
  return formatInTimeZone(iso, timezone, 'EEE, MMM d, yyyy, h:mm a');
}

export function formatDay(iso: string, timezone: string): string {
  return formatInTimeZone(iso, timezone, 'MMM d, yyyy');
}

export function formatTime(iso: string, timezone: string): string {
  return formatInTimeZone(iso, timezone, 'h:mm a');
}

export function formatTimeRange(start: string, end: string, timezone: string): string {
  return `${formatTime(start, timezone)} – ${formatTime(end, timezone)}`;
}

export function timezoneAbbreviation(timezone: string): string {
  return formatInTimeZone(new Date(), timezone, 'zzz');
}

export function formatClock(minutesFromMidnight: number): string {
  const hours = Math.floor(minutesFromMidnight / 60) % 24;
  const minutes = minutesFromMidnight % 60;
  const hours12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hours12}:${pad(minutes)} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function formatOpenHours(from: number, until: number): string {
  if (from === 0 && until === 24) return 'Open 24 hours';
  return `${formatClock(from * 60)} – ${formatClock(until * 60)}`;
}

export function formatDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return hours === 1 ? '1 hr' : `${hours} hrs`;
  return `${hours} hr ${minutes} min`;
}

export interface TimeOption {
  value: string;
  label: string;
  minutes: number;
}

export function timeOptions(fromHour: number, untilHour: number): TimeOption[] {
  const options: TimeOption[] = [];
  for (let minutes = fromHour * 60; minutes < untilHour * 60; minutes += SLOT_MINUTES) {
    options.push({
      value: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
      label: formatClock(minutes),
      minutes,
    });
  }
  return options;
}

export function clockToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
