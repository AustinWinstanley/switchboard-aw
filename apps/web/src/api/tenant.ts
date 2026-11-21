import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApiKeyDto,
  CreateApiKeyInput,
  CreatedApiKey,
  EmailLogResponse,
  TenantSettings,
  TenantSettingsInput,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function useTenantSettings() {
  return useQuery({
    queryKey: queryKeys.tenant,
    queryFn: () => api.get<TenantSettings>('/tenant'),
    staleTime: 5 * 60_000,
  });
}

export function useUpdateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TenantSettingsInput) => api.patch<TenantSettings>('/tenant', input),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.tenant, data);
      // Name and timezone are also part of the session payload.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useApiKeys() {
  return useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: () => api.get<ApiKeyDto[]>('/tenant/api-keys'),
  });
}

export function useEmailLog(page: number, pageSize: number) {
  return useQuery({
    queryKey: queryKeys.emails(page, pageSize),
    queryFn: () => api.get<EmailLogResponse>('/tenant/emails', { page, pageSize }),
    placeholderData: keepPreviousData,
  });
}

export function useCreateApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => api.post<CreatedApiKey>('/tenant/api-keys', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys }),
  });
}

export function useRevokeApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/tenant/api-keys/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys }),
  });
}
