import { useQuery } from '@tanstack/react-query';
import type { UtilizationReport } from '@switchboard/shared';
import { api } from './client';
import { queryKeys, type UtilizationParams } from './queryKeys';

/** Without dates, the server reports on the last 8 full weeks. */
export function useUtilization({ from, to }: UtilizationParams) {
  return useQuery({
    queryKey: queryKeys.utilization({ from, to }),
    queryFn: () => api.get<UtilizationReport>('/admin/utilization', { from, to }),
  });
}
