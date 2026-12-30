import type { FastifyInstance, FastifyReply } from 'fastify';
import { RESOURCE_TYPES, type ResourceType } from '@switchboard/shared';
import { AppError, statusText } from '../errors';
import { prisma } from '../db';
import { authenticateApiKey, recordApiKeyUsage } from '../plugins/apiKey';
import { enforceApiKeyRateLimit } from '../plugins/apiKeyRateLimit';
import { createBookingFromApi, type PublicBookingInput } from '../services/bookingService';

function fail(reply: FastifyReply, statusCode: number, message: string) {
  return reply.code(statusCode).send({ statusCode, error: statusText(statusCode), message });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function publicApiRoutes(app: FastifyInstance): Promise<void> {
  // Before the body is read, so malformed bodies count and rejected requests are not parsed.
  app.addHook('onRequest', authenticateApiKey);
  app.addHook('onRequest', enforceApiKeyRateLimit);
  app.addHook('onRequest', recordApiKeyUsage);

  app.get<{ Querystring: { type?: string } }>('/resources', async (request, reply) => {
    const tenant = request.apiClient.tenant;
    const { type } = request.query;
    if (type && !RESOURCE_TYPES.includes(type as ResourceType)) {
      return fail(reply, 400, `type must be one of ${RESOURCE_TYPES.join(', ')}`);
    }
    const resources = await prisma.resource.findMany({
      where: {
        tenantId: tenant.id,
        isActive: true,
        ...(type ? { type: type as ResourceType } : {}),
      },
      orderBy: { name: 'asc' },
    });

    return {
      timezone: tenant.timezone,
      data: resources.map((resource) => ({
        id: resource.id,
        name: resource.name,
        type: resource.type,
        capacity: resource.capacity,
        hourlyCreditCost: resource.hourlyCreditCost,
        description: resource.description,
        amenities: resource.amenities,
        availableFrom: resource.availableFrom,
        availableUntil: resource.availableUntil,
      })),
    };
  });

  app.post('/bookings', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;

    if (!isNonEmptyString(body.resourceId)) return fail(reply, 400, 'resourceId is required');
    if (!isNonEmptyString(body.memberEmail)) return fail(reply, 400, 'memberEmail is required');
    if (!isNonEmptyString(body.startTime)) return fail(reply, 400, 'startTime is required');
    if (!isNonEmptyString(body.endTime)) return fail(reply, 400, 'endTime is required');

    let attendeeCount = 1;
    if (body.attendeeCount !== undefined) {
      attendeeCount = Number(body.attendeeCount);
      if (!Number.isInteger(attendeeCount) || attendeeCount < 1) {
        return fail(reply, 400, 'attendeeCount must be a positive whole number');
      }
    }
    if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
      return fail(reply, 400, 'title must be a string');
    }

    const input: PublicBookingInput = {
      resourceId: body.resourceId,
      memberEmail: body.memberEmail,
      startTime: body.startTime,
      endTime: body.endTime,
      attendeeCount,
      title: (body.title as string | null | undefined) ?? null,
      notes: typeof body.notes === 'string' ? body.notes : null,
    };

    try {
      const booking = await createBookingFromApi(request.apiClient, input);
      return reply.code(201).send({
        id: booking.id,
        resourceId: booking.resourceId,
        resourceName: booking.resourceName,
        memberEmail: input.memberEmail.trim().toLowerCase(),
        startTime: booking.startTime,
        endTime: booking.endTime,
        attendeeCount: booking.attendeeCount,
        status: booking.status,
        creditCost: booking.creditCost,
      });
    } catch (err) {
      if (err instanceof AppError) {
        return fail(reply, err.statusCode, err.message);
      }
      throw err;
    }
  });
}
