import clsx from 'clsx';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  formatCredits,
  updateBookingSchema,
  type BookingDto,
  type CancellationQuote,
} from '@switchboard/shared';
import {
  useCancelBooking,
  useCancellationQuote,
  useMyBookings,
  useUpdateBooking,
} from '../../api/bookings';
import { errorMessage } from '../../api/client';
import type { BookingWhen } from '../../api/queryKeys';
import { useResources } from '../../api/resources';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { BookingStatusBadge } from '../../components/Badge';
import { Button, buttonClasses } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { TextAreaField, TextField } from '../../components/FormField';
import { Modal, ModalActions } from '../../components/Modal';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';
import { PageLoader } from '../../components/Spinner';
import { Table, Td, Th } from '../../components/Table';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { formatLocalDate, formatTimeRange, localDateOf } from '../../lib/dates';
import { blankToNull, toNumber, useForm } from '../../lib/forms';

const PAGE_SIZE = 20;

const WHEN_TABS: { id: BookingWhen; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
  { id: 'all', label: 'All' },
];

export function MyBookingsPage() {
  const { tenant } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<BookingDto | null>(null);
  const [cancelling, setCancelling] = useState<BookingDto | null>(null);

  const whenParam = searchParams.get('when');
  const when: BookingWhen = whenParam === 'past' || whenParam === 'all' ? whenParam : 'upcoming';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);

  const bookings = useMyBookings({ when, page, pageSize: PAGE_SIZE });

  function goTo(nextWhen: BookingWhen, nextPage: number) {
    const params: Record<string, string> = {};
    if (nextWhen !== 'upcoming') params.when = nextWhen;
    if (nextPage > 1) params.page = String(nextPage);
    setSearchParams(params);
  }

  return (
    <>
      <PageHeader
        title="My bookings"
        actions={
          <Link to="/bookings/new" className={buttonClasses('primary')}>
            Book a resource
          </Link>
        }
      />

      <div className="mb-4">
        <Tabs label="Period" tabs={WHEN_TABS} active={when} onChange={(next) => goTo(next, 1)} />
      </div>

      {bookings.isPending ? (
        <PageLoader label="Loading bookings" />
      ) : bookings.isError ? (
        <QueryError error={bookings.error} onRetry={() => void bookings.refetch()} />
      ) : bookings.data.items.length === 0 ? (
        <EmptyState
          title={when === 'all' ? 'No bookings yet' : `No ${when} bookings`}
          description="Bookings you make, or that an admin makes for you, show up here."
        />
      ) : (
        <div className={clsx(bookings.isPlaceholderData && 'opacity-60')}>
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Date</Th>
                <Th>Time</Th>
                <Th>Resource</Th>
                <Th>Title</Th>
                <Th align="right">Attendees</Th>
                <Th align="right">Cost</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bookings.data.items.map((booking) => (
                <tr key={booking.id}>
                  <Td className="whitespace-nowrap font-medium text-slate-900">
                    {formatLocalDate(
                      localDateOf(booking.startTime, tenant.timezone),
                      'EEE, MMM d, yyyy',
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {formatTimeRange(booking.startTime, booking.endTime, tenant.timezone)}
                  </Td>
                  <Td>{booking.resourceName}</Td>
                  <Td className="max-w-[16rem] truncate">
                    {booking.title ?? <span className="text-slate-400">—</span>}
                  </Td>
                  <Td align="right">{booking.attendeeCount}</Td>
                  <Td align="right">{formatCredits(booking.creditCost)}</Td>
                  <Td>
                    <BookingStatusBadge status={booking.status} />
                  </Td>
                  <Td align="right" className="whitespace-nowrap">
                    {booking.status === 'confirmed' && (
                      <Button variant="ghost" size="sm" onClick={() => setEditing(booking)}>
                        Edit
                      </Button>
                    )}
                    {booking.status === 'confirmed' && !hasStarted(booking) && (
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
            onPageChange={(next) => goTo(when, next)}
          />
        </div>
      )}

      {editing && <EditBookingModal booking={editing} onClose={() => setEditing(null)} />}
      {cancelling && (
        <CancelBookingDialog booking={cancelling} onClose={() => setCancelling(null)} />
      )}
    </>
  );
}

function hasStarted(booking: BookingDto): boolean {
  return new Date(booking.startTime).getTime() <= Date.now();
}

function CancelBookingDialog({ booking, onClose }: { booking: BookingDto; onClose: () => void }) {
  const { tenant } = useSession();
  const toast = useToast();
  const quote = useCancellationQuote(booking.id);
  const cancelBooking = useCancelBooking();

  function handleConfirm() {
    cancelBooking.mutate(booking.id, {
      onSuccess: ({ refundedCredits }) => {
        toast.success(
          refundedCredits > 0
            ? `Booking cancelled. ${formatCredits(refundedCredits)} returned to your balance.`
            : 'Booking cancelled',
        );
        onClose();
      },
    });
  }

  const error = cancelBooking.error ?? quote.error;
  const day = formatLocalDate(localDateOf(booking.startTime, tenant.timezone), 'EEE, MMM d, yyyy');
  const time = formatTimeRange(booking.startTime, booking.endTime, tenant.timezone);
  return (
    <ConfirmDialog
      title="Cancel this booking?"
      confirmLabel="Cancel booking"
      cancelLabel="Keep booking"
      loading={cancelBooking.isPending}
      // Nobody should confirm before seeing what they get back.
      confirmDisabled={!quote.isSuccess}
      error={error ? errorMessage(error) : null}
      onConfirm={handleConfirm}
      onCancel={onClose}
    >
      <p>
        {booking.resourceName}, {day}, {time}. This cannot be undone.
      </p>
      {quote.isPending && <p className="mt-2">Checking your refund…</p>}
      {quote.isSuccess && <p className="mt-2">{describeRefund(quote.data)}</p>}
    </ConfirmDialog>
  );
}

function describeRefund({ refundCredits, creditCost, windowHours }: CancellationQuote): string {
  if (creditCost === 0) return 'This booking was free, so there is nothing to refund.';
  const cost = formatCredits(creditCost);
  if (refundCredits === creditCost) return `You will get the full ${cost} back.`;
  const late = `It starts in less than ${windowHours} hours`;
  return refundCredits === 0
    ? `${late}, so you will not get any credits back.`
    : `${late}, so you will get ${refundCredits} of the ${cost} back.`;
}

function EditBookingModal({ booking, onClose }: { booking: BookingDto; onClose: () => void }) {
  const toast = useToast();
  const updateBooking = useUpdateBooking();
  const resources = useResources();
  const resource = resources.data?.find((item) => item.id === booking.resourceId);
  const form = useForm({
    title: booking.title ?? '',
    notes: booking.notes ?? '',
    attendeeCount: String(booking.attendeeCount),
  });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = form.validate(updateBookingSchema, {
      title: blankToNull(form.values.title),
      notes: blankToNull(form.values.notes),
      attendeeCount: toNumber(form.values.attendeeCount),
    });
    if (!input) return;
    updateBooking.mutate(
      { id: booking.id, input },
      {
        onSuccess: () => {
          toast.success('Booking updated');
          onClose();
        },
      },
    );
  }

  return (
    <Modal title="Edit booking" onClose={onClose}>
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <p className="text-sm text-slate-500">
          {booking.resourceName}. To change the time, cancel this booking and book again.
        </p>
        {updateBooking.isError && <Alert>{errorMessage(updateBooking.error)}</Alert>}
        <TextField label="Title" optional data-autofocus maxLength={140} {...form.field('title')} />
        <TextAreaField label="Notes" optional maxLength={2000} {...form.field('notes')} />
        <TextField
          label="Attendees"
          type="number"
          min={1}
          hint={resource && `Capacity: ${resource.capacity}`}
          {...form.field('attendeeCount')}
        />
        <ModalActions>
          <Button variant="secondary" onClick={onClose} disabled={updateBooking.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={updateBooking.isPending}>
            Save changes
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
