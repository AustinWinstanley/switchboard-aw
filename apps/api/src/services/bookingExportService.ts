import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { validationError } from '../errors';
import { UTF8_BOM, csvRow } from '../lib/csv';
import {
  addDaysToLocalDate,
  endOfLocalDay,
  formatLocal,
  isLocalDate,
  startOfLocalDay,
} from '../lib/time';
import type { AuthContext } from '../plugins/auth';

const BATCH_SIZE = 1000;
const LOCAL_TIME_FORMAT = 'yyyy-MM-dd HH:mm';

const COLUMNS = [
  'Booking ID',
  'Resource',
  'Member name',
  'Member email',
  'Start',
  'End',
  'Attendees',
  'Status',
  'Credits',
];

const exportFields = {
  id: true,
  startTime: true,
  endTime: true,
  attendeeCount: true,
  status: true,
  creditCost: true,
  resource: { select: { name: true } },
  member: { select: { name: true, email: true } },
} satisfies Prisma.BookingSelect;

type ExportedBooking = Prisma.BookingGetPayload<{ select: typeof exportFields }>;

/** Workspace-local calendar dates, both inclusive. */
export interface ExportRange {
  from: string;
  to: string;
}

export function parseExportRange(query: { from?: unknown; to?: unknown }): ExportRange {
  const { from, to } = query;
  if (!isLocalDate(from)) throw validationError('from must be a date formatted as YYYY-MM-DD');
  // The range ends at the next midnight, so the day after has to be a valid date as well.
  if (!isLocalDate(to) || !isLocalDate(addDaysToLocalDate(to, 1))) {
    throw validationError('to must be a date formatted as YYYY-MM-DD');
  }
  if (from > to) throw validationError('from must be on or before to');
  return { from, to };
}

/**
 * The CSV of every booking in the actor's workspace that starts in the range, oldest first.
 * Bookings are read in batches, so a long range is never held in memory. The first batch is
 * read before this resolves, so a failure there can still become an error response.
 */
export async function exportBookingsCsv(
  actor: AuthContext,
  { from, to }: ExportRange,
): Promise<AsyncIterable<string>> {
  const { timezone } = await prisma.tenant.findUniqueOrThrow({
    where: { id: actor.tenantId },
    select: { timezone: true },
  });
  const start = startOfLocalDay(from, timezone);
  const end = endOfLocalDay(to, timezone);
  const firstBatch = await readBatch(actor.tenantId, start, end);

  async function* chunks() {
    yield UTF8_BOM + csvRow(COLUMNS);
    let batch = firstBatch;
    while (batch.length > 0) {
      yield batch.map((booking) => toRow(booking, timezone)).join('');
      if (batch.length < BATCH_SIZE) return;
      batch = await readBatch(actor.tenantId, start, end, batch[batch.length - 1]);
    }
  }
  return chunks();
}

function readBatch(
  tenantId: string,
  start: Date,
  end: Date,
  after?: ExportedBooking,
): Promise<ExportedBooking[]> {
  return prisma.booking.findMany({
    where: {
      tenantId,
      startTime: { gte: after?.startTime ?? start, lt: end },
      ...(after && {
        OR: [{ startTime: { gt: after.startTime } }, { id: { gt: after.id } }],
      }),
    },
    select: exportFields,
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    take: BATCH_SIZE,
  });
}

function toRow(booking: ExportedBooking, timezone: string): string {
  return csvRow([
    booking.id,
    booking.resource.name,
    booking.member.name,
    booking.member.email,
    formatLocal(booking.startTime, timezone, LOCAL_TIME_FORMAT),
    formatLocal(booking.endTime, timezone, LOCAL_TIME_FORMAT),
    booking.attendeeCount,
    booking.status,
    booking.creditCost,
  ]);
}
