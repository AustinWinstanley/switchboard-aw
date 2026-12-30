import type { FastifyInstance } from 'fastify';
import {
  BOOKING_STATUSES,
  createBookingSchema,
  updateBookingSchema,
  type BookingStatus,
} from '@switchboard/shared';
import { validationError } from '../errors';
import { parsePagination } from '../lib/pagination';
import { authenticate, requireRole } from '../plugins/auth';
import {
  cancelBookingAsAdmin,
  cancelOwnBooking,
  createBooking,
  getBooking,
  listBookingsForMember,
  listBookingsForTenant,
  quoteCancellation,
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
  // Prisma cannot send years before 0 to the database.
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 0) {
    throw validationError(`${name} must be an ISO 8601 date`);
  }
  return parsed;
}

function parseIdParam(name: string, value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  // A repeated query parameter arrives as an array.
  if (typeof value !== 'string') throw validationError(`${name} must be given only once`);
  return value;
}

export async function bookingRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get<{ Querystring: ListQuery }>('/bookings', async (request) => {
    const { when, status, resourceId } = request.query;
    if (when !== undefined && !WHEN_VALUES.includes(when as (typeof WHEN_VALUES)[number])) {
      throw validationError(`when must be one of ${WHEN_VALUES.join(', ')}`);
    }
    const filters: BookingListFilters = {
      when: (when as BookingListFilters['when']) ?? 'all',
      status: parseStatus(status),
      resourceId: parseIdParam('resourceId', resourceId),
    };
    return listBookingsForMember(
      request.user,
      filters,
      parsePagination(request.query as Record<string, unknown>),
    );
  });

  app.post('/bookings', async (request, reply) => {
    const input = createBookingSchema.parse(request.body);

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

  app.get<{ Params: IdParams }>('/bookings/:id/cancellation', async (request) => {
    return quoteCancellation(request.user, request.params.id);
  });

  app.post<{ Params: IdParams }>('/bookings/:id/cancel', async (request) => {
    return cancelOwnBooking(request.user, request.params.id);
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
        resourceId: parseIdParam('resourceId', query.resourceId),
        memberId: parseIdParam('memberId', query.memberId),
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
