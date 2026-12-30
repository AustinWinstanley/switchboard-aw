import { useState, type SubmitEvent } from 'react';
import { errorMessage } from '../../api/client';
import { useExportBookings } from '../../api/bookings';
import { useSession } from '../../auth/AuthContext';
import { Alert } from '../../components/Alert';
import { Button } from '../../components/Button';
import { TextField } from '../../components/FormField';
import { Modal, ModalActions } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { isLocalDate } from '../../lib/dates';
import type { FieldErrors } from '../../lib/forms';
import { saveFile } from '../../lib/saveFile';

// Excel only reads a CSV file as UTF-8 when it starts with a byte order mark.
const UTF8_BOM = '\uFEFF';

interface ExportBookingsModalProps {
  // The page's date filters, as a starting point. Either may be blank.
  initialFrom: string;
  initialTo: string;
  onClose: () => void;
}

export function ExportBookingsModal({ initialFrom, initialTo, onClose }: ExportBookingsModalProps) {
  const { tenant } = useSession();
  const toast = useToast();
  const exportBookings = useExportBookings();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [errors, setErrors] = useState<FieldErrors>({});

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: FieldErrors = {};
    if (!isLocalDate(from)) found.from = 'Choose the first day';
    if (!isLocalDate(to)) found.to = 'Choose the last day';
    else if (!found.from && to < from) found.to = 'Choose a date on or after the From date';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    exportBookings.mutate(
      { from, to },
      {
        onSuccess: ({ blob, name }) => {
          saveFile(new Blob([UTF8_BOM, blob], { type: blob.type }), name ?? 'bookings.csv');
          toast.success('Bookings exported');
          onClose();
        },
      },
    );
  }

  return (
    <Modal title="Export bookings" onClose={onClose}>
      <form onSubmit={handleSubmit} noValidate>
        <p className="mb-4 text-sm text-slate-600">
          Downloads a CSV file of every booking that starts between these dates, including both days
          and any cancelled bookings. Dates and times are in {tenant.timezone.replace(/_/g, ' ')}{' '}
          time.
        </p>
        {exportBookings.isError && (
          <Alert className="mb-4" title="The export could not be downloaded">
            {errorMessage(exportBookings.error)}
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="From"
            type="date"
            data-autofocus
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            error={errors.from}
          />
          <TextField
            label="To"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            error={errors.to}
          />
        </div>
        <p className="mt-4 text-sm text-slate-600">
          The Resource, Member and Status filters on the page do not apply to the export.
        </p>
        <ModalActions>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={exportBookings.isPending}>
            Download CSV
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
