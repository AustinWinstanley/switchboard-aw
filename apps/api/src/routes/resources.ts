import type { FastifyInstance } from 'fastify';
import {
  RESOURCE_TYPES,
  resourceInputSchema,
  resourceUpdateSchema,
  type ResourceType,
} from '@switchboard/shared';
import { validationError } from '../errors';
import { authenticate, requireRole } from '../plugins/auth';
import {
  getResourceAvailability,
  getResourceCalendar,
  getResourceWeekAvailability,
} from '../services/resourceSchedule';
import {
  createResource,
  getResource,
  listResources,
  updateResource,
} from '../services/resourceService';

interface IdParams {
  id: string;
}

export async function resourceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get<{ Querystring: { type?: string; includeInactive?: string } }>(
    '/resources',
    async (request) => {
      const { type, includeInactive } = request.query;
      if (type !== undefined && !RESOURCE_TYPES.includes(type as ResourceType)) {
        throw validationError(`type must be one of ${RESOURCE_TYPES.join(', ')}`);
      }
      const canSeeInactive = request.user.role !== 'member';
      return listResources(request.user, {
        type: type as ResourceType | undefined,
        includeInactive: canSeeInactive && includeInactive === 'true',
      });
    },
  );

  app.get<{ Params: IdParams }>('/resources/:id', async (request) => {
    return getResource(request.user, request.params.id);
  });

  app.post('/resources', { preHandler: requireRole('admin') }, async (request, reply) => {
    const input = resourceInputSchema.parse(request.body);
    const resource = await createResource(request.user, input);
    return reply.code(201).send(resource);
  });

  app.patch<{ Params: IdParams }>(
    '/resources/:id',
    { preHandler: requireRole('admin') },
    async (request) => {
      const input = resourceUpdateSchema.parse(request.body);
      return updateResource(request.user, request.params.id, input);
    },
  );

  app.get<{ Params: IdParams; Querystring: { weekStart?: string } }>(
    '/resources/:id/calendar',
    async (request) => {
      return getResourceCalendar(request.user, request.params.id, request.query.weekStart);
    },
  );

  app.get<{ Params: IdParams; Querystring: { date?: string } }>(
    '/resources/:id/availability',
    async (request) => {
      return getResourceAvailability(request.user, request.params.id, request.query.date);
    },
  );

  app.get<{ Params: IdParams; Querystring: { weekStart?: string } }>(
    '/resources/:id/availability/week',
    async (request) => {
      return getResourceWeekAvailability(request.user, request.params.id, request.query.weekStart);
    },
  );
}
