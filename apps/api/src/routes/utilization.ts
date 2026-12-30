import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../plugins/auth';
import { getUtilization } from '../services/utilizationService';

export async function utilizationRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireRole('admin'));

  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/admin/utilization',
    async (request) => {
      return getUtilization(request.user, request.query);
    },
  );
}
