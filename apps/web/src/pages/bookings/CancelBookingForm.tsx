import { useState } from 'react';
import { formatCredits } from '@switchboard/shared';
import { useAdminCancelBooking } from '../../api/bookings';
import { errorMessage } from '../../api/client';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import { TextAreaField } from '../../components/FormField';
import { useToast } from '../../components/Toast';

interface CancelBookingFormProps {
  bookingId: string;
  memberName: string;
  // Not known for calendar entries until the full booking has loaded.
  creditCost?: number;
  onKeep: () => void;
  onCancelled: () => void;
}

// The admin cancel confirmation, shared by the calendar and the all-bookings list.
export function CancelBookingForm({
  bookingId,
  memberName,
  creditCost,
  onKeep,
  onCancelled,
}: CancelBookingFormProps) {
  const toast = useToast();
  const cancelBooking = useAdminCancelBooking();
  const [reason, setReason] = useState('');

  function handleCancel() {
    cancelBooking.mutate(
      { id: bookingId, reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          toast.success('Booking cancelled');
          onCancelled();
        },
      },
    );
  }

  return (
    <div className="rounded-md border border-red-200 bg-red-50 p-4">
      <p className="text-sm font-medium text-red-900">Cancel this booking?</p>
      <p className="mb-3 mt-1 text-sm text-red-800">
        {memberName} will be refunded
        {creditCost === undefined ? '' : ` ${formatCredits(creditCost)}`} in full. This cannot be
        undone.
      </p>
      <TextAreaField
        label="Reason"
        optional
        rows={2}
        maxLength={280}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      {cancelBooking.isError && <Alert className="mt-3">{errorMessage(cancelBooking.error)}</Alert>}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" onClick={onKeep} disabled={cancelBooking.isPending}>
          Keep booking
        </Button>
        <Button variant="danger" onClick={handleCancel} loading={cancelBooking.isPending}>
          Confirm cancellation
        </Button>
      </div>
    </div>
  );
}
