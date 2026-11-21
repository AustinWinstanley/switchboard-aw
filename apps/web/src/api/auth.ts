import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ChangePasswordInput,
  LoginInput,
  LoginResponse,
  MeResponse,
  UpdateProfileInput,
} from '@switchboard/shared';
import { api } from './client';
import { queryKeys } from './queryKeys';

export function fetchMe(): Promise<MeResponse> {
  return api.get<MeResponse>('/auth/me');
}

export function postLogin(input: LoginInput): Promise<LoginResponse> {
  return api.post<LoginResponse>('/auth/login', input, { keepSessionOn401: true });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) => api.patch<MeResponse>('/auth/me', input),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.me, data);
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: ChangePasswordInput) => api.post<void>('/auth/change-password', input),
  });
}
