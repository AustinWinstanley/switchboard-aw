import type { FastifyInstance } from 'fastify';
import {
  BOOKING_STATUSES,
  MIN_BOOKING_MINUTES,
  createBookingSchema,
  updateBookingSchema,
  type BookingStatus,
} from '@switchboard/shared';
import { validationError } from '../errors';
import { parsePagination } from '../lib/pagination';
import { authenticate, requireRole } from '../plugins/auth';
import {
  cancelBookingAsAdmin,
  createBooking,
  getBooking,
  listBookingsForMember,
  listBookingsForTenant,
  updateBooking,
  type BookingListFilters,
} from '../services/bookingService';

interface IdParams {
  id: string;
}

interface ListQuery {
  when?: string;
  status?: string;
  from?: string;
  to?: string;
  resourceId?: string;
  memberId?: string;
  page?: string;
  pageSize?: string;
}

const MAX_BOOKING_HOURS = 8;
const WHEN_VALUES = ['upcoming', 'past', 'all'] as const;

function parseStatus(value: string | undefined): BookingStatus | undefined {
  if (value === undefined || value === '') return undefined;
  if (!BOOKING_STATUSES.includes(value as BookingStatus)) {
    throw validationError(`status must be one of ${BOOKING_STATUSES.join(', ')}`);
  }
  return value as BookingStatus;
}

function parseDateParam(name: string, value: string | undefined): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw validationError(`${name} must be an ISO 8601 date`);
  }
  return parsed;
}

export async function bookingRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get<{ Querystring: ListQuery }>('/bookings', async (request) => {
    const { when, status } = request.query;
    if (when !== undefined && !WHEN_VALUES.includes(when as (typeof WHEN_VALUES)[number])) {
      throw validationError(`when must be one of ${WHEN_VALUES.join(', ')}`);
    }
    const filters: BookingListFilters = {
      when: (when as BookingListFilters['when']) ?? 'all',
      status: parseStatus(status),
    };
    return listBookingsForMember(
      request.user,
      filters,
      parsePagination(request.query as Record<string, unknown>),
    );
  });

  app.post('/bookings', async (request, reply) => {
    const input = createBookingSchema.parse(request.body);

    const start = new Date(input.startTime);
    const end = new Date(input.endTime);
    if (end <= start) {
      throw validationError('End time must be after start time');
    }
    const minutes = (end.getTime() - start.getTime()) / 60000;
    if (minutes < MIN_BOOKING_MINUTES) {
      throw validationError(`Bookings must be at least ${MIN_BOOKING_MINUTES} minutes long`);
    }
    if (minutes > MAX_BOOKING_HOURS * 60) {
      throw validationError(`Bookings cannot be longer than ${MAX_BOOKING_HOURS} hours`);
    }
    if (request.user.role === 'member' && start.getTime() <= Date.now()) {
      throw validationError('Bookings must start in the future');
    }
    if (input.attendeeCount > 100) {
      throw validationError('Attendee count cannot be more than 100');
    }

    const booking = await createBooking(request.user, input);
    return reply.code(201).send(booking);
  });

  app.get<{ Params: IdParams }>('/bookings/:id', async (request) => {
    return getBooking(request.user, request.params.id);
  });

  app.patch<{ Params: IdParams }>('/bookings/:id', async (request) => {
    const input = updateBookingSchema.parse(request.body);
    return updateBooking(request.user, request.params.id, input);
  });

  app.get<{ Querystring: ListQuery }>(
    '/admin/bookings',
    { preHandler: requireRole('admin') },
    async (request) => {
      const query = request.query;
      const filters: BookingListFilters = {
        status: parseStatus(query.status),
        from: parseDateParam('from', query.from),
        to: parseDateParam('to', query.to),
        resourceId: query.resourceId || undefined,
        memberId: query.memberId || undefined,
      };
      if (filters.from && filters.to && filters.from >= filters.to) {
        throw validationError('from must be before to');
      }
      return listBookingsForTenant(
        request.user,
        filters,
        parsePagination(query as Record<string, unknown>),
      );
    },
  );

  app.post<{ Params: IdParams; Body: { reason?: string } | undefined }>(
    '/admin/bookings/:id/cancel',
    { preHandler: requireRole('admin') },
    async (request) => {
      const reason = typeof request.body?.reason === 'string' ? request.body.reason : null;
      if (reason && reason.length > 500) {
        throw validationError('Reason cannot be longer than 500 characters');
      }
      return cancelBookingAsAdmin(request.user, request.params.id, reason);
    },
  );
}
