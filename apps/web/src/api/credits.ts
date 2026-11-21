import { useQuery } from '@tanstack/react-query';
import type { CreditSummary } from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function useCredits() {
  return useQuery({
    queryKey: queryKeys.credits,
    queryFn: () => api.get<CreditSummary>('/credits'),
  });
}
