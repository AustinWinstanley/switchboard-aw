import clsx from 'clsx';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BOOKING_STATUSES, type BookingDto, type BookingSource } from '@switchboard/shared';
import { useAdminBookings } from '../../api/bookings';
import { useMembers } from '../../api/members';
import { useResources } from '../../api/resources';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { BookingStatusBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { SelectField, TextField } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import {
  formatDateTime,
  formatTime,
  isLocalDate,
  shiftDate,
  timezoneAbbreviation,
  zonedToUtc,
} from '../../lib/dates';
import { CancelBookingForm } from './CancelBookingForm';
import { ExportBookingsModal } from './ExportBookingsModal';

const PAGE_SIZE = 25;

const SOURCE_LABELS: Record<BookingSource, string> = {
  web: 'Web',
  api: 'API',
  admin: 'Admin',
};

const STATUS_OPTIONS = [
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
];

type FilterKey = 'from' | 'to' | 'resourceId' | 'memberId' | 'status';

export function AllBookingsPage() {
  const { tenant } = useSession();
  const timezone = tenant.timezone;
  const [searchParams, setSearchParams] = useSearchParams();
  const [cancelling, setCancelling] = useState<BookingDto | null>(null);
  const [exporting, setExporting] = useState(false);

  const fromParam = searchParams.get('from');
  const toParam = searchParams.get('to');
  const from = isLocalDate(fromParam) ? fromParam : '';
  const to = isLocalDate(toParam) ? toParam : '';
  const resourceId = searchParams.get('resourceId') ?? '';
  const memberId = searchParams.get('memberId') ?? '';
  const status = BOOKING_STATUSES.find((item) => item === searchParams.get('status'));
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const emptyRange = from !== '' && to !== '' && to < from;

  const resources = useResources({ includeInactive: true });
  const members = useMembers();
  const bookings = useAdminBookings(
    {
      // Whole tenant-local days: midnight starting From up to midnight ending To.
      from: from ? zonedToUtc(from, '00:00', timezone).toISOString() : undefined,
      to: to ? zonedToUtc(shiftDate(to, 1), '00:00', timezone).toISOString() : undefined,
      resourceId: resourceId || undefined,
      memberId: memberId || undefined,
      status,
      page,
      pageSize: PAGE_SIZE,
    },
    !emptyRange,
  );

  function setFilter(key: FilterKey, next: string) {
    const params = new URLSearchParams(searchParams);
    if (next) params.set(key, next);
    else params.delete(key);
    params.delete('page');
    setSearchParams(params);
  }

  function goToPage(next: number) {
    const params = new URLSearchParams(searchParams);
    if (next > 1) params.set('page', String(next));
    else params.delete('page');
    setSearchParams(params);
  }

  const resourceOptions = (resources.data ?? []).map((resource) => ({
    value: resource.id,
    label: resource.isActive ? resource.name : `${resource.name} (inactive)`,
  }));
  const memberOptions = (members.data ?? []).map((member) => ({
    value: member.id,
    label: member.name,
  }));

  return (
    <>
      <PageHeader
        title="All bookings"
        description={`Every booking in ${tenant.name}, newest first. Times are in ${timezoneAbbreviation(timezone)}.`}
        actions={
          <Button variant="secondary" onClick={() => setExporting(true)}>
            Export CSV
          </Button>
        }
      />

      <div className="mb-4 grid items-end gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3 lg:grid-cols-6">
        <TextField
          label="From"
          type="date"
          max={to || undefined}
          value={from}
          onChange={(event) => setFilter('from', event.target.value)}
        />
        <TextField
          label="To"
          type="date"
          min={from || undefined}
          value={to}
          onChange={(event) => setFilter('to', event.target.value)}
        />
        <SelectField
          label="Resource"
          options={resourceOptions}
          emptyLabel="All resources"
          value={resourceId}
          onChange={(event) => setFilter('resourceId', event.target.value)}
        />
        <SelectField
          label="Member"
          options={memberOptions}
          emptyLabel="All members"
          value={memberId}
          onChange={(event) => setFilter('memberId', event.target.value)}
        />
        <SelectField
          label="Status"
          options={STATUS_OPTIONS}
          emptyLabel="Any"
          value={status ?? ''}
          onChange={(event) => setFilter('status', event.target.value)}
        />
        <Button variant="secondary" onClick={() => setSearchParams({})}>
          Clear filters
        </Button>
      </div>

      {emptyRange ? (
        <Alert tone="warning">The To date is before the From date, so no bookings can match.</Alert>
      ) : bookings.isPending ? (
        <PageLoader label="Loading bookings" />
      ) : bookings.isError ? (
        <QueryError error={bookings.error} onRetry={() => void bookings.refetch()} />
      ) : bookings.data.items.length === 0 ? (
        <EmptyState
          title="No bookings match these filters"
          description="Widen the date range or clear the filters to see more."
        />
      ) : (
        <div className={clsx(bookings.isPlaceholderData && 'opacity-60')}>
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Start</Th>
                <Th>Resource</Th>
                <Th>Member</Th>
                <Th align="right">Attendees</Th>
                <Th align="right">Credits</Th>
                <Th>Source</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bookings.data.items.map((booking) => (
                <tr key={booking.id}>
                  <Td className="whitespace-nowrap font-medium text-slate-900">
                    {formatDateTime(booking.startTime, timezone)}
                  </Td>
                  <Td>{booking.resourceName}</Td>
                  <Td>{booking.memberName}</Td>
                  <Td align="right">{booking.attendeeCount}</Td>
                  <Td align="right">{booking.creditCost}</Td>
                  <Td>{SOURCE_LABELS[booking.source]}</Td>
                  <Td>
                    <BookingStatusBadge status={booking.status} />
                  </Td>
                  <Td align="right">
                    {booking.status === 'confirmed' && (
                      <Button variant="ghost" size="sm" onClick={() => setCancelling(booking)}>
                        Cancel
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={bookings.data.page}
            pageSize={bookings.data.pageSize}
            total={bookings.data.total}
            onPageChange={goToPage}
          />
        </div>
      )}

      {exporting && (
        <ExportBookingsModal
          initialFrom={from}
          initialTo={to}
          onClose={() => setExporting(false)}
        />
      )}

      {cancelling && (
        <Modal title="Cancel booking" onClose={() => setCancelling(null)}>
          <p className="mb-4 text-sm text-slate-600">
            {cancelling.resourceName} · {formatDateTime(cancelling.startTime, timezone)} –{' '}
            {formatTime(cancelling.endTime, timezone)}
          </p>
          {/* The list refetches on its own once the cancel mutation settles. */}
          <CancelBookingForm
            bookingId={cancelling.id}
            memberName={cancelling.memberName}
            creditCost={cancelling.creditCost}
            onKeep={() => setCancelling(null)}
            onCancelled={() => setCancelling(null)}
          />
        </Modal>
      )}
    </>
  );
}
