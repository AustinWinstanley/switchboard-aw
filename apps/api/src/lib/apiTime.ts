import { validationError } from '../errors';
import { DAY_MS, MINUTE_MS, isLocalDate } from './time';

const DATE_TIME_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(?:(Z)|([+-])(\d{2}):(\d{2}))?$/;

/**
 * Reads a date-time sent to the public API.
 *
 * Without an offset it is wall-clock time in the workspace's timezone. With `Z`
 * or an offset it is that exact instant. When the clocks go back, a local time
 * that happens twice means the first one; an offset can name the second.
 *
 * `new Date(value)` is no use here: it reads a value without an offset in the
 * server's own timezone, and accepts formats and dates that are not valid.
 */
export function parseApiTime(field: string, value: string, timezone: string): Date {
  const invalid = validationError(
    `${field} must be a valid ISO 8601 date-time, such as 2027-02-10T14:00:00`,
  );
  const match = DATE_TIME_RE.exec(value);
  if (!match) throw invalid;

  const [, date, hour, minute, second = '0', fraction = '0', utc, sign, offsetHour, offsetMinute] =
    match;
  if (!isLocalDate(date) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) {
    throw invalid;
  }
  // Rounding a fraction up keeps a value just past the half hour off the half hour.
  const milliseconds = Math.ceil(Number(fraction) * 1000);
  const wallClock =
    Date.parse(`${date}T${hour}:${minute}:00Z`) + Number(second) * 1000 + milliseconds;

  if (utc) return new Date(wallClock);
  if (sign) {
    if (Number(offsetHour) > 23 || Number(offsetMinute) > 59) throw invalid;
    const offset = (Number(offsetHour) * 60 + Number(offsetMinute)) * MINUTE_MS;
    return new Date(sign === '+' ? wallClock - offset : wallClock + offset);
  }

  const instant = firstInstantAt(wallClock, timezone);
  if (!instant) {
    throw validationError(
      `${field} ${value} does not exist in ${timezone}, because the clocks go forward`,
    );
  }
  return instant;
}

/**
 * The first instant at which clocks in the timezone show the given wall-clock
 * time (written as if it were UTC), or null if they skip it.
 */
function firstInstantAt(wallClock: number, timezone: string): Date | null {
  // Offsets change at most once in two days, so the right one is in force on one side or the other.
  const candidates = [wallClock - DAY_MS, wallClock + DAY_MS]
    .map((nearby) => wallClock - utcOffsetAt(nearby, timezone))
    .filter((instant) => instant + utcOffsetAt(instant, timezone) === wallClock);
  return candidates.length > 0 ? new Date(Math.min(...candidates)) : null;
}

/**
 * How far the timezone is ahead of UTC at an instant, in milliseconds. Asks Intl
 * directly because getTimezoneOffset in date-fns-tz takes a wall-clock time, which
 * gives the wrong answer within hours of a clock change.
 */
function utcOffsetAt(instant: number, timezone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value;
  const [, sign, hours, minutes] = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name ?? '') ?? [];
  if (!sign) return 0;
  const offset = (Number(hours) * 60 + Number(minutes)) * MINUTE_MS;
  return sign === '+' ? offset : -offset;
}
