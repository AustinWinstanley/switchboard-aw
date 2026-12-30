import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CalendarResponse,
  ResourceDto,
  ResourceInput,
  ResourceListItem,
  ResourceUpdateInput,
  WeekAvailabilityResponse,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys, type ResourceListFilters } from './queryKeys';

export function useResources(filters: ResourceListFilters = {}) {
  return useQuery({
    queryKey: queryKeys.resources.list(filters),
    queryFn: () =>
      api.get<ResourceListItem[]>('/resources', {
        type: filters.type,
        includeInactive: filters.includeInactive ? true : undefined,
      }),
    placeholderData: keepPreviousData,
  });
}

export function useResourceCalendar(id: string, weekStart: string) {
  return useQuery({
    queryKey: queryKeys.resources.calendar(id, weekStart),
    queryFn: () => api.get<CalendarResponse>(`/resources/${id}/calendar`, { weekStart }),
    enabled: id !== '',
    // Keep the grid on screen while paging between weeks of the same resource.
    placeholderData: (previous) => (previous?.resource.id === id ? previous : undefined),
  });
}

export function useWeekAvailability(resourceId: string, weekStart: string) {
  return useQuery({
    queryKey: queryKeys.resources.availability(resourceId, weekStart),
    queryFn: () =>
      api.get<WeekAvailabilityResponse>(`/resources/${resourceId}/availability/week`, {
        weekStart,
      }),
    enabled: resourceId !== '',
    staleTime: 30_000,
  });
}

export function useCreateResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ResourceInput) => api.post<ResourceDto>('/resources', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.resources.all }),
  });
}

export function useUpdateResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ResourceUpdateInput }) =>
      api.patch<ResourceDto>(`/resources/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.resources.all }),
  });
}
