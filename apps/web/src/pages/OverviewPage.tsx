import { Link } from 'react-router-dom';
import { formatCredits, formatHours, type WorkspaceSummary } from '@switchboard/shared';
import { useDashboard } from '../api/dashboard';
import { useSession } from '../auth/AuthContext';
import { QueryError } from '../components/Alert';
import { BookingStatusBadge } from '../components/Badge';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { PageLoader } from '../components/Spinner';
import { Table, Td, Th } from '../components/Table';
import { formatLocalDate, formatTimeRange, localDateOf, todayIn } from '../lib/dates';

type Stat = [label: string, figure: string | number];

function StatTiles({ stats }: { stats: Stat[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      {stats.map(([label, figure]) => (
        <div
          key={label}
          className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-sm"
        >
          <dt className="text-xs font-medium text-slate-500">{label}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{figure}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OverviewPage() {
  const { tenant } = useSession();
  const dashboard = useDashboard();
  const timezone = tenant.timezone;

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${formatLocalDate(todayIn(timezone), 'EEEE, MMMM d')} at ${tenant.name}`}
      />

      {dashboard.isPending ? (
        <PageLoader label="Loading overview" />
      ) : dashboard.isError ? (
        <QueryError error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : (
        <>
          <section aria-labelledby="overview-personal" className="space-y-4">
            <h2 id="overview-personal" className="text-lg font-semibold text-slate-900">
              Your activity
            </h2>
            <StatTiles
              stats={[
                ['Credit balance', formatCredits(dashboard.data.personal.creditBalance)],
                ['Bookings this month', dashboard.data.personal.bookingsThisMonth],
                ['Credits spent this month', dashboard.data.personal.creditsSpentThisMonth],
              ]}
            />
            <Card title="Your next bookings">
              {dashboard.data.personal.upcomingBookings.length === 0 ? (
                <p className="text-sm text-slate-500">
                  You have nothing coming up.{' '}
                  <Link to="/bookings/new" className="font-medium text-brand-700 hover:underline">
                    Book a resource
                  </Link>
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-slate-100">
                    {dashboard.data.personal.upcomingBookings.map((booking) => (
                      <li
                        key={booking.id}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5 text-sm"
                      >
                        <span className="font-medium text-slate-900">
                          {booking.resourceName}
                          {booking.title && (
                            <span className="font-normal text-slate-500"> · {booking.title}</span>
                          )}
                        </span>
                        <span className="text-slate-600">
                          {formatLocalDate(localDateOf(booking.startTime, timezone))},{' '}
                          {formatTimeRange(booking.startTime, booking.endTime, timezone)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/bookings"
                    className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline"
                  >
                    View my bookings
                  </Link>
                </>
              )}
            </Card>
          </section>

          {dashboard.data.workspace && (
            <WorkspaceOverview workspace={dashboard.data.workspace} timezone={timezone} />
          )}
        </>
      )}
    </>
  );
}

interface WorkspaceOverviewProps {
  workspace: WorkspaceSummary;
  timezone: string;
}

function WorkspaceOverview({ workspace, timezone }: WorkspaceOverviewProps) {
  // Bars are relative to the busiest resource, not to a fixed scale.
  const maxHours = Math.max(1, ...workspace.busiestResources.map((item) => item.bookedHours));

  return (
    <section aria-labelledby="overview-workspace" className="mt-10 space-y-4">
      <h2 id="overview-workspace" className="text-lg font-semibold text-slate-900">
        Workspace
      </h2>
      <StatTiles
        stats={[
          ['Bookings today', workspace.bookingsToday],
          ['Booked hours today', formatHours(workspace.bookedHoursToday)],
          ['Bookings in the next 7 days', workspace.bookingsNext7Days],
          ['Active members', workspace.activeMembers],
          ['Credits sold this month', workspace.creditsSoldThisMonth],
          ['Credits spent this month', workspace.creditsSpentThisMonth],
          ['Credits refunded this month', workspace.creditsRefundedThisMonth],
        ]}
      />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Busiest resources this week">
          {workspace.busiestResources.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing has been booked this week.</p>
          ) : (
            <ul className="space-y-3">
              {workspace.busiestResources.map((item) => (
                <li key={item.resourceId} className="text-sm">
                  <div className="flex items-baseline justify-between gap-4">
                    <Link
                      to={`/resources/${item.resourceId}/calendar`}
                      className="font-medium text-slate-900 hover:underline"
                    >
                      {item.resourceName}
                    </Link>
                    <span className="text-slate-500">
                      {item.bookings} {item.bookings === 1 ? 'booking' : 'bookings'} ·{' '}
                      {formatHours(item.bookedHours)} h
                    </span>
                  </div>
                  <div role="presentation" className="mt-1.5 h-2 rounded-full bg-slate-100">
                    <div
                      className="h-2 rounded-full bg-brand-500"
                      style={{ width: `${(item.bookedHours / maxHours) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Today" description={formatLocalDate(workspace.today, 'EEEE, MMMM d')}>
          {workspace.todaysBookings.length === 0 ? (
            <p className="text-sm text-slate-500">No bookings today.</p>
          ) : (
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Time</Th>
                  <Th>Resource</Th>
                  <Th>Member</Th>
                  <Th>Title</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.todaysBookings.map((booking) => (
                  <tr key={booking.id}>
                    <Td className="whitespace-nowrap">
                      {formatTimeRange(booking.startTime, booking.endTime, timezone)}
                    </Td>
                    <Td>{booking.resourceName}</Td>
                    <Td>{booking.memberName}</Td>
                    <Td>
                      {booking.title ?? '—'}{' '}
                      {booking.status === 'cancelled' && (
                        <BookingStatusBadge status={booking.status} />
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </section>
  );
}
