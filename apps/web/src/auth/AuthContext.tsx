import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  hasRole,
  type AuthUser,
  type LoginInput,
  type MeResponse,
  type TenantSummary,
} from '@switchboard/shared';
import { fetchMe, postLogin } from '../api/auth';
import { getToken, setUnauthorizedHandler, storeToken } from '../api/client';
import { queryKeys } from '../api/queryKeys';

type AuthStatus = 'anonymous' | 'loading' | 'authenticated' | 'error';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  tenant: TenantSummary | null;
  error: unknown;
  login: (input: LoginInput) => Promise<void>;
  logout: () => void;
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(() => getToken());

  const logout = useCallback(() => {
    storeToken(null);
    setToken(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: fetchMe,
    enabled: token !== null,
    staleTime: 60_000,
  });

  const login = useCallback(
    async (input: LoginInput) => {
      const response = await postLogin(input);
      storeToken(response.token);
      const session: MeResponse = { user: response.user, tenant: response.tenant };
      queryClient.setQueryData(queryKeys.me, session);
      setToken(response.token);
    },
    [queryClient],
  );

  const { data, error, refetch } = me;

  const value = useMemo<AuthContextValue>(() => {
    let status: AuthStatus = 'loading';
    if (token === null) status = 'anonymous';
    else if (data) status = 'authenticated';
    else if (error) status = 'error';

    return {
      status,
      user: token !== null && data ? data.user : null,
      tenant: token !== null && data ? data.tenant : null,
      error,
      login,
      logout,
      retry: () => void refetch(),
    };
  }, [token, data, error, login, logout, refetch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

// For anything rendered below <RequireAuth>, where a session is guaranteed.
export function useSession() {
  const { user, tenant } = useAuth();
  if (!user || !tenant) {
    throw new Error('useSession must be used inside an authenticated route');
  }
  return {
    user,
    tenant,
    isAdmin: hasRole(user.role, 'admin'),
    isOwner: user.role === 'owner',
  };
}
