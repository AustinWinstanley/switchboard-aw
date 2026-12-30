import clsx from 'clsx';
import { useMemo, useState, type CSSProperties } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  RESOURCE_TYPE_LABELS,
  type CalendarBooking,
  type CalendarDay,
  type VisibleCalendarBooking,
} from '@switchboard/shared';
import { useResourceCalendar } from '../../api/resources';
import { useSession } from '../../auth/AuthContext';
import { QueryError } from '../../components/Alert';
import { Button, buttonClasses } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { PageLoader } from '../../components/Spinner';
import {
  formatClock,
  formatDateRange,
  formatLocalDate,
  formatOpenHours,
  formatTimeRange,
  isLocalDate,
  minutesOfDay,
  mondayOf,
  shiftDate,
  timezoneAbbreviation,
  todayIn,
} from '../../lib/dates';
import { BookingDetailModal } from './BookingDetailModal';

const HOUR_HEIGHT = 48;
const MIN_BLOCK_HEIGHT = 20;

interface PlacedBooking {
  booking: CalendarBooking;
  startMinutes: number;
  endMinutes: number;
}

// Blocks are placed by their tenant-local time of day, in whichever day
// column the API listed them under.
function placeBookings(day: CalendarDay, timezone: string): PlacedBooking[] {
  return day.bookings.map((booking) => {
    const startMinutes = minutesOfDay(booking.startTime, timezone);
    const endOfBooking = minutesOfDay(booking.endTime, timezone);
    // An end at or before the start means the booking runs up to midnight.
    const endMinutes = endOfBooking > startMinutes ? endOfBooking : 24 * 60;
    return { booking, startMinutes, endMinutes };
  });
}

export function ResourceCalendarPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { tenant, isAdmin } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selected, setSelected] = useState<VisibleCalendarBooking | null>(null);

  const timezone = tenant.timezone;
  const today = todayIn(timezone);
  const weekParam = searchParams.get('week');
  const weekStart = mondayOf(isLocalDate(weekParam) ? weekParam : today);
  const currentWeek = mondayOf(today);

  const calendar = useResourceCalendar(id, weekStart);
  const data = calendar.data;

  const columns = useMemo(
    () =>
      (data?.days ?? []).map((day) => ({ date: day.date, placed: placeBookings(day, timezone) })),
    [data, timezone],
  );

  // Show the resource's open hours, widened if a booking sits outside them.
  const [firstHour, lastHour] = useMemo(() => {
    let first = data?.resource.availableFrom ?? 8;
    let last = data?.resource.availableUntil ?? 18;
    for (const column of columns) {
      for (const item of column.placed) {
        first = Math.min(first, Math.floor(item.startMinutes / 60));
        last = Math.max(last, Math.ceil(item.endMinutes / 60));
      }
    }
    return [first, last];
  }, [data, columns]);

  if (calendar.isPending) {
    return <PageLoader label="Loading calendar" />;
  }

  if (calendar.isError || !data) {
    return <QueryError error={calendar.error} onRetry={() => void calendar.refetch()} />;
  }

  const { resource } = data;
  const hours = Array.from({ length: lastHour - firstHour }, (_, index) => firstHour + index);
  const gridHeight = hours.length * HOUR_HEIGHT;

  function goToWeek(start: string) {
    setSearchParams({ week: start });
  }

  function newBookingUrl(date: string) {
    return `/bookings/new?resourceId=${resource.id}&date=${date}`;
  }

  const defaultBookingDate = weekStart === currentWeek ? today : weekStart;

  return (
    <>
      <Link to="/resources" className="no-print text-sm text-brand-700 hover:underline">
        ← All resources
      </Link>
      <div className="mt-2">
        <PageHeader
          title={resource.name}
          description={[
            RESOURCE_TYPE_LABELS[resource.type],
            resource.floor,
            `Fits ${resource.capacity}`,
            formatOpenHours(resource.availableFrom, resource.availableUntil),
          ]
            .filter(Boolean)
            .join(' · ')}
          actions={
            resource.isActive && (
              <Link to={newBookingUrl(defaultBookingDate)} className={buttonClasses('primary')}>
                New booking
              </Link>
            )
          }
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" onClick={() => goToWeek(shiftDate(weekStart, -7))}>
            Previous week
          </Button>
          <Button variant="secondary" size="sm" onClick={() => goToWeek(currentWeek)}>
            This week
          </Button>
          <Button variant="secondary" size="sm" onClick={() => goToWeek(shiftDate(weekStart, 7))}>
            Next week
          </Button>
        </div>
        <p className="text-sm font-medium text-slate-900" aria-live="polite">
          {formatDateRange(weekStart, shiftDate(weekStart, 6))}
        </p>
        <p className="text-sm text-slate-500">Times in {timezoneAbbreviation(timezone)}</p>
      </div>

      <div
        className={clsx(
          'overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm',
          calendar.isPlaceholderData && 'opacity-60',
        )}
      >
        <div
          className="grid min-w-[860px]"
          style={{ gridTemplateColumns: '4.5rem repeat(7, minmax(0, 1fr))' }}
        >
          <div className="border-b border-slate-200 bg-slate-50" />
          {columns.map((column) => (
            <div
              key={column.date}
              className={clsx(
                'border-b border-l border-slate-200 px-2 py-2 text-center',
                column.date === today ? 'bg-brand-50' : 'bg-slate-50',
              )}
            >
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                {formatLocalDate(column.date, 'EEE')}
              </div>
              <div
                className={clsx(
                  'text-sm font-semibold',
                  column.date === today ? 'text-brand-700' : 'text-slate-900',
                )}
              >
                {formatLocalDate(column.date, 'MMM d')}
              </div>
            </div>
          ))}

          <div style={{ height: gridHeight }}>
            {hours.map((hour) => (
              <div
                key={hour}
                style={{ height: HOUR_HEIGHT }}
                className="border-b border-slate-100 pr-2 pt-1 text-right text-xs text-slate-400"
              >
                {formatClock(hour * 60)}
              </div>
            ))}
          </div>

          {columns.map((column) => (
            <div
              key={column.date}
              role="group"
              aria-label={formatLocalDate(column.date, 'EEEE, MMMM d')}
              className={clsx(
                'relative border-l border-slate-200',
                column.date === today && 'bg-brand-50/40',
              )}
              style={{ height: gridHeight }}
            >
              {hours.map((hour) => (
                <div
                  key={hour}
                  style={{ height: HOUR_HEIGHT }}
                  className="border-b border-slate-100"
                />
              ))}
              {resource.isActive && (
                <Link
                  to={newBookingUrl(column.date)}
                  aria-label={`Add booking on ${formatLocalDate(column.date)}`}
                  title="Book this day"
                  className="absolute inset-0 hover:bg-brand-50/60"
                />
              )}
              {column.placed.map(({ booking, startMinutes, endMinutes }) => (
                <BookingBlock
                  key={booking.id}
                  booking={booking}
                  timezone={timezone}
                  style={{
                    top: ((startMinutes - firstHour * 60) / 60) * HOUR_HEIGHT + 1,
                    height: Math.max(
                      ((endMinutes - startMinutes) / 60) * HOUR_HEIGHT - 2,
                      MIN_BLOCK_HEIGHT,
                    ),
                  }}
                  onOpen={setSelected}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      {selected && (
        <BookingDetailModal
          booking={selected}
          resourceName={resource.name}
          canCancel={isAdmin}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}

interface BookingBlockProps {
  booking: CalendarBooking;
  timezone: string;
  style: CSSProperties;
  onOpen: (booking: VisibleCalendarBooking) => void;
}

const BLOCK =
  'absolute inset-x-1 z-10 overflow-clip rounded border-l-4 px-1.5 py-0.5 text-left text-xs leading-tight shadow-sm';

function BookingBlock({ booking, timezone, style, onOpen }: BookingBlockProps) {
  const content = (
    <>
      <span className="block truncate font-semibold">{booking.memberName}</span>
      <span className="block truncate">
        {formatTimeRange(booking.startTime, booking.endTime, timezone)}
      </span>
      {booking.title && <span className="block truncate">{booking.title}</span>}
    </>
  );

  // Someone else's booking: there is nothing more to see, so there is nothing to open.
  if (booking.memberId === null) {
    return (
      <div style={style} className={clsx(BLOCK, 'border-slate-300 bg-slate-100 text-slate-600')}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(booking)}
      style={style}
      className={clsx(
        BLOCK,
        booking.isMine
          ? 'border-brand-600 bg-brand-100 text-brand-900 hover:bg-brand-200'
          : 'border-slate-400 bg-slate-100 text-slate-700 hover:bg-slate-200',
      )}
    >
      {content}
    </button>
  );
}
