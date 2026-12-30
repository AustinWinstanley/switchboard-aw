export const ROLES = ['member', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];

/** The largest number a credits column can hold. */
export const MAX_CREDITS = 2_147_483_647;

export const RESOURCE_TYPES = ['room', 'desk', 'equipment'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const BOOKING_STATUSES = ['confirmed', 'cancelled'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const LEDGER_TYPES = ['purchase', 'booking', 'refund', 'adjustment', 'transfer'] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export const INVOICE_STATUSES = ['draft', 'issued', 'paid'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const BOOKING_SOURCES = ['web', 'api', 'admin'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** Bookings start and end on half-hour boundaries. */
export const SLOT_MINUTES = 30;
export const MIN_BOOKING_MINUTES = 30;
export const DEFAULT_MAX_BOOKING_HOURS = 8;

/** Shown in place of the member's name on a booking whose details the viewer may not see. */
export const HIDDEN_MEMBER_NAME = 'Booked';

export const SORT_ORDERS = ['asc', 'desc'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/** What `GET /api/members` can sort by. */
export const MEMBER_SORT_FIELDS = [
  'name',
  'email',
  'role',
  'company',
  'creditBalance',
  'bookingCount',
  'lastBookingAt',
  'isActive',
] as const;
export type MemberSortField = (typeof MEMBER_SORT_FIELDS)[number];

export const SUPPORTED_TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Pacific/Auckland',
] as const;

export const SUPPORTED_CURRENCIES = ['USD', 'GBP', 'AUD', 'EUR', 'NZD'] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

export const ROLE_RANK: Record<Role, number> = {
  member: 0,
  admin: 1,
  owner: 2,
};

export function hasRole(actual: Role, required: Role): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  room: 'Room',
  desk: 'Desk',
  equipment: 'Equipment',
};

export const LEDGER_TYPE_LABELS: Record<LedgerType, string> = {
  purchase: 'Credit purchase',
  booking: 'Booking',
  refund: 'Refund',
  adjustment: 'Adjustment',
  transfer: 'Transfer',
};
