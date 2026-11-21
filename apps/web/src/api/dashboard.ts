import { useQuery } from '@tanstack/react-query';
import type { DashboardResponse } from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function useDashboard() {
  return useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: () => api.get<DashboardResponse>('/dashboard'),
  });
}
