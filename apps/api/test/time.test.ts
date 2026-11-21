import { describe, expect, it } from 'vitest';
import { addDaysToLocalDate, isLocalDate, startOfLocalWeek } from '../src/lib/time';

describe('time helpers', () => {
  it('validates local dates', () => {
    expect(isLocalDate('2026-02-28')).toBe(true);
    expect(isLocalDate('2026-02-30')).toBe(false);
    expect(isLocalDate('28/02/2026')).toBe(false);
    expect(isLocalDate(undefined)).toBe(false);
  });

  it('adds days across month and year boundaries', () => {
    expect(addDaysToLocalDate('2026-01-30', 3)).toBe('2026-02-02');
    expect(addDaysToLocalDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToLocalDate('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('finds the Monday of a week', () => {
    expect(startOfLocalWeek('2026-06-10')).toBe('2026-06-08');
    expect(startOfLocalWeek('2026-06-08')).toBe('2026-06-08');
    expect(startOfLocalWeek('2026-06-14')).toBe('2026-06-08');
  });
});
