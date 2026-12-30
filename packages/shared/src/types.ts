import type {
  BookingSource,
  BookingStatus,
  HIDDEN_MEMBER_NAME,
  InvoiceStatus,
  LedgerType,
  ResourceType,
  Role,
} from './constants';

/** All timestamps on the wire are ISO 8601 strings in UTC unless noted. */
export type IsoDateTime = string;
/** Calendar date, `YYYY-MM-DD`, in the tenant's timezone. */
export type LocalDate = string;

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
}

export interface TenantSettings extends TenantSummary {
  contactEmail: string;
  cancellationWindowHours: number;
  lateCancelRefundPercent: number;
  maxBookingHours: number;
  taxRate: number;
  taxLabel: string;
}

export interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  creditBalance: number;
  phone: string | null;
  company: string | null;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
  tenant: TenantSummary;
}

export interface MeResponse {
  user: AuthUser;
  tenant: TenantSummary;
}

export interface ResourceDto {
  id: string;
  name: string;
  type: ResourceType;
  capacity: number;
  hourlyCreditCost: number;
  hourlyRate: number;
  description: string | null;
  floor: string | null;
  amenities: string[];
  /** First bookable hour of the day (0-23), tenant local time. */
  availableFrom: number;
  /** Hour the resource closes (1-24), tenant local time. */
  availableUntil: number;
  isActive: boolean;
}

export interface ResourceListItem extends ResourceDto {
  upcomingBookings: number;
  nextBookingAt: IsoDateTime | null;
  bookedHoursThisWeek: number;
}

export interface BookingDto {
  id: string;
  resourceId: string;
  resourceName: string;
  memberId: string;
  memberName: string;
  startTime: IsoDateTime;
  endTime: IsoDateTime;
  attendeeCount: number;
  status: BookingStatus;
  title: string | null;
  notes: string | null;
  creditCost: number;
  source: BookingSource;
  createdAt: IsoDateTime;
  cancelledAt: IsoDateTime | null;
}

/** What a member would get back by cancelling their booking now. */
export interface CancellationQuote {
  refundCredits: number;
  creditCost: number;
  /** Notice needed for a full refund. */
  windowHours: number;
}

export interface CancelBookingResponse {
  booking: BookingDto;
  refundedCredits: number;
}

export interface BookingListResponse {
  items: BookingDto[];
  total: number;
  page: number;
  pageSize: number;
}

interface CalendarEntry {
  id: string;
  startTime: IsoDateTime;
  endTime: IsoDateTime;
  status: BookingStatus;
  isMine: boolean;
}

/** A booking of the viewer's own, or any booking when the viewer is an admin or owner. */
export interface VisibleCalendarBooking extends CalendarEntry {
  memberId: string;
  memberName: string;
  title: string | null;
  attendeeCount: number;
}

/** Someone else's booking, as other members see it: only that the time is taken. */
export interface HiddenCalendarBooking extends CalendarEntry {
  memberId: null;
  memberName: typeof HIDDEN_MEMBER_NAME;
  title: null;
  attendeeCount: null;
}

export type CalendarBooking = VisibleCalendarBooking | HiddenCalendarBooking;

export interface CalendarDay {
  date: LocalDate;
  bookings: CalendarBooking[];
}

export interface CalendarResponse {
  resource: ResourceDto;
  timezone: string;
  weekStart: LocalDate;
  weekEnd: LocalDate;
  days: CalendarDay[];
}

export interface AvailabilitySlot {
  start: IsoDateTime;
  end: IsoDateTime;
  available: boolean;
  bookedBy: string | null;
}

export interface AvailabilityResponse {
  resourceId: string;
  date: LocalDate;
  timezone: string;
  slots: AvailabilitySlot[];
  bookedMinutes: number;
  openMinutes: number;
}

export interface WeekAvailabilityResponse {
  /** A Monday. */
  weekStart: LocalDate;
  /** Monday to Sunday. */
  days: AvailabilityResponse[];
}

export interface MemberDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  creditBalance: number;
  phone: string | null;
  company: string | null;
  isActive: boolean;
  joinedAt: IsoDateTime;
  /** Set when the member's personal data has been erased, which cannot be undone. */
  deletedAt: IsoDateTime | null;
}

export interface MemberListItem extends MemberDto {
  bookingCount: number;
  upcomingCount: number;
  lastBookingAt: IsoDateTime | null;
}

export interface MemberListResponse {
  items: MemberListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LedgerEntryDto {
  id: string;
  amount: number;
  type: LedgerType;
  note: string | null;
  bookingId: string | null;
  createdAt: IsoDateTime;
  createdByName: string | null;
  /** The other member in a transfer: the recipient if `amount` is negative, else the sender. */
  counterpartyName: string | null;
}

export interface MemberDetail extends MemberDto {
  ledger: LedgerEntryDto[];
  recentBookings: BookingDto[];
}

export interface CreditSummary {
  balance: number;
  purchased: number;
  spent: number;
  refunded: number;
  entries: LedgerEntryDto[];
}

export interface TransferCreditsResponse {
  /** The sender's balance after the transfer. */
  balance: number;
  entry: LedgerEntryDto;
}

export interface InvoiceLineItemDto {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceFigures {
  subtotal: number;
  tax: number;
  total: number;
}

export interface InvoiceCorrectionDto {
  /** Its own reference, such as `HPW-202609-C1`. */
  number: string;
  /**
   * True if the invoice itself now shows the corrected figures. False if it was already paid: it
   * still shows the original ones, and this entry is the only place with the corrected ones.
   */
  invoiceChanged: boolean;
  original: InvoiceFigures;
  corrected: InvoiceFigures;
  /** Corrected minus original, so negative if the invoice was too high. */
  difference: InvoiceFigures;
  reason: string;
  createdAt: IsoDateTime;
}

export interface InvoiceDto {
  id: string;
  number: string;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  status: InvoiceStatus;
  subtotal: number;
  tax: number;
  total: number;
  currency: string;
  issuedAt: IsoDateTime | null;
  paidAt: IsoDateTime | null;
  /** Null unless the invoice did not add up when it was issued. */
  correction: InvoiceCorrectionDto | null;
}

export interface InvoiceDetail extends InvoiceDto {
  taxLabel: string;
  taxRate: number;
  lineItems: InvoiceLineItemDto[];
}

export interface ApiKeyDto {
  id: string;
  name: string;
  prefix: string;
  createdAt: IsoDateTime;
  lastUsedAt: IsoDateTime | null;
  revokedAt: IsoDateTime | null;
}

export interface CreatedApiKey extends ApiKeyDto {
  /** Full key. Only returned once, at creation. */
  key: string;
}

/** Error body used by the auth, resource and booking routes. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/** Error body used by the remaining routes. */
export interface LegacyErrorBody {
  statusCode: number;
  error: string;
  message: string;
}

export interface PersonalSummary {
  creditBalance: number;
  upcomingBookings: BookingDto[];
  bookingsThisMonth: number;
  creditsSpentThisMonth: number;
}

export interface ResourceUsageSummary {
  resourceId: string;
  resourceName: string;
  bookings: number;
  bookedHours: number;
}

export interface WorkspaceSummary {
  today: LocalDate;
  bookingsToday: number;
  bookedHoursToday: number;
  bookingsNext7Days: number;
  activeMembers: number;
  creditsSoldThisMonth: number;
  creditsSpentThisMonth: number;
  creditsRefundedThisMonth: number;
  /** Most-booked resources in the current week, busiest first. */
  busiestResources: ResourceUsageSummary[];
  todaysBookings: BookingDto[];
}

export interface DashboardResponse {
  personal: PersonalSummary;
  /** Only present for admins and owners. */
  workspace: WorkspaceSummary | null;
}

export type EmailStatus = 'sent' | 'failed';

export interface EmailLogDto {
  id: string;
  to: string;
  subject: string;
  status: EmailStatus;
  error: string | null;
  createdAt: IsoDateTime;
}

export interface EmailLogResponse {
  items: EmailLogDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface WeekUtilization {
  /** Opening hours in the week. */
  openMinutes: number;
  /** Booked time inside those opening hours. */
  bookedMinutes: number;
  /** Booked share of the opening hours, 0 to 100, rounded to one decimal. */
  percent: number;
}

export interface ResourceUtilization {
  id: string;
  name: string;
  isActive: boolean;
  /** In the order of `weekStarts`. */
  weeks: WeekUtilization[];
}

export interface UtilizationReport {
  timezone: string;
  /** Monday of the first week. */
  from: LocalDate;
  /** Sunday of the last week. */
  to: LocalDate;
  /** Monday of each week. */
  weekStarts: LocalDate[];
  resources: ResourceUtilization[];
}
