import { creditsForBooking, formatCredits, formatMoney, hasRole } from '@switchboard/shared';
import { describe, expect, it } from 'vitest';

describe('shared helpers', () => {
  it('charges half the hourly cost per half-hour slot, rounded up', () => {
    expect(creditsForBooking(4, 60)).toBe(4);
    expect(creditsForBooking(4, 90)).toBe(6);
    expect(creditsForBooking(1, 30)).toBe(1);
    expect(creditsForBooking(3, 30)).toBe(2);
    expect(creditsForBooking(0, 120)).toBe(0);
  });

  it('formats credits and money', () => {
    expect(formatCredits(1)).toBe('1 credit');
    expect(formatCredits(12)).toBe('12 credits');
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50');
  });

  it('ranks roles', () => {
    expect(hasRole('owner', 'admin')).toBe(true);
    expect(hasRole('admin', 'admin')).toBe(true);
    expect(hasRole('member', 'admin')).toBe(false);
  });
});
