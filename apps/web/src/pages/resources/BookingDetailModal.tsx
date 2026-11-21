import { useState, type ReactNode } from 'react';
import { formatCredits, type CalendarBooking } from '@switchboard/shared';
import { useBooking } from '../../api/bookings';
import { errorMessage, isApiError } from '../../api/client';
import { useSession } from '../../auth/AuthContext';
import { Alert } from '../../components/Alert';
import { BookingStatusBadge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Modal, ModalActions } from '../../components/Modal';
import { Spinner } from '../../components/Spinner';
import { formatDuration, formatLocalDate, formatTimeRange, localDateOf } from '../../lib/dates';
import { CancelBookingForm } from '../bookings/CancelBookingForm';

interface BookingDetailModalProps {
  // The calendar entry; shown straight away while the full booking loads.
  booking: CalendarBooking;
  resourceName: string;
  canCancel: boolean;
  onClose: () => void;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd className="col-span-2 text-slate-900">{children}</dd>
    </>
  );
}

export function BookingDetailModal({
  booking,
  resourceName,
  canCancel,
  onClose,
}: BookingDetailModalProps) {
  const { tenant } = useSession();
  const detail = useBooking(booking.id);
  const [confirming, setConfirming] = useState(false);

  const full = detail.data;
  const timezone = tenant.timezone;
  const startTime = full?.startTime ?? booking.startTime;
  const endTime = full?.endTime ?? booking.endTime;
  const status = full?.status ?? booking.status;
  const minutes = Math.round((Date.parse(endTime) - Date.parse(startTime)) / 60_000);

  return (
    <Modal title="Booking details" onClose={onClose}>
      <dl className="grid grid-cols-3 gap-x-4 gap-y-2.5 text-sm">
        <Row label="Member">{full?.memberName ?? booking.memberName}</Row>
        <Row label="Resource">{full?.resourceName ?? resourceName}</Row>
        <Row label="Date">
          {formatLocalDate(localDateOf(startTime, timezone), 'EEEE, MMMM d, yyyy')}
        </Row>
        <Row label="Time">
          {formatTimeRange(startTime, endTime, timezone)}{' '}
          <span className="text-slate-500">({formatDuration(minutes)})</span>
        </Row>
        <Row label="Attendees">{full?.attendeeCount ?? booking.attendeeCount}</Row>
        <Row label="Status">
          <BookingStatusBadge status={status} />
        </Row>
        {(full?.title ?? booking.title) && <Row label="Title">{full?.title ?? booking.title}</Row>}
        {full && (
          <>
            <Row label="Credit cost">{formatCredits(full.creditCost)}</Row>
            {full.notes && (
              <Row label="Notes">
                <span className="whitespace-pre-wrap">{full.notes}</span>
              </Row>
            )}
          </>
        )}
      </dl>

      {detail.isPending && (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-500">
          <Spinner className="h-4 w-4" /> Loading the rest of the booking…
        </p>
      )}
      {detail.isError && (
        <Alert tone="info" className="mt-4">
          {isApiError(detail.error, 403) || isApiError(detail.error, 404)
            ? 'Credit cost and notes are only shown for your own bookings.'
            : `The full booking could not be loaded. ${errorMessage(detail.error)}`}
        </Alert>
      )}

      {confirming ? (
        <div className="mt-5">
          <CancelBookingForm
            bookingId={booking.id}
            memberName={booking.memberName}
            creditCost={full?.creditCost}
            onKeep={() => setConfirming(false)}
            onCancelled={onClose}
          />
        </div>
      ) : (
        <ModalActions>
          {canCancel && status === 'confirmed' && (
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Cancel booking
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        </ModalActions>
      )}
    </Modal>
  );
}
