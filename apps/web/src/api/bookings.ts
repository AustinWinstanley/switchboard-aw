import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  BookingDto,
  BookingListResponse,
  CancelBookingResponse,
  CancellationQuote,
  CreateBookingInput,
  UpdateBookingInput,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys, type AdminBookingsParams, type MyBookingsParams } from './queryKeys';

// A booking change moves credits and shows up on calendars, availability,
// resource counters, member totals and the overview, so all of those go stale together.
function refreshBookingData(queryClient: QueryClient) {
  const stale = [
    queryKeys.bookings.all,
    queryKeys.resources.all,
    queryKeys.members.all,
    queryKeys.credits,
    queryKeys.dashboard,
    queryKeys.me,
  ];
  for (const queryKey of stale) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

export function useMyBookings(params: MyBookingsParams) {
  return useQuery({
    queryKey: queryKeys.bookings.mine(params),
    queryFn: () => api.get<BookingListResponse>('/bookings', { ...params }),
    placeholderData: keepPreviousData,
  });
}

export function useAdminBookings(params: AdminBookingsParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.bookings.admin(params),
    queryFn: () => api.get<BookingListResponse>('/admin/bookings', { ...params }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useBooking(id: string | null) {
  return useQuery({
    queryKey: queryKeys.bookings.detail(id ?? ''),
    queryFn: () => api.get<BookingDto>(`/bookings/${id}`),
    enabled: id !== null,
  });
}

export function useCreateBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBookingInput) => api.post<BookingDto>('/bookings', input),
    // Also on failure: a conflict or a credit shortfall means our copy is out of date.
    onSettled: () => refreshBookingData(queryClient),
  });
}

export function useUpdateBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBookingInput }) =>
      api.patch<BookingDto>(`/bookings/${id}`, input),
    onSuccess: (booking) => {
      queryClient.setQueryData(queryKeys.bookings.detail(booking.id), booking);
      refreshBookingData(queryClient);
    },
  });
}

export function useCancellationQuote(bookingId: string) {
  return useQuery({
    queryKey: queryKeys.cancellationQuote(bookingId),
    queryFn: () => api.get<CancellationQuote>(`/bookings/${bookingId}/cancellation`),
    // The refund depends on the time, so never show an earlier answer.
    gcTime: 0,
  });
}

export function useCancelBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<CancelBookingResponse>(`/bookings/${id}/cancel`),
    // Also on failure: it may have started, or an admin may have cancelled it first.
    onSettled: () => refreshBookingData(queryClient),
  });
}

export function useAdminCancelBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api.post<BookingDto>(`/admin/bookings/${id}/cancel`, reason ? { reason } : {}),
    onSuccess: (booking) => {
      queryClient.setQueryData(queryKeys.bookings.detail(booking.id), booking);
      refreshBookingData(queryClient);
    },
  });
}

// `from` and `to` are workspace-local dates, both inclusive.
export function useExportBookings() {
  return useMutation({
    mutationFn: (range: { from: string; to: string }) =>
      api.download('/admin/bookings/export', range),
  });
}
