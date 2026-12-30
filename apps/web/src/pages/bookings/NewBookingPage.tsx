import { useMemo, useState, type SubmitEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  DEFAULT_MAX_BOOKING_HOURS,
  SLOT_MINUTES,
  creditsForBooking,
  formatCredits,
} from '@switchboard/shared';
import { useCreateBooking } from '../../api/bookings';
import { errorMessage, isApiError } from '../../api/client';
import { useMember } from '../../api/members';
import { useResources } from '../../api/resources';
import { useTenantSettings } from '../../api/tenant';
import { useSession } from '../../auth/AuthContext';
import { Alert, QueryError } from '../../components/Alert';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import {
  SelectField,
  TextAreaField,
  TextField,
  type SelectOption,
} from '../../components/FormField';
import { MemberPicker } from '../../components/MemberPicker';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import { useToast } from '../../components/Toast';
import {
  clockToMinutes,
  formatClock,
  formatDuration,
  formatLocalDate,
  formatOpenHours,
  isLocalDate,
  timeOptions,
  timezoneAbbreviation,
  todayIn,
  zonedToUtc,
} from '../../lib/dates';
import { blankToNull, toNumber, useForm, type FieldErrors } from '../../lib/forms';
import { WeekStrip } from './WeekStrip';

function durationOptions(maxHours: number): SelectOption[] {
  const options: SelectOption[] = [];
  for (let minutes = SLOT_MINUTES; minutes <= maxHours * 60; minutes += SLOT_MINUTES) {
    options.push({ value: String(minutes), label: formatDuration(minutes) });
  }
  return options;
}

export function NewBookingPage() {
  const { user, tenant, isAdmin } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const timezone = tenant.timezone;
  const today = todayIn(timezone);

  const [resourceId, setResourceId] = useState(() => searchParams.get('resourceId') ?? '');
  const [date, setDate] = useState(() => {
    const requested = searchParams.get('date');
    return isLocalDate(requested) && requested >= today ? requested : today;
  });
  const [pickedStart, setPickedStart] = useState('');
  const [duration, setDuration] = useState(60);
  const form = useForm({ attendeeCount: '1', title: '', notes: '', memberId: '' });
  const { attendeeCount, title, notes, memberId } = form.values;

  const resources = useResources();
  const settings = useTenantSettings();
  const bookedFor = useMember(memberId || null);
  const createBooking = useCreateBooking();

  const resource = resources.data?.find((item) => item.id === resourceId && item.isActive) ?? null;
  const maxHours = settings.data?.maxBookingHours ?? DEFAULT_MAX_BOOKING_HOURS;

  const startOptions = useMemo(
    () => (resource ? timeOptions(resource.availableFrom, resource.availableUntil) : []),
    [resource],
  );
  const lengthOptions = useMemo(() => durationOptions(maxHours), [maxHours]);

  // A start picked for one resource may fall outside the next one's hours.
  const startTime = startOptions.some((option) => option.value === pickedStart) ? pickedStart : '';

  const selection = useMemo(() => {
    if (!startTime) return null;
    const start = zonedToUtc(date, startTime, timezone).getTime();
    return { start, end: start + duration * 60_000 };
  }, [date, startTime, duration, timezone]);

  // Null until the chosen member has loaded: never show the admin's own balance as theirs.
  const balance = memberId ? (bookedFor.data?.creditBalance ?? null) : user.creditBalance;
  const bookedForName = memberId ? (bookedFor.data?.name ?? 'Member') : null;
  const cost = resource ? creditsForBooking(resource.hourlyCreditCost, duration) : null;

  function validate(): FieldErrors {
    const found: FieldErrors = {};
    if (!resource) found.resourceId = 'Choose a resource';
    if (date < today) found.date = 'Choose today or a later date';

    if (!selection) {
      found.startTime = 'Choose a start time';
    } else if (selection.start < Date.now()) {
      found.startTime = 'This start time has already passed';
    } else if (resource) {
      const closesAt = resource.availableUntil * 60;
      if (clockToMinutes(startTime) + duration > closesAt) {
        found.duration = `${resource.name} closes at ${formatClock(closesAt)}`;
      }
    }

    const count = toNumber(attendeeCount);
    if (!Number.isInteger(count) || count < 1) {
      found.attendeeCount = 'Enter at least 1 attendee';
    } else if (resource && count > resource.capacity) {
      found.attendeeCount = `${resource.name} has a capacity of ${resource.capacity}`;
    }
    return found;
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate();
    form.setErrors(found);
    if (Object.keys(found).length > 0 || !resource || !selection) return;

    createBooking.mutate(
      {
        resourceId: resource.id,
        startTime: new Date(selection.start).toISOString(),
        endTime: new Date(selection.end).toISOString(),
        attendeeCount: Number(attendeeCount),
        title: blankToNull(title),
        notes: blankToNull(notes),
        ...(memberId ? { memberId } : {}),
      },
      {
        onSuccess: () => {
          toast.success('Booking confirmed');
          navigate('/bookings');
        },
      },
    );
  }

  if (resources.isPending) {
    return <PageLoader label="Loading resources" />;
  }
  if (resources.isError) {
    return <QueryError error={resources.error} onRetry={() => void resources.refetch()} />;
  }

  const resourceOptions = resources.data
    .filter((item) => item.isActive)
    .map((item) => ({ value: item.id, label: item.name }));

  return (
    <>
      <PageHeader
        title="New booking"
        description={`Times are in ${timezone.replace(/_/g, ' ')} (${timezoneAbbreviation(timezone)}).`}
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            {createBooking.isError && <SubmitError error={createBooking.error} />}

            {isAdmin && (
              <MemberPicker
                label="Book for member"
                emptyLabel={`Myself (${user.name})`}
                hint="Credits are charged to the member you book for."
                activeOnly
                value={memberId}
                onChange={(id) =>
                  form.field('memberId').onChange({ target: { value: id === user.id ? '' : id } })
                }
              />
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Resource"
                options={resourceOptions}
                emptyLabel="Select a resource"
                value={resource ? resourceId : ''}
                onChange={(event) => setResourceId(event.target.value)}
                error={form.errors.resourceId}
                hint={resource && formatOpenHours(resource.availableFrom, resource.availableUntil)}
              />
              <TextField
                label="Date"
                type="date"
                min={today}
                value={date}
                onChange={(event) => {
                  // Clearing the field would leave nothing to show a week for.
                  if (isLocalDate(event.target.value)) setDate(event.target.value);
                }}
                error={form.errors.date}
              />
            </div>

            <WeekStrip
              resourceId={resource ? resourceId : ''}
              slotCount={startOptions.length}
              date={date}
              today={today}
              timezone={timezone}
              selection={selection}
              onDateChange={setDate}
              onPickSlot={setPickedStart}
            />

            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                label="Start time"
                options={startOptions}
                emptyLabel={resource ? 'Select a time' : 'Select a resource first'}
                disabled={!resource}
                value={startTime}
                onChange={(event) => setPickedStart(event.target.value)}
                error={form.errors.startTime}
              />
              <SelectField
                label="Duration"
                options={lengthOptions}
                value={String(duration)}
                onChange={(event) => setDuration(Number(event.target.value))}
                error={form.errors.duration}
              />
              <TextField
                label="Attendees"
                type="number"
                min={1}
                hint={resource && `Capacity: ${resource.capacity}`}
                {...form.field('attendeeCount')}
              />
            </div>

            <TextField label="Title" optional maxLength={140} {...form.field('title')} />
            <TextAreaField label="Notes" optional maxLength={2000} {...form.field('notes')} />

            <div className="flex justify-end border-t border-slate-200 pt-4">
              <Button type="submit" loading={createBooking.isPending}>
                Confirm booking
              </Button>
            </div>
          </form>
        </Card>

        <Card title="Summary">
          <dl className="space-y-3 text-sm">
            <SummaryRow
              label="When"
              text={
                startTime
                  ? `${formatLocalDate(date)}, ${formatClock(clockToMinutes(startTime))} – ${formatClock(clockToMinutes(startTime) + duration)}`
                  : formatLocalDate(date)
              }
            />
            <SummaryRow label="Credit cost" text={cost === null ? '—' : formatCredits(cost)} />
            <SummaryRow
              label={bookedForName ? `${bookedForName}'s balance` : 'Your balance'}
              text={balance === null ? '—' : formatCredits(balance)}
            />
          </dl>

          {cost !== null && balance !== null && cost > balance && (
            <Alert tone="warning" title="Not enough credits" className="mt-4">
              This booking costs {formatCredits(cost)} but{' '}
              {bookedForName ? `${bookedForName} has` : 'you have'} only {formatCredits(balance)}.
            </Alert>
          )}
        </Card>
      </div>
    </>
  );
}

function SummaryRow({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900">{text}</dd>
    </div>
  );
}

function SubmitError({ error }: { error: unknown }) {
  if (isApiError(error, 409)) {
    return (
      <Alert title="That time is no longer available">
        {error.message} The slots below have been refreshed, so pick another time.
      </Alert>
    );
  }
  if (isApiError(error, 402)) {
    return <Alert title="Not enough credits for this booking">{error.message}</Alert>;
  }
  return <Alert title="The booking could not be created">{errorMessage(error)}</Alert>;
}
