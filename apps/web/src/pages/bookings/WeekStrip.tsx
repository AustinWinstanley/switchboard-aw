import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import clsx from 'clsx';
import { formatHours, type AvailabilityResponse } from '@switchboard/shared';
import { availabilityQuery } from '../../api/resources';
import { clockTime, formatLocalDate, formatTime, mondayOf, weekDates } from '../../lib/dates';

interface WeekStripProps {
  resourceId: string;
  date: string;
  today: string;
  timezone: string;
  // The currently picked booking window as epoch milliseconds, if any.
  selection: { start: number; end: number } | null;
  onDateChange: (date: string) => void;
  onPickSlot: (time: string) => void;
}

export function WeekStrip({
  resourceId,
  date,
  today,
  timezone,
  selection,
  onDateChange,
  onPickSlot,
}: WeekStripProps) {
  const days = weekDates(mondayOf(date));
  const results = useQueries({
    queries: days.map((day) => availabilityQuery(resourceId, day)),
  });
  const selectedDay = results[days.indexOf(date)];
  const now = Date.now();

  return (
    <section aria-label="Week availability" className="rounded-md border border-slate-200 p-3">
      <div className="grid grid-cols-7 gap-1.5">
        {days.map((day, index) => (
          <button
            key={day}
            type="button"
            aria-pressed={day === date}
            disabled={day < today}
            onClick={() => onDateChange(day)}
            className={clsx(
              'flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-center transition-colors disabled:opacity-50',
              day === date
                ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                : 'border-slate-200 bg-white hover:bg-slate-50',
            )}
          >
            <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              {formatLocalDate(day, 'EEE')}
            </span>
            <span className="text-base font-semibold text-slate-900">
              {formatLocalDate(day, 'd')}
            </span>
            {resourceId !== '' && <DayLoad result={results[index]} />}
          </button>
        ))}
      </div>

      <div className="mt-3 border-t border-slate-100 pt-3">
        <h3 className="text-sm font-medium text-slate-700">
          Slots on {formatLocalDate(date, 'EEEE, MMMM d')}
        </h3>
        {resourceId === '' ? (
          <p className="mt-2 text-sm text-slate-500">Choose a resource to see its free slots.</p>
        ) : selectedDay.isPending ? (
          <p role="status" className="mt-2 text-sm text-slate-500">
            Loading slots…
          </p>
        ) : selectedDay.isError ? (
          <p className="mt-2 text-sm text-red-600">
            Availability could not be loaded for this day.
          </p>
        ) : selectedDay.data.slots.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">This resource is closed on this day.</p>
        ) : (
          <ul className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6 xl:grid-cols-8">
            {selectedDay.data.slots.map((slot) => {
              const startsAt = Date.parse(slot.start);
              const selected =
                selection !== null && startsAt >= selection.start && startsAt < selection.end;
              return (
                <li key={slot.start}>
                  <button
                    type="button"
                    disabled={!slot.available || startsAt < now}
                    aria-pressed={selected}
                    title={slot.bookedBy ? `Booked by ${slot.bookedBy}` : undefined}
                    onClick={() => onPickSlot(clockTime(slot.start, timezone))}
                    className={clsx(
                      'w-full rounded border px-1 py-1 text-xs tabular-nums disabled:cursor-not-allowed',
                      !slot.available
                        ? 'border-transparent bg-slate-200 text-slate-400 line-through'
                        : selected
                          ? 'border-brand-600 bg-brand-500 font-medium text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-brand-500 disabled:opacity-40',
                    )}
                  >
                    {formatTime(slot.start, timezone)}
                    {!slot.available && <span className="sr-only"> (booked)</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function DayLoad({ result }: { result: UseQueryResult<AvailabilityResponse> }) {
  if (result.isPending) {
    return <span className="h-1.5 w-10 animate-pulse rounded-full bg-slate-200" />;
  }
  if (result.isError) {
    return <span className="text-[11px] text-red-600">Unavailable</span>;
  }

  const { bookedMinutes, openMinutes } = result.data;
  if (openMinutes === 0) {
    return <span className="text-[11px] text-slate-400">Closed</span>;
  }
  const share = Math.min(1, bookedMinutes / openMinutes);

  return (
    <>
      <span className="h-1.5 w-full max-w-[3.5rem] overflow-clip rounded-full bg-slate-200">
        <span
          className={clsx(
            'block h-full rounded-full',
            share >= 1 ? 'bg-red-500' : share >= 0.6 ? 'bg-amber-500' : 'bg-brand-500',
          )}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </span>
      <span className="text-[11px] leading-tight text-slate-500">
        {formatHours(bookedMinutes / 60)} of {formatHours(openMinutes / 60)} h booked
      </span>
    </>
  );
}
