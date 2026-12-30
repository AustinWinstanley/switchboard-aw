import type { BookingStatus, MemberSortField, ResourceType, SortOrder } from '@switchboard/shared';

export interface ResourceListFilters {
  type?: ResourceType;
  includeInactive?: boolean;
}

export type BookingWhen = 'upcoming' | 'past' | 'all';

export interface MyBookingsParams {
  when: BookingWhen;
  page: number;
  pageSize: number;
}

export interface AdminBookingsParams {
  // ISO instants, compared against the booking start.
  from?: string;
  to?: string;
  resourceId?: string;
  memberId?: string;
  status?: BookingStatus;
  page: number;
  pageSize: number;
}

export interface MemberListParams {
  search?: string;
  activeOnly?: boolean;
  sort?: MemberSortField;
  order?: SortOrder;
  page?: number;
  pageSize?: number;
}

export interface UtilizationParams {
  // Workspace-local dates, both or neither.
  from?: string;
  to?: string;
}

export const queryKeys = {
  me: ['auth', 'me'] as const,
  dashboard: ['dashboard'] as const,
  tenant: ['tenant', 'settings'] as const,
  apiKeys: ['tenant', 'api-keys'] as const,
  emails: (page: number, pageSize: number) => ['tenant', 'emails', page, pageSize] as const,
  credits: ['credits'] as const,
  resources: {
    all: ['resources'] as const,
    list: (filters: ResourceListFilters) => ['resources', 'list', filters] as const,
    calendar: (id: string, weekStart: string) => ['resources', 'calendar', id, weekStart] as const,
    availability: (id: string, weekStart: string) =>
      ['resources', 'availability', id, weekStart] as const,
  },
  bookings: {
    all: ['bookings'] as const,
    mine: (params: MyBookingsParams) => ['bookings', 'mine', params] as const,
    admin: (params: AdminBookingsParams) => ['bookings', 'admin', params] as const,
    detail: (id: string) => ['bookings', 'detail', id] as const,
  },
  // Not under `bookings`: refreshing it after a cancellation would only fail.
  cancellationQuote: (bookingId: string) => ['cancellation-quote', bookingId] as const,
  utilization: (params: UtilizationParams) => ['utilization', params] as const,
  members: {
    all: ['members'] as const,
    list: (params: MemberListParams) => ['members', 'list', params] as const,
    detail: (id: string) => ['members', 'detail', id] as const,
  },
  invoices: {
    all: ['invoices'] as const,
    list: ['invoices', 'list'] as const,
    detail: (id: string) => ['invoices', 'detail', id] as const,
  },
};
