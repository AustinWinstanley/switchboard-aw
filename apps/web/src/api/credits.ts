import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreditSummary,
  TransferCreditsInput,
  TransferCreditsResponse,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function useCredits() {
  return useQuery({
    queryKey: queryKeys.credits,
    queryFn: () => api.get<CreditSummary>('/credits'),
  });
}

export function useTransferCredits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TransferCreditsInput) =>
      api.post<TransferCreditsResponse>('/credits/transfer', input),
    // Also on failure: a refusal can mean our copy of the balance is out of date.
    onSettled: () => {
      for (const queryKey of [
        queryKeys.credits,
        queryKeys.me,
        queryKeys.dashboard,
        queryKeys.members.all,
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
