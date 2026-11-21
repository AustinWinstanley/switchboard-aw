import type { FastifyInstance } from 'fastify';
import { authenticate } from '../plugins/auth';
import { getCreditSummary } from '../services/creditService';

export async function creditRoutes(app: FastifyInstance): Promise<void> {
  app.get('/credits', { preHandler: authenticate }, async (request) => {
    return getCreditSummary(request.user);
  });
}
