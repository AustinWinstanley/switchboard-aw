import { Navigate, Outlet } from 'react-router-dom';
import { hasRole, type Role } from '@switchboard/shared';
import { errorMessage } from '../api/client';
import { Button } from '../components/Button';
import { PageLoader } from '../components/Spinner';
import { NotAuthorizedPage } from '../pages/ErrorPages';
import { useAuth, useSession } from './AuthContext';

export function RequireAuth() {
  const { status, error, retry, logout } = useAuth();

  if (status === 'anonymous') {
    return <Navigate to="/login" replace />;
  }

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <PageLoader label="Loading your workspace" />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-lg font-semibold text-slate-900">We could not load your workspace</h1>
        <p className="max-w-sm text-sm text-slate-600">{errorMessage(error)}</p>
        <div className="flex gap-2">
          <Button onClick={retry}>Try again</Button>
          <Button variant="secondary" onClick={logout}>
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  return <Outlet />;
}

export function RequireRole({ role }: { role: Role }) {
  const { user } = useSession();
  if (!hasRole(user.role, role)) {
    return <NotAuthorizedPage />;
  }
  return <Outlet />;
}
