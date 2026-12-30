import clsx from 'clsx';
import { formatHours, type AvailabilityResponse } from '@switchboard/shared';
import { useWeekAvailability } from '../../api/resources';
import { QueryError } from '../../components/Alert';
import { clockTime, formatLocalDate, formatTime, mondayOf, weekDates } from '../../lib/dates';

interface WeekStripProps {
  resourceId: string;
  // Half-hour slots in the resource's day, so that loading takes up the same space as the result.
  slotCount: number;
  date: string;
  today: string;
  timezone: string;
  // The currently picked booking window as epoch milliseconds, if any.
  selection: { start: number; end: number } | null;
  onDateChange: (date: string) => void;
  onPickSlot: (time: string) => void;
}

const SLOT_GRID = 'mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6 xl:grid-cols-8';

export function WeekStrip({
  resourceId,
  slotCount,
  date,
  today,
  timezone,
  selection,
  onDateChange,
  onPickSlot,
}: WeekStripProps) {
  const weekStart = mondayOf(date);
  const days = weekDates(weekStart);
  const week = useWeekAvailability(resourceId, weekStart);
  const selectedDay = week.data?.days.find((day) => day.date === date);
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
            {resourceId !== '' && !week.isError && <DayLoad day={week.data?.days[index]} />}
          </button>
        ))}
      </div>

      <div className="mt-3 border-t border-slate-100 pt-3">
        <h3 className="text-sm font-medium text-slate-700">
          Slots on {formatLocalDate(date, 'EEEE, MMMM d')}
        </h3>
        {resourceId === '' ? (
          <p className="mt-2 text-sm text-slate-500">Choose a resource to see its free slots.</p>
        ) : week.isError ? (
          <div className="mt-2">
            <QueryError error={week.error} onRetry={() => void week.refetch()} />
          </div>
        ) : !selectedDay ? (
          <LoadingSlots count={slotCount} />
        ) : selectedDay.slots.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">This resource is closed on this day.</p>
        ) : (
          <ul className={SLOT_GRID}>
            {selectedDay.slots.map((slot) => {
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
                      'block w-full rounded border px-1 py-1 text-xs tabular-nums disabled:cursor-not-allowed',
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

function LoadingSlots({ count }: { count: number }) {
  return (
    <div role="status">
      <span className="sr-only">Loading slots…</span>
      <div aria-hidden="true" className={SLOT_GRID}>
        {Array.from({ length: count }, (_, index) => (
          <div
            key={index}
            className="animate-pulse rounded border border-transparent bg-slate-100 py-1 text-xs"
          >
            &nbsp;
          </div>
        ))}
      </div>
    </div>
  );
}

// Without a day it is still loading, and takes up the same space as it will afterwards.
function DayLoad({ day }: { day?: AvailabilityResponse }) {
  if (!day) {
    return (
      <>
        <span className="h-1.5 w-full max-w-[3.5rem] animate-pulse rounded-full bg-slate-200" />
        <span aria-hidden="true" className="invisible text-[11px] leading-tight">
          0 of 00 h booked
        </span>
      </>
    );
  }

  const { bookedMinutes, openMinutes } = day;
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
