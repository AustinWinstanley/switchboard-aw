import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateMemberInput,
  GrantCreditsInput,
  LedgerEntryDto,
  MemberDetail,
  MemberDto,
  MemberListResponse,
  UpdateMemberInput,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys, type MemberListParams } from './queryKeys';

interface GrantCreditsResponse {
  member: MemberDto;
  entry: LedgerEntryDto;
}

export function useMembers(params: MemberListParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.members.list(params),
    queryFn: () => api.get<MemberListResponse>('/members', { ...params }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMember(id: string | null) {
  return useQuery({
    queryKey: queryKeys.members.detail(id ?? ''),
    queryFn: () => api.get<MemberDetail>(`/members/${id}`),
    enabled: id !== null,
  });
}

export function useCreateMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMemberInput) => api.post<MemberDto>('/members', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
  });
}

export function useUpdateMember(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMemberInput) => api.patch<MemberDto>(`/members/${id}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.members.all });
      // Admins can edit their own record from the members page.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useDeleteMember(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(`/members/${id}`),
    onSuccess: () => {
      // The name can be on any page that has been loaded, so refresh everything.
      void queryClient.invalidateQueries();
    },
  });
}

export function useGrantCredits(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: GrantCreditsInput) =>
      api.post<GrantCreditsResponse>(`/members/${id}/credits`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.members.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.credits });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}
