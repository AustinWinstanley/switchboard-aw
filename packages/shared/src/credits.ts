import { SLOT_MINUTES } from './constants';

/**
 * Credits charged for a booking. Half-hour slots are charged at half the
 * hourly cost, rounded up to a whole credit per booking.
 */
export function creditsForBooking(hourlyCreditCost: number, durationMinutes: number): number {
  const slots = Math.ceil(durationMinutes / SLOT_MINUTES);
  return Math.ceil((slots * hourlyCreditCost) / 2);
}

export function formatCredits(amount: number): string {
  const abs = Math.abs(amount);
  return `${amount < 0 ? '-' : ''}${abs} ${abs === 1 ? 'credit' : 'credits'}`;
}
