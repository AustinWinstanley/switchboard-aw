import clsx from 'clsx';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { formatCredits } from '@switchboard/shared';
import { useAuth, useSession } from '../auth/AuthContext';
import { ROLE_LABELS } from './Badge';
import { Button } from './Button';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/overview', label: 'Overview' },
  { to: '/resources', label: 'Resources' },
  { to: '/bookings', label: 'My bookings', end: true },
  { to: '/bookings/new', label: 'New booking' },
  { to: '/members', label: 'Members', adminOnly: true },
  { to: '/admin/bookings', label: 'All bookings', adminOnly: true },
  { to: '/invoices', label: 'Invoices', adminOnly: true },
  { to: '/utilization', label: 'Utilization', adminOnly: true },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  const { logout } = useAuth();
  const { user, tenant, isAdmin } = useSession();
  const items = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);

  return (
    <div className="min-h-screen">
      <header className="no-print border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-6">
          <Link to="/resources" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-white">
              S
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-semibold text-slate-900">Switchboard</span>
              <span className="block text-xs text-slate-500">{tenant.name}</span>
            </span>
          </Link>

          <nav
            aria-label="Main"
            className="order-last flex w-full gap-1 overflow-x-auto lg:order-none lg:w-auto"
          >
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  clsx(
                    'whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-brand-50 text-brand-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-4">
            <span
              title="Your credit balance"
              className="rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-700"
            >
              {formatCredits(user.creditBalance)}
            </span>
            <div className="text-right leading-tight">
              <div className="text-sm font-medium text-slate-900">{user.name}</div>
              <div className="text-xs text-slate-500">{ROLE_LABELS[user.role]}</div>
            </div>
            <Button variant="secondary" size="sm" onClick={logout}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
